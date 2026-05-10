import { useState } from 'react'

// ── Process steps ─────────────────────────────────────────────────────────────

const STEPS = [
  {
    n: '01', icon: '📊', label: 'Run & Evaluate',
    color: 'text-yellow-400', border: 'border-yellow-700', bg: 'bg-yellow-900/20', dot: 'bg-yellow-500',
    where: 'Browser', command: null,
    what: 'Run pipeline fixtures and click 📊 Evaluate in the Eval Dashboard. Each evaluation scores the run on classifier accuracy, files recall, ChangeRecord completeness, and recommendation quality.',
    why: 'You need a measurable signal of how well the base model is doing before you can train anything. These scores are your baseline — the "before" in the before/after comparison.',
  },
  {
    n: '02', icon: '💾', label: 'Save for Fine-tuning',
    color: 'text-purple-400', border: 'border-purple-700', bg: 'bg-purple-900/20', dot: 'bg-purple-500',
    where: 'Browser → Backend', command: null,
    what: 'Click "💾 Save for fine-tuning" in the Eval Dashboard. This sends all scored runs from your browser to the backend, which writes each run as an eval_*.json file in evals/results/.',
    why: 'The training pipeline (prepare_data.py) runs locally in Python and can\'t read your browser\'s localStorage directly. This button bridges that gap — it moves the data from the browser into a format the training pipeline can consume.',
  },
  {
    n: '03', icon: '🗂️', label: 'Build Training Data',
    color: 'text-orange-400', border: 'border-orange-700', bg: 'bg-orange-900/20', dot: 'bg-orange-500',
    where: 'Local terminal', command: 'python -m finetuning.prepare_data --threshold 0.75',
    what: 'prepare_data.py reads every eval_*.json in evals/results/, keeps only runs where overall_score ≥ 0.75, and formats each as an Alpaca instruction pair: { instruction, input, output }. Writes finetuning/train.jsonl.',
    why: 'We use high-scoring runs as training targets — a technique called self-distillation. The idea: the model already knows how to produce good outputs on good days. We teach it to produce that same quality consistently by showing it examples of its own best work.',
  },
  {
    n: '04', icon: '☁️', label: 'Train on Colab',
    color: 'text-blue-400', border: 'border-blue-700', bg: 'bg-blue-900/20', dot: 'bg-blue-500',
    where: 'Google Colab (GPU)', command: '!python train.py --data /content/train.jsonl --out /content/sdlc-lora',
    what: 'train.py loads CodeLlama-7B in 4-bit (QLoRA), attaches tiny LoRA adapter matrices to the attention layers, and trains only those adapters (~0.6% of parameters) on your training pairs for 3 epochs. Saves the adapter to sdlc-lora/.',
    why: 'We use Colab because training needs an NVIDIA GPU (bitsandbytes, the 4-bit library, requires CUDA). The local machine has an AMD GPU which doesn\'t support CUDA. Colab gives a free T4 GPU with 15 GB VRAM.',
  },
  {
    n: '05', icon: '📦', label: 'Download Adapter',
    color: 'text-green-400', border: 'border-green-700', bg: 'bg-green-900/20', dot: 'bg-green-500',
    where: 'Colab → Local', command: 'shutil.make_archive("/content/sdlc-lora", "zip", "/content/sdlc-lora")\nfiles.download("/content/sdlc-lora.zip")',
    what: 'Zip the sdlc-lora/ folder in Colab and download it. Extract locally to finetuning/output/. The folder contains adapter_config.json (LoRA settings) and adapter_model.safetensors (the trained weights).',
    why: 'The adapter is small — a few hundred MB — because LoRA only saves the tiny A and B matrices it trained, not the full 7B base model. The base model weights never changed; only the adapters did.',
  },
  {
    n: '06', icon: '🔌', label: 'Swap the Model',
    color: 'text-indigo-400', border: 'border-indigo-700', bg: 'bg-indigo-900/20', dot: 'bg-indigo-500',
    where: 'Local .env', command: 'LLM_PROVIDER=finetuned\nLORA_ADAPTER_PATH=finetuning/output\nFINETUNE_BASE_MODEL=codellama/CodeLlama-7b-Instruct-hf\nFINETUNE_NO_4BIT=true   # AMD GPU only',
    what: 'Set LLM_PROVIDER=finetuned in .env and restart the backend. config/llm.py lazy-loads the base model + adapter on the first pipeline request. Every agent call now goes through the fine-tuned model instead of OpenAI.',
    why: 'This is the "deployment" step. The same pipeline code, the same agents, the same endpoints — but the LLM underneath is now your specialised model. No other code changes needed.',
  },
  {
    n: '07', icon: '📈', label: 'Compare Before / After',
    color: 'text-pink-400', border: 'border-pink-700', bg: 'bg-pink-900/20', dot: 'bg-pink-500',
    where: 'Browser', command: null,
    what: 'Run the same fixtures through the pipeline again and evaluate them. The Eval Dashboard shows new scores alongside the old ones in All Scored Runs. Compare: did files recall improve? Is the recommendation more specific?',
    why: 'This closes the loop. If the fine-tuned model scores higher on the same fixtures, fine-tuning worked. If not, you need more training data (lower the threshold to 0.6), more epochs, or a different task formulation.',
  },
]

