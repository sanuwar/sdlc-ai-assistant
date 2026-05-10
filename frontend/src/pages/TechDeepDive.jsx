import { useState } from 'react'

// ── Data ─────────────────────────────────────────────────────────────────────

const PHASES = [
  {
    id: 'p1', n: '01', label: 'Ingestion', icon: '⚙️',
    color: 'orange', border: 'border-orange-700', bg: 'bg-orange-900/30', text: 'text-orange-400', dot: 'bg-orange-500',
    when: 'On demand — via UI or CLI',
    desc: 'Clone a Python repo, parse every function and class with tree-sitter, embed with OpenAI, store in a repo-specific Qdrant collection. Triggerable from the Ingestion page — no terminal needed. Each repo gets its own collection; switching repos is instant.',
    files: ['ingestion/ingest.py', 'ingestion/retriever.py'],
  },
  {
    id: 'prep', n: '📋', label: 'Data Prep', icon: '⛏️',
    color: 'amber', border: 'border-amber-700', bg: 'bg-amber-900/30', text: 'text-amber-400', dot: 'bg-amber-500',
    when: 'Run once — 30 fixtures already harvested',
    desc: 'Mine the cloned repo\'s git history for real bug/feature/mixed commits. Each commit becomes a fixture file with commit_title, commit_body, diff, changed_files, and commit_type — used as ground truth for evaluation. Already done for httpx (30 fixtures).',
    files: ['repo_harvest/fetch_real.py'],
  },
  {
    id: 'p2', n: '02', label: 'Agents', icon: '🤖',
    color: 'green', border: 'border-green-700', bg: 'bg-green-900/30', text: 'text-green-400', dot: 'bg-green-500',
    when: 'Runs on every API request',
    desc: 'Six specialised LLM agents. Each embeds the request, retrieves top-5 context chunks from Qdrant, and generates a structured JSON response grounded in real code. Every agent now produces a narrative field — 3-4 plain-English sentences telling the full story of what happened.',
    files: ['agents/classifier.py', 'agents/bug_triage.py', 'agents/feature.py', 'agents/mixed.py', 'agents/review.py', 'agents/testgen.py', 'agents/docgen.py', 'agents/pipeline.py', 'agents/_utils.py', 'config/llm.py'],
  },
  {
    id: 'p3', n: '03', label: 'API', icon: '🌐',
    color: 'blue', border: 'border-blue-700', bg: 'bg-blue-900/30', text: 'text-blue-400', dot: 'bg-blue-500',
    when: 'Runs continuously — uvicorn server',
    desc: 'FastAPI server. Routes events to agents, serves the React dashboard, manages active repo state, and runs ingestion jobs in background threads. Evaluation is per-run on-demand via POST /evaluate — not a batch process.',
    files: ['api/main.py'],
  },
  {
    id: 'p4', n: '04', label: 'Evaluation', icon: '📊',
    color: 'yellow', border: 'border-yellow-700', bg: 'bg-yellow-900/30', text: 'text-yellow-400', dot: 'bg-yellow-500',
    when: 'On demand — per pipeline run, from Eval Dashboard',
    desc: 'Per-run evaluation triggered after each pipeline run. Tier 1 (deterministic, free): classifier accuracy, affected files recall (Jaccard), ChangeRecord completeness. Tier 4 (LLM judge, gpt-4o): testgen commit-relevance and recommendation specificity. Results saved to browser localStorage, surfaced in Eval History.',
    files: ['api/main.py'],
  },
  {
    id: 'p5', n: '05', label: 'Fine-tuning', icon: '🎯',
    color: 'purple', border: 'border-purple-700', bg: 'bg-purple-900/30', text: 'text-purple-400', dot: 'bg-purple-500',
    when: 'prepare_data.py local · train.py on Colab',
    desc: 'Self-distillation loop: click "Save for fine-tuning" in Eval Dashboard → POST /eval-export writes scored runs to disk. prepare_data.py picks high-scoring runs (≥ 0.75) as training signal — the model learns to reliably reproduce what it does when it does it well. train.py QLoRA fine-tunes CodeLlama-7B on Colab. Set LLM_PROVIDER=finetuned to load the adapter locally and compare before/after scores.',
    files: ['finetuning/prepare_data.py', 'finetuning/train.py'],
  },
]

