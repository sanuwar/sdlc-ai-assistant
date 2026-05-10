"""
agents/pipeline.py

Full five-step pipeline: Classify -> Analyse -> Review -> Testgen -> ChangeRecord

  Step 0 : Classifier     — keyword-first, LLM fallback for low confidence
  Step 1a : Bug Triage    — runs if type == "bug"
  Step 1b : Feature       — runs if type == "feature"
  Step 1c : Mixed         — runs if type == "mixed" (single agent, captures interaction)
  Step 2  : PR Review     — always runs
  Step 3  : Testgen       — always runs if a relevant function is found in Qdrant
  Step 4  : ChangeRecord  — synthesises all previous steps

Payload fields:
    commit_sha    — git commit SHA (traceability)
    commit_title     — commit subject line (becomes bug/feature title)
    commit_body      — commit body text
    diff          — unified git diff of the commit
    changed_files — list of changed file paths
    repo          — repo slug e.g. "encode/httpx"
"""

from pydantic import BaseModel
from ingestion.retriever import retrieve


class PipelineResult(BaseModel):
    commit_sha: str = ""
    classification: dict = {}       # ClassifierResult
    analysis: dict = {}             # BugTriageResult | FeatureAnalysis | MixedAnalysis
    analysis_type: str = ""         # "bug_triage" | "feature_analysis" | "mixed_analysis" | "skipped"
    review: dict = {}
    testgen: dict = {}
    change_record: dict = {}        # ChangeRecord


def run(payload: dict) -> PipelineResult:
    import agents.classifier as classifier_agent
    import agents.bug_triage as bug_agent
    import agents.feature    as feature_agent
    import agents.mixed      as mixed_agent
    import agents.review     as review_agent
    import agents.testgen    as testgen_agent
    import agents.docgen     as docgen_agent

    # ── Vector store guard ────────────────────────────────────────────────────
    probe = retrieve("function", top_k=1)
    if not probe:
        raise ValueError(
            "Vector store is empty — run ingestion before using the pipeline. "
            "Command: python -m ingestion.ingest"
        )

    commit_sha    = payload.get("commit_sha", "")
    title         = payload.get("commit_title", "")
    body          = payload.get("commit_body", "")
    diff          = payload.get("diff", "")
    changed_files = payload.get("changed_files", [])
    repo          = payload.get("repo", "")

    # ── Step 0: Classify ──────────────────────────────────────────────────────
    classification = classifier_agent.classify(f"{title}\n{body}")

    if classification.type == "skip":
        return PipelineResult(
            commit_sha=commit_sha,
            classification=classification.model_dump(),
            analysis_type="skipped",
        )

    commit_type = classification.type

    # ── Step 1: Conditional analysis branch ───────────────────────────────────
    analysis_payload = {
        "commit_title":     title,
        "commit_body":      body,
        "diff":          diff,
        "changed_files": changed_files,
        "repo":          repo,
    }

    if commit_type == "bug":
        analysis      = bug_agent.run({"event": "bug_report", "title": title, "body": body, "labels": ["bug"], "changed_files": changed_files})
        analysis_type = "bug_triage"
        affected      = analysis.affected_files or changed_files

    elif commit_type == "feature":
        analysis      = feature_agent.run(analysis_payload)
        analysis_type = "feature_analysis"
        affected      = changed_files   # feature analysis has component names, not file paths

    else:  # mixed
        analysis      = mixed_agent.run(analysis_payload)
        analysis_type = "mixed_analysis"
        affected      = analysis.bug_affected_files or changed_files

    # ── Step 2: PR Review (always) ────────────────────────────────────────────
    review = review_agent.run({
        "event":         "pull_request",
        "diff":          diff,
        "changed_files": changed_files,
        "repo":          repo,
        "pr_number":     0,
    })

    # ── Step 3: Testgen on primary affected file (always if code found) ───────
    testgen = None
    if affected:
        primary = affected[0]
        stem    = primary.split("/")[-1].replace(".py", "")
        chunks  = retrieve(f"main function {primary}", top_k=1, file_filter=stem)
        if chunks:
            c = chunks[0]
            testgen = testgen_agent.run({
                "event":         "testgen",
                "file_path":     c.file_path,
                "function_name": c.node_name,
                "source":        c.source,
                "commit_title":  title,
                "commit_body":   body,
                "diff":          diff,
            })

    # ── Step 4: ChangeRecord (always) ─────────────────────────────────────────
    change_record = docgen_agent.run({
        "event":                 "docgen",
        "commit_sha":            commit_sha,
        "type":                  commit_type,
        "classifier_confidence": classification.confidence,
        "commit_title":             title,
        "analysis":              analysis.model_dump(),
        "review_result":         review.model_dump(),
        "testgen_result":        testgen.model_dump() if testgen else {},
    })

    return PipelineResult(
        commit_sha=commit_sha,
        classification=classification.model_dump(),
        analysis=analysis.model_dump(),
        analysis_type=analysis_type,
        review=review.model_dump(),
        testgen=testgen.model_dump() if testgen else {},
        change_record=change_record.model_dump(),
    )
