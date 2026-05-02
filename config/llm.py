"""
config/llm.py

Thin LLM wrapper that works with Ollama (local), OpenAI, or Anthropic.
All agents import this so swapping the backend is a one-line .env change.
"""

import os
from typing import Optional
from dotenv import load_dotenv

load_dotenv()


def chat(
    system: str,
    user: str,
    temperature: float = 0.2,
    max_tokens: int = 1500,
    json_mode: bool = False,
) -> str:
    """
    Send a chat completion request.
    Returns the assistant's reply as a plain string.

    Set LLM_PROVIDER in .env to switch backends:
        ollama    → Ollama running locally (default)
        openai    → OpenAI API
        anthropic → Anthropic API
    """
    provider = os.getenv("LLM_PROVIDER", "ollama")

    if provider in ("ollama", "openai"):
        return _openai_compat(system, user, temperature, max_tokens, json_mode)
    elif provider == "anthropic":
        return _anthropic(system, user, temperature, max_tokens)
    else:
        raise ValueError(f"Unknown LLM_PROVIDER: {provider}")


def _openai_compat(
    system: str,
    user: str,
    temperature: float,
    max_tokens: int,
    json_mode: bool,
) -> str:
    from openai import OpenAI

    provider = os.getenv("LLM_PROVIDER", "ollama")
    api_key  = os.getenv("LLM_API_KEY", "ollama")
    # Only override base_url for Ollama (or when explicitly set).
    # For LLM_PROVIDER=openai, omitting base_url uses the OpenAI default endpoint.
    base_url = os.getenv("LLM_BASE_URL") or (
        "http://localhost:11434/v1" if provider == "ollama" else None
    )

    client = OpenAI(api_key=api_key, **({"base_url": base_url} if base_url else {}))
    kwargs = dict(
        model=os.getenv("LLM_MODEL", "codellama:7b"),
        messages=[
            {"role": "system", "content": system},
            {"role": "user", "content": user},
        ],
        temperature=temperature,
        max_tokens=max_tokens,
    )
    if json_mode:
        kwargs["response_format"] = {"type": "json_object"}

    resp = client.chat.completions.create(**kwargs)
    return resp.choices[0].message.content


def _anthropic(system: str, user: str, temperature: float, max_tokens: int) -> str:
    import anthropic

    client = anthropic.Anthropic(api_key=os.getenv("LLM_API_KEY"))
    resp = client.messages.create(
        model=os.getenv("LLM_MODEL", "claude-3-5-haiku-20241022"),
        max_tokens=max_tokens,
        temperature=temperature,
        system=system,
        messages=[{"role": "user", "content": user}],
    )
    return resp.content[0].text
