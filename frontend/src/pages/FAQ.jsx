import { useState } from 'react'

const FAQS = [
  {
    category: 'Pipeline Design',
    color: 'text-green-400',
    border: 'border-green-800',
    bg: 'bg-green-900/10',
    dot: 'bg-green-500',
    items: [
      {
        q: 'Why classify the commit first instead of just running all agents on everything?',
        a: `Because the agents are expensive and purpose-built. A bug triage agent asked to analyze a documentation typo fix will hallucinate a root cause and affected files that don't exist. A feature agent asked to analyze a crash fix will invent API changes that never happened.

The classifier acts as a router — it reads the commit message, checks keyword sets (fix, error, crash → bug; add, implement, support → feature), and falls back to an LLM call only when it's genuinely ambiguous. This means the right specialist always gets the job, and the pipeline exits early for commits that are pure refactors or docs updates (type=skip) without burning any LLM tokens.

The tradeoff: a bad classification poisons every downstream agent. That's why classifier accuracy is the first thing evaluated.`,
      },
      {
        q: 'The agents retrieve code from Qdrant. How does that actually help — aren\'t they just reading the commit diff?',
        a: `The diff tells you what changed. Qdrant tells you what surrounds it.

A commit diff might show that two lines inside a function were modified. But to write a useful review or generate relevant tests, the agent needs to know: what does the rest of that function do? What calls it? What does the test suite already cover for this module?

The retrieval step embeds a natural-language query (e.g. "connection pooling error httpx client") and finds the 5 most semantically similar code chunks from the indexed codebase. Those chunks provide grounding — the agent's recommendations reference real function names, real file paths, and real patterns from the codebase instead of inventing plausible-sounding but wrong ones.

This is the core RAG pattern: retrieval gives the LLM the context it can't carry in its weights.`,
      },
      {
        q: 'Why add a narrative field to the agents? Wasn\'t the structured JSON already enough?',
        a: `Structured JSON is great for machines. It's hard to read for humans.

The original agent outputs had fields like severity, root_cause, affected_files — all factually correct but clinical. Reading them felt like scanning a form, not understanding what happened. For a portfolio demo (and for any real code review workflow), you want someone to be able to read the output and immediately understand the story: what broke, why, how the fix addressed it, and what to watch for next.

The narrative field is 3–4 plain-English sentences that flow naturally. It doesn't replace the structured fields — those are still there for the UI to render as cards and badges. The narrative is what you'd read aloud in a team standup. Both formats exist because they serve different readers.`,
      },
      {
        q: 'Why does docgen strip the generated_tests field before sending to the LLM?',
        a: `Because it was confusing the model into ignoring testgen entirely.

The raw generated_tests field contains a full block of Python test code — sometimes 50–100 lines. When that got included in the docgen prompt, the LLM would fixate on parsing the code rather than summarising it, and the test_coverage field in the ChangeRecord would either reproduce chunks of the raw code verbatim or say "no tests generated" despite 6 tests having been written.

The fix: strip generated_tests from the testgen payload before sending it to docgen, and sharpen the instruction to say "if testgen has a function_name field, tests were generated — write: N tests for function_name covering: covered_cases." The LLM now gets a clean summary signal instead of raw code, and test_coverage became consistently accurate.`,
      },
    ],
  },
  {
    category: 'Architecture Decisions',
    color: 'text-blue-400',
    border: 'border-blue-800',
    bg: 'bg-blue-900/10',
    dot: 'bg-blue-500',
    items: [
      {
        q: 'Why does each repo get its own Qdrant collection instead of one shared collection?',
        a: `Because mixed collections produce mixed-up context.

If httpx and requests were both in the same collection, a retrieval query about "connection pooling" would pull back chunks from both codebases — functions with similar names but completely different implementations. The agents would then generate recommendations referencing the wrong codebase's internals.

A dedicated collection per repo (sdlc_encode_httpx, sdlc_psf_requests) means every retrieval is clean. Switching the active repo at runtime is a single set_collection() call in retriever.py — no restart, no re-embedding, no migration. The frontend syncs the active repo to the backend on every page load via POST /active-repo, so everything stays in sync automatically.

The naming convention (sdlc_ + slug with slashes replaced by underscores) also makes it easy to inspect collections directly in the Qdrant dashboard.`,
      },
      {
        q: 'Why store run history in localStorage instead of a database?',
        a: `Because a database would require standing up and managing another service for zero user-facing benefit.

This is a single-user portfolio demo. The run history, eval scores, and active repo state are all browser-local data that belong to one person's session. localStorage gives us persistence across page refreshes, instant reads with no network latency, zero configuration, and zero infrastructure cost.

The one real tradeoff is that localStorage is per-browser — you can't access your httpx run history from a different machine. For a portfolio project demoed from one laptop, that's not a constraint that matters.

The namespacing decision (sdlc_history_{slug} per repo, legacy key preserved for encode/httpx) means you never accidentally mix run histories from different repos, and old data is never silently overwritten when you switch repos.`,
      },
      {
        q: 'Why run ingestion in a background thread instead of just awaiting it in the FastAPI endpoint?',
        a: `Because ingestion takes 2–5 minutes and FastAPI's async model doesn't help here.

FastAPI is async, but async only helps when you're waiting on I/O that can yield back to the event loop (HTTP calls, database queries). Ingestion is CPU-bound (tree-sitter parsing) and disk-bound (cloning the repo, reading thousands of files). Awaiting it would block the entire server.

threading.Thread runs the ingestion in a separate OS thread. The endpoint returns immediately with a job_id, and the frontend polls GET /ingest/status/{job_id} every 3 seconds to check progress. This is the same pattern used by most real-world long-running job APIs — you get a ticket, you poll for updates.

The alternative (FastAPI BackgroundTasks) has the same issue: it doesn't escape the GIL for CPU-heavy work. A proper production system would use a task queue like Celery or RQ. For a demo, a thread is the right tradeoff.`,
      },
    ],
  },
  {
    category: 'Evaluation',
    color: 'text-yellow-400',
    border: 'border-yellow-800',
    bg: 'bg-yellow-900/10',
    dot: 'bg-yellow-500',
    items: [
      {
        q: 'The eval uses both deterministic metrics and an LLM judge. Why not just one or the other?',
        a: `Because they measure different things and neither alone is complete.

Tier 1 (deterministic) metrics are fast, free, and objective. Did the classifier get the type right? What fraction of the actually-changed files did the agent identify? Are all the expected sections in the ChangeRecord? These questions have ground-truth answers from the fixture data and don't require an LLM to grade.

Tier 4 (LLM judge, gpt-4o) measures quality that can't be reduced to a boolean or a set overlap. Is the recommendation specific to THIS commit — does it name the actual file and function — or is it generic boilerplate that could apply to any codebase? Are the generated tests focused on what the commit actually changed, or just on the function in general? A human would need to read and judge these. gpt-4o is a reasonable proxy.

Using both tiers gives you a complete picture: correctness (Tier 1) plus quality (Tier 4). And Tier 1 is free to run on every evaluation, while Tier 4 only fires if OPENAI_API_KEY is set.`,
      },
      {
        q: 'The recommendation score was low in early runs. What caused it and how was it fixed?',
        a: `The prompt was too vague. It said "provide a specific recommendation" but didn't define what specific meant in this context.

The model would produce recommendations like "Ensure input validation is thorough throughout the codebase" — technically sound, completely useless. It applies to every commit in every codebase and names nothing concrete.

The fix was adding an explicit BAD vs GOOD example directly in the docgen system prompt:

BAD: "Ensure input validation is thorough."
GOOD: "Add a None-check at the top of aclose() in httpx/_models.py before accessing self._stream, since this commit shows it can be called on an already-closed client."

Showing the model what bad looks like alongside what good looks like is far more effective than describing the distinction in words. LLMs learn better from examples than from abstract instructions. The recommendation quality score improved noticeably after this change.`,
      },
    ],
  },
  {
    category: 'Fine-tuning & QLoRA',
    color: 'text-purple-400',
    border: 'border-purple-800',
    bg: 'bg-purple-900/10',
    dot: 'bg-purple-500',
    items: [
      {
        q: 'CodeLlama is used for fine-tuning — does that mean Ollama needs to be running during training?',
        a: `No — fine-tuning and Ollama are completely separate. CodeLlama reaches the project through two different paths depending on what you're doing.

For fine-tuning (training on Colab): train.py downloads CodeLlama directly from HuggingFace Hub using the transformers library — codellama/CodeLlama-7b-Instruct-hf. No Ollama is involved at any point. HuggingFace is the model registry; transformers is the library that loads and trains it. Ollama never enters the picture.

For the finetuned provider (local inference after training): config/llm.py loads the base model from HuggingFace and injects the LoRA adapter using the peft library. Again, no Ollama. The inference runs directly inside the Python process.

Ollama is only needed for one specific case: LLM_PROVIDER=ollama, where the pipeline calls CodeLlama through Ollama's local API server (localhost:11434). This is the "base CodeLlama before fine-tuning" path — used to establish a baseline score before training.

In short:
  HuggingFace → fine-tuning + finetuned inference (no Ollama needed)
  Ollama       → base CodeLlama inference only (LLM_PROVIDER=ollama)
  OpenAI       → GPT-4o-mini inference (always works, no local model needed)`,
      },
      {
        q: 'What is QLoRA and why use it instead of full fine-tuning?',
        a: `QLoRA = Quantized Low-Rank Adaptation. Two ideas combined that together make fine-tuning a 7B model possible on a free Colab GPU.

Full fine-tuning updates every parameter in the model. For a 7B model at 32-bit precision, that's ~28 GB of weights plus gradients and optimizer states — you'd need an A100 or a cluster.

LoRA instead injects tiny trainable "adapter" matrices alongside the attention layers. The original weights stay frozen; only the adapters (about 0.6% of total parameters) are updated. After training, the adapter is saved separately — a few hundred MB instead of 14 GB.

The Q part: before even attaching adapters, the base model is loaded in 4-bit precision using NF4 quantization. This shrinks the 7B model from ~28 GB → ~5 GB in VRAM, making it fit on a T4 GPU with room for gradients and batch processing.

The result: you can fine-tune a production-quality 7B model on a free Google Colab instance in 15–30 minutes.`,
      },
      {
        q: 'Fine-tuning uses high-scoring runs as training data. But the model already produced those outputs — what is it actually learning?',
        a: `This is the sharpest question in the whole pipeline, and the honest answer is: consistency and domain specialization, not quality improvement.

The base model can already produce a great ChangeRecord on a good day. What it can't do reliably is produce that same quality every time — on the 4th fixture of a session, at a weird temperature setting, or for a commit pattern it hasn't seen in its context. Fine-tuning on good examples teaches it to consistently hit that pattern.

More meaningfully, it learns to be specifically good at THIS codebase. After training on httpx-based examples, recommendations start naming actual httpx files and functions instead of generic placeholders. The model has internalized the domain.

But you're right that this approach has a ceiling. The model never explicitly learns what it did wrong on low-scoring runs. The approach that actually teaches quality improvement is DPO (Direct Preference Optimization) — where you show the model pairs of (bad output, good output) for the SAME input, and it learns to prefer the good one. DPO is what RLHF-trained models like Claude use under the hood. For a next iteration, collecting paired examples from the low-scoring runs and running DPO on them would produce more measurable improvement than SFT alone.`,
      },
      {
        q: 'Why train on Colab instead of locally? The laptop has a 16 GB GPU.',
        a: `Because the GPU is AMD (Radeon RX 6800 XT) and the core fine-tuning library — bitsandbytes — is CUDA-only.

bitsandbytes handles the 4-bit NF4 quantization and the paged_adamw_8bit optimizer that make QLoRA memory-efficient. It's written against NVIDIA's CUDA APIs and doesn't run on AMD ROCm without significant hacking. The popular alternative (unsloth) is also CUDA-only.

The AMD GPU works fine for local inference via Ollama — CodeLlama runs without issue. But for training with QLoRA, the cloud is the right environment. Colab's T4 is an NVIDIA GPU, bitsandbytes installs cleanly, and a training run on 4–20 examples finishes in under 30 minutes.

This is a common real-world situation: development happens locally, training happens in the cloud. The workflow here — prepare data locally, upload train.jsonl to Colab, download the adapter — mirrors what most ML teams do when training costs exceed local hardware.`,
      },
    ],
  },
]

