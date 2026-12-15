import { useCallback, useEffect, useMemo, useState } from 'react'
import './App.css'

const API_KEY = import.meta.env.VITE_API_KEY || ''
const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '')

const api = async (path, options = {}) => {
  const token = localStorage.getItem('salespilot_token')
  const response = await fetch(`${API_BASE_URL}/api${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(API_KEY ? { 'x-api-key': API_KEY } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers || {}),
    },
  })
  const body = await response.json().catch(() => ({ message: 'Invalid server response' }))
  if (!response.ok) throw new Error(body.message || 'Request failed')
  return body
}

const Icon = ({ name }) => {
  const paths = {
    grid: <><rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/></>,
    users: <><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></>,
    chat: <><path d="M21 15a4 4 0 0 1-4 4H8l-5 3V7a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4z"/><path d="M8 9h8M8 13h5"/></>,
    chart: <><path d="M3 3v18h18"/><path d="m7 16 4-5 4 3 5-7"/></>,
    spark: <><path d="m12 3 1.7 5.3L19 10l-5.3 1.7L12 17l-1.7-5.3L5 10l5.3-1.7z"/><path d="m19 16 .7 2.3L22 19l-2.3.7L19 22l-.7-2.3L16 19l2.3-.7z"/></>,
    settings: <><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06-1.42 1.42-.06-.06A1.7 1.7 0 0 0 16.44 18a1.7 1.7 0 0 0-1.03 1.55V20h-2v-.45A1.7 1.7 0 0 0 12.38 18"/></>,
    search: <><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></>,
    plus: <><path d="M12 5v14M5 12h14"/></>,
    arrow: <><path d="M5 12h14M13 6l6 6-6 6"/></>,
    logout: <><path d="M10 17l5-5-5-5M15 12H3"/><path d="M15 3h5a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1h-5"/></>,
  }
  return <svg viewBox="0 0 24 24" aria-hidden="true">{paths[name]}</svg>
}

function Login({ onAuthenticated }) {
  const [mode, setMode] = useState('login')
  const [form, setForm] = useState({ name: '', email: '', password: '' })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (event) => {
    event.preventDefault()
    setBusy(true); setError('')
    try {
      const response = await api(`/auth/${mode}`, { method: 'POST', body: JSON.stringify(form) })
      localStorage.setItem('salespilot_token', response.data.token)
      localStorage.setItem('salespilot_user', JSON.stringify(response.data.user))
      onAuthenticated(response.data.user)
    } catch (requestError) { setError(requestError.message) }
    finally { setBusy(false) }
  }
  return (
    <div className="login-page">
      <section className="login-brand"><img className="login-logo" src="/salespilot-logo.png" alt="SalesPilot" /><p>One workspace for leads, conversations, and intelligent sales decisions.</p></section>
      <form className="login-card" onSubmit={submit}>
        <div className="login-lockup" aria-label="SalesPilot AI">
          <img src="/salespilot-logo.png" alt="" />
          <span>SalesPilot <strong>AI</strong></span>
        </div>
        <p className="eyebrow">{mode === 'login' ? 'WELCOME BACK' : 'CREATE ACCOUNT'}</p>
        <h2>{mode === 'login' ? 'Sign in to your account' : 'Create your workspace'}</h2>
        {mode === 'register' && <label>Full name<input required value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>}
        <label>Email address<input required type="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} /></label>
        <label>Password<input required type="password" minLength={8} value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} /></label>
        {error && <div className="inline-error">{error}</div>}
        <button className="primary-button full" disabled={busy}>{busy ? 'Please wait...' : mode === 'login' ? 'Sign in' : 'Create account'}</button>
        <button type="button" className="link-button" onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError('') }}>
          {mode === 'login' ? 'Need an account? Create one' : 'Already have an account? Sign in'}
        </button>
      </form>
    </div>
  )
}

function Sidebar({ active, onChange, user, onLogout }) {
  const nav = [
    ['dashboard', 'Overview', 'grid'],
    ['leads', 'Leads', 'users'],
    ['customers', 'Customers', 'users'],
    ['conversations', 'Conversations', 'chat'],
    ['analytics', 'Analytics', 'chart'],
    ['intelligence', 'AI Intelligence', 'spark'],
  ]
  return (
    <aside className="sidebar">
      <button className="brand" onClick={() => onChange('dashboard')}><img src="/salespilot-logo.png" alt="" /><span>SalesPilot <strong>AI</strong></span></button>
      <nav>{nav.map(([id, label, icon]) => <button key={id} className={active === id ? 'nav-item active' : 'nav-item'} onClick={() => onChange(id)}><span className="nav-icon"><Icon name={icon} /></span>{label}</button>)}</nav>
      <div className="sidebar-bottom">
        <button className="sidebar-profile" onClick={() => onChange('profile')}><img className="avatar-logo" src="/salespilot-logo.png" alt="" /><div><strong>{user?.name || 'User'}</strong><span>{user?.role || 'agent'}</span></div></button>
        <button className="logout-button" onClick={onLogout} title="Sign out"><Icon name="logout" /></button>
      </div>
    </aside>
  )
}

function Toast({ message, onClose }) {
  useEffect(() => { if (!message) return undefined; const timer = setTimeout(onClose, 3500); return () => clearTimeout(timer) }, [message, onClose])
  return message ? <div className="toast">{message}</div> : null
}

function StatCard({ label, value, detail, tone }) {
  return <article className="stat-card"><div className={`stat-icon ${tone}`}><Icon name={tone === 'pink' ? 'spark' : tone === 'green' ? 'arrow' : 'users'} /></div><strong>{value}</strong><p>{label}</p>{detail && <small>{detail}</small>}</article>
}

function Dashboard({ onNavigate }) {
  const [analytics, setAnalytics] = useState(null)
  const [leads, setLeads] = useState([])
  const [error, setError] = useState('')
  const load = useCallback(() => {
    Promise.all([api('/analytics/dashboard'), api('/leads?limit=8&sortBy=createdAt&sortOrder=desc')])
      .then(([a, l]) => { setAnalytics(a.data); setLeads(l.data) })
      .catch((requestError) => setError(requestError.message))
  }, [])
  const retry = () => { setError(''); load() }
  useEffect(() => { load() }, [load])
  if (error) return <PageError message={error} retry={retry} />
  if (!analytics) return <div className="loading">Loading dashboard...</div>
  const hot = analytics.byQualification?.find((item) => item._id === 'Hot')?.count || 0
  const lost = analytics.byStatus?.find((item) => item._id === 'Lost')?.count || 0
  return (
    <div className="page">
      <PageHeader eyebrow="SALES OVERVIEW" title="Good morning" action="Add lead" onAction={() => onNavigate('leads')} />
      <section className="stats-grid">
        <StatCard label="Total leads" value={analytics.totalLeads} detail={`${analytics.leadsLast30Days} in the last 30 days`} tone="purple" />
        <StatCard label="Qualified leads" value={analytics.qualifiedLeads} detail={`${hot} hot leads`} tone="blue" />
        <StatCard label="Converted" value={analytics.convertedLeads} detail={`${analytics.conversionRate}% conversion rate`} tone="green" />
        <StatCard label="Pipeline leads" value={Math.max(0, analytics.totalLeads - analytics.convertedLeads - lost)} detail="Open opportunities" tone="pink" />
      </section>
      <section className="ai-insight-strip">
        <div className="ai-icon"><Icon name="spark" /></div>
        <div>
          <span>SalesPilot intelligence</span>
          <strong>
            {analytics.totalLeads === 0
              ? 'Add your first lead to generate a real pipeline insight.'
              : `${hot} hot lead${hot === 1 ? '' : 's'} identified across ${analytics.totalLeads} total lead${analytics.totalLeads === 1 ? '' : 's'}. Review the highest-priority opportunities next.`}
          </strong>
        </div>
        <button className="lime-button" onClick={() => onNavigate('intelligence')}>Open intelligence <Icon name="arrow" /></button>
      </section>
      <section className="dashboard-grid">
        <article className="panel chart-panel"><PanelHeader title="Lead activity" subtitle="Daily additions over the last 30 days" /><TrendChart data={analytics.trends || []} /></article>
        <article className="panel"><PanelHeader title="Qualification" subtitle="Actual lead distribution" /><DistributionList data={analytics.byQualification || []} colors={{ Hot: '#ef4e67', Warm: '#f5a43b', Cold: '#7b72ec' }} /></article>
      </section>
      <article className="panel recent-panel"><PanelHeader title="Recent leads" subtitle="Latest CRM activity" action="View all" onAction={() => onNavigate('leads')} /><LeadTable leads={leads} onOpen={(lead) => onNavigate('lead-detail', lead)} /></article>
    </div>
  )
}

function PageHeader({ eyebrow, title, action, onAction }) {
  return <header className="page-header"><div><p className="eyebrow">{eyebrow}</p><h1>{title}</h1></div>{action && <button className="primary-button" onClick={onAction}><Icon name="plus" />{action}</button>}</header>
}
function PanelHeader({ title, subtitle, action, onAction }) {
  return <div className="panel-header"><div><h2>{title}</h2><p>{subtitle}</p></div>{action && <button className="text-button" onClick={onAction}>{action}<Icon name="arrow" /></button>}</div>
}
function PageError({ message, retry }) {
  return <div className="page"><div className="empty-state error-state"><strong>Unable to load data</strong><p>{message}</p>{retry && <button className="secondary-button" onClick={retry}>Retry</button>}</div></div>
}

function TrendChart({ data }) {
  const values = data.map((item) => item.count)
  const max = Math.max(...values, 1)
  const width = 600, height = 180
  const points = values.map((value, index) => `${values.length === 1 ? width / 2 : (index / (values.length - 1)) * width},${height - (value / max) * 155}`).join(' ')
  const labelIndices = data.length <= 7
    ? data.map((_, index) => index)
    : Array.from({ length: 7 }, (_, index) => Math.round((index * (data.length - 1)) / 6))
  return <div className="trend-chart"><svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none"><line x1="0" x2={width} y1="40" y2="40" /><line x1="0" x2={width} y1="100" y2="100" /><line x1="0" x2={width} y1="160" y2="160" />{values.length > 0 && <polyline points={points} />}</svg><div className="chart-labels">{labelIndices.map((index) => <span key={data[index]._id}>{data[index]._id?.slice(5)}</span>)}</div></div>
}
function DistributionList({ data, colors }) {
  const entries = Object.keys(colors)
  const total = data.reduce((sum, item) => sum + item.count, 0) || 1
  return <div className="qualification-list">{entries.map((name) => { const value = data.find((item) => item._id === name)?.count || 0; return <div className="qualification-row" key={name}><div><span style={{ background: colors[name] }} />{name}</div><div className="bar-track"><span style={{ width: `${(value / total) * 100}%`, background: colors[name] }} /></div><strong>{value}</strong></div> })}</div>
}

function LeadTable({ leads, onOpen, onQualify, onDelete }) {
  return <div className="table-wrap"><table><thead><tr><th>Lead</th><th>Company</th><th>Status</th><th>Qualification</th><th>Score</th><th>Actions</th></tr></thead><tbody>{leads.map((lead) => <tr key={lead._id}><td><button className="lead-name-button" onClick={() => onOpen?.(lead)}><span className="mini-avatar">{lead.name?.charAt(0)}</span><span><strong>{lead.name}</strong><small>{lead.email || lead.phone}</small></span></button></td><td>{lead.company || '-'}</td><td><span className={`status status-${lead.status?.toLowerCase()}`}>{lead.status}</span></td><td><span className={`qualification qualification-${lead.qualification?.toLowerCase()}`}>{lead.qualification}</span></td><td><strong>{lead.score}</strong></td><td>{(onQualify || onDelete) && <div className="row-actions">{onQualify && <button onClick={() => onQualify(lead._id)} title="Analyze lead"><Icon name="spark" /></button>}{onDelete && <button className="danger" onClick={() => onDelete(lead._id)} title="Delete lead">×</button>}</div>}</td></tr>)}</tbody></table>{leads.length === 0 && <div className="empty-state"><strong>No leads found</strong><p>Create a lead or adjust your filters.</p></div>}</div>
}

function LeadsPage({ notify }) {
  const [leads, setLeads] = useState([])
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('')
  const [qualification, setQualification] = useState('')
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [selected, setSelected] = useState(null)
  const [form, setForm] = useState({ name: '', phone: '', email: '', company: '', source: 'Website', status: 'New', notes: '' })
  const [error, setError] = useState('')
  const load = useCallback(() => {
    const params = new URLSearchParams({ limit: '100', sortBy: 'createdAt', sortOrder: 'desc' })
    if (search) params.set('search', search)
    if (status) params.set('status', status)
    if (qualification) params.set('qualification', qualification)
    api(`/leads?${params}`).then((response) => setLeads(response.data)).catch((requestError) => setError(requestError.message)).finally(() => setLoading(false))
  }, [search, status, qualification])
  useEffect(() => { load() }, [load])
  const save = async (event) => {
    event.preventDefault(); setError('')
    try {
      await api(selected ? `/leads/${selected._id}` : '/leads', { method: selected ? 'PUT' : 'POST', body: JSON.stringify(form) })
      notify(selected ? 'Lead updated' : 'Lead created')
      setShowForm(false); setSelected(null); setForm({ name: '', phone: '', email: '', company: '', source: 'Website', status: 'New', notes: '' }); load()
    } catch (requestError) { setError(requestError.message) }
  }
  const edit = (lead) => { setSelected(lead); setForm({ name: lead.name || '', phone: lead.phone || '', email: lead.email || '', company: lead.company || '', source: lead.source || 'Website', status: lead.status || 'New', notes: lead.notes || '' }); setShowForm(true) }
  const remove = async (id) => { if (!window.confirm('Delete this lead?')) return; try { await api(`/leads/${id}`, { method: 'DELETE' }); notify('Lead deleted'); load() } catch (requestError) { setError(requestError.message) } }
  const qualify = async (id) => { try { await api(`/leads/${id}/qualify`, { method: 'POST', body: JSON.stringify({}) }); notify('Lead analyzed'); load() } catch (requestError) { setError(requestError.message) } }
  return <div className="page"><PageHeader eyebrow="PIPELINE" title="Leads" action="Add lead" onAction={() => { setSelected(null); setShowForm(true) }} /><article className="panel"><div className="lead-toolbar"><label className="search-box"><Icon name="search" /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search leads..." /></label><div className="filters"><select value={status} onChange={(event) => setStatus(event.target.value)}><option value="">All statuses</option>{['New','Contacted','Qualified','Converted','Lost'].map((item) => <option key={item}>{item}</option>)}</select><select value={qualification} onChange={(event) => setQualification(event.target.value)}><option value="">All qualifications</option>{['Cold','Warm','Hot'].map((item) => <option key={item}>{item}</option>)}</select></div></div>{error && <div className="inline-error">{error}</div>}{loading ? <div className="loading">Loading leads...</div> : <LeadTable leads={leads} onOpen={edit} onQualify={qualify} onDelete={remove} />}</article>{showForm && <Modal title={selected ? 'Edit lead' : 'Add lead'} onClose={() => setShowForm(false)}><form onSubmit={save} className="form-grid"><label>Full name<input required value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></label><label>Phone<input required value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} /></label><label>Email<input type="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} /></label><label>Company<input value={form.company} onChange={(event) => setForm({ ...form, company: event.target.value })} /></label><label>Source<select value={form.source} onChange={(event) => setForm({ ...form, source: event.target.value })}><option>Website</option><option>Referral</option><option>Campaign</option><option>WhatsApp</option><option>Inbound Call</option></select></label><label>Status<select value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value })}>{['New','Contacted','Qualified','Converted','Lost'].map((item) => <option key={item}>{item}</option>)}</select></label><label className="full-field">Notes<textarea value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} /></label>{error && <div className="inline-error full-field">{error}</div>}<div className="modal-actions full-field"><button type="button" className="secondary-button" onClick={() => setShowForm(false)}>Cancel</button><button className="primary-button" type="submit">{selected ? 'Save changes' : 'Create lead'}</button></div></form></Modal>}</div>
}

function Modal({ title, onClose, children }) {
  return <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}><section className="modal"><div className="modal-header"><div><p className="eyebrow">CRM</p><h2>{title}</h2></div><button type="button" onClick={onClose}>×</button></div>{children}</section></div>
}

function CustomersPage({ notify }) {
  const [customers, setCustomers] = useState([])
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [editing, setEditing] = useState(null)
  const [form, setForm] = useState({ name: '', phone: '' })
  const [error, setError] = useState('')
  const load = useCallback(() => {
    api(`/customers?limit=100${search ? `&search=${encodeURIComponent(search)}` : ''}`).then((response) => setCustomers(response.data)).catch((requestError) => setError(requestError.message)).finally(() => setLoading(false))
  }, [search])
  useEffect(() => { load() }, [load])
  const save = async (event) => {
    event.preventDefault()
    try {
      await api(editing ? `/customers/${editing._id}` : '/customers', { method: editing ? 'PUT' : 'POST', body: JSON.stringify(form) })
      notify(editing ? 'Customer updated' : 'Customer created')
      setShowForm(false); setEditing(null); setForm({ name: '', phone: '' }); load()
    } catch (requestError) { setError(requestError.message) }
  }
  const remove = async (id) => {
    if (!window.confirm('Delete this customer?')) return
    try { await api(`/customers/${id}`, { method: 'DELETE' }); notify('Customer deleted'); load() } catch (requestError) { setError(requestError.message) }
  }
  return <div className="page"><PageHeader eyebrow="CONTACTS" title="Customers" action="Add customer" onAction={() => { setEditing(null); setForm({ name: '', phone: '' }); setShowForm(true) }} /><article className="panel"><div className="lead-toolbar"><label className="search-box"><Icon name="search" /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search customers..." /></label><span>{customers.length} customers</span></div>{error && <div className="inline-error">{error}</div>}{loading ? <div className="loading">Loading customers...</div> : <div className="table-wrap"><table><thead><tr><th>Customer</th><th>Phone</th><th>Linked lead</th><th>Updated</th><th>Actions</th></tr></thead><tbody>{customers.map((customer) => <tr key={customer._id}><td><div className="lead-name"><span className="mini-avatar">{customer.name?.charAt(0) || '?'}</span><div><strong>{customer.name || 'Unnamed customer'}</strong></div></div></td><td>{customer.phone}</td><td>{customer.lead?.name || '-'}</td><td>{new Date(customer.updatedAt).toLocaleDateString()}</td><td><div className="row-actions"><button onClick={() => { setEditing(customer); setForm({ name: customer.name || '', phone: customer.phone || '' }); setShowForm(true) }}>Edit</button><button className="danger" onClick={() => remove(customer._id)}>×</button></div></td></tr>)}</tbody></table>{customers.length === 0 && <div className="empty-state"><strong>No customers found</strong><p>Add a customer or try another search.</p></div>}</div>}</article>{showForm && <Modal title={editing ? 'Edit customer' : 'Add customer'} onClose={() => setShowForm(false)}><form onSubmit={save} className="form-grid"><label>Full name<input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></label><label>Phone<input required value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} /></label>{error && <div className="inline-error full-field">{error}</div>}<div className="modal-actions full-field"><button type="button" className="secondary-button" onClick={() => setShowForm(false)}>Cancel</button><button className="primary-button" type="submit">Save customer</button></div></form></Modal>}</div>
}

function ConversationsPage({ notify }) {
  const [conversations, setConversations] = useState([])
  const [selected, setSelected] = useState(null)
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const load = useCallback(() => api('/whatsapp/conversations?limit=100').then((response) => setConversations(response.data)).catch((requestError) => setError(requestError.message)), [])
  useEffect(() => { load() }, [load])
  const send = async (event) => {
    event.preventDefault()
    if (!selected || !text.trim()) return
    try {
      await api('/whatsapp/send', { method: 'POST', body: JSON.stringify({ to: selected.customer?.phone, text: text.trim(), customerId: selected.customer?._id, conversationId: selected._id }) })
      const refreshed = await api(`/whatsapp/conversations/${selected._id}`)
      setSelected(refreshed.data)
      setText(''); notify('Message sent'); load()
    } catch (requestError) { setError(requestError.message) }
  }
  const updateStatus = async (status) => {
    try { await api(`/whatsapp/conversations/${selected._id}`, { method: 'PUT', body: JSON.stringify({ status }) }); setSelected({ ...selected, status }); notify('Conversation updated'); load() } catch (requestError) { setError(requestError.message) }
  }
  return <div className="page"><PageHeader eyebrow="COMMUNICATION" title="Conversations" /><div className="conversation-layout"><aside className="conversation-list panel">{conversations.map((conversation) => { const last = conversation.messages?.at(-1); return <button key={conversation._id} className={selected?._id === conversation._id ? 'conversation-row active' : 'conversation-row'} onClick={() => setSelected(conversation)}><span className="conversation-avatar">{conversation.customer?.name?.charAt(0) || '+'}</span><span><strong>{conversation.customer?.name || conversation.customer?.phone}</strong><small>{last?.text || 'No messages yet'}</small></span></button> })}{conversations.length === 0 && <div className="empty-state"><strong>No conversations</strong><p>Incoming webhook messages will appear here.</p></div>}</aside><section className="conversation-detail panel">{selected ? <><div className="conversation-detail-header"><div><strong>{selected.customer?.name || selected.customer?.phone}</strong><p>{selected.customer?.phone}</p></div><select value={selected.status || 'active'} onChange={(event) => updateStatus(event.target.value)}><option>active</option><option>pending</option><option>closed</option></select></div><div className="message-list">{selected.messages?.map((message, index) => <div key={`${message.externalId || index}`} className={`message ${message.direction}`}><p>{message.text}</p><small>{message.status} · {message.createdAt ? new Date(message.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}</small></div>)}</div><form className="message-form" onSubmit={send}><input value={text} onChange={(event) => setText(event.target.value)} placeholder="Write a message..." /><button className="primary-button" type="submit">Send</button></form></> : <div className="empty-state"><strong>Select a conversation</strong><p>Choose a conversation to view message history.</p></div>}</section></div>{error && <div className="inline-error">{error}</div>}</div>
}

function IntelligencePage({ notify }) {
  const [leads, setLeads] = useState([])
  const [selectedId, setSelectedId] = useState('')
  const [intelligence, setIntelligence] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { api('/leads?limit=100&sortBy=score&sortOrder=desc').then((response) => setLeads(response.data)).catch((requestError) => setError(requestError.message)) }, [])
  const analyze = async () => {
    if (!selectedId) return
    setLoading(true); setError(''); setIntelligence(null)
    try { const response = await api(`/leads/${selectedId}/intelligence`); setIntelligence(response.data); notify('Lead analysis complete') } catch (requestError) { setError(requestError.message) } finally { setLoading(false) }
  }
  return <div className="page"><PageHeader eyebrow="LEAD INTELLIGENCE" title="Lead analysis" /><article className="panel intelligence-panel"><div className="intelligence-controls"><label>Select lead<select value={selectedId} onChange={(event) => setSelectedId(event.target.value)}><option value="">Choose a lead</option>{leads.map((lead) => <option key={lead._id} value={lead._id}>{lead.name} — {lead.company || 'No company'}</option>)}</select></label><button className="primary-button" onClick={analyze} disabled={!selectedId || loading}><Icon name="spark" />{loading ? 'Analyzing...' : 'Analyze lead'}</button></div>{error && <div className="inline-error">{error}</div>}{intelligence ? <div className="intelligence-result"><div className="score-ring"><strong>{intelligence.score}</strong><span>{intelligence.qualification}</span></div><div className="intelligence-copy"><p>Analysis by {intelligence.provider}</p><h2>Executive summary</h2><p>{intelligence.summary}</p><h3>Recommended actions</h3><ul>{intelligence.recommendedActions?.length ? intelligence.recommendedActions.map((item) => <li key={item}>{item}</li>) : <li>No provider recommendations were returned.</li>}</ul><h3>Reasons</h3><ul>{intelligence.reasons?.length ? intelligence.reasons.map((item) => <li key={item}>{item}</li>) : <li>No detailed reasons were returned.</li>}</ul></div></div> : <div className="empty-state"><strong>Ready for analysis</strong><p>Select a lead and run the configured scoring provider.</p></div>}</article></div>
}

function AnalyticsPage() {
  const [analytics, setAnalytics] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => { api('/analytics/dashboard').then((response) => setAnalytics(response.data)).catch((requestError) => setError(requestError.message)) }, [])
  if (error) return <PageError message={error} />
  if (!analytics) return <div className="loading">Loading analytics...</div>
  return <div className="page"><PageHeader eyebrow="REPORTS" title="Analytics" /><section className="stats-grid"><StatCard label="Total leads" value={analytics.totalLeads} tone="purple" /><StatCard label="Qualified leads" value={analytics.qualifiedLeads} tone="blue" /><StatCard label="Converted leads" value={analytics.convertedLeads} tone="green" /><StatCard label="Conversion rate" value={`${analytics.conversionRate}%`} tone="pink" /></section><section className="dashboard-grid"><article className="panel chart-panel"><PanelHeader title="Lead trend" subtitle="Last 30 days" /><TrendChart data={analytics.trends || []} /></article><article className="panel"><PanelHeader title="Status distribution" subtitle="Current pipeline" /><DistributionList data={analytics.byStatus || []} colors={{ New:'#7b72ec',Contacted:'#4c82c8',Qualified:'#4e9c75',Converted:'#d7a53b',Lost:'#ef4e67' }} /></article></section><section className="dashboard-grid"><article className="panel"><PanelHeader title="Lead sources" subtitle="Actual acquisition sources" /><DistributionList data={analytics.bySource || []} colors={Object.fromEntries((analytics.bySource || []).map((item, index) => [item._id || 'Unknown', ['#6558d9','#4c82c8','#4e9c75','#ef4e67','#f5a43b'][index % 5]]))} /></article><article className="panel"><PanelHeader title="Qualification" subtitle="Actual quality distribution" /><DistributionList data={analytics.byQualification || []} colors={{ Hot:'#ef4e67',Warm:'#f5a43b',Cold:'#7b72ec' }} /></article></section></div>
}

function SettingsPage({ user, notify }) {
  const [profile, setProfile] = useState({ name: user?.name || '' })
  const [error, setError] = useState('')
  const submitProfile = async (event) => {
    event.preventDefault()
    try { const response = await api('/auth/me', { method: 'PUT', body: JSON.stringify(profile) }); const updated = { ...user, name: response.data.name }; localStorage.setItem('salespilot_user', JSON.stringify(updated)); notify('Profile updated'); window.location.reload() } catch (requestError) { setError(requestError.message) }
  }
  return <div className="page"><section className="settings-grid"><article className="panel settings-card"><PanelHeader title="Profile" subtitle="Account information" /><form className="settings-form" onSubmit={submitProfile}><label>Full name<input value={profile.name} onChange={(event) => setProfile({ name: event.target.value })} /></label><label>Email<input value={user?.email || ''} disabled /></label>{error && <div className="inline-error">{error}</div>}<button className="primary-button" type="submit">Save profile</button></form></article><article className="panel settings-card"><PanelHeader title="WhatsApp integration" subtitle="Server configuration status" /><div className="integration-status"><span className="status-dot" /><div><strong>Webhook endpoint</strong><p>Configure <code>WHATSAPP_WEBHOOK_VERIFY_TOKEN</code>, <code>WHATSAPP_API_URL</code>, and optional <code>WHATSAPP_APP_SECRET</code> in the backend environment.</p></div></div><a className="secondary-button" href={`${API_BASE_URL}/api/health`} target="_blank" rel="noreferrer">Check API health</a></article></section></div>
}

function ProfilePage({ user, notify }) {
  return <SettingsPage user={user} notify={notify} />
}

export default function App() {
  const storedUser = useMemo(() => {
    try { return JSON.parse(localStorage.getItem('salespilot_user') || 'null') } catch { return null }
  }, [])
  const [user, setUser] = useState(storedUser)
  const [tokenState, setTokenState] = useState(localStorage.getItem('salespilot_token'))
  const [active, setActive] = useState('dashboard')
  const [toast, setToast] = useState('')
  const notify = (message) => setToast(message)
  const navigate = (page) => { setActive(page); window.scrollTo({ top: 0, behavior: 'smooth' }) }
  const logout = () => { localStorage.removeItem('salespilot_token'); localStorage.removeItem('salespilot_user'); setUser(null); setTokenState(null); setActive('dashboard') }
  if (!user || !tokenState) return <><Login onAuthenticated={(authenticatedUser) => { setUser(authenticatedUser); setTokenState(localStorage.getItem('salespilot_token')) }} /><Toast message={toast} onClose={() => setToast('')} /></>
  let page
  if (active === 'leads') page = <LeadsPage notify={notify} />
  else if (active === 'customers') page = <CustomersPage notify={notify} />
  else if (active === 'conversations') page = <ConversationsPage notify={notify} />
  else if (active === 'intelligence') page = <IntelligencePage notify={notify} />
  else if (active === 'analytics') page = <AnalyticsPage />
  else if (active === 'settings' || active === 'profile') page = <ProfilePage user={user} notify={notify} />
  else page = <Dashboard onNavigate={navigate} />
  return <div className="app-shell"><Sidebar active={active} onChange={navigate} user={user} onLogout={logout} /><main className="main-content">{page}</main><Toast message={toast} onClose={() => setToast('')} /></div>
}
