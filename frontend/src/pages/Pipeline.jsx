import { useState, useEffect } from 'react'
import { TypeBadge, ChangeRecordView, TestgenPanel, EvalScorecard, saveRun, saveEval } from '../components/PipelineShared'

const API = 'http://localhost:8000'

// ── Keyword data (mirrors agents/classifier.py) ───────────────────────────────

const KEYWORDS = {
  skip:    ['ci', 'cd', 'bump', 'release', 'docs', 'typo', 'lint', 'merge', 'revert', 'chore'],
  bug:     ['fix', 'bug', 'error', 'issue', 'patch', 'crash', 'broken', 'invalid', 'wrong'],
  feature: ['add', 'implement', 'introduce', 'new', 'enhance', 'refactor', 'improve', 'enable'],
}

function likelySkip(title) {
  const lower = title.toLowerCase()
  const hasBug     = KEYWORDS.bug.some(k => lower.includes(k))
  const hasFeature = KEYWORDS.feature.some(k => lower.includes(k))
  return !hasBug && !hasFeature
}

// ── Local helpers ─────────────────────────────────────────────────────────────

function Kw({ word, color }) {
  const colors = {
    red:    'bg-red-900/50 text-red-300',
    blue:   'bg-blue-900/50 text-blue-300',
    slate:  'bg-slate-700 text-slate-400',
  }
  return <span className={`${colors[color]} text-xs px-1.5 py-0.5 rounded font-mono`}>{word}</span>
}

// ── Classification Mindmap ────────────────────────────────────────────────────

function ClassificationMap() {
  return (
    <div className="bg-slate-900 rounded-xl border border-slate-800 p-6">
      <h3 className="text-sm font-semibold text-white mb-1">Classification Decision Tree</h3>
      <p className="text-xs text-slate-500 mb-5">Step 0 — runs on every commit before any other agent</p>

      {/* Root node */}
      <div className="flex justify-center mb-2">
        <div className="bg-indigo-900/50 border border-indigo-600 rounded-lg px-6 py-2.5 text-sm text-white font-medium">
          Commit Message
        </div>
      </div>
      <div className="flex justify-center mb-2">
        <div className="w-px h-5 bg-slate-600" />
      </div>
      <div className="flex justify-center mb-2">
        <div className="bg-slate-800 border border-slate-600 rounded-lg px-4 py-1.5 text-xs text-slate-300 font-medium">
          Keyword Check
        </div>
      </div>
      <div className="flex justify-center mb-4">
        <div className="w-px h-5 bg-slate-600" />
      </div>

      {/* Four branches */}
      <div className="grid grid-cols-4 gap-3">
        {/* SKIP */}
        <div className="flex flex-col items-center gap-2">
          <div className="bg-slate-800/80 border border-slate-700 rounded-lg p-3 w-full">
            <div className="text-xs text-slate-400 font-semibold mb-2 text-center">SKIP</div>
            <div className="flex flex-wrap gap-1 justify-center">
              {KEYWORDS.skip.slice(0, 6).map(k => <Kw key={k} word={k} color="slate" />)}
            </div>
          </div>
          <div className="w-px h-4 bg-slate-700" />
          <div className="bg-slate-800 border border-slate-700 rounded-lg p-2 w-full text-center">
            <div className="text-slate-500 text-xs">🚫 Discard</div>
            <div className="text-slate-600 text-xs">not harvested</div>
          </div>
        </div>

        {/* BUG */}
        <div className="flex flex-col items-center gap-2">
          <div className="bg-red-950/40 border border-red-800 rounded-lg p-3 w-full">
            <div className="text-xs text-red-400 font-semibold mb-2 text-center">BUG</div>
            <div className="flex flex-wrap gap-1 justify-center">
              {KEYWORDS.bug.slice(0, 6).map(k => <Kw key={k} word={k} color="red" />)}
            </div>
          </div>
          <div className="w-px h-4 bg-red-800" />
          <div className="bg-red-900/30 border border-red-800 rounded-lg p-2 w-full text-center">
            <div className="text-red-300 text-xs font-medium">Step 1a</div>
            <div className="text-red-400 text-xs">Bug Triage</div>
          </div>
        </div>

        {/* FEATURE */}
        <div className="flex flex-col items-center gap-2">
          <div className="bg-blue-950/40 border border-blue-800 rounded-lg p-3 w-full">
            <div className="text-xs text-blue-400 font-semibold mb-2 text-center">FEATURE</div>
            <div className="flex flex-wrap gap-1 justify-center">
              {KEYWORDS.feature.slice(0, 6).map(k => <Kw key={k} word={k} color="blue" />)}
            </div>
          </div>
          <div className="w-px h-4 bg-blue-800" />
          <div className="bg-blue-900/30 border border-blue-800 rounded-lg p-2 w-full text-center">
            <div className="text-blue-300 text-xs font-medium">Step 1b</div>
            <div className="text-blue-400 text-xs">Feature Analysis</div>
          </div>
        </div>

        {/* NEITHER */}
        <div className="flex flex-col items-center gap-2">
          <div className="bg-yellow-950/40 border border-yellow-800 rounded-lg p-3 w-full">
            <div className="text-xs text-yellow-400 font-semibold mb-2 text-center">NEITHER</div>
            <div className="text-yellow-600 text-xs text-center">no keyword match</div>
            <div className="text-yellow-400 text-xs text-center mt-1">↓ LLM decides</div>
          </div>
          <div className="w-px h-4 bg-yellow-800" />
          <div className="bg-yellow-900/30 border border-yellow-800 rounded-lg p-2 w-full text-center">
            <div className="text-yellow-300 text-xs font-medium">LLM Fallback</div>
            <div className="text-yellow-500 text-xs">low confidence</div>
          </div>
        </div>
      </div>

      {/* Mixed note */}
      <div className="mt-4 bg-purple-950/30 border border-purple-800 rounded-lg px-4 py-3 text-center">
        <span className="text-purple-300 text-xs">When both BUG + FEATURE keywords match → </span>
        <span className="text-purple-200 text-xs font-semibold">Step 1c Mixed Analysis</span>
        <span className="text-purple-300 text-xs"> — single agent that captures both sides plus an </span>
        <span className="text-purple-200 font-mono text-xs">interaction</span>
        <span className="text-purple-300 text-xs"> field</span>
      </div>

      {/* Confidence explanation */}
      <div className="mt-4 grid grid-cols-2 gap-3">
        <div className="bg-green-950/20 border border-green-800/40 rounded-lg px-4 py-3">
          <div className="flex items-center gap-2 mb-1.5">
            <span className="text-xs font-bold text-green-400 bg-green-900/50 px-2 py-0.5 rounded">confidence: high</span>
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">
            At least one keyword matched. Classification is deterministic — <strong className="text-slate-300">no LLM called</strong>.
            Result is instant and free.
          </p>
        </div>
        <div className="bg-yellow-950/20 border border-yellow-800/40 rounded-lg px-4 py-3">
          <div className="flex items-center gap-2 mb-1.5">
            <span className="text-xs font-bold text-yellow-400 bg-yellow-900/50 px-2 py-0.5 rounded">confidence: low</span>
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">
            Zero keywords matched. <strong className="text-slate-300">LLM is called</strong> to decide the type.
            Triggered by absence of signal — not by a weak score.
          </p>
        </div>
      </div>
    </div>
  )
}

