"""
evals/harness.py

Evaluation harness for all four agents.

Metrics:
  1. faithfulness      — RAGAS: does the answer stick to the retrieved chunks?
  2. context_relevance — RAGAS: were the right chunks retrieved for the query?
  3. task_correctness  — keyword overlap vs expected_output (heuristic, no LLM needed)

RAGAS requires an LLM to grade faithfulness / context_relevance.
By default it uses OpenAI (set OPENAI_API_KEY).
Pass --skip-ragas to only compute task_correctness.

Usage:
    python -m evals.harness
    python -m evals.harness --skip-ragas
    python -m evals.harness --fixtures data/fixtures --out evals/results
"""

import json
import time
import logging
from datetime import datetime
from pathlib import Path
from typing import Any

import typer
from rich.console import Console
from rich.table import Table
from dotenv import load_dotenv

load_dotenv()

log = logging.getLogger(__name__)
console = Console()
app = typer.Typer()

# ── Agent dispatch ─────────────────────────────────────────────────────────────

_EVENT_MAP = {
    "pipeline": "agents.pipeline",
    # Individual agents kept for direct webhook/API use but not evaluated standalone
    "pull_request": "agents.review",
    "bug_report":   "agents.bug_triage",
    "testgen":      "agents.testgen",
}


def _run_agent(payload: dict) -> tuple[Any, list[str], str]:
    """Return (result_model, retrieved_context_sources, retrieval_query)."""
    import importlib
    event = payload.get("event", "")
    module_path = _EVENT_MAP.get(event)
    if module_path is None:
        raise ValueError(f"Unknown event: {event}")
    module = importlib.import_module(module_path)
    result = module.run(payload)
    return (
        result,
        getattr(result, "retrieved_context", []),
        getattr(result, "retrieval_query", ""),
    )


# ── Metrics ────────────────────────────────────────────────────────────────────

def _task_correctness(answer: str, expected: str | None) -> float | None:
    """Simple keyword overlap score (0–1).  Returns None when no expected output."""
    if not expected:
        return None
    expected_tokens = set(expected.lower().split())
    answer_tokens   = set(answer.lower().split())
    if not expected_tokens:
        return 1.0
    return len(expected_tokens & answer_tokens) / len(expected_tokens)


def _score_one(question: str, answer: str, contexts: list[str], client) -> dict:
    """
    Score a single case for faithfulness and context relevance via OpenAI.

    Faithfulness  — is every claim in the answer supported by the retrieved context?
    Ctx Relevance — does the retrieved context actually address the question?
    """
    ctx_block = "\n---\n".join(contexts[:5]) if contexts else "(none)"
    prompt = f"""You are an evaluation assistant. Score the following on two metrics.

QUESTION: {question}

RETRIEVED CONTEXT:
{ctx_block}

ANSWER:
{answer[:1500]}

Return ONLY valid JSON with this exact schema:
{{
  "faithfulness": <float 0.0-1.0>,
  "context_relevance": <float 0.0-1.0>,
  "faithfulness_reason": "<one sentence>",
  "context_relevance_reason": "<one sentence>"
}}

Faithfulness: 1.0 = every claim in the answer is supported by the context. 0.0 = answer ignores or contradicts context.
Context relevance: 1.0 = context directly addresses the question. 0.0 = context is unrelated."""

    resp = client.chat.completions.create(
        model="gpt-4o-mini",
        messages=[{"role": "user", "content": prompt}],
        temperature=0,
        max_tokens=300,
        response_format={"type": "json_object"},
    )
    import json as _json
    data = _json.loads(resp.choices[0].message.content)
    return {
        "faithfulness":      float(data.get("faithfulness", 0)),
        "context_relevance": float(data.get("context_relevance", 0)),
    }


def _llm_score(
    questions: list[str],
    answers: list[str],
    contexts: list[list[str]],
) -> dict[str, float]:
    """
    Score faithfulness and context relevance using direct OpenAI calls.
    Returns averages across all cases, or empty dict on failure.
    """
    import os
    api_key = os.getenv("OPENAI_API_KEY") or os.getenv("LLM_API_KEY")
    if not api_key:
        console.print("[yellow]No OPENAI_API_KEY set — skipping LLM metrics[/yellow]")
        return {}
    try:
        from openai import OpenAI
        client = OpenAI(api_key=api_key)
        faith_scores, ctx_scores = [], []
        for q, a, c in zip(questions, answers, contexts):
            if not a:
                continue
            scores = _score_one(q, a, c, client)
            faith_scores.append(scores["faithfulness"])
            ctx_scores.append(scores["context_relevance"])
        if not faith_scores:
            return {}
        return {
            "faithfulness":      round(sum(faith_scores) / len(faith_scores), 4),
            "context_relevance": round(sum(ctx_scores)   / len(ctx_scores),   4),
        }
    except Exception as exc:
        import traceback
        console.print(f"[yellow]LLM scoring failed: {exc}[/yellow]")
        console.print(f"[yellow]{traceback.format_exc()}[/yellow]")
        return {}


