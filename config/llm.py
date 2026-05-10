"""
config/llm.py

Thin LLM wrapper that works with Ollama (local), OpenAI, Anthropic,
or a locally-loaded LoRA-fine-tuned model.

Set LLM_PROVIDER in .env to switch backends:
    ollama    → Ollama running locally (default)
    openai    → OpenAI API
    anthropic → Anthropic API
    finetuned → Base model + LoRA adapter loaded locally via transformers + peft

For the finetuned provider, also set:
    LORA_ADAPTER_PATH   = finetuning/output   (folder containing adapter_config.json)
    FINETUNE_BASE_MODEL = codellama/CodeLlama-7b-Instruct-hf
"""

import os
from dotenv import load_dotenv

load_dotenv()

# Lazy-loaded state for the finetuned provider.
# The base model + adapter are heavy (~5 GB in 4-bit) so we load them once
# on the first request and keep them in memory for the process lifetime.
_ft_model     = None
_ft_tokenizer = None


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
    """
    provider = os.getenv("LLM_PROVIDER", "ollama")

    if provider in ("ollama", "openai"):
        return _openai_compat(system, user, temperature, max_tokens, json_mode)
    elif provider == "anthropic":
        return _anthropic(system, user, temperature, max_tokens)
    elif provider == "finetuned":
        return _finetuned(system, user, temperature, max_tokens)
    else:
        raise ValueError(f"Unknown LLM_PROVIDER: {provider!r}")


# ── OpenAI-compatible (Ollama + OpenAI) ───────────────────────────────────────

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
    base_url = os.getenv("LLM_BASE_URL") or (
        "http://localhost:11434/v1" if provider == "ollama" else None
    )

    client = OpenAI(api_key=api_key, **({"base_url": base_url} if base_url else {}))
    kwargs = dict(
        model=os.getenv("LLM_MODEL", "codellama:7b"),
        messages=[
            {"role": "system", "content": system},
            {"role": "user",   "content": user},
        ],
        temperature=temperature,
        max_tokens=max_tokens,
    )
    if json_mode:
        kwargs["response_format"] = {"type": "json_object"}

    resp = client.chat.completions.create(**kwargs)
    return resp.choices[0].message.content


# ── Anthropic ─────────────────────────────────────────────────────────────────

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


# ── Fine-tuned (base model + LoRA adapter, loaded locally) ───────────────────

def _finetuned(system: str, user: str, temperature: float, max_tokens: int) -> str:
    """
    Load the base model + LoRA adapter once, then run local inference.

    How this works:
      1. Load the base model in 4-bit (same QLoRA quantization used during training)
      2. Wrap it with PeftModel.from_pretrained() — this injects the trained
         A and B adapter matrices on top of the frozen base weights
      3. Format the prompt in CodeLlama's [INST] chat format
      4. Generate tokens greedily (temperature=0) or with sampling (temperature>0)
      5. Decode only the NEW tokens (after the prompt) and return as a string

    The model stays loaded in _ft_model for the life of the process — no
    re-loading on subsequent calls.
    """
    global _ft_model, _ft_tokenizer

    if _ft_model is None:
        import torch
        from transformers import AutoTokenizer, AutoModelForCausalLM, BitsAndBytesConfig
        from peft import PeftModel

        adapter_path = os.getenv("LORA_ADAPTER_PATH", "finetuning/output")
        base_model   = os.getenv("FINETUNE_BASE_MODEL", "codellama/CodeLlama-7b-Instruct-hf")

        if not os.path.isdir(adapter_path):
            raise FileNotFoundError(
                f"LoRA adapter not found at {adapter_path!r}. "
                "Train on Colab first, then download the adapter folder here."
            )

        # Load tokenizer from the adapter folder — it was saved there by train.py
        _ft_tokenizer = AutoTokenizer.from_pretrained(adapter_path)
        _ft_tokenizer.pad_token    = _ft_tokenizer.eos_token
        _ft_tokenizer.padding_side = "left"   # left-pad for generation

        # Load the base model — 4-bit QLoRA if CUDA is available, bf16 otherwise.
        # bitsandbytes requires CUDA; on AMD or CPU-only machines set FINETUNE_NO_4BIT=true.
        no_4bit = os.getenv("FINETUNE_NO_4BIT", "false").lower() == "true"
        if not no_4bit:
            bnb_config = BitsAndBytesConfig(
                load_in_4bit=True,
                bnb_4bit_quant_type="nf4",
                bnb_4bit_compute_dtype=torch.bfloat16,
                bnb_4bit_use_double_quant=True,
            )
            base = AutoModelForCausalLM.from_pretrained(
                base_model,
                quantization_config=bnb_config,
                device_map="auto",
                trust_remote_code=True,
            )
        else:
            # No quantization — loads in bf16, needs ~14 GB RAM but works without CUDA
            base = AutoModelForCausalLM.from_pretrained(
                base_model,
                torch_dtype=torch.bfloat16,
                device_map="auto",
                trust_remote_code=True,
            )

        # Inject the LoRA adapter on top of the frozen base weights.
        # PeftModel reads adapter_config.json to know which modules have adapters,
        # then loads the trained A/B matrices from adapter_model.safetensors.
        _ft_model = PeftModel.from_pretrained(base, adapter_path)
        _ft_model.eval()

    import torch

    # Format as CodeLlama [INST] prompt — same format used during training
    prompt = f"[INST] <<SYS>>\n{system}\n<</SYS>>\n\n{user} [/INST]\n"

    inputs = _ft_tokenizer(prompt, return_tensors="pt").to(_ft_model.device)
    prompt_len = inputs["input_ids"].shape[1]

    with torch.no_grad():
        output_ids = _ft_model.generate(
            **inputs,
            max_new_tokens=max_tokens,
            temperature=temperature if temperature > 0 else None,
            do_sample=temperature > 0,
            # Greedy decode (temperature=0) gives the most deterministic output,
            # which is best for structured JSON responses.
            repetition_penalty=1.1,  # mild penalty to avoid looping on bad inputs
            pad_token_id=_ft_tokenizer.eos_token_id,
        )

    # Decode only the generated tokens — skip the input prompt
    new_tokens = output_ids[0][prompt_len:]
    return _ft_tokenizer.decode(new_tokens, skip_special_tokens=True)