// ── Pipeline Flow Diagram ─────────────────────────────────────────────────────

const STEPS = [
  { id: 'classify', n: '0', label: 'Classify',      color: 'indigo', always: true },
  { id: 'bug',      n: '1a', label: 'Bug Triage',   color: 'red',    types: ['bug'] },
  { id: 'feature',  n: '1b', label: 'Feature',      color: 'blue',   types: ['feature'] },
  { id: 'mixed',    n: '1c', label: 'Mixed',        color: 'purple', types: ['mixed'] },
  { id: 'review',   n: '2',  label: 'PR Review',    color: 'yellow', always: true },
  { id: 'testgen',  n: '3',  label: 'Test Gen',     color: 'green',  always: true },
  { id: 'record',   n: '4',  label: 'ChangeRecord', color: 'cyan',   always: true },
]

const STEP_COLORS = {
  indigo: { active: 'bg-indigo-700 border-indigo-500 text-white',   inactive: 'bg-slate-800 border-slate-700 text-slate-500' },
  red:    { active: 'bg-red-800 border-red-600 text-white',         inactive: 'bg-slate-800 border-slate-700 text-slate-500' },
  blue:   { active: 'bg-blue-800 border-blue-600 text-white',       inactive: 'bg-slate-800 border-slate-700 text-slate-500' },
  purple: { active: 'bg-purple-800 border-purple-600 text-white',   inactive: 'bg-slate-800 border-slate-700 text-slate-500' },
  yellow: { active: 'bg-yellow-700 border-yellow-500 text-white',   inactive: 'bg-slate-800 border-slate-700 text-slate-500' },
  green:  { active: 'bg-green-800 border-green-600 text-white',     inactive: 'bg-slate-800 border-slate-700 text-slate-500' },
  cyan:   { active: 'bg-cyan-800 border-cyan-600 text-white',       inactive: 'bg-slate-800 border-slate-700 text-slate-500' },
}

