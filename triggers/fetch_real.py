"""
triggers/fetch_real.py

Extracts real bug-fix commits from a local git repo clone to create
annotated fixture files with ground-truth expected_output.

No GitHub API needed — reads directly from the local git history.

Usage:
    python -m triggers.fetch_real --repo ./data/httpx --count 20
    python -m triggers.fetch_real --repo ./data/httpx --count 20 --out tests/fixtures
"""

import json
import re
from pathlib import Path

import typer
from rich.console import Console
from rich.progress import track
from dotenv import load_dotenv

load_dotenv()

app = typer.Typer()
console = Console()

# Keywords that indicate a bug-fix commit
FIX_KEYWORDS = {"fix", "bug", "error", "issue", "patch", "correct", "resolve", "broken"}


# ── Git helpers ───────────────────────────────────────────────────────────────

def _is_fix_commit(message: str) -> bool:
    first_line = message.split("\n")[0].lower()
    return any(kw in first_line for kw in FIX_KEYWORDS)


def _get_diff(repo, commit) -> tuple[str, list[str]]:
    """Return (unified_diff_string, changed_python_files) for a commit."""
    try:
        if commit.parents:
            diff_text = repo.git.diff(
                commit.parents[0].hexsha,
                commit.hexsha,
                unified=3,
            )
        else:
            diff_text = repo.git.show(commit.hexsha, "--format=", unified=3)
    except Exception as exc:
        console.print(f"[yellow]diff failed for {commit.hexsha[:7]}: {exc}[/yellow]")
        diff_text = ""

    # Pull changed file names from diff header lines
    changed_files = [
        line[6:] for line in diff_text.splitlines()
        if line.startswith("+++ b/") and line.endswith(".py")
    ]

    # Cap size so fixtures stay reasonable
    if len(diff_text) > 4000:
        diff_text = diff_text[:4000] + "\n... (truncated)"

    return diff_text, changed_files


# ── Fixture builders ──────────────────────────────────────────────────────────

def _build_bug_fixture(commit) -> dict:
    lines = commit.message.strip().split("\n")
    title = lines[0].strip()
    body  = "\n".join(lines[1:]).strip()

    return {
        "event":  "bug_report",
        "title":  title,
        "body":   body if body else f"Bug described in commit {commit.hexsha[:7]}: {title}",
        "labels": ["bug"],
        "commit_sha":      commit.hexsha[:7],
        "expected_output": body if body else title,
    }


def _build_review_fixture(commit, diff: str, changed_files: list[str], repo_slug: str) -> dict:
    lines = commit.message.strip().split("\n")
    title = lines[0].strip()
    body  = "\n".join(lines[1:]).strip()
    expected = f"{title}. {body}".strip(". ") if body else title

    return {
        "event":         "pull_request",
        "repo":          repo_slug,
        "diff":          diff,
        "changed_files": changed_files,
        "pr_number":     0,
        "commit_sha":    commit.hexsha[:7],
        "expected_output": expected,
    }


# ── CLI ───────────────────────────────────────────────────────────────────────

@app.command()
def main(
    repo:      Path = typer.Option(Path("./data/httpx"), help="Path to local repo clone"),
    count:     int  = typer.Option(20, help="Number of fix commits to extract"),
    out:       Path = typer.Option(Path("tests/fixtures"), help="Output directory"),
    repo_slug: str  = typer.Option("encode/httpx", help="Repo name for fixture metadata"),
    max_scan:  int  = typer.Option(500, help="How many commits to scan for fix keywords"),
):
    """
    Scan local git history for bug-fix commits and write annotated fixture files
    with ground-truth expected_output for bug_triage and review agents.
    """
    import git

    if not repo.exists():
        console.print(f"[red]Repo not found: {repo}[/red]")
        raise typer.Exit(1)

    console.print(f"Opening repo at [cyan]{repo}[/cyan]...")
    git_repo = git.Repo(repo)

    console.print(f"Scanning last [cyan]{max_scan}[/cyan] commits for fix keywords...")
    all_commits = list(git_repo.iter_commits("HEAD", max_count=max_scan))
    fix_commits = [
        c for c in all_commits
        if _is_fix_commit(c.message)
        and len(c.parents) == 1        # skip merge commits
    ]
    console.print(
        f"Found [green]{len(fix_commits)}[/green] fix commits "
        f"out of {len(all_commits)} scanned"
    )

    if not fix_commits:
        console.print("[red]No fix commits found — try increasing --max-scan[/red]")
        raise typer.Exit(1)

    # Take up to `count` commits
    selected = fix_commits[:count]

    bug_dir = out / "bugs"
    pr_dir  = out / "reviews"
    bug_dir.mkdir(parents=True, exist_ok=True)
    pr_dir.mkdir(parents=True, exist_ok=True)

    bugs_written = 0
    prs_written  = 0

    for commit in track(selected, description="Extracting fixtures..."):
        sha = commit.hexsha[:7]
        title = commit.message.split("\n")[0][:60]
        console.print(f"  {sha}  {title}")

        diff, changed_files = _get_diff(git_repo, commit)

        # Always write the bug fixture
        bug = _build_bug_fixture(commit)
        (bug_dir / f"real_bug_{sha}.json").write_text(json.dumps(bug, indent=2))
        bugs_written += 1

        # Only write review fixture if there's a meaningful diff
        if diff and changed_files:
            pr = _build_review_fixture(commit, diff, changed_files, repo_slug)
            (pr_dir / f"real_pr_{sha}.json").write_text(json.dumps(pr, indent=2))
            prs_written += 1

    console.print(
        f"\n[bold green]Done.[/bold green]\n"
        f"  Bug fixtures    : {bugs_written}  -> {bug_dir}\n"
        f"  Review fixtures : {prs_written}  -> {pr_dir}"
    )
    console.print(
        "\nAll fixtures have [cyan]expected_output[/cyan] filled in.\n"
        "Run the eval harness to get real task_correctness scores:\n"
        "  python -m evals.harness --skip-ragas"
    )


if __name__ == "__main__":
    app()
