import { useCallback, useEffect, useMemo, useState } from 'react'
import { clearAuthStorage, getAuthToken, getAuthUser, saveAuthSession, saveAuthUser } from './authStorage.js'
import { isValidWhatsAppNumber, normalizeWhatsAppNumber } from './phoneNumber.js'
import './App.css'

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '')
const roleLabels = {
  super_admin: 'Super Admin',
  admin: 'Company Admin',
  company_admin: 'Company Admin',
  manager: 'Sales Manager',
  sales_manager: 'Sales Manager',
  agent: 'Sales Executive',
  sales_executive: 'Sales Executive',
  normal_user: 'Normal User',
}
const getRoleLabel = (role) => roleLabels[role] || role || 'Sales Executive'

const getCsrfToken = () => {
  const cookieNames = window.location.protocol === 'https:'
    ? ['__Host-csrf_token=', 'csrf_token=']
    : ['csrf_token=', '__Host-csrf_token=']
  const cookie = document.cookie
    .split('; ')
    .find((item) => cookieNames.some((name) => item.startsWith(name)))
  if (!cookie) return ''
  const cookieName = cookieNames.find((name) => cookie.startsWith(name))
  return decodeURIComponent(cookie.slice(cookieName.length))
}

const buildRequestHeaders = (options, token, csrfToken) => ({
  'Content-Type': 'application/json',
  ...(token ? { Authorization: `Bearer ${token}` } : {}),
  ...(csrfToken && !['GET', 'HEAD', 'OPTIONS'].includes((options.method || 'GET').toUpperCase())
    ? { 'X-CSRF-Token': csrfToken }
    : {}),
  ...(options.headers || {}),
})

let refreshRequest
const authPathsWithoutRefresh = [
  '/auth/login',
  '/auth/register',
  '/auth/company-register',
  '/auth/forgot-password',
  '/auth/reset-password',
  '/auth/refresh',
  '/auth/migrate-session',
]
const skipsSessionExpiryEvent = authPathsWithoutRefresh

const api = async (path, options = {}) => {
  const token = getAuthToken()
  const csrfToken = getCsrfToken()
  let response
  try {
    response = await fetch(`${API_BASE_URL}/api${path}`, {
      ...options,
      credentials: options.credentials || 'include',
      headers: buildRequestHeaders(options, token, csrfToken),
    })
  } catch (requestError) {
    if (requestError instanceof TypeError) {
      throw new Error(import.meta.env.DEV
        ? 'Cannot reach the API. Start the backend server on port 5001 and try again.'
        : 'Cannot connect to the server. Check your connection and try again.')
    }
    throw requestError
  }

  const skipRefresh = authPathsWithoutRefresh.some((authPath) => path.startsWith(authPath))
  if (response.status === 401 && !skipRefresh) {
    try {
      if (csrfToken && !refreshRequest) {
        const refreshHeaders = { 'Content-Type': 'application/json' }
        refreshHeaders['X-CSRF-Token'] = csrfToken
        refreshRequest = fetch(`${API_BASE_URL}/api/auth/refresh`, {
          method: 'POST',
          credentials: 'include',
          headers: refreshHeaders,
        }).then((refreshed) => refreshed.ok)
          .finally(() => { refreshRequest = null })
      }
      if (refreshRequest && await refreshRequest) {
        const refreshedCsrfToken = getCsrfToken()
        response = await fetch(`${API_BASE_URL}/api${path}`, {
          ...options,
          credentials: options.credentials || 'include',
          headers: buildRequestHeaders(options, token, refreshedCsrfToken),
        })
      }
    } catch (requestError) {
      if (!(requestError instanceof TypeError)) throw requestError
    }
  }

  const contentType = response.headers.get('content-type') || ''
  if (!contentType.includes('application/json')) {
    if (import.meta.env.DEV && response.status >= 500) {
      throw new Error('The backend is not responding. Start the backend server on port 5001 and try again.')
    }
    throw new Error(`The server returned an unexpected response (${response.status}).`)
  }

  let body
  try {
    body = await response.json()
  } catch {
    throw new Error('The server returned invalid JSON. Please try again.')
  }
  if (!response.ok) {
    const skipExpiryEvent = skipsSessionExpiryEvent.some((authPath) => path.startsWith(authPath))
    const emptyBootstrap = path === '/auth/me' && !token && !csrfToken
    if (response.status === 401 && !skipExpiryEvent && !emptyBootstrap) {
      clearAuthStorage()
      window.dispatchEvent(new Event('dealpulse:session-expired'))
    }
    throw new Error(body.message || 'Request failed')
  }
  return body
}

const Icon = ({ name }) => {
  const paths = {
    grid: <><rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/></>,
    users: <><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></>,
    chat: <><path d="M21 15a4 4 0 0 1-4 4H8l-5 3V7a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4z"/><path d="M8 9h8M8 13h5"/></>,
    chart: <><path d="M3 3v18h18"/><path d="m7 16 4-5 4 3 5-7"/></>,
    calendar: <><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/><path d="M8 14h.01M12 14h.01M16 14h.01M8 17h.01M12 17h.01"/></>,
    spark: <><path d="m12 3 1.7 5.3L19 10l-5.3 1.7L12 17l-1.7-5.3L5 10l5.3-1.7z"/><path d="m19 16 .7 2.3L22 19l-2.3.7L19 22l-.7-2.3L16 19l2.3-.7z"/></>,
    settings: <><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06-1.42 1.42-.06-.06A1.7 1.7 0 0 0 16.44 18a1.7 1.7 0 0 0-1.03 1.55V20h-2v-.45A1.7 1.7 0 0 0 12.38 18"/></>,
    search: <><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></>,
    plus: <><path d="M12 5v14M5 12h14"/></>,
    arrow: <><path d="M5 12h14M13 6l6 6-6 6"/></>,
    logout: <><path d="M10 17l5-5-5-5M15 12H3"/><path d="M15 3h5a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1h-5"/></>,
  }
  return <svg viewBox="0 0 24 24" aria-hidden="true">{paths[name]}</svg>
}

function Login({ onAuthenticated, sessionMessage }) {
  const resetToken = new URLSearchParams(window.location.search).get('resetToken')
  const inviteToken = new URLSearchParams(window.location.search).get('inviteToken')
  const initialMode = resetToken
    ? 'reset'
    : inviteToken
      ? 'invite'
      : window.location.pathname === '/company-register'
        ? 'company-register'
        : window.location.pathname === '/register'
          ? 'register'
          : 'login'
  const [mode, setMode] = useState(initialMode)
  const [form, setForm] = useState({
    name: '',
    companyName: '',
    email: '',
    businessEmail: '',
    password: '',
    industry: '',
    website: '',
    phone: '',
    country: '',
  })
  const [error, setError] = useState(sessionMessage || '')
  const [busy, setBusy] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const [success, setSuccess] = useState('')
  const [pendingCompanyName, setPendingCompanyName] = useState('')
  const switchMode = (nextMode, path) => {
    window.history.pushState({}, '', path)
    setMode(nextMode)
    setError('')
    setSuccess('')
    setShowPassword(false)
  }
  const submit = async (event) => {
    event.preventDefault()
    setBusy(true); setError(''); setSuccess('')
    try {
      if (mode === 'forgot') {
        const response = await api('/auth/forgot-password', { method: 'POST', body: JSON.stringify({ email: form.email }) })
        setError('')
        setSuccess(response.message)
        setForm({ ...form, password: '' })
      } else if (mode === 'reset') {
        await api('/auth/reset-password', { method: 'POST', body: JSON.stringify({ token: resetToken, password: form.password }) })
        window.history.replaceState({}, '', window.location.pathname)
        setMode('login')
        setForm({ ...form, password: '' })
        setSuccess('Password reset successfully. Sign in with your new password.')
      } else if (mode === 'invite') {
        await api('/team/invitations/accept', { method: 'POST', body: JSON.stringify({ token: inviteToken, name: form.name, password: form.password }) })
        window.history.replaceState({}, '', window.location.pathname)
        setMode('login')
        setForm({ ...form, name: '', password: '' })
        setSuccess('Invitation accepted. Sign in to your workspace.')
      } else if (mode === 'company-register') {
        const response = await api('/auth/company-register', {
          method: 'POST',
          body: JSON.stringify(form),
        })
        setPendingCompanyName(response.data.companyName)
        setMode('company-pending')
        setForm({
          name: '',
          companyName: '',
          email: '',
          businessEmail: '',
          password: '',
          industry: '',
          website: '',
          phone: '',
          country: '',
        })
      } else {
        const response = await api(mode === 'register' ? '/auth/register' : '/auth/login', {
          method: 'POST',
          body: JSON.stringify(mode === 'register'
            ? { name: form.name, email: form.email, password: form.password }
            : { email: form.email, password: form.password }),
        })
        window.history.replaceState({}, '', '/')
        saveAuthSession(response.data.token, response.data.user)
        onAuthenticated(response.data.user)
      }
    } catch (requestError) { setError(requestError.message) }
    finally { setBusy(false) }
  }
  return (
    <div className="login-page">
      <section className="login-brand">
        <a className="login-brand-mark" href="/" aria-label="Dealpulse home">
          <img src="/dealpulse-logo.png" alt="" />
          <span>𝐃𝐞𝐚𝐥𝐩𝐮𝐥𝐬𝐞</span>
        </a>
        <div className="login-brand-content">
          <div className="login-kicker"><span /> BUILT FOR THE WAY YOU SELL</div>
          <h1>Good sales<br />starts with a<br /><em>real conversation.</em></h1>
          <p>Keep every lead, follow-up, and customer moment in one clear place. So your next step always feels obvious.</p>
        </div>
        <div className="login-brand-footer"><span>LESS CHASING. MORE CLOSING.</span><span>MADE FOR PEOPLE, NOT PIPELINES.</span></div>
      </section>
      <section className="login-side">
        {mode === 'company-pending'
          ? <div className="login-card company-pending-card">
            <div className="login-form-heading">
              <p className="eyebrow">APPLICATION SUBMITTED</p>
              <h2>Awaiting approval.</h2>
              <p><strong>{pendingCompanyName}</strong> is pending review by the HeadPlus platform team. A workspace and Company Admin access will be created only after approval.</p>
            </div>
            <button type="button" className="login-submit" onClick={() => { window.history.replaceState({}, '', '/'); setMode('login'); setSuccess('') }}>Return to sign in<span aria-hidden="true">→</span></button>
          </div>
          : <form className={`login-card ${mode === 'company-register' ? 'company-registration-card' : ''}`} onSubmit={submit}>
          <div className="login-form-heading">
            <p className="eyebrow">{mode === 'login' ? 'YOUR WORKSPACE' : mode === 'forgot' ? 'ACCOUNT RECOVERY' : mode === 'reset' ? 'PASSWORD RESET' : mode === 'invite' ? 'TEAM INVITATION' : mode === 'company-register' ? 'COMPANY APPLICATION' : 'PERSONAL ACCOUNT'}</p>
            <h2>{mode === 'login' ? 'Welcome back.' : mode === 'forgot' ? 'Reset your password.' : mode === 'reset' ? 'Choose a new password.' : mode === 'invite' ? 'Join your team.' : mode === 'company-register' ? 'Request a company workspace.' : "Let's get you set up."}</h2>
            <p>{mode === 'login' ? 'Pick up right where your team left off.' : mode === 'forgot' ? 'Enter your email and we’ll send reset instructions if the account exists.' : mode === 'reset' ? 'Use at least 8 characters for your new password.' : mode === 'invite' ? 'Create your account to accept the workspace invitation.' : mode === 'company-register' ? 'Company workspaces are activated after platform review.' : 'Create an account to discover approved company workspaces.'}</p>
          </div>
          {(mode === 'register' || mode === 'company-register' || mode === 'invite') && <label className="login-field">Full name<input autoComplete="name" required value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="Your name" /></label>}
          {mode === 'company-register' && <>
            <label className="login-field">Company name<input autoComplete="organization" required value={form.companyName} onChange={(event) => setForm({ ...form, companyName: event.target.value })} placeholder="Your company" /></label>
            <label className="login-field">Business email<input required type="email" value={form.businessEmail} onChange={(event) => setForm({ ...form, businessEmail: event.target.value })} placeholder="contact@company.com" /></label>
            <label className="login-field">Industry<input required value={form.industry} onChange={(event) => setForm({ ...form, industry: event.target.value })} placeholder="e.g. Professional services" /></label>
            <label className="login-field">Country<input required autoComplete="country-name" value={form.country} onChange={(event) => setForm({ ...form, country: event.target.value })} placeholder="Country" /></label>
            <label className="login-field">Website (optional)<input type="url" value={form.website} onChange={(event) => setForm({ ...form, website: event.target.value })} placeholder="https://company.com" /></label>
            <label className="login-field">Business phone (optional)<input type="tel" value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} placeholder="+1 555 0100" /></label>
          </>}
          {mode !== 'reset' && mode !== 'invite' && <label className="login-field">Email address
<input autoComplete="email" required type="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} placeholder="you@company.com" /></label>}
          {mode !== 'forgot' && <label className="login-field">Password
            <span className="login-password-wrap">
              <input autoComplete={mode === 'login' ? 'current-password' : 'new-password'} required type={showPassword ? 'text' : 'password'} minLength={8} value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} placeholder="At least 8 characters" />
              <button className="password-toggle" type="button" onClick={() => setShowPassword(!showPassword)} aria-label={showPassword ? 'Hide password' : 'Show password'}>{showPassword ? 'Hide' : 'Show'}</button>
            </span>
          </label>}
          {error && <div className="login-error" role="alert">{error}</div>}
          {success && <div className="login-success" role="status">{success}</div>}
          <button className="login-submit" disabled={busy}>{busy ? 'Please wait...' : mode === 'login' ? 'Sign in to HeadPlus' : mode === 'forgot' ? 'Send reset instructions' : mode === 'reset' ? 'Reset password' : mode === 'invite' ? 'Accept invitation' : mode === 'company-register' ? 'Submit company request' : 'Create user account'}<span aria-hidden="true">→</span></button>
          <div className="login-switch">
            {mode === 'login' && <button type="button" className="link-button" onClick={() => { setMode('forgot'); setError(''); setSuccess(''); setShowPassword(false) }}>Forgot password?</button>}
            {mode === 'login'
              ? <><span>New to HeadPlus?</span><button type="button" className="link-button" onClick={() => switchMode('register', '/register')}>Create a user account</button><button type="button" className="link-button" onClick={() => switchMode('company-register', '/company-register')}>Register a company</button></>
              : <><span>{mode === 'forgot' || mode === 'reset' ? 'Remembered your password?' : 'Already have an account?'}</span><button type="button" className="link-button" onClick={() => switchMode('login', '/')}>Sign in</button>{mode === 'register' && <button type="button" className="link-button" onClick={() => switchMode('company-register', '/company-register')}>Register a company</button>}</>}
          </div>
        </form>}
        <div className="login-side-footer"><span className="login-secure-mark">✓</span> Your workspace, your team, your next big win.</div>
      </section>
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
    ['follow-ups', 'Follow-ups', 'calendar'],
    ['intelligence', 'AI Intelligence', 'spark'],
  ]
  if (['admin', 'company_admin', 'manager', 'sales_manager'].includes(user?.role)) {
    nav.push(['team', 'Team Management', 'users'])
  }
  nav.push(['profile', 'Settings', 'settings'])
  return (
    <aside className="sidebar">
      <button className="brand" onClick={() => onChange('dashboard')}><img src="/dealpulse-logo.png" alt="" /><span>Dealpulse</span></button>
      <nav aria-label="Workspace navigation">{nav.map(([id, label, icon]) => <button key={id} type="button" title={label} aria-label={label} aria-current={active === id ? 'page' : undefined} className={active === id ? 'nav-item active' : 'nav-item'} onClick={() => onChange(id)}><span className="nav-icon"><Icon name={icon} /></span><span className="nav-label">{label}</span></button>)}</nav>
      <div className="sidebar-bottom">
        <button className="sidebar-profile" type="button" onClick={() => onChange('profile')}><img className="avatar-logo" src="/dealpulse-logo.png" alt="" /><div><strong>{user?.name || 'User'}</strong><span>{getRoleLabel(user?.role)}</span></div></button>
        <button className="logout-button" type="button" onClick={onLogout} title="Sign out" aria-label="Sign out"><Icon name="logout" /></button>
      </div>
    </aside>
  )
}

