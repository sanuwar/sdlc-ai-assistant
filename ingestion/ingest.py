"""
ingestion/ingest.py

Clones a Python repo, chunks it at the function/class level using
tree-sitter, embeds each chunk, and upserts into Qdrant.

Usage:
    python -m ingestion.ingest --repo https://github.com/encode/httpx
    python -m ingestion.ingest --local ./data/httpx   # re-ingest local clone
"""

import os
import hashlib
from pathlib import Path
from dataclasses import dataclass, field
from typing import Optional

import typer
from rich.console import Console
from rich.progress import track
from dotenv import load_dotenv

load_dotenv()
console = Console()
app = typer.Typer()


# ── Data model ────────────────────────────────────────────────────────────────

@dataclass
class CodeChunk:
    """One embeddable unit of code — a function, class, or module docstring."""
    chunk_id: str          # sha256 of (file_path + node_name)
    file_path: str         # relative path inside repo
    node_type: str         # "function" | "class" | "module_docstring"
    node_name: str         # e.g. "validate_cart" or "CartService"
    source: str            # raw source text of the node
    start_line: int
    end_line: int
    docstring: Optional[str] = None
    metadata: dict = field(default_factory=dict)

    @property
    def embed_text(self) -> str:
        """Text that gets embedded — combines signature + docstring + body."""
        header = f"# {self.file_path}  [{self.node_type}: {self.node_name}]\n"
        return header + self.source


# ── Parsing ───────────────────────────────────────────────────────────────────

def parse_python_file(file_path: Path, repo_root: Path) -> list[CodeChunk]:
    """
    Parse a .py file with tree-sitter and extract function/class nodes.
    Falls back to a simple line-based splitter if tree-sitter fails.
    """
    source_bytes = file_path.read_bytes()
    rel_path = str(file_path.relative_to(repo_root))
    chunks: list[CodeChunk] = []

    try:
        import tree_sitter_python as tspython
        from tree_sitter import Language, Parser

        PY_LANGUAGE = Language(tspython.language())
        parser = Parser(PY_LANGUAGE)
        tree = parser.parse(source_bytes)
        source_text = source_bytes.decode("utf-8", errors="replace")
        lines = source_text.splitlines()

        def extract_docstring(node) -> Optional[str]:
            """Return the first string literal child if it's a docstring."""
            for child in node.children:
                if child.type == "expression_statement":
                    for subchild in child.children:
                        if subchild.type == "string":
                            return subchild.text.decode("utf-8", errors="replace")
            return None

        def visit(node, parent_name: str = ""):
            if node.type in ("function_definition", "class_definition"):
                name_node = node.child_by_field_name("name")
                node_name = name_node.text.decode() if name_node else "unknown"
                full_name = f"{parent_name}.{node_name}" if parent_name else node_name

                start = node.start_point[0]   # 0-indexed line
                end = node.end_point[0]
                source = "\n".join(lines[start: end + 1])
                docstring = extract_docstring(node)

                chunk_id = hashlib.sha256(
                    f"{rel_path}::{full_name}".encode()
                ).hexdigest()[:16]

                chunks.append(CodeChunk(
                    chunk_id=chunk_id,
                    file_path=rel_path,
                    node_type="function" if node.type == "function_definition" else "class",
                    node_name=full_name,
                    source=source,
                    start_line=start + 1,
                    end_line=end + 1,
                    docstring=docstring,
                    metadata={
                        "repo": str(repo_root.name),
                        "language": "python",
                    }
                ))

                # recurse into class bodies to get methods too
                if node.type == "class_definition":
                    for child in node.children:
                        visit(child, parent_name=full_name)
            else:
                for child in node.children:
                    visit(child, parent_name)

        visit(tree.root_node)

    except Exception as e:
        console.print(f"[yellow]tree-sitter failed for {rel_path}: {e} — using fallback[/yellow]")
        chunks.extend(_fallback_chunk(file_path, rel_path))

    return chunks


def _fallback_chunk(file_path: Path, rel_path: str) -> list[CodeChunk]:
    """
    Naive fallback: split on 'def ' / 'class ' lines.
    Used when tree-sitter is unavailable.
    """
    text = file_path.read_text(errors="replace")
    lines = text.splitlines()
    chunks = []
    current_lines = []
    current_name = "module"
    current_type = "module_docstring"
    start_line = 1

    for i, line in enumerate(lines, 1):
        stripped = line.lstrip()
        if stripped.startswith("def ") or stripped.startswith("class "):
            if current_lines:
                source = "\n".join(current_lines)
                chunk_id = hashlib.sha256(
                    f"{rel_path}::{current_name}:{start_line}".encode()
                ).hexdigest()[:16]
                chunks.append(CodeChunk(
                    chunk_id=chunk_id,
                    file_path=rel_path,
                    node_type=current_type,
                    node_name=current_name,
                    source=source,
                    start_line=start_line,
                    end_line=i - 1,
                ))
            current_name = stripped.split("(")[0].replace("def ", "").replace("class ", "")
            current_type = "function" if stripped.startswith("def ") else "class"
            current_lines = [line]
            start_line = i
        else:
            current_lines.append(line)

    if current_lines:
        source = "\n".join(current_lines)
        chunk_id = hashlib.sha256(
            f"{rel_path}::{current_name}:{start_line}".encode()
        ).hexdigest()[:16]
        chunks.append(CodeChunk(
            chunk_id=chunk_id,
            file_path=rel_path,
            node_type=current_type,
            node_name=current_name,
            source=source,
            start_line=start_line,
            end_line=len(lines),
        ))

    return chunks


