// Shared components used by both Pipeline.jsx and History.jsx
import { useState } from 'react'

const API = 'http://localhost:8000'

export const TYPE_STYLE = {
  bug:     { border: 'border-red-700',    bg: 'bg-red-900/30',    text: 'text-red-300',    badge: 'bg-red-800 text-red-200' },
  feature: { border: 'border-blue-700',   bg: 'bg-blue-900/30',   text: 'text-blue-300',   badge: 'bg-blue-800 text-blue-200' },
  mixed:   { border: 'border-purple-700', bg: 'bg-purple-900/30', text: 'text-purple-300', badge: 'bg-purple-800 text-purple-200' },
  skip:    { border: 'border-slate-700',  bg: 'bg-slate-800/30',  text: 'text-slate-400',  badge: 'bg-slate-700 text-slate-300' },
}

export function TypeBadge({ type, confidence }) {
  const s = TYPE_STYLE[type] ?? TYPE_STYLE.feature
  return (
    <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium ${s.badge}`}>
      {type === 'bug' ? '🐛' : type === 'feature' ? '✨' : type === 'mixed' ? '🔀' : '🚫'}
      {type}
      {confidence === 'low' && <span className="opacity-60">(LLM)</span>}
    </span>
  )
}

export function ChangeRecordView({ cr, type }) {
  if (!cr) return null
  const s = TYPE_STYLE[type] ?? TYPE_STYLE.feature

  return (
    <div className={`border rounded-xl p-5 ${s.border} bg-slate-900/60`}>
      <div className="flex items-center justify-between mb-4">
        <div className={`text-xs font-mono uppercase tracking-widest ${s.text}`}>ChangeRecord</div>
        <span className="text-xs text-slate-600 font-mono">(docgen agent · step 4)</span>
      </div>

      <div className="grid grid-cols-3 gap-3 mb-4">
        <div className="bg-slate-900 rounded-lg p-3">
          <div className="text-xs text-slate-500 mb-1">Commit</div>
          <div className="font-mono text-slate-300 text-sm">{cr.commit_sha || '—'}</div>
        </div>
        <div className="bg-slate-900 rounded-lg p-3">
          <div className="text-xs text-slate-500 mb-1">Type</div>
          <TypeBadge type={cr.type || type} confidence={cr.classifier_confidence} />
        </div>
        <div className="bg-slate-900 rounded-lg p-3">
          <div className="text-xs text-slate-500 mb-1">Confidence</div>
          <div className={`text-sm font-medium ${cr.classifier_confidence === 'low' ? 'text-yellow-400' : 'text-green-400'}`}>
            {cr.classifier_confidence || 'high'}
          </div>
        </div>
      </div>

      {cr.bug_section && (
        <div className="bg-red-950/20 border border-red-900 rounded-lg p-4 mb-3">
          <div className="flex items-center justify-between mb-3">
            <div className="text-xs text-red-400 font-semibold">Bug Analysis</div>
            <span className="text-xs text-slate-600 font-mono">(bug triage agent · step 1a)</span>
          </div>
          {cr.bug_section.narrative && (
            <p className="text-slate-200 text-sm leading-relaxed mb-4 border-l-2 border-red-700 pl-3">
              {cr.bug_section.narrative}
            </p>
          )}
          <div className="grid grid-cols-2 gap-3 mb-3">
            <div>
              <div className="text-xs text-slate-500 mb-1">Severity</div>
              <div className="text-red-300 font-medium capitalize">{cr.bug_section.severity}</div>
            </div>
            {cr.bug_section.affected_files?.length > 0 && (
              <div>
                <div className="text-xs text-slate-500 mb-1">Affected Files</div>
                <div className="flex flex-wrap gap-1">
                  {cr.bug_section.affected_files.map(f => (
                    <span key={f} className="bg-slate-800 text-slate-300 text-xs px-1.5 py-0.5 rounded font-mono">{f.split('/').pop()}</span>
                  ))}
                </div>
              </div>
            )}
          </div>
          <div className="text-xs text-slate-500 mb-1">Root Cause</div>
          <p className="text-slate-300 text-sm">{cr.bug_section.root_cause}</p>
        </div>
      )}

      {cr.feature_section && (
        <div className="bg-blue-950/20 border border-blue-900 rounded-lg p-4 mb-3">
          <div className="flex items-center justify-between mb-3">
            <div className="text-xs text-blue-400 font-semibold">Feature Analysis</div>
            <span className="text-xs text-slate-600 font-mono">(feature agent · step 1b)</span>
          </div>
          {cr.feature_section.narrative && (
            <p className="text-slate-200 text-sm leading-relaxed mb-4 border-l-2 border-blue-700 pl-3">
              {cr.feature_section.narrative}
            </p>
          )}
          <div className="grid grid-cols-2 gap-3 mb-3">
            <div>
              <div className="text-xs text-slate-500 mb-1">Feature Name</div>
              <div className="text-blue-300 font-medium">{cr.feature_section.feature_name}</div>
            </div>
            <div>
              <div className="text-xs text-slate-500 mb-1">API Changes</div>
              <div className="text-slate-300 text-sm">{cr.feature_section.api_changes || 'none'}</div>
            </div>
          </div>
          <div className="text-xs text-slate-500 mb-1">Motivation</div>
          <p className="text-slate-300 text-sm mb-2">{cr.feature_section.motivation}</p>
          {cr.feature_section.user_impact && (
            <>
              <div className="text-xs text-slate-500 mb-1">User Impact</div>
              <p className="text-slate-300 text-sm">{cr.feature_section.user_impact}</p>
            </>
          )}
        </div>
      )}

      {cr.review_summary && (
        <div className="bg-slate-900 rounded-lg p-3 mb-3">
          <div className="flex items-center justify-between mb-1">
            <div className="text-xs text-slate-500">Review Summary</div>
            <span className="text-xs text-slate-600 font-mono">(pr review agent · step 2)</span>
          </div>
          <p className="text-slate-300 text-sm">{cr.review_summary}</p>
        </div>
      )}

      {cr.test_coverage && (
        <div className="bg-slate-900 rounded-lg p-3 mb-3">
          <div className="flex items-center justify-between mb-1">
            <div className="text-xs text-slate-500">Test Coverage</div>
            <span className="text-xs text-slate-600 font-mono">(testgen agent · step 3)</span>
          </div>
          <p className="text-slate-300 text-sm">{cr.test_coverage}</p>
        </div>
      )}

      {cr.recommendation && (
        <div className={`${s.bg} border ${s.border} rounded-lg p-3`}>
          <div className="flex items-center justify-between mb-1">
            <div className={`text-xs font-medium ${s.text}`}>Recommendation</div>
            <span className="text-xs text-slate-600 font-mono">(docgen agent · step 4)</span>
          </div>
          <p className="text-slate-300 text-sm">{cr.recommendation}</p>
        </div>
      )}
    </div>
  )
}

// ── Save-to-disk button ───────────────────────────────────────────────────────

export function SaveTestsButton({ testgen, commitSha, commitTitle }) {
  const [state, setState] = useState('idle') // idle | saving | saved | error
  const [savedPath, setSavedPath] = useState('')

  async function save() {
    setState('saving')
    try {
      const res = await fetch(`${API}/save-tests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          generated_tests: testgen.generated_tests,
          function_name:   testgen.function_name  || '',
          file_path:       testgen.file_path      || '',
          commit_sha:      commitSha              || '',
          commit_title:    commitTitle            || '',
        }),
      })
      const data = await res.json()
      setSavedPath(data.saved_path)
      setState('saved')
    } catch {
      setState('error')
    }
  }

  if (state === 'saved') {
    return (
      <div className="flex items-center gap-2 text-xs text-green-400">
        <span>✓ Saved to</span>
        <span className="font-mono bg-green-900/30 border border-green-800 px-2 py-0.5 rounded">{savedPath}</span>
      </div>
    )
  }

  return (
    <button
      onClick={save}
      disabled={state === 'saving'}
      className="text-xs text-slate-500 hover:text-green-400 transition-colors px-2 py-1 bg-slate-800 rounded disabled:opacity-50"
    >
      {state === 'saving' ? 'saving…' : state === 'error' ? '⚠ retry save' : 'save to tests/'}
    </button>
  )
}