function Toast({ message, onClose }) {
  useEffect(() => { if (!message) return undefined; const timer = setTimeout(onClose, 3500); return () => clearTimeout(timer) }, [message, onClose])
  return message ? <div className="toast">{message}</div> : null
}

function LoadingState({ label }) {
  return <div className="loading-skeleton" role="status" aria-label={label}><span /><span /><span /></div>
}

function StatCard({ label, value, detail, tone }) {
  return <article className="stat-card"><div className={`stat-icon ${tone}`}><Icon name={tone === 'pink' ? 'spark' : tone === 'green' ? 'arrow' : 'users'} /></div><strong>{value}</strong><p>{label}</p>{detail && <small>{detail}</small>}</article>
}

function Dashboard({ onNavigate, active }) {
  const [analytics, setAnalytics] = useState(null)
  const [leads, setLeads] = useState([])
  const [error, setError] = useState('')
  const load = useCallback(() => {
    Promise.all([api('/analytics/dashboard'), api('/leads?limit=8&sortBy=createdAt&sortOrder=desc')])
      .then(([a, l]) => { setAnalytics(a.data); setLeads(l.data); setError('') })
      .catch((requestError) => setError(requestError.message))
  }, [])
  const retry = () => { setError(''); load() }
  useEffect(() => { if (active) load() }, [load, active])
  if (error) return <PageError message={error} retry={retry} />
  if (!analytics) return <div className="page"><LoadingState label="Loading dashboard" /></div>
  const hot = analytics.byQualification?.find((item) => item._id === 'Hot')?.count || 0
  const lost = analytics.byStatus?.find((item) => item._id === 'Lost')?.count || 0
  return (
    <div className="page">
      <section className="dashboard-hero">
        <div className="dashboard-hero-top">
          <p className="hero-kicker">DEALPULSE <span /> SALES WORKSPACE</p>
          <span className="hero-live"><span /> Your pipeline, in focus</span>
        </div>
        <div className="dashboard-hero-content">
          <div>
            <h1>Grow relationships.<br /><em>Close with confidence.</em></h1>
            <p>Every lead, follow-up, and conversation—moving your business forward.</p>
          </div>
          <div className="dashboard-hero-action">
            <div className="hero-lead-count"><strong>{analytics.totalLeads}</strong><span>leads in your pipeline</span></div>
            <button className="primary-button" onClick={() => onNavigate('leads')}><Icon name="plus" />Add lead</button>
          </div>
        </div>
      </section>
      <section className="stats-grid">
        <StatCard label="Total leads" value={analytics.totalLeads} detail={`${analytics.leadsLast30Days} in the last 30 days`} tone="purple" />
        <StatCard label="Qualified leads" value={analytics.qualifiedLeads} detail={`${hot} hot leads`} tone="blue" />
        <StatCard label="Converted" value={analytics.convertedLeads} detail={`${analytics.conversionRate}% conversion rate`} tone="green" />
        <StatCard label="Pipeline leads" value={Math.max(0, analytics.totalLeads - analytics.convertedLeads - lost)} detail="Open opportunities" tone="pink" />
      </section>
      <section className="follow-up-summary panel">
        <div>
          <strong>Follow-up schedule</strong>
          <p>{analytics.upcomingFollowUps || 0} upcoming · <span>{analytics.overdueFollowUps || 0} overdue</span></p>
        </div>
        <button className="secondary-button" type="button" onClick={() => onNavigate('follow-ups')}>Manage follow-ups</button>
      </section>
      <section className="ai-insight-strip">
        <div className="ai-icon"><Icon name="spark" /></div>
        <div>
          <span>Dealpulse intelligence</span>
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
        <article className="panel"><PanelHeader title="Qualification" subtitle="Actual lead distribution" /><DistributionList data={analytics.byQualification || []} colors={{ Hot: '#bd604d', Warm: '#d9823b', Cold: '#668875' }} /></article>
      </section>
      <article className="panel recent-panel"><PanelHeader title="Recent leads" subtitle="Latest CRM activity" action="View all" onAction={() => onNavigate('leads')} /><LeadTable leads={leads} onOpen={() => onNavigate('leads')} /></article>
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

function LeadTable({ leads, onOpen, onEdit, onAnalyze, analyzingId, deletingId, onDelete }) {
  const hasActions = onEdit || onAnalyze || onDelete
  return <div className="table-wrap"><table><thead><tr><th>Lead</th><th>Company</th><th>Status</th><th>Qualification</th><th>Score</th><th>Actions</th></tr></thead><tbody>{leads.map((lead) => <tr key={lead._id}><td><button type="button" className="lead-name-button" onClick={() => (onEdit || onOpen)?.(lead)}><span className="mini-avatar">{lead.name?.charAt(0)}</span><span><strong>{lead.name}</strong><small>{lead.email || lead.phone}</small></span></button></td><td>{lead.company || '-'}</td><td><span className={`status status-${lead.status?.toLowerCase()}`}>{lead.status}</span></td><td><span className={`qualification qualification-${lead.qualification?.toLowerCase()}`}>{lead.qualification}</span></td><td><strong>{lead.score}</strong></td><td>{hasActions && <div className="row-actions">{onEdit && <button type="button" onClick={() => onEdit(lead)} title={`Edit ${lead.name}`} aria-label={`Edit ${lead.name}`}>Edit</button>}{onAnalyze && <button type="button" onClick={() => onAnalyze(lead)} disabled={Boolean(analyzingId || deletingId)} title={analyzingId === lead._id ? 'Analyzing lead...' : 'Analyze lead'} aria-label={analyzingId === lead._id ? 'Analyzing lead' : `Analyze ${lead.name}`}><Icon name="spark" /></button>}{onDelete && <button type="button" className="danger" onClick={() => onDelete(lead)} disabled={Boolean(deletingId)} title={`Delete ${lead.name}`} aria-label={`Delete ${lead.name}`}>×</button>}</div>}</td></tr>)}</tbody></table>{leads.length === 0 && <div className="empty-state"><strong>No leads found</strong><p>Create a lead or adjust your filters.</p></div>}</div>
}

function IntelligenceResult({ intelligence }) {
  const analysisMethod = intelligence.insightsProvider === 'openai'
    ? 'OpenAI-generated analysis'
    : intelligence.insightsProvider === 'ollama'
      ? `Ollama-generated analysis${intelligence.model ? ` (${intelligence.model})` : ''}`
      : intelligence.insightsProvider === 'ollama+rule-based'
        ? `Ollama analysis with rule-based qualification gaps${intelligence.model ? ` (${intelligence.model})` : ''}`
      : `${intelligence.provider || 'Heuristic'} scoring · rule-based insights`
  const renderList = (items, emptyMessage) => (
    <ul>{Array.isArray(items) && items.length ? items.map((item, index) => <li key={`${index}-${item}`}>{item}</li>) : <li>{emptyMessage}</li>}</ul>
  )

  return <div className="intelligence-result">
    {intelligence.fallback && <div className="intelligence-fallback" role="status">{intelligence.fallbackReason || 'The configured AI provider was unavailable; rule-based insights are shown instead.'}</div>}
    <div className="score-ring"><strong>{intelligence.score}</strong><span>{intelligence.qualification}</span></div>
    <div className="intelligence-copy">
      <p className="intelligence-provider">Analysis method: {analysisMethod}</p>
      <h2>Executive summary</h2><p>{intelligence.summary}</p>
      <h3>Lead strengths</h3>{renderList(intelligence.strengths, 'No strengths could be established from the available lead details.')}
      <h3>Lead weaknesses</h3>{renderList(intelligence.weaknesses, 'No specific weaknesses were identified from the available record.')}
      <h3>Buying intent indicators</h3>{renderList(intelligence.buyingIntentIndicators, 'No buying-intent indicators were returned.')}
      <h3>Risk factors</h3>{renderList(intelligence.riskFactors || intelligence.reasons, 'No specific risk factors were identified.')}
      <h3>Qualification reasoning</h3><p>{intelligence.qualificationReasoning || 'No qualification reasoning was returned.'}</p>
      {intelligence.scoreBreakdown?.length > 0 && <><h4>Score factors</h4>{renderList(intelligence.scoreBreakdown.map(({ factor, points }) => `${factor}: ${points >= 0 ? '+' : ''}${points}`), '')}</>}
      <h3>Recommended next actions</h3>{renderList(intelligence.recommendedActions, 'No next actions were returned.')}
      <div className="intelligence-follow-up"><h3>Suggested follow-up message</h3><p>{intelligence.suggestedFollowUpMessage || 'No follow-up message was returned.'}</p></div>
      <h3>Conversion strategy</h3><p>{intelligence.conversionStrategy || 'No conversion strategy was returned.'}</p>
    </div>
  </div>
}

function LeadsPage({ notify, active }) {
  const [leads, setLeads] = useState([])
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('')
  const [qualification, setQualification] = useState('')
  const [loading, setLoading] = useState(true)
  const [refreshKey, setRefreshKey] = useState(0)
  const [showForm, setShowForm] = useState(false)
  const [selected, setSelected] = useState(null)
  const [analyzingId, setAnalyzingId] = useState('')
  const [deletingId, setDeletingId] = useState('')
  const [saving, setSaving] = useState(false)
  const [analysis, setAnalysis] = useState(null)
  const [form, setForm] = useState({ name: '', phone: '', email: '', company: '', source: 'Website', status: 'New', notes: '' })
  const [error, setError] = useState('')
  const [loadError, setLoadError] = useState('')
  const fetchLeads = useCallback((signal) => {
    const params = new URLSearchParams({ limit: '100', sortBy: 'createdAt', sortOrder: 'desc' })
    if (search) params.set('search', search)
    if (status) params.set('status', status)
    if (qualification) params.set('qualification', qualification)
    return api(`/leads?${params}`, { signal })
  }, [search, status, qualification])
  const refreshLeads = () => {
    setError('')
    setLoadError('')
    setLoading(true)
    setRefreshKey((key) => key + 1)
  }
  const changeFilter = (setter) => (event) => {
    setError('')
    setLoadError('')
    setLoading(true)
    setter(event.target.value)
  }
  useEffect(() => {
    if (!active) return undefined
    const controller = new AbortController()
    fetchLeads(controller.signal)
      .then((response) => {
        if (!controller.signal.aborted) {
          setLeads(response.data)
          setLoadError('')
        }
      })
      .catch((requestError) => {
        if (!controller.signal.aborted && requestError.name !== 'AbortError') {
          setLeads([])
          setLoadError(requestError.message)
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [active, fetchLeads, refreshKey])
  const save = async (event) => {
    event.preventDefault(); setError(''); setSaving(true)
    try {
      await api(selected ? `/leads/${selected._id}` : '/leads', { method: selected ? 'PUT' : 'POST', body: JSON.stringify(form) })
      notify(selected ? 'Lead updated' : 'Lead created')
      setShowForm(false); setSelected(null); setForm({ name: '', phone: '', email: '', company: '', source: 'Website', status: 'New', notes: '' }); refreshLeads()
    } catch (requestError) { setError(requestError.message) }
    finally { setSaving(false) }
  }
  const edit = (lead) => { setError(''); setSelected(lead); setForm({ name: lead.name || '', phone: lead.phone || '', email: lead.email || '', company: lead.company || '', source: lead.source || 'Website', status: lead.status || 'New', notes: lead.notes || '' }); setShowForm(true) }
  const remove = async (lead) => {
    if (!window.confirm(`Delete "${lead.name}"? This action cannot be undone.`)) return
    setError(''); setDeletingId(lead._id)
    try {
      await api(`/leads/${lead._id}`, { method: 'DELETE' })
      notify('Lead deleted')
      refreshLeads()
    } catch (requestError) { setError(requestError.message) }
    finally { setDeletingId('') }
  }
  const analyzeLead = async (lead) => {
    setAnalyzingId(lead._id)
    setError('')
    try {
      const response = await api(`/leads/${lead._id}/intelligence`)
      setAnalysis({ leadName: lead.name, ...response.data })
      notify('Lead analysis complete')
      refreshLeads()
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setAnalyzingId('')
    }
  }
  return (
    <div className="page">
      <PageHeader eyebrow="PIPELINE" title="Leads" action="Add lead" onAction={() => { setError(''); setSelected(null); setForm({ name: '', phone: '', email: '', company: '', source: 'Website', status: 'New', notes: '' }); setShowForm(true) }} />
      <article className="panel">
        <div className="lead-toolbar">
          <label className="search-box"><Icon name="search" /><input value={search} onChange={changeFilter(setSearch)} placeholder="Search leads..." /></label>
          <div className="filters">
            <select value={status} onChange={changeFilter(setStatus)} aria-label="Filter leads by status">
              <option value="">All statuses</option>{['New', 'Contacted', 'Qualified', 'Converted', 'Lost'].map((item) => <option key={item}>{item}</option>)}
            </select>
            <select value={qualification} onChange={changeFilter(setQualification)} aria-label="Filter leads by qualification">
              <option value="">All qualifications</option>{['Hot', 'Warm', 'Cold'].map((item) => <option key={item}>{item}</option>)}
            </select>
          </div>
        </div>
        {error && <div className="inline-error" role="alert">{error}</div>}
        {loadError && <div className="inline-error" role="alert">{loadError}<button type="button" className="secondary-button" onClick={refreshLeads}>Retry</button></div>}
        {analyzingId && <div className="lead-analysis-loading" role="status">Analyzing with local AI. You can navigate away; results are saved when analysis completes.</div>}
        {loading
          ? <LoadingState label="Loading leads" />
          : !loadError && <LeadTable leads={leads} onEdit={edit} onAnalyze={analyzeLead} analyzingId={analyzingId} deletingId={deletingId} onDelete={remove} />}
      </article>
      {showForm && <Modal title={selected ? 'Edit lead' : 'Add lead'} onClose={() => setShowForm(false)}>
        <form onSubmit={save} className="form-grid">
          <label>Full name<input required value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>
          <label>Phone<input required value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} /></label>
          <label>Email<input type="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} /></label>
          <label>Company<input value={form.company} onChange={(event) => setForm({ ...form, company: event.target.value })} /></label>
          <label>Source<select value={form.source} onChange={(event) => setForm({ ...form, source: event.target.value })}><option>Website</option><option>Referral</option><option>Campaign</option><option>WhatsApp</option><option>Inbound Call</option></select></label>
          <label>Status<select value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value })}>{['New', 'Contacted', 'Qualified', 'Converted', 'Lost'].map((item) => <option key={item}>{item}</option>)}</select></label>
          <label className="full-field">Notes<textarea value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} /></label>
          {error && <div className="inline-error full-field" role="alert">{error}</div>}
          <div className="modal-actions full-field">
            <button type="button" className="secondary-button" onClick={() => setShowForm(false)}>Cancel</button>
            <button className="primary-button" type="submit" disabled={saving}>{saving ? 'Saving...' : selected ? 'Save changes' : 'Create lead'}</button>
          </div>
        </form>
      </Modal>}
      {analysis && <Modal title={`${analysis.leadName} analysis`} onClose={() => setAnalysis(null)}><IntelligenceResult intelligence={analysis} /></Modal>}
    </div>
  )
}

function Modal({ title, onClose, children }) {
  return <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}><section className="modal"><div className="modal-header"><div><p className="eyebrow">CRM</p><h2>{title}</h2></div><button type="button" onClick={onClose}>×</button></div>{children}</section></div>
}

