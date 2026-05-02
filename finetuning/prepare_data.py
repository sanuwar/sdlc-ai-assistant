"""
finetuning/prepare_data.py

Reads eval results from evals/results/, extracts low-scoring cases
(task_correctness < threshold), and formats them as instruction-tuning pairs
saved to finetuning/train.jsonl.

Run this locally; then upload train.jsonl to your cloud training environment.

Usage:
    python -m finetuning.prepare_data
    python -m finetuning.prepare_data --threshold 0.6 --results evals/results
"""

import json
from pathlib import Path

import typer
from rich.console import Console
from rich.table import Table

app = typer.Typer()
console = Console()


# ── Instruction-tuning templates ──────────────────────────────────────────────
# Each agent type has a prompt template that reconstructs the "instruction"
# from the fixture payload so the fine-tuned model learns the task framing.

def _build_review_instruction(fixture: dict) -> str:
    diff = fixture.get("diff", "")
    repo = fixture.get("repo", "")
    return (
        f"You are a senior code reviewer for the {repo} repository.\n"
        f"Review the following PR diff and return a JSON object with 'comments' "
        f"(list of {{file, line_range, severity, comment, suggestion}}) and 'summary'.\n\n"
        f"PR diff:\n{diff}"
    )


def _build_bug_instruction(fixture: dict) -> str:
    return (
        "You are an experienced engineer performing bug triage.\n"
        "Return a JSON object with: severity, root_cause, affected_files, "
        "suggested_fix, confidence_score.\n\n"
        f"Bug title: {fixture.get('title', '')}\n\n"
        f"Bug description:\n{fixture.get('body', '')}"
    )


def _build_testgen_instruction(fixture: dict) -> str:
    return (
        f"Generate pytest test cases for the function `{fixture.get('function_name', '')}` "
        f"in `{fixture.get('file_path', '')}`.\n"
        "Return a JSON object with: generated_tests (string), test_count, covered_cases.\n\n"
        f"Function source:\n```python\n{fixture.get('source', '')}\n```"
    )


def _build_docgen_instruction(fixture: dict) -> str:
    commits = fixture.get("commits", [])
    commit_block = "\n".join(f"- {c.get('sha','')[:7]} {c.get('message','')}" for c in commits)
    modules = "\n".join(f"- {m}" for m in fixture.get("sparse_modules", []))
    return (
        "Write module-level docstrings and a changelog entry.\n"
        "Return a JSON object with: module_docstrings (dict of file→docstring), changelog.\n\n"
        f"Modules:\n{modules}\n\nRecent commits:\n{commit_block}"
    )


_INSTRUCTION_BUILDERS = {
    "pull_request": _build_review_instruction,
    "bug_report":   _build_bug_instruction,
    "testgen":      _build_testgen_instruction,
    "docgen":       _build_docgen_instruction,
}


def _to_alpaca(instruction: str, output: str) -> dict:
    return {"instruction": instruction, "input": "", "output": output}


# ── Main ───────────────────────────────────────────────────────────────────────

@app.command()
def main(
    results_dir: Path = typer.Option(Path("evals/results"), help="Eval results directory"),
    fixtures_dir: Path = typer.Option(Path("tests/fixtures"), help="Fixture directory"),
    out: Path = typer.Option(Path("finetuning/train.jsonl"), help="Output JSONL file"),
    threshold: float = typer.Option(0.6, help="task_correctness threshold; cases below become training data"),
):
    """
    Extract low-scoring eval cases and format them as instruction-tuning pairs.
    Saves to finetuning/train.jsonl in Alpaca format.
    """
    # Find the most recent eval results file
    result_files = sorted(results_dir.glob("run_*.json"))
    if not result_files:
        console.print(f"[red]No eval results found in {results_dir}[/red]")
        console.print("Run: python -m evals.harness  first")
        raise typer.Exit(1)

    latest = result_files[-1]
    console.print(f"Reading results from [cyan]{latest}[/cyan]")
    results = json.loads(latest.read_text())

    cases = results.get("cases", [])
    low_scoring = [
        c for c in cases
        if c.get("error") is None
        and c.get("task_correctness") is not None
        and c["task_correctness"] < threshold
    ]

    console.print(
        f"Total cases: {len(cases)}  |  "
        f"Below threshold ({threshold}): [yellow]{len(low_scoring)}[/yellow]"
    )

    if not low_scoring:
        console.print("[green]No low-scoring cases — nothing to add to training data.[/green]")
        return

    # Load fixture files by name for their payloads
    fixture_by_name = {}
    for fpath in fixtures_dir.rglob("*.json"):
        fixture_by_name[fpath.name] = json.loads(fpath.read_text())

    pairs: list[dict] = []
    skipped = 0
    for case in low_scoring:
        fixture_name = case.get("fixture", "")
        fixture = fixture_by_name.get(fixture_name)
        if fixture is None:
            skipped += 1
            continue

        event = fixture.get("event", "")
        builder = _INSTRUCTION_BUILDERS.get(event)
        if builder is None:
            skipped += 1
            continue

        expected = fixture.get("expected_output")
        if not expected:
            # No ground truth — skip (can't supervise without a target)
            skipped += 1
            continue

        instruction = builder(fixture)
        output = expected if isinstance(expected, str) else json.dumps(expected)
        pairs.append(_to_alpaca(instruction, output))

    out.parent.mkdir(parents=True, exist_ok=True)
    with out.open("w") as f:
        for pair in pairs:
            f.write(json.dumps(pair) + "\n")

    console.print(f"[green]Wrote {len(pairs)} training pairs → {out}[/green]")
    if skipped:
        console.print(
            f"[yellow]Skipped {skipped} cases (missing fixture, unknown event, or no expected_output)[/yellow]"
        )
    console.print(
        "\nNext step: copy finetuning/train.jsonl to your cloud training environment "
        "and run: python -m finetuning.train"
    )

    # Summary
    table = Table(title="Training pairs by event type")
    table.add_column("Event")
    table.add_column("Count", justify="right")
    for event in set(_INSTRUCTION_BUILDERS):
        n = sum(1 for p in pairs if event in p.get("instruction", ""))
        table.add_row(event, str(n))
    console.print(table)


if __name__ == "__main__":
    app()
