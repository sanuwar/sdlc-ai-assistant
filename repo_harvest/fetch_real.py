"""
repo_harvest/fetch_real.py

Extracts commits from a local git repo clone and writes pipeline fixtures
for the eval harness.  Each fixture contains everything the pipeline needs:
commit subject, body, diff, and changed files — in a single JSON file.

Classification uses keyword matching (same logic as agents/classifier.py)
to decide commit type (bug | feature | mixed) and skips infra/docs commits.

Usage:
    python -m repo_harvest.fetch_real --repo ./data/httpx --count 30
    python -m repo_harvest.fetch_real --repo ./data/httpx --count 30 --out data/fixtures
"""

import json
from pathlib import Path

import typer
from rich.console import Console
from rich.progress import track
from dotenv import load_dotenv

load_dotenv()

app     = typer.Typer()
console = Console()

# ── Keyword sets (mirrors agents/classifier.py) ───────────────────────────────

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


# ── Keyword classifier (no LLM — fast batch use) ─────────────────────────────

def _classify(message: str) -> str | None:
    """Return commit type or None (skip). No LLM — keyword only."""
    first = message.split("\n")[0].lower()

    if any(kw in first for kw in SKIP_KEYWORDS):
        return None

    has_bug     = any(kw in first for kw in BUG_KEYWORDS)
    has_feature = any(kw in first for kw in FEATURE_KEYWORDS)

    if has_bug and has_feature:
        return "mixed"
    if has_bug:
        return "bug"
    if has_feature:
        return "feature"
    # Not skip + no keywords = default to feature (vague but worth harvesting)
    return "feature"


# ── Git helpers ───────────────────────────────────────────────────────────────

def _get_diff(repo, commit) -> tuple[str, list[str]]:
    """Return (unified_diff_string, changed_python_files) for a commit."""
    try:
        if commit.parents:
            diff_text = repo.git.diff(commit.parents[0].hexsha, commit.hexsha, unified=3)
        else:
            diff_text = repo.git.show(commit.hexsha, "--format=", unified=3)
    except Exception as exc:
        console.print(f"[yellow]diff failed for {commit.hexsha[:7]}: {exc}[/yellow]")
        diff_text = ""

    changed_files = [
        line[6:] for line in diff_text.splitlines()
        if line.startswith("+++ b/") and line.endswith(".py")
    ]

    if len(diff_text) > 8000:
        diff_text = diff_text[:8000] + "\n... (truncated)"

    return diff_text, changed_files


# ── Fixture builder ───────────────────────────────────────────────────────────

def _build_pipeline_fixture(commit, diff: str, changed_files: list[str],
                             commit_type: str, repo_slug: str) -> dict:
    lines    = commit.message.strip().split("\n")
    title    = lines[0].strip()
    body     = "\n".join(lines[1:]).strip()
    expected = f"{title}. {body}".strip(". ") if body else title

    return {
        "event":           "pipeline",
        "commit_sha":      commit.hexsha[:7],
        "commit_type":     commit_type,          # hint for evaluation display
        "commit_title":       title,
        "commit_body":        body if body else f"Commit {commit.hexsha[:7]}: {title}",
        "diff":            diff,
        "changed_files":   changed_files,
        "repo":            repo_slug,
        "expected_output": expected,
    }


# ── CLI ───────────────────────────────────────────────────────────────────────

@app.command()
def main(
    repo:      Path = typer.Option(Path("./data/httpx"), help="Path to local repo clone"),
    count:     int  = typer.Option(30,  help="Number of fixtures to write"),
    out:       Path = typer.Option(Path("data/fixtures"), help="Output directory"),
    repo_slug: str  = typer.Option("encode/httpx", help="Repo slug for fixture metadata"),
    max_scan:  int  = typer.Option(500, help="Commits to scan (match clone depth)"),
):
    """
    Scan local git history and write pipeline fixture files for the eval harness.
    Skips infra/docs commits. Accepts bug, feature, and mixed commits.
    """
    import git

    if not repo.exists():
        console.print(f"[red]Repo not found: {repo}[/red]")
        raise typer.Exit(1)

    console.print(f"Opening repo at [cyan]{repo}[/cyan]...")
    git_repo    = git.Repo(repo)
    all_commits = list(git_repo.iter_commits("HEAD", max_count=max_scan))

    console.print(f"Scanning [cyan]{len(all_commits)}[/cyan] commits...")

    # Filter to commits with a meaningful diff and a non-skip classification
    candidates = []
    for c in all_commits:
        if len(c.parents) != 1:         # skip merge commits
            continue
        commit_type = _classify(c.message)
        if commit_type is None:         # skip infra/docs
            continue
        candidates.append((c, commit_type))

    console.print(
        f"Found [green]{len(candidates)}[/green] harvestable commits "
        f"({len(all_commits) - len(candidates)} skipped as infra/docs)"
    )

    if not candidates:
        console.print("[red]No commits found — try increasing --max-scan[/red]")
        raise typer.Exit(1)

    selected = candidates[:count]

    commits_root = out / "commits"
    subdirs = {t: commits_root / t + "s" for t in ("bug", "feature", "mixed")}
    # bug -> bugs, feature -> features, mixed -> mixed
    subdirs["mixed"] = commits_root / "mixed"
    subdirs["bug"]   = commits_root / "bugs"
    subdirs["feature"] = commits_root / "features"
    for d in subdirs.values():
        d.mkdir(parents=True, exist_ok=True)

    written = {"bug": 0, "feature": 0, "mixed": 0}

    for commit, commit_type in track(selected, description="Extracting fixtures..."):
        sha   = commit.hexsha[:7]
        title = commit.message.split("\n")[0][:60]
        console.print(f"  [{commit_type:7s}] {sha}  {title}")

        diff, changed_files = _get_diff(git_repo, commit)

        if not diff:
            console.print(f"    [yellow]skipping — empty diff[/yellow]")
            continue

        fixture = _build_pipeline_fixture(commit, diff, changed_files, commit_type, repo_slug)
        dest = subdirs[commit_type] / f"commit_{sha}.json"
        dest.write_text(json.dumps(fixture, indent=2))
        written[commit_type] += 1

    total = sum(written.values())
    console.print(
        f"\n[bold green]Done.[/bold green]  {total} commit fixtures -> {commits_root}\n"
        f"  bugs/: {written['bug']}  features/: {written['feature']}  mixed/: {written['mixed']}\n"
        "\nRun the eval harness:\n"
        "  python -m evals.harness"
    )


if __name__ == "__main__":
    app()