function CustomersPage({ notify, active }) {
  const [customers, setCustomers] = useState([])
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [editing, setEditing] = useState(null)
  const [form, setForm] = useState({ name: '', phone: '' })
  const [error, setError] = useState('')
  const load = useCallback((signal) => {
    setLoading(true)
    api(`/customers?limit=100${search ? `&search=${encodeURIComponent(search)}` : ''}`, { signal }).then((response) => { setCustomers(response.data); setError('') }).catch((requestError) => {
      if (requestError.name !== 'AbortError') {
        setCustomers([])
        setError(requestError.message)
      }
    }).finally(() => {
      if (!signal?.aborted) setLoading(false)
    })
  }, [search])
  useEffect(() => {
    if (!active) return undefined
    const controller = new AbortController()
    load(controller.signal)
    return () => controller.abort()
  }, [active, load])
  const [saving, setSaving] = useState(false)
  const save = async (event) => {
    event.preventDefault()
    setSaving(true)
    try {
      await api(editing ? `/customers/${editing._id}` : '/customers', { method: editing ? 'PUT' : 'POST', body: JSON.stringify(form) })
      notify(editing ? 'Customer updated' : 'Customer created')
      setShowForm(false); setEditing(null); setForm({ name: '', phone: '' }); load()
    } catch (requestError) { setError(requestError.message) }
    finally { setSaving(false) }
  }
  const remove = async (id) => {
    if (!window.confirm('Delete this customer?')) return
    try { await api(`/customers/${id}`, { method: 'DELETE' }); notify('Customer deleted'); load() } catch (requestError) { setError(requestError.message) }
  }
  return <div className="page"><PageHeader eyebrow="CONTACTS" title="Customers" action="Add customer" onAction={() => { setEditing(null); setForm({ name: '', phone: '' }); setError(''); setShowForm(true) }} /><article className="panel"><div className="lead-toolbar"><label className="search-box"><Icon name="search" /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search customers..." /></label><span>{customers.length} customers</span></div>{error && <div className="inline-error" role="alert">{error}<button type="button" className="secondary-button" onClick={() => load()}>Retry</button></div>}{loading && customers.length === 0 ? <LoadingState label="Loading customers" /> : <div className="table-wrap"><table><thead><tr><th>Customer</th><th>Phone</th><th>Linked lead</th><th>Updated</th><th>Actions</th></tr></thead><tbody>{customers.map((customer) => <tr key={customer._id}><td><div className="lead-name"><span className="mini-avatar">{customer.name?.charAt(0) || '?'}</span><div><strong>{customer.name || 'Unnamed customer'}</strong></div></div></td><td>{customer.phone}</td><td>{customer.lead?.name || '-'}</td><td>{new Date(customer.updatedAt).toLocaleDateString()}</td><td><div className="row-actions"><button type="button" onClick={() => { setEditing(customer); setForm({ name: customer.name || '', phone: customer.phone || '' }); setError(''); setShowForm(true) }}>Edit</button><button type="button" className="danger" onClick={() => remove(customer._id)}>×</button></div></td></tr>)}</tbody></table>{customers.length === 0 && <div className="empty-state"><strong>No customers found</strong><p>Add a customer or try another search.</p></div>}</div>}</article>{showForm && <Modal title={editing ? 'Edit customer' : 'Add customer'} onClose={() => setShowForm(false)}><form onSubmit={save} className="form-grid"><label>Full name<input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></label><label>Phone<input required value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} /></label>{error && <div className="inline-error full-field" role="alert">{error}</div>}<div className="modal-actions full-field"><button type="button" className="secondary-button" onClick={() => setShowForm(false)}>Cancel</button><button className="primary-button" type="submit" disabled={saving}>{saving ? 'Saving...' : 'Save customer'}</button></div></form></Modal>}</div>
}