function PipelineFlow({ activeType, ran }) {
  function isActive(step) {
    if (step.always) return ran
    if (!activeType || !ran) return false
    return step.types?.includes(activeType)
  }

  return (
    <div className="bg-slate-900 rounded-xl border border-slate-800 p-6">
      <h3 className="text-sm font-semibold text-white mb-1">Pipeline Flow</h3>
      <p className="text-xs text-slate-500 mb-5">Steps light up after a run. Steps 1a/1b/1c are mutually exclusive.</p>
      <div className="flex items-start gap-1 flex-wrap">
        {STEPS.map((step, i) => {
          const active = isActive(step)
          const c = STEP_COLORS[step.color]
          return (
            <div key={step.id} className="flex items-center gap-1">
              <div className={`border rounded-lg px-3 py-2.5 text-center min-w-[72px] transition-all duration-500 ${active ? c.active : c.inactive}`}>
                <div className="text-xs font-bold opacity-70">{step.n}</div>
                <div className="text-xs font-medium mt-0.5">{step.label}</div>
              </div>
              {i < STEPS.length - 1 && (
                <div className={`text-lg transition-colors duration-500 ${active ? 'text-slate-400' : 'text-slate-700'}`}>→</div>
              )}
            </div>
          )
        })}
      </div>
      {!ran && (
        <p className="text-xs text-slate-600 mt-4 italic">Run the pipeline below to see which steps activate</p>
      )}
    </div>
  )
}

// ── Pipeline runner ───────────────────────────────────────────────────────────

const TYPE_LABEL = {
  bug:     '🐛 Bugs',
  feature: '✨ Features',
  mixed:   '🔀 Mixed',
}

function LoadingDots({ label }) {
  return (
    <div className="flex items-center gap-2 py-3">
      {[0, 1, 2].map(i => (
        <div key={i} className="w-2 h-2 bg-indigo-500 rounded-full animate-bounce" style={{ animationDelay: `${i * 0.15}s` }} />
      ))}
      <span className="text-slate-400 text-sm">{label}</span>
    </div>
  )
}

