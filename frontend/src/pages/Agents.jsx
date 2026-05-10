import { useState, useEffect } from 'react'

const API = 'http://localhost:8000'

function JsonView({ data }) {
  if (!data) return null
  return (
    <pre className="bg-slate-950 rounded-lg p-4 text-xs text-green-300 font-mono overflow-auto max-h-80">
      {JSON.stringify(data, null, 2)}
    </pre>
  )
}

function ContextChunks({ chunks }) {
  const [open, setOpen] = useState(false)
  if (!chunks?.length) return null
  return (
    <div className="mt-4">
      <button
        onClick={() => setOpen(!open)}
        className="text-xs text-indigo-400 hover:text-indigo-300 transition-colors mb-2"
      >
        {open ? '▲' : '▼'} Retrieved context ({chunks.length} chunks)
      </button>
      {open && chunks.map((src, i) => (
        <div key={i} className="bg-slate-950 border border-slate-800 rounded mb-2 p-3">
          <pre className="text-xs text-slate-400 font-mono overflow-auto max-h-40">{src}</pre>
        </div>
      ))}
    </div>
  )
}

function LoadingDots() {
  return (
    <div className="flex items-center gap-1 py-4">
      {[0,1,2].map(i => (
        <div key={i} className="w-2 h-2 bg-indigo-500 rounded-full animate-bounce" style={{ animationDelay: `${i * 0.15}s` }} />
      ))}
      <span className="text-slate-400 text-sm ml-2">Agent is thinking…</span>
    </div>
  )
}

// ── Bug Triage ────────────────────────────────────────────────────────────────