function ConversationsPage({ notify, active }) {
  const [conversations, setConversations] = useState([])
  const [customers, setCustomers] = useState([])
  const [leads, setLeads] = useState([])
  const [selected, setSelected] = useState(null)
  const [text, setText] = useState('')
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [loading, setLoading] = useState(true)
  const [sending, setSending] = useState(false)
  const [whatsappStatus, setWhatsappStatus] = useState(null)
  const [whatsappStatusError, setWhatsappStatusError] = useState('')
  const [error, setError] = useState('')
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState({ customerId: '', leadId: '', subject: '', status: 'Open' })
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)
  const fetchPageData = useCallback((signal) => {
    const params = new URLSearchParams({ limit: '100' })
    if (search.trim()) params.set('search', search.trim())
    if (statusFilter) params.set('status', statusFilter)
    return Promise.all([
      api(`/whatsapp/conversations?${params}`, { signal }),
      api('/customers?limit=100', { signal }),
      api('/leads?limit=100', { signal }),
    ])
  }, [search, statusFilter])
  const updatePageData = useCallback(([conversationResponse, customerResponse, leadResponse]) => {
    setConversations(conversationResponse.data)
    setCustomers(customerResponse.data)
    setLeads(leadResponse.data)
  }, [])
  const load = useCallback(async (signal) => {
    try {
      updatePageData(await fetchPageData(signal))
      setError('')
    } catch (requestError) {
      if (requestError.name !== 'AbortError') setError(requestError.message)
    } finally {
      if (!signal?.aborted) setLoading(false)
    }
  }, [fetchPageData, updatePageData])
  useEffect(() => {
    let cancelled = false
    api('/whatsapp/status')
      .then((response) => {
        if (!cancelled) setWhatsappStatus(response.data)
      })
      .catch((requestError) => {
        if (!cancelled) setWhatsappStatusError(requestError.message)
      })
    return () => { cancelled = true }
  }, [])
  useEffect(() => {
    if (!active) return undefined
    const controller = new AbortController()
    fetchPageData(controller.signal)
      .then((response) => {
        if (!controller.signal.aborted) {
          updatePageData(response)
          setError('')
        }
      })
      .catch((requestError) => {
        if (!controller.signal.aborted && requestError.name !== 'AbortError') setError(requestError.message)
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [active, fetchPageData, updatePageData])
  const selectConversation = async (conversation) => {
    setError('')
    try {
      const response = await api(`/whatsapp/conversations/${conversation._id}`)
      setSelected(response.data)
    } catch (requestError) {
      setError(requestError.message)
    }
  }
  const openCreate = () => {
    setForm({ customerId: customers[0]?._id || '', leadId: customers[0]?.lead?._id || '', subject: '', status: 'Open' })
    setFormError('')
    setShowForm(true)
  }
  const sendConversationMessage = async (event) => {
    event.preventDefault()
    if (!selected || !text.trim()) return
    if (selected.provider === 'telegram') {
      setSending(true)
      setError('')
      try {
        await api(`/telegram/conversations/${selected._id}/messages`, {
          method: 'POST',
          body: JSON.stringify({ text: text.trim() }),
        })
        const latest = await api(`/whatsapp/conversations/${selected._id}`)
        setSelected(latest.data)
        setText('')
        notify('Telegram message sent')
        load()
      } catch (requestError) { setError(requestError.message) }
      finally { setSending(false) }
      return
    }
    if (!whatsappStatus?.outbound?.configured) {
      const missing = whatsappStatus?.outbound?.missing || []
      setError(missing.length
        ? `Twilio WhatsApp is not configured. Missing: ${missing.join(', ')}`
        : 'Twilio WhatsApp configuration is unavailable. Check the backend settings.')
      return
    }
    if (!selected.customer?.phone) {
      setError('This customer does not have a phone number for WhatsApp.')
      return
    }
    const recipientPhone = normalizeWhatsAppNumber(selected.customer.phone)
    if (!isValidWhatsAppNumber(recipientPhone)) {
      setError('Recipient must be a valid phone number. Use a valid 10-digit Indian mobile number (optionally with a leading 0) or an international E.164 number such as +14155552671.')
      return
    }
    setSending(true)
    setError('')
    try {
      const response = await api('/whatsapp/send', {
        method: 'POST',
        body: JSON.stringify({
          to: recipientPhone,
          text: text.trim(),
          customerId: selected.customer._id,
          conversationId: selected._id,
        }),
      })
      setSelected(response.data.conversation)
      setText('')
      notify(response.message || 'Twilio accepted the message; delivery confirmation is pending')
      load()
    } catch (requestError) { setError(requestError.message) }
    finally { setSending(false) }
  }
  const addCrmNote = async () => {
    if (!selected || !text.trim()) return
    setSending(true)
    setError('')
    try {
      const response = await api(`/whatsapp/conversations/${selected._id}/messages`, {
        method: 'POST',
        body: JSON.stringify({ text: text.trim() }),
      })
      setSelected(response.data)
      setText('')
      notify('CRM note added; not sent externally')
      load()
    } catch (requestError) { setError(requestError.message) }
    finally { setSending(false) }
  }
  const updateStatus = async (status) => {
    try {
      const response = await api(`/whatsapp/conversations/${selected._id}`, { method: 'PUT', body: JSON.stringify({ status }) })
      setSelected(response.data)
      notify('Conversation updated')
      load()
    } catch (requestError) { setError(requestError.message) }
  }
  const deleteConversation = async () => {
    if (!selected || !window.confirm(`Delete this conversation with ${selected.customer?.name || selected.customer?.phone}?`)) return
    try {
      await api(`/whatsapp/conversations/${selected._id}`, { method: 'DELETE' })
      setSelected(null)
      notify('Conversation deleted')
      load()
    } catch (requestError) { setError(requestError.message) }
  }
  const create = async (event) => {
    event.preventDefault()
    setSaving(true)
    setFormError('')
    try {
      const response = await api('/whatsapp/conversations', {
        method: 'POST',
        body: JSON.stringify(form),
      })
      setShowForm(false)
      notify(response.duplicate ? 'Opened existing conversation' : 'Conversation created')
      await selectConversation(response.data)
      load()
    } catch (requestError) {
      setFormError(requestError.message)
    } finally {
      setSaving(false)
    }
  }
  const displayStatus = (status) => status === 'active' ? 'Open' : status === 'pending' ? 'Pending' : status === 'closed' ? 'Closed' : status
  const messageLabel = (message) => {
    if (message.status === 'manual') return 'CRM note · not sent externally'
    if (selected?.provider === 'telegram') {
      return message.direction === 'inbound' ? 'Received via Telegram' : 'Sent via Telegram'
    }
    if (message.direction === 'inbound') return 'Received via WhatsApp'
    if (message.status === 'accepted') return 'Accepted by Twilio · delivery pending'
    if (message.status === 'delivered') return 'Delivered by WhatsApp'
    if (message.status === 'read') return 'Read by recipient'
    if (message.status === 'failed') return 'WhatsApp delivery failed'
    if (message.status === 'sent') return 'Provider reported sent · delivery confirmation pending'
    return `WhatsApp · ${message.status || 'status unknown'}`
  }
  return (
    <div className="page">
      <PageHeader eyebrow="COMMUNICATION" title="Conversations" action={customers.length ? 'New conversation' : undefined} onAction={openCreate} />
      {error && <div className="inline-error" role="alert">{error}<button type="button" className="secondary-button" onClick={load}>Retry</button></div>}
      {whatsappStatusError && <div className="inline-error" role="alert">Could not check WhatsApp configuration: {whatsappStatusError}</div>}
      {whatsappStatus && !whatsappStatus.outbound.configured && selected?.provider !== 'telegram' && <div className="integration-notice" role="status">Twilio WhatsApp sending is not configured. Set {whatsappStatus.outbound.missing.join(', ')} in the backend environment. CRM notes can still be added without sending externally.</div>}
      <div className="conversation-toolbar panel">
        <label className="search-box"><Icon name="search" /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search customer, lead or message..." /></label>
        <div className="filters"><select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option value="">All statuses</option><option>Open</option><option>Pending</option><option>Closed</option></select></div>
        <span>{conversations.length} conversations</span>
      </div>
      <div className="conversation-layout">
        <aside className="conversation-list panel">
          {loading && conversations.length === 0 ? <LoadingState label="Loading conversations" /> : conversations.map((conversation) => {
            const last = conversation.messages?.at(-1)
            const status = displayStatus(conversation.status)
            return (
              <button key={conversation._id} className={selected?._id === conversation._id ? 'conversation-row active' : 'conversation-row'} onClick={() => selectConversation(conversation)}>
                <span className="conversation-avatar">{conversation.customer?.name?.charAt(0) || conversation.customer?.phone?.charAt(0) || '?'}</span>
                <span><strong>{conversation.customer?.name || conversation.customer?.phone}</strong>{conversation.lead?.name && <em>{conversation.lead.name}</em>}<small>{last?.text || 'No messages yet'}</small></span>
                <span className="conversation-row-meta"><b className={`conversation-status status-${status.toLowerCase()}`}>{status}</b><time>{conversation.updatedAt ? new Date(conversation.updatedAt).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' }) : ''}</time></span>
              </button>
            )
          })}
          {!loading && conversations.length === 0 && <div className="empty-state"><strong>No conversations found</strong><p>{customers.length ? 'Create a conversation or adjust your filters.' : 'Add a customer before starting a conversation.'}</p></div>}
        </aside>
        <section className="conversation-detail panel">
          {selected ? <>
            <div className="conversation-detail-header">
              <div><strong>{selected.customer?.name || selected.customer?.phone}</strong><p>{selected.customer?.phone}{selected.lead?.name ? ` · ${selected.lead.name}` : ''}</p></div>
              <div className="conversation-header-actions"><select value={displayStatus(selected.status)} onChange={(event) => updateStatus(event.target.value)}><option>Open</option><option>Pending</option><option>Closed</option></select><button type="button" className="danger-button" onClick={deleteConversation}>Delete</button></div>
            </div>
            {selected.subject && <div className="conversation-subject">{selected.subject}</div>}
            <div className="message-list">
              {selected.messages?.length ? selected.messages.map((message, index) => (
                <div key={`${message.externalId || message.createdAt || index}`} className={`message ${message.direction}`}>
                  <p>{message.text}</p>
                  <small>{messageLabel(message)} · {message.createdAt ? new Date(message.createdAt).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' }) : ''}</small>
                </div>
              )) : <div className="empty-state"><strong>No messages yet</strong><p>Send the first message or add a CRM-only note.</p></div>}
            </div>
            <form className="message-form" onSubmit={sendConversationMessage}>
              <input required maxLength={5000} value={text} onChange={(event) => setText(event.target.value)} placeholder={`Write a ${selected.provider === 'telegram' ? 'Telegram' : 'WhatsApp'} message or CRM note...`} />
              <button className="primary-button" type="submit" disabled={sending || (selected.provider !== 'telegram' && !whatsappStatus?.outbound?.configured)}>{sending ? 'Sending...' : selected.provider === 'telegram' ? 'Send Telegram' : 'Send WhatsApp'}</button>
              <button className="secondary-button" type="button" onClick={addCrmNote} disabled={sending || !text.trim()}>{sending ? 'Saving...' : 'Add CRM note'}</button>
            </form>
          </> : <div className="empty-state"><strong>Select a conversation</strong><p>Choose a conversation to view its complete message history.</p></div>}
        </section>
      </div>
      {showForm && <Modal title="New conversation" onClose={() => setShowForm(false)}>
        <form onSubmit={create} className="form-grid">
          <label className="full-field">Customer<select required value={form.customerId} onChange={(event) => { const customer = customers.find((item) => item._id === event.target.value); setForm({ ...form, customerId: event.target.value, leadId: customer?.lead?._id || '' }) }}><option value="">Select customer</option>{customers.map((customer) => <option key={customer._id} value={customer._id}>{customer.name || 'Unnamed customer'} — {customer.phone}</option>)}</select></label>
          <label>Linked lead (optional)<select value={form.leadId} onChange={(event) => setForm({ ...form, leadId: event.target.value })}><option value="">No linked lead</option>{leads.map((lead) => <option key={lead._id} value={lead._id}>{lead.name}{lead.company ? ` — ${lead.company}` : ''}</option>)}</select></label>
          <label>Status<select value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value })}><option>Open</option><option>Pending</option><option>Closed</option></select></label>
          <label className="full-field">Subject<input maxLength={160} value={form.subject} onChange={(event) => setForm({ ...form, subject: event.target.value })} placeholder="Reason for this conversation" /></label>
          {formError && <div className="inline-error full-field" role="alert">{formError}</div>}
          <div className="modal-actions full-field"><button type="button" className="secondary-button" onClick={() => setShowForm(false)}>Cancel</button><button type="submit" className="primary-button" disabled={saving}>{saving ? 'Creating...' : 'Start conversation'}</button></div>
        </form>
      </Modal>}
    </div>
  )
}

const toLocalDateTimeInput = (date) => {
  const localDate = new Date(date.getTime() - date.getTimezoneOffset() * 60000)
  return localDate.toISOString().slice(0, 16)
}

const createFollowUpForm = (leadId = '') => ({
  leadId,
  title: '',
  notes: '',
  dueAt: toLocalDateTimeInput(new Date(Date.now() + 60 * 60 * 1000)),
  status: 'Pending',
})

function FollowUpsPage({ notify, active }) {
  const [leads, setLeads] = useState([])
  const [followUps, setFollowUps] = useState([])
  const [view, setView] = useState('upcoming')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [refreshKey, setRefreshKey] = useState(0)
  const [showForm, setShowForm] = useState(false)
  const [selected, setSelected] = useState(null)
  const [form, setForm] = useState(createFollowUpForm)
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)
  const [deletingId, setDeletingId] = useState('')

  useEffect(() => {
    if (!active) return undefined
    const controller = new AbortController()
    const params = new URLSearchParams({ view })
    Promise.all([
      api('/leads?limit=100&sortBy=name&sortOrder=asc', { signal: controller.signal }),
      api(`/follow-ups?${params}`, { signal: controller.signal }),
    ])
      .then(([leadResponse, followUpResponse]) => {
        if (!controller.signal.aborted) {
          setLeads(leadResponse.data)
          setFollowUps(followUpResponse.data)
          setError('')
        }
      })
      .catch((requestError) => {
        if (!controller.signal.aborted && requestError.name !== 'AbortError') {
          setError(requestError.message)
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [active, view, refreshKey])

  const refresh = () => {
    setError('')
    setLoading(true)
    setRefreshKey((key) => key + 1)
  }

  const openCreateForm = () => {
    setSelected(null)
    setForm(createFollowUpForm())
    setFormError('')
    setShowForm(true)
  }

  const openEditForm = (followUp) => {
    setSelected(followUp)
    setForm({
      leadId: followUp.lead?._id || '',
      title: followUp.title || '',
      notes: followUp.notes || '',
      dueAt: toLocalDateTimeInput(new Date(followUp.dueAt)),
      status: followUp.status === 'Completed' ? 'Completed' : 'Pending',
    })
    setFormError('')
    setShowForm(true)
  }

  const save = async (event) => {
    event.preventDefault()
    setFormError('')
    setSaving(true)
    try {
      const dueAt = new Date(form.dueAt)
      if (Number.isNaN(dueAt.getTime())) throw new Error('Choose a valid follow-up date and time.')
      const payload = { ...form, dueAt: dueAt.toISOString() }
      await api(selected ? `/follow-ups/${selected._id}` : '/follow-ups', {
        method: selected ? 'PUT' : 'POST',
        body: JSON.stringify(payload),
      })
      notify(selected ? 'Follow-up updated' : 'Follow-up scheduled')
      setShowForm(false)
      setLoading(true)
      setRefreshKey((key) => key + 1)
    } catch (requestError) {
      setFormError(requestError.message)
    } finally {
      setSaving(false)
    }
  }

  const remove = async (followUp) => {
    if (!window.confirm(`Delete "${followUp.title}"? It will be removed from follow-up history.`)) return
    setError('')
    setDeletingId(followUp._id)
    try {
      await api(`/follow-ups/${followUp._id}`, { method: 'DELETE' })
      notify('Follow-up deleted')
      setLoading(true)
      setRefreshKey((key) => key + 1)
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setDeletingId('')
    }
  }

  const startCreate = () => {
    if (leads.length) openCreateForm()
  }

  return (
    <div className="page">
      <PageHeader eyebrow="SCHEDULE" title="Follow-ups" action={leads.length ? 'Schedule follow-up' : undefined} onAction={startCreate} />
      <p className="follow-up-hint">Overdue is based on the due date. Completed follow-ups stay in History until deleted.</p>
      {error && <div className="inline-error" role="alert">{error}<button type="button" className="secondary-button" onClick={refresh}>Retry</button></div>}
      {!loading && !error && !leads.length && (
        <div className="panel empty-state">
          <strong>No leads available</strong>
          <p>Create a lead before scheduling a follow-up.</p>
        </div>
      )}
      <article className="panel follow-up-panel">
        <div className="follow-up-tabs" role="tablist" aria-label="Follow-up views">
          {[
            ['upcoming', 'Upcoming'],
            ['overdue', 'Overdue'],
            ['history', 'History'],
          ].map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={view === value}
              className={view === value ? 'follow-up-tab active' : 'follow-up-tab'}
              onClick={() => {
                setError('')
                setLoading(true)
                setView(value)
              }}
            >
              {label}
            </button>
          ))}
        </div>
        {loading
          ? <LoadingState label="Loading follow-ups" />
          : error
            ? <div className="empty-state"><strong>Follow-ups unavailable</strong><p>Retry to load your schedule.</p></div>
            : followUps.length === 0
              ? <div className="empty-state">
                <strong>{view === 'upcoming' ? 'No upcoming follow-ups' : view === 'overdue' ? 'No overdue follow-ups' : 'No completed follow-ups yet'}</strong>
                <p>{view === 'history' ? 'Completed follow-ups will be retained here.' : 'Schedule a follow-up for a lead to see it here.'}</p>
              </div>
              : <div className="table-wrap">
                <table className="follow-up-table">
                  <thead><tr><th>Lead</th><th>Follow-up</th><th>Due</th><th>Status</th><th>Actions</th></tr></thead>
                  <tbody>
                    {followUps.map((followUp) => (
                      <tr key={followUp._id}>
                        <td>{followUp.lead?.name || 'Lead unavailable'}</td>
                        <td><strong>{followUp.title}</strong>{followUp.notes && <small className="follow-up-notes">{followUp.notes}</small>}</td>
                        <td>{new Date(followUp.dueAt).toLocaleString()}</td>
                        <td><span className={`status status-${followUp.status.toLowerCase()}`}>{followUp.status}</span></td>
                        <td>
                          <div className="row-actions">
                            <button type="button" onClick={() => openEditForm(followUp)} aria-label={`Edit ${followUp.title}`}>Edit</button>
                            <button
                              type="button"
                              className="danger"
                              disabled={deletingId === followUp._id}
                              onClick={() => remove(followUp)}
                              aria-label={`Delete ${followUp.title}`}
                            >×</button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>}
      </article>
      {showForm && <Modal title={selected ? 'Edit follow-up' : 'Schedule follow-up'} onClose={() => setShowForm(false)}>
        <form onSubmit={save} className="form-grid">
          <label className="full-field">Lead
            <select required value={form.leadId} onChange={(event) => setForm({ ...form, leadId: event.target.value })}>
              <option value="">Select a lead</option>
              {leads.map((lead) => <option key={lead._id} value={lead._id}>{lead.name}{lead.company ? ` — ${lead.company}` : ''}</option>)}
            </select>
          </label>
          <label className="full-field">Follow-up
            <input required maxLength={160} value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} />
          </label>
          <label className="full-field">Date and time
            <input required type="datetime-local" value={form.dueAt} onChange={(event) => setForm({ ...form, dueAt: event.target.value })} />
          </label>
          <label>Status
            <select value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value })}>
              <option>Pending</option>
              <option>Completed</option>
            </select>
          </label>
          <label className="full-field">Notes
            <textarea maxLength={2000} value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} />
          </label>
          {formError && <div className="inline-error full-field" role="alert">{formError}</div>}
          <div className="modal-actions full-field">
            <button type="button" className="secondary-button" onClick={() => setShowForm(false)}>Cancel</button>
            <button type="submit" className="primary-button" disabled={saving}>{saving ? 'Saving...' : selected ? 'Save changes' : 'Schedule follow-up'}</button>
          </div>
        </form>
      </Modal>}
    </div>
  )
}

