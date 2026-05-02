"""
agents/docgen.py

Documentation generation agent.  Accepts a list of sparse modules and recent
commits, retrieves existing docstrings for context, and returns module-level
docstrings plus a changelog entry.
"""

from pydantic import BaseModel

import config.llm as llm
from ingestion.retriever import retrieve, format_context
from agents._utils import extract_json

LOW_CONF_THRESHOLD = 0.25


class DocGenResult(BaseModel):
    module_docstrings: dict[str, str]   # file_path → docstring text
    changelog: str                       # markdown changelog entry
    retrieved_context: list[str] = []
    retrieval_query: str = ""


def run(payload: dict) -> DocGenResult:
    """
    Payload fields: event, commits (list of {sha, message}), sparse_modules (list of file paths)
    """
    commits:        list[dict] = payload.get("commits", [])
    sparse_modules: list[str]  = payload.get("sparse_modules", [])

    commit_messages = [c.get("message", "") for c in commits]
    query = "module docstring " + " ".join(sparse_modules[:3]) + " " + " ".join(commit_messages[:3])

    # Retrieve existing docstrings from the indexed codebase for each sparse module
    all_chunks = []
    for module in sparse_modules[:3]:
        chunks = retrieve(query, top_k=3, file_filter=module)
        all_chunks.extend(chunks)

    if not all_chunks:
        # Fall back to a generic retrieval
        all_chunks = retrieve(query, top_k=5)

    context = format_context(all_chunks)
    chunk_sources = [c.source for c in all_chunks]

    commit_block = "\n".join(
        f"- {c.get('sha', '')[:7]}  {c.get('message', '')}" for c in commits
    )

    modules_block = "\n".join(f"- {m}" for m in sparse_modules)

    system = (
        "You are a technical writer generating Python module documentation. "
        "Use the retrieved source context to write accurate, concise docstrings. "
        "Return ONLY valid JSON matching this schema:\n"
        '{\n'
        '  "module_docstrings": {\n'
        '    "<file_path>": "<module-level docstring text (no triple-quotes)>",\n'
        '    ...\n'
        '  },\n'
        '  "changelog": "<markdown changelog section for these commits>"\n'
        "}\n\n"
        "Docstring style: one-line summary, blank line, then a paragraph. "
        "Changelog style: ## [Unreleased] heading with bullet points grouped by type."
    )

    user = (
        f"Modules needing docstrings:\n{modules_block}\n\n"
        f"Recent commits:\n{commit_block}\n\n"
        f"Retrieved source context:\n{context}\n\n"
        "Return a JSON object with module_docstrings and changelog."
    )

    raw = llm.chat(system, user, json_mode=True, max_tokens=2000)
    data = extract_json(raw)

    result = DocGenResult(**data)
    result.retrieved_context = chunk_sources
    result.retrieval_query = query
    return result
