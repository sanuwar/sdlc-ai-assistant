"""
finetuning/prepare_data.py

Reads per-run eval results from evals/results/ and builds instruction-tuning
training pairs in Alpaca format.

Strategy — self-distillation from high-scoring runs:
    We use the pipeline's OWN outputs as training targets, but only from runs
    that scored well on eval (overall_score >= threshold, default 0.75).
    The intuition: if the model produced a high-quality ChangeRecord on run X,
    we teach it to reliably produce that same quality every time, on similar inputs.

    Input  : commit_title + diff + changed_files + commit_type
    Output : the ChangeRecord JSON from that high-scoring run

    This is different from the original design (low-scoring + expected_output)
    because we never had hand-written ground-truth outputs. High-scoring runs ARE
    our ground truth — the eval metrics told us they were good.

Run this locally after evaluating several pipeline runs.
Then upload train.jsonl to Colab and run train.py there.

Usage:
    python -m finetuning.prepare_data
    python -m finetuning.prepare_data --threshold 0.75 --results evals/results
    python -m finetuning.prepare_data --threshold 0.6   # looser — more training pairs
"""

import json
from pathlib import Path

import typer
from rich.console import Console
from rich.table import Table

app = typer.Typer()
console = Console()


# ── Alpaca formatting ─────────────────────────────────────────────────────────

SYSTEM_INSTRUCTION = (
    "You are an SDLC AI assistant. Given a {commit_type} commit, analyze it and "
    "return a JSON ChangeRecord with the following fields:\n"
    "  - affected_files: list of file paths touched by this commit\n"
    "  - review_summary: one paragraph code review\n"
    "  - test_coverage: description of what tests were generated\n"
    "  - recommendation: a specific, actionable improvement (name the exact file and function)\n"
    "  - bug_section (bugs/mixed only): {{ severity, narrative, root_cause, affected_files, suggested_fix }}\n"
    "  - feature_section (features/mixed only): {{ feature_name, narrative, motivation, api_changes, user_impact }}\n"
    "Return ONLY valid JSON. No markdown fences."
)


def _build_input(record: dict) -> str:
    """Build the user-facing input from an eval record."""
    title         = record.get("commit_title", "")
    commit_type   = record.get("commit_type", "")
    changed_files = record.get("changed_files", [])
    diff          = record.get("diff", "")

    files_str = ", ".join(changed_files) if changed_files else "(none)"
    # Truncate diff to avoid blowing past max_seq_len during training
    diff_excerpt = diff[:2500] if diff else "(no diff available)"

    return (
        f"Commit type: {commit_type}\n"
        f"Commit title: {title}\n"
        f"Changed files: {files_str}\n\n"
        f"Diff:\n{diff_excerpt}"
    )


def _build_output(record: dict) -> str | None:
    """Extract the ChangeRecord from the pipeline result as the training target."""
    pr = record.get("pipeline_result", {})
    cr = pr.get("change_record")
    if not cr:
        return None
    # Strip generated_tests — it's large and the model doesn't need to reproduce it
    cr_clean = {k: v for k, v in cr.items() if k != "generated_tests"}
    return json.dumps(cr_clean, indent=2)


def _to_alpaca(instruction: str, inp: str, output: str) -> dict:
    return {"instruction": instruction, "input": inp, "output": output}


# ── Main ───────────────────────────────────────────────────────────────────────

@app.command()
def main(
    results_dir: Path = typer.Option(Path("evals/results"),          help="Directory containing eval_*.json files"),
    out: Path         = typer.Option(Path("finetuning/train.jsonl"), help="Output JSONL file (Alpaca format)"),
    threshold: float  = typer.Option(0.75,                           help="Minimum overall_score to include as training pair"),
    min_pairs: int    = typer.Option(5,                              help="Warn if fewer than this many pairs are produced"),
):
    """
    Build fine-tuning training data from high-scoring pipeline runs.

    Reads every eval_*.json file in evals/results/, keeps runs where
    overall_score >= threshold, formats them as Alpaca instruction pairs,
    and writes finetuning/train.jsonl.

    Then on Colab:
        !python train.py --data /content/train.jsonl --out /content/sdlc-lora
    """
    eval_files = sorted(results_dir.glob("eval_*.json"))
    if not eval_files:
        console.print(f"[red]No eval files found in {results_dir}[/red]")
        console.print(
            "Run several pipeline runs from the UI, evaluate them via the Eval Dashboard, "
            "then re-run this script."
        )
        raise typer.Exit(1)

    console.print(f"Found [cyan]{len(eval_files)}[/cyan] eval file(s) in {results_dir}")

    pairs: list[dict] = []
    skipped_low_score = 0
    skipped_no_cr     = 0
    type_counts: dict[str, int] = {}

    for fpath in eval_files:
        record = json.loads(fpath.read_text(encoding="utf-8"))

        overall = record.get("eval", {}).get("overall_score")
        if overall is None or overall < threshold:
            skipped_low_score += 1
            continue

        commit_type = record.get("commit_type", "unknown")
        instruction = SYSTEM_INSTRUCTION.format(commit_type=commit_type)
        inp         = _build_input(record)
        output      = _build_output(record)

        if output is None:
            skipped_no_cr += 1
            continue

        pairs.append(_to_alpaca(instruction, inp, output))
        type_counts[commit_type] = type_counts.get(commit_type, 0) + 1

    # ── Write output ──────────────────────────────────────────────────────────
    out.parent.mkdir(parents=True, exist_ok=True)
    with out.open("w", encoding="utf-8") as f:
        for pair in pairs:
            f.write(json.dumps(pair) + "\n")

    console.print(f"\n[green]Wrote {len(pairs)} training pair(s) → {out}[/green]")

    if skipped_low_score:
        console.print(
            f"[yellow]Skipped {skipped_low_score} run(s) below threshold "
            f"(overall_score < {threshold})[/yellow]"
        )
    if skipped_no_cr:
        console.print(f"[yellow]Skipped {skipped_no_cr} run(s) with no ChangeRecord[/yellow]")

    if len(pairs) < min_pairs:
        console.print(
            f"\n[yellow]Only {len(pairs)} pair(s) — consider running more fixtures through "
            f"the pipeline and evaluating them, or lower --threshold.[/yellow]"
        )

    # ── Summary table ──────────────────────────────────────────────────────────
    table = Table(title="Training pairs by commit type")
    table.add_column("Type")
    table.add_column("Pairs", justify="right")
    for t, n in sorted(type_counts.items()):
        table.add_row(t, str(n))
    console.print(table)

    console.print(
        "\n[bold]Next steps:[/bold]\n"
        "  1. Upload [cyan]finetuning/train.jsonl[/cyan] to Google Colab\n"
        "  2. Run:  [green]python train.py --data /content/train.jsonl --out /content/sdlc-lora[/green]\n"
        "  3. Download the adapter folder and place it at [cyan]finetuning/output/[/cyan]\n"
        "  4. Set [cyan]LLM_PROVIDER=finetuned[/cyan] and "
        "[cyan]LORA_ADAPTER_PATH=finetuning/output[/cyan] in .env\n"
        "  5. Re-run evals to compare base vs fine-tuned scores"
    )


if __name__ == "__main__":
    app()