# ── Harness ────────────────────────────────────────────────────────────────────

def run_all(
    fixtures_dir: Path = Path("data/fixtures"),
    out_dir: Path = Path("evals/results"),
    skip_ragas: bool = False,
) -> dict:
    """
    Load all fixture JSON files, run each through its agent, score, and save.
    Returns the full results dict.
    """
    out_dir.mkdir(parents=True, exist_ok=True)

    fixture_files = sorted(fixtures_dir.rglob("*.json"))
    if not fixture_files:
        console.print(f"[red]No fixture files found in {fixtures_dir}[/red]")
        return {}

    console.print(f"Found [cyan]{len(fixture_files)}[/cyan] fixtures")

    cases: list[dict] = []
    ragas_questions: list[str] = []
    ragas_answers:   list[str] = []
    ragas_contexts:  list[list[str]] = []

    for fpath in fixture_files:
        payload = json.loads(fpath.read_text())
        event = payload.get("event", "unknown")
        expected = payload.get("expected_output")

        t0 = time.perf_counter()
        try:
            result, ctx_sources, query = _run_agent(payload)
            answer_str = result.model_dump_json()
            error = None
        except Exception as exc:
            answer_str = ""
            ctx_sources = []
            query = ""
            error = str(exc)
            log.warning("Agent error for %s: %s", fpath.name, exc)

        elapsed_ms = round((time.perf_counter() - t0) * 1000)
        tc = _task_correctness(answer_str, str(expected) if expected else None)

        case = {
            "fixture": fpath.name,
            "event":   event,
            "elapsed_ms": elapsed_ms,
            "task_correctness": tc,
            "faithfulness": None,
            "context_relevance": None,
            "error": error,
        }
        cases.append(case)

        if not error and ctx_sources:
            ragas_questions.append(query or event)
            ragas_answers.append(answer_str)
            ragas_contexts.append(ctx_sources)
        else:
            # placeholder so indices stay aligned
            ragas_questions.append(query or event)
            ragas_answers.append(answer_str or "")
            ragas_contexts.append([""])

        status = "[red]ERROR[/red]" if error else "[green]ok[/green]"
        console.print(f"  {status}  {fpath.name}  ({elapsed_ms}ms)")

    # RAGAS batch scoring
    if not skip_ragas and any(c["error"] is None for c in cases):
        console.print("Running RAGAS metrics...")
        ragas_scores = _llm_score(ragas_questions, ragas_answers, ragas_contexts)
        if ragas_scores:
            for case in cases:
                if case["error"] is None:
                    case["faithfulness"]      = ragas_scores.get("faithfulness")
                    case["context_relevance"] = ragas_scores.get("context_relevance")

    # Per-agent averages
    agent_averages: dict[str, dict] = {}
    for event_key in set(c["event"] for c in cases):
        group = [c for c in cases if c["event"] == event_key and c["error"] is None]
        if not group:
            continue
        def _avg(key: str) -> float | None:
            vals = [c[key] for c in group if c[key] is not None]
            return round(sum(vals) / len(vals), 4) if vals else None

        agent_averages[event_key] = {
            "n": len(group),
            "task_correctness":  _avg("task_correctness"),
            "faithfulness":      _avg("faithfulness"),
            "context_relevance": _avg("context_relevance"),
            "avg_elapsed_ms":    round(sum(c["elapsed_ms"] for c in group) / len(group)),
        }

    results = {
        "timestamp": datetime.utcnow().isoformat(),
        "total_cases": len(cases),
        "agent_averages": agent_averages,
        "cases": cases,
    }

    ts = datetime.utcnow().strftime("%Y%m%d_%H%M%S")
    out_path = out_dir / f"run_{ts}.json"
    out_path.write_text(json.dumps(results, indent=2))
    console.print(f"[green]Results saved -> {out_path}[/green]")

    # Summary table
    table = Table(title="Eval Results", show_lines=True)
    table.add_column("Agent")
    table.add_column("N", justify="right")
    table.add_column("Task Corr.", justify="right")
    table.add_column("Faithfulness", justify="right")
    table.add_column("Ctx Relevance", justify="right")
    table.add_column("Avg ms", justify="right")
    for event_key, avgs in agent_averages.items():
        table.add_row(
            event_key,
            str(avgs["n"]),
            str(avgs["task_correctness"] or "-"),
            str(avgs["faithfulness"] or "-"),
            str(avgs["context_relevance"] or "-"),
            str(avgs["avg_elapsed_ms"]),
        )
    console.print(table)

    return results


# ── CLI ────────────────────────────────────────────────────────────────────────

@app.command()
def main(
    fixtures: Path = typer.Option(Path("data/fixtures"), help="Fixture directory"),
    out: Path = typer.Option(Path("evals/results"), help="Results output directory"),
    skip_ragas: bool = typer.Option(False, help="Skip RAGAS metrics (no OpenAI key needed)"),
):
    """Run the eval harness against all fixture files."""
    run_all(fixtures_dir=fixtures, out_dir=out, skip_ragas=skip_ragas)


if __name__ == "__main__":
    app()
