"""
agents/feature.py

Step 1b of the pipeline — Feature Analysis.
Runs when the classifier identifies a commit as "feature".

Analyses what was built, why it was needed, and its impact on the
codebase and end users of the library.
"""

from pydantic import BaseModel
import config.llm as llm
from ingestion.retriever import retrieve, format_context
from agents._utils import extract_json


class FeatureAnalysis(BaseModel):
    feature_name: str = ""
    narrative: str = ""
    motivation: str = ""
    api_changes: str = ""
    affected_components: list[str] = []
    user_impact: str = ""
    retrieved_context: list[str] = []
    retrieval_query: str = ""


SYSTEM = """You are a technical analyst reviewing a feature addition or refactor in a pull request.

Analyse what was built, why it was needed, and what impact it has on the codebase and users.

Return ONLY valid JSON matching the schema exactly. Be concise and factual."""


def run(payload: dict) -> FeatureAnalysis:
    title         = payload.get("commit_title", "")   # commit subject line
    body          = payload.get("commit_body", "")    # commit body
    diff          = payload.get("diff", "")
    changed_files = payload.get("changed_files", [])

    query  = f"feature implementation {title} {' '.join(changed_files)}"
    chunks = retrieve(query, top_k=5)
    context = format_context(chunks)

    user = f"""Commit title: {title}
Commit body: {body}

DIFF:
{diff[:8000]}

CHANGED FILES: {', '.join(changed_files)}

RELEVANT CODE CONTEXT:
{context}

Return JSON with exactly these fields:
{{
  "feature_name": "<short descriptive name for what was added or changed>",
  "narrative": "<3-4 sentences describing what this addition does: what problem it solves, how it changes observable behavior, and what a developer or user of this library will notice as different>",
  "motivation": "<why this feature or refactor was needed>",
  "api_changes": "<what public APIs or interfaces changed — or 'none'>",
  "affected_components": ["<component or module name>", ...],
  "user_impact": "<how end users of the library are affected by this change>"
}}"""

    raw = llm.chat(SYSTEM, user, temperature=0.1, max_tokens=800)

    try:
        data = extract_json(raw)
        return FeatureAnalysis(
            **{k: v for k, v in data.items() if k in FeatureAnalysis.model_fields},
            retrieved_context=[c.source for c in chunks],
            retrieval_query=query,
        )
    except Exception:
        return FeatureAnalysis(
            feature_name=title,
            motivation=body or title,
            retrieved_context=[c.source for c in chunks],
            retrieval_query=query,
        )
