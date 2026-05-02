"""
finetuning/train.py

QLoRA fine-tuning script using HuggingFace transformers + peft + trl.
Designed to run on a cloud GPU (Google Colab, Kaggle, RunPod, etc.).
Does NOT require CUDA — works on any HF-compatible device.

─────────────────────────────────────────────────────────────────────────────
Google Colab quick-start (paste in a code cell, then run this script):

    !pip install -q transformers>=4.41.0 peft>=0.11.0 trl>=0.9.0 \
                    accelerate>=0.30.0 bitsandbytes>=0.43.0 datasets

    # Upload train.jsonl via the Files panel, then:
    !python train.py --data /content/train.jsonl --out /content/sdlc-lora

─────────────────────────────────────────────────────────────────────────────

Usage:
    python -m finetuning.train
    python -m finetuning.train --data finetuning/train.jsonl --out finetuning/output
    python -m finetuning.train --push-to-hub your-hf-username/sdlc-codellama
"""

import json
from pathlib import Path

import typer
from rich.console import Console

app = typer.Typer()
console = Console()

BASE_MODEL = "codellama/CodeLlama-7b-Instruct-hf"
MAX_SEQ_LEN = 2048


def _format_alpaca(sample: dict) -> str:
    """Convert an Alpaca sample to the CodeLlama instruction format."""
    instruction = sample["instruction"]
    inp = sample.get("input", "")
    output = sample["output"]
    if inp:
        return (
            f"[INST] {instruction}\n\n{inp} [/INST]\n{output}"
        )
    return f"[INST] {instruction} [/INST]\n{output}"


def _load_dataset(data_path: Path):
    from datasets import Dataset
    records = []
    with data_path.open() as f:
        for line in f:
            line = line.strip()
            if line:
                records.append(json.loads(line))

    texts = [_format_alpaca(r) for r in records]
    return Dataset.from_dict({"text": texts})


@app.command()
def main(
    data: Path = typer.Option(Path("finetuning/train.jsonl"), help="Training JSONL (Alpaca format)"),
    out: Path  = typer.Option(Path("finetuning/output"), help="Directory to save the LoRA adapter"),
    base_model: str = typer.Option(BASE_MODEL, help="HuggingFace model ID for the base model"),
    epochs: int    = typer.Option(3, help="Training epochs"),
    batch_size: int = typer.Option(4, help="Per-device training batch size"),
    grad_accum: int = typer.Option(4, help="Gradient accumulation steps"),
    lr: float      = typer.Option(2e-4, help="Learning rate"),
    lora_r: int    = typer.Option(16, help="LoRA rank"),
    lora_alpha: int = typer.Option(32, help="LoRA alpha"),
    use_4bit: bool  = typer.Option(True, help="Load base model in 4-bit (QLoRA); disable if bitsandbytes unavailable"),
    push_to_hub: str = typer.Option("", help="HuggingFace repo to push adapter to (optional)"),
):
    """Fine-tune CodeLlama-7B on low-scoring eval cases using QLoRA."""
    if not data.exists():
        console.print(f"[red]Training data not found: {data}[/red]")
        console.print("Run: python -m finetuning.prepare_data  first")
        raise typer.Exit(1)

    import torch
    from transformers import (
        AutoTokenizer,
        AutoModelForCausalLM,
        TrainingArguments,
        BitsAndBytesConfig,
    )
    from peft import LoraConfig, get_peft_model, TaskType
    from trl import SFTTrainer

    console.print(f"Base model : [cyan]{base_model}[/cyan]")
    console.print(f"Training   : [cyan]{data}[/cyan]")
    console.print(f"Output     : [cyan]{out}[/cyan]")

    # ── Tokenizer ─────────────────────────────────────────────────────────────
    tokenizer = AutoTokenizer.from_pretrained(base_model, trust_remote_code=True)
    tokenizer.pad_token = tokenizer.eos_token
    tokenizer.padding_side = "right"

    # ── Base model (optionally 4-bit) ─────────────────────────────────────────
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

    model.config.use_cache = False
    model.config.pretraining_tp = 1

    # ── LoRA adapter ──────────────────────────────────────────────────────────
    lora_config = LoraConfig(
        r=lora_r,
        lora_alpha=lora_alpha,
        target_modules=["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"],
        lora_dropout=0.05,
        bias="none",
        task_type=TaskType.CAUSAL_LM,
    )
    model = get_peft_model(model, lora_config)
    model.print_trainable_parameters()

    # ── Dataset ───────────────────────────────────────────────────────────────
    dataset = _load_dataset(data)
    console.print(f"Training samples: [green]{len(dataset)}[/green]")

    # ── Training arguments ────────────────────────────────────────────────────
    out.mkdir(parents=True, exist_ok=True)
    training_args = TrainingArguments(
        output_dir=str(out),
        num_train_epochs=epochs,
        per_device_train_batch_size=batch_size,
        gradient_accumulation_steps=grad_accum,
        learning_rate=lr,
        lr_scheduler_type="cosine",
        warmup_ratio=0.05,
        fp16=not torch.cuda.is_bf16_supported(),
        bf16=torch.cuda.is_bf16_supported(),
        logging_steps=10,
        save_strategy="epoch",
        optim="paged_adamw_8bit" if use_4bit else "adamw_torch",
        report_to="none",
    )

    # ── Trainer ───────────────────────────────────────────────────────────────
    trainer = SFTTrainer(
        model=model,
        tokenizer=tokenizer,
        train_dataset=dataset,
        dataset_text_field="text",
        max_seq_length=MAX_SEQ_LEN,
        args=training_args,
    )

    console.print("[bold]Starting training...[/bold]")
    trainer.train()

    # ── Save ──────────────────────────────────────────────────────────────────
    trainer.save_model(str(out))
    tokenizer.save_pretrained(str(out))
    console.print(f"[green]LoRA adapter saved → {out}[/green]")

    if push_to_hub:
        console.print(f"Pushing to HuggingFace Hub: [cyan]{push_to_hub}[/cyan]")
        model.push_to_hub(push_to_hub)
        tokenizer.push_to_hub(push_to_hub)
        console.print(f"[green]Pushed → https://huggingface.co/{push_to_hub}[/green]")

    console.print(
        "\nNext step: re-run the eval harness to compare base vs fine-tuned scores:\n"
        "  python -m evals.harness"
    )


if __name__ == "__main__":
    app()
