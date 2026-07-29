import { useEffect, useState, useCallback } from 'react';
import { useParams, Link } from 'react-router-dom';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../context/AuthContext';
import { DAYS, weekLabel, money, daysWorked, sheetValue, dayLabel, lineValue, periodLabel, periodValue, monthlyDays, monthWeeks } from '../../lib/dates';
import { tempPassword } from '../../lib/passwords';

// Staff view of a single candidate: profile, placements, and every timesheet
// with its value (days worked x day rate), approval state, and payment state.
export default function CandidateDetail() {
  const { id } = useParams();
  const { user } = useAuth();
  const [profile, setProfile] = useState(null);
  const [detail, setDetail] = useState(null);
  const [placements, setPlacements] = useState([]);
  const [sheets, setSheets] = useState([]);
  const [clients, setClients] = useState([]);
  const [edit, setEdit] = useState(null); // form state when editing
  const [busy, setBusy] = useState(false);
  const [actionLink, setActionLink] = useState(null);
  const [msg, setMsg] = useState(null);
  const [openSheet, setOpenSheet] = useState(null);

  const load = useCallback(async () => {
    const [p, cp, pl, ts, cl] = await Promise.all([
      supabase.from('profiles').select('id, full_name, email, role, client_id, mfa_exempt, is_test').eq('id', id).single(),
      supabase.from('candidate_profiles').select('*').eq('candidate_id', id).maybeSingle(),
      supabase.from('placements').select('id, role_title, rate_type, day_rate, currency, approval_mode, active, clients(name)').eq('candidate_id', id),
      supabase.from('timesheets').select('*').eq('candidate_id', id).order('week_start', { ascending: false }),
      supabase.from('clients').select('id, name').order('name'),
    ]);
    setProfile(p.data);
    setDetail(cp.data);
    setPlacements(pl.data || []);
    setSheets(ts.data || []);
    setClients(cl.data || []);
  }, [id]);

  useEffect(() => { load(); }, [load]);

  const rateFor = (placementId) => placements.find((p) => p.id === placementId);

  async function callAdmin(payload) {
    const { data, error } = await supabase.functions.invoke('admin-users', { body: payload });
    if (error) {
      let d = error.message;
      try { const ctx = await error.context?.json?.(); if (ctx?.error) d = ctx.error; } catch { /* keep */ }
      throw new Error(d);
    }
    if (data?.error) throw new Error(data.error);
    return data;
  }

  function startEdit() {
    setEdit({
      full_name: profile.full_name || '',
      email: profile.email || '',
      role: profile.role,
      client_id: profile.client_id || '',
      headline: detail?.headline || '',
      phone: detail?.phone || '',
      location: detail?.location || '',
      skills: detail?.skills || '',
      bio: detail?.bio || '',
    });
  }

  async function saveEdit() {
    setBusy(true); setMsg(null);
    try {
      await callAdmin({ action: 'update', user_id: id, ...edit });
      setMsg({ type: 'ok', text: 'User updated.' });
      setEdit(null);
      load();
    } catch (e) { setMsg({ type: 'err', text: e.message }); }
    setBusy(false);
  }

  async function setTest(isTest) {
    setBusy(true); setMsg(null);
    try {
      await callAdmin({ action: 'update', user_id: id, is_test: isTest });
      setMsg({ type: 'ok', text: isTest
        ? 'Marked as a test account. It is now hidden from live lists and excluded from financial totals.'
        : 'Marked as a live account. It now counts towards live figures.' });
      load();
    } catch (e) { setMsg({ type: 'err', text: e.message }); }
    setBusy(false);
  }

  async function setMfa(exempt) {
    if (exempt && !window.confirm(
      'Turning MFA off means this account can be accessed with a password alone, including their contracts and personal details. This is recorded in the audit log. Continue?'
    )) return;
    setBusy(true); setMsg(null);
    try {
      await callAdmin({ action: 'set_mfa', user_id: id, exempt });
      setMsg({ type: exempt ? 'warn' : 'ok', text: exempt
        ? 'MFA turned off for this user. They can now sign in with a password alone.'
        : 'MFA is required again for this user. They will enrol at next sign-in.' });
      load();
    } catch (e) { setMsg({ type: 'err', text: e.message }); }
    setBusy(false);
  }

  async function resetMfa() {
    setBusy(true); setMsg(null);
    try {
      await callAdmin({ action: 'reset_mfa', user_id: id });
      setMsg({ type: 'ok', text: 'Authenticator cleared. The user will set up MFA again at next sign-in.' });
    } catch (e) { setMsg({ type: 'err', text: e.message }); }
    setBusy(false);
  }

  async function setTempPassword() {
    setBusy(true); setMsg(null); setActionLink(null);
    try {
      const pw = tempPassword();
      await callAdmin({ action: 'set_password', user_id: id, password: pw });
      setMsg({ type: 'ok', text: `Temporary password set (shown once - send it to the user, they must change it on sign-in): ${pw}` });
    } catch (e) { setMsg({ type: 'err', text: e.message }); }
    setBusy(false);
  }

  async function resetPassword() {
    setBusy(true); setMsg(null); setActionLink(null);
    try {
      const res = await callAdmin({ action: 'reset', user_id: id });
      setActionLink(res.reset_link);
    } catch (e) { setMsg({ type: 'err', text: e.message }); }
    setBusy(false);
  }

  async function setActive(active) {
    setBusy(true); setMsg(null);
    try {
      await callAdmin({ action: 'set_active', user_id: id, active });
      setMsg({ type: 'ok', text: active ? 'Account enabled.' : 'Account disabled.' });
    } catch (e) { setMsg({ type: 'err', text: e.message }); }
    setBusy(false);
  }

  async function unlockSheet(sheet) {
    const reason = window.prompt('Reopen this timesheet for editing?\n\nOptional note (the candidate will see this):', '');
    if (reason === null) return;
    setBusy(true); setMsg(null);
    const patch = {
      status: 'rejected',
      decision_note: reason || 'Reopened for editing',
      decided_by: user.id,
      decided_at: new Date().toISOString(),
    };
    if (sheet.payment_status === 'paid') {
      patch.payment_status = 'pending'; patch.paid_at = null; patch.paid_by = null;
    }
    const { error } = await supabase.from('timesheets').update(patch).eq('id', sheet.id);
    if (error) setMsg({ type: 'err', text: error.message });
    else { setMsg({ type: 'ok', text: 'Timesheet reopened for editing.' }); load(); }
    setBusy(false);
  }

  async function setPayment(sheet, status) {
    setMsg(null);
    const { error } = await supabase.from('timesheets').update({
      payment_status: status,
      paid_at: status === 'paid' ? new Date().toISOString() : null,
      paid_by: status === 'paid' ? user.id : null,
    }).eq('id', sheet.id);
    if (error) setMsg({ type: 'err', text: error.message });
    else load();
  }

  if (!profile) return <div className="spinner">Loading…</div>;

  // Totals: value of approved-but-unpaid vs paid.
  let outstanding = 0, paid = 0, currency = 'GBP';
  for (const s of sheets) {
    const pl = rateFor(s.placement_id);
    const v = periodValue(s.period_type || 'weekly', s.hours, pl?.day_rate, pl?.rate_type);
    if (v == null) continue;
    currency = pl?.currency || 'GBP';
    if (s.status === 'approved' && s.payment_status !== 'paid') outstanding += v;
    if (s.payment_status === 'paid') paid += v;
  }

  return (
    <div>
      <p><Link to="/candidates">&larr; All candidates</Link></p>
      <h1>{profile.full_name || profile.email}</h1>
      <p className="sub">{profile.email}{detail?.headline ? ` · ${detail.headline}` : ''}{detail?.location ? ` · ${detail.location}` : ''}</p>
      {msg && <div className={`card ${msg.type}`}>{msg.text}</div>}

      <div className="card accent">
        <h3 style={{ marginTop: 0 }}>Account administration</h3>
        <p style={{ marginTop: 0 }}>
          {profile.is_test && <span className="badge-warn" style={{ marginRight: '.5rem' }}>TEST ACCOUNT</span>}
          Security: {profile.mfa_exempt
            ? <span className="badge-warn">MFA off — password only</span>
            : <span className="badge-ok">MFA required</span>}
        </p>
        {!edit ? (
          <div className="row-actions" style={{ flexWrap: 'wrap' }}>
            <button className="btn sm" onClick={startEdit}>Edit details</button>
            <button className="btn sm ghost" onClick={setTempPassword} disabled={busy}>Set temporary password</button>
            <button className="btn sm ghost" onClick={resetPassword} disabled={busy}>Password reset link</button>
            <button className="btn sm ghost" onClick={() => setActive(false)} disabled={busy}>Disable account</button>
            <button className="btn sm ghost" onClick={() => setActive(true)} disabled={busy}>Enable account</button>
            <button className="btn sm ghost" onClick={resetMfa} disabled={busy}>Clear authenticator</button>
            {profile.role !== 'staff' && (profile.is_test
              ? <button className="btn sm ghost" onClick={() => setTest(false)} disabled={busy}>Mark as live account</button>
              : <button className="btn sm ghost" onClick={() => setTest(true)} disabled={busy}>Mark as test account</button>)}
            {profile.mfa_exempt
              ? <button className="btn sm" onClick={() => setMfa(false)} disabled={busy}>Require MFA</button>
              : <button className="btn sm ghost" onClick={() => setMfa(true)} disabled={busy}>Turn MFA off</button>}
          </div>
        ) : (
          <div>
            <label>Full name</label>
            <input type="text" value={edit.full_name} onChange={(e) => setEdit((v) => ({ ...v, full_name: e.target.value }))} />
            <label>Email (sign-in identity)</label>
            <input type="email" value={edit.email} onChange={(e) => setEdit((v) => ({ ...v, email: e.target.value }))} />
            <label>Role</label>
            <select value={edit.role} onChange={(e) => setEdit((v) => ({ ...v, role: e.target.value }))}>
              <option value="candidate">Candidate</option>
              <option value="staff">Staff</option>
              <option value="client">Client</option>
            </select>
            {edit.role === 'client' && (
              <>
                <label>Client organisation</label>
                <select value={edit.client_id} onChange={(e) => setEdit((v) => ({ ...v, client_id: e.target.value }))}>
                  <option value="">None</option>
                  {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </>
            )}
            <label>Headline</label>
            <input type="text" value={edit.headline} onChange={(e) => setEdit((v) => ({ ...v, headline: e.target.value }))} />
            <label>Phone</label>
            <input type="text" value={edit.phone} onChange={(e) => setEdit((v) => ({ ...v, phone: e.target.value }))} />
            <label>Location</label>
            <input type="text" value={edit.location} onChange={(e) => setEdit((v) => ({ ...v, location: e.target.value }))} />
            <label>Skills</label>
            <input type="text" value={edit.skills} onChange={(e) => setEdit((v) => ({ ...v, skills: e.target.value }))} />
            <label>About</label>
            <textarea value={edit.bio} onChange={(e) => setEdit((v) => ({ ...v, bio: e.target.value }))} />
            <div className="row-actions" style={{ marginTop: '1rem' }}>
              <button className="btn sm" onClick={saveEdit} disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</button>
              <button className="btn sm ghost" onClick={() => setEdit(null)}>Cancel</button>
            </div>
          </div>
        )}
        {actionLink && (
          <div className="card ok" style={{ marginTop: '1rem' }}>
            <p><strong>Password reset link (send this to the user):</strong></p>
            <textarea readOnly value={actionLink} rows={3} onFocus={(e) => e.target.select()} />
          </div>
        )}
      </div>

      <div className="grid">
        <div className="tile"><h3>{money(outstanding, currency)}</h3><p>Approved, awaiting payment</p></div>
        <div className="tile"><h3>{money(paid, currency)}</h3><p>Paid to date</p></div>
        <div className="tile"><h3>{sheets.filter((s) => s.status === 'submitted').length}</h3><p>Timesheets awaiting approval</p></div>
      </div>

      <h2>Placements</h2>
      {placements.length === 0 ? <p className="muted">No placements.</p> : (
        <table>
          <thead><tr><th>Role</th><th>Client</th><th>Day rate</th><th>Approval</th><th>Active</th></tr></thead>
          <tbody>
            {placements.map((p) => (
              <tr key={p.id}>
                <td>{p.role_title || '—'}</td>
                <td>{p.clients?.name || '—'}</td>
                <td>{p.day_rate ? money(p.day_rate, p.currency) : '—'}</td>
                <td>{p.approval_mode}</td>
                <td>{p.active ? 'Yes' : 'No'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <h2>Timesheets</h2>
      {sheets.length === 0 ? <p className="muted">No timesheets yet.</p> : (
        <table>
          <thead><tr><th>Week</th><th>Days</th><th>Hours</th><th>Value</th><th>Status</th><th>Payment</th><th></th></tr></thead>
          <tbody>
            {sheets.map((s) => {
              const pl = rateFor(s.placement_id);
              const v = periodValue(s.period_type || 'weekly', s.hours, pl?.day_rate, pl?.rate_type);
              return (
                <>
                <tr key={s.id}>
                  <td>
                    <button className="btn sm ghost" onClick={() => setOpenSheet(openSheet === s.id ? null : s.id)}>
                      {openSheet === s.id ? '▾' : '▸'} {periodLabel(s.period_type || 'weekly', s.week_start)}
                    </button>
                  </td>
                  <td>{daysWorked(s.hours)}</td>
                  <td>{s.total_hours}</td>
                  <td>{v == null ? '—' : money(v, pl?.currency)}</td>
                  <td><span className={`pill ${s.status}`}>{s.status}</span></td>
                  <td><span className={`pill ${s.payment_status === 'paid' ? 'approved' : 'draft'}`}>{s.payment_status || 'pending'}</span></td>
                  <td>
                    {s.payment_status === 'paid'
                      ? <button className="btn sm ghost" onClick={() => setPayment(s, 'pending')}>Mark pending</button>
                      : <button className="btn sm" onClick={() => setPayment(s, 'paid')} disabled={s.status !== 'approved'}
                          title={s.status !== 'approved' ? 'Approve the timesheet first' : ''}>Mark paid</button>}
                    {['approved', 'locked'].includes(s.status) && (
                      <button className="btn sm ghost" onClick={() => unlockSheet(s)} disabled={busy}>Unlock</button>
                    )}
                  </td>
                </tr>
                {openSheet === s.id && (
                  <tr key={s.id + '-detail'}>
                    <td colSpan={7} style={{ background: '#FAF9F7' }}>
                      <table style={{ margin: 0, border: 'none' }}>
                        <thead>
                          <tr><th>Date</th><th>Worked</th><th>Rate</th><th>Notes</th><th style={{ textAlign: 'right' }}>Line total</th></tr>
                        </thead>
                        <tbody>
                          {DAYS.filter(([k]) => (Number(s.hours?.[k]) || 0) > 0).map(([k]) => (
                            <tr key={k}>
                              <td style={{ whiteSpace: 'nowrap' }}>{dayLabel(s.week_start, k)}</td>
                              <td>{pl?.rate_type === 'hourly'
                                ? `${s.hours[k]} hours`
                                : (Number(s.hours[k]) >= 8 ? 'Full day' : 'Half day')}</td>
                              <td className="muted">{pl?.day_rate != null ? money(pl.day_rate, pl.currency) : '—'}</td>
                              <td className="muted">{s.day_notes?.[k] || '—'}</td>
                              <td style={{ textAlign: 'right' }}>{pl?.day_rate != null
                                ? money(lineValue(s.hours[k], pl.day_rate, pl.rate_type), pl.currency) : '—'}</td>
                            </tr>
                          ))}
                          {s.notes && (
                            <tr><td colSpan={5} className="muted"><strong>Week notes:</strong> {s.notes}</td></tr>
                          )}
                        </tbody>
                      </table>
                    </td>
                  </tr>
                )}
                </>
              );
            })}
          </tbody>
        </table>
      )}
      <p className="muted" style={{ fontSize: '.85rem' }}>Value = chargeable days (hours ÷ 8, capped at one day per day) × placement day rate. Payment can be marked once a sheet is approved.</p>
    </div>
  );
}