// ── QLoRA concepts ────────────────────────────────────────────────────────────

const QLORA_CONCEPTS = [
  {
    term: 'Full Fine-tuning',
    icon: '🏋️',
    color: 'text-red-400', bg: 'bg-red-900/20', border: 'border-red-800',
    desc: 'Update ALL 7 billion parameters in the model. Needs ~28 GB VRAM for storage + gradients + optimizer states. Requires an A100 or a multi-GPU cluster. Takes hours. The resulting model is the full 7B checkpoint — gigabytes to store and deploy.',
    verdict: 'Too expensive for most use cases',
    verdictColor: 'text-red-400',
  },
  {
    term: 'LoRA',
    icon: '🔩',
    color: 'text-yellow-400', bg: 'bg-yellow-900/20', border: 'border-yellow-800',
    desc: 'Freeze the original weights. Inject tiny "adapter" matrices (A and B) alongside the attention layers. Only train A and B — about 0.6% of parameters. After training, save just the adapters (a few hundred MB). At inference, the adapter patches the frozen model: W_new = W_frozen + (B × A) × (alpha/rank).',
    verdict: 'Efficient but still needs full-precision base model in VRAM',
    verdictColor: 'text-yellow-400',
  },
  {
    term: 'Quantization (the Q)',
    icon: '🗜️',
    color: 'text-blue-400', bg: 'bg-blue-900/20', border: 'border-blue-800',
    desc: 'Compress the base model weights from 32-bit floats → 4-bit integers (NF4 format). This shrinks VRAM from ~28 GB → ~5 GB. The weights lose some precision but LLMs are surprisingly robust to this — quality barely drops. Internal compute still happens in bfloat16 for numerical stability.',
    verdict: 'Cuts VRAM 6× — fits on a free T4 GPU',
    verdictColor: 'text-blue-400',
  },
  {
    term: 'QLoRA (combined)',
    icon: '⚡',
    color: 'text-green-400', bg: 'bg-green-900/20', border: 'border-green-800',
    desc: 'Load the base model in 4-bit (Q) to save VRAM, then attach LoRA adapters (LoRA) to the frozen 4-bit weights. Train only the adapters. The base model never gets updated — it stays frozen and quantized throughout. Result: fine-tune a 7B model on a 15 GB T4 GPU in under 30 minutes.',
    verdict: '✓ What we use — best tradeoff for cloud training',
    verdictColor: 'text-green-400',
  },
]

// ── Adapter anatomy ───────────────────────────────────────────────────────────

const ADAPTER_FILES = [
  { file: 'adapter_config.json',        desc: 'The LoRA configuration — rank (r=16), alpha (32), which layers were targeted, dropout rate. Tells PeftModel how to reconstruct the adapter structure.' },
  { file: 'adapter_model.safetensors',  desc: 'The actual trained weights — the A and B matrices for every targeted attention layer. This is what the training produced. Everything else is metadata.' },
  { file: 'tokenizer.json',             desc: 'The tokenizer vocabulary — maps text → token IDs. Saved alongside the adapter so the inference code doesn\'t need to load it separately from the base model.' },
  { file: 'tokenizer_config.json',      desc: 'Tokenizer settings: pad token, BOS/EOS tokens, padding side. Ensures inference uses the same tokenization as training.' },
  { file: 'chat_template.jinja',        desc: 'The [INST] prompt template used during training. Makes sure inference formats prompts the same way the model was trained on.' },
  { file: 'training_args.bin',          desc: 'A snapshot of the TrainingArguments used — epochs, batch size, learning rate. Useful for reproducibility.' },
]

