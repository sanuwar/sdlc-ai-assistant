const STEPS = [
  {
    n: '01',
    title: 'Clone / locate the repo',
    color: 'border-slate-600',
    command: 'python -m ingestion.ingest --repo https://github.com/encode/httpx',
    desc: 'GitPython clones the target repository (httpx) into ./data/httpx with depth=50 to keep it shallow. If it already exists, it pulls the latest commits.',
    detail: 'You can also pass --local ./data/httpx to re-ingest a local clone without fetching. The repo path is stored in TARGET_REPO_PATH in .env.',
  },
  {
    n: '02',
    title: 'Walk and filter .py files',
    color: 'border-slate-600',
    command: 'collect_chunks(repo_path)  # ingestion/ingest.py',
    desc: 'Every .py file under the repo is discovered with rglob("*.py"). Files inside .git/, venv/, and __pycache__/ are excluded.',
    detail: 'httpx has ~120 Python files. Each file is passed to parse_python_file() which returns a list of CodeChunk objects.',
  },
  {
    n: '03',
    title: 'Parse with tree-sitter',
    color: 'border-orange-800',
    command: 'parse_python_file(file_path, repo_root)  # ingestion/ingest.py',
    desc: 'tree-sitter builds a concrete syntax tree (CST) of each file. We walk the tree looking for function_definition and class_definition nodes. Each node becomes one CodeChunk.',
    detail: 'A CodeChunk stores: file_path, node_type (function/class), node_name, source (raw text), start_line, end_line, and docstring. The chunk_id is a SHA-256 hash of (file_path + node_name). If tree-sitter fails, a simple line-based splitter on "def "/"class " is used as fallback.',
    model: {
      title: 'CodeChunk data model',
      fields: [
        ['chunk_id', 'str', 'SHA-256 of file_path + node_name (first 16 hex chars)'],
        ['file_path', 'str', 'Relative path inside repo, e.g. httpx/_client.py'],
        ['node_type', 'str', '"function" | "class" | "module_docstring"'],
        ['node_name', 'str', 'e.g. "AsyncClient.get" or "create_ssl_context"'],
        ['source', 'str', 'Raw source text of the function/class'],
        ['start_line', 'int', '1-indexed line number where the node begins'],
        ['end_line', 'int', '1-indexed line number where the node ends'],
        ['docstring', 'str?', 'First string literal if present, else null'],
      ],
    },
  },
  {
    n: '04',
    title: 'Embed with OpenAI',
    color: 'border-blue-800',
    command: 'embed_chunks(chunks)  # model: text-embedding-3-small',
    desc: 'Each chunk is converted to embed_text = "# file_path [node_type: node_name]\\n" + source. These texts are sent to OpenAI\'s text-embedding-3-small model in batches of 100.',
    detail: 'text-embedding-3-small outputs 1536-dimensional float vectors. This model balances cost and quality — it\'s ~5x cheaper than text-embedding-3-large with only a small quality difference for code search. httpx\'s 1,139 chunks cost roughly $0.002 to embed in full.',
  },
  {
    n: '05',
    title: 'Upsert into Qdrant',
    color: 'border-purple-800',
    command: 'upsert_to_qdrant(chunks, vectors)  # collection: sdlc_codebase',
    desc: 'Vectors and payloads are upserted into a Qdrant collection using cosine distance. The collection is created on first run with indexing_threshold=0 (forces immediate indexing).',
    detail: 'Each Qdrant point contains the 1536-dim vector plus the full payload: all CodeChunk fields. The point ID is chunk_id interpreted as a 63-bit integer so Qdrant can use it as a uint64. Upsert is idempotent — re-running replaces existing points by ID.',
  },
]

export default function Ingestion() {
  return (
    <div className="p-8 max-w-4xl">
      <div className="mb-8">
        <p className="text-xs font-mono text-orange-400 uppercase tracking-widest mb-2">Phase 1</p>
        <h1 className="text-3xl font-bold text-white mb-3">Ingestion Pipeline</h1>
        <p className="text-slate-400 text-sm leading-relaxed max-w-2xl">
          This one-time process reads a Python codebase, breaks it into function/class-level chunks,
          embeds each chunk as a vector, and stores everything in Qdrant. Agents query this store at runtime.
        </p>
      </div>

      <div className="space-y-6">
        {STEPS.map((step) => (
          <div key={step.n} className={`bg-slate-900 border ${step.color} rounded-xl p-6`}>
            <div className="flex items-start gap-4">
              <span className="text-2xl font-mono text-slate-600 font-bold flex-shrink-0 w-8">{step.n}</span>
              <div className="flex-1">
                <h3 className="text-white font-semibold text-base mb-2">{step.title}</h3>
                <code className="block bg-slate-800 text-green-400 text-xs font-mono px-3 py-2 rounded mb-3">
                  {step.command}
                </code>
                <p className="text-slate-300 text-sm leading-relaxed mb-2">{step.desc}</p>
                <p className="text-slate-500 text-sm leading-relaxed">{step.detail}</p>

                {step.model && (
                  <div className="mt-4">
                    <p className="text-xs text-slate-500 uppercase tracking-wide mb-2">{step.model.title}</p>
                    <div className="bg-slate-800 rounded-lg overflow-hidden">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-slate-700">
                            <th className="text-left px-3 py-2 text-slate-500 font-medium w-32">Field</th>
                            <th className="text-left px-3 py-2 text-slate-500 font-medium w-20">Type</th>
                            <th className="text-left px-3 py-2 text-slate-500 font-medium">Description</th>
                          </tr>
                        </thead>
                        <tbody>
                          {step.model.fields.map(([field, type, desc]) => (
                            <tr key={field} className="border-b border-slate-700/50">
                              <td className="px-3 py-2 text-indigo-300 font-mono">{field}</td>
                              <td className="px-3 py-2 text-yellow-400 font-mono">{type}</td>
                              <td className="px-3 py-2 text-slate-400">{desc}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Runtime query path */}
      <div className="mt-8 bg-indigo-950 border border-indigo-800 rounded-xl p-6">
        <h2 className="text-white font-semibold mb-3">At Query Time (per agent call)</h2>
        <div className="space-y-2 text-sm">
          {[
            ['1.', 'Agent receives event payload (bug report / diff / function source)'],
            ['2.', 'Builds a natural-language query string from the payload'],
            ['3.', 'Calls _embed_query(query) → 1536-dim vector via OpenAI'],
            ['4.', 'Calls Qdrant query_points() → top-5 nearest chunks by cosine similarity'],
            ['5.', 'Checks max score — if < 0.30, sets low_confidence = True'],
            ['6.', 'Formats chunks into a context block and sends to LLM'],
            ['7.', 'Parses structured JSON response into a typed Pydantic model'],
          ].map(([n, text]) => (
            <div key={n} className="flex gap-3">
              <span className="text-indigo-400 font-mono w-5 flex-shrink-0">{n}</span>
              <span className="text-slate-300">{text}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