const FILES = {
  'ingestion/ingest.py': {
    phase: 'p1', icon: '⚙️',
    desc: 'The ingestion pipeline. Clones a repo, walks all .py files, parses with tree-sitter, embeds with OpenAI, and upserts into a repo-specific Qdrant collection. The collection name is derived from the repo slug (e.g. encode/httpx → sdlc_encode_httpx). Re-running is safe — upsert is idempotent. Triggerable from the Ingestion UI or CLI.',
    input: 'GitHub URL (--repo) or local path (--local)  ·  optional collection= param',
    output: 'data/<slug>/ on disk  +  Qdrant collection sdlc_<slug> (e.g. 1,139 vectors for httpx)',
    steps: [
      'Clone repo with GitPython at depth=500 (or pull if already cloned)',
      'Walk all .py files, skip .git / venv / __pycache__',
      'Parse each file with tree-sitter → list of CodeChunk objects (function/class nodes)',
      'Fall back to line-based splitter on "def "/"class " if tree-sitter fails',
      'Batch-embed all chunks via OpenAI text-embedding-3-small (100 per batch, 1536-dim)',
      'Upsert vectors + payload into Qdrant collection named for this repo (idempotent)',
    ],
    command: '# CLI:\npython -m ingestion.ingest --repo https://github.com/encode/httpx\n\n# Or trigger from the Ingestion page in the UI — POST /ingest',
    where: 'Local', when: 'On demand',
  },
  'ingestion/retriever.py': {
    phase: 'p1', icon: '🔍',
    desc: 'The shared retrieval interface used by all agents at query time. Embeds a natural-language query and searches the active Qdrant collection for the most similar code chunks. The active collection is set at runtime via set_collection() when the user switches repos — no restart required.',
    input: 'Natural-language query string',
    output: 'List of RetrievedChunk objects (scored, sorted by cosine similarity)',
    steps: [
      'Receive query string from an agent',
      'Embed query via OpenAI text-embedding-3-small → 1536-dim vector',
      'Query the active Qdrant collection (set_collection() switches this at runtime)',
      'Apply optional filters: node_type (function/class), file_filter (path substring)',
      'Return list of RetrievedChunk dataclasses with score field',
      'format_context() formats chunks into an LLM-ready context block (3000 token budget)',
    ],
    command: 'Called internally by agents — not run directly\n\nfrom ingestion.retriever import set_collection\nset_collection("sdlc_psf_requests")  # switch repo at runtime',
    where: 'Local', when: 'Every request',
  },
  'repo_harvest/fetch_real.py': {
    phase: 'prep', icon: '⛏️',
    desc: 'Mines the cloned repo\'s git commit history for real commits. Uses the same keyword sets as agents/classifier.py to classify each commit as bug, feature, or mixed. Each matching commit produces one fixture JSON with commit_sha, commit_title, commit_body, diff, changed_files, and commit_type — the ground truth used by evaluation.',
    input: 'data/httpx git history (GitPython)',
    output: 'data/fixtures/commits/bugs/commit_*.json  ·  features/  ·  mixed/  (30 fixtures total for httpx)',
    steps: [
      'Open the local git repo with GitPython',
      'Scan last 500 commits with iter_commits()',
      'Skip merge commits (2 parents) and infra/docs commits',
      'Classify each commit as bug, feature, or mixed using keyword sets',
      'For each selected commit: extract title, body, unified diff, changed Python files',
      'Write fixture JSON to commits/bugs/, commits/features/, or commits/mixed/',
    ],
    command: 'python -m repo_harvest.fetch_real --repo ./data/httpx --count 20\n\n# Already done — 30 fixtures exist in data/fixtures/commits/',
    where: 'Local', when: 'Once per repo',
  },
  'agents/classifier.py': {
    phase: 'p2', icon: '🔎',
    desc: 'Step 0 of the pipeline. Keyword-based classifier with LLM fallback. Checks commit message against SKIP, BUG, and FEATURE keyword sets. When neither bug nor feature keywords match, calls the LLM to decide — returning low confidence so callers know to treat the result carefully. Commits classified as skip exit the pipeline immediately.',
    input: 'Commit message string (title + body)',
    output: 'ClassifierResult { type: bug|feature|mixed|skip, confidence: high|low, reasoning }',
    steps: [
      'Check SKIP_KEYWORDS — if match, return type=skip immediately (no LLM)',
      'Check BUG_KEYWORDS and FEATURE_KEYWORDS',
      'If both match → mixed (high confidence)',
      'If one matches → bug or feature (high confidence)',
      'If neither matches → call LLM (low confidence)',
    ],
    command: 'POST /classify  { message: "<commit message>" }',
    where: 'Local', when: 'Every pipeline request (Step 0)',
  },
  'agents/bug_triage.py': {
    phase: 'p2', icon: '🐛',
    desc: 'Receives a bug report (title + body + changed_files). Builds a retrieval query, fetches the 5 most relevant code chunks from Qdrant, formats them as context, and asks the LLM to return a structured triage result. Produces a narrative field — 3-4 plain-English sentences covering what broke, the root cause, how the fix addresses it, and adjacent risks.',
    input: '{ event: "bug_report", title, body, labels }  (standalone) or commit_title/commit_body via pipeline',
    output: 'BugTriageResult { severity, narrative, root_cause, affected_files, suggested_fix, confidence_score, retrieved_context }',
    steps: [
      'Build query: "bug {title} {identifiers_from_body}"',
      'Retrieve top-5 chunks from Qdrant (retriever.retrieve())',
      'Check max similarity score — if < 0.30, return low-confidence fallback',
      'Format context with format_context() (3000 token budget)',
      'Call LLM with system prompt + context + bug report',
      'Parse JSON response into BugTriageResult — narrative field tells the full story',
    ],
    command: 'POST /bug  { title, body, labels }',
    where: 'Local', when: 'Every request',
  },
  'agents/feature.py': {
    phase: 'p2', icon: '✨',
    desc: 'Step 1b of the pipeline — Feature Analysis. Runs when the classifier identifies a commit as "feature". Retrieves relevant code context, then analyses what was built, why, what APIs changed, and how end users are affected. Produces a narrative field describing what the addition does in plain English.',
    input: '{ commit_title, commit_body, diff, changed_files }',
    output: 'FeatureAnalysis { feature_name, narrative, motivation, api_changes, affected_components, user_impact }',
    steps: [
      'Build retrieval query from commit title + changed files',
      'Retrieve top-5 code chunks for context',
      'Ask LLM to identify what was added, why, and its user impact',
      'narrative field: 3-4 sentences on what this addition does and what devs will notice',
      'Parse into FeatureAnalysis; fall back to title/body on JSON failure',
    ],
    command: 'Called internally by pipeline.py (Step 1b)',
    where: 'Local', when: 'Every pipeline request where type=feature',
  },
  'agents/mixed.py': {
    phase: 'p2', icon: '🔀',
    desc: 'Step 1c of the pipeline — Mixed Analysis. Runs when the classifier identifies a commit as "mixed". A single dedicated agent aware of the dual nature from the start. Uniquely produces an interaction field explaining how the bug fix and feature relate to each other.',
    input: '{ commit_title, commit_body, diff, changed_files }',
    output: 'MixedAnalysis { severity, root_cause, bug_affected_files, feature_name, motivation, api_changes, user_impact, interaction }',
    steps: [
      'Retrieve top-5 code chunks with combined bug+feature query',
      'Prompt LLM with explicit awareness that this commit does BOTH',
      'Generate bug fields + feature fields + interaction field',
      'interaction: how do the bug fix and feature addition relate?',
    ],
    command: 'Called internally by pipeline.py (Step 1c)',
    where: 'Local', when: 'Every pipeline request where type=mixed',
  },
  'agents/review.py': {
    phase: 'p2', icon: '🔎',
    desc: 'Receives a git diff and list of changed files. Retrieves related code context, generates per-file inline comments each with a concrete suggestion, and produces a narrative — 3-4 sentences as a senior reviewer speaking naturally: what changed, the main risk, and an explicit approve/request-changes verdict.',
    input: '{ event: "pull_request", diff, changed_files, repo, pr_number }',
    output: 'ReviewResult { comments: [{ file, line_range, severity, comment, suggestion }], summary, narrative, retrieved_context }',
    steps: [
      'Build query from changed file names and function/class names in diff',
      'Retrieve top-5 chunks (cosine similarity on code structure)',
      'Format context block from retrieved chunks',
      'Call LLM asking for structured code review with narrative verdict',
      'Parse into ReviewResult with list of ReviewComment objects',
    ],
    command: 'POST /review  { diff, changed_files, repo, pr_number }',
    where: 'Local', when: 'Every request',
  },
  'agents/testgen.py': {
    phase: 'p2', icon: '🧪',
    desc: 'Receives a function\'s source code plus commit context (title, body, diff). Retrieves existing test patterns from the test suite, then generates pytest test cases focused on what the commit specifically changed — not just the function in general. test_count is derived from the generated code if the LLM omits it.',
    input: '{ event: "testgen", file_path, function_name, source, commit_title, commit_body, diff }',
    output: 'TestGenResult { generated_tests, test_count, covered_cases, retrieved_context }',
    steps: [
      'Build query: "test {function_name} pytest {file_path}"',
      'Retrieve top-3 test-file chunks (file_filter="test") + top-2 impl chunks',
      'Prepend commit context block: "IMPORTANT — focus on what this commit changed"',
      'Call LLM with function source + test patterns + commit diff as context',
      'Parse into TestGenResult; derive test_count by counting "def test_" if missing',
    ],
    command: 'POST /testgen  { file_path, function_name, source, commit_title, commit_body, diff }',
    where: 'Local', when: 'Every request',
  },
  'agents/docgen.py': {
    phase: 'p2', icon: '📋',
    desc: 'Step 4 (final) of the pipeline — ChangeRecord synthesiser. Receives classification + all upstream agent outputs and produces a ChangeRecord. Sections are conditional on commit type. narrative fields from bug_triage and feature agents are passed through verbatim. The recommendation field is prompted to be specific to the actual commit — naming the exact file, function, and guard to add.',
    input: '{ type, classifier_confidence, commit_title, analysis, review_result, testgen_result }',
    output: 'ChangeRecord { type, bug_section?: { severity, narrative, root_cause, affected_files }, feature_section?: { feature_name, narrative, motivation, api_changes, user_impact }, review_summary, test_coverage, recommendation, affected_files }',
    steps: [
      'Strip generated_tests from testgen_result (too long, confuses the LLM)',
      'Derive affected files from analysis output',
      'Retrieve top-3 code chunks for additional grounding',
      'Build conditional JSON schema prompt based on commit type',
      'Copy narrative verbatim from analysis into bug_section / feature_section',
      'Synthesise all inputs into a ChangeRecord; fall back to analysis fields on parse failure',
    ],
    command: 'Called internally by pipeline.py (Step 4)',
    where: 'Local', when: 'Every pipeline request (Step 4)',
  },
  'agents/pipeline.py': {
    phase: 'p2', icon: '⚡',
    desc: 'Orchestrator that chains all five steps on a single commit. Includes a vector store guard — if Qdrant is empty, raises ValueError before any LLM call. Commit context (title, body, diff) is threaded through to testgen so generated tests focus on what changed.',
    input: '{ commit_sha, commit_title, commit_body, diff, changed_files, repo }',
    output: 'PipelineResult { commit_sha, classification, analysis, analysis_type, review, testgen, change_record }',
    steps: [
      'Guard: probe Qdrant — raise ValueError if vector store is empty',
      'Step 0 — classifier.classify(commit_title + commit_body)',
      'If type=skip → return early (no agents run)',
      'Step 1a/1b/1c — conditional branch: bug_agent / feature_agent / mixed_agent',
      'Step 2 — review.run() on diff + changed_files (always)',
      'Step 3 — retrieve primary function → testgen.run() with commit context (always if code found)',
      'Step 4 — docgen.run() synthesises all outputs → ChangeRecord',
    ],
    command: 'POST /pipeline  { commit_sha, commit_title, commit_body, diff, changed_files, repo }',
    where: 'Local', when: 'Every pipeline request',
  },
  'agents/_utils.py': {
    phase: 'p2', icon: '🛠️',
    desc: 'Shared utility used by all agents. Extracts a valid JSON object from LLM output — handles markdown fences (```json), leading/trailing noise, and falls back to regex search. Prevents crashes when the LLM doesn\'t return perfectly clean JSON.',
    input: 'Raw LLM response string',
    output: 'Parsed Python dict',
    steps: [
      'Try direct json.loads() on the raw string',
      'Strip markdown fences (```json ... ```) and retry',
      'Use regex to find the first {...} block and parse that',
      'Raise ValueError if all attempts fail',
    ],
    command: 'Called internally by agents — not run directly',
    where: 'Local', when: 'Every request',
  },
  'config/llm.py': {
    phase: 'p2', icon: '⚡',
    desc: 'Provider-agnostic LLM wrapper. All agents call config.llm.chat() — swapping backends is a one-line .env change. Supports Ollama (local), OpenAI, and Anthropic.',
    input: 'system prompt, user prompt, temperature, max_tokens',
    output: 'LLM response string',
    steps: [
      'Read LLM_PROVIDER from .env (ollama | openai | anthropic)',
      'For ollama/openai: use OpenAI-compatible client (same API, different base_url)',
      'For anthropic: use anthropic.Anthropic client',
      'Return assistant reply as plain string',
    ],
    command: 'Set LLM_PROVIDER=openai in .env',
    where: 'Local', when: 'Every request',
  },
  'api/main.py': {
    phase: 'p3', icon: '🌐',
    desc: 'The FastAPI server. Routes all incoming requests to agents, manages active repo state in memory, runs ingestion jobs in background threads, and serves the React dashboard. Evaluation is per-run on-demand (POST /evaluate) — not a batch process. The active repo/collection is synced from the frontend on every page load.',
    input: 'HTTP requests from this React dashboard',
    output: 'JSON responses from agents + Qdrant metadata + eval scores',
    steps: [
      'CORS middleware: allows requests from localhost:5173',
      'POST /active-repo: sets active repo slug + collection in memory, calls set_collection()',
      'POST /ingest: starts background thread job (clone→parse→embed→upsert), returns job_id',
      'GET /ingest/status/{job_id}: poll ingest progress (step, message, status)',
      'POST /pipeline: runs all 5 steps, ~28s per run',
      'POST /evaluate: Tier 1 deterministic + Tier 4 gpt-4o judge, returns scores',
      'POST /save-tests: writes generated tests to tests/generated/ with timestamp',
      'GET /fixtures: lists all fixture JSONs from data/fixtures/commits/',
      'GET /stats: Qdrant chunk count for active collection',
      'POST /retrieve + GET /chunks: vector store browser endpoints',
    ],
    command: 'uvicorn api.main:app --reload',
    where: 'Local', when: 'Continuous',
  },
  'finetuning/prepare_data.py': {
    phase: 'p5', icon: '🗂️',
    desc: 'Self-distillation from high-scoring runs. Reads per-run eval_*.json files from evals/results/ (written automatically when POST /evaluate is called), keeps runs where overall_score ≥ threshold (default 0.75), and formats each as an Alpaca instruction pair. Input: commit title + diff + changed files. Output: the ChangeRecord JSON from that high-scoring run. Teaching the model to reliably reproduce what it does when it does it well.',
    input: 'evals/results/eval_*.json  (written by POST /eval-export — triggered from Eval Dashboard)',
    output: 'finetuning/train.jsonl  (Alpaca format: { instruction, input, output })',
    steps: [
      'Scan evals/results/ for eval_*.json files (written on every POST /evaluate call)',
      'Filter to runs where overall_score >= threshold (default 0.75)',
      'For each high-scoring run: build input from commit_title + diff + changed_files',
      'Extract ChangeRecord from pipeline_result as the training target output',
      'Strip generated_tests from ChangeRecord (too large, not needed)',
      'Write one Alpaca JSON line per pair to finetuning/train.jsonl',
    ],
    command: 'python -m finetuning.prepare_data --threshold 0.75',
    where: 'Local', when: 'Manual',
  },
  'finetuning/train.py': {
    phase: 'p5', icon: '🎯',
    desc: 'QLoRA fine-tuning script for CodeLlama-7B. Loads train.jsonl, applies a LoRA adapter (trains only ~0.1% of parameters), and saves the adapter weights. Designed for Google Colab — not runnable locally without a CUDA GPU.',
    input: 'finetuning/train.jsonl',
    output: 'finetuning/output/  (LoRA adapter weights)  — optionally pushed to HuggingFace Hub',
    steps: [
      'Load CodeLlama-7B-Instruct in 4-bit quantization (QLoRA / bitsandbytes)',
      'Attach LoRA adapter: rank=16, alpha=32, targets q/k/v/o projection layers',
      'Format each Alpaca sample as [INST] instruction [/INST] output',
      'Train with SFTTrainer (HuggingFace trl) for 3 epochs',
      'Save LoRA adapter weights (small — a few hundred MB, not the full 7B model)',
      'Optionally push adapter to HuggingFace Hub with --push-to-hub',
    ],
    command: '# On Google Colab:\n!python train.py --data /content/train.jsonl --out /content/sdlc-lora',
    where: 'Colab (GPU)', when: 'Manual',
  },
}

