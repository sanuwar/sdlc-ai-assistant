"""
agents/classifier.py

Step 0 of the pipeline.  Classifies a commit message as:
  bug     — fixes a known defect
  feature — adds new functionality or refactors
  mixed   — both bug fix and feature in the same commit
  skip    — infra, CI, docs, cosmetic (harvester discards these)

Strategy:
  1. Keyword match  → high confidence, free
  2. LLM fallback   → low confidence, used when neither bug nor feature
                       keywords match (vague or uncommonly worded commits)
"""

from pydantic import BaseModel
import config.llm as llm
from agents._utils import extract_json


SKIP_KEYWORDS = {
    "ci", "cd", "workflow", "actions",
    "readme", "docs", "documentation", "changelog",
    "typo", "whitespace", "lint", "format", "style",
    "bump", "release", "version", "merge", "revert", "chore",
}

BUG_KEYWORDS = {
    "fix", "bug", "error", "issue", "patch",
    "correct", "resolve", "broken", "crash",
    "failure", "invalid", "wrong",
}

FEATURE_KEYWORDS = {
    "add", "implement", "introduce", "support",
    "new", "feature", "enhance", "extend",
    "improve", "allow", "enable", "expose", "provide",
    "refactor",
}

_SYSTEM = """You are a git commit classifier. Given a commit message, classify it as exactly one of:
- "bug"     : fixes a defect, error, or unexpected behaviour
- "feature" : adds new functionality, refactors, or enhances existing capability
- "mixed"   : both fixes a bug AND adds/enhances functionality in the same commit
- "skip"    : infrastructure, CI, docs, cosmetic, release, or revert commits

Return ONLY valid JSON: {"type": "bug|feature|mixed|skip", "reasoning": "<one sentence>"}"""


class ClassifierResult(BaseModel):
    type: str = "feature"       # bug | feature | mixed | skip
    confidence: str = "high"    # high | low
    reasoning: str = ""


def classify(message: str) -> ClassifierResult:
    first_line = message.split("\n")[0].lower()

    if any(kw in first_line for kw in SKIP_KEYWORDS):
        return ClassifierResult(
            type="skip", confidence="high",
            reasoning="matched skip keywords (CI/docs/cosmetic)",
        )

    has_bug     = any(kw in first_line for kw in BUG_KEYWORDS)
    has_feature = any(kw in first_line for kw in FEATURE_KEYWORDS)

    if has_bug and has_feature:
        return ClassifierResult(
            type="mixed", confidence="high",
            reasoning="matched both bug and feature keywords",
        )
    if has_bug:
        return ClassifierResult(
            type="bug", confidence="high",
            reasoning="matched bug keywords",
        )
    if has_feature:
        return ClassifierResult(
            type="feature", confidence="high",
            reasoning="matched feature keywords",
        )

    # Neither set matched — LLM decides
    return _llm_classify(message)


def _llm_classify(message: str) -> ClassifierResult:
    try:
        raw  = llm.chat(_SYSTEM, f'Commit message: "{message.strip()}"', temperature=0, max_tokens=120)
        data = extract_json(raw)
        return ClassifierResult(
            type=data.get("type", "feature"),
            confidence="low",
            reasoning=data.get("reasoning", "LLM classification (no keyword match)"),
        )
    except Exception:
        return ClassifierResult(
            type="feature", confidence="low",
            reasoning="LLM fallback failed — defaulted to feature",
        )
