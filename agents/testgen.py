"""
agents/testgen.py

Test generation agent.  Accepts a function payload, retrieves existing test
patterns from Qdrant, and returns generated pytest test cases.
"""

from pydantic import BaseModel, Field

import config.llm as llm
from ingestion.retriever import retrieve, format_context
from agents._utils import extract_json

LOW_CONF_THRESHOLD = 0.25


class TestGenResult(BaseModel):
    generated_tests: str               # full pytest source as a string
    test_count: int
    covered_cases: list[str]           # human-readable scenario descriptions
    retrieved_context: list[str] = []
    retrieval_query: str = ""


def run(payload: dict) -> TestGenResult:
    """
    Payload fields: event, file_path, function_name, source
    """
    file_path:     str = payload.get("file_path", "")
    function_name: str = payload.get("function_name", "")
    source:        str = payload.get("source", "")

    query = f"test {function_name} pytest {file_path}"

    # Prefer existing test-file chunks to learn the project's test patterns
    test_chunks = retrieve(query, top_k=3, file_filter="test")
    impl_chunks = retrieve(
        f"{function_name} implementation {file_path}", top_k=2, node_type_filter="function"
    )
    chunks = test_chunks + impl_chunks
    context = format_context(chunks)
    chunk_sources = [c.source for c in chunks]

    system = (
        "You are a senior Python engineer writing pytest test cases. "
        "Study the retrieved test patterns from the codebase and follow them. "
        "Return ONLY valid JSON matching this schema:\n"
        '{\n'
        '  "generated_tests": "<complete pytest source code as a string>",\n'
        '  "test_count": <number of test functions>,\n'
        '  "covered_cases": ["<scenario 1>", "<scenario 2>", ...]\n'
        "}\n\n"
        "Rules:\n"
        "- Use pytest idioms (fixtures, parametrize where appropriate).\n"
        "- Cover happy path, edge cases, and at least one error case.\n"
        "- Do not import the module under test with a relative path — use the "
        "  absolute import path as it appears in the codebase context.\n"
        "- Escape all backslashes and newlines inside the JSON string value."
    )

    user = (
        f"Function to test (`{function_name}` in `{file_path}`):\n"
        f"```python\n{source}\n```\n\n"
        f"Retrieved codebase context (existing tests and related code):\n{context}\n\n"
        "Return a JSON object with the generated tests."
    )

    raw = llm.chat(system, user, json_mode=True, max_tokens=2000)
    data = extract_json(raw)

    result = TestGenResult(**data)
    result.retrieved_context = chunk_sources
    result.retrieval_query = query
    return result