// ── Data journey nodes ────────────────────────────────────────────────────────

const JOURNEY = [
  {
    artifact: 'GitHub repo',
    sub: 'any public Python repo',
    bg: 'bg-slate-700',
    produced: null,
    consumed: 'Ingestion UI → /ingest',
  },
  {
    artifact: 'data/<slug>/',
    sub: 'source code + git history',
    bg: 'bg-slate-700',
    produced: 'ingestion/ingest.py',
    consumed: 'repo_harvest/fetch_real.py',
  },
  {
    artifact: 'Qdrant collection',
    sub: 'sdlc_<slug> · 1536-dim vectors',
    bg: 'bg-purple-800',
    produced: 'ingestion/ingest.py',
    consumed: 'retriever.py → agents',
  },
  {
    artifact: 'data/fixtures/',
    sub: 'bugs · features · mixed (30)',
    bg: 'bg-amber-800',
    produced: 'repo_harvest/fetch_real.py',
    consumed: 'Pipeline fixture dropdown',
  },
  {
    artifact: 'PipelineResult',
    sub: 'classification + analysis\n+ review + testgen\n+ ChangeRecord',
    bg: 'bg-green-800',
    produced: 'agents/pipeline.py',
    consumed: 'POST /evaluate',
  },
  {
    artifact: 'Eval scores',
    sub: 'Tier 1 + Tier 4 (gpt-4o)',
    bg: 'bg-yellow-800',
    produced: 'POST /evaluate',
    consumed: 'localStorage → Eval History',
  },
  {
    artifact: 'Run History',
    sub: 'per-repo · browser only',
    bg: 'bg-indigo-800',
    produced: 'localStorage (namespaced)',
    consumed: 'History + Eval Dashboard',
  },
]