// ── Testgen panel (shared between Pipeline and History) ───────────────────────

export function TestgenPanel({ testgen, commitSha, commitTitle }) {
  if (!testgen?.generated_tests) return null
  return (
    <details className="bg-slate-900 rounded-xl border border-green-900">
      <summary className="px-5 py-3 text-sm text-slate-400 cursor-pointer hover:text-white flex items-center justify-between">
        <span>Step 3 — Test Generation</span>
        <span className="text-xs text-green-400 font-mono">
          {testgen.test_count ?? '?'} tests generated
        </span>
      </summary>
      <div className="px-5 pb-5 space-y-4">

        {/* Covered cases */}
        {testgen.covered_cases?.length > 0 && (
          <div>
            <div className="text-xs text-slate-500 mb-2">What was tested</div>
            <div className="flex flex-wrap gap-2">
              {testgen.covered_cases.map(c => (
                <span key={c} className="bg-green-900/40 text-green-300 border border-green-800 text-xs px-2 py-1 rounded">{c}</span>
              ))}
            </div>
          </div>
        )}

        {/* Function / file */}
        {testgen.function_name && (
          <div className="flex gap-6 text-xs">
            <div>
              <span className="text-slate-500 mr-2">Function:</span>
              <span className="text-green-300 font-mono">{testgen.function_name}</span>
            </div>
            {testgen.file_path && (
              <div>
                <span className="text-slate-500 mr-2">File:</span>
                <span className="text-slate-300 font-mono">{testgen.file_path}</span>
              </div>
            )}
          </div>
        )}

        {/* Test code + actions */}
        <div>
          <div className="flex items-center justify-between mb-2">
            <div className="text-xs text-slate-500">Generated test code</div>
            <div className="flex gap-2">
              <button
                onClick={() => navigator.clipboard.writeText(testgen.generated_tests)}
                className="text-xs text-slate-500 hover:text-green-400 transition-colors px-2 py-1 bg-slate-800 rounded"
              >
                copy
              </button>
              <SaveTestsButton testgen={testgen} commitSha={commitSha} commitTitle={commitTitle} />
            </div>
          </div>
          <pre className="bg-slate-950 rounded-lg p-4 text-xs text-green-300 font-mono overflow-auto max-h-96 whitespace-pre">
            {testgen.generated_tests}
          </pre>
        </div>

        {/* Caution */}
        <div className="bg-yellow-950/20 border border-yellow-800/40 rounded-lg px-4 py-3 space-y-1">
          <div className="text-xs font-semibold text-yellow-400">⚠ Not executed — review before running</div>
          <p className="text-xs text-slate-400 leading-relaxed">
            These tests are LLM-generated scaffolding. They may have incorrect imports, wrong
            function signatures, or missing async fixtures. Saving writes them to
            <span className="font-mono text-slate-300 mx-1">tests/generated/</span>
            with a timestamp — run <span className="font-mono text-slate-300">pytest tests/generated/</span> after
            reviewing and fixing as needed.
          </p>
        </div>

      </div>
    </details>
  )
}