function PipelineRunner({ onResult }) {
  const [title, setTitle]       = useState('')
  const [body, setBody]         = useState('')
  const [diff, setDiff]         = useState('')
  const [files, setFiles]       = useState('')
  const [loading, setLoading]         = useState(false)
  const [error, setError]             = useState(null)
  const [preview, setPreview]         = useState(null)
  const [fixtures, setFixtures]       = useState([])
  const [selected, setSelected]       = useState('')
  const [commitSha, setCommitSha]     = useState('')
  const [activeFixture, setActiveFixture] = useState(null)
  const [vectorStoreEmpty, setVectorStoreEmpty] = useState(false)

  useEffect(() => {
    fetch(`${API}/fixtures`)
      .then(r => r.json())
      .then(setFixtures)
      .catch(() => {})
  }, [])

  useEffect(() => {
    fetch(`${API}/stats`)
      .then(r => r.json())
      .then(data => setVectorStoreEmpty((data.total ?? 0) === 0))
      .catch(() => {})
  }, [])

  function loadFixture(filename) {
    setSelected(filename)
    const fx = fixtures.find(f => f.filename === filename)
    if (!fx) { setTitle(''); setBody(''); setDiff(''); setFiles(''); setActiveFixture(null); return }
    setTitle(fx.commit_title)
    setBody(fx.commit_body)
    setDiff(fx.diff)
    setFiles(Array.isArray(fx.changed_files) ? fx.changed_files.join('\n') : fx.changed_files)
    setCommitSha(fx.commit_sha || '')
    setActiveFixture(fx)
    setPreview(null)
    onResult(null)
  }

  async function previewClassify() {
    if (!title) return
    try {
      const res = await fetch(`${API}/classify`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: `${title}\n${body}` }),
      })
      setPreview(await res.json())
    } catch { setPreview(null) }
  }

  async function run() {
    setLoading(true)
    setError(null)
    onResult(null)
    try {
      const res = await fetch(`${API}/pipeline`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          commit_title: title,
          commit_body: body,
          diff,
          changed_files: files.split('\n').map(s => s.trim()).filter(Boolean),
          repo: 'encode/httpx',
          commit_sha: commitSha || 'manual',
        }),
      })
      const data = await res.json()
      onResult(data, title, activeFixture)
    } catch (e) {
      setError(String(e))
    }
    setLoading(false)
  }

  return (
    <div className="space-y-4">

      {/* Fixture selector */}
      <div>
        <label className="text-xs text-slate-500 mb-1 block">Load from fixture</label>
        <select
          className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2.5 text-white text-sm focus:outline-none focus:border-indigo-500"
          value={selected}
          onChange={e => loadFixture(e.target.value)}
        >
          <option value="">— select a real commit from data/fixtures —</option>
          {['bug', 'feature', 'mixed'].map(type => {
            const group = fixtures.filter(f => f.commit_type === type && !likelySkip(f.commit_title))
            if (!group.length) return null
            return (
              <optgroup key={type} label={`${TYPE_LABEL[type]} (${group.length})`}>
                {group.map(fx => (
                  <option key={fx.filename} value={fx.filename}>
                    {fx.commit_sha}  {fx.commit_title.slice(0, 70)}
                  </option>
                ))}
              </optgroup>
            )
          })}
        </select>
      </div>

      <div className="border-t border-slate-800 pt-4">
      <div className="grid grid-cols-2 gap-4">
        <div>
          <label className="text-xs text-slate-500 mb-1 block">Commit Title</label>
          <input
            className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2.5 text-white text-sm focus:outline-none focus:border-indigo-500"
            value={title}
            onChange={e => { setTitle(e.target.value); setPreview(null) }}
            onBlur={previewClassify}
            placeholder="Commit subject line"
          />
        </div>
        <div className="flex items-end">
          {preview && (
            <div className="flex items-center gap-3 px-3 py-2 bg-slate-800 rounded-lg border border-slate-700 w-full">
              <div className="text-xs text-slate-500">Classifier preview:</div>
              <TypeBadge type={preview.type} confidence={preview.confidence} />
              <div className="text-xs text-slate-500 flex-1 truncate">{preview.reasoning}</div>
            </div>
          )}
        </div>
      </div>

      <div>
        <label className="text-xs text-slate-500 mb-1 block">Commit Body</label>
        <textarea
          className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2.5 text-white text-sm focus:outline-none focus:border-indigo-500 resize-none"
          rows={2}
          value={body}
          onChange={e => setBody(e.target.value)}
        />
      </div>

      <div>
        <label className="text-xs text-slate-500 mb-1 block">Commit Diff</label>
        <textarea
          className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2.5 text-green-300 text-xs font-mono focus:outline-none focus:border-indigo-500 resize-none"
          rows={9}
          value={diff}
          onChange={e => setDiff(e.target.value)}
        />
      </div>

      <div>
        <label className="text-xs text-slate-500 mb-1 block">Changed Files (one per line)</label>
        <textarea
          className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2.5 text-white text-sm font-mono focus:outline-none focus:border-indigo-500 resize-none"
          rows={2}
          value={files}
          onChange={e => setFiles(e.target.value)}
        />
      </div>

      </div>{/* end form fields */}

      {vectorStoreEmpty && (
        <div className="bg-yellow-950/30 border border-yellow-700 rounded-lg px-4 py-3 flex items-start gap-3">
          <span className="text-yellow-400 text-base mt-0.5">⚠</span>
          <div>
            <div className="text-yellow-300 text-sm font-medium">Vector store is empty</div>
            <p className="text-yellow-600 text-xs mt-0.5">
              Agents have no codebase context to search. Run ingestion first:
              <span className="font-mono bg-yellow-900/40 px-1.5 py-0.5 rounded ml-1">
                python -m ingestion.ingest
              </span>
            </p>
          </div>
        </div>
      )}

      <button
        onClick={run}
        disabled={loading || !title || vectorStoreEmpty}
        className="bg-indigo-700 hover:bg-indigo-600 text-white px-6 py-2.5 rounded-lg text-sm font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
      >
        {loading ? 'Running pipeline…' : '⚡ Run Full Pipeline'}
      </button>

      {loading && <LoadingDots label="All five steps running in sequence — ~30s" />}
      {error && <p className="text-red-400 text-sm mt-2">{error}</p>}
    </div>
  )
}

// ── Main page ─────────────────────────────────────────────────────────────────

