import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { supabase, rpc, message } from '../lib/supabase';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../../../src/lib/config';
import { useAuth } from '../lib/auth';
import { money, monthLabel, periodsFor, todayIso, periodLabel } from '../lib/periods';
import { Empty, Modal, Notice, Stat, Status } from '../components/ui';
import { PeriodTable, PERIOD_SELECT } from './Approvals';

function useData() {
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    const [orgs, members, placements, periods, invoices] = await Promise.all([
      supabase.from('v2_orgs').select('*').order('name'),
      supabase.from('v2_members').select('*').order('full_name'),
      supabase.from('v2_placements').select('*, v2_orgs(name)').order('start_date', { ascending: false }),
      supabase.from('v2_periods').select(PERIOD_SELECT).order('period_start', { ascending: false }).limit(1000),
      supabase.from('v2_invoices').select('*, v2_orgs(name)').order('month', { ascending: false }),
    ]);
    const err = [orgs, members, placements, periods, invoices].find((r) => r.error);
    if (err) setError(err.error.message);
    setD({ orgs: orgs.data || [], members: members.data || [], placements: placements.data || [], periods: periods.data || [], invoices: invoices.data || [] });
  }, []);
  useEffect(() => { load(); }, [load]);
  return { d, error, load };
}

const clientsOf = (d) => d.orgs.filter((o) => o.kind === 'client');

