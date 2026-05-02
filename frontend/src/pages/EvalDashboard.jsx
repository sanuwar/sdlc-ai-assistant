import { useState, useEffect } from 'react'
import {
  BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Cell, CartesianGrid,
} from 'recharts'

const API = 'http://localhost:8000'

const AGENT_COLORS = {
  bug_report:   '#ef4444',
  pull_request: '#eab308',
  testgen:      '#22c55e',
  docgen:       '#3b82f6',
}

const AGENT_LABELS = {
  bug_report:   'Bug Triage',
  pull_request: 'PR Review',
  testgen:      'Test Gen',
  docgen:       'Doc Gen',
}

function ScoreBar({ value, max = 1 }) {
  if (value == null) return <span className="text-slate-600 text-xs">—</span>
  const pct = Math.round(value * 100)
  const color = value >= 0.7 ? 'bg-green-500' : value >= 0.4 ? 'bg-yellow-500' : 'bg-red-500'
  return (
    <div className="flex items-center gap-2">
      <div className="w-16 bg-slate-800 rounded-full h-1.5">
        <div className={`h-1.5 rounded-full ${color}`} style={{ width: `${pct}%` }} />
      </div>
      <span className="text-xs text-slate-300 font-mono w-8">{pct}%</span>
    </div>
  )
}