function IntelligencePage({ notify, active }) {
  const [leads, setLeads] = useState([])
  const [selectedId, setSelectedId] = useState('')
  const [intelligence, setIntelligence] = useState(null)
  const [loading, setLoading] = useState(false)
  const [leadsLoading, setLeadsLoading] = useState(true)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!active) return undefined
    const controller = new AbortController()
    api('/leads?limit=100&sortBy=score&sortOrder=desc', { signal: controller.signal })
      .then((response) => { if (!controller.signal.aborted) setLeads(response.data) })
      .catch((requestError) => { if (!controller.signal.aborted && requestError.name !== 'AbortError') setError(requestError.message) })
      .finally(() => { if (!controller.signal.aborted) setLeadsLoading(false) })
    return () => controller.abort()
  }, [active])
  const analyze = async () => {
    if (!selectedId) return
    setLoading(true); setError(''); setIntelligence(null)
    try { const response = await api(`/leads/${selectedId}/intelligence`); setIntelligence(response.data); notify('Lead analysis complete') } catch (requestError) { setError(requestError.message) } finally { setLoading(false) }
  }
  return <div className="page"><PageHeader eyebrow="LEAD INTELLIGENCE" title="Lead analysis" /><article className="panel intelligence-panel"><div className="intelligence-controls"><label>Select lead<select value={selectedId} disabled={leadsLoading} onChange={(event) => { setSelectedId(event.target.value); setIntelligence(null); setError('') }}><option value="">Choose a lead</option>{leads.map((lead) => <option key={lead._id} value={lead._id}>{lead.name} — {lead.company || 'No company'}</option>)}</select></label><button type="button" className="primary-button" onClick={analyze} disabled={!selectedId || loading || leadsLoading}><Icon name="spark" />{loading ? 'Analyzing...' : 'Analyze lead'}</button></div>{error && <div className="inline-error" role="alert">{error}</div>}{loading ? <div className="lead-analysis-loading" role="status">Analyzing with local AI. You can navigate away; results are saved when analysis completes.</div> : intelligence ? <IntelligenceResult intelligence={intelligence} /> : leadsLoading ? <LoadingState label="Loading leads" /> : <div className="empty-state"><strong>{leads.length ? 'Ready for analysis' : 'No leads available'}</strong><p>{leads.length ? 'Select a lead to see its qualification, risks, and next-step recommendations.' : 'Create a lead first, then return to run its analysis.'}</p></div>}</article></div>
}

const getDefaultAnalyticsRange = () => {
  const endDate = new Date().toISOString().slice(0, 10)
  const start = new Date(`${endDate}T00:00:00.000Z`)
  start.setUTCDate(start.getUTCDate() - 29)
  return { startDate: start.toISOString().slice(0, 10), endDate }
}