// ── Key hyperparameters ───────────────────────────────────────────────────────

const HYPERPARAMS = [
  { param: 'lora_r = 16',        label: 'LoRA Rank',         desc: 'The inner dimension of the A and B adapter matrices. Higher rank = more capacity to learn but more VRAM. r=16 is the standard starting point.' },
  { param: 'lora_alpha = 32',    label: 'LoRA Alpha',         desc: 'Scaling factor for the adapter output. The effective learning rate of the adapter is α/r. Setting alpha=2×rank (32) keeps this stable across different rank choices.' },
  { param: 'epochs = 3',         label: 'Training Epochs',    desc: 'How many times the model sees the full training set. 3 epochs is standard for small fine-tune datasets. Too many epochs → overfitting (model memorises instead of generalising).' },
  { param: 'lr = 2e-4',          label: 'Learning Rate',      desc: 'How big each weight update step is. 2e-4 is the standard QLoRA starting point — small enough to not destabilise the frozen base, large enough to actually learn.' },
  { param: 'batch_size = 2',     label: 'Batch Size',         desc: 'How many training samples are processed in one forward pass. Kept low (2) to fit inside the T4\'s 15 GB VRAM alongside the model.' },
  { param: 'grad_accum = 8',     label: 'Gradient Accumulation', desc: 'Accumulate gradients across 8 steps before updating weights. Effective batch = 2×8 = 16. Simulates a larger batch without needing more VRAM.' },
]

// ── Component ─────────────────────────────────────────────────────────────────

function ConceptCard({ term, icon, color, bg, border, desc, verdict, verdictColor }) {
  return (
    <div className={`${bg} border ${border} rounded-xl p-5`}>
      <div className="flex items-center gap-3 mb-3">
        <span className="text-2xl">{icon}</span>
        <span className={`font-bold text-base ${color}`}>{term}</span>
      </div>
      <p className="text-slate-400 text-sm leading-relaxed mb-3">{desc}</p>
      <div className={`text-xs font-medium ${verdictColor} border-t border-white/10 pt-2`}>
        {verdict}
      </div>
    </div>
  )
}

