import { useEffect, useState, useCallback } from 'react';
import { supabase } from '../../lib/supabase';
import { money } from '../../lib/dates';

export default function Placements() {
  const [placements, setPlacements] = useState([]);
  const [candidates, setCandidates] = useState([]);
  const [clients, setClients] = useState([]);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState(null);

  function startEdit(p) {
    setMsg(null);
    setEdit({
      id: p.id,
      role_title: p.role_title || '',
      approval_mode: p.approval_mode,
      timesheet_frequency: p.timesheet_frequency || 'weekly',
      rate_type: p.rate_type || 'daily',
      day_rate: p.day_rate ?? '',
      currency: p.currency || 'GBP',
      start_date: p.start_date || '',
      active: p.active,
    });
  }

  async function saveEdit() {
    setBusy(true); setMsg(null);
    const { id, ...patch } = edit;
    const { error } = await supabase.from('placements').update({
      ...patch,
      day_rate: patch.day_rate === '' ? null : Number(patch.day_rate),
      start_date: patch.start_date || null,
    }).eq('id', id);
    if (error) setMsg({ type: 'err', text: error.message });
    else { setMsg({ type: 'ok', text: 'Placement updated.' }); setEdit(null); load(); }
    setBusy(false);
  }

  const [form, setForm] = useState({
    candidate_id: '', client_id: '', role_title: '', approval_mode: 'jumbitech',
    rate_type: 'daily', timesheet_frequency: 'weekly', day_rate: '', currency: 'GBP', start_date: '',
  });

  const load = useCallback(async () => {
    const [p, c, cl] = await Promise.all([
      supabase.from('placements').select('id, role_title, approval_mode, rate_type, timesheet_frequency, day_rate, currency, active, start_date, profiles!placements_candidate_id_fkey(full_name, email), clients(name)').order('created_at', { ascending: false }),
      supabase.from('profiles').select('id, full_name, email').eq('role', 'candidate').order('full_name'),
      supabase.from('clients').select('id, name').order('name'),
    ]);
    setPlacements(p.data || []);
    setCandidates(c.data || []);
    setClients(cl.data || []);
  }, []);

  useEffect(() => { load(); }, [load]);

  function set(k, v) { setForm((f) => ({ ...f, [k]: v })); }

  async function create() {
    if (!form.candidate_id) { setMsg({ type: 'err', text: 'Select a candidate.' }); return; }
    setBusy(true);
    setMsg(null);
    const { error } = await supabase.from('placements').insert({
      candidate_id: form.candidate_id,
      client_id: form.client_id || null,
      role_title: form.role_title,
      approval_mode: form.approval_mode,
      rate_type: form.rate_type,
      timesheet_frequency: form.timesheet_frequency,
      day_rate: form.day_rate ? Number(form.day_rate) : null,
      currency: form.currency,
      start_date: form.start_date || null,
    });
    if (error) setMsg({ type: 'err', text: error.message });
    else {
      setMsg({ type: 'ok', text: 'Placement created.' });
      setForm({ candidate_id: '', client_id: '', role_title: '', approval_mode: 'jumbitech', rate_type: 'daily', timesheet_frequency: 'weekly', day_rate: '', currency: 'GBP', start_date: '' });
      load();
    }
    setBusy(false);
  }

  return (
    <div>
      <h1>Placements</h1>
      <p className="sub">Candidates engaged with clients, and their commercial terms.</p>
      {msg && <div className={`card ${msg.type}`}>{msg.text}</div>}

      <div className="card">
        <h3 style={{ marginTop: 0 }}>Create a placement</h3>
        <label>Candidate</label>
        <select value={form.candidate_id} onChange={(e) => set('candidate_id', e.target.value)}>
          <option value="">Select candidate</option>
          {candidates.map((c) => <option key={c.id} value={c.id}>{c.full_name || c.email}</option>)}
        </select>
        <label>Client</label>
        <select value={form.client_id} onChange={(e) => set('client_id', e.target.value)}>
          <option value="">None</option>
          {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <label>Role title</label>
        <input type="text" value={form.role_title} onChange={(e) => set('role_title', e.target.value)} />
        <label>Approval mode</label>
        <select value={form.approval_mode} onChange={(e) => set('approval_mode', e.target.value)}>
          <option value="jumbitech">JumbiTech approves</option>
          <option value="client">Client approves</option>
          <option value="auto">Auto-approve</option>
        </select>
        <label>Timesheet frequency</label>
        <select value={form.timesheet_frequency} onChange={(e) => set('timesheet_frequency', e.target.value)}>
          <option value="weekly">Weekly (one sheet per week)</option>
          <option value="monthly">Monthly (grid of weeks, days worked in each)</option>
        </select>
        <label>Rate type</label>
        <select value={form.rate_type} onChange={(e) => set('rate_type', e.target.value)}>
          <option value="daily">Daily rate (timesheets record full or half days)</option>
          <option value="hourly">Hourly rate (timesheets record hours)</option>
        </select>
        <label>{form.rate_type === 'hourly' ? 'Hourly rate' : 'Day rate'}</label>
        <input type="number" step="0.01" value={form.day_rate} onChange={(e) => set('day_rate', e.target.value)} />
        <label>Currency</label>
        <select value={form.currency} onChange={(e) => set('currency', e.target.value)}>
          <option value="GBP">GBP - British Pound (£)</option>
          <option value="USD">USD - US Dollar ($)</option>
          <option value="EUR">EUR - Euro (€)</option>
          <option value="KES">KES - Kenyan Shilling</option>
        </select>
        <label>Start date</label>
        <input type="date" value={form.start_date} onChange={(e) => set('start_date', e.target.value)} />
        <div style={{ marginTop: '1rem' }}>
          <button className="btn" onClick={create} disabled={busy}>{busy ? 'Creating…' : 'Create placement'}</button>
        </div>
      </div>

      {edit && (
        <div className="card accent">
          <h3 style={{ marginTop: 0 }}>Edit placement</h3>
          <label>Role title</label>
          <input type="text" value={edit.role_title} onChange={(e) => setEdit((v) => ({ ...v, role_title: e.target.value }))} />
          <label>Timesheet frequency</label>
          <select value={edit.timesheet_frequency} onChange={(e) => setEdit((v) => ({ ...v, timesheet_frequency: e.target.value }))}>
            <option value="weekly">Weekly (one sheet per week)</option>
            <option value="monthly">Monthly (grid of weeks, days worked in each)</option>
          </select>
          <label>Rate type</label>
          <select value={edit.rate_type} onChange={(e) => setEdit((v) => ({ ...v, rate_type: e.target.value }))}>
            <option value="daily">Daily rate</option>
            <option value="hourly">Hourly rate</option>
          </select>
          <label>{edit.rate_type === 'hourly' ? 'Hourly rate' : 'Day rate'}</label>
          <input type="number" step="0.01" value={edit.day_rate} onChange={(e) => setEdit((v) => ({ ...v, day_rate: e.target.value }))} />
          <label>Currency</label>
          <select value={edit.currency} onChange={(e) => setEdit((v) => ({ ...v, currency: e.target.value }))}>
            <option value="GBP">GBP - British Pound (£)</option>
            <option value="USD">USD - US Dollar ($)</option>
            <option value="EUR">EUR - Euro (€)</option>
            <option value="KES">KES - Kenyan Shilling</option>
          </select>
          <label>Approval mode</label>
          <select value={edit.approval_mode} onChange={(e) => setEdit((v) => ({ ...v, approval_mode: e.target.value }))}>
            <option value="jumbitech">JumbiTech approves</option>
            <option value="client">Client approves</option>
            <option value="auto">Auto-approve</option>
          </select>
          <label>Start date</label>
          <input type="date" value={edit.start_date} onChange={(e) => setEdit((v) => ({ ...v, start_date: e.target.value }))} />
          <label style={{ display: 'flex', alignItems: 'center', gap: '.5rem' }}>
            <input type="checkbox" style={{ width: 'auto' }} checked={edit.active}
                   onChange={(e) => setEdit((v) => ({ ...v, active: e.target.checked }))} />
            Placement is active
          </label>
          <p className="muted" style={{ fontSize: '.85rem' }}>
            Changing the rate affects how future timesheets are valued. Timesheets already approved keep the figures they were approved on.
          </p>
          <div className="row-actions" style={{ marginTop: '1rem' }}>
            <button className="btn sm" onClick={saveEdit} disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</button>
            <button className="btn sm ghost" onClick={() => setEdit(null)}>Cancel</button>
          </div>
        </div>
      )}

      <h2>All placements</h2>
      <table>
        <thead><tr><th>Candidate</th><th>Client</th><th>Role</th><th>Timesheets</th><th>Approval</th><th>Rate</th><th>Active</th><th>Actions</th></tr></thead>
        <tbody>
          {placements.map((p) => (
            <tr key={p.id}>
              <td>{p.profiles?.full_name || p.profiles?.email || '—'}</td>
              <td>{p.clients?.name || '—'}</td>
              <td>{p.role_title || '—'}</td>
              <td>{p.approval_mode}</td>
              <td>{p.day_rate ? `${money(p.day_rate, p.currency)}/${p.rate_type === 'hourly' ? 'hour' : 'day'}` : '—'}</td>
              <td>{p.active ? 'Yes' : 'No'}</td>
              <td><button className="btn sm ghost" onClick={() => startEdit(p)}>Edit</button></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
