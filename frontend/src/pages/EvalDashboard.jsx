import { useState, useEffect } from 'react'
import { loadHistory, saveEval, EvalScorecard, TypeBadge } from '../components/PipelineShared'

const API = 'http://localhost:8000'

function OverallBadge({ score }) {
  if (score == null) return null
  const pct = Math.round(score * 100)
  const color = pct >= 80 ? 'text-green-400 bg-green-900/30 border-green-700'
              : pct >= 50 ? 'text-yellow-400 bg-yellow-900/30 border-yellow-700'
              :              'text-red-400 bg-red-900/30 border-red-700'
  return (
    <span className={`border rounded-lg px-3 py-1.5 text-2xl font-bold font-mono ${color}`}>
      {pct}%
    </span>
  )
}

function MiniBar({ score, label }) {
  if (score == null) return null
  const pct = Math.round(score * 100)
  const color = pct >= 80 ? 'bg-green-500' : pct >= 50 ? 'bg-yellow-500' : 'bg-red-500'
  return (
    <div className="flex items-center gap-2 text-xs">
      <span className="text-slate-500 w-32 shrink-0">{label}</span>
      <div className="flex-1 bg-slate-800 rounded-full h-1.5">
        <div className={`${color} h-1.5 rounded-full`} style={{ width: `${pct}%` }} />
      </div>
      <span className="text-slate-400 font-mono w-8 text-right">{pct}%</span>
    </div>
  )
}

function SummaryCards({ evalRuns }) {
  if (!evalRuns.length) return null
  const scores = evalRuns.map(r => r.eval.overall_score).filter(s => s != null)
  const avg  = scores.reduce((a, b) => a + b, 0) / scores.length
  const best = Math.max(...scores)
  const byType = evalRuns.reduce((acc, r) => {
    const t = r.commit_type || 'unknown'
    if (!acc[t]) acc[t] = []
    acc[t].push(r.eval.overall_score)
    return acc
  }, {})

  return (
    <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-8">
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
        <div className="text-2xl font-bold text-white">{evalRuns.length}</div>
        <div className="text-slate-400 text-xs mt-1">Evaluated runs</div>
      </div>
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
        <div className="text-2xl font-bold text-indigo-400">{Math.round(avg * 100)}%</div>
        <div className="text-slate-400 text-xs mt-1">Average score</div>
      </div>
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
        <div className="text-2xl font-bold text-green-400">{Math.round(best * 100)}%</div>
        <div className="text-slate-400 text-xs mt-1">Best run</div>
      </div>
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
        <div className="space-y-0.5 mt-0.5">
          {Object.entries(byType).map(([type, s]) => (
            <div key={type} className="flex items-center justify-between text-xs">
              <span className="capitalize text-slate-400">{type}</span>
              <span className="font-mono text-slate-300">
                {Math.round((s.reduce((a,b)=>a+b,0)/s.length)*100)}%
              </span>
            </div>
          ))}
        </div>
        <div className="text-slate-400 text-xs mt-2">Avg by type</div>
      </div>
    </div>
  )
}

