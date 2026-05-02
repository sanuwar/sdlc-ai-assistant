import { useState, useEffect } from 'react'

const API = 'http://localhost:8000'

function ScoreBadge({ score }) {
  const pct = Math.round(score * 100)
  const color = score >= 0.7 ? 'text-green-400' : score >= 0.5 ? 'text-yellow-400' : 'text-red-400'
  return (
    <span className={`font-mono text-xs font-bold ${color}`}>
      {pct}%
    </span>
  )
}

function StatCard({ label, value, sub, color }) {
  return (
    <div className={`bg-slate-900 border ${color} rounded-xl p-5`}>
      <div className="text-3xl font-bold text-white">{value ?? '…'}</div>
      <div className="text-slate-400 text-sm mt-1">{label}</div>
      {sub && <div className="text-xs text-slate-600 mt-0.5">{sub}</div>}
    </div>
  )
}

export default function VectorStore() {
  const [stats, setStats] = useState(null)
  const [query, setQuery] = useState('SSL context verification failed')
  const [topK, setTopK] = useState(5)
  const [nodeType, setNodeType] = useState('')
  const [results, setResults] = useState(null)
  const [loading, setLoading] = useState(false)
  const [expanded, setExpanded] = useState(null)
  const [chunks, setChunks] = useState([])
  const [nextOffset, setNextOffset] = useState(null)
  const [browseFilter, setBrowseFilter] = useState('')
  const [browseType, setBrowseType] = useState('')

  useEffect(() => {
    fetch(`${API}/stats`)
      .then(r => r.json())
      .then(setStats)
      .catch(() => setStats({ error: true }))
  }, [])

  async function search() {
    if (!query.trim()) return
    setLoading(true)
    setResults(null)
    setExpanded(null)
    try {
      const res = await fetch(`${API}/retrieve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, top_k: topK, node_type: nodeType || null }),
      })
      setResults(await res.json())
    } catch {
      setResults([])
    }
    setLoading(false)
  }

  async function browse(reset = false) {
    const offset = reset ? null : nextOffset
    try {
      const params = new URLSearchParams({ limit: 15 })
      if (offset) params.append('offset_id', offset)
      if (browseType) params.append('node_type', browseType)
      if (browseFilter) params.append('file_filter', browseFilter)
      const res = await fetch(`${API}/chunks?${params}`)
      const data = await res.json()
      setChunks(reset ? data.chunks : [...chunks, ...data.chunks])
      setNextOffset(data.next_offset)
    } catch { /* ignore */ }
  }

  useEffect(() => { browse(true) }, [browseType, browseFilter])

  return (
    <div className="p-8 max-w-5xl">
      <div className="mb-8">
        <p className="text-xs font-mono text-purple-400 uppercase tracking-widest mb-2">Phase 1 — Output</p>
        <h1 className="text-3xl font-bold text-white mb-3">Vector Store</h1>
        <p className="text-slate-400 text-sm max-w-2xl">
          Qdrant stores 1,536-dimensional embeddings of every function and class in httpx.
          Use the search below to run a live semantic query and see exactly which chunks get retrieved — and with what score.
        </p>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-3 gap-4 mb-8">
        <StatCard label="Total chunks" value={stats?.total} sub="functions + classes" color="border-purple-800" />
        <StatCard label="Functions" value={stats?.by_type?.function} sub="individual functions" color="border-blue-800" />
        <StatCard label="Classes" value={stats?.by_type?.class} sub="class definitions" color="border-indigo-800" />
      </div>

      <div className="grid grid-cols-1 gap-4 mb-2">
        <div className="bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-500 flex gap-6">
          <span>Collection: <span className="text-slate-300">{stats?.collection ?? '…'}</span></span>
          <span>Embed model: <span className="text-slate-300">{stats?.embed_model ?? '…'}</span></span>
          <span>Dimensions: <span className="text-slate-300">1536</span></span>
          <span>Distance: <span className="text-slate-300">cosine</span></span>
        </div>
      </div>

      {/* Explainer */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 mb-8 text-sm text-slate-400 leading-relaxed">
        <span className="text-white font-medium">What is cosine similarity? </span>
        Each chunk and each query is a 1536-dimensional vector. Cosine similarity measures
        the angle between two vectors — 1.0 means identical direction (perfect match), 0.0 means
        perpendicular (unrelated). The score shown below is this similarity value. A score above
        0.5 is a good match; above 0.7 is excellent. Scores below 0.3 trigger the confidence gate.
      </div>

      {/* Search */}
      <section className="mb-10">
        <h2 className="text-lg font-semibold text-white mb-4">Semantic Search</h2>
        <div className="flex gap-3 mb-4 flex-wrap">
          <input
            className="flex-1 min-w-60 bg-slate-800 border border-slate-700 rounded-lg px-4 py-2.5 text-white text-sm focus:outline-none focus:border-indigo-500"
            value={query}
            onChange={e => setQuery(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && search()}
            placeholder="e.g. how does SSL verification work?"
          />
          <select
            className="bg-slate-800 border border-slate-700 rounded-lg px-3 py-2.5 text-slate-300 text-sm focus:outline-none"
            value={nodeType}
            onChange={e => setNodeType(e.target.value)}
          >
            <option value="">All types</option>
            <option value="function">Functions only</option>
            <option value="class">Classes only</option>
          </select>
          <select
            className="bg-slate-800 border border-slate-700 rounded-lg px-3 py-2.5 text-slate-300 text-sm focus:outline-none"
            value={topK}
            onChange={e => setTopK(Number(e.target.value))}
          >
            {[3, 5, 8, 10].map(n => <option key={n} value={n}>Top {n}</option>)}
          </select>
          <button
            onClick={search}
            disabled={loading}
            className="bg-indigo-600 hover:bg-indigo-500 text-white px-5 py-2.5 rounded-lg text-sm font-medium transition-colors disabled:opacity-50"
          >
            {loading ? 'Searching…' : 'Search'}
          </button>
        </div>

        {results && results.length === 0 && (
          <p className="text-slate-500 text-sm">No results found.</p>
        )}

        {results && results.map((chunk, i) => (
          <div key={chunk.chunk_id} className="bg-slate-900 border border-slate-800 rounded-xl mb-3 overflow-hidden">
            <div
              className="flex items-center gap-4 p-4 cursor-pointer hover:bg-slate-800 transition-colors"
              onClick={() => setExpanded(expanded === i ? null : i)}
            >
              <div className="flex-shrink-0 w-8 h-8 bg-indigo-900 rounded-full flex items-center justify-center text-xs text-indigo-300 font-bold">
                {i + 1}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-white text-sm font-medium truncate">{chunk.node_name}</span>
                  <span className="text-xs bg-slate-700 text-slate-400 px-2 py-0.5 rounded">{chunk.node_type}</span>
                </div>
                <div className="text-slate-500 text-xs mt-0.5 truncate">{chunk.file_path} · lines {chunk.start_line}–{chunk.end_line}</div>
              </div>
              <div className="flex items-center gap-3 flex-shrink-0">
                <div className="text-right">
                  <ScoreBadge score={chunk.score} />
                  <div className="text-xs text-slate-600">similarity</div>
                </div>
                {/* Score bar */}
                <div className="w-20 bg-slate-800 rounded-full h-1.5">
                  <div
                    className={`h-1.5 rounded-full ${chunk.score >= 0.7 ? 'bg-green-500' : chunk.score >= 0.5 ? 'bg-yellow-500' : 'bg-red-500'}`}
                    style={{ width: `${Math.round(chunk.score * 100)}%` }}
                  />
                </div>
                <span className="text-slate-600 text-xs">{expanded === i ? '▲' : '▼'}</span>
              </div>
            </div>

            {expanded === i && (
              <div className="border-t border-slate-800 p-4">
                {chunk.docstring && (
                  <p className="text-slate-400 text-sm italic mb-3 bg-slate-800 rounded px-3 py-2">
                    {chunk.docstring.replace(/^["']{3}|["']{3}$/g, '').trim()}
                  </p>
                )}
                <pre className="bg-slate-950 rounded-lg p-4 text-xs text-green-300 overflow-auto max-h-80 font-mono">
                  {chunk.source}
                </pre>
              </div>
            )}
          </div>
        ))}
      </section>

      {/* Chunk browser */}
      <section>
        <h2 className="text-lg font-semibold text-white mb-4">Chunk Browser</h2>
        <div className="flex gap-3 mb-4">
          <input
            className="flex-1 bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-indigo-500"
            placeholder="Filter by file path (e.g. _client)"
            value={browseFilter}
            onChange={e => setBrowseFilter(e.target.value)}
          />
          <select
            className="bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-slate-300 text-sm focus:outline-none"
            value={browseType}
            onChange={e => setBrowseType(e.target.value)}
          >
            <option value="">All types</option>
            <option value="function">Functions</option>
            <option value="class">Classes</option>
          </select>
        </div>
        <div className="bg-slate-900 rounded-xl overflow-hidden border border-slate-800">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-800 text-left">
                <th className="px-4 py-3 text-slate-500 text-xs font-medium">Name</th>
                <th className="px-4 py-3 text-slate-500 text-xs font-medium">Type</th>
                <th className="px-4 py-3 text-slate-500 text-xs font-medium">File</th>
                <th className="px-4 py-3 text-slate-500 text-xs font-medium">Lines</th>
              </tr>
            </thead>
            <tbody>
              {chunks.map((c, i) => (
                <tr key={i} className="border-b border-slate-800/50 hover:bg-slate-800/30">
                  <td className="px-4 py-2.5 text-indigo-300 font-mono text-xs">{c.node_name}</td>
                  <td className="px-4 py-2.5">
                    <span className={`text-xs px-2 py-0.5 rounded ${c.node_type === 'function' ? 'bg-blue-900 text-blue-300' : 'bg-purple-900 text-purple-300'}`}>
                      {c.node_type}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-slate-500 text-xs font-mono">{c.file_path}</td>
                  <td className="px-4 py-2.5 text-slate-600 text-xs">{c.start_line}–{c.end_line}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {nextOffset && (
          <button
            onClick={() => browse(false)}
            className="mt-3 text-sm text-indigo-400 hover:text-indigo-300 transition-colors"
          >
            Load more →
          </button>
        )}
      </section>
    </div>
  )
}
