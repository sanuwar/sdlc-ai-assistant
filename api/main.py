"""
api/main.py

FastAPI application.  Exposes direct agent endpoints and a webhook router.

Run with:
    uvicorn api.main:app --reload
"""

import os
import time
import logging
from typing import Any, Optional

from fastapi import FastAPI, HTTPException, BackgroundTasks
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from dotenv import load_dotenv

load_dotenv()

import agents.review    as review_agent
import agents.bug_triage as bug_agent
import agents.testgen   as testgen_agent
import agents.docgen    as docgen_agent

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger(__name__)

app = FastAPI(title="SDLC AI Assistant", version="0.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# ── Request models ────────────────────────────────────────────────────────────

class WebhookPayload(BaseModel):
    event: str
    model_config = {"extra": "allow"}   # forward all extra fields to the agent


# Convenience typed models for the direct endpoints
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


class DocgenPayload(BaseModel):
    event: str = "docgen"
    commits: list[dict] = []
    sparse_modules: list[str] = []
    model_config = {"extra": "allow"}


class RetrieveRequest(BaseModel):
    query: str
    top_k: int = 5
    node_type: Optional[str] = None
    file_filter: Optional[str] = None


# ── Routing helper ────────────────────────────────────────────────────────────

_EVENT_MAP = {
    "pull_request": review_agent.run,
    "bug_report":   bug_agent.run,
    "testgen":      testgen_agent.run,
    "docgen":       docgen_agent.run,
}


def _dispatch(payload: dict) -> Any:
    event = payload.get("event", "")
    handler = _EVENT_MAP.get(event)
    if handler is None:
        raise HTTPException(
            status_code=422,
            detail=f"Unknown event type '{event}'. Valid: {list(_EVENT_MAP)}",
        )
    return handler(payload)


# ── Endpoints ─────────────────────────────────────────────────────────────────

@app.get("/health")
async def health():
    return {"status": "ok"}


@app.post("/webhook")
async def webhook(payload: WebhookPayload):
    """Generic webhook — routes to the correct agent based on the event field."""
    t0 = time.perf_counter()
    data = payload.model_dump()
    log.info("webhook event=%s", data.get("event"))
    result = _dispatch(data)
    elapsed = round((time.perf_counter() - t0) * 1000)
    log.info("webhook event=%s completed in %dms", data.get("event"), elapsed)
    return result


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


@app.post("/docgen")
async def docgen(payload: DocgenPayload):
    t0 = time.perf_counter()
    log.info("docgen modules=%s", payload.sparse_modules)
    result = docgen_agent.run(payload.model_dump())
    log.info("docgen completed in %dms", round((time.perf_counter() - t0) * 1000))
    return result


@app.get("/eval/run")
async def eval_run(background_tasks: BackgroundTasks):
    """Trigger the eval harness asynchronously."""
    from evals.harness import run_all
    background_tasks.add_task(run_all)
    return {"status": "eval started — check /eval/results when complete"}


@app.get("/eval/results")
async def eval_results():
    """Return the most recent eval results JSON."""
    import json
    from pathlib import Path
    results_dir = Path("evals/results")
    if not results_dir.exists():
        raise HTTPException(status_code=404, detail="No eval results yet — run GET /eval/run first")
    files = sorted(results_dir.glob("run_*.json"))
    if not files:
        raise HTTPException(status_code=404, detail="No eval results yet — run GET /eval/run first")
    latest = files[-1]
    return json.loads(latest.read_text())


@app.get("/eval/list")
async def eval_list():
    """List all eval result files with summary."""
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
            "filename": f.name,
            "timestamp": data.get("timestamp"),
            "total_cases": data.get("total_cases"),
            "agent_averages": data.get("agent_averages", {}),
        })
    return out


@app.get("/stats")
async def stats():
    """Qdrant collection statistics."""
    from qdrant_client import QdrantClient
    from qdrant_client.models import Filter, FieldCondition, MatchValue
    client = QdrantClient(
        host=os.getenv("QDRANT_HOST", "localhost"),
        port=int(os.getenv("QDRANT_PORT", 6333)),
    )
    collection = os.getenv("QDRANT_COLLECTION", "sdlc_codebase")
    info = client.get_collection(collection)
    func_count  = client.count(collection, count_filter=Filter(must=[FieldCondition(key="node_type", match=MatchValue(value="function"))])).count
    class_count = client.count(collection, count_filter=Filter(must=[FieldCondition(key="node_type", match=MatchValue(value="class"))])).count
    return {
        "total": info.points_count,
        "by_type": {"function": func_count, "class": class_count},
        "collection": collection,
        "embed_model": os.getenv("EMBED_MODEL", "text-embedding-3-small"),
    }


@app.post("/retrieve")
async def retrieve_endpoint(body: RetrieveRequest):
    """Semantic search — returns scored chunks."""
    from ingestion.retriever import retrieve
    chunks = retrieve(
        body.query,
        top_k=body.top_k,
        node_type_filter=body.node_type,
        file_filter=body.file_filter,
    )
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
    """Paginate through all chunks in Qdrant. Pass offset_id from previous response to go to next page."""
    from qdrant_client import QdrantClient
    from qdrant_client.models import Filter, FieldCondition, MatchValue, MatchText
    client = QdrantClient(
        host=os.getenv("QDRANT_HOST", "localhost"),
        port=int(os.getenv("QDRANT_PORT", 6333)),
    )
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
    return {
        "chunks": [r.payload for r in records],
        "next_offset": next_offset,
    }
