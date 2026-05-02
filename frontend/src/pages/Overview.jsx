const TECH = [
  { name: 'FastAPI', desc: 'REST API server', color: 'bg-green-900 text-green-300' },
  { name: 'Qdrant', desc: 'Vector database', color: 'bg-purple-900 text-purple-300' },
  { name: 'OpenAI', desc: 'Embeddings + LLM', color: 'bg-blue-900 text-blue-300' },
  { name: 'tree-sitter', desc: 'Code parser', color: 'bg-orange-900 text-orange-300' },
  { name: 'React', desc: 'This dashboard', color: 'bg-cyan-900 text-cyan-300' },
  { name: 'Python 3.12', desc: 'Runtime', color: 'bg-yellow-900 text-yellow-300' },
]

const AGENTS = [
  {
    name: 'Bug Triage',
    icon: '🐛',
    color: 'border-red-700',
    desc: 'Receives a bug report (title + body). Retrieves the 5 most relevant code chunks from Qdrant, then asks the LLM to identify severity, root cause, affected files, and a suggested fix.',
    input: 'Bug title + description',
    output: 'Severity · Root cause · Suggested fix · Confidence score',
  },
  {
    name: 'PR Review',
    icon: '🔍',
    color: 'border-yellow-700',
    desc: 'Receives a git diff. Retrieves related code context, then generates inline review comments for each changed file plus an overall recommendation (approve / request changes).',
    input: 'Unified git diff + changed file list',
    output: 'Inline comments per file · Summary · Recommendation',
  },
  {
    name: 'Test Generator',
    icon: '🧪',
    color: 'border-green-700',
    desc: 'Receives a function\'s source code. Retrieves existing test patterns from the codebase, then generates pytest test cases covering the happy path, edge cases, and error conditions.',
    input: 'Function source code + file path',
    output: 'pytest code · Test count · Covered cases list',
  },
  {
    name: 'Doc Generator',
    icon: '📝',
    color: 'border-blue-700',
    desc: 'Receives a list of under-documented modules. Retrieves their source, then generates Google-style docstrings and a changelog entry summarising recent changes.',
    input: 'Module paths + recent commits',
    output: 'Docstrings per module · Changelog entry',
  },
]

const FLOW = [
  { label: 'Git Repo', sub: 'encode/httpx', bg: 'bg-slate-700' },
  { label: 'tree-sitter', sub: 'AST parser', bg: 'bg-orange-800' },
  { label: 'CodeChunk', sub: 'func / class', bg: 'bg-slate-700' },
  { label: 'OpenAI', sub: 'text-embedding-3-small', bg: 'bg-blue-800' },
  { label: 'Qdrant', sub: '1 139 vectors', bg: 'bg-purple-800' },
]

export default function Overview() {
  return (
    <div className="p-8 max-w-5xl">
      {/* Hero */}
      <div className="mb-10">
        <p className="text-xs font-mono text-indigo-400 uppercase tracking-widest mb-2">Portfolio Project</p>
        <h1 className="text-3xl font-bold text-white mb-3">SDLC AI Assistant</h1>
        <p className="text-slate-400 text-base leading-relaxed max-w-2xl">
          A retrieval-augmented generation (RAG) system that plugs into a software development
          lifecycle. It indexes a Python codebase, then answers developer queries using four
          specialised LLM agents — all grounded in real code context pulled from a vector store.
        </p>
      </div>

      {/* Ingestion pipeline flow */}
      <section className="mb-10">
        <h2 className="text-lg font-semibold text-white mb-1">Ingestion Pipeline</h2>
        <p className="text-sm text-slate-400 mb-4">
          Code flows through this pipeline once to populate the vector store. Agents query it at runtime.
        </p>
        <div className="flex items-center gap-2 flex-wrap">
          {FLOW.map((step, i) => (
            <div key={i} className="flex items-center gap-2">
              <div className={`${step.bg} rounded-lg px-4 py-3 text-center min-w-[100px]`}>
                <div className="text-white text-sm font-medium">{step.label}</div>
                <div className="text-slate-400 text-xs mt-0.5">{step.sub}</div>
              </div>
              {i < FLOW.length - 1 && (
                <span className="text-slate-600 text-xl font-light">→</span>
              )}
            </div>
          ))}
          <span className="text-slate-600 text-xl font-light">→</span>
          <div className="bg-indigo-900 rounded-lg px-4 py-3 text-center min-w-[100px]">
            <div className="text-white text-sm font-medium">Agent Query</div>
            <div className="text-slate-400 text-xs mt-0.5">at runtime</div>
          </div>
        </div>
      </section>

      {/* Agents */}
      <section className="mb-10">
        <h2 className="text-lg font-semibold text-white mb-1">Four LLM Agents</h2>
        <p className="text-sm text-slate-400 mb-4">
          Each agent embeds the incoming request, retrieves the top-5 most similar code chunks
          from Qdrant, and grounds the LLM response in that context.
        </p>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {AGENTS.map((a) => (
            <div key={a.name} className={`bg-slate-900 border ${a.color} rounded-xl p-5`}>
              <div className="flex items-center gap-2 mb-2">
                <span className="text-xl">{a.icon}</span>
                <h3 className="text-white font-semibold">{a.name}</h3>
              </div>
              <p className="text-slate-400 text-sm leading-relaxed mb-3">{a.desc}</p>
              <div className="space-y-1.5">
                <div className="text-xs">
                  <span className="text-slate-500 mr-2">Input:</span>
                  <span className="text-slate-300">{a.input}</span>
                </div>
                <div className="text-xs">
                  <span className="text-slate-500 mr-2">Output:</span>
                  <span className="text-slate-300">{a.output}</span>
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* How RAG works */}
      <section className="mb-10 bg-slate-900 rounded-xl p-6 border border-slate-800">
        <h2 className="text-lg font-semibold text-white mb-3">How RAG Works (in plain English)</h2>
        <div className="space-y-3">
          {[
            ['1. Index time', 'Every function and class in httpx is parsed, converted to text, and embedded into a 1536-dimension vector. Each vector is stored in Qdrant alongside the original source code.'],
            ['2. Query time', 'When a bug report arrives, the same embedding model converts it to a vector. Qdrant finds the 5 nearest stored vectors by cosine similarity — these are the most relevant code chunks.'],
            ['3. Generation', 'The LLM receives a prompt containing those code chunks as context, plus the original bug report. It generates a structured response grounded in actual code — not hallucinated.'],
            ['4. Confidence gate', 'If all retrieved chunks score below 0.30 similarity, the agent flags low_confidence=true instead of guessing, so developers know the answer may be unreliable.'],
          ].map(([title, body]) => (
            <div key={title} className="flex gap-3">
              <span className="text-indigo-400 font-mono text-sm w-24 flex-shrink-0 pt-0.5">{title}</span>
              <p className="text-slate-400 text-sm leading-relaxed">{body}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Tech stack */}
      <section>
        <h2 className="text-lg font-semibold text-white mb-3">Tech Stack</h2>
        <div className="flex flex-wrap gap-2">
          {TECH.map((t) => (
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