// ── Eval Scorecard ────────────────────────────────────────────────────────────

function ScoreBar({ score }) {
  if (score === null || score === undefined) return <span className="text-slate-600 text-xs">—</span>
  const pct = Math.round(score * 100)
  const color = pct >= 80 ? 'bg-green-500' : pct >= 50 ? 'bg-yellow-500' : 'bg-red-500'
  return (
    <div className="flex items-center gap-2">
      <div className="flex-1 bg-slate-800 rounded-full h-1.5">
        <div className={`${color} h-1.5 rounded-full transition-all`} style={{ width: `${pct}%` }} />
      </div>
      <span className="text-xs font-mono text-slate-300 w-8 text-right">{pct}%</span>
    </div>
  )
}

export function EvalScorecard({ evalResult }) {
  if (!evalResult) return null
  const { tier1, tier4, overall_score } = evalResult
  const overallPct = Math.round((overall_score ?? 0) * 100)
  const overallColor = overallPct >= 80 ? 'text-green-400' : overallPct >= 50 ? 'text-yellow-400' : 'text-red-400'

  return (
    <div className="bg-slate-900 border border-slate-700 rounded-xl p-5 space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <div className="text-xs font-mono uppercase tracking-widest text-slate-500 mb-1">Evaluation</div>
          <div className="text-sm font-semibold text-white">Run Quality Score</div>
        </div>
        <div className={`text-3xl font-bold ${overallColor}`}>{overallPct}%</div>
      </div>

      {/* Tier 1 */}
      <div>
        <div className="text-xs text-slate-500 uppercase tracking-widest mb-3">Tier 1 — Deterministic</div>
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs text-slate-400">Classifier accuracy</span>
            <span className={`text-xs font-medium ${tier1?.classifier_correct ? 'text-green-400' : 'text-red-400'}`}>
              {tier1?.classifier_correct ? '✓ correct' : '✗ wrong type'}
            </span>
          </div>
          {tier1?.affected_files_recall !== null && tier1?.affected_files_recall !== undefined && (
            <div>
              <div className="flex items-center justify-between mb-1">
                <span className="text-xs text-slate-400">Affected files recall</span>
              </div>
              <ScoreBar score={tier1.affected_files_recall} />
            </div>
          )}
          <div>
            <div className="flex items-center justify-between mb-1">
              <span className="text-xs text-slate-400">ChangeRecord completeness</span>
            </div>
            <ScoreBar score={tier1?.changerecord_completeness} />
            {tier1?.changerecord_sections_missing?.length > 0 && (
              <div className="mt-1 flex flex-wrap gap-1">
                {tier1.changerecord_sections_missing.map(s => (
                  <span key={s} className="text-xs bg-red-900/30 text-red-400 border border-red-800 px-1.5 py-0.5 rounded font-mono">{s}</span>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Tier 4 */}
      {tier4 && !tier4.error && Object.keys(tier4).length > 0 && (
        <div>
          <div className="text-xs text-slate-500 uppercase tracking-widest mb-3">Tier 4 — LLM Judge (gpt-4o)</div>
          <div className="space-y-3">
            {tier4.testgen_relevance && (
              <div>
                <div className="flex items-center justify-between mb-1">
                  <span className="text-xs text-slate-400">Testgen commit-relevance</span>
                </div>
                <ScoreBar score={tier4.testgen_relevance.score} />
                <p className="text-xs text-slate-500 mt-1 italic">{tier4.testgen_relevance.reason}</p>
              </div>
            )}
            {tier4.recommendation_quality && (
              <div>
                <div className="flex items-center justify-between mb-1">
                  <span className="text-xs text-slate-400">Recommendation specificity</span>
                </div>
                <ScoreBar score={tier4.recommendation_quality.score} />
                <p className="text-xs text-slate-500 mt-1 italic">{tier4.recommendation_quality.reason}</p>
              </div>
            )}
          </div>
        </div>
      )}
      {tier4?.error && (
        <p className="text-xs text-red-400">LLM judge error: {tier4.error}</p>
      )}
    </div>
  )
}

// ── Active repo + namespaced localStorage ─────────────────────────────────────

const ACTIVE_REPO_KEY    = 'sdlc_active_repo'
const DEFAULT_REPO       = { slug: 'encode/httpx', collection: 'sdlc_codebase' }
const LEGACY_HISTORY_KEY = 'sdlc_pipeline_history'   // pre-namespace key, kept for encode/httpx

export function getActiveRepo() {
  try {
    return JSON.parse(localStorage.getItem(ACTIVE_REPO_KEY)) || DEFAULT_REPO
  } catch { return DEFAULT_REPO }
}

export function setActiveRepo(slug, collection) {
  localStorage.setItem(ACTIVE_REPO_KEY, JSON.stringify({ slug, collection }))
}

export function slugToCollection(slug) {
  return 'sdlc_' + slug.replace(/\//g, '_').replace(/-/g, '_')
}

function getHistoryKey() {
  const repo = getActiveRepo()
  // preserve existing data for the default repo
  if (repo.slug === DEFAULT_REPO.slug) return LEGACY_HISTORY_KEY
  return `sdlc_history_${repo.slug.replace(/\//g, '_').replace(/-/g, '_')}`
}

// localStorage helpers
const MAX_RUNS = 50

export function saveRun(commitTitle, commitSha, result, fixture = null) {
  const id  = Date.now()
  const key = getHistoryKey()
  const history = loadHistory()
  history.unshift({
    id,
    timestamp:    new Date().toISOString(),
    commit_sha:   commitSha || 'manual',
    commit_title: commitTitle,
    commit_type:  result.classification?.type || 'unknown',
    result,
    fixture,   // ground truth — null for manual (non-fixture) runs
    eval: null,
  })
  localStorage.setItem(key, JSON.stringify(history.slice(0, MAX_RUNS)))
  return id
}

export function saveEval(runId, evalResult) {
  const key     = getHistoryKey()
  const history = loadHistory()
  const run     = history.find(r => r.id === runId)
  if (run) {
    run.eval = evalResult
    localStorage.setItem(key, JSON.stringify(history))
  }
}

export function loadHistory() {
  try {
    return JSON.parse(localStorage.getItem(getHistoryKey()) || '[]')
  } catch {
    return []
  }
}

export function clearHistory() {
  localStorage.removeItem(getHistoryKey())
}
