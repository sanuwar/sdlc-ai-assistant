"""
agents/mixed.py

Step 1c of the pipeline — Mixed Analysis.
Runs when the classifier identifies a commit as "mixed"
(both a bug fix and a feature addition in the same commit).

Unlike running 1a + 1b separately, this single agent is aware of the
dual nature upfront and produces an "interaction" field explaining how
the bug fix and feature relate to each other — something neither
individual agent can see alone.
"""

from pydantic import BaseModel
import config.llm as llm
from ingestion.retriever import retrieve, format_context
from agents._utils import extract_json


class MixedAnalysis(BaseModel):
    # Bug side
    severity: str = ""
    root_cause: str = ""
    bug_affected_files: list[str] = []
    # Feature side
    feature_name: str = ""
    motivation: str = ""
    api_changes: str = ""
    user_impact: str = ""
    # Unique to mixed — the relationship between the two
    interaction: str = ""
    retrieved_context: list[str] = []
    retrieval_query: str = ""


SYSTEM = """You are a technical analyst reviewing a pull request that both fixes a bug AND adds new functionality.

Analyse both aspects separately, then — most importantly — explain how they interact.
The interaction field is what makes this analysis unique: did fixing the bug enable the feature?
Did the refactor that introduced the feature expose a pre-existing bug?

Return ONLY valid JSON matching the schema exactly."""


def run(payload: dict) -> MixedAnalysis:
    title         = payload.get("commit_title", "")
    body          = payload.get("commit_body", "")
    diff          = payload.get("diff", "")
    changed_files = payload.get("changed_files", [])

    query  = f"bug fix feature {title} {' '.join(changed_files)}"
    chunks = retrieve(query, top_k=5)
    context = format_context(chunks)

    user = f"""Commit title: {title}
Commit body: {body}

DIFF:
{diff[:8000]}

CHANGED FILES: {', '.join(changed_files)}

RELEVANT CODE CONTEXT:
{context}

This commit does BOTH a bug fix and a feature addition. Return JSON:
{{
  "severity": "<bug severity: critical | high | medium | low>",
  "root_cause": "<technical explanation of what was broken and why>",
  "bug_affected_files": ["<file path>", ...],
  "feature_name": "<short name for what new functionality was added>",
  "motivation": "<why this feature or enhancement was needed>",
  "api_changes": "<what public APIs or interfaces changed — or 'none'>",
  "user_impact": "<how end users are affected by the combined change>",
  "interaction": "<how the bug fix and feature relate — e.g. did the refactor expose the bug? did fixing the bug unlock the feature?>"
}}"""

    raw = llm.chat(SYSTEM, user, temperature=0.1, max_tokens=900)

    try:
        data = extract_json(raw)
        return MixedAnalysis(
            **{k: v for k, v in data.items() if k in MixedAnalysis.model_fields},
            retrieved_context=[c.source for c in chunks],
            retrieval_query=query,
        )
    except Exception:
        return MixedAnalysis(
            feature_name=title,
            motivation=body or title,
            retrieved_context=[c.source for c in chunks],
            retrieval_query=query,
        )
