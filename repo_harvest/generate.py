"""
repo_harvest/generate.py

CLI that generates realistic JSON fixture payloads for all four agents
without needing real GitHub API access. Reads from a local repo clone.

Usage:
    python -m repo_harvest.generate all --repo ./data/httpx --github-repo encode/httpx
    python -m repo_harvest.generate all --repo ./data/httpx --github-repo encode/httpx --count 25
"""

import ast
import json
import random
from pathlib import Path
from typing import Optional

import typer
from rich.console import Console
from rich.progress import track

app = typer.Typer()
console = Console()


# ── Repo scanning ─────────────────────────────────────────────────────────────

def _collect_functions(repo_path: Path) -> list[dict]:
    """Walk repo and extract function metadata using Python's ast module."""
    functions = []
    py_files = [
        f for f in repo_path.rglob("*.py")
        if ".git" not in f.parts
        and "venv" not in f.parts
        and "__pycache__" not in f.parts
    ]
    for fpath in py_files:
        try:
            source = fpath.read_text(errors="replace")
            tree = ast.parse(source)
            lines = source.splitlines()
            for node in ast.walk(tree):
                if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                    start = node.lineno - 1
                    end = getattr(node, "end_lineno", node.lineno)
                    func_source = "\n".join(lines[start:end])
                    functions.append({
                        "file_path": str(fpath.relative_to(repo_path)),
                        "function_name": node.name,
                        "source": func_source,
                        "start_line": node.lineno,
                        "end_line": end,
                        "docstring": ast.get_docstring(node) or "",
                        "is_test": (
                            fpath.name.startswith("test_")
                            or "/tests/" in str(fpath).replace("\\", "/")
                        ),
                    })
        except Exception:
            continue
    return functions


# ── Payload builders ──────────────────────────────────────────────────────────

def _make_diff(func: dict) -> str:
    """Build a synthetic unified diff for a function."""
    fpath = func["file_path"]
    lines = func["source"].splitlines()
    start = func["start_line"]
    new_lines = list(lines)
    if new_lines and "def " in new_lines[0] and "->" not in new_lines[0]:
        new_lines[0] = new_lines[0].rstrip(":") + " -> None:"
    hunk_size = min(len(lines), 6)
    removed = "\n".join(f"-{l}" for l in lines[:hunk_size])
    added   = "\n".join(f"+{l}" for l in new_lines[:hunk_size])
    return (
        f"--- a/{fpath}\n+++ b/{fpath}\n"
        f"@@ -{start},{hunk_size} +{start},{hunk_size} @@\n"
        f"{removed}\n{added}"
    )


_BUG_TEMPLATES = [
    (
        "ConnectionError during {name}",
        "Getting `ConnectionError` when calling `{name}` with an async client and "
        "a non-zero timeout.\n```\nConnectionError: [Errno 111] Connection refused\n"
        "  File \"{file}\", line {line}, in {name}\n```\n"
        "Reproduces with: `await client.{name}(url, timeout=5.0)`",
    ),
    (
        "TypeError in {name} with None input",
        "`{name}` raises `TypeError: argument of type 'NoneType' is not iterable` "
        "when passed `None` instead of the expected type.\n```\n"
        "TypeError: argument of type 'NoneType' is not iterable\n"
        "  File \"{file}\", line {line}\n```",
    ),
    (
        "{name} returns unexpected status code",
        "Expected HTTP 200 but `{name}` returns 404 intermittently under concurrency. "
        "Suspect a race condition near `{file}` line {line}.",
    ),
    (
        "Memory growth when using {name} in a loop",
        "Long-running process calling `{name}` repeatedly shows steady memory growth. "
        "Resources defined in `{file}` may not be released correctly.",
    ),
    (
        "{name} ignores redirect on POST",
        "After a 301 redirect, `{name}` does not follow the redirect and returns "
        "the redirect response directly instead of the final resource. "
        "See `{file}` around line {line}.",
    ),
]


def _make_bug(func: dict) -> dict:
    title_tmpl, body_tmpl = random.choice(_BUG_TEMPLATES)
    return {
        "event": "bug_report",
        "title": title_tmpl.format(name=func["function_name"]),
        "body": body_tmpl.format(
            name=func["function_name"],
            file=func["file_path"],
            line=func["start_line"],
        ),
        "labels": random.sample(
            ["bug", "async", "performance", "regression", "needs-triage", "timeout"], k=2
        ),
        "expected_output": None,
    }


def _make_review(func: dict, github_repo: str) -> dict:
    return {
        "event": "pull_request",
        "repo": github_repo,
        "diff": _make_diff(func),
        "changed_files": [func["file_path"]],
        "pr_number": random.randint(100, 9999),
        "expected_output": None,
    }


def _make_testgen(func: dict) -> dict:
    return {
        "event": "testgen",
        "file_path": func["file_path"],
        "function_name": func["function_name"],
        "source": func["source"],
        "expected_output": None,
    }


_COMMIT_MESSAGES = [
    "fix: handle timeout edge case in request loop",
    "feat: add automatic retry on 503 responses",
    "refactor: simplify auth header construction",
    "fix: correct cookie domain matching logic",
    "perf: reuse connection pool across redirects",
    "fix: prevent header injection via newline stripping",
    "feat: support brotli content-encoding",
    "chore: remove deprecated sync send path",
]