function FAQItem({ q, a }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="border border-slate-800 rounded-xl overflow-hidden">
      <button
        className="w-full text-left flex items-start justify-between gap-4 px-5 py-4 hover:bg-slate-800/40 transition-colors"
        onClick={() => setOpen(o => !o)}
      >
        <span className="text-slate-200 text-sm font-medium leading-snug">{q}</span>
        <span className="text-slate-500 text-xs mt-0.5 flex-shrink-0">{open ? '▲' : '▼'}</span>
      </button>
      {open && (
        <div className="px-5 pb-5 border-t border-slate-800">
          <div className="pt-4 space-y-3">
            {a.split('\n\n').map((para, i) => (
              <p key={i} className="text-slate-400 text-sm leading-relaxed">{para}</p>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

export default function FAQ() {
  const [activeCategory, setActiveCategory] = useState(null)

  const visible = activeCategory
    ? FAQS.filter(g => g.category === activeCategory)
    : FAQS

  return (
    <div className="p-8 max-w-4xl">
      {/* Header */}
      <div className="mb-8">
        <p className="text-xs font-mono text-slate-400 uppercase tracking-widest mb-2">Design Decisions</p>
        <h1 className="text-3xl font-bold text-white mb-3">FAQ</h1>
        <p className="text-slate-400 text-sm max-w-2xl leading-relaxed">
          Questions that came up while building this system — about design tradeoffs,
          ML concepts, and why things work the way they do.
        </p>
      </div>

      {/* Category filter */}
      <div className="flex flex-wrap gap-2 mb-8">
        <button
          onClick={() => setActiveCategory(null)}
          className={`text-xs px-3 py-1.5 rounded-lg transition-colors ${
            activeCategory === null
              ? 'bg-slate-600 text-white'
              : 'bg-slate-800 text-slate-400 hover:text-white'
          }`}
        >
          All
        </button>
        {FAQS.map(g => (
          <button
            key={g.category}
            onClick={() => setActiveCategory(activeCategory === g.category ? null : g.category)}
            className={`text-xs px-3 py-1.5 rounded-lg transition-colors ${
              activeCategory === g.category
                ? `${g.bg} ${g.color} border ${g.border}`
                : 'bg-slate-800 text-slate-400 hover:text-white'
            }`}
          >
            {g.category}
          </button>
        ))}
      </div>

      {/* FAQ groups */}
      <div className="space-y-10">
        {visible.map(group => (
          <section key={group.category}>
            <div className="flex items-center gap-3 mb-4">
              <div className={`w-2 h-2 rounded-full ${group.dot}`} />
              <h2 className={`text-sm font-semibold uppercase tracking-widest ${group.color}`}>
                {group.category}
              </h2>
            </div>
            <div className="space-y-2">
              {group.items.map(item => (
                <FAQItem key={item.q} q={item.q} a={item.a} />
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  )
}
