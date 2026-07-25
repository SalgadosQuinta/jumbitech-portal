import { useEffect, useState, useCallback } from 'react';
import { useParams, Link } from 'react-router-dom';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../context/AuthContext';
import { weekLabel, money, daysWorked, sheetValue } from '../../lib/dates';

// Staff view of a single candidate: profile, placements, and every timesheet
// with its value (days worked x day rate), approval state, and payment state.
export default function CandidateDetail() {
  const { id } = useParams();
  const { user } = useAuth();
  const [profile, setProfile] = useState(null);
  const [detail, setDetail] = useState(null);
  const [placements, setPlacements] = useState([]);
  const [sheets, setSheets] = useState([]);
  const [msg, setMsg] = useState(null);

  const load = useCallback(async () => {
    const [p, cp, pl, ts] = await Promise.all([
      supabase.from('profiles').select('id, full_name, email, role').eq('id', id).single(),
      supabase.from('candidate_profiles').select('*').eq('candidate_id', id).maybeSingle(),
      supabase.from('placements').select('id, role_title, day_rate, currency, approval_mode, active, clients(name)').eq('candidate_id', id),
      supabase.from('timesheets').select('*').eq('candidate_id', id).order('week_start', { ascending: false }),
    ]);
    setProfile(p.data);
    setDetail(cp.data);
    setPlacements(pl.data || []);
    setSheets(ts.data || []);
  }, [id]);

  useEffect(() => { load(); }, [load]);

  const rateFor = (placementId) => placements.find((p) => p.id === placementId);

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
    const v = sheetValue(s.hours, pl?.day_rate);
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
              const v = sheetValue(s.hours, pl?.day_rate);
              return (
                <tr key={s.id}>
                  <td>{weekLabel(s.week_start)}</td>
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
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <p className="muted" style={{ fontSize: '.85rem' }}>Value = chargeable days (hours ÷ 8, capped at one day per day) × placement day rate. Payment can be marked once a sheet is approved.</p>
    </div>
  );
}
