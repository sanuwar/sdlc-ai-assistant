"""
finetuning/train.py

QLoRA fine-tuning of CodeLlama-7B-Instruct on SDLC pipeline outputs.
Designed to run on a cloud GPU (Google Colab, Kaggle, RunPod).

─── What is QLoRA? ───────────────────────────────────────────────────────────
QLoRA = Quantized Low-Rank Adaptation.  Two ideas combined:

1. Quantization (the Q):
   The 7B-parameter base model is loaded in 4-bit precision instead of the
   usual 32-bit floats.  This shrinks VRAM from ~28 GB → ~5 GB, making a
   7B model trainable on a free Colab T4 GPU (15 GB).  We use NF4 (Normal
   Float 4) quantization — a data type tuned for weight distributions that
   follow a normal curve, which LLM weights typically do.

2. LoRA (Low-Rank Adaptation):
   We DON'T update the frozen 4-bit base weights at all.  Instead we inject
   tiny trainable "adapter" matrices (A and B) alongside certain weight
   matrices.  The update is: W_new = W_frozen + (B @ A) * (alpha/rank).
   Only A and B are trained — typically ~0.1% of total parameters.
   After training the adapter is saved separately (a few hundred MB, not 7B).

   Why it works: LLM weight updates during fine-tuning tend to be low-rank
   (they live in a small subspace).  LoRA exploits that by constraining
   updates to rank-r matrices, which is enough to teach new behaviours.

─── Colab quick-start ────────────────────────────────────────────────────────
Paste in a code cell and run, then execute the script:

    !pip install -q transformers==4.44.0 peft==0.12.0 trl==0.12.2 \
                    accelerate==0.33.0 bitsandbytes==0.43.3 datasets==2.21.0

    # Upload train.jsonl via the Files panel (left sidebar), then:
    !python train.py --data /content/train.jsonl --out /content/sdlc-lora

    # Optional: push the adapter to HuggingFace Hub so you can load it anywhere:
    !python train.py --data /content/train.jsonl --out /content/sdlc-lora \\
                     --push-to-hub your-hf-username/sdlc-codellama-lora

─── After training ───────────────────────────────────────────────────────────
    Download the adapter folder (sdlc-lora/) and place it at:
        finetuning/output/

    Then in your .env:
        LLM_PROVIDER=finetuned
        LORA_ADAPTER_PATH=finetuning/output
        FINETUNE_BASE_MODEL=codellama/CodeLlama-7b-Instruct-hf

    config/llm.py will lazy-load the base model + adapter on the first request.

─── Usage ────────────────────────────────────────────────────────────────────
    python -m finetuning.train
    python -m finetuning.train --data finetuning/train.jsonl --out finetuning/output
    python -m finetuning.train --no-use-4bit   # if bitsandbytes unavailable (needs more VRAM)
"""

import json
from pathlib import Path

import typer
from rich.console import Console

app = typer.Typer()
console = Console()

BASE_MODEL  = "codellama/CodeLlama-7b-Instruct-hf"
MAX_SEQ_LEN = 2048   # CodeLlama's native context window


def _format_alpaca(sample: dict) -> str:
    """
    Convert an Alpaca sample to CodeLlama's [INST] chat format.

    CodeLlama-Instruct expects:
        [INST] <<SYS>>
        {system prompt}
        <</SYS>>

        {user message} [/INST]
        {assistant reply}

    The <<SYS>> block is optional for single-turn tasks, so we fold the
    instruction directly into the [INST] block to keep sequences shorter.
    """
    instruction = sample["instruction"]
    inp    = sample.get("input", "")
    output = sample["output"]
    if inp:
        return f"[INST] {instruction}\n\n{inp} [/INST]\n{output}"
    return f"[INST] {instruction} [/INST]\n{output}"