function AnalyticsPage({ active }) {
  const [analytics, setAnalytics] = useState(null)
  const [dateInputs, setDateInputs] = useState(getDefaultAnalyticsRange)
  const [dateRange, setDateRange] = useState(getDefaultAnalyticsRange)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [rangeError, setRangeError] = useState('')
  const [refreshKey, setRefreshKey] = useState(0)

  useEffect(() => {
    if (!active) return undefined
    const controller = new AbortController()
    const params = new URLSearchParams(dateRange)
    api(`/analytics/dashboard?${params}`, { signal: controller.signal })
      .then((response) => {
        if (!controller.signal.aborted) { setAnalytics(response.data); setError('') }
      })
      .catch((requestError) => {
        if (!controller.signal.aborted && requestError.name !== 'AbortError') {
          setError(requestError.message)
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [active, dateRange, refreshKey])

  const applyRange = (event) => {
    event.preventDefault()
    if (!dateInputs.startDate || !dateInputs.endDate || dateInputs.startDate > dateInputs.endDate) {
      setRangeError('Choose a valid date range with the start date on or before the end date.')
      return
    }
    setRangeError('')
    setError('')
    setLoading(true)
    setDateRange({ ...dateInputs })
    setRefreshKey((key) => key + 1)
  }

  const retry = () => {
    setError('')
    setLoading(true)
    setRefreshKey((key) => key + 1)
  }

  return (
    <div className="page">
      <PageHeader eyebrow="REPORTS" title="Analytics" />
      <form className="analytics-filter panel" onSubmit={applyRange}>
        <div className="analytics-date-fields">
          <label>
            From
            <input
              type="date"
              value={dateInputs.startDate}
              max={dateInputs.endDate}
              onChange={(event) => setDateInputs((current) => ({ ...current, startDate: event.target.value }))}
              required
            />
          </label>
          <label>
            To
            <input
              type="date"
              value={dateInputs.endDate}
              min={dateInputs.startDate}
              onChange={(event) => setDateInputs((current) => ({ ...current, endDate: event.target.value }))}
              required
            />
          </label>
          <button className="secondary-button" type="submit" disabled={loading}>Apply range</button>
        </div>
        <p>Metrics use lead creation dates in UTC. Select up to 10 years.</p>
      </form>
      {rangeError && <div className="inline-error" role="alert">{rangeError}</div>}
      {loading
        ? <LoadingState label="Loading analytics" />
        : error
          ? <div className="empty-state error-state" role="alert"><strong>Unable to load analytics</strong><p>{error}</p><button className="secondary-button" type="button" onClick={retry}>Retry</button></div>
          : analytics && <>
            <section className="stats-grid">
              <StatCard label="Leads created in range" value={analytics.totalLeads} tone="purple" />
              <StatCard label="Qualified leads" value={analytics.qualifiedLeads} tone="blue" />
              <StatCard label="Converted leads" value={analytics.convertedLeads} tone="green" />
              <StatCard label="Conversion rate" value={`${analytics.conversionRate}%`} tone="pink" />
            </section>
            {analytics.totalLeads === 0
              ? <div className="panel empty-state"><strong>No leads in this date range</strong><p>Choose a wider range or create a lead to see analytics.</p></div>
              : <>
                <section className="dashboard-grid">
                  <article className="panel chart-panel"><PanelHeader title="Lead activity" subtitle={`Daily creations · ${dateRange.startDate} to ${dateRange.endDate} UTC`} /><TrendChart data={analytics.trends || []} /></article>
                  <article className="panel"><PanelHeader title="Status distribution" subtitle="Current status of leads created in range" /><DistributionList data={analytics.byStatus || []} colors={{ New: '#7b72ec', Contacted: '#4c82c8', Qualified: '#4e9c75', Converted: '#d7a53b', Lost: '#ef4e67' }} /></article>
                </section>
                <section className="dashboard-grid">
                  <article className="panel"><PanelHeader title="Lead sources" subtitle="Acquisition sources in range" /><DistributionList data={analytics.bySource || []} colors={Object.fromEntries((analytics.bySource || []).map((item, index) => [item._id || 'Unknown', ['#6558d9', '#4c82c8', '#4e9c75', '#ef4e67', '#f5a43b'][index % 5]]))} /></article>
                  <article className="panel"><PanelHeader title="Qualification" subtitle="Hot, warm, and cold leads in range" /><DistributionList data={analytics.byQualification || []} colors={{ Hot: '#ef4e67', Warm: '#f5a43b', Cold: '#7b72ec' }} /></article>
                </section>
              </>}
          </>}
    </div>
  )
}

function TeamPage({ user, notify, active }) {
  const [data, setData] = useState({ members: [], invitations: [] })
  const [membershipRequests, setMembershipRequests] = useState([])
  const [company, setCompany] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [inviteOpen, setInviteOpen] = useState(false)
  const [invite, setInvite] = useState({ email: '', role: 'sales_executive', managerId: '' })
  const canManage = ['admin', 'company_admin'].includes(user?.role)
  const canInvite = canManage || ['manager', 'sales_manager'].includes(user?.role)
  const managers = data.members.filter((member) =>
    ['manager', 'sales_manager'].includes(member.role) && member.active !== false
  )

  const load = useCallback(() => {
    if (!active) return
    setLoading(true)
    Promise.all([
      api('/team'),
      canManage ? api('/team/company') : Promise.resolve({ data: { name: 'My team' } }),
      canManage ? api('/team/membership-requests?status=pending') : Promise.resolve({ data: [] }),
    ])
      .then(([team, companyResponse, requestResponse]) => {
        setData(team.data)
        setCompany(companyResponse.data)
        setMembershipRequests(requestResponse.data)
        setError('')
      })
      .catch((requestError) => setError(requestError.message))
      .finally(() => setLoading(false))
  }, [active, canManage])
  useEffect(() => { load() }, [load])

  const submitInvite = async (event) => {
    event.preventDefault()
    setBusy(true)
    try {
      const response = await api('/team/invitations', { method: 'POST', body: JSON.stringify(invite) })
      notify(response.message || 'Invitation created')
      setInviteOpen(false)
      setInvite({ email: '', role: 'sales_executive', managerId: '' })
      load()
    } catch (requestError) { setError(requestError.message) }
    finally { setBusy(false) }
  }
  const resend = async (id) => {
    try { const response = await api(`/team/invitations/${id}/resend`, { method: 'POST' }); notify(response.message || 'Invitation updated'); load() }
    catch (requestError) { setError(requestError.message) }
  }
  const revoke = async (id) => {
    try { await api(`/team/invitations/${id}`, { method: 'DELETE' }); notify('Invitation revoked'); load() }
    catch (requestError) { setError(requestError.message) }
  }
  const updateMember = async (id, updates) => {
    try { await api(`/team/members/${id}`, { method: 'PUT', body: JSON.stringify(updates) }); notify('Team member updated'); load() }
    catch (requestError) { setError(requestError.message) }
  }
  const approveMembership = async (request, role) => {
    if (!window.confirm(`Approve ${request.userId.name} as ${getRoleLabel(role)}?`)) return
    try {
      const response = await api(`/team/membership-requests/${request._id}/approve`, {
        method: 'POST',
        body: JSON.stringify({ role }),
      })
      notify(response.message)
      load()
    } catch (requestError) { setError(requestError.message) }
  }
  const rejectMembership = async (request) => {
    if (!window.confirm(`Reject ${request.userId.name}'s request to join this workspace?`)) return
    try {
      await api(`/team/membership-requests/${request._id}/reject`, { method: 'POST', body: JSON.stringify({}) })
      notify('Membership request rejected')
      load()
    } catch (requestError) { setError(requestError.message) }
  }
  if (!canInvite) return <div className="page"><PageError message="Team access is not available for this account." /></div>
  return (
    <div className="page">
      <PageHeader eyebrow={company?.name || 'Workspace'} title="Team Management" action={canInvite ? 'Invite employee' : undefined} onAction={() => setInviteOpen(true)} />
      {error && <div className="inline-error" role="alert">{error}<button type="button" className="secondary-button" onClick={load}>Retry</button></div>}
      <section className="panel team-panel">
        <PanelHeader title="Team members" subtitle={`${data.members.length} employee${data.members.length === 1 ? '' : 's'}`} />
        {loading ? <LoadingState label="Loading team members" /> : data.members.length === 0
          ? <div className="empty-state"><strong>No team members yet</strong><p>Invite a teammate to this workspace.</p></div>
          : <div className="team-list">
          {data.members.map((member) => (
            <article className="team-row" key={member._id}>
              <div className="team-avatar">{(member.name || member.email || '?').slice(0, 1).toUpperCase()}</div>
              <div className="team-member"><strong>{member.name}</strong><span>{member.email}{member.managerId ? ` · Reports to ${data.members.find((manager) => String(manager._id) === String(member.managerId))?.name || 'Manager'}` : ''}</span></div>
              {canManage && <select aria-label={`Role for ${member.name}`} value={member.role} disabled={String(member._id) === String(user.id)} onChange={(event) => updateMember(member._id, { role: event.target.value })}>
                <option value="admin">Company Admin</option>
                <option value="manager">Sales Manager</option>
                <option value="agent">Sales Executive</option>
              </select>}
              {canManage && <select aria-label={`Manager for ${member.name}`} value={member.managerId || ''} disabled={String(member._id) === String(user.id)} onChange={(event) => updateMember(member._id, { managerId: event.target.value || null })}>
                <option value="">No manager</option>
                {managers.filter((manager) => String(manager._id) !== String(member._id)).map((manager) => <option key={manager._id} value={manager._id}>{manager.name || manager.email}</option>)}
              </select>}
              {canManage && <button className={member.active === false ? 'secondary-button' : 'danger-button'} type="button" disabled={String(member._id) === String(user.id)} onClick={() => updateMember(member._id, { active: member.active === false })}>
                {member.active === false ? 'Activate' : 'Deactivate'}
              </button>}
            </article>
          ))}
          </div>}
      </section>
      {canManage && <section className="panel team-panel">
        <PanelHeader title="Membership requests" subtitle={`${membershipRequests.length} awaiting review`} />
        {loading
          ? <LoadingState label="Loading membership requests" />
          : membershipRequests.length === 0
            ? <div className="empty-state"><strong>No pending membership requests</strong><p>New applicants will appear here for review.</p></div>
            : <div className="membership-history">{membershipRequests.map((request) => <article key={request._id}>
              <div><strong>{request.userId?.name || 'Applicant'}</strong><span>{request.userId?.email} · Applied {new Date(request.createdAt).toLocaleDateString()}</span></div>
              <div className="membership-actions">
                <button type="button" className="secondary-button" onClick={() => rejectMembership(request)}>Reject</button>
                <button type="button" className="secondary-button" onClick={() => approveMembership(request, 'sales_manager')}>Approve as Manager</button>
                <button type="button" className="primary-button" onClick={() => approveMembership(request, 'sales_executive')}>Approve as Employee</button>
              </div>
            </article>)}</div>}
      </section>}
      <section className="panel team-panel">
        <PanelHeader title="Pending invitations" subtitle={`${data.invitations.length} pending`} />
        {loading
          ? <LoadingState label="Loading pending invitations" />
          : data.invitations.length === 0
          ? <div className="empty-state"><strong>No pending invitations</strong><p>Invite an employee to expand your workspace.</p></div>
          : <div className="team-list">{data.invitations.map((invitation) => (
              <article className="team-row" key={invitation._id}>
                <div className="team-avatar">✉</div>
                <div className="team-member"><strong>{invitation.email}</strong><span>{getRoleLabel(invitation.role)}</span></div>
                <button className="secondary-button" type="button" onClick={() => resend(invitation._id)}>Resend</button>
                <button className="danger-button" type="button" onClick={() => revoke(invitation._id)}>Revoke</button>
              </article>
            ))}</div>}
      </section>
      {inviteOpen && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && setInviteOpen(false)}>
        <form className="modal-card" onSubmit={submitInvite}>
          <PanelHeader title="Invite employee" subtitle="Add a teammate to this workspace" />
          <label className="login-field">Email address<input type="email" required value={invite.email} onChange={(event) => setInvite({ ...invite, email: event.target.value })} placeholder="employee@company.com" /></label>
          {canManage && <label className="login-field">Role<select value={invite.role} onChange={(event) => setInvite({ ...invite, role: event.target.value, managerId: event.target.value === 'company_admin' ? '' : invite.managerId })}><option value="sales_executive">Sales Executive</option><option value="sales_manager">Sales Manager</option><option value="company_admin">Company Admin</option></select></label>}
          {canManage && invite.role !== 'company_admin' && <label className="login-field">Reports to<select value={invite.managerId} onChange={(event) => setInvite({ ...invite, managerId: event.target.value })}><option value="">No manager</option>{managers.map((manager) => <option key={manager._id} value={manager._id}>{manager.name || manager.email}</option>)}</select></label>}
          <div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setInviteOpen(false)}>Cancel</button><button type="submit" className="primary-button" disabled={busy}>{busy ? 'Creating...' : 'Send invitation'}</button></div>
        </form>
      </div>}
    </div>
  )
}

function SettingsPage({ user, notify, active }) {
  const [profile, setProfile] = useState({ name: user?.name || '' })
  const [company, setCompany] = useState({ name: '', businessEmail: '', industry: '', website: '', phone: '', country: '' })
  const [companyLoading, setCompanyLoading] = useState(false)
  const [companySaving, setCompanySaving] = useState(false)
  const [companyError, setCompanyError] = useState('')
  const [companyReload, setCompanyReload] = useState(0)
  const [sessions, setSessions] = useState([])
  const [sessionsLoading, setSessionsLoading] = useState(true)
  const [sessionError, setSessionError] = useState('')
  const [sessionReload, setSessionReload] = useState(0)
  const [telegramIntegrations, setTelegramIntegrations] = useState([])
  const [telegramLoading, setTelegramLoading] = useState(true)
  const [telegramReload, setTelegramReload] = useState(0)
  const [telegramToken, setTelegramToken] = useState('')
  const [telegramError, setTelegramError] = useState('')
  const [telegramBusy, setTelegramBusy] = useState(false)
  const [error, setError] = useState('')
  const [whatsappStatus, setWhatsappStatus] = useState(null)
  const [whatsappStatusError, setWhatsappStatusError] = useState('')
  useEffect(() => {
    if (!active) return undefined
    let cancelled = false
    api('/whatsapp/status')
      .then((response) => {
        if (!cancelled) { setWhatsappStatus(response.data); setWhatsappStatusError('') }
      })
      .catch((requestError) => {
        if (!cancelled) setWhatsappStatusError(requestError.message)
      })
    setSessionsLoading(true)
    api('/auth/sessions')
      .then((response) => {
        if (!cancelled) { setSessions(response.data); setSessionError('') }
      })
      .catch((requestError) => {
        if (!cancelled) setSessionError(requestError.message)
      })
      .finally(() => {
        if (!cancelled) setSessionsLoading(false)
      })
    if (['admin', 'company_admin'].includes(user?.role)) {
      setCompanyLoading(true)
      setCompanyError('')
      api('/team/company')
        .then((response) => {
          if (!cancelled) setCompany({
            name: response.data.name || '',
            businessEmail: response.data.businessEmail || '',
            industry: response.data.industry || '',
            website: response.data.website || '',
            phone: response.data.phone || '',
            country: response.data.country || '',
          })
        })
        .catch((requestError) => {
          if (!cancelled) setCompanyError(requestError.message)
        })
        .finally(() => {
          if (!cancelled) setCompanyLoading(false)
        })
      setTelegramLoading(true)
      api('/telegram/integrations')
        .then((response) => {
          if (!cancelled) { setTelegramIntegrations(response.data); setTelegramError('') }
        })
        .catch((requestError) => {
          if (!cancelled) setTelegramError(requestError.message)
        })
        .finally(() => {
          if (!cancelled) setTelegramLoading(false)
        })
    }
    return () => { cancelled = true }
  }, [active, user?.role, companyReload, sessionReload, telegramReload])
  const submitProfile = async (event) => {
    event.preventDefault()
    try { const response = await api('/auth/me', { method: 'PUT', body: JSON.stringify(profile) }); const updated = { ...user, name: response.data.name }; saveAuthUser(updated); notify('Profile updated'); window.location.reload() } catch (requestError) { setError(requestError.message) }
  }
  const submitCompany = async (event) => {
    event.preventDefault()
    setCompanySaving(true)
    try {
      const updates = { ...company }
      if (!updates.businessEmail) delete updates.businessEmail
      const response = await api('/team/company', { method: 'PUT', body: JSON.stringify(updates) })
      setCompany((current) => ({ ...current, ...response.data }))
      notify('Company settings updated')
    } catch (requestError) { setCompanyError(requestError.message) }
    finally { setCompanySaving(false) }
  }
  const submitTelegramIntegration = async (event) => {
    event.preventDefault()
    setTelegramBusy(true)
    setTelegramError('')
    try {
      await api('/telegram/integrations', {
        method: 'POST',
        body: JSON.stringify({ botToken: telegramToken }),
      })
      setTelegramToken('')
      notify('Telegram bot connected')
      const response = await api('/telegram/integrations')
      setTelegramIntegrations(response.data)
    } catch (requestError) {
      setTelegramError(requestError.message)
    } finally {
      setTelegramBusy(false)
    }
  }
  const activateTelegramIntegration = async (id) => {
    setTelegramBusy(true)
    setTelegramError('')
    try {
      await api(`/telegram/integrations/${id}/activate`, { method: 'POST' })
      notify('Telegram webhook activated')
      const response = await api('/telegram/integrations')
      setTelegramIntegrations(response.data)
    } catch (requestError) {
      setTelegramError(requestError.message)
    } finally {
      setTelegramBusy(false)
    }
  }
  const removeTelegramIntegration = async (id) => {
    setTelegramBusy(true)
    setTelegramError('')
    try {
      await api(`/telegram/integrations/${id}`, { method: 'DELETE' })
      notify('Telegram bot disconnected')
      setTelegramIntegrations((items) => items.filter((item) => item._id !== id))
    } catch (requestError) {
      setTelegramError(requestError.message)
    } finally {
      setTelegramBusy(false)
    }
  }
  const revokeSession = async (sessionId, current) => {
    setSessionError('')
    try {
      await api(`/auth/sessions/${sessionId}`, { method: 'DELETE' })
      if (current) {
        clearAuthStorage()
        window.location.reload()
        return
      }
      setSessions((items) => items.filter((item) => item._id !== sessionId))
      notify('Device session revoked')
    } catch (requestError) { setSessionError(requestError.message) }
  }
  const revokeAllSessions = async () => {
    setSessionError('')
    try {
      await api('/auth/sessions', { method: 'DELETE' })
      clearAuthStorage()
      window.location.reload()
    } catch (requestError) { setSessionError(requestError.message) }
  }
  return (
    <div className="page">
      <section className="settings-grid">
        <article className="panel settings-card">
          <PanelHeader title="Profile" subtitle="Account information" />
          <form className="settings-form" onSubmit={submitProfile}>
            <label>Full name<input value={profile.name} onChange={(event) => setProfile({ name: event.target.value })} /></label>
            <label>Email<input value={user?.email || ''} disabled /></label>
            {error && <div className="inline-error">{error}</div>}
            <button className="primary-button" type="submit">Save profile</button>
          </form>
        </article>
        {['admin', 'company_admin'].includes(user?.role) && <article className="panel settings-card">
          <PanelHeader title="Company" subtitle="Workspace identity" />
          {companyError
            ? <div className="integration-status-error" role="alert">{companyError}<button type="button" className="secondary-button" onClick={() => setCompanyReload((value) => value + 1)}>Retry</button></div>
            : <form className="settings-form" onSubmit={submitCompany}>
              <label>Company name<input required value={company.name} disabled={companyLoading} onChange={(event) => setCompany({ ...company, name: event.target.value })} /></label>
              <label>Business email<input type="email" value={company.businessEmail} disabled={companyLoading} onChange={(event) => setCompany({ ...company, businessEmail: event.target.value })} /></label>
              <label>Industry<input value={company.industry} disabled={companyLoading} onChange={(event) => setCompany({ ...company, industry: event.target.value })} /></label>
              <label>Website<input type="url" value={company.website} disabled={companyLoading} onChange={(event) => setCompany({ ...company, website: event.target.value })} /></label>
              <label>Business phone<input type="tel" value={company.phone} disabled={companyLoading} onChange={(event) => setCompany({ ...company, phone: event.target.value })} /></label>
              <label>Country<input value={company.country} disabled={companyLoading} onChange={(event) => setCompany({ ...company, country: event.target.value })} /></label>
              {error && <div className="inline-error" role="alert">{error}</div>}
              <button className="primary-button" type="submit" disabled={companyLoading || companySaving}>{companySaving ? 'Saving...' : 'Save company'}</button>
            </form>}
        </article>}
        <article className="panel settings-card">
          <PanelHeader title="WhatsApp integration" subtitle="Backend configuration; secret values are never exposed" />
          {whatsappStatusError
            ? <div className="integration-status-error" role="alert">Could not check WhatsApp configuration: {whatsappStatusError}</div>
            : !whatsappStatus
              ? <LoadingState label="Checking backend configuration" />
              : <>
                <div className="integration-status">
                  <span className={`status-dot ${whatsappStatus.outbound.configured ? 'ready' : 'not-ready'}`} />
                  <div>
                    <strong>Outbound messages: {whatsappStatus.outbound.configured ? `Configured (${whatsappStatus.provider})` : 'Not configured'}</strong>
                    <p>{whatsappStatus.outbound.configured ? 'Twilio credentials and sender are set; connectivity has not been tested.' : `Missing: ${whatsappStatus.outbound.missing.join(', ')}`}</p>
                  </div>
                </div>
                <div className="integration-status">
                  <span className={`status-dot ${whatsappStatus.webhook.configured ? 'ready' : 'not-ready'}`} />
                  <div>
                    <strong>Inbound webhook: {whatsappStatus.webhook.configured ? 'Twilio signature verification configured' : 'Not configured'}</strong>
                    <p>{whatsappStatus.webhook.configured ? 'TWILIO_WEBHOOK_URL is set.' : `Missing: ${whatsappStatus.webhook.missing.join(', ')}`} Signature verification: {whatsappStatus.webhook.signatureVerificationEnabled ? 'enabled' : 'disabled'}</p>
                  </div>
                </div>
              </>}
          <a className="secondary-button" href={`${API_BASE_URL}/api/health`} target="_blank" rel="noreferrer">Check API health</a>
        </article>
        <article className="panel settings-card">
          <PanelHeader title="Telegram integration" subtitle="Each bot is explicitly mapped to this company workspace" />
          {['admin', 'company_admin'].includes(user?.role) ? <>
            <form className="settings-form" onSubmit={submitTelegramIntegration}>
              <label>Telegram bot token
                <input
                  type="password"
                  autoComplete="off"
                  value={telegramToken}
                  onChange={(event) => setTelegramToken(event.target.value)}
                  placeholder="Paste the token from BotFather"
                  required
                />
              </label>
              <p className="integration-notice">The backend encrypts the token and configures a verified HTTPS webhook. It is not shown again.</p>
              {telegramError && <div className="integration-status-error" role="alert">{telegramError}<button type="button" className="secondary-button" onClick={() => setTelegramReload((value) => value + 1)}>Retry</button></div>}
              <button className="primary-button" type="submit" disabled={telegramBusy}>{telegramBusy ? 'Connecting...' : 'Connect Telegram bot'}</button>
            </form>
            {telegramError && <div className="integration-status-error" role="alert">{telegramError}</div>}
            {telegramLoading
              ? <LoadingState label="Loading Telegram integrations" />
              : <div className="team-list">
              {telegramIntegrations.map((integration) => (
                <article className="team-row" key={integration._id}>
                  <div className={`status-dot ${integration.status === 'active' ? 'ready' : 'not-ready'}`} />
                  <div className="team-member">
                    <strong>{integration.botUsername ? `@${integration.botUsername}` : 'Telegram bot'}</strong>
                    <span>{integration.status}{integration.lastError ? ` · ${integration.lastError}` : ''}</span>
                  </div>
                  {integration.status !== 'active' && <button className="secondary-button" type="button" disabled={telegramBusy} onClick={() => activateTelegramIntegration(integration._id)}>Retry</button>}
                  <button className="danger-button" type="button" disabled={telegramBusy} onClick={() => removeTelegramIntegration(integration._id)}>Disconnect</button>
                </article>
              ))}
              {telegramIntegrations.length === 0 && <p className="integration-status-error">No Telegram bots are connected.</p>}
              </div>}
          </> : <p className="integration-status-error">Only Company Admins can configure messaging providers.</p>}
        </article>
        <article className="panel settings-card">
          <PanelHeader title="Active sessions" subtitle="Review and revoke access on individual devices" />
          {sessionError && <div className="integration-status-error" role="alert">{sessionError}<button type="button" className="secondary-button" onClick={() => setSessionReload((value) => value + 1)}>Retry</button></div>}
          {sessionsLoading
            ? <LoadingState label="Loading active sessions" />
            : <div className="team-list">
            {sessions.map((session) => (
              <article className="team-row session-row" key={session._id}>
                <div className="team-member">
                  <strong>{session.current ? 'This device' : (session.userAgent || 'Device session')}</strong>
                  <span>Last active {new Date(session.lastUsedAt || session.createdAt).toLocaleString()}</span>
                </div>
                {session.current
                  ? <span className="session-current">Current</span>
                  : <button className="danger-button" type="button" onClick={() => revokeSession(session._id, false)}>Revoke</button>}
              </article>
            ))}
            {sessions.length === 0 && !sessionError && <p className="integration-status-error">No active device sessions.</p>}
            </div>}
          {sessions.length > 0 && <button className="danger-button session-revoke-all" type="button" onClick={revokeAllSessions}>Sign out all devices</button>}
        </article>
      </section>
    </div>
  )
}

function ProfilePage({ user, notify, active }) {
  return <SettingsPage user={user} notify={notify} active={active} />
}

function DirectoryDashboard({ user, onLogout, onAuthenticated, notify }) {
  const [companies, setCompanies] = useState([])
  const [requests, setRequests] = useState([])
  const [search, setSearch] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [busyCompanyId, setBusyCompanyId] = useState('')
  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const requestResponse = await api('/directory/requests')
      setRequests(requestResponse.data)
      if (requestResponse.data.some((request) => request.status === 'approved')) {
        const current = await api('/auth/me')
        if (current.data.role !== 'normal_user' && current.data.companyId) {
          saveAuthUser(current.data)
          onAuthenticated(current.data)
          return
        }
      }
      const companyResponse = await api(`/directory/companies?search=${encodeURIComponent(search)}`)
      setCompanies(companyResponse.data)
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setLoading(false)
    }
  }, [onAuthenticated, search])
  useEffect(() => { load() }, [load])

  const requestMembership = async (companyId) => {
    setBusyCompanyId(companyId)
    try {
      const response = await api(`/directory/companies/${companyId}/join`, { method: 'POST', body: JSON.stringify({}) })
      notify(response.message)
      await load()
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setBusyCompanyId('')
    }
  }
  const requestByCompany = new Map(requests.slice().reverse().map((request) => [
    String(request.companyId?._id || request.companyId),
    request,
  ]))

  return (
    <div className="directory-shell">
      <header className="directory-header">
        <div><p className="eyebrow">HEADPLUS</p><h1>Company directory</h1></div>
        <div className="directory-user"><span>{user.name}</span><button type="button" className="secondary-button" onClick={onLogout}>Sign out</button></div>
      </header>
      <main className="directory-content">
        <section className="directory-intro">
          <p className="eyebrow">FIND YOUR WORKSPACE</p>
          <h2>Choose the company you work with.</h2>
          <p>Request membership to an approved workspace. You won’t see company data until its administrator approves your request.</p>
        </section>
        <section className="panel directory-panel">
          <div className="directory-toolbar">
            <label className="search-box"><Icon name="search" /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search approved companies" /></label>
            <button type="button" className="secondary-button" onClick={load} disabled={loading}>Refresh</button>
          </div>
          {error && <div className="inline-error" role="alert">{error}<button type="button" className="secondary-button" onClick={load}>Retry</button></div>}
          {loading
            ? <LoadingState label="Loading approved companies" />
            : companies.length === 0
              ? <div className="empty-state"><strong>No approved companies found</strong><p>Try a different search, or check back later.</p></div>
              : <div className="directory-grid">
                {companies.map((company) => {
                  const request = requestByCompany.get(String(company._id))
                  return <article className="directory-company" key={company._id}>
                    <div className="directory-company-heading"><span className="mini-avatar">{company.name?.charAt(0) || 'C'}</span><div><h3>{company.name}</h3><span>{company.industry || 'Company workspace'}{company.country ? ` · ${company.country}` : ''}</span></div></div>
                    {company.website && <a href={company.website} target="_blank" rel="noreferrer">{company.website}</a>}
                    <div className="directory-company-footer">
                      {request
                        ? <span className={`membership-status ${request.status}`}>{request.status === 'pending' ? 'Pending' : request.status === 'approved' ? 'Approved' : 'Rejected'}</span>
                        : <span className="membership-status">No request</span>}
                      {request?.status === 'pending'
                        ? <button type="button" className="secondary-button" disabled>Request pending</button>
                        : <button type="button" className="primary-button" disabled={busyCompanyId === String(company._id)} onClick={() => requestMembership(String(company._id))}>{busyCompanyId === String(company._id) ? 'Submitting...' : request?.status === 'rejected' ? 'Request again' : 'Request to join'}</button>}
                    </div>
                  </article>
                })}
              </div>}
        </section>
        {requests.length > 0 && <section className="panel directory-panel">
          <PanelHeader title="Your membership requests" subtitle="Status updates from company administrators" />
          <div className="membership-history">{requests.map((request) => <article key={request._id}>
            <div><strong>{request.companyId?.name || 'Company workspace'}</strong><span>Submitted {new Date(request.createdAt).toLocaleDateString()}</span></div>
            <span className={`membership-status ${request.status}`}>{request.status.charAt(0).toUpperCase() + request.status.slice(1)}</span>
            {request.reviewNote && <p>{request.reviewNote}</p>}
          </article>)}</div>
        </section>}
      </main>
    </div>
  )
}

