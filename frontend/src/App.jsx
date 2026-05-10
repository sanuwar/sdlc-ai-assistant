import { BrowserRouter, Routes, Route, NavLink } from 'react-router-dom'
import { useEffect, useState } from 'react'
import { getActiveRepo } from './components/PipelineShared'
import Overview from './pages/Overview'
import Ingestion from './pages/Ingestion'
import VectorStore from './pages/VectorStore'
import Agents from './pages/Agents'
import Pipeline from './pages/Pipeline'
import History from './pages/History'
import EvalDashboard from './pages/EvalDashboard'
import TechDeepDive from './pages/TechDeepDive'
import Finetuning from './pages/Finetuning'
import FAQ from './pages/FAQ'

const NAV = [
  { to: '/',            label: 'Overview',       icon: '🏠' },
  { to: '/ingestion',   label: 'Ingestion',      icon: '⚙️' },
  { to: '/vectorstore', label: 'Vector Store',   icon: '🗄️' },
  { to: '/agents',      label: 'Agents',         icon: '🤖' },
  { to: '/pipeline',    label: 'Pipeline',       icon: '⚡' },
  { to: '/history',    label: 'Run History',    icon: '🕓' },
  { to: '/eval',        label: 'Eval Dashboard', icon: '📊' },
  { to: '/techdive',    label: 'Tech Deep Dive', icon: '🗺️' },
  { to: '/finetuning',  label: 'Fine-tuning',    icon: '🎯' },
  { to: '/faq',         label: 'FAQ',            icon: '💬' },
]

const API = 'http://localhost:8000'

export default function App() {
  const [activeRepo, setActiveRepoState] = useState(getActiveRepo())

  useEffect(() => {
    // Sync active repo to backend on every page load
    fetch(`${API}/active-repo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(activeRepo),
    }).catch(() => {})
  }, [])

  return (
    <BrowserRouter>
      <div className="flex min-h-screen bg-slate-950">
        {/* Sidebar */}
        <aside className="w-56 bg-slate-900 border-r border-slate-800 flex flex-col flex-shrink-0">
          <div className="px-4 py-5 border-b border-slate-800">
            <p className="text-xs text-indigo-400 font-mono uppercase tracking-widest">Portfolio</p>
            <h1 className="text-sm font-semibold text-white mt-1 leading-tight">SDLC AI Assistant</h1>
          </div>
          <nav className="flex-1 py-4 px-2 space-y-1">
            {NAV.map(({ to, label, icon }) => (
              <NavLink
                key={to}
                to={to}
                end={to === '/'}
                className={({ isActive }) =>
                  `flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-colors ${
                    isActive
                      ? 'bg-indigo-600 text-white font-medium'
                      : 'text-slate-400 hover:text-white hover:bg-slate-800'
                  }`
                }
              >
                <span>{icon}</span>
                {label}
              </NavLink>
            ))}
          </nav>
          <div className="px-4 py-4 border-t border-slate-800">
            <div className="text-xs text-slate-600 mb-1">FastAPI → <span className="text-slate-500">:8000</span></div>
            <div className="text-xs text-indigo-400 font-mono truncate" title={activeRepo.slug}>
              {activeRepo.slug}
            </div>
          </div>
        </aside>

        {/* Main content */}
        <main className="flex-1 overflow-auto">
          <Routes>
            <Route path="/"            element={<Overview />} />
            <Route path="/ingestion"   element={<Ingestion />} />
            <Route path="/vectorstore" element={<VectorStore />} />
            <Route path="/agents"      element={<Agents />} />
            <Route path="/pipeline"    element={<Pipeline />} />
            <Route path="/history"    element={<History />} />
            <Route path="/eval"        element={<EvalDashboard />} />
            <Route path="/techdive"   element={<TechDeepDive />} />
            <Route path="/finetuning" element={<Finetuning />} />
            <Route path="/faq"        element={<FAQ />} />
          </Routes>
        </main>
      </div>
    </BrowserRouter>
  )
}