def _load_dataset(data_path: Path):
    from datasets import Dataset

    records = []
    with data_path.open(encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line:
                records.append(json.loads(line))

    if not records:
        raise ValueError(f"No records found in {data_path}")

    texts = [_format_alpaca(r) for r in records]
    console.print(f"  Example training text (first 300 chars):\n  [dim]{texts[0][:300]}…[/dim]")
    return Dataset.from_dict({"text": texts})


@app.command()
def main(
    data:       Path  = typer.Option(Path("finetuning/train.jsonl"), help="Training JSONL (Alpaca format)"),
    out:        Path  = typer.Option(Path("finetuning/output"),      help="Directory to save the LoRA adapter"),
    base_model: str   = typer.Option(BASE_MODEL,                     help="HuggingFace model ID for the base model"),
    epochs:     int   = typer.Option(3,    help="Training epochs — 3 is standard for small fine-tune datasets"),
    batch_size: int   = typer.Option(2,    help="Per-device batch size — keep low on T4 to avoid OOM"),
    grad_accum: int   = typer.Option(8,    help="Gradient accumulation steps — effective batch = batch_size * grad_accum"),
    lr:         float = typer.Option(2e-4, help="Learning rate — 2e-4 is the standard LoRA starting point"),
    lora_r:     int   = typer.Option(16,   help="LoRA rank — higher = more capacity, more VRAM. 16 is a good default"),
    lora_alpha: int   = typer.Option(32,   help="LoRA alpha — scaling factor. Rule of thumb: alpha = 2 * rank"),
    use_4bit:   bool  = typer.Option(True, help="Load base model in 4-bit (QLoRA). Disable if bitsandbytes unavailable"),
    push_to_hub: str  = typer.Option("",  help="HuggingFace repo to push adapter to, e.g. username/sdlc-codellama-lora"),
):
    """Fine-tune CodeLlama-7B on SDLC pipeline outputs using QLoRA."""
    if not data.exists():
        console.print(f"[red]Training data not found: {data}[/red]")
        console.print("Run: python -m finetuning.prepare_data  first")
        raise typer.Exit(1)

    import torch
    from transformers import (
        AutoTokenizer,
        AutoModelForCausalLM,
        BitsAndBytesConfig,
    )
    from peft import LoraConfig, get_peft_model, TaskType
    from trl import SFTTrainer, SFTConfig

    console.print(f"\n[bold]QLoRA Fine-tuning[/bold]")
    console.print(f"  Base model : [cyan]{base_model}[/cyan]")
    console.print(f"  Training   : [cyan]{data}[/cyan]")
    console.print(f"  Output     : [cyan]{out}[/cyan]")
    console.print(f"  4-bit QLoRA: [cyan]{use_4bit}[/cyan]")
    console.print(f"  LoRA rank  : [cyan]{lora_r}[/cyan]  alpha: [cyan]{lora_alpha}[/cyan]")

    # ── Tokenizer ──────────────────────────────────────────────────────────────
    # The tokenizer converts text → token IDs (integers the model actually sees).
    # pad_token = eos_token is a common trick: CodeLlama has no dedicated pad
    # token, so we reuse the end-of-sequence token for padding shorter sequences.
    # padding_side="right" pads on the right so the model sees [tokens, pad, pad]
    # rather than [pad, pad, tokens] — important for causal (left-to-right) LMs.
    console.print("\n[bold]Step 1/4 — Loading tokenizer[/bold]")
    tokenizer = AutoTokenizer.from_pretrained(base_model, trust_remote_code=True)
    tokenizer.pad_token    = tokenizer.eos_token
    tokenizer.padding_side = "right"

    # ── Base model in 4-bit ────────────────────────────────────────────────────
    # BitsAndBytesConfig tells HuggingFace to quantize the model weights to 4-bit
    # when loading them.  Key settings:
    #   bnb_4bit_quant_type="nf4"   — NormalFloat4, best for normally-distributed weights
    #   bnb_4bit_compute_dtype=bfloat16 — internal compute is still done in bf16 for
    #                                     numerical stability; only storage is 4-bit
    #   bnb_4bit_use_double_quant=True  — quantize the quantization constants too,
    #                                     saving an extra ~0.4 bits/parameter
    # device_map="auto" lets accelerate split the model across available devices.
    console.print("[bold]Step 2/4 — Loading base model[/bold]")
    if use_4bit:
        bnb_config = BitsAndBytesConfig(
            load_in_4bit=True,
            bnb_4bit_quant_type="nf4",
            bnb_4bit_compute_dtype=torch.bfloat16,
            bnb_4bit_use_double_quant=True,
        )
        model = AutoModelForCausalLM.from_pretrained(
            base_model,
            quantization_config=bnb_config,
            device_map="auto",
            trust_remote_code=True,
        )
    else:
        model = AutoModelForCausalLM.from_pretrained(
            base_model,
            torch_dtype=torch.bfloat16,
            device_map="auto",
            trust_remote_code=True,
        )

    # Disable KV-cache during training (it's only useful for inference).
    # pretraining_tp=1 disables tensor parallelism from pre-training — not needed
    # for single-GPU fine-tuning and can cause issues if left enabled.
    model.config.use_cache        = False
    model.config.pretraining_tp   = 1

    # ── LoRA adapter ───────────────────────────────────────────────────────────
    # LoraConfig defines which weight matrices get the adapter injected.
    # target_modules: the projection matrices inside each transformer attention
    # block (q=query, k=key, v=value, o=output) plus the MLP gate/up/down
    # projections.  These are where most of the "learning" happens.
    #
    # rank (r): the inner dimension of the A and B matrices.
    #   W_new = W_frozen + B @ A  where A is (r × d_in), B is (d_out × r)
    #   r=16 → each target module gets 2 × (16 × d) trainable params instead
    #   of (d × d) — roughly 200x fewer parameters per module.
    #
    # lora_alpha: scales the adapter output by alpha/r.  Setting alpha=2*r
    #   (here: 32) keeps the effective learning rate stable across different
    #   rank choices.
    #
    # bias="none": don't add LoRA adapters to bias terms (rarely helps,
    #   adds noise).
    console.print("[bold]Step 3/4 — Attaching LoRA adapter[/bold]")
    lora_config = LoraConfig(
        r=lora_r,
        lora_alpha=lora_alpha,
        target_modules=["q_proj", "k_proj", "v_proj", "o_proj",
                        "gate_proj", "up_proj", "down_proj"],
        lora_dropout=0.05,
        bias="none",
        task_type=TaskType.CAUSAL_LM,
    )
    model = get_peft_model(model, lora_config)
    # This prints something like "trainable params: 41,943,040 || all params: 6,779,260,928 || trainable%: 0.619"
    # — only ~0.6% of weights are actually trained.
    model.print_trainable_parameters()

    # ── Dataset ────────────────────────────────────────────────────────────────
    console.print("[bold]Step 4/4 — Loading dataset[/bold]")
    dataset = _load_dataset(data)
    console.print(f"  Training samples: [green]{len(dataset)}[/green]")

    # ── SFTConfig (replaces TrainingArguments in trl >= 0.12) ────────────────
    # trl >= 0.12 merged SFT-specific params (dataset_text_field, max_seq_length)
    # into SFTConfig so they don't need to be passed to SFTTrainer directly.
    # SFTConfig inherits from TrainingArguments — all the same training knobs apply.
    #
    #   per_device_train_batch_size=2  — samples per forward pass; low to fit T4 VRAM
    #   gradient_accumulation_steps=8  — effective batch = 2×8=16 without OOM
    #   lr_scheduler_type="cosine"     — LR decays from lr → 0 on a cosine curve
    #   warmup_steps=10                — ramp LR up for first 10 steps to stabilise
    #   fp16 / bf16                    — mixed precision; bf16 on A100, fp16 on T4
    #   optim="paged_adamw_8bit"       — QLoRA optimizer; pages states to CPU RAM
    #   dataset_text_field="text"      — which field in the Dataset holds the text
    #   max_seq_length=MAX_SEQ_LEN     — truncate sequences longer than this
    out.mkdir(parents=True, exist_ok=True)
    training_args = SFTConfig(
        output_dir=str(out),
        num_train_epochs=epochs,
        per_device_train_batch_size=batch_size,
        gradient_accumulation_steps=grad_accum,
        learning_rate=lr,
        lr_scheduler_type="cosine",
        warmup_steps=10,
        fp16=not torch.cuda.is_bf16_supported(),
        bf16=torch.cuda.is_bf16_supported(),
        logging_steps=5,
        save_strategy="epoch",
        optim="paged_adamw_8bit" if use_4bit else "adamw_torch",
        report_to="none",
        dataset_text_field="text",
    )

    # ── SFTTrainer ─────────────────────────────────────────────────────────────
    # dataset_text_field and max_seq_length now live in SFTConfig above,
    # so SFTTrainer only needs the model, tokenizer, dataset, and config.
    trainer = SFTTrainer(
        model=model,
        processing_class=tokenizer,   # trl >= 0.12: tokenizer → processing_class
        train_dataset=dataset,
        args=training_args,
    )

    console.print("\n[bold green]Starting training…[/bold green]")
    trainer.train()

    # ── Save ───────────────────────────────────────────────────────────────────
    # save_model() writes only the LoRA adapter weights — NOT the full 7B base
    # model.  The adapter folder is small (~300 MB) and contains:
    #   adapter_config.json   — the LoRA config (rank, alpha, target modules)
    #   adapter_model.safetensors — the trained A and B matrices
    #
    # To use the adapter later, you load the base model first, then call
    # PeftModel.from_pretrained(base_model, adapter_path).
    trainer.save_model(str(out))
    tokenizer.save_pretrained(str(out))
    console.print(f"\n[green]LoRA adapter saved → {out}[/green]")

    if push_to_hub:
        console.print(f"Pushing adapter to HuggingFace Hub: [cyan]{push_to_hub}[/cyan]")
        model.push_to_hub(push_to_hub)
        tokenizer.push_to_hub(push_to_hub)
        console.print(f"[green]Pushed → https://huggingface.co/{push_to_hub}[/green]")

    console.print(
        "\n[bold]Next steps:[/bold]\n"
        "  1. Download the adapter folder from Colab: [cyan]sdlc-lora/[/cyan]\n"
        "  2. Place it at [cyan]finetuning/output/[/cyan] in your local project\n"
        "  3. Add to your .env:\n"
        "       [cyan]LLM_PROVIDER=finetuned[/cyan]\n"
        "       [cyan]LORA_ADAPTER_PATH=finetuning/output[/cyan]\n"
        "       [cyan]FINETUNE_BASE_MODEL=codellama/CodeLlama-7b-Instruct-hf[/cyan]\n"
        "  4. Restart the FastAPI server — the adapter loads on the first request\n"
        "  5. Run the same fixtures through the pipeline again and evaluate to\n"
        "     compare before/after scores in the Eval Dashboard"
    )


if __name__ == "__main__":
    app()