export default function EvalDashboard() {
  const [allRuns, setAllRuns]         = useState([])
  const [fixtureMap, setFixtureMap]   = useState({})   // commit_sha -> fixture
  const [selectedId, setSelectedId]   = useState('')
  const [evalLoading, setEvalLoading] = useState(false)
  const [localEval, setLocalEval]     = useState(null)
  const [exportState, setExportState] = useState(null) // null | 'loading' | { written } | 'error'

  function reload() {
    setAllRuns(loadHistory())
  }

  useEffect(() => {
    reload()
    fetch(`${API}/fixtures`)
      .then(r => r.json())
      .then(list => {
        const map = {}
        list.forEach(fx => { if (fx.commit_sha) map[fx.commit_sha] = fx })
        setFixtureMap(map)
      })
      .catch(() => {})
  }, [])

  // A run is evaluable if it stored a fixture OR its commit_sha matches a known fixture
  function getFixture(run) {
    return run.fixture ?? fixtureMap[run.commit_sha] ?? null
  }

  const evaluableRuns = allRuns.filter(r =>
    getFixture(r) && r.result?.analysis_type !== 'skipped'
  )
  const evalRuns      = allRuns.filter(r => r.eval && !r.eval.error)

  const selected = allRuns.find(r => String(r.id) === selectedId) ?? null

  function onSelect(id) {
    setSelectedId(id)
    setLocalEval(null)
    const run = allRuns.find(r => String(r.id) === id)
    if (run?.eval) setLocalEval(run.eval)
  }

  async function runEval() {
    if (!selected) return
    const fx = getFixture(selected)
    if (!fx) return
    setEvalLoading(true)
    try {
      const res = await fetch(`${API}/evaluate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          commit_type:     fx.commit_type,
          changed_files:   fx.changed_files || [],
          diff:            fx.diff || '',
          commit_title:    selected.commit_title,
          commit_sha:      selected.commit_sha || '',
          pipeline_result: selected.result,
        }),
      })
      const data = await res.json()
      saveEval(selected.id, data)
      setLocalEval(data)
      reload()
    } catch (e) {
      setLocalEval({ error: String(e) })
    }
    setEvalLoading(false)
  }

  async function exportForTraining() {
    setExportState('loading')
    // Build the payload from all scored runs — include fixture data so the
    // backend has diff + changed_files for prepare_data.py
    const runs = evalRuns.map(r => ({
      commit_sha:      r.commit_sha || '',
      commit_title:    r.commit_title || '',
      commit_type:     r.commit_type  || '',
      changed_files:   r.fixture?.changed_files || [],
      diff:            r.fixture?.diff          || '',
      pipeline_result: r.result                 || {},
      eval:            r.eval                   || {},
    }))
    try {
      const res  = await fetch(`${API}/eval-export`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ runs }),
      })
      const data = await res.json()
      setExportState(data)
    } catch {
      setExportState('error')
    }
  }

  const displayEval = localEval ?? selected?.eval ?? null

  return (
    <div className="p-8 max-w-5xl">
      {/* Header */}
      <div className="mb-8">
        <p className="text-xs font-mono text-yellow-400 uppercase tracking-widest mb-2">Quality</p>
        <h1 className="text-3xl font-bold text-white mb-3">Eval History</h1>
        <p className="text-slate-400 text-sm max-w-2xl leading-relaxed">
          Score any pipeline run that was loaded from a fixture. Pick a run from the dropdown,
          evaluate it, and the result saves permanently to your session.
        </p>
      </div>

      {/* Summary cards — only when there are scored runs */}
      <SummaryCards evalRuns={evalRuns} />

      {/* Evaluate a run */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-6 mb-8">
        <h2 className="text-base font-semibold text-white mb-1">Evaluate a Run</h2>
        <p className="text-slate-500 text-xs mb-4">
          Only runs loaded from a fixture appear here — manual runs have no ground truth to score against.
        </p>

        {evaluableRuns.length === 0 ? (
          <div className="bg-slate-800/50 rounded-lg px-4 py-6 text-center">
            <p className="text-slate-400 text-sm">
              {allRuns.length === 0
                ? 'No pipeline runs yet.'
                : 'No runs match a known fixture — make sure Qdrant is running and fixtures are loaded.'}
            </p>
            <p className="text-slate-500 text-xs mt-1">
              Go to <span className="text-white font-medium">Pipeline</span>, load a commit from the fixture
              dropdown, run the pipeline, then come back here.
            </p>
          </div>
        ) : (
          <>
            <select
              className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2.5 text-white text-sm focus:outline-none focus:border-indigo-500 mb-4"
              value={selectedId}
              onChange={e => onSelect(e.target.value)}
            >
              <option value="">— select a run to evaluate —</option>
              {evaluableRuns.map(r => {
                const score = r.eval?.overall_score
                const tag   = score != null ? ` · ${Math.round(score * 100)}%` : ' · not scored'
                return (
                  <option key={r.id} value={String(r.id)}>
                    {r.commit_sha}  {r.commit_title?.slice(0, 60)}{tag}
                  </option>
                )
              })}
            </select>

            {/* Selected run detail */}
            {selected && (
              <div className="space-y-4">
                {/* Run info strip */}
                <div className="flex items-center gap-3 flex-wrap">
                  <TypeBadge type={selected.commit_type} />
                  <span className="font-mono text-slate-400 text-xs">{selected.commit_sha}</span>
                  <span className="text-slate-600 text-xs">
                    {new Date(selected.timestamp).toLocaleString()}
                  </span>
                  <span className="text-slate-300 text-sm flex-1 truncate">{selected.commit_title}</span>
                </div>

                {/* Score + action */}
                <div className="flex items-center justify-between">
                  <div>
                    {displayEval && !displayEval.error ? (
                      <div className="flex items-center gap-3">
                        <OverallBadge score={displayEval.overall_score} />
                        <span className="text-slate-400 text-xs">overall score</span>
                      </div>
                    ) : displayEval?.error ? (
                      <span className="text-red-400 text-xs">Error: {displayEval.error}</span>
                    ) : (
                      <span className="text-slate-500 text-sm">Not yet evaluated</span>
                    )}
                  </div>
                  <button
                    onClick={runEval}
                    disabled={evalLoading}
                    className="bg-indigo-700 hover:bg-indigo-600 text-white px-4 py-2 rounded-lg text-sm font-medium transition-colors disabled:opacity-50"
                  >
                    {evalLoading ? 'Evaluating…'
                      : displayEval && !displayEval.error ? '🔄 Re-evaluate'
                      : '📊 Evaluate'}
                  </button>
                </div>

                {/* Mini bars if already scored */}
                {displayEval && !displayEval.error && (
                  <div className="space-y-2 pt-1">
                    <MiniBar score={displayEval.tier1?.affected_files_recall}      label="Files recall" />
                    <MiniBar score={displayEval.tier1?.changerecord_completeness}  label="CR completeness" />
                    {displayEval.tier4?.testgen_relevance && (
                      <MiniBar score={displayEval.tier4.testgen_relevance.score}   label="Testgen relevance" />
                    )}
                    {displayEval.tier4?.recommendation_quality && (
                      <MiniBar score={displayEval.tier4.recommendation_quality.score} label="Recommendation" />
                    )}
                    {displayEval.tier1?.classifier_correct != null && (
                      <div className="pt-1">
                        <span className={`text-xs px-2 py-0.5 rounded font-medium ${displayEval.tier1.classifier_correct ? 'bg-green-900/40 text-green-400' : 'bg-red-900/40 text-red-400'}`}>
                          {displayEval.tier1.classifier_correct ? '✓ classifier correct' : '✗ classifier wrong'}
                        </span>
                      </div>
                    )}
                  </div>
                )}

                {/* Full scorecard */}
                {displayEval && !displayEval.error && (
                  <details className="mt-2">
                    <summary className="text-xs text-indigo-400 cursor-pointer hover:text-indigo-300">
                      Full scorecard with LLM judge reasoning
                    </summary>
                    <div className="mt-3">
                      <EvalScorecard evalResult={displayEval} />
                    </div>
                  </details>
                )}
              </div>
            )}
          </>
        )}
      </div>

      {/* All scored runs history */}
      {evalRuns.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center justify-between mb-2">
            <h2 className="text-white font-medium">
              All Scored Runs
              <span className="text-slate-500 font-normal text-sm ml-2">({evalRuns.length})</span>
            </h2>
            <div className="flex items-center gap-3">
              {exportState && exportState !== 'loading' && exportState !== 'error' && (
                <span className="text-green-400 text-xs">
                  ✓ {exportState.written} run(s) saved to evals/results/
                </span>
              )}
              {exportState === 'error' && (
                <span className="text-red-400 text-xs">Export failed — is the backend running?</span>
              )}
              <button
                onClick={exportForTraining}
                disabled={exportState === 'loading'}
                className="text-xs bg-purple-800 hover:bg-purple-700 text-white px-3 py-1.5 rounded-lg transition-colors disabled:opacity-50"
                title="Write scored runs to evals/results/ so prepare_data.py can build training data"
              >
                {exportState === 'loading' ? 'Exporting…' : '💾 Save for fine-tuning'}
              </button>
            </div>
          </div>
          {evalRuns.map(run => {
            const ev = run.eval
            const t1 = ev.tier1 ?? {}
            const t4 = ev.tier4 ?? {}
            return (
              <details key={run.id} className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden group">
                <summary className="flex items-start justify-between gap-4 p-4 cursor-pointer hover:bg-white/5 transition-colors list-none">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1 flex-wrap">
                      <TypeBadge type={run.commit_type} />
                      <span className="font-mono text-slate-500 text-xs">{run.commit_sha}</span>
                      <span className="text-slate-600 text-xs">
                        {new Date(run.timestamp).toLocaleString()}
                      </span>
                    </div>
                    <p className="text-slate-200 text-sm font-medium truncate mb-3">{run.commit_title || '—'}</p>
                    <div className="space-y-1.5">
                      <MiniBar score={t1.affected_files_recall}          label="Files recall" />
                      <MiniBar score={t1.changerecord_completeness}      label="CR completeness" />
                      {t4.testgen_relevance && (
                        <MiniBar score={t4.testgen_relevance.score}      label="Testgen relevance" />
                      )}
                      {t4.recommendation_quality && (
                        <MiniBar score={t4.recommendation_quality.score} label="Recommendation" />
                      )}
                    </div>
                    {t1.classifier_correct != null && (
                      <div className="mt-2">
                        <span className={`text-xs px-2 py-0.5 rounded font-medium ${t1.classifier_correct ? 'bg-green-900/40 text-green-400' : 'bg-red-900/40 text-red-400'}`}>
                          {t1.classifier_correct ? '✓ classifier correct' : '✗ classifier wrong'}
                        </span>
                      </div>
                    )}
                  </div>
                  <div className="flex flex-col items-end gap-2 shrink-0">
                    <OverallBadge score={ev.overall_score} />
                    <span className="text-slate-600 text-xs">click to expand</span>
                  </div>
                </summary>
                <div className="border-t border-slate-800 px-4 pb-4 pt-3">
                  <EvalScorecard evalResult={ev} />
                </div>
              </details>
            )
          })}
        </div>
      )}

      {/* How scoring works */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 mt-8">
        <h2 className="text-white font-medium mb-4">How Scoring Works</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-slate-800 rounded-lg p-4">
            <div className="text-indigo-300 text-xs font-semibold uppercase tracking-widest mb-3">Tier 1 — Deterministic</div>
            <div className="space-y-3">
              {[
                ['Classifier accuracy', 'Did the classifier assign the right commit type (bug / feature / mixed)?'],
                ['Affected files recall', 'Jaccard overlap between files the agent identified and files actually changed in the commit.'],
                ['ChangeRecord completeness', 'Are all expected sections present in the final ChangeRecord output?'],
              ].map(([name, desc]) => (
                <div key={name}>
                  <div className="text-slate-200 text-xs font-medium">{name}</div>
                  <div className="text-slate-500 text-xs leading-relaxed mt-0.5">{desc}</div>
                </div>
              ))}
            </div>
          </div>
          <div className="bg-slate-800 rounded-lg p-4">
            <div className="text-purple-300 text-xs font-semibold uppercase tracking-widest mb-3">Tier 4 — LLM Judge (gpt-4o)</div>
            <div className="space-y-3">
              {[
                ['Testgen commit-relevance', 'Are the generated tests focused on what the commit actually changed, not just the function in general?'],
                ['Recommendation quality', 'Is the ChangeRecord recommendation specific and actionable, or generic boilerplate?'],
              ].map(([name, desc]) => (
                <div key={name}>
                  <div className="text-slate-200 text-xs font-medium">{name}</div>
                  <div className="text-slate-500 text-xs leading-relaxed mt-0.5">{desc}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