def _make_docgen(funcs: list[dict]) -> dict:
    sparse_files = [f["file_path"] for f in funcs if not f["docstring"]]
    unique_sparse = list(dict.fromkeys(sparse_files))[:3]
    if not unique_sparse:
        unique_sparse = list(dict.fromkeys(f["file_path"] for f in funcs))[:2]

    commits = [
        {"sha": format(random.randint(0, 0xFFFFFF), "06x"), "message": msg}
        for msg in random.sample(_COMMIT_MESSAGES, k=min(3, len(_COMMIT_MESSAGES)))
    ]
    return {
        "event": "docgen",
        "commits": commits,
        "sparse_modules": unique_sparse,
        "expected_output": None,
    }


# ── Shared options ────────────────────────────────────────────────────────────

def _load_funcs(repo: Path) -> tuple[list[dict], list[dict]]:
    """Scan repo and return (all_funcs, non_test_funcs). Exits on failure."""
    if not repo.exists():
        console.print(f"[red]Repo path does not exist: {repo}[/red]")
        raise typer.Exit(1)
    console.print(f"Scanning [cyan]{repo}[/cyan]...")
    funcs = _collect_functions(repo)
    if not funcs:
        console.print("[red]No Python functions found — check the repo path[/red]")
        raise typer.Exit(1)
    non_test = [f for f in funcs if not f["is_test"]] or funcs
    console.print(
        f"Found [green]{len(funcs)}[/green] functions "
        f"({len(non_test)} non-test) across "
        f"{len(set(f['file_path'] for f in funcs))} files"
    )
    return funcs, non_test


def _write_fixtures(out_dir: Path, agent_type: str, maker, count: int):
    out_dir.mkdir(parents=True, exist_ok=True)
    for i in track(range(count), description=f"Generating {agent_type}..."):
        (out_dir / f"{agent_type}_{i + 1:03d}.json").write_text(
            json.dumps(maker(), indent=2)
        )
    console.print(f"  [green]{count}[/green] fixtures → {out_dir}")


# ── CLI ───────────────────────────────────────────────────────────────────────
# Four individual subcommands + one "all" command.
# Having multiple commands forces Typer into multi-command mode so each
# subcommand name (including "all") is properly recognised.

@app.command("all")
def generate_all(
    repo: Path = typer.Option(..., help="Path to local repo clone"),
    github_repo: str = typer.Option(..., "--github-repo", help="GitHub repo slug, e.g. encode/httpx"),
    count: int = typer.Option(10, help="Number of fixtures per agent type"),
    output: Path = typer.Option(Path("tests/fixtures"), help="Output directory"),
):
    """Generate fixture JSON payloads for all four agents."""
    funcs, non_test = _load_funcs(repo)
    specs = {
        "reviews": lambda: _make_review(random.choice(non_test), github_repo),
        "bugs":    lambda: _make_bug(random.choice(non_test)),
        "testgen": lambda: _make_testgen(random.choice(non_test)),
        "docgen":  lambda: _make_docgen(random.choices(funcs, k=30)),
    }
    for agent_type, maker in specs.items():
        _write_fixtures(output / agent_type, agent_type, maker, count)
    console.print("[bold green]All fixtures written.[/bold green]")


@app.command("reviews")
def generate_reviews(
    repo: Path = typer.Option(..., help="Path to local repo clone"),
    github_repo: str = typer.Option(..., "--github-repo", help="GitHub repo slug"),
    count: int = typer.Option(10, help="Number of fixtures"),
    output: Path = typer.Option(Path("tests/fixtures"), help="Output directory"),
):
    """Generate PR review fixtures only."""
    _, non_test = _load_funcs(repo)
    _write_fixtures(output / "reviews", "reviews",
                    lambda: _make_review(random.choice(non_test), github_repo), count)


@app.command("bugs")
def generate_bugs(
    repo: Path = typer.Option(..., help="Path to local repo clone"),
    count: int = typer.Option(10, help="Number of fixtures"),
    output: Path = typer.Option(Path("tests/fixtures"), help="Output directory"),
):
    """Generate bug triage fixtures only."""
    _, non_test = _load_funcs(repo)
    _write_fixtures(output / "bugs", "bugs",
                    lambda: _make_bug(random.choice(non_test)), count)


@app.command("testgen")
def generate_testgen(
    repo: Path = typer.Option(..., help="Path to local repo clone"),
    count: int = typer.Option(10, help="Number of fixtures"),
    output: Path = typer.Option(Path("tests/fixtures"), help="Output directory"),
):
    """Generate test-generation fixtures only."""
    _, non_test = _load_funcs(repo)
    _write_fixtures(output / "testgen", "testgen",
                    lambda: _make_testgen(random.choice(non_test)), count)


@app.command("docgen")
def generate_docgen(
    repo: Path = typer.Option(..., help="Path to local repo clone"),
    count: int = typer.Option(10, help="Number of fixtures"),
    output: Path = typer.Option(Path("tests/fixtures"), help="Output directory"),
):
    """Generate doc-generation fixtures only."""
    funcs, _ = _load_funcs(repo)
    _write_fixtures(output / "docgen", "docgen",
                    lambda: _make_docgen(random.choices(funcs, k=30)), count)


if __name__ == "__main__":
    app()
