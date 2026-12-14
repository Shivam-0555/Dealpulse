import { useEffect, useMemo, useState } from 'react'
import './App.css'

const API_KEY = import.meta.env.VITE_API_KEY || ''
const TODAY_LABEL = new Intl.DateTimeFormat('en-US', {
  weekday: 'long',
  month: 'long',
  day: 'numeric',
}).format(new Date())

const api = async (path, options = {}) => {
  const response = await fetch(`/api${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(API_KEY ? { 'x-api-key': API_KEY } : {}),
      ...(options.headers || {}),
    },
  })
  const body = await response.json().catch(() => ({ message: 'Invalid server response' }))
  if (!response.ok) throw new Error(body.message || 'Request failed')
  return body
}

const Icons = {
  grid: <svg viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/></svg>,
  users: <svg viewBox="0 0 24 24"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></svg>,
  chat: <svg viewBox="0 0 24 24"><path d="M21 15a4 4 0 0 1-4 4H8l-5 3V7a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4z"/><path d="M8 9h8M8 13h5"/></svg>,
  plus: <svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>,
  search: <svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg>,
  settings: <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06-1.42 1.42-.06-.06A1.7 1.7 0 0 0 16.44 18a1.7 1.7 0 0 0-1.03 1.55V20h-2v-.45A1.7 1.7 0 0 0 12.38 18a1.7 1.7 0 0 0-1.88.34l-.06.06-1.42-1.42.06-.06A1.7 1.7 0 0 0 9.42 15a1.7 1.7 0 0 0-1.55-1.03H7.4v-2h.47A1.7 1.7 0 0 0 9.42 10.94a1.7 1.7 0 0 0-.34-1.88l-.06-.06L10.44 7.58l.06.06A1.7 1.7 0 0 0 12.38 7.98a1.7 1.7 0 0 0 1.03-1.55V6h2v.43A1.7 1.7 0 0 0 16.44 7.98a1.7 1.7 0 0 0 1.88-.34l.06-.06 1.42 1.42-.06.06A1.7 1.7 0 0 0 19.4 10.94a1.7 1.7 0 0 0 1.55 1.03H21v2h-.05A1.7 1.7 0 0 0 19.4 15z"/></svg>,
  arrow: <svg viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6"/></svg>,
  spark: <svg viewBox="0 0 24 24"><path d="m12 3 1.7 5.3L19 10l-5.3 1.7L12 17l-1.7-5.3L5 10l5.3-1.7z"/><path d="m19 16 .7 2.3L22 19l-2.3.7L19 22l-.7-2.3L16 19l2.3-.7z"/></svg>,
}

function Sidebar({ active, onChange }) {
  const nav = [
    ['dashboard', 'Overview', Icons.grid],
    ['leads', 'Leads', Icons.users],
    ['conversations', 'Conversations', Icons.chat],
  ]
  return (
    <aside className="sidebar">
      <div className="brand">
        <div className="brand-mark"><span>S</span></div>
        <span>SalesPilot</span>
      </div>
      <nav>
        {nav.map(([id, label, icon]) => (
          <button key={id} className={active === id ? 'nav-item active' : 'nav-item'} onClick={() => onChange(id)}>
            <span className="nav-icon">{icon}</span>
            {label}
          </button>
        ))}
      </nav>
      <div className="sidebar-footer">
        <div className="avatar">AM</div>
        <div>
          <strong>Alex Morgan</strong>
          <span>Administrator</span>
        </div>
      </div>
    </aside>
  )
}

function StatCard({ label, value, change, tone = 'blue', icon }) {
  return (
    <article className="stat-card">
      <div className="stat-top">
        <span className={`stat-icon ${tone}`}>{icon}</span>
        {change && <span className="change">{change}</span>}
      </div>
      <strong>{value}</strong>
      <p>{label}</p>
    </article>
  )
}

function TrendChart({ data = [] }) {
  const values = data.map((item) => item.count)
  const max = Math.max(...values, 1)
  const width = 620
  const height = 180
  const points = values.map((value, index) => {
    const x = values.length === 1 ? width / 2 : (index / (values.length - 1)) * width
    const y = height - (value / max) * (height - 24)
    return `${x},${y}`
  }).join(' ')
  return (
    <div className="trend-chart">
      <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-label="Lead trend">
        {[0, 1, 2, 3].map((line) => <line key={line} x1="0" x2={width} y1={line * 60} y2={line * 60} className="grid-line" />)}
        {values.length > 0 && <polyline points={points} className="trend-line" />}
      </svg>
      <div className="chart-labels">
        {data.slice(-6).map((item) => <span key={item._id}>{item._id?.slice(5)}</span>)}
      </div>
    </div>
  )
}

function QualificationBars({ data = [] }) {
  const colors = { Hot: '#ef4e67', Warm: '#f5a43b', Cold: '#7b72ec' }
  const total = data.reduce((sum, item) => sum + item.count, 0) || 1
  return (
    <div className="qualification-list">
      {['Hot', 'Warm', 'Cold'].map((name) => {
        const value = data.find((item) => item._id === name)?.count || 0
        return (
          <div className="qualification-row" key={name}>
            <div><span className="qual-dot" style={{ background: colors[name] }} />{name}</div>
            <div className="bar-track"><span style={{ width: `${(value / total) * 100}%`, background: colors[name] }} /></div>
            <strong>{value}</strong>
          </div>
        )
      })}
    </div>
  )
}

function Dashboard({ onOpenLeads }) {
  const [analytics, setAnalytics] = useState(null)
  const [leads, setLeads] = useState([])
  const [error, setError] = useState('')

  useEffect(() => {
    Promise.all([
      api('/analytics/dashboard'),
      api('/leads?limit=6&sortBy=createdAt&sortOrder=desc'),
    ]).then(([analyticsResponse, leadResponse]) => {
      setAnalytics(analyticsResponse.data)
      setLeads(leadResponse.data)
    }).catch((requestError) => setError(requestError.message))
  }, [])

  if (error) return <div className="empty-state"><strong>Unable to load dashboard</strong><p>{error}</p></div>
  if (!analytics) return <div className="loading">Loading dashboard...</div>

  return (
    <div className="page">
      <header className="page-header">
        <div><p className="eyebrow">{TODAY_LABEL.toUpperCase()}</p><h1>Good morning, Alex</h1></div>
        <button className="primary-button" onClick={onOpenLeads}>{Icons.plus} Add lead</button>
      </header>
      <section className="stats-grid">
        <StatCard label="Total leads" value={analytics.totalLeads} change="+12.5%" tone="purple" icon={Icons.users} />
        <StatCard label="Leads this month" value={analytics.leadsLast30Days} change="+8.2%" tone="blue" icon={Icons.grid} />
        <StatCard label="Hot leads" value={analytics.byQualification?.find((item) => item._id === 'Hot')?.count || 0} change="+5.4%" tone="pink" icon={Icons.spark} />
        <StatCard label="Qualified" value={analytics.byStatus?.find((item) => item._id === 'Qualified')?.count || 0} change="+10.1%" tone="green" icon={Icons.arrow} />
      </section>
      <section className="dashboard-grid">
        <article className="panel trend-panel">
          <div className="panel-header"><div><h2>Lead activity</h2><p>New leads over the last 30 days</p></div><button className="period-button">30 days</button></div>
          <TrendChart data={analytics.trends} />
        </article>
        <article className="panel">
          <div className="panel-header"><div><h2>Qualification</h2><p>Lead quality breakdown</p></div></div>
          <QualificationBars data={analytics.byQualification} />
        </article>
      </section>
      <article className="panel recent-panel">
        <div className="panel-header"><div><h2>Recent leads</h2><p>Latest additions to your pipeline</p></div><button className="text-button" onClick={onOpenLeads}>View all {Icons.arrow}</button></div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Lead</th><th>Company</th><th>Source</th><th>Status</th><th>Score</th></tr></thead>
            <tbody>
              {leads.map((lead) => (
                <tr key={lead._id}>
                  <td><div className="lead-name"><span className="mini-avatar">{lead.name?.charAt(0)}</span><div><strong>{lead.name}</strong><small>{lead.email || lead.phone}</small></div></div></td>
                  <td>{lead.company || '-'}</td><td>{lead.source}</td>
                  <td><span className={`status status-${lead.status?.toLowerCase()}`}>{lead.status}</span></td>
                  <td><strong>{lead.score}</strong></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </article>
    </div>
  )
}

function LeadsPage() {
  const [leads, setLeads] = useState([])
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState({ name: '', phone: '', email: '', company: '', source: 'Website', notes: '' })
  const [error, setError] = useState('')

  const load = () => {
    api(`/leads?limit=100&sortBy=createdAt&sortOrder=desc${search ? `&search=${encodeURIComponent(search)}` : ''}`)
      .then((response) => setLeads(response.data))
      .catch((requestError) => setError(requestError.message))
      .finally(() => setLoading(false))
  }
  useEffect(load, [search])

  const createLead = async (event) => {
    event.preventDefault()
    setError('')
    try {
      await api('/leads', { method: 'POST', body: JSON.stringify(form) })
      setShowForm(false)
      setForm({ name: '', phone: '', email: '', company: '', source: 'Website', notes: '' })
      load()
    } catch (requestError) {
      setError(requestError.message)
    }
  }

  const qualify = async (id) => {
    try {
      await api(`/leads/${id}/qualify`, { method: 'POST', body: JSON.stringify({ provider: 'heuristic' }) })
      load()
    } catch (requestError) {
      setError(requestError.message)
    }
  }

  const removeLead = async (id) => {
    if (!window.confirm('Delete this lead?')) return
    await api(`/leads/${id}`, { method: 'DELETE' }).then(load).catch((requestError) => setError(requestError.message))
  }

  return (
    <div className="page">
      <header className="page-header"><div><p className="eyebrow">PIPELINE</p><h1>Leads</h1></div><button className="primary-button" onClick={() => setShowForm(true)}>{Icons.plus} Add lead</button></header>
      <article className="panel">
        <div className="lead-toolbar">
          <label className="search-box">{Icons.search}<input value={search} onChange={(event) => { setLoading(true); setSearch(event.target.value) }} placeholder="Search leads..." /></label>
          <span>{leads.length} leads</span>
        </div>
        {error && <div className="inline-error">{error}</div>}
        {loading ? <div className="loading">Loading leads...</div> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Lead</th><th>Company</th><th>Status</th><th>Qualification</th><th>Score</th><th>Actions</th></tr></thead>
              <tbody>
                {leads.map((lead) => (
                  <tr key={lead._id}>
                    <td><div className="lead-name"><span className="mini-avatar">{lead.name?.charAt(0)}</span><div><strong>{lead.name}</strong><small>{lead.email || lead.phone}</small></div></div></td>
                    <td>{lead.company || '-'}</td>
                    <td><span className={`status status-${lead.status?.toLowerCase()}`}>{lead.status}</span></td>
                    <td><span className={`qualification qualification-${lead.qualification?.toLowerCase()}`}>{lead.qualification}</span></td>
                    <td><strong>{lead.score}</strong></td>
                    <td><div className="row-actions"><button onClick={() => qualify(lead._id)} title="Qualify lead">{Icons.spark}</button><button className="danger" onClick={() => removeLead(lead._id)} title="Delete lead">×</button></div></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {leads.length === 0 && <div className="empty-state"><strong>No leads found</strong><p>Try another search or add your first lead.</p></div>}
          </div>
        )}
      </article>
      {showForm && (
        <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && setShowForm(false)}>
          <form className="modal" onSubmit={createLead}>
            <div className="modal-header"><div><p className="eyebrow">NEW CONTACT</p><h2>Add lead</h2></div><button type="button" onClick={() => setShowForm(false)}>×</button></div>
            <div className="form-grid">
              <label>Full name<input required value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>
              <label>Phone<input required value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} /></label>
              <label>Email<input type="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} /></label>
              <label>Company<input value={form.company} onChange={(event) => setForm({ ...form, company: event.target.value })} /></label>
              <label>Source<select value={form.source} onChange={(event) => setForm({ ...form, source: event.target.value })}><option>Website</option><option>Referral</option><option>Campaign</option><option>WhatsApp</option><option>Manual</option></select></label>
              <label>Notes<textarea value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} /></label>
            </div>
            {error && <div className="inline-error">{error}</div>}
            <div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setShowForm(false)}>Cancel</button><button className="primary-button" type="submit">Create lead</button></div>
          </form>
        </div>
      )}
    </div>
  )
}

function ConversationsPage() {
  const [conversations, setConversations] = useState([])
  const [error, setError] = useState('')
  useEffect(() => {
    api('/whatsapp/conversations?limit=50')
      .then((response) => setConversations(response.data))
      .catch((requestError) => setError(requestError.message))
  }, [])
  return (
    <div className="page">
      <header className="page-header"><div><p className="eyebrow">INBOX</p><h1>Conversations</h1></div></header>
      {error && <div className="inline-error">{error}</div>}
      <section className="conversation-grid">
        {conversations.map((conversation) => {
          const last = conversation.messages?.[conversation.messages.length - 1]
          return (
            <article className="conversation-card" key={conversation._id}>
              <div className="conversation-avatar">{conversation.customer?.name?.charAt(0) || '+'}</div>
              <div className="conversation-copy"><div><strong>{conversation.customer?.name || conversation.customer?.phone}</strong><small>{new Date(conversation.updatedAt).toLocaleDateString()}</small></div><p>{last?.text || 'No messages yet'}</p></div>
              <span className={`direction ${last?.direction}`}>{last?.direction || 'new'}</span>
            </article>
          )
        })}
        {conversations.length === 0 && !error && <div className="empty-state"><strong>No conversations yet</strong><p>WhatsApp messages will appear here.</p></div>}
      </section>
    </div>
  )
}

export default function App() {
  const [active, setActive] = useState('dashboard')
  const page = useMemo(() => {
    if (active === 'leads') return <LeadsPage />
    if (active === 'conversations') return <ConversationsPage />
    return <Dashboard onOpenLeads={() => setActive('leads')} />
  }, [active])
  return (
    <div className="app-shell">
      <Sidebar active={active} onChange={setActive} />
      <main className="main-content">{page}</main>
    </div>
  )
}
