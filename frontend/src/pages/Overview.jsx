const TECH = [
  { name: 'FastAPI',      desc: 'REST API server',           color: 'bg-green-900 text-green-300' },
  { name: 'Qdrant',       desc: 'Vector database',           color: 'bg-purple-900 text-purple-300' },
  { name: 'OpenAI',       desc: 'Embeddings + LLM',          color: 'bg-blue-900 text-blue-300' },
  { name: 'tree-sitter',  desc: 'Code parser',               color: 'bg-orange-900 text-orange-300' },
  { name: 'React',        desc: 'This dashboard',            color: 'bg-cyan-900 text-cyan-300' },
  { name: 'Python 3.12',  desc: 'Runtime',                   color: 'bg-yellow-900 text-yellow-300' },
]

const INGEST_NODES = [
  { label: 'GitHub Repo',  sub: 'encode/httpx' },
  { label: 'tree-sitter',  sub: 'AST parse' },
  { label: 'CodeChunks',   sub: 'func + class' },
  { label: 'OpenAI',       sub: 'embed 1536-dim' },
]

// ── System Architecture Diagram ───────────────────────────────────────────────

function SystemArchitecture() {
  return (
    <section className="mb-10">
      <h2 className="text-lg font-semibold text-white mb-1">System Architecture</h2>
      <p className="text-sm text-slate-500 mb-5">
        Two processes share one Qdrant vector store. Ingestion runs once; the pipeline queries it on every commit.
      </p>

      <div className="rounded-xl overflow-hidden border border-slate-700">

        {/* Ingestion lane */}
        <div className="bg-orange-950/20 border-b border-orange-800/30 p-5">
          <div className="flex items-center gap-3 mb-4">
            <span className="text-xs font-mono font-bold text-orange-300 bg-orange-900/40 px-2.5 py-1 rounded-full">
              INGESTION
            </span>
            <span className="text-xs text-slate-500">run once · populate Qdrant</span>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {INGEST_NODES.map((node) => (
              <div key={node.label} className="flex items-center gap-2">
                <div className="bg-slate-800/80 border border-orange-800/30 rounded-lg px-3 py-2 text-center min-w-[80px]">
                  <div className="text-xs font-medium text-white">{node.label}</div>
                  <div className="text-xs text-slate-500 mt-0.5">{node.sub}</div>
                </div>
                <span className="text-orange-800/60 text-base">→</span>
              </div>
            ))}
            <div className="bg-purple-900/60 border-2 border-purple-500 rounded-xl px-5 py-2.5 text-center">
              <div className="text-sm font-bold text-purple-200">Qdrant</div>
              <div className="text-xs text-purple-400 mt-0.5">1,139 vectors</div>
            </div>
          </div>
        </div>

        {/* Bridge indicator */}
        <div className="bg-slate-900 border-b border-slate-800 px-5 py-2.5 flex items-center justify-between">
          <span className="text-xs text-slate-600 italic">Shared vector store — the memory of the system</span>
          <div className="flex items-center gap-2 text-xs text-purple-600">
            <span>↑ ingestion populates</span>
            <div className="w-px h-3 bg-slate-700" />
            <span>pipeline queries ↓</span>
          </div>
        </div>

        {/* Pipeline lane */}
        <div className="bg-indigo-950/20 p-5">
          <div className="flex items-center gap-3 mb-4">
            <span className="text-xs font-mono font-bold text-indigo-300 bg-indigo-900/40 px-2.5 py-1 rounded-full">
              PIPELINE
            </span>
            <span className="text-xs text-slate-500">per commit · five steps in sequence</span>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {/* Input node */}
            <div className="bg-slate-800 border border-slate-600 rounded-lg px-3 py-2 text-center">
              <div className="text-xs font-medium text-white">Git Commit</div>
              <div className="text-xs text-slate-500">title · body · diff</div>
            </div>
            <span className="text-slate-600 text-base">→</span>

            {/* Step 0 */}
            <div className="bg-indigo-900/50 border border-indigo-600 rounded-lg px-3 py-2 text-center">
              <div className="text-xs font-bold text-indigo-400 mb-0.5">0</div>
              <div className="text-xs text-white font-medium">Classify</div>
              <div className="text-xs text-indigo-400/50 mt-0.5">keyword + LLM</div>
            </div>
            <span className="text-slate-600 text-base">→</span>

            {/* Branch: Steps 1a / 1b / 1c */}
            <div className="flex flex-col gap-1.5">
              {[
                ['1a', 'Bug Triage',       'border-red-700    text-red-200    bg-red-900/40'],
                ['1b', 'Feature Analysis', 'border-blue-700   text-blue-200   bg-blue-900/40'],
                ['1c', 'Mixed Analysis',   'border-purple-700 text-purple-200 bg-purple-900/40'],
              ].map(([n, lbl, cls]) => (
                <div key={n} className={`border rounded-lg px-3 py-1.5 flex items-center gap-2 ${cls}`}>
                  <span className="text-xs font-bold opacity-50">{n}</span>
                  <span className="text-xs font-medium">{lbl}</span>
                </div>
              ))}
              <div className="text-center text-xs text-slate-600">one of three</div>
            </div>
            <span className="text-slate-600 text-base">→</span>

            {/* Steps 2, 3, 4 */}
            {[
              ['2', 'PR Review',    'border-yellow-700 bg-yellow-900/30 text-yellow-200'],
              ['3', 'Testgen',      'border-green-700  bg-green-900/30  text-green-200'],
              ['4', 'ChangeRecord', 'border-cyan-600   bg-cyan-900/40   text-cyan-200'],
            ].map(([n, lbl, cls], i) => (
              <div key={n} className="flex items-center gap-1.5">
                <div className={`border rounded-lg px-3 py-2 text-center ${cls}`}>
                  <div className="text-xs font-bold opacity-50">{n}</div>
                  <div className="text-xs font-medium">{lbl}</div>
                </div>
                {i < 2 && <span className="text-slate-600 text-base">→</span>}
              </div>
            ))}
          </div>

          <p className="text-xs text-slate-600 mt-3">
            Steps 1a / 1b / 1c are mutually exclusive — only the one matching the classifier output runs.
            Steps 2, 3, and 4 always run regardless of commit type.
          </p>
        </div>
      </div>
    </section>
  )
}