const PHASE_COLORS = {
  p1: 'text-orange-400', prep: 'text-amber-400',
  p2: 'text-green-400',  p3: 'text-blue-400',
  p4: 'text-yellow-400', p5: 'text-purple-400',
}
const PHASE_BG = {
  p1: 'bg-orange-900/40', prep: 'bg-amber-900/40',
  p2: 'bg-green-900/40',  p3: 'bg-blue-900/40',
  p4: 'bg-yellow-900/40', p5: 'bg-purple-900/40',
}
const WHERE_BADGE = {
  'Local':      'bg-slate-700 text-slate-300',
  'Continuous': 'bg-blue-900 text-blue-300',
  'Colab (GPU)':'bg-rose-900 text-rose-300',
}
const WHEN_BADGE = {
  'Once':          'bg-orange-900 text-orange-300',
  'On demand':     'bg-orange-900 text-orange-300',
  'Once per repo': 'bg-orange-900 text-orange-300',
  'Every request': 'bg-green-900 text-green-300',
  'Manual':        'bg-amber-900 text-amber-300',
  'Continuous':    'bg-blue-900 text-blue-300',
}

// ── Component ─────────────────────────────────────────────────────────────────

export default function TechDeepDive() {
  const [expandedFile, setExpandedFile] = useState(null)
  const [activePhase, setActivePhase] = useState(null)

  const visibleFiles = activePhase
    ? Object.entries(FILES).filter(([, f]) => f.phase === activePhase)
    : Object.entries(FILES)

  return (
    <div className="p-8 max-w-5xl">
      {/* Header */}
      <div className="mb-10">
        <p className="text-xs font-mono text-slate-400 uppercase tracking-widest mb-2">Full Project Map</p>
        <h1 className="text-3xl font-bold text-white mb-3">Technical Deep Dive</h1>
        <p className="text-slate-400 text-sm max-w-2xl">
          Every file in the project — what it does, what it consumes, what it produces, and where it runs.
          Click any phase to filter the file cards below.
        </p>
      </div>

      {/* ── Phase timeline ──────────────────────────────────────────────── */}
      <section className="mb-12">
        <h2 className="text-lg font-semibold text-white mb-4">Execution Sequence</h2>
        <div className="relative">
          <div className="absolute left-6 top-0 bottom-0 w-0.5 bg-slate-700" />
          <div className="space-y-4">
            {PHASES.map((phase) => (
              <div key={phase.id} className="relative flex gap-5">
                <div
                  className={`flex-shrink-0 w-12 h-12 rounded-full ${phase.dot} flex items-center justify-center text-white text-sm font-bold z-10 border-4 border-slate-950 cursor-pointer`}
                  onClick={() => setActivePhase(activePhase === phase.id ? null : phase.id)}
                >
                  {phase.icon}
                </div>
                <div
                  className={`flex-1 ${phase.bg} border ${phase.border} rounded-xl p-4 cursor-pointer transition-all ${activePhase === phase.id ? 'ring-2 ring-offset-1 ring-offset-slate-950 ring-white/20' : ''}`}
                  onClick={() => setActivePhase(activePhase === phase.id ? null : phase.id)}
                >
                  <div className="flex items-start justify-between gap-4 flex-wrap">
                    <div className="flex-1">
                      <div className="flex items-center gap-3 mb-1">
                        <span className={`text-xs font-mono font-bold ${phase.text}`}>Phase {phase.n}</span>
                        <span className="text-white font-semibold">{phase.label}</span>
                      </div>
                      <p className="text-slate-400 text-sm leading-relaxed">{phase.desc}</p>
                    </div>
                    <div className="flex-shrink-0 text-right">
                      <div className="text-xs text-slate-500 mb-1">When</div>
                      <div className={`text-xs px-2 py-1 rounded ${phase.text} bg-slate-800`}>{phase.when}</div>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2 mt-3">
                    {phase.files.map(f => (
                      <span key={f} className={`text-xs font-mono px-2 py-1 rounded ${PHASE_BG[phase.id]} ${PHASE_COLORS[phase.id]} border border-current/20`}>
                        {f}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── Data journey ──────────────────────────────────────────────────── */}
      <section className="mb-12">
        <h2 className="text-lg font-semibold text-white mb-2">Data Journey</h2>
        <p className="text-sm text-slate-500 mb-5">What each step produces and what the next step consumes.</p>
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-6 overflow-x-auto">
          <div className="flex items-start gap-2 min-w-max">
            {JOURNEY.map((node, i) => (
              <div key={i} className="flex items-center gap-2">
                <div className={`${node.bg} rounded-xl p-3 text-center w-40`}>
                  <div className="text-white text-xs font-semibold leading-tight">{node.artifact}</div>
                  <div className="text-slate-400 text-xs mt-1 leading-tight whitespace-pre-line">{node.sub}</div>
                  {node.produced && (
                    <div className="text-slate-500 text-xs mt-2 border-t border-white/10 pt-1.5 leading-tight">
                      ← {node.produced}
                    </div>
                  )}
                </div>
                {i < JOURNEY.length - 1 && (
                  <span className="text-slate-600 text-2xl">→</span>
                )}
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── Eval architecture callout ──────────────────────────────────────── */}
      <section className="mb-12">
        <h2 className="text-lg font-semibold text-white mb-4">Evaluation Architecture</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-indigo-950/30 border border-indigo-800 rounded-xl p-5">
            <div className="text-indigo-300 text-xs font-semibold uppercase tracking-widest mb-3">Tier 1 — Deterministic (free)</div>
            <div className="space-y-3">
              {[
                ['Classifier accuracy',         'Did the classifier assign the correct commit type? Compared against fixture commit_type.'],
                ['Affected files recall',        'Jaccard overlap: predicted affected_files vs ground-truth changed_files. Bug commits only.'],
                ['ChangeRecord completeness',    'Are all expected sections present in the final ChangeRecord? (bug_section, feature_section, review_summary, test_coverage, recommendation)'],
              ].map(([name, desc]) => (
                <div key={name}>
                  <div className="text-slate-200 text-xs font-medium">{name}</div>
                  <div className="text-slate-500 text-xs mt-0.5 leading-relaxed">{desc}</div>
                </div>
              ))}
            </div>
          </div>
          <div className="bg-purple-950/30 border border-purple-800 rounded-xl p-5">
            <div className="text-purple-300 text-xs font-semibold uppercase tracking-widest mb-3">Tier 4 — LLM Judge (gpt-4o)</div>
            <div className="space-y-3">
              {[
                ['Testgen commit-relevance',    'Are the generated tests focused on what the commit actually changed, not just the function in general? Scored 0–1.'],
                ['Recommendation specificity',  'Is the ChangeRecord recommendation specific to this commit (names file + function + guard) or generic boilerplate? Scored 0–1.'],
              ].map(([name, desc]) => (
                <div key={name}>
                  <div className="text-slate-200 text-xs font-medium">{name}</div>
                  <div className="text-slate-500 text-xs mt-0.5 leading-relaxed">{desc}</div>
                </div>
              ))}
            </div>
            <div className="mt-4 pt-3 border-t border-purple-800/40">
              <div className="text-slate-500 text-xs">
                <span className="text-slate-400 font-medium">Trigger:</span> Click 📊 Evaluate after any fixture-based pipeline run.
                Results save to localStorage and appear in Eval History — no backend persistence needed.
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ── Run context matrix ─────────────────────────────────────────────── */}
      <section className="mb-12">
        <h2 className="text-lg font-semibold text-white mb-4">Run Context Matrix</h2>
        <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-800 text-left">
                <th className="px-5 py-3 text-slate-500 text-xs font-medium">File / Endpoint</th>
                <th className="px-5 py-3 text-slate-500 text-xs font-medium">Where</th>
                <th className="px-5 py-3 text-slate-500 text-xs font-medium">Frequency</th>
                <th className="px-5 py-3 text-slate-500 text-xs font-medium">Triggered by</th>
              </tr>
            </thead>
            <tbody>
              {[
                ['POST /ingest',                'Local',       'On demand',     'Ingestion page — Start Ingestion button'],
                ['GET /ingest/status/{job_id}', 'Local',       'Every request', 'Ingestion page — polled every 3s during job'],
                ['POST /active-repo',           'Local',       'Every request', 'App.jsx on every page load — syncs localStorage → backend'],
                ['ingestion/ingest.py',         'Local',       'On demand',     'POST /ingest or CLI: python -m ingestion.ingest'],
                ['ingestion/retriever.py',      'Local',       'Every request', 'Each agent call — set_collection() switches repo at runtime'],
                ['repo_harvest/fetch_real.py',  'Local',       'Once per repo', 'Developer — after clone exists (already done for httpx)'],
                ['agents/classifier.py',        'Local',       'Every request', 'Step 0 — called by pipeline.py'],
                ['agents/bug_triage.py',        'Local',       'Every request', 'POST /bug or Step 1a in pipeline'],
                ['agents/review.py',            'Local',       'Every request', 'POST /review or Step 2 in pipeline'],
                ['agents/testgen.py',           'Local',       'Every request', 'POST /testgen or Step 3 in pipeline'],
                ['agents/feature.py',           'Local',       'Every request', 'Step 1b — called by pipeline.py'],
                ['agents/mixed.py',             'Local',       'Every request', 'Step 1c — called by pipeline.py'],
                ['agents/docgen.py',            'Local',       'Every request', 'Step 4 — called by pipeline.py'],
                ['agents/pipeline.py',          'Local',       'Every request', 'POST /pipeline'],
                ['POST /evaluate',              'Local',       'On demand',     'Eval Dashboard or Pipeline page — 📊 Evaluate button'],
                ['POST /eval-export',           'Local',       'On demand',     'Eval Dashboard — 💾 Save for fine-tuning button'],
                ['POST /save-tests',            'Local',       'On demand',     'Pipeline page — save to tests/ button'],
                ['api/main.py',                 'Local',       'Continuous',    'uvicorn api.main:app --reload'],
                ['finetuning/prepare_data.py',  'Local',       'Manual',        'Developer — after eval results exist'],
                ['finetuning/train.py',         'Colab (GPU)', 'Manual',        'Developer — upload train.jsonl to Colab'],
              ].map(([file, where, freq, trigger]) => (
                <tr key={file} className="border-b border-slate-800/50 hover:bg-slate-800/30">
                  <td className="px-5 py-2.5 font-mono text-xs text-indigo-300">{file}</td>
                  <td className="px-5 py-2.5">
                    <span className={`text-xs px-2 py-0.5 rounded ${WHERE_BADGE[where] ?? 'bg-slate-700 text-slate-400'}`}>{where}</span>
                  </td>
                  <td className="px-5 py-2.5">
                    <span className={`text-xs px-2 py-0.5 rounded ${WHEN_BADGE[freq] ?? 'bg-slate-700 text-slate-400'}`}>{freq}</span>
                  </td>
                  <td className="px-5 py-2.5 text-slate-500 text-xs">{trigger}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* ── File cards ─────────────────────────────────────────────────────── */}
      <section>
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-semibold text-white">File Reference</h2>
          <div className="flex items-center gap-2">
            {activePhase && (
              <button
                onClick={() => setActivePhase(null)}
                className="text-xs text-slate-400 hover:text-white bg-slate-800 px-3 py-1.5 rounded-lg transition-colors"
              >
                ✕ Clear filter
              </button>
            )}
            <span className="text-xs text-slate-600">{visibleFiles.length} files</span>
          </div>
        </div>

        <div className="space-y-3">
          {visibleFiles.map(([filename, file]) => {
            const phase = PHASES.find(p => p.id === file.phase)
            const isOpen = expandedFile === filename
            return (
              <div key={filename} className={`bg-slate-900 border ${isOpen ? phase?.border ?? 'border-slate-700' : 'border-slate-800'} rounded-xl overflow-hidden transition-all`}>
                <div
                  className="flex items-center gap-4 p-4 cursor-pointer hover:bg-slate-800/50 transition-colors"
                  onClick={() => setExpandedFile(isOpen ? null : filename)}
                >
                  <span className="text-xl flex-shrink-0">{file.icon}</span>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-white text-sm font-medium font-mono">{filename}</span>
                      <span className={`text-xs px-2 py-0.5 rounded ${PHASE_BG[file.phase]} ${PHASE_COLORS[file.phase]}`}>
                        {phase?.label}
                      </span>
                    </div>
                    <p className="text-slate-500 text-xs mt-0.5 truncate">{file.desc.slice(0, 110)}…</p>
                  </div>
                  <div className="flex gap-2 flex-shrink-0">
                    <span className={`text-xs px-2 py-0.5 rounded ${WHERE_BADGE[file.where] ?? ''}`}>{file.where}</span>
                    <span className={`text-xs px-2 py-0.5 rounded ${WHEN_BADGE[file.when] ?? ''}`}>{file.when}</span>
                    <span className="text-slate-600 text-xs">{isOpen ? '▲' : '▼'}</span>
                  </div>
                </div>

                {isOpen && (
                  <div className="border-t border-slate-800 p-5 space-y-4">
                    <p className="text-slate-300 text-sm leading-relaxed">{file.desc}</p>
                    <div className="grid grid-cols-2 gap-4">
                      <div className="bg-slate-800 rounded-lg p-3">
                        <div className="text-xs text-slate-500 mb-1.5">Input</div>
                        <p className="text-slate-300 text-xs leading-relaxed font-mono">{file.input}</p>
                      </div>
                      <div className="bg-slate-800 rounded-lg p-3">
                        <div className="text-xs text-slate-500 mb-1.5">Output</div>
                        <p className="text-slate-300 text-xs leading-relaxed font-mono">{file.output}</p>
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500 mb-2">Step-by-step</div>
                      <div className="space-y-1.5">
                        {file.steps.map((step, i) => (
                          <div key={i} className="flex gap-3 text-xs">
                            <span className={`flex-shrink-0 w-5 h-5 rounded-full flex items-center justify-center text-xs font-bold ${PHASE_BG[file.phase]} ${PHASE_COLORS[file.phase]}`}>{i + 1}</span>
                            <span className="text-slate-400 leading-relaxed pt-0.5">{step}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500 mb-1.5">Command / Usage</div>
                      <pre className="bg-slate-950 text-green-400 text-xs font-mono px-3 py-2.5 rounded-lg whitespace-pre-wrap">{file.command}</pre>
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </section>
    </div>
  )
}
