"""
agents/docgen.py

Step 4 (final) of the pipeline — ChangeRecord synthesiser.

Receives the outputs of all upstream agents and produces a structured
ChangeRecord that permanently documents:
  - what broke and why         (bug_section — present for bug / mixed)
  - what new capability added  (feature_section — present for feature / mixed)
  - what the code review found (review_summary)
  - what tests now guard it    (test_coverage)
  - one concrete recommendation

ChangeRecord works for all commit types: bug, feature, mixed.
"""

import json
from typing import Optional
from pydantic import BaseModel

import config.llm as llm
from ingestion.retriever import retrieve, format_context
from agents._utils import extract_json


# ── Sub-models ────────────────────────────────────────────────────────────────

class BugSection(BaseModel):
    severity: str = ""
    narrative: str = ""
    root_cause: str = ""
    affected_files: list[str] = []


class FeatureSection(BaseModel):
    feature_name: str = ""
    narrative: str = ""
    motivation: str = ""
    api_changes: str = ""
    user_impact: str = ""


class ChangeRecord(BaseModel):
    commit_sha: str = ""
    type: str = ""                           # bug | feature | mixed
    classifier_confidence: str = ""          # high | low
    bug_section: Optional[BugSection] = None
    feature_section: Optional[FeatureSection] = None
    review_summary: str = ""
    test_coverage: str = ""
    recommendation: str = ""
    affected_files: list[str] = []
    retrieved_context: list[str] = []
    retrieval_query: str = ""


SYSTEM = """You are a technical writer creating a structured ChangeRecord for a software commit.

You receive the outputs of upstream analysis agents and synthesise them into a
clear, accurate record. Null out sections that do not apply to this commit type.

Return ONLY valid JSON matching the schema exactly."""


def run(payload: dict) -> ChangeRecord:
    commit_sha    = payload.get("commit_sha", "")
    commit_type   = payload.get("type", "bug")
    confidence    = payload.get("classifier_confidence", "high")
    title         = payload.get("commit_title", "")
    analysis      = payload.get("analysis", {})
    review        = payload.get("review_result", {})
    testgen_raw   = payload.get("testgen_result", {})

    # Strip the generated code — it's too long and confuses the LLM; keep metadata only
    testgen = {k: v for k, v in testgen_raw.items() if k != "generated_tests"} if testgen_raw else {}

    # Derive affected files from whichever analysis ran
    affected = (
        analysis.get("affected_files") or
        analysis.get("bug_affected_files") or
        review.get("changed_files") or []
    )

    query  = f"{commit_type} {title} {' '.join(affected)}"
    chunks = retrieve(query, top_k=3)
    context = format_context(chunks)

    # Build conditional schema instructions
    if commit_type in ("bug", "mixed"):
        bug_schema = (
            '  "bug_section": {\n'
            '    "severity": "<critical|high|medium|low>",\n'
            '    "narrative": "<copy the narrative from the analysis result verbatim>",\n'
            '    "root_cause": "<technical explanation>",\n'
            '    "affected_files": ["<file>", ...]\n'
            '  },'
        )
    else:
        bug_schema = '  "bug_section": null,'

    if commit_type in ("feature", "mixed"):
        feature_schema = (
            '  "feature_section": {\n'
            '    "feature_name": "<name of what was added>",\n'
            '    "narrative": "<copy the narrative from the analysis result verbatim>",\n'
            '    "motivation": "<why it was needed>",\n'
            '    "api_changes": "<interface changes or \'none\'>",\n'
            '    "user_impact": "<end-user effect>"\n'
            '  },'
        )
    else:
        feature_schema = '  "feature_section": null,'

    user = f"""Commit type : {commit_type}
Commit SHA  : {commit_sha}
Commit title: {title}

ANALYSIS RESULT:
{json.dumps(analysis, indent=2)}

PR REVIEW RESULT:
{json.dumps(review, indent=2)}

TEST GENERATION RESULT:
{json.dumps(testgen, indent=2)}

RELEVANT CODE CONTEXT:
{context}

Write a ChangeRecord as JSON with exactly this structure:
{{
{bug_schema}
{feature_schema}
  "review_summary": "<use the review narrative if present, otherwise summarise the key findings from the PR review in 3-4 sentences>",
  "test_coverage": "<if the TEST GENERATION RESULT has a function_name field, tests were generated — write: 'N tests for function_name covering: covered_cases'. If testgen is empty, write: 'no tests generated'>",
  "recommendation": "<one specific, actionable recommendation grounded in THIS commit — name the exact file or function involved, describe the concrete technique or guard to add, and explain why it prevents THIS class of problem. BAD: 'Ensure input validation is thorough.' GOOD: 'Add a None-check at the top of `aclose()` in `httpx/_models.py` before accessing `self._stream`, since async teardown paths receive partially-initialised objects when connections drop mid-request.'>",
  "affected_files": ["<file path>", ...]
}}"""

    raw = llm.chat(SYSTEM, user, temperature=0.1, max_tokens=1200)

    try:
        data = extract_json(raw)

        bug_sec = None
        if commit_type in ("bug", "mixed") and isinstance(data.get("bug_section"), dict):
            bs = data["bug_section"]
            bug_sec = BugSection(
                **{k: v for k, v in bs.items() if k in BugSection.model_fields}
            )
            if not bug_sec.narrative:
                bug_sec.narrative = analysis.get("narrative", "")

        feat_sec = None
        if commit_type in ("feature", "mixed") and isinstance(data.get("feature_section"), dict):
            fs = data["feature_section"]
            feat_sec = FeatureSection(
                **{k: v for k, v in fs.items() if k in FeatureSection.model_fields}
            )
            if not feat_sec.narrative:
                feat_sec.narrative = analysis.get("narrative", "")

        return ChangeRecord(
            commit_sha=commit_sha,
            type=commit_type,
            classifier_confidence=confidence,
            bug_section=bug_sec,
            feature_section=feat_sec,
            review_summary=data.get("review_summary", ""),
            test_coverage=data.get("test_coverage", ""),
            recommendation=data.get("recommendation", ""),
            affected_files=data.get("affected_files", affected),
            retrieved_context=[c.source for c in chunks],
            retrieval_query=query,
        )

    except Exception:
        # Graceful fallback — reconstruct from analysis directly
        bug_sec = None
        feat_sec = None

        if commit_type in ("bug", "mixed"):
            bug_sec = BugSection(
                severity=analysis.get("severity", "unknown"),
                narrative=analysis.get("narrative", ""),
                root_cause=analysis.get("root_cause", ""),
                affected_files=analysis.get("affected_files") or analysis.get("bug_affected_files") or affected,
            )
        if commit_type in ("feature", "mixed"):
            feat_sec = FeatureSection(
                feature_name=analysis.get("feature_name", title),
                narrative=analysis.get("narrative", ""),
                motivation=analysis.get("motivation", ""),
                api_changes=analysis.get("api_changes", ""),
                user_impact=analysis.get("user_impact", ""),
            )

        return ChangeRecord(
            commit_sha=commit_sha,
            type=commit_type,
            classifier_confidence=confidence,
            bug_section=bug_sec,
            feature_section=feat_sec,
            affected_files=affected,
            retrieved_context=[c.source for c in chunks],
            retrieval_query=query,
        )