// ── Pipeline Step Reference ───────────────────────────────────────────────────

function PipelineSteps() {
  return (
    <section className="mb-10">
      <h2 className="text-lg font-semibold text-white mb-1">Pipeline Agents</h2>
      <p className="text-sm text-slate-400 mb-5">
        Seven agents chain in sequence. Steps 1a / 1b / 1c are mutually exclusive — only the one matching
        the commit type runs. Steps 2, 3, 4 always run.
      </p>

      {/* Step 0 — full width */}
      <div className="bg-slate-900 border border-indigo-700 rounded-xl p-5 mb-3">
        <div className="flex items-center gap-2 mb-2">
          <span className="text-xs font-bold font-mono bg-indigo-900 text-indigo-300 px-2 py-0.5 rounded">Step 0</span>
          <span className="text-xl">🔎</span>
          <h3 className="text-white font-semibold">Classify</h3>
        </div>
        <p className="text-slate-400 text-sm leading-relaxed mb-3">
          Runs on every commit before any other agent. Keyword match first — instant and free.
          LLM fallback only when neither bug nor feature keywords match (returns low confidence so callers can decide).
        </p>
        <div className="flex gap-6 text-xs">
          <div><span className="text-slate-500 mr-2">Input:</span><span className="text-slate-300">Commit message (title + body)</span></div>
          <div><span className="text-slate-500 mr-2">Output:</span><span className="text-slate-300">type · confidence · reasoning</span></div>
        </div>
      </div>

      {/* Steps 1a / 1b / 1c — 3 columns */}
      <div className="grid grid-cols-3 gap-3 mb-3">
        {[
          {
            step: '1a', label: 'Bug Triage', icon: '🐛',
            border: 'border-red-700', badge: 'bg-red-900 text-red-300',
            desc: 'Runs when type is "bug". Retrieves 5 relevant code chunks from Qdrant, then identifies severity, root cause, affected files, and a suggested fix.',
            input: 'Commit title + body',
            output: 'Severity · Root cause · Affected files · Fix',
          },
          {
            step: '1b', label: 'Feature Analysis', icon: '✨',
            border: 'border-blue-700', badge: 'bg-blue-900 text-blue-300',
            desc: 'Runs when type is "feature". Retrieves context, then identifies what was built, why it was needed, what APIs changed, and how end users are affected.',
            input: 'Commit title + body + diff',
            output: 'Feature name · Motivation · API changes · User impact',
          },
          {
            step: '1c', label: 'Mixed Analysis', icon: '🔀',
            border: 'border-purple-700', badge: 'bg-purple-900 text-purple-300',
            desc: 'Runs when type is "mixed". Single agent aware of both sides upfront. Uniquely produces an interaction field explaining how the bug fix and feature relate.',
            input: 'Commit title + body + diff',
            output: 'Bug fields + Feature fields + Interaction',
          },
        ].map(a => (
          <div key={a.step} className={`bg-slate-900 border ${a.border} rounded-xl p-4`}>
            <div className="flex items-center gap-2 mb-2">
              <span className={`text-xs font-bold font-mono px-2 py-0.5 rounded ${a.badge}`}>Step {a.step}</span>
              <span>{a.icon}</span>
              <h3 className="text-white text-sm font-semibold">{a.label}</h3>
            </div>
            <p className="text-slate-400 text-xs leading-relaxed mb-3">{a.desc}</p>
            <div className="space-y-1 text-xs">
              <div><span className="text-slate-500 mr-1.5">In:</span><span className="text-slate-300">{a.input}</span></div>
              <div><span className="text-slate-500 mr-1.5">Out:</span><span className="text-slate-300">{a.output}</span></div>
            </div>
          </div>
        ))}
      </div>

      {/* Steps 2 / 3 / 4 — 3 columns */}
      <div className="grid grid-cols-3 gap-3">
        {[
          {
            step: '2', label: 'PR Review', icon: '🔍',
            border: 'border-yellow-700', badge: 'bg-yellow-900 text-yellow-300',
            desc: 'Always runs. Retrieves related code context from Qdrant, generates inline review comments per changed file plus an overall recommendation.',
            input: 'Unified git diff + changed file list',
            output: 'Inline comments · Summary · Recommendation',
          },
          {
            step: '3', label: 'Test Generator', icon: '🧪',
            border: 'border-green-700', badge: 'bg-green-900 text-green-300',
            desc: 'Always runs if relevant code found. Retrieves existing test patterns from Qdrant, generates pytest cases covering the primary changed function.',
            input: 'Function source + file path (from Qdrant)',
            output: 'pytest code · Test count · Covered cases',
          },
          {
            step: '4', label: 'ChangeRecord', icon: '📋',
            border: 'border-cyan-700', badge: 'bg-cyan-900 text-cyan-300',
            desc: 'Always runs. Synthesises all upstream outputs into a ChangeRecord. Sections are conditional — bug_section is null for feature commits, feature_section is null for bug commits.',
            input: 'Classification + analysis + review + testgen results',
            output: 'bug_section · feature_section · review_summary · recommendation',
          },
        ].map(a => (
          <div key={a.step} className={`bg-slate-900 border ${a.border} rounded-xl p-4`}>
            <div className="flex items-center gap-2 mb-2">
              <span className={`text-xs font-bold font-mono px-2 py-0.5 rounded ${a.badge}`}>Step {a.step}</span>
              <span>{a.icon}</span>
              <h3 className="text-white text-sm font-semibold">{a.label}</h3>
            </div>
            <p className="text-slate-400 text-xs leading-relaxed mb-3">{a.desc}</p>
            <div className="space-y-1 text-xs">
              <div><span className="text-slate-500 mr-1.5">In:</span><span className="text-slate-300">{a.input}</span></div>
              <div><span className="text-slate-500 mr-1.5">Out:</span><span className="text-slate-300">{a.output}</span></div>
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}

// ── Main page ─────────────────────────────────────────────────────────────────

export default function Overview() {
  return (
    <div className="p-8 max-w-5xl">

      {/* Hero */}
      <div className="mb-10">
        <p className="text-xs font-mono text-indigo-400 uppercase tracking-widest mb-2">Portfolio Project</p>
        <h1 className="text-3xl font-bold text-white mb-3">SDLC AI Assistant</h1>
        <p className="text-slate-400 text-base leading-relaxed max-w-2xl">
          A retrieval-augmented generation (RAG) system that plugs into a software development lifecycle.
          It indexes a Python codebase into a vector store, classifies incoming git commits, then routes them
          through specialised LLM agents — all grounded in real code context.
          Every commit produces a structured <strong className="text-white">ChangeRecord</strong>.
        </p>
      </div>

      {/* System Architecture */}
      <SystemArchitecture />

      {/* Pipeline Steps */}
      <PipelineSteps />

      {/* repo_harvest */}
      <section className="mb-10 bg-slate-900 border border-amber-800/50 rounded-xl p-6">
        <div className="flex items-center gap-2 mb-2">
          <span className="text-amber-400 font-mono text-sm">repo_harvest/</span>
          <span className="text-xs bg-amber-900/50 text-amber-400 px-2 py-0.5 rounded">run manually</span>
        </div>
        <h2 className="text-white font-semibold mb-2">Ground-Truth Data Preparation</h2>
        <p className="text-slate-400 text-sm leading-relaxed mb-4">
          Before the eval harness can measure <strong className="text-slate-300">task_correctness</strong>, it
          needs fixtures with a known correct answer. The <code className="bg-slate-800 text-amber-300 px-1 rounded text-xs">repo_harvest/</code> folder
          mines the cloned repo under <code className="bg-slate-800 text-slate-300 px-1 rounded text-xs">data/httpx</code> to
          produce those fixtures — no GitHub API needed.
        </p>
        <div className="grid grid-cols-2 gap-4 text-sm">
          <div className="bg-slate-800 rounded-lg p-4">
            <div className="text-amber-400 font-mono text-xs mb-2">fetch_real.py</div>
            <p className="text-slate-400 text-xs leading-relaxed">
              Scans git history with bug + feature keyword sets. Skips CI/docs/infra commits.
              Each matched commit becomes one pipeline fixture (commit_title, commit_body, diff, changed_files)
              written to <code className="text-amber-300">commits/bugs/</code>, <code className="text-amber-300">commits/features/</code>,
              or <code className="text-amber-300">commits/mixed/</code>.
            </p>
            <code className="block mt-2 bg-slate-900 text-green-400 text-xs px-2 py-1.5 rounded font-mono">
              python -m repo_harvest.fetch_real --repo ./data/httpx --count 30
            </code>
          </div>
          <div className="bg-slate-800 rounded-lg p-4">
            <div className="text-amber-400 font-mono text-xs mb-2">generate.py</div>
            <p className="text-slate-400 text-xs leading-relaxed">
              Generates synthetic fixtures by reading function signatures and file structure
              from the cloned repo. These have no expected_output, so they can only be
              scored by LLM-graded faithfulness / context relevance.
            </p>
            <code className="block mt-2 bg-slate-900 text-green-400 text-xs px-2 py-1.5 rounded font-mono">
              python -m repo_harvest.generate all --repo ./data/httpx
            </code>
          </div>
        </div>
      </section>

      {/* How RAG works */}
      <section className="mb-10 bg-slate-900 rounded-xl p-6 border border-slate-800">
        <h2 className="text-lg font-semibold text-white mb-3">How RAG Works (in plain English)</h2>
        <div className="space-y-3">
          {[
            ['1. Index time',   'Every function and class in httpx is parsed, converted to text, and embedded into a 1536-dimension vector. Each vector is stored in Qdrant alongside the original source code.'],
            ['2. Query time',   'When a commit arrives, the agent builds a query from the commit title and changed file names. The same embedding model converts it to a vector. Qdrant finds the 5 nearest stored vectors by cosine similarity — the most relevant code chunks.'],
            ['3. Generation',   'The LLM receives a prompt containing those code chunks as context, plus the commit diff. It generates a structured response grounded in actual code — not hallucinated.'],
            ['4. Confidence gate', 'If all retrieved chunks score below 0.30 similarity, the agent flags low_confidence=true instead of guessing, so developers know the answer may be unreliable.'],
          ].map(([title, body]) => (
            <div key={title} className="flex gap-3">
              <span className="text-indigo-400 font-mono text-sm w-28 flex-shrink-0 pt-0.5">{title}</span>
              <p className="text-slate-400 text-sm leading-relaxed">{body}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Design Patterns */}
      <section className="mb-10">
        <h2 className="text-lg font-semibold text-white mb-1">Design Patterns</h2>
        <p className="text-sm text-slate-500 mb-5">
          Three established patterns working together inside the pipeline.
        </p>
        <div className="grid grid-cols-3 gap-4">

          {/* Orchestrator-Worker */}
          <div className="bg-slate-900 border border-indigo-700 rounded-xl p-5">
            <div className="flex items-center gap-2 mb-3">
              <span className="text-lg">🎯</span>
              <h3 className="text-white font-semibold text-sm">Orchestrator-Worker</h3>
            </div>
            <p className="text-slate-400 text-xs leading-relaxed mb-4">
              <code className="text-indigo-300 bg-slate-800 px-1 rounded">pipeline.py</code> is
              the orchestrator — it decides which workers run and in what order.
              Each agent is a worker that does exactly one job and returns a result.
              Workers don't know about each other.
            </p>
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 text-xs">
                <span className="text-indigo-400 font-mono w-20 flex-shrink-0">orchestrator</span>
                <span className="text-slate-400">pipeline.py</span>
              </div>
              <div className="flex items-center gap-2 text-xs">
                <span className="text-indigo-400 font-mono w-20 flex-shrink-0">workers</span>
                <span className="text-slate-400">classifier · bug_triage · feature · mixed · review · testgen</span>
              </div>
            </div>
          </div>

          {/* Aggregator / Reducer */}
          <div className="bg-slate-900 border border-cyan-700 rounded-xl p-5">
            <div className="flex items-center gap-2 mb-3">
              <span className="text-lg">🔀</span>
              <h3 className="text-white font-semibold text-sm">Aggregator / Reducer</h3>
            </div>
            <p className="text-slate-400 text-xs leading-relaxed mb-4">
              Borrowed from MapReduce —  workers <em>map</em> over the commit (each
              producing one piece), then <code className="text-cyan-300 bg-slate-800 px-1 rounded">docgen.py</code> <em>reduces</em> all
              outputs into a single ChangeRecord. It's the only agent that sees
              the full picture.
            </p>
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 text-xs">
                <span className="text-cyan-400 font-mono w-20 flex-shrink-0">map</span>
                <span className="text-slate-400">steps 0 → 3 each produce one result</span>
              </div>
              <div className="flex items-center gap-2 text-xs">
                <span className="text-cyan-400 font-mono w-20 flex-shrink-0">reduce</span>
                <span className="text-slate-400">docgen.py synthesises all → ChangeRecord</span>
              </div>
            </div>
          </div>

          {/* Skeleton-of-Thought */}
          <div className="bg-slate-900 border border-purple-700 rounded-xl p-5">
            <div className="flex items-center gap-2 mb-3">
              <span className="text-lg">🦴</span>
              <h3 className="text-white font-semibold text-sm">Skeleton-of-Thought</h3>
            </div>
            <p className="text-slate-400 text-xs leading-relaxed mb-4">
              The ChangeRecord schema is a skeleton with named slots.
              Each upstream agent fills exactly one slot. The skeleton
              is conditional — <code className="text-purple-300 bg-slate-800 px-1 rounded">bug_section</code> is
              null for feature commits, <code className="text-purple-300 bg-slate-800 px-1 rounded">feature_section</code> is
              null for bug commits.
            </p>
            <div className="bg-slate-800 rounded-lg p-3 font-mono text-xs space-y-0.5">
              <div><span className="text-purple-400">bug_section</span><span className="text-slate-500">     ← Step 1a</span></div>
              <div><span className="text-purple-400">feature_section</span><span className="text-slate-500">  ← Step 1b / 1c</span></div>
              <div><span className="text-purple-400">review_summary</span><span className="text-slate-500">   ← Step 2</span></div>
              <div><span className="text-purple-400">test_coverage</span><span className="text-slate-500">    ← Step 3</span></div>
              <div><span className="text-purple-400">recommendation</span><span className="text-slate-500">   ← Step 4</span></div>
            </div>
          </div>

        </div>
      </section>

      {/* Tech stack */}
      <section>
        <h2 className="text-lg font-semibold text-white mb-3">Tech Stack</h2>
        <div className="flex flex-wrap gap-2">
          {TECH.map(t => (
            <div key={t.name} className={`${t.color} rounded-lg px-3 py-2`}>
              <div className="text-sm font-medium">{t.name}</div>
              <div className="text-xs opacity-70">{t.desc}</div>
            </div>
          ))}
        </div>
      </section>
    </div>
  )
}
