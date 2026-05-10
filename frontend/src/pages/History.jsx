import { useState } from 'react'
import { TypeBadge, ChangeRecordView, TestgenPanel, EvalScorecard, loadHistory, clearHistory } from '../components/PipelineShared'

function formatTime(iso) {
  const d = new Date(iso)
  return d.toLocaleString(undefined, {
    month: 'short', day: 'numeric',
    hour: '2-digit', minute: '2-digit',
  })
}

function RunCard({ run }) {
  const [open, setOpen] = useState(false)
  const commitType = run.result?.classification?.type

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">

      {/* Header row */}
      <div
        className="flex items-center gap-4 px-5 py-4 cursor-pointer hover:bg-slate-800/50 transition-colors"
        onClick={() => setOpen(o => !o)}
      >
        <TypeBadge type={run.commit_type} />
        <div className="flex-1 min-w-0">
          <div className="text-white text-sm font-medium truncate">{run.commit_title}</div>
          <div className="flex items-center gap-3 mt-0.5">
            <span className="text-slate-600 font-mono text-xs">{run.commit_sha}</span>
            <span className="text-slate-700 text-xs">·</span>
            <span className="text-slate-600 text-xs">{formatTime(run.timestamp)}</span>
            {run.result?.analysis_type && (
              <>
                <span className="text-slate-700 text-xs">·</span>
                <span className="text-slate-600 text-xs">ran: {run.result.analysis_type}</span>
              </>
            )}
          </div>
        </div>
        {run.eval && (
          <span className={`text-xs font-mono px-2 py-0.5 rounded flex-shrink-0 ${
            run.eval.overall_score >= 0.8 ? 'bg-green-900/40 text-green-400' :
            run.eval.overall_score >= 0.5 ? 'bg-yellow-900/40 text-yellow-400' :
                                            'bg-red-900/40 text-red-400'
          }`}>
            {Math.round(run.eval.overall_score * 100)}%
          </span>
        )}
        <span className="text-slate-600 text-xs flex-shrink-0">{open ? '▲' : '▼'}</span>
      </div>

      {/* Expanded result */}
      {open && (
        <div className="border-t border-slate-800 p-5 space-y-4">

          {/* ChangeRecord */}
          <ChangeRecordView cr={run.result?.change_record} type={commitType} />

          {/* Generated tests if present */}
          <TestgenPanel
            testgen={run.result?.testgen}
            commitSha={run.commit_sha}
            commitTitle={run.commit_title}
          />

          {/* Eval scorecard if available */}
          {run.eval && <EvalScorecard evalResult={run.eval} />}

          {/* Classifier detail */}
          {run.result?.classification && (
            <div className="bg-slate-900 rounded-lg px-4 py-3 flex items-center gap-3 flex-wrap">
              <span className="text-xs text-slate-500">Classifier:</span>
              <TypeBadge type={run.result.classification.type} confidence={run.result.classification.confidence} />
              <span className="text-xs text-slate-500 flex-1">{run.result.classification.reasoning}</span>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

// ── Main page ─────────────────────────────────────────────────────────────────

export default function History() {
  const [runs, setRuns] = useState(() => loadHistory())

  function handleClear() {
    clearHistory()
    setRuns([])
  }

  return (
    <div className="p-8 max-w-5xl">

      {/* Header */}
      <div className="flex items-start justify-between mb-8">
        <div>
          <p className="text-xs font-mono text-slate-400 uppercase tracking-widest mb-2">Pipeline</p>
          <h1 className="text-3xl font-bold text-white mb-2">Run History</h1>
          <p className="text-slate-400 text-sm">
            Every pipeline run saved in this browser. Click any run to view its full ChangeRecord.
          </p>
        </div>
        {runs.length > 0 && (
          <button
            onClick={handleClear}
            className="text-xs text-slate-500 hover:text-red-400 transition-colors bg-slate-800 hover:bg-slate-700 px-3 py-2 rounded-lg mt-1"
          >
            Clear all ({runs.length})
          </button>
        )}
      </div>

      {runs.length === 0 ? (
        <div className="text-center py-20 text-slate-600">
          <div className="text-4xl mb-4">📭</div>
          <p className="text-sm">No runs yet — go to the Pipeline page and run a commit.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {runs.map(run => (
            <RunCard key={run.id} run={run} />
          ))}
        </div>
      )}
    </div>
  )
}
