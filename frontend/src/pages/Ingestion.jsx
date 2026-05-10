import { useState, useEffect, useRef } from 'react'
import { getActiveRepo, setActiveRepo, slugToCollection } from '../components/PipelineShared'

const API = 'http://localhost:8000'

const STEPS_META = [
  { n: 1, label: 'Clone repo',        desc: 'GitPython clones or pulls the target repository (depth=500).' },
  { n: 2, label: 'Parse files',       desc: 'tree-sitter walks every .py file and extracts function/class nodes.' },
  { n: 3, label: 'Embed with OpenAI', desc: 'text-embedding-3-small converts each chunk to a 1536-dim vector.' },
  { n: 4, label: 'Upsert to Qdrant',  desc: 'Vectors and payloads are written into a Qdrant collection (idempotent).' },
]

function StepRow({ n, label, desc, state }) {
  // state: 'waiting' | 'active' | 'done' | 'error'
  const icon = state === 'done'    ? '✓'
             : state === 'error'   ? '✗'
             : state === 'active'  ? '…'
             : '○'
  const color = state === 'done'   ? 'text-green-400 border-green-700 bg-green-900/20'
              : state === 'error'  ? 'text-red-400   border-red-700   bg-red-900/20'
              : state === 'active' ? 'text-indigo-300 border-indigo-600 bg-indigo-900/20'
              :                      'text-slate-600  border-slate-700  bg-slate-900/10'
  return (
    <div className={`flex items-start gap-3 border rounded-lg px-4 py-3 transition-all duration-300 ${color}`}>
      <span className="font-mono font-bold text-base w-5 shrink-0 mt-0.5">{icon}</span>
      <div>
        <div className="text-sm font-medium">{label}</div>
        <div className="text-xs opacity-60 mt-0.5">{desc}</div>
      </div>
    </div>
  )
}

function ActiveRepoCard({ repo, stats, onSwitch }) {
  return (
    <div className="bg-indigo-950/30 border border-indigo-700 rounded-xl p-5 mb-8">
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="text-xs font-mono text-indigo-400 uppercase tracking-widest mb-1">Active Repo</div>
          <div className="text-xl font-bold text-white mb-1">{repo.slug}</div>
          <div className="text-xs text-slate-500 font-mono">collection: {repo.collection}</div>
          {stats && (
            <div className="flex gap-4 mt-3">
              <div className="text-sm">
                <span className="text-2xl font-bold text-indigo-300">{stats.total ?? 0}</span>
                <span className="text-slate-500 text-xs ml-1">chunks</span>
              </div>
              <div className="text-sm">
                <span className="text-xl font-bold text-blue-300">{stats.by_type?.function ?? 0}</span>
                <span className="text-slate-500 text-xs ml-1">functions</span>
              </div>
              <div className="text-sm">
                <span className="text-xl font-bold text-purple-300">{stats.by_type?.class ?? 0}</span>
                <span className="text-slate-500 text-xs ml-1">classes</span>
              </div>
            </div>
          )}
          {stats?.total === 0 && (
            <div className="mt-3 text-yellow-400 text-xs">
              ⚠ Vector store is empty — run ingestion below.
            </div>
          )}
        </div>
        <button
          onClick={onSwitch}
          className="text-xs text-slate-400 hover:text-white border border-slate-700 hover:border-slate-500 px-3 py-1.5 rounded-lg transition-colors shrink-0"
        >
          Switch repo
        </button>
      </div>
    </div>
  )
}

