"""
agents/bug_triage.py

Bug triage agent.  Accepts a bug report payload, retrieves relevant code
from Qdrant, and returns a structured triage result as a Pydantic model.
"""

import re
from typing import Literal
from pydantic import BaseModel, Field

import config.llm as llm
from ingestion.retriever import retrieve, format_context
from agents._utils import extract_json

LOW_CONF_THRESHOLD = 0.30


class BugTriageResult(BaseModel):
    severity: Literal["low", "medium", "high", "critical"]
    root_cause: str
    affected_files: list[str]
    suggested_fix: str
    confidence_score: float = Field(ge=0.0, le=1.0)
    retrieved_context: list[str] = []
    retrieval_query: str = ""


def _extract_identifiers(text: str) -> list[str]:
    """Pull function / class names and error types from bug text."""
    # Backtick-quoted identifiers
    quoted = re.findall(r"`([A-Za-z_][A-Za-z0-9_.]*)`", text)
    # CamelCase words (likely class names / exception names)
    camel = re.findall(r"\b[A-Z][a-z]+[A-Z][A-Za-z]+\b", text)
    return list(dict.fromkeys(quoted + camel))[:6]   # deduplicate, cap at 6


def run(payload: dict) -> BugTriageResult:
    """
    Payload fields: event, title, body, labels
    """
    title: str = payload.get("title", "")
    body: str  = payload.get("body", "")

    identifiers = _extract_identifiers(f"{title} {body}")
    query = f"bug {title} " + " ".join(identifiers)

    chunks = retrieve(query, top_k=5)
    context = format_context(chunks)
    chunk_sources = [c.source for c in chunks]

    if not chunks or chunks[0].score < LOW_CONF_THRESHOLD:
        return BugTriageResult(
            severity="low",
            root_cause="Insufficient context — no closely related code found in the index.",
            affected_files=[],
            suggested_fix="Manually inspect the codebase and reproduce the issue locally.",
            confidence_score=0.1,
            retrieved_context=chunk_sources,
            retrieval_query=query,
        )

    system = (
        "You are an experienced engineer performing bug triage. "
        "Use the retrieved codebase context to reason about the bug report. "
        "Return ONLY valid JSON matching this schema:\n"
        '{\n'
        '  "severity": "low" | "medium" | "high" | "critical",\n'
        '  "root_cause": "<one or two sentence explanation>",\n'
        '  "affected_files": ["<file>", ...],\n'
        '  "suggested_fix": "<concrete fix or investigation step>",\n'
        '  "confidence_score": <0.0–1.0>\n'
        "}"
    )

    user = (
        f"Bug title: {title}\n\n"
        f"Bug description:\n{body}\n\n"
        f"Retrieved codebase context:\n{context}\n\n"
        "Return a JSON triage object."
    )

    raw = llm.chat(system, user, json_mode=True, max_tokens=1000)
    data = extract_json(raw)

    result = BugTriageResult(**data)
    result.retrieved_context = chunk_sources
    result.retrieval_query = query
    return result