function BugTab() {
  const [title, setTitle] = useState('TypeError in aclose with None input')
  const [body, setBody] = useState(
    'Getting TypeError when calling aclose() on a response object that hasn\'t been fully initialized. Happens intermittently in async contexts when the connection is dropped mid-request.'
  )
  const [result, setResult] = useState(null)
  const [loading, setLoading] = useState(false)
  const [fixtures, setFixtures] = useState([])
  const [selected, setSelected] = useState('')

  useEffect(() => {
    fetch(`${API}/fixtures`)
      .then(r => r.json())
      .then(all => setFixtures(all.filter(f => f.commit_type === 'bug')))
      .catch(() => {})
  }, [])

  function loadFixture(filename) {
    setSelected(filename)
    const fx = fixtures.find(f => f.filename === filename)
    if (!fx) return
    setTitle(fx.commit_title)
    setBody(fx.commit_body || '')
    setResult(null)
  }

  async function run() {
    setLoading(true)
    setResult(null)
    try {
      const res = await fetch(`${API}/bug`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, body, labels: ['bug'] }),
      })
      setResult(await res.json())
    } catch (e) {
      setResult({ error: String(e) })
    }
    setLoading(false)
  }

  const SEVERITY_COLOR = { critical: 'text-red-400', high: 'text-orange-400', medium: 'text-yellow-400', low: 'text-green-400' }

  return (
    <div>
      <p className="text-slate-400 text-sm mb-4 leading-relaxed">
        The bug triage agent embeds the title + body into a query, retrieves the 5 most
        relevant code chunks from Qdrant, then asks the LLM to identify severity, root cause,
        affected files, and a suggested fix grounded in those chunks.
      </p>
      <div className="space-y-3 mb-4">
        {fixtures.length > 0 && (
          <div>
            <label className="text-xs text-slate-500 mb-1 block">Load from fixture</label>
            <select
              className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2.5 text-white text-sm focus:outline-none focus:border-indigo-500"
              value={selected}
              onChange={e => loadFixture(e.target.value)}
            >
              <option value="">— select a bug commit from data/fixtures —</option>
              {fixtures.map(fx => (
                <option key={fx.filename} value={fx.filename}>
                  {fx.commit_sha}  {fx.commit_title.slice(0, 70)}
                </option>
              ))}
            </select>
          </div>
        )}
        <div>
          <label className="text-xs text-slate-500 mb-1 block">Bug Title</label>
          <input
            className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2.5 text-white text-sm focus:outline-none focus:border-indigo-500"
            value={title}
            onChange={e => setTitle(e.target.value)}
          />
        </div>
        <div>
          <label className="text-xs text-slate-500 mb-1 block">Bug Description</label>
          <textarea
            className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2.5 text-white text-sm focus:outline-none focus:border-indigo-500 resize-none"
            rows={4}
            value={body}
            onChange={e => setBody(e.target.value)}
          />
        </div>
      </div>
      <button
        onClick={run}
        disabled={loading}
        className="bg-red-700 hover:bg-red-600 text-white px-5 py-2.5 rounded-lg text-sm font-medium transition-colors disabled:opacity-50"
      >
        {loading ? 'Running…' : '🐛 Run Bug Triage'}
      </button>
      {loading && <LoadingDots />}
      {result && !result.error && (
        <div className="mt-5 space-y-4">
          {result.narrative && (
            <div className="bg-red-950/20 border border-red-900 rounded-lg p-4">
              <div className="text-xs text-red-400 font-semibold mb-2">What happened</div>
              <p className="text-slate-200 text-sm leading-relaxed">{result.narrative}</p>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div className="bg-slate-900 rounded-lg p-4">
              <div className="text-xs text-slate-500 mb-1">Severity</div>
              <div className={`text-lg font-bold capitalize ${SEVERITY_COLOR[result.severity] ?? 'text-white'}`}>
                {result.severity}
              </div>
            </div>
            <div className="bg-slate-900 rounded-lg p-4">
              <div className="text-xs text-slate-500 mb-1">Confidence</div>
              <div className="text-lg font-bold text-white">{Math.round((result.confidence_score ?? 0) * 100)}%</div>
            </div>
          </div>
          {result.root_cause && (
            <div className="bg-slate-900 rounded-lg p-4">
              <div className="text-xs text-slate-500 mb-2">Root Cause</div>
              <p className="text-slate-300 text-sm leading-relaxed">{result.root_cause}</p>
            </div>
          )}
          {result.suggested_fix && (
            <div className="bg-slate-900 rounded-lg p-4">
              <div className="text-xs text-slate-500 mb-2">Suggested Fix</div>
              <p className="text-slate-300 text-sm leading-relaxed">{result.suggested_fix}</p>
            </div>
          )}
          {result.affected_files?.length > 0 && (
            <div className="bg-slate-900 rounded-lg p-4">
              <div className="text-xs text-slate-500 mb-2">Affected Files</div>
              <div className="flex flex-wrap gap-2">
                {result.affected_files.map(f => (
                  <span key={f} className="bg-slate-800 text-slate-300 text-xs px-2 py-1 rounded font-mono">{f}</span>
                ))}
              </div>
            </div>
          )}
          <ContextChunks chunks={result.retrieved_context} />
        </div>
      )}
      {result?.error && <p className="mt-3 text-red-400 text-sm">{result.error}</p>}
    </div>
  )
}

// ── PR Review ─────────────────────────────────────────────────────────────────

const SAMPLE_DIFF = `diff --git a/httpx/_config.py b/httpx/_config.py
index dbd2b46..467a6c9 100644
--- a/httpx/_config.py
+++ b/httpx/_config.py
@@ -39,10 +39,9 @@ def create_ssl_context(
             ctx = ssl.create_default_context(cafile=certifi.where())
     elif verify is False:
-        ssl_context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
-        ssl_context.check_hostname = False
-        ssl_context.verify_mode = ssl.CERT_NONE
-        return ssl_context
+        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
+        ctx.check_hostname = False
+        ctx.verify_mode = ssl.CERT_NONE
     elif isinstance(verify, str):
         message = (\`verify=<str>\` is deprecated.)`

const TYPE_LABEL = { bug: '🐛 Bugs', feature: '✨ Features', mixed: '🔀 Mixed' }

function ReviewTab() {
  const [diff, setDiff] = useState(SAMPLE_DIFF)
  const [changedFiles, setChangedFiles] = useState('httpx/_config.py')
  const [result, setResult] = useState(null)
  const [loading, setLoading] = useState(false)
  const [fixtures, setFixtures] = useState([])
  const [selected, setSelected] = useState('')

  useEffect(() => {
    fetch(`${API}/fixtures`)
      .then(r => r.json())
      .then(setFixtures)
      .catch(() => {})
  }, [])

  function loadFixture(filename) {
    setSelected(filename)
    const fx = fixtures.find(f => f.filename === filename)
    if (!fx) return
    setDiff(fx.diff)
    setChangedFiles(Array.isArray(fx.changed_files) ? fx.changed_files.join('\n') : fx.changed_files)
    setResult(null)
  }

  async function run() {
    setLoading(true)
    setResult(null)
    try {
      const res = await fetch(`${API}/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          diff,
          changed_files: changedFiles.split('\n').map(s => s.trim()).filter(Boolean),
          pr_number: 0,
          repo: 'encode/httpx',
        }),
      })
      setResult(await res.json())
    } catch (e) {
      setResult({ error: String(e) })
    }
    setLoading(false)
  }

  return (
    <div>
      <p className="text-slate-400 text-sm mb-4 leading-relaxed">
        The review agent parses the diff, retrieves related code context from Qdrant,
        and returns per-file inline comments (each with a concrete suggestion) plus a
        one-paragraph summary. Load a fixture below or paste any git diff manually.
      </p>
      <div className="space-y-3 mb-4">
        {fixtures.length > 0 && (
          <div>
            <label className="text-xs text-slate-500 mb-1 block">Load from fixture</label>
            <select
              className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2.5 text-white text-sm focus:outline-none focus:border-indigo-500"
              value={selected}
              onChange={e => loadFixture(e.target.value)}
            >
              <option value="">— select a commit from data/fixtures —</option>
              {['bug', 'feature', 'mixed'].map(type => {
                const group = fixtures.filter(f => f.commit_type === type)
                if (!group.length) return null
                return (
                  <optgroup key={type} label={TYPE_LABEL[type]}>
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
        )}
        <div>
          <label className="text-xs text-slate-500 mb-1 block">Git Diff</label>
          <textarea
            className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2.5 text-green-300 text-xs font-mono focus:outline-none focus:border-indigo-500 resize-none"
            rows={10}
            value={diff}
            onChange={e => setDiff(e.target.value)}
          />
        </div>
        <div>
          <label className="text-xs text-slate-500 mb-1 block">Changed Files (one per line)</label>
          <textarea
            className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2.5 text-white text-sm font-mono focus:outline-none focus:border-indigo-500 resize-none"
            rows={2}
            value={changedFiles}
            onChange={e => setChangedFiles(e.target.value)}
          />
        </div>
      </div>
      <button
        onClick={run}
        disabled={loading}
        className="bg-yellow-700 hover:bg-yellow-600 text-white px-5 py-2.5 rounded-lg text-sm font-medium transition-colors disabled:opacity-50"
      >
        {loading ? 'Running…' : '🔍 Run PR Review'}
      </button>
      {loading && <LoadingDots />}
      {result && !result.error && (
        <div className="mt-5 space-y-4">
          {result.narrative && (
            <div className="bg-yellow-950/20 border border-yellow-800 rounded-lg p-4">
              <div className="text-xs text-yellow-400 font-semibold mb-2">Reviewer's verdict</div>
              <p className="text-slate-200 text-sm leading-relaxed">{result.narrative}</p>
            </div>
          )}
          {result.summary && (
            <div className="bg-slate-900 rounded-lg p-4">
              <div className="text-xs text-slate-500 mb-2">Summary</div>
              <p className="text-slate-300 text-sm leading-relaxed">{result.summary}</p>
            </div>
          )}
          {result.comments?.map((c, i) => (
            <div key={i} className="bg-slate-900 rounded-lg p-4 border-l-2 border-yellow-600">
              <div className="flex gap-3 mb-2 text-xs text-slate-500">
                <span className="font-mono text-yellow-400">{c.file}</span>
                {c.line_range && <span>lines {c.line_range}</span>}
                {c.severity && <span className="capitalize">[{c.severity}]</span>}
              </div>
              <p className="text-slate-300 text-sm mb-2">{c.comment}</p>
              {c.suggestion && (
                <div className="bg-slate-800 rounded px-3 py-2 text-xs text-slate-400">
                  <span className="text-yellow-500 font-medium mr-1">Suggestion:</span>
                  {c.suggestion}
                </div>
              )}
            </div>
          ))}
          <ContextChunks chunks={result.retrieved_context} />
        </div>
      )}
      {result?.error && <p className="mt-3 text-red-400 text-sm">{result.error}</p>}
    </div>
  )
}

// ── Test Generator ────────────────────────────────────────────────────────────

const SAMPLE_SOURCE = `    async def get(
        self,
        url: URL | str,
        *,
        params: QueryParamTypes | None = None,
        headers: HeaderTypes | None = None,
        auth: AuthTypes | UseClientDefault = USE_CLIENT_DEFAULT,
        follow_redirects: bool | UseClientDefault = USE_CLIENT_DEFAULT,
        **kwargs: Any,
    ) -> Response:
        return await self.request("GET", url, params=params, headers=headers, auth=auth, follow_redirects=follow_redirects, **kwargs)`

function TestgenTab() {
  const [filePath, setFilePath] = useState('httpx/_client.py')
  const [funcName, setFuncName] = useState('AsyncClient.get')
  const [source, setSource] = useState(SAMPLE_SOURCE)
  const [result, setResult] = useState(null)
  const [loading, setLoading] = useState(false)

  async function run() {
    setLoading(true)
    setResult(null)
    try {
      const res = await fetch(`${API}/testgen`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ file_path: filePath, function_name: funcName, source }),
      })
      setResult(await res.json())
    } catch (e) {
      setResult({ error: String(e) })
    }
    setLoading(false)
  }

  return (
    <div>
      <p className="text-slate-400 text-sm mb-4 leading-relaxed">
        The test generator retrieves existing test patterns from the httpx test suite
        (using file_filter="test"), then generates pytest cases covering the happy path,
        edge cases, and error conditions for the target function.
      </p>
      <div className="space-y-3 mb-4">
        <div className="flex gap-3">
          <div className="flex-1">
            <label className="text-xs text-slate-500 mb-1 block">File Path</label>
            <input className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2.5 text-white text-sm font-mono focus:outline-none focus:border-indigo-500" value={filePath} onChange={e => setFilePath(e.target.value)} />
          </div>
          <div className="flex-1">
            <label className="text-xs text-slate-500 mb-1 block">Function Name</label>
            <input className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2.5 text-white text-sm font-mono focus:outline-none focus:border-indigo-500" value={funcName} onChange={e => setFuncName(e.target.value)} />
          </div>
        </div>
        <div>
          <label className="text-xs text-slate-500 mb-1 block">Function Source</label>
          <textarea
            className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2.5 text-white text-xs font-mono focus:outline-none focus:border-indigo-500 resize-none"
            rows={8}
            value={source}
            onChange={e => setSource(e.target.value)}
          />
        </div>
      </div>
      <button
        onClick={run}
        disabled={loading}
        className="bg-green-700 hover:bg-green-600 text-white px-5 py-2.5 rounded-lg text-sm font-medium transition-colors disabled:opacity-50"
      >
        {loading ? 'Running…' : '🧪 Generate Tests'}
      </button>
      {loading && <LoadingDots />}
      {result && !result.error && (
        <div className="mt-5 space-y-4">
          <div className="bg-slate-900 rounded-lg p-4 flex gap-6">
            <div>
              <div className="text-xs text-slate-500 mb-1">Tests generated</div>
              <div className="text-2xl font-bold text-white">{result.test_count}</div>
            </div>
            {result.covered_cases?.length > 0 && (
              <div>
                <div className="text-xs text-slate-500 mb-1">Covered cases</div>
                <div className="flex flex-wrap gap-1">
                  {result.covered_cases.map(c => (
                    <span key={c} className="bg-green-900 text-green-300 text-xs px-2 py-0.5 rounded">{c}</span>
                  ))}
                </div>
              </div>
            )}
          </div>
          {result.generated_tests && (
            <div>
              <div className="text-xs text-slate-500 mb-2">Generated Code</div>
              <pre className="bg-slate-950 rounded-lg p-4 text-xs text-green-300 font-mono overflow-auto max-h-96">
                {result.generated_tests}
              </pre>
            </div>
          )}
          <ContextChunks chunks={result.retrieved_context} />
        </div>
      )}
      {result?.error && <p className="mt-3 text-red-400 text-sm">{result.error}</p>}
    </div>
  )
}

// ── Main Agents page ──────────────────────────────────────────────────────────

const TABS = [
  { id: 'bug',     label: '🐛 Bug Triage',    component: BugTab },
  { id: 'review',  label: '🔍 PR Review',      component: ReviewTab },
  { id: 'testgen', label: '🧪 Test Generator', component: TestgenTab },
]

export default function Agents() {
  const [active, setActive] = useState('bug')
  const ActiveComponent = TABS.find(t => t.id === active)?.component ?? BugTab

  return (
    <div className="p-8 max-w-4xl">
      <div className="mb-8">
        <p className="text-xs font-mono text-green-400 uppercase tracking-widest mb-2">Debug Tool</p>
        <h1 className="text-3xl font-bold text-white mb-3">LLM Agents</h1>
        <p className="text-slate-400 text-sm max-w-2xl leading-relaxed">
          Run any single agent in isolation — useful for debugging or understanding what one step produces
          before committing to the full five-step pipeline. Each agent embeds the input, retrieves the top-5
          context chunks from Qdrant, and returns a structured JSON response.
        </p>
        <div className="mt-3 bg-slate-800/60 border border-slate-700 rounded-lg px-4 py-2.5 inline-flex items-center gap-2 text-xs text-slate-400">
          <span>💡</span>
          <span>For the full chained run (all 5 steps → ChangeRecord), use the</span>
          <span className="text-indigo-400 font-medium">Pipeline</span>
          <span>page instead.</span>
        </div>
      </div>

      <div className="flex border-b border-slate-800 mb-6 gap-1">
        {TABS.map(tab => (
          <button
            key={tab.id}
            onClick={() => setActive(tab.id)}
            className={`px-4 py-2.5 text-sm font-medium transition-colors rounded-t-lg ${
              active === tab.id
                ? 'bg-slate-900 text-white border-b-2 border-indigo-500'
                : 'text-slate-500 hover:text-slate-300'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="bg-slate-900/50 rounded-xl p-6 border border-slate-800">
        <ActiveComponent />
      </div>
    </div>
  )
}