function StepCard({ step }) {
  const [open, setOpen] = useState(false)
  return (
    <div className={`border ${step.border} ${step.bg} rounded-xl overflow-hidden`}>
      <div
        className="flex items-start gap-4 p-5 cursor-pointer"
        onClick={() => setOpen(o => !o)}
      >
        <div className={`w-10 h-10 rounded-full ${step.dot} flex items-center justify-center text-white text-sm font-bold flex-shrink-0`}>
          {step.icon}
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-3 flex-wrap">
            <span className={`text-xs font-mono font-bold ${step.color}`}>Step {step.n}</span>
            <span className="text-white font-semibold text-sm">{step.label}</span>
            <span className="text-xs text-slate-500 bg-slate-800 px-2 py-0.5 rounded">{step.where}</span>
          </div>
          <p className="text-slate-400 text-xs mt-1 leading-relaxed">{step.what.slice(0, 100)}…</p>
        </div>
        <span className="text-slate-500 text-xs flex-shrink-0 mt-1">{open ? '▲' : '▼'}</span>
      </div>

      {open && (
        <div className="border-t border-white/10 px-5 pb-5 pt-4 space-y-4">
          <div>
            <div className="text-xs text-slate-500 uppercase tracking-widest mb-1">What happens</div>
            <p className="text-slate-300 text-sm leading-relaxed">{step.what}</p>
          </div>
          <div>
            <div className="text-xs text-slate-500 uppercase tracking-widest mb-1">Why this step exists</div>
            <p className="text-slate-400 text-sm leading-relaxed">{step.why}</p>
          </div>
          {step.command && (
            <div>
              <div className="text-xs text-slate-500 uppercase tracking-widest mb-1">Command</div>
              <pre className="bg-slate-950 text-green-400 text-xs font-mono px-4 py-3 rounded-lg whitespace-pre-wrap leading-relaxed">{step.command}</pre>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

export default function Finetuning() {
  return (
    <div className="p-8 max-w-5xl">

      {/* Header */}
      <div className="mb-10">
        <p className="text-xs font-mono text-purple-400 uppercase tracking-widest mb-2">Phase 5</p>
        <h1 className="text-3xl font-bold text-white mb-3">Fine-tuning</h1>
        <p className="text-slate-400 text-sm max-w-2xl leading-relaxed">
          The full loop: take a base model, measure where it underperforms, train it to do better,
          and measure again. This page walks through every step — what happens, why, and what you
          learn from it.
        </p>
      </div>

      {/* The core idea */}
      <section className="mb-12">
        <h2 className="text-lg font-semibold text-white mb-4">The Core Idea</h2>
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-6">
          <div className="flex flex-wrap items-center justify-center gap-3 text-sm mb-6">
            {[
              { label: 'Base CodeLlama', color: 'bg-slate-700 text-slate-300' },
              { label: '→', color: 'text-slate-600 bg-transparent' },
              { label: 'Pipeline Run', color: 'bg-blue-900/50 text-blue-300 border border-blue-800' },
              { label: '→', color: 'text-slate-600 bg-transparent' },
              { label: 'Eval Score: 0.65', color: 'bg-yellow-900/50 text-yellow-300 border border-yellow-800' },
              { label: '→', color: 'text-slate-600 bg-transparent' },
              { label: 'QLoRA Training', color: 'bg-purple-900/50 text-purple-300 border border-purple-800' },
              { label: '→', color: 'text-slate-600 bg-transparent' },
              { label: 'Fine-tuned CodeLlama', color: 'bg-green-900/50 text-green-300 border border-green-800' },
              { label: '→', color: 'text-slate-600 bg-transparent' },
              { label: 'Eval Score: 0.78', color: 'bg-green-900/50 text-green-300 border border-green-800' },
            ].map((item, i) => (
              <span key={i} className={`px-3 py-1.5 rounded-lg font-mono text-xs ${item.color}`}>
                {item.label}
              </span>
            ))}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-4 border-t border-slate-800">
            <div className="text-center">
              <div className="text-2xl mb-2">🤖</div>
              <div className="text-white text-sm font-medium mb-1">Same Model</div>
              <div className="text-slate-500 text-xs">CodeLlama before and after. The architecture doesn't change — only the adapter weights do.</div>
            </div>
            <div className="text-center">
              <div className="text-2xl mb-2">🔧</div>
              <div className="text-white text-sm font-medium mb-1">Same Pipeline</div>
              <div className="text-slate-500 text-xs">The agents, the API, the frontend — nothing changes. Only the LLM_PROVIDER setting in .env.</div>
            </div>
            <div className="text-center">
              <div className="text-2xl mb-2">📈</div>
              <div className="text-white text-sm font-medium mb-1">Better Output</div>
              <div className="text-slate-500 text-xs">More consistent structure, more codebase-aware recommendations, fewer missing sections.</div>
            </div>
          </div>
        </div>
      </section>

      {/* Process steps */}
      <section className="mb-12">
        <h2 className="text-lg font-semibold text-white mb-2">Process Flow</h2>
        <p className="text-slate-500 text-sm mb-5">Click any step to expand what happens and why.</p>
        <div className="space-y-3">
          {STEPS.map(step => <StepCard key={step.n} step={step} />)}
        </div>
      </section>

      {/* QLoRA explained */}
      <section className="mb-12">
        <h2 className="text-lg font-semibold text-white mb-2">What is QLoRA?</h2>
        <p className="text-slate-500 text-sm mb-5">
          Three approaches to fine-tuning — from impractical to what we actually use.
        </p>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {QLORA_CONCEPTS.map(c => <ConceptCard key={c.term} {...c} />)}
        </div>

        {/* LoRA visual */}
        <div className="mt-6 bg-slate-900 border border-slate-800 rounded-xl p-6">
          <div className="text-slate-300 text-sm font-medium mb-4">How LoRA patches the frozen model</div>
          <div className="flex flex-wrap items-center gap-4 text-xs font-mono">
            <div className="bg-slate-700 text-slate-300 px-4 py-3 rounded-lg text-center">
              <div className="text-lg mb-1">🔒</div>
              <div>W_frozen</div>
              <div className="text-slate-500 text-xs mt-1">7B params<br/>never updated</div>
            </div>
            <span className="text-slate-500 text-lg">+</span>
            <div className="bg-purple-900/40 border border-purple-700 px-4 py-3 rounded-lg text-center text-purple-300">
              <div className="text-lg mb-1">✏️</div>
              <div>(B × A) × α/r</div>
              <div className="text-slate-500 text-xs mt-1">~40M params<br/>trained by QLoRA</div>
            </div>
            <span className="text-slate-500 text-lg">=</span>
            <div className="bg-green-900/40 border border-green-700 px-4 py-3 rounded-lg text-center text-green-300">
              <div className="text-lg mb-1">⚡</div>
              <div>W_new</div>
              <div className="text-slate-500 text-xs mt-1">fine-tuned<br/>behaviour</div>
            </div>
            <div className="flex-1 min-w-48 text-slate-500 leading-relaxed pl-2">
              A is (rank × d_in), B is (d_out × rank). With rank=16, each adapted layer trains ~0.02% of its original parameters. The frozen weights are never touched — only the adapters change.
            </div>
          </div>
        </div>
      </section>

      {/* Hyperparameters */}
      <section className="mb-12">
        <h2 className="text-lg font-semibold text-white mb-2">Key Hyperparameters</h2>
        <p className="text-slate-500 text-sm mb-5">What each setting in train.py does and why it's set the way it is.</p>
        <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">
          {HYPERPARAMS.map((h, i) => (
            <div key={h.param} className={`flex items-start gap-5 px-5 py-4 ${i < HYPERPARAMS.length - 1 ? 'border-b border-slate-800' : ''}`}>
              <code className="text-green-400 font-mono text-xs bg-slate-800 px-3 py-1.5 rounded flex-shrink-0 mt-0.5">{h.param}</code>
              <div>
                <div className="text-slate-200 text-sm font-medium">{h.label}</div>
                <div className="text-slate-500 text-xs mt-0.5 leading-relaxed">{h.desc}</div>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Adapter anatomy */}
      <section className="mb-12">
        <h2 className="text-lg font-semibold text-white mb-2">What's Inside the Adapter Folder</h2>
        <p className="text-slate-500 text-sm mb-5">
          After training, sdlc-lora/ contains these files. The adapter is small (~300 MB) because
          it only stores the trained A and B matrices — not the full 7B base model.
        </p>
        <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">
          {ADAPTER_FILES.map((f, i) => (
            <div key={f.file} className={`flex items-start gap-4 px-5 py-4 ${i < ADAPTER_FILES.length - 1 ? 'border-b border-slate-800' : ''}`}>
              <code className="text-indigo-300 font-mono text-xs flex-shrink-0 w-52">{f.file}</code>
              <p className="text-slate-500 text-xs leading-relaxed">{f.desc}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Before vs After */}
      <section>
        <h2 className="text-lg font-semibold text-white mb-4">Before vs After</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-slate-900 border border-slate-700 rounded-xl p-5">
            <div className="text-slate-400 text-xs font-semibold uppercase tracking-widest mb-4">Base CodeLlama</div>
            <div className="space-y-3">
              {[
                ['Recommendation', 'Generic — "ensure input validation is thorough"'],
                ['Consistency', 'Varies — good on some runs, poor on others'],
                ['Codebase awareness', 'Low — names invented functions and files'],
                ['Section completeness', 'Occasionally missing bug_section or feature_section'],
              ].map(([label, val]) => (
                <div key={label}>
                  <div className="text-xs text-slate-500">{label}</div>
                  <div className="text-slate-400 text-xs mt-0.5">{val}</div>
                </div>
              ))}
            </div>
          </div>
          <div className="bg-slate-900 border border-green-800 rounded-xl p-5">
            <div className="text-green-400 text-xs font-semibold uppercase tracking-widest mb-4">Fine-tuned CodeLlama</div>
            <div className="space-y-3">
              {[
                ['Recommendation', 'Specific — names actual httpx file + function + guard to add'],
                ['Consistency', 'Stable — the adapter locks in the high-quality pattern'],
                ['Codebase awareness', 'Higher — trained on real httpx commit outputs'],
                ['Section completeness', 'More reliable — model learned the required structure'],
              ].map(([label, val]) => (
                <div key={label}>
                  <div className="text-xs text-slate-500">{label}</div>
                  <div className="text-green-300 text-xs mt-0.5">{val}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
        <div className="mt-4 bg-indigo-950/30 border border-indigo-800 rounded-xl p-4 text-sm text-slate-400 leading-relaxed">
          <span className="text-indigo-300 font-medium">To see the actual delta: </span>
          run the same fixtures with base CodeLlama (set <code className="text-green-400 text-xs">LLM_PROVIDER=ollama</code>), evaluate, then switch to <code className="text-green-400 text-xs">LLM_PROVIDER=finetuned</code>, run again, and evaluate. The Eval Dashboard shows both sets of scores in All Scored Runs.
        </div>
      </section>

    </div>
  )
}