function SuperAdminDashboard({ user, onLogout, notify }) {
  const [overview, setOverview] = useState(null)
  const [registrations, setRegistrations] = useState([])
  const [companies, setCompanies] = useState([])
  const [view, setView] = useState('requests')
  const [requestStatus, setRequestStatus] = useState('pending')
  const [companyStatus, setCompanyStatus] = useState('all')
  const [search, setSearch] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState('')
  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [overviewResponse, requestResponse, companyResponse] = await Promise.all([
        api('/platform/overview'),
        api(`/platform/company-registrations?status=${view === 'requests' ? requestStatus : 'all'}&search=${encodeURIComponent(search)}`),
        api(`/platform/companies?status=${companyStatus}&search=${encodeURIComponent(search)}`),
      ])
      setOverview(overviewResponse.data)
      setRegistrations(requestResponse.data)
      setCompanies(companyResponse.data)
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setLoading(false)
    }
  }, [companyStatus, requestStatus, search, view])
  useEffect(() => { load() }, [load])
  const approveRegistration = async (registration) => {
    if (!window.confirm(`Approve ${registration.companyName} and activate ${registration.ownerName} as Company Admin?`)) return
    setBusyId(String(registration._id))
    try {
      const response = await api(`/platform/company-registrations/${registration._id}/approve`, { method: 'POST', body: JSON.stringify({}) })
      notify(response.message)
      await load()
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setBusyId('')
    }
  }
  const rejectRegistration = async (registration) => {
    if (!window.confirm(`Reject the company application for ${registration.companyName}?`)) return
    setBusyId(String(registration._id))
    try {
      const response = await api(`/platform/company-registrations/${registration._id}/reject`, {
        method: 'POST',
        body: JSON.stringify({ reason: 'Rejected by platform administrator.' }),
      })
      notify(response.message)
      await load()
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setBusyId('')
    }
  }
  const toggleCompanyStatus = async (company) => {
    const nextStatus = company.status === 'suspended' ? 'active' : 'suspended'
    if (!window.confirm(`${nextStatus === 'suspended' ? 'Suspend' : 'Reactivate'} ${company.name}?`)) return
    setBusyId(String(company._id))
    try {
      await api(`/platform/companies/${company._id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      })
      notify(`Company ${nextStatus === 'suspended' ? 'suspended' : 'reactivated'}`)
      await load()
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setBusyId('')
    }
  }
  return (
    <div className="platform-shell">
      <header className="platform-header">
        <div><p className="eyebrow">HEADPLUS PLATFORM</p><h1>Super Admin</h1></div>
        <div className="platform-user"><span>{user.name}</span><button type="button" className="secondary-button" onClick={onLogout}>Sign out</button></div>
      </header>
      <main className="platform-content">
        {error && <div className="inline-error" role="alert">{error}<button type="button" className="secondary-button" onClick={load}>Retry</button></div>}
        {loading ? <LoadingState label="Loading platform overview" /> : overview && <>
          <section className="stats-grid">
            <StatCard label="Companies" value={overview.totals.companies} tone="purple" />
            <StatCard label="Pending applications" value={overview.totals.pendingRegistrations} tone="orange" />
            <StatCard label="Suspended" value={overview.totals.suspendedCompanies} tone="blue" />
            <StatCard label="Users" value={overview.totals.users} tone="blue" />
            <StatCard label="Leads" value={overview.totals.leads} tone="green" />
          </section>
          <section className="panel platform-companies">
            <div className="platform-workspace-toolbar">
              <div className="platform-tabs" role="tablist" aria-label="Platform management">
                <button type="button" className={view === 'requests' ? 'active' : ''} onClick={() => setView('requests')}>Company applications</button>
                <button type="button" className={view === 'companies' ? 'active' : ''} onClick={() => setView('companies')}>Companies</button>
              </div>
              <label className="search-box"><Icon name="search" /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search companies or owners" /></label>
              {view === 'requests'
                ? <select aria-label="Application status" value={requestStatus} onChange={(event) => setRequestStatus(event.target.value)}><option value="pending">Pending</option><option value="all">Registration history</option><option value="approved">Approved</option><option value="rejected">Rejected</option></select>
                : <select aria-label="Company status" value={companyStatus} onChange={(event) => setCompanyStatus(event.target.value)}><option value="all">All companies</option><option value="active">Active</option><option value="suspended">Suspended</option></select>}
              <button type="button" className="secondary-button" onClick={load}>Refresh</button>
            </div>
            {view === 'requests' ? (
              registrations.length === 0
                ? <div className="empty-state"><strong>No company applications found</strong><p>New registration requests will appear here.</p></div>
                : <div className="registration-list">{registrations.map((registration) => (
                  <article className="registration-card" key={registration._id}>
                    <div className="registration-card-heading"><div><p className="eyebrow">{registration.status.toUpperCase()}</p><h2>{registration.companyName}</h2></div><span className={`membership-status ${registration.status}`}>{registration.status}</span></div>
                    <div className="registration-details">
                      <p><strong>Owner</strong>{registration.ownerName}</p><p><strong>Owner email</strong>{registration.ownerEmail}</p>
                      <p><strong>Business email</strong>{registration.businessEmail}</p><p><strong>Industry</strong>{registration.industry}</p>
                      <p><strong>Country</strong>{registration.country}</p><p><strong>Phone</strong>{registration.phone || '—'}</p>
                      <p><strong>Website</strong>{registration.website || '—'}</p><p><strong>Submitted</strong>{new Date(registration.createdAt).toLocaleString()}</p>
                      {registration.reviewNote && <p><strong>Review note</strong>{registration.reviewNote}</p>}
                    </div>
                    {registration.status === 'pending' && <div className="modal-actions"><button type="button" className="danger-button" disabled={busyId === String(registration._id)} onClick={() => rejectRegistration(registration)}>Reject</button><button type="button" className="primary-button" disabled={busyId === String(registration._id)} onClick={() => approveRegistration(registration)}>{busyId === String(registration._id) ? 'Processing...' : 'Approve company'}</button></div>}
                  </article>
                ))}</div>
            ) : (
              companies.length === 0
                ? <div className="empty-state"><strong>No companies found</strong><p>Try changing the status filter or search.</p></div>
                : <div className="table-wrap"><table><thead><tr><th>Company</th><th>Business email</th><th>Industry</th><th>Status</th><th>Registered</th><th>Action</th></tr></thead><tbody>{companies.map((company) => <tr key={company._id}>
                  <td><strong>{company.name}</strong><small>{company.slug}</small></td><td>{company.businessEmail || '—'}</td><td>{company.industry || '—'}</td>
                  <td><span className={`membership-status ${company.status === 'suspended' ? 'rejected' : 'approved'}`}>{company.status || 'active'}</span></td><td>{new Date(company.createdAt).toLocaleDateString()}</td>
                  <td><button type="button" className={company.status === 'suspended' ? 'secondary-button' : 'danger-button'} disabled={busyId === String(company._id)} onClick={() => toggleCompanyStatus(company)}>{company.status === 'suspended' ? 'Reactivate' : 'Suspend'}</button></td>
                </tr>)}</tbody></table></div>
            )}
          </section>
        </>}
      </main>
    </div>
  )
}

export default function App() {
  const storedUser = useMemo(() => {
    return getAuthUser()
  }, [])
  const [user, setUser] = useState(storedUser)
  const [tokenState, setTokenState] = useState(Boolean(storedUser))
  const [sessionReady, setSessionReady] = useState(false)
  const [active, setActive] = useState('dashboard')
  const [visitedPages, setVisitedPages] = useState(() => new Set(['dashboard']))
  const [toast, setToast] = useState('')
  const [sessionMessage, setSessionMessage] = useState('')
  useEffect(() => {
    let active = true
    api('/auth/me')
      .then(async (response) => {
        if (!active) return
        if (getAuthToken()) {
          await api('/auth/migrate-session', { method: 'POST' })
          clearAuthStorage()
        }
        saveAuthUser(response.data)
        setUser(response.data)
        setTokenState(true)
      })
      .catch(() => {
        if (!active) return
        clearAuthStorage()
        setUser(null)
        setTokenState(false)
      })
      .finally(() => {
        if (active) setSessionReady(true)
      })
    return () => { active = false }
  }, [])
  useEffect(() => {
    const handleSessionExpired = () => {
      clearAuthStorage()
      setUser(null)
      setTokenState(null)
      setActive('dashboard')
      setSessionMessage('Your session expired. Please sign in again.')
    }
    window.addEventListener('dealpulse:session-expired', handleSessionExpired)
    return () => window.removeEventListener('dealpulse:session-expired', handleSessionExpired)
  }, [])
  const notify = (message) => setToast(message)
  const navigate = (page) => {
    setVisitedPages((visited) => visited.has(page) ? visited : new Set([...visited, page]))
    setActive(page)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }
  const logout = async () => {
    try { await api('/auth/logout', { method: 'POST' }) }
    catch (error) { notify(error.message || 'Could not revoke the server session.') }
    clearAuthStorage()
    setUser(null)
    setTokenState(null)
    setActive('dashboard')
    setSessionMessage('')
  }
  if (!sessionReady) return <div className="login-page"><LoadingState label="Restoring session" /></div>
  if (!user || !tokenState) return <><Login sessionMessage={sessionMessage} onAuthenticated={(authenticatedUser) => { setUser(authenticatedUser); setTokenState(true); setSessionMessage('') }} /><Toast message={toast} onClose={() => setToast('')} /></>
  if (user.role === 'super_admin') return <><SuperAdminDashboard user={user} onLogout={logout} notify={notify} /><Toast message={toast} onClose={() => setToast('')} /></>
  if (user.role === 'normal_user') return <><DirectoryDashboard user={user} onLogout={logout} onAuthenticated={(updatedUser) => { setUser(updatedUser); setTokenState(true) }} notify={notify} /><Toast message={toast} onClose={() => setToast('')} /></>
  if (!user.companyId) return <div className="directory-shell"><header className="directory-header"><div><p className="eyebrow">HEADPLUS</p><h1>Workspace access required</h1></div><button type="button" className="secondary-button" onClick={logout}>Sign out</button></header><main className="directory-content"><div className="empty-state"><strong>This account is not assigned to an active company workspace.</strong><p>Ask your workspace administrator for an invitation or request membership from a normal user account.</p></div></main></div>
  const pages = [
    ['dashboard', <Dashboard key="dashboard" onNavigate={navigate} active={active === 'dashboard'} />],
    ['leads', <LeadsPage key="leads" notify={notify} active={active === 'leads'} />],
    ['customers', <CustomersPage key="customers" notify={notify} active={active === 'customers'} />],
    ['conversations', <ConversationsPage key="conversations" notify={notify} active={active === 'conversations'} />],
    ['intelligence', <IntelligencePage key="intelligence" notify={notify} active={active === 'intelligence'} />],
    ['analytics', <AnalyticsPage key="analytics" active={active === 'analytics'} />],
    ['follow-ups', <FollowUpsPage key="follow-ups" notify={notify} active={active === 'follow-ups'} />],
    ['team', <TeamPage key="team" user={user} notify={notify} active={active === 'team'} />],
    ['profile', <ProfilePage key="profile" user={user} notify={notify} active={active === 'profile'} />],
  ]
  return <div className="app-shell"><Sidebar active={active} onChange={navigate} user={user} onLogout={logout} /><main className="main-content">{pages.map(([id, page]) => visitedPages.has(id) && <div className="cached-page" key={id} hidden={active !== id}>{page}</div>)}</main><Toast message={toast} onClose={() => setToast('')} /></div>
}