export default function EvalDashboard() {
  const [runs, setRuns] = useState([])
  const [latest, setLatest] = useState(null)
  const [activeCase, setActiveCase] = useState(null)
  const [loadingRun, setLoadingRun] = useState(false)

  useEffect(() => {
    Promise.all([
      fetch(`${API}/eval/list`).then(r => r.json()),
      fetch(`${API}/eval/results`).then(r => r.json()).catch(() => null),
    ]).then(([list, latestData]) => {
      setRuns(list)
      setLatest(latestData)
    })
  }, [])

  async function triggerRun() {
    setLoadingRun(true)
    await fetch(`${API}/eval/run`)
    setTimeout(async () => {
      const data = await fetch(`${API}/eval/results`).then(r => r.json())
      setLatest(data)
      const list = await fetch(`${API}/eval/list`).then(r => r.json())
      setRuns(list)
      setLoadingRun(false)
    }, 90000)
  }

  const avgData = latest
    ? Object.entries(latest.agent_averages ?? {}).map(([key, v]) => ({
        agent: AGENT_LABELS[key] ?? key,
        key,
        task_correctness: v.task_correctness,
        faithfulness: v.faithfulness,
        context_relevance: v.context_relevance,
        avg_ms: v.avg_elapsed_ms,
        n: v.n,
      }))
    : []

  return (
    <div className="p-8 max-w-5xl">
      <div className="mb-8 flex items-start justify-between">
        <div>
          <p className="text-xs font-mono text-yellow-400 uppercase tracking-widest mb-2">Phase 4</p>
          <h1 className="text-3xl font-bold text-white mb-3">Eval Dashboard</h1>
          <p className="text-slate-400 text-sm max-w-2xl">
            The eval harness runs all fixture files through their agents, then scores each response.
            Fixtures with <code className="bg-slate-800 text-slate-300 px-1 rounded text-xs">expected_output</code> get task_correctness (keyword overlap).
            Faithfulness and context relevance require OpenAI grading.
          </p>
        </div>
        <button
          onClick={triggerRun}
          disabled={loadingRun}
          className="bg-indigo-600 hover:bg-indigo-500 text-white px-4 py-2 rounded-lg text-sm font-medium transition-colors disabled:opacity-50 flex-shrink-0"
        >
          {loadingRun ? 'Running (~90s)…' : '▶ Run Eval'}
        </button>
      </div>

      {/* Metric explainer */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 mb-8">
        <h2 className="text-white font-medium mb-3">Metrics Explained</h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-sm">
          {[
            ['Task Correctness', 'Keyword overlap between agent answer and ground-truth expected_output. Only computable when fixtures have real expected_output (from git commits). Simple but objective.'],
            ['Faithfulness', 'LLM-graded: does every claim in the answer appear in the retrieved context? 1.0 = fully grounded. 0.0 = answer ignores context (hallucination risk).'],
            ['Context Relevance', 'LLM-graded: did the retrieval step pull chunks that actually address the question? 1.0 = perfectly relevant. 0.0 = retrieved unrelated code.'],
          ].map(([title, desc]) => (
            <div key={title} className="bg-slate-800 rounded-lg p-3">
              <div className="text-indigo-300 font-medium text-xs mb-1">{title}</div>
              <p className="text-slate-400 text-xs leading-relaxed">{desc}</p>
            </div>
          ))}
        </div>
      </div>

      {/* Summary cards */}
      {latest && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-8">
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
            <div className="text-2xl font-bold text-white">{latest.total_cases}</div>
            <div className="text-slate-400 text-xs mt-1">Total fixtures</div>
          </div>
          {avgData.map(d => (
            <div key={d.key} className="bg-slate-900 border border-slate-800 rounded-xl p-4">
              <div className="text-2xl font-bold" style={{ color: AGENT_COLORS[d.key] ?? '#fff' }}>
                {d.task_correctness != null ? `${Math.round(d.task_correctness * 100)}%` : '—'}
              </div>
              <div className="text-slate-400 text-xs mt-1">{d.agent} task corr.</div>
            </div>
          ))}
        </div>
      )}

      {/* Chart */}
      {avgData.length > 0 && (
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-6 mb-8">
          <h2 className="text-white font-medium mb-4">Task Correctness by Agent</h2>
          <p className="text-slate-500 text-xs mb-4">
            Only agents with real ground-truth expected_output show a bar. Agents without expected_output
            (testgen, docgen synthetic fixtures) show no bar since keyword overlap is undefined.
          </p>
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={avgData} margin={{ top: 5, right: 20, left: 0, bottom: 5 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
              <XAxis dataKey="agent" tick={{ fill: '#94a3b8', fontSize: 12 }} />
              <YAxis domain={[0, 1]} tick={{ fill: '#94a3b8', fontSize: 12 }} tickFormatter={v => `${Math.round(v * 100)}%`} />
              <Tooltip
                contentStyle={{ background: '#1e293b', border: '1px solid #334155', borderRadius: 8 }}
                labelStyle={{ color: '#e2e8f0' }}
                formatter={(value, name) => [value != null ? `${Math.round(value * 100)}%` : '—', name]}
              />
              <Bar dataKey="task_correctness" name="Task Correctness" radius={[4, 4, 0, 0]}>
                {avgData.map(d => (
                  <Cell key={d.key} fill={AGENT_COLORS[d.key] ?? '#6366f1'} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}

      {/* Per-agent table */}
      {avgData.length > 0 && (
        <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden mb-8">
          <div className="px-5 py-4 border-b border-slate-800">
            <h2 className="text-white font-medium">Agent Averages</h2>
          </div>
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-800 text-left">
                {['Agent', 'N', 'Task Corr.', 'Faithfulness', 'Ctx Relevance', 'Avg ms'].map(h => (
                  <th key={h} className="px-5 py-3 text-slate-500 text-xs font-medium">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {avgData.map(d => (
                <tr key={d.key} className="border-b border-slate-800/50">
                  <td className="px-5 py-3">
                    <span className="text-sm font-medium" style={{ color: AGENT_COLORS[d.key] ?? '#fff' }}>{d.agent}</span>
                  </td>
                  <td className="px-5 py-3 text-slate-400 text-sm">{d.n}</td>
                  <td className="px-5 py-3"><ScoreBar value={d.task_correctness} /></td>
                  <td className="px-5 py-3"><ScoreBar value={d.faithfulness} /></td>
                  <td className="px-5 py-3"><ScoreBar value={d.context_relevance} /></td>
                  <td className="px-5 py-3 text-slate-400 text-sm font-mono">{d.avg_ms}ms</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Individual cases */}
      {latest?.cases?.length > 0 && (
        <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden mb-8">
          <div className="px-5 py-4 border-b border-slate-800">
            <h2 className="text-white font-medium">All Fixture Cases</h2>
            <p className="text-slate-500 text-xs mt-0.5">Click a row to see full details</p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-800 text-left">
                  {['Fixture', 'Event', 'Task Corr.', 'ms', 'Error'].map(h => (
                    <th key={h} className="px-4 py-3 text-slate-500 text-xs font-medium">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {latest.cases.map((c, i) => (
                  <>
                    <tr
                      key={i}
                      className="border-b border-slate-800/50 hover:bg-slate-800/40 cursor-pointer"
                      onClick={() => setActiveCase(activeCase === i ? null : i)}
                    >
                      <td className="px-4 py-2.5 text-indigo-300 text-xs font-mono">{c.fixture}</td>
                      <td className="px-4 py-2.5">
                        <span className="text-xs px-2 py-0.5 rounded" style={{ background: `${AGENT_COLORS[c.event]}20`, color: AGENT_COLORS[c.event] ?? '#94a3b8' }}>
                          {AGENT_LABELS[c.event] ?? c.event}
                        </span>
                      </td>
                      <td className="px-4 py-2.5"><ScoreBar value={c.task_correctness} /></td>
                      <td className="px-4 py-2.5 text-slate-500 text-xs font-mono">{c.elapsed_ms}</td>
                      <td className="px-4 py-2.5 text-red-400 text-xs">{c.error ?? ''}</td>
                    </tr>
                    {activeCase === i && (
                      <tr key={`${i}-detail`}>
                        <td colSpan={5} className="px-4 py-3 bg-slate-800/30">
                          <pre className="text-xs text-slate-400 font-mono">{JSON.stringify(c, null, 2)}</pre>
                        </td>
                      </tr>
                    )}
                  </>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Run history */}
      {runs.length > 0 && (
        <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-800">
            <h2 className="text-white font-medium">Run History</h2>
          </div>
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-800">
                <th className="px-5 py-3 text-left text-slate-500 text-xs">Timestamp</th>
                <th className="px-5 py-3 text-left text-slate-500 text-xs">Cases</th>
                <th className="px-5 py-3 text-left text-slate-500 text-xs">File</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((r, i) => (
                <tr key={i} className="border-b border-slate-800/50">
                  <td className="px-5 py-3 text-slate-300 text-xs font-mono">{r.timestamp?.replace('T', ' ').slice(0, 19)}</td>
                  <td className="px-5 py-3 text-slate-400 text-xs">{r.total_cases}</td>
                  <td className="px-5 py-3 text-slate-600 text-xs font-mono">{r.filename}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