export function OpsOverview() {
  const { d, error } = useData();
  if (!d) return <div className="loading">Loading…</div>;
  const today = todayIso();
  const rows = clientsOf(d).map((o) => {
    const ps = d.periods.filter((p) => p.org_id === o.id);
    const pls = d.placements.filter((p) => p.org_id === o.id && p.active);
    const missing = pls.filter((pl) => {
      const cur = periodsFor(pl, today)[1] || periodsFor(pl, today)[0]; // last completed period
      return cur && !ps.some((p) => p.placement_id === pl.id && p.period_start === cur.start && p.status !== 'draft');
    }).length;
    return {
      o,
      placements: pls.length,
      waiting: ps.filter((p) => p.status === 'submitted').length,
      returned: ps.filter((p) => p.status === 'queried').length,
      toInvoice: ps.filter((p) => p.status === 'approved' && !p.invoice_id).length,
      missing,
    };
  });
  const sum = (k) => rows.reduce((t, r) => t + r[k], 0);
  return (
    <div className="page">
      <h1>Overview</h1>
      {error && <Notice tone="bad">{error}</Notice>}
      <div className="stats">
        <Stat label="Clients" value={rows.length} />
        <Stat label="Active placements" value={sum('placements')} />
        <Stat label="Awaiting approval" value={sum('waiting')} tone={sum('waiting') ? 'warn' : ''} />
        <Stat label="Returned to contractor" value={sum('returned')} tone={sum('returned') ? 'bad' : ''} />
        <Stat label="Approved, not invoiced" value={sum('toInvoice')} />
      </div>
      {rows.length === 0 ? <Empty>No clients yet. Add one under Clients.</Empty> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Client</th><th className="num">Placements</th><th className="num">Last week not submitted</th><th className="num">Awaiting approval</th><th className="num">Returned</th><th className="num">To invoice</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.o.id}><td><Link to={`/ops/clients/${r.o.id}`}><b>{r.o.name}</b></Link>{r.o.is_test && <em className="fc">test</em>}</td><td className="num">{r.placements}</td><td className="num">{r.missing}</td><td className="num">{r.waiting}</td><td className="num">{r.returned}</td><td className="num">{r.toInvoice}</td></tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function OpsTimesheets() {
  const { d, error, load } = useData();
  const [client, setClient] = useState('');
  const [status, setStatus] = useState('submitted');
  if (!d) return <div className="loading">Loading…</div>;
  const rows = d.periods.filter((p) => (!client || p.org_id === client) && (!status || p.status === status) && p.status !== 'draft');
  return (
    <div className="page">
      <h1>Timesheets</h1>
      {error && <Notice tone="bad">{error}</Notice>}
      <div className="filters">
        <label>Client<select value={client} onChange={(e) => setClient(e.target.value)}><option value="">All clients</option>{clientsOf(d).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>
        <label>Status<select value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All</option><option value="submitted">Awaiting approval</option><option value="queried">Returned</option><option value="approved">Approved</option></select></label>
      </div>
      {rows.length === 0 ? <Empty>No timesheets match.</Empty> : <PeriodTable rows={rows} onChanged={load} mode="ops" />}
    </div>
  );
}

export function OpsInvoices() {
  const { d, error, load } = useData();
  const [msg, setMsg] = useState(null);
  if (!d) return <div className="loading">Loading…</div>;
  const months = {};
  for (const p of d.periods) {
    if (p.status === 'draft') continue;
    const k = `${p.org_id}|${p.period_start.slice(0, 7)}-01`;
    (months[k] ||= { org: p.v2_orgs?.name, org_id: p.org_id, month: `${p.period_start.slice(0, 7)}-01`, weeks: 0, approved: 0, invoiced: 0, value: {} });
    const m = months[k];
    m.weeks += 1;
    if (p.status === 'approved') m.approved += 1;
    if (p.invoice_id) m.invoiced += 1;
    const c = p.v2_placements?.currency || 'GBP';
    m.value[c] = (m.value[c] || 0) + Number(p.value);
  }
  const list = Object.values(months).sort((a, b) => (a.month < b.month ? 1 : -1));

  async function raise(m) {
    setMsg(null);
    try { await rpc('v2_raise_invoice', { p_org: m.org_id, p_month: m.month }); setMsg({ tone: 'good', text: `Invoice raised for ${m.org}, ${monthLabel(m.month)}.` }); await load(); }
    catch (e) { setMsg({ tone: 'bad', text: e.message }); }
  }

  return (
    <div className="page">
      <h1>Invoicing</h1>
      <p className="muted">Each client's approved weeks in a month are combined into one invoice. A month can be invoiced once every week in it is approved.</p>
      {error && <Notice tone="bad">{error}</Notice>}
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      {list.length === 0 ? <Empty>No submitted weeks yet.</Empty> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Month</th><th>Client</th><th className="num">Weeks</th><th className="num">Approved</th><th className="num">Value</th><th /></tr></thead>
            <tbody>{list.map((m) => {
              const ready = m.approved === m.weeks && m.invoiced < m.weeks;
              return (
                <tr key={m.org_id + m.month}>
                  <td>{monthLabel(m.month)}</td><td>{m.org}</td><td className="num">{m.weeks}</td><td className="num">{m.approved}</td>
                  <td className="num">{Object.entries(m.value).map(([c, v]) => money(v, c)).join(' + ')}</td>
                  <td>{m.invoiced === m.weeks ? <span className="pill good">Invoiced</span> : <button className="btn sm primary" disabled={!ready} title={ready ? '' : 'Every week must be approved first'} onClick={() => raise(m)}>Raise invoice</button>}</td>
                </tr>
              );
            })}</tbody>
          </table>
        </div>
      )}
      <h2>Invoices raised</h2>
      {d.invoices.length === 0 ? <Empty>None yet.</Empty> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Month</th><th>Client</th><th className="num">Days</th><th className="num">Total</th></tr></thead>
          <tbody>{d.invoices.map((i) => <tr key={i.id}><td>{monthLabel(i.month)}</td><td>{i.v2_orgs?.name}</td><td className="num">{Number(i.days)}</td><td className="num">{money(i.total, i.currency)}</td></tr>)}</tbody>
        </table></div>
      )}
    </div>
  );
}

export function OpsClients() {
  const { d, error, load } = useData();
  const [form, setForm] = useState({ name: '', domain: '', test: true });
  const [msg, setMsg] = useState(null);
  if (!d) return <div className="loading">Loading…</div>;
  async function create(e) {
    e.preventDefault(); setMsg(null);
    try { await rpc('v2_create_org', { p_name: form.name, p_domain: form.domain, p_is_test: form.test }); setForm({ name: '', domain: '', test: true }); setMsg({ tone: 'good', text: 'Client added.' }); await load(); }
    catch (err) { setMsg({ tone: 'bad', text: err.message }); }
  }
  return (
    <div className="page">
      <h1>Clients</h1>
      {error && <Notice tone="bad">{error}</Notice>}
      <div className="table-wrap"><table className="table">
        <thead><tr><th>Name</th><th>Email domain</th><th className="num">Approvers</th><th className="num">Placements</th><th>Type</th></tr></thead>
        <tbody>{clientsOf(d).map((o) => (
          <tr key={o.id}><td><Link to={`/ops/clients/${o.id}`}><b>{o.name}</b></Link>{o.is_test && <em className="fc">test</em>}</td><td>{o.email_domain || <span className="muted">any</span>}</td>
            <td className="num">{d.members.filter((m) => m.org_id === o.id && m.active).length}</td>
            <td className="num">{d.placements.filter((p) => p.org_id === o.id && p.active).length}</td>
            <td>{o.is_test ? 'Test' : 'Live'}</td></tr>
        ))}</tbody>
      </table></div>
      <form className="card stack narrow" onSubmit={create}>
        <h2>Add a client</h2>
        <label>Company name<input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required /></label>
        <label>Email domain<input value={form.domain} placeholder="company.com" onChange={(e) => setForm({ ...form, domain: e.target.value })} /></label>
        <p className="muted small">Approvers must have an email address on this domain. Test clients skip the check.</p>
        <label className="check"><input type="checkbox" checked={form.test} onChange={(e) => setForm({ ...form, test: e.target.checked })} /> Test client</label>
        <button className="btn primary">Add client</button>
        {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      </form>
    </div>
  );
}

export function OpsPeople() {
  const { d, error, load } = useData();
  const { session, user } = useAuth();
  const [form, setForm] = useState({ email: '', name: '', org: '', role: 'contractor', test: true });
  const [msg, setMsg] = useState(null);
  const [link, setLink] = useState(null);
  const [busy, setBusy] = useState(false);
  if (!d) return <div className="loading">Loading…</div>;
  const orgById = Object.fromEntries(d.orgs.map((o) => [o.id, o]));
  const agency = d.orgs.find((o) => o.kind === 'agency');
  const org = form.org || agency?.id;
  const roleOptions = orgById[org]?.kind === 'client' ? [['approver', 'Approver'], ['client_admin', 'Client administrator']] : [['contractor', 'Contractor'], ['ops', 'Operations'], ['admin', 'Administrator']];

  async function add(e) {
    e.preventDefault(); setMsg(null); setLink(null); setBusy(true);
    try {
      let out = {};
      try {
        // Existing account: just add the membership. The live profile is never touched.
        await rpc('v2_set_member', { p_email: form.email, p_org: org, p_role: form.role, p_full_name: form.name });
      } catch (first) {
        if (!/No account/i.test(first.message)) throw first;
        // New person: create the account (staff only, MFA checked server side), then add the membership.
        const res = await fetch(`${SUPABASE_URL}/functions/v1/admin-users`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}`, apikey: SUPABASE_ANON_KEY },
          body: JSON.stringify({ action: 'invite', email: form.email, full_name: form.name, role: orgById[org]?.kind === 'client' ? 'client' : 'candidate', is_test: form.test }),
        });
        out = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(out.error || 'Could not create the account');
        await rpc('v2_set_member', { p_email: form.email, p_org: org, p_role: form.role, p_full_name: form.name });
      }
      setMsg({ tone: 'good', text: `${form.name || form.email} added.` });
      if (out.setup_link) setLink(out.setup_link);
      setForm({ ...form, email: '', name: '' });
      await load();
    } catch (err) { setMsg({ tone: 'bad', text: message(err) }); }
    setBusy(false);
  }

  async function deactivate(m) {
    if (!window.confirm(`Remove ${m.full_name || m.email} from ${orgById[m.org_id]?.name}?`)) return;
    try { await rpc('v2_remove_member', { p_user: m.user_id, p_org: m.org_id }); await load(); } catch (err) { setMsg({ tone: 'bad', text: err.message }); }
  }

  const ROLE = { contractor: 'Contractor', approver: 'Approver', client_admin: 'Client administrator', ops: 'Operations', admin: 'Administrator' };
  return (
    <div className="page">
      <h1>People</h1>
      {error && <Notice tone="bad">{error}</Notice>}
      <div className="table-wrap"><table className="table">
        <thead><tr><th>Name</th><th>Email</th><th>Organisation</th><th>Role</th><th /></tr></thead>
        <tbody>{d.members.filter((m) => m.active).map((m) => (
          <tr key={m.user_id + m.org_id}><td>{m.full_name || '—'}</td><td>{m.email}</td><td>{orgById[m.org_id]?.name}</td><td>{ROLE[m.role]}</td>
            <td>{m.user_id !== user.id && <button className="btn sm ghost" onClick={() => deactivate(m)}>Remove</button>}</td></tr>
        ))}</tbody>
      </table></div>
      <form className="card stack narrow" onSubmit={add}>
        <h2>Add a person</h2>
        <label>Organisation<select value={org} onChange={(e) => { const k = orgById[e.target.value]?.kind; setForm({ ...form, org: e.target.value, role: k === 'client' ? 'approver' : 'contractor' }); }}>
          {d.orgs.map((o) => <option key={o.id} value={o.id}>{o.name}{o.kind === 'agency' ? ' (JumbiTech)' : ''}</option>)}
        </select></label>
        <label>Role<select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>{roleOptions.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        <label>Full name<input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required /></label>
        <label>Email<input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required /></label>
        <label className="check"><input type="checkbox" checked={form.test} onChange={(e) => setForm({ ...form, test: e.target.checked })} /> Test account (hidden from live lists)</label>
        <p className="muted small">New accounts get a set up link. Existing accounts are simply added to the organisation.</p>
        <button className="btn primary" disabled={busy}>{busy ? 'Adding…' : 'Add person'}</button>
        {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
        {link && <Notice tone="warn">Set up link for the new account (send it to them securely; it works once): <input readOnly value={link} onFocus={(e) => e.target.select()} /></Notice>}
      </form>
    </div>
  );
}

export function OpsPlacements() {
  const { d, error, load } = useData();
  const [edit, setEdit] = useState(null);
  if (!d) return <div className="loading">Loading…</div>;
  const contractors = d.members.filter((m) => m.role === 'contractor' && m.active);
  return (
    <div className="page">
      <div className="page-head"><h1>Placements</h1><button className="btn primary" onClick={() => setEdit({})}>New placement</button></div>
      {error && <Notice tone="bad">{error}</Notice>}
      {d.placements.length === 0 ? <Empty>No placements yet.</Empty> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Contractor</th><th>Client</th><th>Role</th><th className="num">Day rate</th><th>Approval</th><th>Start</th><th>Status</th><th /></tr></thead>
          <tbody>{d.placements.map((p) => (
            <tr key={p.id}><td>{p.contractor_name}</td><td>{p.v2_orgs?.name}</td><td>{p.role_title}</td><td className="num">{money(p.day_rate, p.currency)}</td>
              <td>{{ client: 'Client', jumbitech: 'JumbiTech', auto: 'Automatic' }[p.approval_mode]}</td><td>{p.start_date}</td><td>{p.active ? 'Active' : 'Ended'}</td>
              <td><button className="btn sm" onClick={() => setEdit(p)}>Edit</button></td></tr>
          ))}</tbody>
        </table></div>
      )}
      {edit && <PlacementForm p={edit} orgs={clientsOf(d)} contractors={contractors} onClose={() => setEdit(null)} onSaved={async () => { setEdit(null); await load(); }} />}
    </div>
  );
}

function PlacementForm({ p, orgs, contractors, onClose, onSaved }) {
  const [f, setF] = useState({
    org: p.org_id || orgs[0]?.id || '', contractor: p.contractor_id || contractors[0]?.user_id || '', title: p.role_title || '',
    rate: p.day_rate ?? '', currency: p.currency || 'GBP', mode: p.approval_mode || 'client', start: p.start_date || todayIso(), end: p.end_date || '', active: p.active ?? true,
  });
  const [error, setError] = useState('');
  async function save(e) {
    e.preventDefault(); setError('');
    try {
      await rpc('v2_save_placement', { p_id: p.id || null, p_org: f.org, p_contractor: f.contractor, p_title: f.title, p_rate: Number(f.rate), p_currency: f.currency, p_mode: f.mode, p_start: f.start, p_end: f.end || null, p_active: f.active });
      await onSaved();
    } catch (err) { setError(err.message); }
  }
  return (
    <Modal title={p.id ? 'Edit placement' : 'New placement'} onClose={onClose}>
      <form className="stack" onSubmit={save}>
        <label>Client<select value={f.org} onChange={(e) => setF({ ...f, org: e.target.value })} required>{orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>
        <label>Contractor<select value={f.contractor} onChange={(e) => setF({ ...f, contractor: e.target.value })} required>{contractors.map((m) => <option key={m.user_id} value={m.user_id}>{m.full_name || m.email}</option>)}</select></label>
        <label>Role title<input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} required /></label>
        <div className="row">
          <label>Day rate<input type="number" min="0" step="0.01" value={f.rate} onChange={(e) => setF({ ...f, rate: e.target.value })} required /></label>
          <label>Currency<select value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })}>{['GBP', 'EUR', 'USD', 'CHF', 'KES', 'ZAR'].map((c) => <option key={c}>{c}</option>)}</select></label>
        </div>
        <label>Who approves<select value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value })}><option value="client">The client</option><option value="jumbitech">JumbiTech</option><option value="auto">Automatic on submission</option></select></label>
        <div className="row">
          <label>Start<input type="date" value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} required /></label>
          <label>End (optional)<input type="date" value={f.end} onChange={(e) => setF({ ...f, end: e.target.value })} /></label>
        </div>
        <label className="check"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Active</label>
        {error && <Notice tone="bad">{error}</Notice>}
        <button className="btn primary">Save placement</button>
      </form>
    </Modal>
  );
}

export function OpsAudit() {
  const [rows, setRows] = useState(null);
  useEffect(() => { supabase.from('v2_audit').select('*').order('at', { ascending: false }).limit(200).then(({ data }) => setRows(data || [])); }, []);
  const fmt = useMemo(() => new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' }), []);
  if (!rows) return <div className="loading">Loading…</div>;
  return (
    <div className="page">
      <h1>Activity</h1>
      {rows.length === 0 ? <Empty>No activity yet.</Empty> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>When</th><th>Action</th><th>Detail</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.id}><td>{fmt.format(new Date(r.at))}</td><td>{r.action}</td><td className="small">{Object.entries(r.detail || {}).map(([k, v]) => `${k}: ${v}`).join(' · ')}</td></tr>)}</tbody>
        </table></div>
      )}
    </div>
  );
}

export { Status, periodLabel };

// One client: engagements, timesheets, people, invoices and activity together.
export function OpsClientDetail() {
  const { id } = useParams();
  const { d, error, load } = useData();
  const [tab, setTab] = useState('engagements');
  const [audit, setAudit] = useState([]);
  useEffect(() => {
    supabase.from('v2_audit').select('*').eq('org_id', id).order('at', { ascending: false }).limit(100).then(({ data }) => setAudit(data || []));
  }, [id]);
  const fmt = useMemo(() => new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' }), []);
  if (!d) return <div className="loading">Loading…</div>;
  const org = d.orgs.find((o) => o.id === id);
  if (!org) return <Empty>Client not found. <Link to="/ops/clients">Back to clients</Link></Empty>;

  const placements = d.placements.filter((p) => p.org_id === id);
  const periods = d.periods.filter((p) => p.org_id === id && p.status !== 'draft');
  const invoices = d.invoices.filter((i) => i.org_id === id);
  const approvers = d.members.filter((m) => m.org_id === id && m.active);
  const active = placements.filter((p) => p.active);
  const month = todayIso().slice(0, 7);
  const sumBy = (rows, f) => {
    const t = {};
    rows.forEach((r) => { const c = f(r).currency || 'GBP'; t[c] = (t[c] || 0) + Number(f(r).value); });
    return Object.entries(t).map(([c, v]) => money(v, c)).join(' + ') || money(0, 'GBP');
  };
  const ROLE = { approver: 'Approver', client_admin: 'Client administrator' };
  const tabs = [['engagements', `Engagements (${placements.length})`], ['timesheets', `Timesheets (${periods.length})`],
    ['people', `People (${approvers.length + new Set(placements.map((p) => p.contractor_id)).size})`], ['invoices', `Invoices (${invoices.length})`], ['activity', 'Activity']];

  return (
    <div className="page">
      <p className="small"><Link to="/ops/clients">Clients</Link> / {org.name}</p>
      <div className="page-head">
        <h1>{org.name}{org.is_test && <em className="fc">test</em>}</h1>
        <span className="muted small">{org.email_domain ? `Approvers on @${org.email_domain}` : 'Any email domain'}</span>
      </div>
      {error && <Notice tone="bad">{error}</Notice>}
      <div className="stats">
        <Stat label="Active engagements" value={active.length} />
        <Stat label="Awaiting approval" value={periods.filter((p) => p.status === 'submitted').length} tone={periods.some((p) => p.status === 'submitted') ? 'warn' : ''} />
        <Stat label="Returned" value={periods.filter((p) => p.status === 'queried').length} tone={periods.some((p) => p.status === 'queried') ? 'bad' : ''} />
        <Stat label="Approved this month" value={sumBy(periods.filter((p) => p.status === 'approved' && p.period_start.slice(0, 7) === month), (p) => ({ currency: p.v2_placements?.currency, value: p.value }))} />
        <Stat label="Invoiced to date" value={sumBy(invoices, (i) => ({ currency: i.currency, value: i.total }))} />
      </div>
      <div className="seg">{tabs.map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div>

      {tab === 'engagements' && (placements.length === 0 ? <Empty>No engagements yet.</Empty> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Contractor</th><th>Role</th><th className="num">Day rate</th><th>Approval</th><th>Start</th><th className="num">Days this month</th><th>Last week</th><th>Status</th></tr></thead>
          <tbody>{placements.map((p) => {
            const ps = d.periods.filter((x) => x.placement_id === p.id);
            const last = ps.sort((a, b) => (a.period_start < b.period_start ? 1 : -1))[0];
            const days = ps.filter((x) => x.period_start.slice(0, 7) === month && x.status !== 'draft').reduce((t, x) => t + Number(x.chargeable_days), 0);
            return (
              <tr key={p.id}><td>{p.contractor_name}</td><td>{p.role_title}</td><td className="num">{money(p.day_rate, p.currency)}</td>
                <td>{{ client: 'Client', jumbitech: 'JumbiTech', auto: 'Automatic' }[p.approval_mode]}</td><td>{p.start_date}</td>
                <td className="num">{days}</td><td>{last ? <Status status={last.status} /> : '—'}</td><td>{p.active ? 'Active' : 'Ended'}</td></tr>
            );
          })}</tbody>
        </table></div>
      ))}
      {tab === 'timesheets' && (periods.length === 0 ? <Empty>No timesheets yet.</Empty> : <PeriodTable rows={periods} onChanged={load} mode="ops" />)}
      {tab === 'people' && (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Name</th><th>Email</th><th>Role</th></tr></thead>
          <tbody>
            {approvers.map((m) => <tr key={m.user_id}><td>{m.full_name}</td><td>{m.email}</td><td>{ROLE[m.role]}</td></tr>)}
            {[...new Map(placements.map((p) => [p.contractor_id, p])).values()].map((p) => {
              const m = d.members.find((x) => x.user_id === p.contractor_id);
              return <tr key={p.contractor_id}><td>{p.contractor_name}</td><td>{m?.email || ''}</td><td>Contractor · {p.role_title}</td></tr>;
            })}
          </tbody>
        </table></div>
      )}
      {tab === 'invoices' && (invoices.length === 0 ? <Empty>No invoices yet.</Empty> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Month</th><th className="num">Days</th><th className="num">Total</th><th>Status</th></tr></thead>
          <tbody>{invoices.map((i) => <tr key={i.id}><td>{monthLabel(i.month)}</td><td className="num">{Number(i.days)}</td><td className="num">{money(i.total, i.currency)}</td><td>{i.status === 'issued' ? 'Issued' : 'Void'}</td></tr>)}</tbody>
        </table></div>
      ))}
      {tab === 'activity' && (audit.length === 0 ? <Empty>No activity yet.</Empty> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>When</th><th>Action</th><th>Detail</th></tr></thead>
          <tbody>{audit.map((r) => <tr key={r.id}><td>{fmt.format(new Date(r.at))}</td><td>{r.action}</td><td className="small">{Object.entries(r.detail || {}).filter(([k]) => k !== 'sample').map(([k, v]) => `${k}: ${v}`).join(' · ')}</td></tr>)}</tbody>
        </table></div>
      ))}
    </div>
  );
}

// Staging only: pick a sample person to act as, to test every journey.
export function OpsViewAs() {
  const { startViewAs } = useAuth();
  const [people, setPeople] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    supabase.rpc('v2_sample_people').then(({ data, error: e }) => { if (e) setError(e.message); setPeople(data || []); });
  }, []);
  if (!people) return <div className="loading">Loading…</div>;
  const groups = {};
  for (const p of people) (groups[p.org_name] ||= { kind: p.org_kind, rows: [] }).rows.push(p);
  const ROLE = { contractor: 'Contractor', approver: 'Approver', client_admin: 'Client administrator' };
  const order = Object.entries(groups).sort(([a, x], [b, y]) => (x.kind === y.kind ? a.localeCompare(b) : x.kind === 'agency' ? -1 : 1));
  return (
    <div className="page">
      <h1>View as</h1>
      <p className="muted">Staging only. Pick any sample person to see the portal exactly as they would, and do what they can do: contractors fill in and submit weeks, approvers approve or return them. Real accounts cannot be viewed as. Your own sign in stays in place, and every action is recorded as you acting as that person.</p>
      {error && <Notice tone="bad">{error}</Notice>}
      {people.length === 0 ? <Empty>No sample people found. Load the sample data first.</Empty> : (
        <div className="viewas-list">
          {order.map(([org, g]) => (
            <section className="card" key={org}>
              <h2>{g.kind === 'agency' ? 'JumbiTech contractors' : org}</h2>
              {g.rows.map((p) => (
                <div className="viewas-person" key={p.user_id + p.org_id}>
                  <span><b>{p.full_name || p.email}</b><br /><span className="muted small">{ROLE[p.role] || p.role}</span></span>
                  <button className="btn sm primary" onClick={() => startViewAs(p.user_id)}>View as</button>
                </div>
              ))}
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