export default function Ingestion() {
  const [activeRepo, setActiveRepoState] = useState(getActiveRepo())
  const [stats, setStats]               = useState(null)
  const [repoUrl, setRepoUrl]           = useState('')
  const [repoSlug, setRepoSlug]         = useState('')
  const [jobId, setJobId]               = useState(null)
  const [jobStatus, setJobStatus]       = useState(null)
  const [error, setError]               = useState('')
  const [showSwitch, setShowSwitch]     = useState(false)
  const pollRef = useRef(null)

  useEffect(() => {
    fetchStats()
    syncRepoToBackend(activeRepo)
  }, [activeRepo])

  useEffect(() => {
    return () => { if (pollRef.current) clearInterval(pollRef.current) }
  }, [])

  function fetchStats() {
    fetch(`${API}/stats`)
      .then(r => r.json())
      .then(setStats)
      .catch(() => setStats(null))
  }

  function syncRepoToBackend(repo) {
    fetch(`${API}/active-repo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(repo),
    }).catch(() => {})
  }

  function deriveSlug(url) {
    // https://github.com/encode/httpx  →  encode/httpx
    const m = url.match(/github\.com\/([^/]+\/[^/]+?)(?:\.git)?$/)
    return m ? m[1] : ''
  }

  function onUrlChange(url) {
    setRepoUrl(url)
    setRepoSlug(deriveSlug(url))
    setError('')
  }

  async function startIngest() {
    if (!repoUrl || !repoSlug) { setError('Enter a valid GitHub URL'); return }
    setError('')
    setJobStatus({ status: 'running', step: 0, step_label: 'Starting', message: 'Queued…' })
    try {
      const res  = await fetch(`${API}/ingest`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repo_url: repoUrl, repo_slug: repoSlug }),
      })
      const data = await res.json()
      setJobId(data.job_id)
      pollRef.current = setInterval(() => pollStatus(data.job_id), 3000)
    } catch (e) {
      setError(String(e))
      setJobStatus(null)
    }
  }

  function pollStatus(id) {
    fetch(`${API}/ingest/status/${id}`)
      .then(r => r.json())
      .then(data => {
        setJobStatus(data)
        if (data.status === 'done' || data.status === 'error') {
          clearInterval(pollRef.current)
          if (data.status === 'done') fetchStats()
        }
      })
      .catch(() => {})
  }

  function activateNewRepo() {
    const collection = slugToCollection(repoSlug)
    const repo = { slug: repoSlug, collection }
    setActiveRepo(repoSlug, collection)
    setActiveRepoState(repo)
    syncRepoToBackend(repo)
    setJobId(null)
    setJobStatus(null)
    setRepoUrl('')
    setRepoSlug('')
    setShowSwitch(false)
  }

  function getStepState(n) {
    if (!jobStatus) return 'waiting'
    if (jobStatus.status === 'error') return n <= jobStatus.step ? (n === jobStatus.step ? 'error' : 'done') : 'waiting'
    if (jobStatus.status === 'done') return 'done'
    if (n < jobStatus.step) return 'done'
    if (n === jobStatus.step) return 'active'
    return 'waiting'
  }

  return (
    <div className="p-8 max-w-4xl">
      <div className="mb-8">
        <p className="text-xs font-mono text-orange-400 uppercase tracking-widest mb-2">Phase 1</p>
        <h1 className="text-3xl font-bold text-white mb-3">Ingestion</h1>
        <p className="text-slate-400 text-sm leading-relaxed max-w-2xl">
          Clone a Python repo, chunk it at the function/class level, embed each chunk, and load it
          into Qdrant. Switch repos at any time — each repo gets its own vector store collection
          and run history.
        </p>
      </div>

      {/* Active repo */}
      <ActiveRepoCard repo={activeRepo} stats={stats} onSwitch={() => setShowSwitch(!showSwitch)} />

      {/* Ingest panel */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-6 mb-8">
        <h2 className="text-base font-semibold text-white mb-1">
          {showSwitch ? 'Switch to a Different Repo' : 'Ingest a Repo'}
        </h2>
        <p className="text-slate-500 text-xs mb-5">
          Paste a public GitHub URL. The repo is cloned, parsed, embedded, and loaded into a
          dedicated Qdrant collection. Re-running is safe — upsert is idempotent.
        </p>

        <div className="flex gap-3 mb-2">
          <input
            className="flex-1 bg-slate-800 border border-slate-700 rounded-lg px-3 py-2.5 text-white text-sm focus:outline-none focus:border-indigo-500 font-mono"
            placeholder="https://github.com/encode/httpx"
            value={repoUrl}
            onChange={e => onUrlChange(e.target.value)}
            disabled={jobStatus?.status === 'running'}
          />
          <button
            onClick={startIngest}
            disabled={!repoUrl || !repoSlug || jobStatus?.status === 'running'}
            className="bg-orange-700 hover:bg-orange-600 text-white px-5 py-2.5 rounded-lg text-sm font-medium transition-colors disabled:opacity-50 shrink-0"
          >
            {jobStatus?.status === 'running' ? 'Running…' : '▶ Start Ingestion'}
          </button>
        </div>

        {repoSlug && (
          <div className="text-xs text-slate-500 mb-4">
            Slug: <span className="text-indigo-300 font-mono">{repoSlug}</span>
            <span className="mx-2">·</span>
            Collection: <span className="text-indigo-300 font-mono">{slugToCollection(repoSlug)}</span>
          </div>
        )}

        {error && <p className="text-red-400 text-xs mb-4">{error}</p>}

        {/* Progress steps */}
        {jobStatus && (
          <div className="space-y-2 mt-4">
            {STEPS_META.map(s => (
              <StepRow key={s.n} {...s} state={getStepState(s.n)} />
            ))}
            <div className={`text-xs px-4 py-2 rounded-lg mt-2 ${
              jobStatus.status === 'done'  ? 'text-green-400 bg-green-900/20 border border-green-800' :
              jobStatus.status === 'error' ? 'text-red-400   bg-red-900/20   border border-red-800'   :
                                             'text-slate-400 bg-slate-800'
            }`}>
              {jobStatus.message}
            </div>

            {/* Set active after done */}
            {jobStatus.status === 'done' && repoSlug !== activeRepo.slug && (
              <button
                onClick={activateNewRepo}
                className="w-full mt-2 bg-indigo-700 hover:bg-indigo-600 text-white py-2.5 rounded-lg text-sm font-medium transition-colors"
              >
                ✓ Set <span className="font-mono">{repoSlug}</span> as active repo
              </button>
            )}
            {jobStatus.status === 'done' && repoSlug === activeRepo.slug && (
              <p className="text-green-400 text-xs text-center mt-2">
                ✓ Already the active repo — vector store updated.
              </p>
            )}
          </div>
        )}
      </div>

      {/* Technical explanation — collapsible */}
      <details className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">
        <summary className="px-6 py-4 text-sm text-slate-400 cursor-pointer hover:text-white font-medium">
          How ingestion works (technical detail)
        </summary>
        <div className="px-6 pb-6 space-y-4">
          {[
            {
              n: '01', title: 'Clone / locate the repo',
              command: 'python -m ingestion.ingest --repo https://github.com/encode/httpx',
              desc: 'GitPython clones the target repository into ./data/<slug> with depth=500. If already cloned, it pulls latest.',
            },
            {
              n: '02', title: 'Walk and filter .py files',
              command: 'collect_chunks(repo_path)  # ingestion/ingest.py',
              desc: 'Every .py file is discovered with rglob("*.py"). Files in .git/, venv/, __pycache__/ are excluded.',
            },
            {
              n: '03', title: 'Parse with tree-sitter',
              command: 'parse_python_file(file_path, repo_root)',
              desc: 'tree-sitter builds a CST and extracts function_definition and class_definition nodes. Each becomes a CodeChunk with file_path, node_name, source, start_line, end_line.',
            },
            {
              n: '04', title: 'Embed with OpenAI',
              command: 'embed_chunks(chunks)  # model: text-embedding-3-small',
              desc: 'Each chunk is converted to embed_text = "# file_path [node_type: node_name]\\n" + source, then embedded in batches of 100. 1536-dim float vectors.',
            },
            {
              n: '05', title: 'Upsert into Qdrant',
              command: 'upsert_to_qdrant(chunks, vectors, collection=collection)',
              desc: 'Vectors + payloads are upserted into a repo-specific Qdrant collection (cosine distance). Re-running replaces existing points by ID — safe to run repeatedly.',
            },
          ].map(step => (
            <div key={step.n} className="flex items-start gap-4 pt-4 border-t border-slate-800 first:border-0 first:pt-0">
              <span className="text-xl font-mono text-slate-600 font-bold w-8 shrink-0">{step.n}</span>
              <div>
                <h3 className="text-white font-medium text-sm mb-1">{step.title}</h3>
                <code className="block bg-slate-800 text-green-400 text-xs font-mono px-3 py-2 rounded mb-2">{step.command}</code>
                <p className="text-slate-400 text-sm leading-relaxed">{step.desc}</p>
              </div>
            </div>
          ))}
        </div>
      </details>
    </div>
  )
}
