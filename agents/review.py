"""
agents/review.py

Code review agent.  Accepts a PR diff payload, retrieves similar functions
from Qdrant, and returns structured review comments as a Pydantic model.
"""

from typing import Literal
from pydantic import BaseModel

import config.llm as llm
from ingestion.retriever import retrieve, format_context
from agents._utils import extract_json

LOW_CONF_THRESHOLD = 0.30


class ReviewComment(BaseModel):
    file: str
    line_range: str
    severity: Literal["low", "medium", "high"]
    comment: str
    suggestion: str


class ReviewResult(BaseModel):
    comments: list[ReviewComment]
    summary: str
    narrative: str = ""
    retrieved_context: list[str] = []   # chunk sources kept for the eval harness
    retrieval_query: str = ""


def run(payload: dict) -> ReviewResult:
    """
    Payload fields: event, diff, changed_files, repo, pr_number
    """
    diff: str = payload.get("diff", "")
    changed_files: list[str] = payload.get("changed_files", [])
    repo: str = payload.get("repo", "")

    # Build a retrieval query from function/class names appearing in the diff
    query_parts = [f"code review {repo}"]
    for line in diff.splitlines():
        stripped = line.lstrip("+-")
        if "def " in stripped or "class " in stripped:
            query_parts.append(stripped.strip())
    query = " ".join(query_parts[:6])

    chunks = retrieve(query, top_k=5)
    context = format_context(chunks)
    chunk_sources = [c.source for c in chunks]

    # Confidence gate: surface a low-confidence flag rather than hallucinating
    if not chunks or chunks[0].score < LOW_CONF_THRESHOLD:
        return ReviewResult(
            comments=[ReviewComment(
                file=changed_files[0] if changed_files else "unknown",
                line_range="1-1",
                severity="low",
                comment="No closely related code found in the indexed codebase.",
                suggestion="Manual review recommended.",
            )],
            summary="Low-confidence review — retrieval similarity was below threshold.",
            retrieved_context=chunk_sources,
            retrieval_query=query,
        )

    system = (
        "You are a senior software engineer performing a code review. "
        "Analyse the PR diff using the retrieved codebase context provided. "
        "Return ONLY valid JSON — no prose, no markdown fences — matching this schema:\n"
        '{\n'
        '  "comments": [\n'
        '    {\n'
        '      "file": "<filename>",\n'
        '      "line_range": "<start>-<end>",\n'
        '      "severity": "low" | "medium" | "high",\n'
        '      "comment": "<concise issue description>",\n'
        '      "suggestion": "<specific fix or improvement>"\n'
        '    }\n'
        '  ],\n'
        '  "summary": "<one paragraph review summary>",\n'
        '  "narrative": "<3-4 sentences as a senior reviewer speaking naturally: what this change actually does beyond the file names, what the main concern or risk is, and your overall verdict — approve, approve with minor fixes, or request changes>"\n'
        "}"
    )

    user = (
        f"PR diff:\n{diff}\n\n"
        f"Retrieved codebase context:\n{context}\n\n"
        "Return a JSON review object."
    )

    raw = llm.chat(system, user, json_mode=True, max_tokens=1800)
    data = extract_json(raw)

    result = ReviewResult(**data)
    result.retrieved_context = chunk_sources
    result.retrieval_query = query
    return result