def collect_chunks(repo_path: Path) -> list[CodeChunk]:
    """Walk repo and parse every .py file."""
    py_files = [
        f for f in repo_path.rglob("*.py")
        if ".git" not in f.parts
        and "venv" not in f.parts
        and "__pycache__" not in f.parts
    ]
    all_chunks: list[CodeChunk] = []
    for f in track(py_files, description="Parsing Python files..."):
        all_chunks.extend(parse_python_file(f, repo_path))
    console.print(f"[green]Parsed {len(all_chunks)} chunks from {len(py_files)} files[/green]")
    return all_chunks


# ── Embedding (OpenAI) ────────────────────────────────────────────────────────

def _openai_client():
    from openai import OpenAI
    api_key = os.getenv("OPENAI_API_KEY") or os.getenv("LLM_API_KEY")
    return OpenAI(api_key=api_key)


def embed_chunks(chunks: list[CodeChunk], batch_size: int = 100) -> list[list[float]]:
    model_name = os.getenv("EMBED_MODEL", "text-embedding-3-small")
    client = _openai_client()
    texts = [c.embed_text for c in chunks]
    console.print(f"Embedding {len(texts)} chunks via OpenAI [cyan]{model_name}[/cyan]...")
    vectors: list[list[float]] = []
    for i in track(range(0, len(texts), batch_size), description="Embedding..."):
        batch = texts[i: i + batch_size]
        resp = client.embeddings.create(input=batch, model=model_name)
        vectors.extend(r.embedding for r in resp.data)
    return vectors


# ── Qdrant upsert ─────────────────────────────────────────────────────────────

def upsert_to_qdrant(chunks: list[CodeChunk], vectors: list[list[float]], collection: str = ""):
    from qdrant_client import QdrantClient
    from qdrant_client.models import (
        Distance, VectorParams, PointStruct, OptimizersConfigDiff
    )

    host = os.getenv("QDRANT_HOST", "localhost")
    port = int(os.getenv("QDRANT_PORT", 6333))
    if not collection:
        collection = os.getenv("QDRANT_COLLECTION", "sdlc_codebase")
    dim = len(vectors[0])

    client = QdrantClient(host=host, port=port)

    # Create collection if it doesn't exist
    existing = [c.name for c in client.get_collections().collections]
    if collection not in existing:
        client.create_collection(
            collection_name=collection,
            vectors_config=VectorParams(size=dim, distance=Distance.COSINE),
            optimizers_config=OptimizersConfigDiff(indexing_threshold=0),
        )
        console.print(f"[green]Created Qdrant collection '{collection}' (dim={dim})[/green]")
    else:
        console.print(f"[cyan]Using existing Qdrant collection '{collection}'[/cyan]")

    # Batch upsert
    batch_size = 256
    total = 0
    for i in track(range(0, len(chunks), batch_size), description="Upserting to Qdrant..."):
        batch_chunks = chunks[i: i + batch_size]
        batch_vecs = vectors[i: i + batch_size]
        points = [
            PointStruct(
                id=int(c.chunk_id, 16) % (2**63),   # Qdrant needs uint64
                vector=v,
                payload={
                    "chunk_id": c.chunk_id,
                    "file_path": c.file_path,
                    "node_type": c.node_type,
                    "node_name": c.node_name,
                    "source": c.source,
                    "start_line": c.start_line,
                    "end_line": c.end_line,
                    "docstring": c.docstring,
                    **c.metadata,
                }
            )
            for c, v in zip(batch_chunks, batch_vecs)
        ]
        client.upsert(collection_name=collection, points=points)
        total += len(points)

    console.print(f"[green]Upserted {total} points into '{collection}'[/green]")


# ── CLI entrypoint ────────────────────────────────────────────────────────────

@app.command()
def run(
    repo: Optional[str] = typer.Option(None, help="GitHub URL to clone"),
    local: Optional[Path] = typer.Option(None, help="Path to already-cloned repo"),
    skip_embed: bool = typer.Option(False, help="Parse only, skip embedding + upsert"),
):
    """Ingest a Python codebase into the Qdrant vector store."""

    # 1. Resolve repo path
    if repo:
        import git
        target_path = Path(os.getenv("TARGET_REPO_PATH", "./data/repo"))
        if target_path.exists():
            console.print(f"[cyan]Repo already cloned at {target_path}, pulling latest...[/cyan]")
            git.Repo(target_path).remotes.origin.pull()
        else:
            console.print(f"Cloning [cyan]{repo}[/cyan] → {target_path}")
            git.Repo.clone_from(repo, target_path, depth=500)
        repo_path = target_path
    elif local:
        repo_path = local
    else:
        repo_url = os.getenv("TARGET_REPO_URL")
        if not repo_url:
            console.print("[red]Provide --repo URL or --local PATH, or set TARGET_REPO_URL in .env[/red]")
            raise typer.Exit(1)
        repo_path = Path(os.getenv("TARGET_REPO_PATH", "./data/repo"))
        if not repo_path.exists():
            import git
            console.print(f"Cloning {repo_url}...")
            git.Repo.clone_from(repo_url, repo_path, depth=500)

    # 2. Parse
    chunks = collect_chunks(repo_path)
    if not chunks:
        console.print("[red]No chunks extracted — check repo path[/red]")
        raise typer.Exit(1)

    if skip_embed:
        console.print(f"[yellow]--skip-embed set, stopping after parse ({len(chunks)} chunks)[/yellow]")
        return

    # 3. Embed
    vectors = embed_chunks(chunks)

    # 4. Upsert
    upsert_to_qdrant(chunks, vectors)
    console.print("[bold green]Ingestion complete.[/bold green]")


if __name__ == "__main__":
    app()
