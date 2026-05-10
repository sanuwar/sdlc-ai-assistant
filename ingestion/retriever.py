"""
ingestion/retriever.py

Shared retrieval interface used by all four agents.
Handles embedding the query and searching Qdrant.
"""

import os
from dataclasses import dataclass
from typing import Optional
from functools import lru_cache  # still used by _get_qdrant_client

from dotenv import load_dotenv

load_dotenv()

# Active collection — changed at runtime via set_collection() when user switches repo
_active_collection: str = os.getenv("QDRANT_COLLECTION", "sdlc_codebase")


def set_collection(name: str) -> None:
    global _active_collection
    _active_collection = name


def get_collection() -> str:
    return _active_collection


@dataclass
class RetrievedChunk:
    chunk_id: str
    file_path: str
    node_type: str
    node_name: str
    source: str
    start_line: int
    end_line: int
    docstring: Optional[str]
    score: float             # cosine similarity


def _embed_query(query: str) -> list[float]:
    """Embed a single query string via the OpenAI embeddings API."""
    from openai import OpenAI
    api_key = os.getenv("OPENAI_API_KEY") or os.getenv("LLM_API_KEY")
    model_name = os.getenv("EMBED_MODEL", "text-embedding-3-small")
    client = OpenAI(api_key=api_key)
    resp = client.embeddings.create(input=[query], model=model_name)
    return resp.data[0].embedding


@lru_cache(maxsize=1)
def _get_qdrant_client():
    from qdrant_client import QdrantClient
    return QdrantClient(
        host=os.getenv("QDRANT_HOST", "localhost"),
        port=int(os.getenv("QDRANT_PORT", 6333)),
    )


def retrieve(
    query: str,
    top_k: int = 5,
    node_type_filter: Optional[str] = None,   # "function" | "class" | None
    file_filter: Optional[str] = None,         # partial file path match
) -> list[RetrievedChunk]:
    """
    Embed the query and retrieve the top-k most similar chunks from Qdrant.

    Args:
        query:            Natural language or code query
        top_k:            Number of chunks to return
        node_type_filter: Only return chunks of this node type
        file_filter:      Only return chunks from files matching this substring

    Returns:
        List of RetrievedChunk sorted by descending similarity score
    """
    client = _get_qdrant_client()
    collection = _active_collection

    query_vector = _embed_query(query)

    # Build optional filters
    qdrant_filter = None
    conditions = []

    if node_type_filter:
        from qdrant_client.models import FieldCondition, MatchValue
        conditions.append(
            FieldCondition(key="node_type", match=MatchValue(value=node_type_filter))
        )
    if file_filter:
        from qdrant_client.models import FieldCondition, MatchText
        conditions.append(
            FieldCondition(key="file_path", match=MatchText(text=file_filter))
        )
    if conditions:
        from qdrant_client.models import Filter
        qdrant_filter = Filter(must=conditions)

    results = client.query_points(
        collection_name=collection,
        query=query_vector,
        limit=top_k,
        query_filter=qdrant_filter,
        with_payload=True,
    ).points

    return [
        RetrievedChunk(
            chunk_id=r.payload.get("chunk_id", ""),
            file_path=r.payload.get("file_path", ""),
            node_type=r.payload.get("node_type", ""),
            node_name=r.payload.get("node_name", ""),
            source=r.payload.get("source", ""),
            start_line=r.payload.get("start_line", 0),
            end_line=r.payload.get("end_line", 0),
            docstring=r.payload.get("docstring"),
            score=r.score,
        )
        for r in results
    ]


def format_context(chunks: list[RetrievedChunk], max_tokens: int = 3000) -> str:
    """
    Format retrieved chunks into a context block for the LLM prompt.
    Truncates to stay within rough token budget (1 token ≈ 4 chars).
    """
    char_budget = max_tokens * 4
    parts = []
    used = 0

    for c in chunks:
        block = (
            f"### {c.file_path}  (lines {c.start_line}–{c.end_line})\n"
            f"```python\n{c.source}\n```\n"
        )
        if used + len(block) > char_budget:
            break
        parts.append(block)
        used += len(block)

    return "\n".join(parts)