export default function Pipeline() {
  const [result, setResult]           = useState(null)
  const [commitTitle, setCommitTitle] = useState('')
  const [runId, setRunId]             = useState(null)
  const [evalResult, setEvalResult]   = useState(null)
  const [evalLoading, setEvalLoading] = useState(false)
  const [fixture, setFixture]         = useState(null)   // full fixture for ground truth
  const commitType = result?.classification?.type

  function handleResult(data, title, fx) {
    setResult(data)
    setEvalResult(null)
    if (!data) return   // null = reset call from PipelineRunner before a new run
    if (title) setCommitTitle(title)
    if (fx) setFixture(fx)
    const id = saveRun(title, data.commit_sha || 'manual', data, fx || null)
    setRunId(id)
  }

  async function runEval() {
    if (!result || !fixture) return
    setEvalLoading(true)
    try {
      const res = await fetch(`${API}/evaluate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          commit_type:     fixture.commit_type,
          changed_files:   fixture.changed_files || [],
          diff:            fixture.diff || '',
          commit_title:    commitTitle,
          pipeline_result: result,
        }),
      })
      const data = await res.json()
      setEvalResult(data)
      if (runId) saveEval(runId, data)
    } catch (e) {
      setEvalResult({ error: String(e) })
    }
    setEvalLoading(false)
  }

  return (
    <div className="p-8 max-w-5xl">
      {/* Header */}
      <div className="mb-8">
        <p className="text-xs font-mono text-indigo-400 uppercase tracking-widest mb-2">Full System</p>
        <h1 className="text-3xl font-bold text-white mb-3">Pipeline</h1>
        <p className="text-slate-400 text-sm max-w-2xl leading-relaxed">
          One commit in — one <span className="text-white font-medium">ChangeRecord</span> out.
          The pipeline classifies the commit, routes to the right analysis agent, runs a PR review
          and test generation, then synthesises everything into a permanent structured record.
        </p>
      </div>

      {/* Mindmap + flow */}
      <div className="space-y-4 mb-8">
        <ClassificationMap />
        <PipelineFlow activeType={commitType} ran={!!result} />
      </div>

      {/* Runner */}
      <div className="bg-slate-900/50 rounded-xl border border-slate-800 p-6 mb-6">
        <h2 className="text-base font-semibold text-white mb-4">Run the Pipeline</h2>
        <PipelineRunner onResult={(data, title, fx) => handleResult(data, title, fx)} />
      </div>

      {/* Results */}
      {result && (
        <div className="space-y-4">
          {/* Classification */}
          <div className="bg-slate-900 rounded-xl border border-slate-800 p-4">
            <div className="flex items-center gap-3 flex-wrap">
              <span className="text-xs text-slate-500">Classifier result:</span>
              <TypeBadge type={result.classification?.type} confidence={result.classification?.confidence} />
              <span className="text-slate-500 text-xs">·</span>
              <span className="text-slate-400 text-xs">{result.classification?.reasoning}</span>
              {result.analysis_type && (
                <>
                  <span className="text-slate-500 text-xs">·</span>
                  <span className="text-slate-400 text-xs">ran: <span className="text-indigo-400">{result.analysis_type}</span></span>
                </>
              )}
            </div>
          </div>

          {/* ChangeRecord — primary output */}
          <ChangeRecordView cr={result.change_record} type={commitType} />

          {/* Collapsible step details */}
          {[
            { key: 'analysis', label: `Step 1 — ${result.analysis_type ?? 'analysis'}` },
            { key: 'review',   label: 'Step 2 — PR Review' },
          ].map(({ key, label }) =>
            result[key] && Object.keys(result[key]).length > 0 ? (
              <details key={key} className="bg-slate-900 rounded-xl border border-slate-800">
                <summary className="px-5 py-3 text-sm text-slate-400 cursor-pointer hover:text-white">
                  {label}
                </summary>
                <div className="px-5 pb-5">
                  <pre className="bg-slate-950 rounded-lg p-4 text-xs text-green-300 font-mono overflow-auto max-h-64">
                    {JSON.stringify(result[key], null, 2)}
                  </pre>
                </div>
              </details>
            ) : null
          )}

          {/* Step 3 — Testgen */}
          <TestgenPanel
            testgen={result.testgen}
            commitSha={result.commit_sha}
            commitTitle={commitTitle}
          />

          {/* Evaluate this run */}
          {fixture && (
            <div className="border-t border-slate-800 pt-4">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <div className="text-sm font-semibold text-white">Evaluate this run</div>
                  <div className="text-xs text-slate-500 mt-0.5">
                    Tier 1 (deterministic) + Tier 4 (gpt-4o judge) — results saved to Run History
                  </div>
                </div>
                <button
                  onClick={runEval}
                  disabled={evalLoading}
                  className="bg-indigo-700 hover:bg-indigo-600 text-white px-4 py-2 rounded-lg text-sm font-medium transition-colors disabled:opacity-50"
                >
                  {evalLoading ? 'Evaluating…' : '📊 Evaluate'}
                </button>
              </div>
              <EvalScorecard evalResult={evalResult} />
            </div>
          )}

        </div>
      )}
    </div>
  )
}
