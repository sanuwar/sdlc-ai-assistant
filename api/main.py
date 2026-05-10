"""
api/main.py

FastAPI application.  Exposes the full pipeline, individual agent endpoints
(for the Agents dashboard tab), and data/eval helper endpoints.

Run with:
    uvicorn api.main:app --reload
"""

import os
import time
import logging
import threading
import uuid
from typing import Any, Optional

from fastapi import FastAPI, HTTPException, BackgroundTasks
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from dotenv import load_dotenv

load_dotenv()

import agents.review     as review_agent
import agents.bug_triage as bug_agent
import agents.testgen    as testgen_agent
import agents.docgen     as docgen_agent
import agents.pipeline   as pipeline_agent
import agents.classifier as classifier_agent

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger(__name__)

# ── Active repo state (in-memory, set by frontend on load) ────────────────────
_active_repo = {
    "slug":       os.getenv("DEFAULT_REPO_SLUG", "encode/httpx"),
    "collection": os.getenv("QDRANT_COLLECTION", "sdlc_codebase"),
}

# ── Ingest job tracking ────────────────────────────────────────────────────────
_ingest_jobs: dict[str, dict] = {}

app = FastAPI(title="SDLC AI Assistant", version="0.2.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# ── Request models ────────────────────────────────────────────────────────────

class WebhookPayload(BaseModel):
    event: str
    model_config = {"extra": "allow"}


class ReviewPayload(BaseModel):
    event: str = "pull_request"
    diff: str
    changed_files: list[str] = []
    repo: str = ""
    pr_number: int = 0
    model_config = {"extra": "allow"}


class BugPayload(BaseModel):
    event: str = "bug_report"
    title: str
    body: str
    labels: list[str] = []
    model_config = {"extra": "allow"}


class TestgenPayload(BaseModel):
    event: str = "testgen"
    file_path: str
    function_name: str
    source: str
    model_config = {"extra": "allow"}


class ClassifyPayload(BaseModel):
    message: str


class PipelinePayload(BaseModel):
    event: str = "pipeline"
    commit_sha: str = ""
    commit_title: str
    commit_body: str = ""
    diff: str
    changed_files: list[str] = []
    repo: str = ""
    model_config = {"extra": "allow"}


class RetrieveRequest(BaseModel):
    query: str
    top_k: int = 5
    node_type: Optional[str] = None
    file_filter: Optional[str] = None


# ── Routing helper ────────────────────────────────────────────────────────────

_EVENT_MAP: dict[str, Any] = {
    "pull_request": review_agent.run,
    "bug_report":   bug_agent.run,
    "testgen":      testgen_agent.run,
    "pipeline":     pipeline_agent.run,
}


def _dispatch(payload: dict) -> Any:
    event   = payload.get("event", "")
    handler = _EVENT_MAP.get(event)
    if handler is None:
        raise HTTPException(
            status_code=422,
            detail=f"Unknown event '{event}'. Valid: {list(_EVENT_MAP)}",
        )
    return handler(payload)


# ── Core endpoints ────────────────────────────────────────────────────────────

@app.get("/health")
async def health():
    return {"status": "ok"}


@app.post("/webhook")
async def webhook(payload: WebhookPayload):
    """Generic webhook — routes to the correct agent based on the event field."""
    t0   = time.perf_counter()
    data = payload.model_dump()
    log.info("webhook event=%s", data.get("event"))
    result  = _dispatch(data)
    elapsed = round((time.perf_counter() - t0) * 1000)
    log.info("webhook event=%s completed in %dms", data.get("event"), elapsed)
    return result


# ── Individual agent endpoints (used by Agents dashboard tab) ─────────────────

@app.post("/review")
async def review(payload: ReviewPayload):
    t0 = time.perf_counter()
    log.info("review pr=%s repo=%s", payload.pr_number, payload.repo)
    result = review_agent.run(payload.model_dump())
    log.info("review completed in %dms", round((time.perf_counter() - t0) * 1000))
    return result


@app.post("/bug")
async def bug_triage(payload: BugPayload):
    t0 = time.perf_counter()
    log.info("bug_triage title=%r", payload.title[:60])
    result = bug_agent.run(payload.model_dump())
    log.info("bug_triage completed in %dms", round((time.perf_counter() - t0) * 1000))
    return result


@app.post("/testgen")
async def testgen(payload: TestgenPayload):
    t0 = time.perf_counter()
    log.info("testgen function=%s file=%s", payload.function_name, payload.file_path)
    result = testgen_agent.run(payload.model_dump())
    log.info("testgen completed in %dms", round((time.perf_counter() - t0) * 1000))
    return result


@app.post("/classify")
async def classify(payload: ClassifyPayload):
    """Classify a commit message — useful for debugging the classifier."""
    result = classifier_agent.classify(payload.message)
    return result


# ── Pipeline endpoint ─────────────────────────────────────────────────────────

@app.post("/pipeline")
async def pipeline(payload: PipelinePayload):
    """Run all five steps on a single commit: classify -> analyse -> review -> testgen -> ChangeRecord."""
    t0 = time.perf_counter()
    log.info("pipeline commit=%s title=%r", payload.commit_sha, payload.commit_title[:60])
    result = pipeline_agent.run(payload.model_dump())
    log.info("pipeline completed in %dms", round((time.perf_counter() - t0) * 1000))
    return result


# ── Evaluate a single pipeline run ───────────────────────────────────────────

class EvalPayload(BaseModel):
    commit_type: str           # ground truth from fixture
    changed_files: list[str]   # ground truth from fixture
    diff: str = ""             # ground truth from fixture
    commit_title: str = ""
    commit_sha: str = ""
    pipeline_result: dict      # full PipelineResult


@app.post("/evaluate")
async def evaluate(payload: EvalPayload):
    import os, json as _json
    from openai import OpenAI

    pr  = payload.pipeline_result
    cr  = pr.get("change_record", {})

    # ── Tier 1: deterministic, free ───────────────────────────────────────────
    # 1a. Classifier accuracy
    predicted_type   = pr.get("classification", {}).get("type", "")
    classifier_correct = predicted_type == payload.commit_type

    # 1b. Affected files recall (Jaccard) — bugs only
    affected_files_score = None
    if payload.commit_type == "bug":
        predicted_files = set(pr.get("analysis", {}).get("affected_files", []))
        ground_truth    = set(payload.changed_files)
        if ground_truth:
            intersection = predicted_files & ground_truth
            union        = predicted_files | ground_truth
            affected_files_score = round(len(intersection) / len(union), 2) if union else 0.0

    # 1c. ChangeRecord completeness
    expected_sections = ["review_summary", "test_coverage", "recommendation"]
    if payload.commit_type == "bug":
        expected_sections.append("bug_section")
    elif payload.commit_type == "feature":
        expected_sections.append("feature_section")
    elif payload.commit_type == "mixed":
        expected_sections.extend(["bug_section", "feature_section"])
    present = [s for s in expected_sections if cr.get(s)]
    completeness = round(len(present) / len(expected_sections), 2)

    tier1 = {
        "classifier_correct":    classifier_correct,
        "affected_files_recall": affected_files_score,
        "changerecord_completeness": completeness,
        "changerecord_sections_present": present,
        "changerecord_sections_missing": [s for s in expected_sections if s not in present],
    }

    # ── Tier 4: LLM-as-judge ─────────────────────────────────────────────────
    tier4 = {}
    api_key = os.getenv("OPENAI_API_KEY") or os.getenv("LLM_API_KEY")
    eval_model = os.getenv("EVAL_MODEL", "gpt-4o")

    if api_key:
        try:
            client = OpenAI(api_key=api_key)

            # Judge 1: testgen commit-relevance
            generated_tests = pr.get("testgen", {}).get("generated_tests", "")
            if generated_tests and payload.diff:
                j1_prompt = (
                    f"You are evaluating an AI-generated test suite.\n\n"
                    f"Commit title: {payload.commit_title}\n\n"
                    f"What the commit actually changed (diff):\n```diff\n{payload.diff[:3000]}\n```\n\n"
                    f"Generated tests:\n```python\n{generated_tests[:2000]}\n```\n\n"
                    f"Score how well the tests target what the commit SPECIFICALLY changed "
                    f"(not just the file in general). "
                    f'Return ONLY valid JSON: {{"score": <0.0-1.0>, "reason": "<one sentence>"}}'
                )
                r1 = client.chat.completions.create(
                    model=eval_model,
                    messages=[{"role": "user", "content": j1_prompt}],
                    temperature=0, max_tokens=200,
                    response_format={"type": "json_object"},
                )
                d1 = _json.loads(r1.choices[0].message.content)
                tier4["testgen_relevance"] = {
                    "score":  round(float(d1.get("score", 0)), 2),
                    "reason": d1.get("reason", ""),
                }

            # Judge 2: recommendation quality
            recommendation = cr.get("recommendation", "")
            if recommendation:
                j2_prompt = (
                    f"You are evaluating an AI-generated code review recommendation.\n\n"
                    f"Commit title: {payload.commit_title}\n\n"
                    f"Recommendation:\n{recommendation}\n\n"
                    f"Score whether this recommendation is SPECIFIC to this commit "
                    f"or generic boilerplate that could apply to any commit. "
                    f'Return ONLY valid JSON: {{"score": <0.0-1.0>, "reason": "<one sentence>"}}'
                )
                r2 = client.chat.completions.create(
                    model=eval_model,
                    messages=[{"role": "user", "content": j2_prompt}],
                    temperature=0, max_tokens=200,
                    response_format={"type": "json_object"},
                )
                d2 = _json.loads(r2.choices[0].message.content)
                tier4["recommendation_quality"] = {
                    "score":  round(float(d2.get("score", 0)), 2),
                    "reason": d2.get("reason", ""),
                }
        except Exception as exc:
            tier4["error"] = str(exc)

    # ── Overall score ─────────────────────────────────────────────────────────
    scores = [1.0 if classifier_correct else 0.0, completeness]
    if affected_files_score is not None:
        scores.append(affected_files_score)
    if "testgen_relevance" in tier4:
        scores.append(tier4["testgen_relevance"]["score"])
    if "recommendation_quality" in tier4:
        scores.append(tier4["recommendation_quality"]["score"])
    overall = round(sum(scores) / len(scores), 2)

    return {"tier1": tier1, "tier4": tier4, "overall_score": overall}


# ── Export eval results to disk (for fine-tuning pipeline) ───────────────────

class EvalExportRun(BaseModel):
    commit_sha:   str = ""
    commit_title: str = ""
    commit_type:  str = ""
    changed_files: list[str] = []
    diff:          str = ""
    pipeline_result: dict = {}
    eval:          dict = {}   # { tier1, tier4, overall_score }

class EvalExportPayload(BaseModel):
    runs: list[EvalExportRun]

@app.post("/eval-export")
async def eval_export(payload: EvalExportPayload):
    """
    Receive scored run data from the browser and write each run as an
    eval_*.json file in evals/results/.  Called explicitly by the user
    from the Eval Dashboard — not triggered automatically.
    """
    import json as _json
    from datetime import datetime
    from pathlib import Path

    out_dir = Path("evals/results")
    out_dir.mkdir(parents=True, exist_ok=True)

    ts      = datetime.now().strftime("%Y%m%d_%H%M%S")
    written = 0
    for i, run in enumerate(payload.runs):
        sha_tag = (run.commit_sha or "manual")[:8]
        record  = {
            "commit_sha":      run.commit_sha,
            "commit_title":    run.commit_title,
            "commit_type":     run.commit_type,
            "changed_files":   run.changed_files,
            "diff":            run.diff,
            "pipeline_result": run.pipeline_result,
            "eval":            run.eval,
            "timestamp":       datetime.now().isoformat(),
        }
        fname = out_dir / f"eval_{sha_tag}_{ts}_{i}.json"
        fname.write_text(_json.dumps(record, indent=2), encoding="utf-8")
        written += 1

    log.info("eval-export: wrote %d file(s) to evals/results/", written)
    return {"written": written, "directory": "evals/results/"}


# ── Save generated tests ──────────────────────────────────────────────────────

class SaveTestsPayload(BaseModel):
    generated_tests: str
    function_name: str = ""
    file_path: str = ""
    commit_sha: str = ""
    commit_title: str = ""


@app.post("/save-tests")
async def save_tests(payload: SaveTestsPayload):
    from pathlib import Path
    from datetime import datetime

    out_dir = Path("tests/generated")
    out_dir.mkdir(parents=True, exist_ok=True)

    slug = payload.function_name.replace(".", "_").replace("/", "_") or "unknown"
    sha  = (payload.commit_sha or "manual")[:7]
    ts   = datetime.now().strftime("%Y%m%d_%H%M%S")
    filename = f"test_{slug}_{sha}_{ts}.py"

    header = (
        f"# Generated by SDLC AI Assistant\n"
        f"# Commit : {payload.commit_sha or 'manual'}\n"
        f"# Title  : {payload.commit_title}\n"
        f"# Source : {payload.file_path}\n"
        f"# Created: {datetime.now().isoformat(timespec='seconds')}\n"
        f"# WARNING: Review and verify before running — LLM output, not executed.\n\n"
    )

    (out_dir / filename).write_text(header + payload.generated_tests, encoding="utf-8")
    return {"saved_path": f"tests/generated/{filename}"}


# ── Fixture browser ──────────────────────────────────────────────────────────

@app.get("/fixtures")
async def list_fixtures():
    import json
    from pathlib import Path
    fixtures_dir = Path("data/fixtures/commits")
    if not fixtures_dir.exists():
        return []
    result = []
    for subdir in ["bugs", "features", "mixed"]:
        folder = fixtures_dir / subdir
        if not folder.exists():
            continue
        for f in sorted(folder.glob("commit_*.json")):
            data = json.loads(f.read_text(encoding='utf-8-sig'))
            result.append({
                "filename":      f.name,
                "commit_type":   data.get("commit_type", ""),
                "commit_sha":    data.get("commit_sha", ""),
                "commit_title":  data.get("commit_title", ""),
                "commit_body":   data.get("commit_body", ""),
                "diff":          data.get("diff", ""),
                "changed_files": data.get("changed_files", []),
            })
    return result


# ── Eval endpoints ────────────────────────────────────────────────────────────

@app.get("/eval/run")
async def eval_run(background_tasks: BackgroundTasks):
    from evals.harness import run_all
    background_tasks.add_task(run_all)
    return {"status": "eval started — check /eval/list when complete"}


@app.get("/eval/results")
async def eval_results():
    import json
    from pathlib import Path
    results_dir = Path("evals/results")
    if not results_dir.exists():
        raise HTTPException(status_code=404, detail="No eval results yet")
    files = sorted(results_dir.glob("run_*.json"))
    if not files:
        raise HTTPException(status_code=404, detail="No eval results yet")
    return json.loads(files[-1].read_text())


@app.get("/eval/list")
async def eval_list():
    import json
    from pathlib import Path
    results_dir = Path("evals/results")
    if not results_dir.exists():
        return []
    files = sorted(results_dir.glob("run_*.json"), reverse=True)
    out = []
    for f in files:
        data = json.loads(f.read_text())
        out.append({
            "filename":      f.name,
            "timestamp":     data.get("timestamp"),
            "total_cases":   data.get("total_cases"),
            "agent_averages": data.get("agent_averages", {}),
        })
    return out


# ── Active repo endpoints ─────────────────────────────────────────────────────

class ActiveRepoPayload(BaseModel):
    slug: str
    collection: str


@app.get("/active-repo")
async def get_active_repo():
    return _active_repo


@app.post("/active-repo")
async def set_active_repo(payload: ActiveRepoPayload):
    global _active_repo
    _active_repo = {"slug": payload.slug, "collection": payload.collection}
    from ingestion.retriever import set_collection
    set_collection(payload.collection)
    log.info("active repo set to %s (collection: %s)", payload.slug, payload.collection)
    return {"status": "ok", **_active_repo}


# ── Ingestion endpoint ────────────────────────────────────────────────────────

class IngestPayload(BaseModel):
    repo_url: str
    repo_slug: str   # e.g. "encode/httpx"


def _slug_to_collection(slug: str) -> str:
    return "sdlc_" + slug.replace("/", "_").replace("-", "_")


def _run_ingest_job(job_id: str, repo_url: str, repo_slug: str, collection: str):
    job = _ingest_jobs[job_id]
    try:
        from pathlib import Path
        import git
        from ingestion.ingest import collect_chunks, embed_chunks, upsert_to_qdrant

        slug_path = repo_slug.replace("/", "_")
        target_path = Path(f"data/{slug_path}")

        # Step 1: Clone or pull
        job.update({"step": 1, "step_label": "Cloning repo", "message": f"Cloning {repo_url}…"})
        if target_path.exists():
            job["message"] = f"Pulling latest from {repo_url}…"
            git.Repo(target_path).remotes.origin.pull()
        else:
            git.Repo.clone_from(repo_url, target_path, depth=500)

        # Step 2: Parse
        job.update({"step": 2, "step_label": "Parsing files", "message": "Walking .py files and parsing with tree-sitter…"})
        chunks = collect_chunks(target_path)
        job["message"] = f"Parsed {len(chunks)} chunks from {repo_slug}"

        # Step 3: Embed
        job.update({"step": 3, "step_label": "Embedding", "message": f"Embedding {len(chunks)} chunks via OpenAI…"})
        vectors = embed_chunks(chunks)

        # Step 4: Upsert
        job.update({"step": 4, "step_label": "Upserting to Qdrant", "message": f"Writing {len(chunks)} chunks into '{collection}'…"})
        upsert_to_qdrant(chunks, vectors, collection=collection)

        job.update({
            "step": 5, "step_label": "Done",
            "status": "done",
            "message": f"Ingested {len(chunks)} chunks into '{collection}'",
            "chunk_count": len(chunks),
            "collection": collection,
            "slug": repo_slug,
        })
        log.info("ingest job %s complete: %d chunks → %s", job_id, len(chunks), collection)

    except Exception as exc:
        job.update({"status": "error", "message": str(exc)})
        log.exception("ingest job %s failed", job_id)


@app.post("/ingest")
async def start_ingest(payload: IngestPayload):
    job_id     = str(uuid.uuid4())[:8]
    collection = _slug_to_collection(payload.repo_slug)
    _ingest_jobs[job_id] = {
        "status": "running", "step": 0,
        "step_label": "Starting", "message": "Queued…",
        "collection": collection, "slug": payload.repo_slug,
    }
    t = threading.Thread(
        target=_run_ingest_job,
        args=(job_id, payload.repo_url, payload.repo_slug, collection),
        daemon=True,
    )
    t.start()
    return {"job_id": job_id, "collection": collection}


@app.get("/ingest/status/{job_id}")
async def ingest_status(job_id: str):
    job = _ingest_jobs.get(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    return job


# ── Vector store endpoints ────────────────────────────────────────────────────

@app.get("/stats")
async def stats():
    from qdrant_client import QdrantClient
    from qdrant_client.models import Filter, FieldCondition, MatchValue
    client     = QdrantClient(host=os.getenv("QDRANT_HOST", "localhost"), port=int(os.getenv("QDRANT_PORT", 6333)))
    collection = _active_repo["collection"]
    info        = client.get_collection(collection)
    func_count  = client.count(collection, count_filter=Filter(must=[FieldCondition(key="node_type", match=MatchValue(value="function"))])).count
    class_count = client.count(collection, count_filter=Filter(must=[FieldCondition(key="node_type", match=MatchValue(value="class"))])).count
    return {
        "total":       info.points_count,
        "by_type":     {"function": func_count, "class": class_count},
        "collection":  collection,
        "embed_model": os.getenv("EMBED_MODEL", "text-embedding-3-small"),
    }


@app.post("/retrieve")
async def retrieve_endpoint(body: RetrieveRequest):
    from ingestion.retriever import retrieve
    chunks = retrieve(body.query, top_k=body.top_k, node_type_filter=body.node_type, file_filter=body.file_filter)
    return [
        {
            "chunk_id":   c.chunk_id,
            "file_path":  c.file_path,
            "node_type":  c.node_type,
            "node_name":  c.node_name,
            "source":     c.source,
            "start_line": c.start_line,
            "end_line":   c.end_line,
            "docstring":  c.docstring,
            "score":      round(c.score, 4),
        }
        for c in chunks
    ]


@app.get("/chunks")
async def list_chunks(
    limit: int = 20,
    offset_id: Optional[int] = None,
    node_type: Optional[str] = None,
    file_filter: Optional[str] = None,
):
    from qdrant_client import QdrantClient
    from qdrant_client.models import Filter, FieldCondition, MatchValue, MatchText
    client     = QdrantClient(host=os.getenv("QDRANT_HOST", "localhost"), port=int(os.getenv("QDRANT_PORT", 6333)))
    collection = os.getenv("QDRANT_COLLECTION", "sdlc_codebase")
    conditions = []
    if node_type:
        conditions.append(FieldCondition(key="node_type", match=MatchValue(value=node_type)))
    if file_filter:
        conditions.append(FieldCondition(key="file_path", match=MatchText(text=file_filter)))
    scroll_filter = Filter(must=conditions) if conditions else None
    records, next_offset = client.scroll(
        collection_name=collection,
        scroll_filter=scroll_filter,
        limit=limit,
        offset=offset_id,
        with_payload=True,
        with_vectors=False,
    )
    return {"chunks": [r.payload for r in records], "next_offset": next_offset}
