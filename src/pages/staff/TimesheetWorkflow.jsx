import { useEffect, useState, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../context/AuthContext';
import { DAYS, weekLabel, money, sheetValue, dayLabel, lineValue, periodLabel, periodValue, monthlyDays, monthWeeks, monthDaysFromDates, dayTypeMeta,
  chargeableKeys, approvedValue, approvalCounts } from '../../lib/dates';
import { useTestMode } from '../../lib/testMode';

// The workflow screen: every timesheet, what stage it is at, and the action
// that moves it forward. Stages run submitted -> approved -> paid.
const STAGES = [
  ['awaiting_approval', 'Awaiting approval'],
  ['approved_unpaid', 'Approved, to pay'],
  ['paid', 'Paid'],
  ['rejected', 'Rejected'],
  ['all', 'All'],
];

function stageOf(t) {
  if (t.payment_status === 'paid') return 'paid';
  if (t.status === 'rejected') return 'rejected';
  if (t.status === 'approved') return 'approved_unpaid';
  if (t.status === 'submitted') return 'awaiting_approval';
  return 'all';
}

// Days approved so far, without needing the whole sheet approved.
function partial(t) {
  const a = t.day_approvals || {};
  const n = Object.values(a).filter((v) => v === 'approved').length;
  return n;
}

export default function TimesheetWorkflow() {
  const { user } = useAuth();
  const [sheets, setSheets] = useState([]);
  const [stage, setStage] = useState('awaiting_approval');
  const [showTest] = useTestMode();
  const [open, setOpen] = useState(null);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [reference, setReference] = useState('');

  const load = useCallback(async () => {
    const { data } = await supabase
      .from('timesheets')
      .select('*, placements(role_title, rate_type, day_rate, currency, clients(name)), profiles!timesheets_candidate_id_fkey(full_name, email, is_test)')
      .order('week_start', { ascending: false });
    setSheets(data || []);
  }, []);

  useEffect(() => { load(); }, [load]);

  const live = sheets.filter((t) => showTest || !t.profiles?.is_test);
  const shown = live.filter((t) => stage === 'all' || stageOf(t) === stage);
  const counts = {};
  for (const t of live) { const s = stageOf(t); counts[s] = (counts[s] || 0) + 1; }

  async function decide(t, decision) {
    let note = '';
    if (decision === 'rejected') {
      const r = window.prompt('Reason for rejection (the candidate will see this):', '');
      if (r === null) return;
      note = r;
    }
    setBusy(true); setMsg(null);
    const { error } = await supabase.from('timesheets').update({
      status: decision,
      decision_note: note,
      decided_by: user.id,
      decided_at: new Date().toISOString(),
    }).eq('id', t.id);
    if (error) setMsg({ type: 'err', text: error.message });
    else { setMsg({ type: 'ok', text: `Timesheet ${decision}.` }); load(); }
    setBusy(false);
  }

  // Approve or reject a single day. Sheet status is untouched: the sheet is
  // still approved as a whole before it can be paid.
  async function setDayApproval(t, key, mark) {
    setBusy(true); setMsg(null);
    const next = { ...(t.day_approvals || {}) };
    if (!mark || next[key] === mark) delete next[key]; else next[key] = mark;
    const { error } = await supabase.from('timesheets').update({ day_approvals: next }).eq('id', t.id);
    if (error) setMsg({ type: 'err', text: error.message });
    else load();
    setBusy(false);
  }

  async function markAllDays(t, mark) {
    setBusy(true); setMsg(null);
    const next = {};
    if (mark) for (const k of chargeableKeys(t.period_type || 'weekly', t.hours)) next[k] = mark;
    const { error } = await supabase.from('timesheets').update({ day_approvals: next }).eq('id', t.id);
    if (error) setMsg({ type: 'err', text: error.message });
    else load();
    setBusy(false);
  }

  async function unlock(t) {
    const reason = window.prompt(
      'Reopen this timesheet for the candidate to edit?\n\nOptional note (the candidate will see this):',
      ''
    );
    if (reason === null) return;
    if (t.payment_status === 'paid' && !window.confirm(
      'This timesheet is marked as paid. Reopening it will also return it to unpaid so the figures stay consistent. Continue?'
    )) return;

    setBusy(true); setMsg(null);
    const patch = {
      status: 'rejected',            // candidate can edit and resubmit
      decision_note: reason || 'Reopened for editing',
      decided_by: user.id,
      decided_at: new Date().toISOString(),
    };
    if (t.payment_status === 'paid') {
      patch.payment_status = 'pending';
      patch.paid_at = null;
      patch.paid_by = null;
    }
    const { error } = await supabase.from('timesheets').update(patch).eq('id', t.id);
    if (error) setMsg({ type: 'err', text: error.message });
    else { setMsg({ type: 'ok', text: 'Timesheet reopened. The candidate can now edit and resubmit it.' }); load(); }
    setBusy(false);
  }

  async function markPaid(t, paid) {
    setBusy(true); setMsg(null);
    const patch = {
      payment_status: paid ? 'paid' : 'pending',
      paid_at: paid ? new Date().toISOString() : null,
      paid_by: paid ? user.id : null,
    };
    if (paid && reference) patch.payment_reference = reference;
    const { error } = await supabase.from('timesheets').update(patch).eq('id', t.id);
    if (error) setMsg({ type: 'err', text: error.message });
    else { setMsg({ type: 'ok', text: paid ? 'Marked as paid.' : 'Returned to unpaid.' }); setReference(''); load(); }
    setBusy(false);
  }

  async function uploadProof(t, file) {
    if (!file) return;
    if (!/^image\/|application\/pdf/.test(file.type)) {
      setMsg({ type: 'err', text: 'Attach an image or PDF.' }); return;
    }
    setBusy(true); setMsg(null);
    const ext = file.name.split('.').pop().toLowerCase().replace(/[^a-z0-9]/g, '') || 'png';
    const path = `${t.candidate_id}/${t.id}-${Date.now()}.${ext}`;
    const { error: upErr } = await supabase.storage.from('payment-proofs').upload(path, file, { contentType: file.type });
    if (upErr) { setMsg({ type: 'err', text: upErr.message }); setBusy(false); return; }
    const proofs = [...(t.payment_proofs || []), { path, name: file.name, at: new Date().toISOString() }];
    const { error } = await supabase.from('timesheets').update({ payment_proofs: proofs }).eq('id', t.id);
    if (error) setMsg({ type: 'err', text: error.message });
    else { setMsg({ type: 'ok', text: 'Proof of payment attached.' }); load(); }
    setBusy(false);
  }

  async function viewProof(path) {
    const { data, error } = await supabase.storage.from('payment-proofs').createSignedUrl(path, 60);
    if (error) { setMsg({ type: 'err', text: error.message }); return; }
    window.open(data.signedUrl, '_blank', 'noopener');
  }

  // Paste support: staff can paste a screenshot straight onto an open row.
  useEffect(() => {
    function onPaste(e) {
      if (!open) return;
      const item = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith('image/'));
      if (!item) return;
      const t = live.find((s) => s.id === open);
      if (t) uploadProof(t, item.getAsFile());
    }
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [open, live]); // eslint-disable-line

  return (
    <div>
      <h1>Timesheets</h1>
      <p className="sub">Every timesheet and where it has reached. Approve, then mark as paid and attach proof.</p>
      {msg && <div className={`card ${msg.type}`}>{msg.text}</div>}

      <div className="row-actions" style={{ flexWrap: 'wrap', margin: '1rem 0' }}>
        {STAGES.map(([key, label]) => (
          <button key={key} className={`btn sm ${stage === key ? '' : 'ghost'}`} onClick={() => setStage(key)}>
            {label}{counts[key] ? ` (${counts[key]})` : key === 'all' ? ` (${live.length})` : ''}
          </button>
        ))}
      </div>

      {shown.length === 0 ? <p className="muted">Nothing at this stage.</p> : (
        <table>
          <thead>
            <tr><th>Candidate</th><th>Week</th><th>Client</th><th>Value</th><th>Stage</th><th>Proof</th><th>Action</th></tr>
          </thead>
          <tbody>
            {shown.map((t) => {
              const pl = t.placements;
              const v = periodValue(t.period_type || 'weekly', t.hours, pl?.day_rate, pl?.rate_type);
              const st = stageOf(t);
              return (
                <>
                  <tr key={t.id}>
                    <td>
                      <button className="btn sm ghost" onClick={() => setOpen(open === t.id ? null : t.id)}>
                        {open === t.id ? '▾' : '▸'} {t.profiles?.full_name || t.profiles?.email || '—'}
                      </button>
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>{periodLabel(t.period_type || 'weekly', t.week_start)}</td>
                    <td>{pl?.clients?.name || '—'}</td>
                    <td>{v == null ? '—' : money(v, pl?.currency)}</td>
                    <td>
                      {st === 'paid' && <span className="badge-ok">Paid</span>}
                      {st === 'approved_unpaid' && <span className="badge-warn">To pay</span>}
                      {st === 'awaiting_approval' && (
                        partial(t) > 0
                          ? <span className="badge-warn">{partial(t)} day{partial(t) === 1 ? '' : 's'} approved</span>
                          : <span className="pill submitted">Awaiting approval</span>
                      )}
                      {st === 'rejected' && <span className="pill rejected">Rejected</span>}
                    </td>
                    <td>
                      {(t.payment_proofs || []).length
                        ? (t.payment_proofs || []).map((p, i) => (
                            <button key={i} className="btn sm ghost" onClick={() => viewProof(p.path)}>View {i + 1}</button>
                          ))
                        : <span className="muted">—</span>}
                    </td>
                    <td className="row-actions">
                      {st === 'awaiting_approval' && (
                        <>
                          <button className="btn sm" disabled={busy} onClick={() => decide(t, 'approved')}>Approve</button>
                          <button className="btn sm ghost" disabled={busy} onClick={() => decide(t, 'rejected')}>Reject</button>
                        </>
                      )}
                      {st === 'approved_unpaid' && (
                        <>
                          <button className="btn sm" disabled={busy} onClick={() => markPaid(t, true)}>Mark paid</button>
                          <button className="btn sm ghost" disabled={busy} onClick={() => unlock(t)}>Unlock</button>
                        </>
                      )}
                      {st === 'paid' && (
                        <>
                          <button className="btn sm ghost" disabled={busy} onClick={() => markPaid(t, false)}>Undo paid</button>
                          <button className="btn sm ghost" disabled={busy} onClick={() => unlock(t)}>Unlock</button>
                        </>
                      )}
                      {st === 'rejected' && (
                        <>
                          <span className="muted" style={{ marginRight: '.4rem' }}>Open for editing</span>
                          <button className="btn sm ghost" disabled={busy} onClick={() => decide(t, 'approved')}>Approve anyway</button>
                        </>
                      )}
                    </td>
                  </tr>

                  {open === t.id && (
                    <tr key={t.id + '-d'}>
                      <td colSpan={7} style={{ background: '#FAF9F7' }}>
                        {(() => {
                          const counts = approvalCounts(t.period_type || 'weekly', t.hours, t.day_approvals);
                          const partial = counts.approved > 0 && counts.approved < counts.total;
                          const av = pl?.day_rate != null
                            ? approvedValue(t.period_type || 'weekly', t.hours, t.day_approvals, pl.day_rate, pl.rate_type)
                            : null;
                          return (
                            <div className="approve-bar">
                              <span>
                                <strong>{counts.approved}</strong> of {counts.total} day{counts.total === 1 ? '' : 's'} approved
                                {counts.rejected > 0 && <> · <strong>{counts.rejected}</strong> queried</>}
                                {partial && av != null && <> · approved value <strong>{money(av, pl.currency)}</strong></>}
                              </span>
                              <span className="row-actions">
                                <button className="btn sm ghost" disabled={busy} onClick={() => markAllDays(t, 'approved')}>Approve all days</button>
                                <button className="btn sm ghost" disabled={busy} onClick={() => markAllDays(t, null)}>Clear</button>
                              </span>
                            </div>
                          );
                        })()}

                        <table style={{ margin: 0, border: 'none' }}>
                          <thead><tr><th>Date</th><th>Worked</th><th>Rate</th><th>Notes</th><th style={{ textAlign: 'right' }}>Line total</th><th>Approve</th></tr></thead>
                          <tbody>
                            {t.period_type === 'monthly'
                              ? Array.from(new Set([...Object.keys(t.hours || {}), ...Object.keys(t.day_types || {})]))
                                  .filter((k) => /^\d{4}-\d{2}-\d{2}$/.test(k)).sort().map((k) => (
                                  <tr key={k}>
                                    <td style={{ whiteSpace: 'nowrap' }}>
                                      {new Date(k + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}
                                    </td>
                                    <td>{dayTypeMeta(t.day_types?.[k])?.label
                                      || (Number(t.hours?.[k]) >= 8 ? 'Full day' : Number(t.hours?.[k]) > 0 ? 'Half day' : '—')}</td>
                                    <td className="muted">{pl?.day_rate != null ? money(pl.day_rate, pl.currency) : '—'}</td>
                                    <td className="muted">{t.day_notes?.[k] || '—'}</td>
                                    <td style={{ textAlign: 'right' }}>{pl?.day_rate != null
                                      ? money(Math.min((Number(t.hours?.[k]) || 0) / 8, 1) * (pl.rate_type === 'hourly' ? 8 : 1) * Number(pl.day_rate), pl.currency) : '—'}</td>
                                    <td>{(Number(t.hours?.[k]) || 0) > 0 ? (
                                      <span className="day-approve">
                                        <button className={`tick ${t.day_approvals?.[k] === 'approved' ? 'on' : ''}`}
                                                disabled={busy} title="Approve this day"
                                                onClick={() => setDayApproval(t, k, 'approved')}>✓</button>
                                        <button className={`cross ${t.day_approvals?.[k] === 'rejected' ? 'on' : ''}`}
                                                disabled={busy} title="Query this day"
                                                onClick={() => setDayApproval(t, k, 'rejected')}>✕</button>
                                      </span>
                                    ) : <span className="muted">—</span>}</td>
                                  </tr>
                                ))
                              : DAYS.filter(([k]) => (Number(t.hours?.[k]) || 0) > 0).map(([k]) => (
                              <tr key={k}>
                                <td style={{ whiteSpace: 'nowrap' }}>{dayLabel(t.week_start, k)}</td>
                                <td>{pl?.rate_type === 'hourly' ? `${t.hours[k]} hours` : (Number(t.hours[k]) >= 8 ? 'Full day' : 'Half day')}</td>
                                <td className="muted">{pl?.day_rate != null ? money(pl.day_rate, pl.currency) : '—'}</td>
                                <td className="muted">{t.day_notes?.[k] || '—'}</td>
                                <td style={{ textAlign: 'right' }}>{pl?.day_rate != null ? money(lineValue(t.hours[k], pl.day_rate, pl.rate_type), pl.currency) : '—'}</td>
                              </tr>
                            ))}
                            {t.notes && <tr><td colSpan={6} className="muted"><strong>Period notes:</strong> {t.notes}</td></tr>}
                          </tbody>
                        </table>

                        <div className="card" style={{ marginTop: '1rem' }}>
                          {t.decision_note && (
                            <p className="muted" style={{ margin: '0 0 .6rem' }}>
                              <strong>Decision note:</strong> {t.decision_note}
                            </p>
                          )}
                          <strong>Payment</strong>
                          {t.payment_status === 'paid' && (
                            <p className="muted" style={{ margin: '.35rem 0' }}>
                              Marked paid {t.paid_at ? new Date(t.paid_at).toLocaleString('en-GB') : ''}
                              {t.payment_reference ? ` · Reference: ${t.payment_reference}` : ''}
                            </p>
                          )}
                          {t.status === 'approved' && t.payment_status !== 'paid' && (
                            <div style={{ margin: '.5rem 0' }}>
                              <label htmlFor={`ref-${t.id}`}>Payment reference (optional)</label>
                              <input id={`ref-${t.id}`} type="text" value={reference}
                                     onChange={(e) => setReference(e.target.value)} placeholder="e.g. bank transfer ref" />
                              <div style={{ marginTop: '.6rem' }}>
                                <button className="btn sm" disabled={busy} onClick={() => markPaid(t, true)}>Mark as paid</button>
                              </div>
                            </div>
                          )}
                          <label htmlFor={`proof-${t.id}`}>Attach proof of payment (image or PDF)</label>
                          <input id={`proof-${t.id}`} type="file" accept="image/*,application/pdf"
                                 onChange={(e) => uploadProof(t, e.target.files[0])} />
                          <p className="muted" style={{ fontSize: '.8rem', margin: '.4rem 0 0' }}>
                            With this row open you can also paste a screenshot directly (Ctrl+V).
                          </p>
                        </div>

                        <p style={{ marginTop: '.75rem' }}>
                          <Link to={`/candidates/${t.candidate_id}`}>Open candidate record</Link>
                        </p>
                      </td>
                    </tr>
                  )}
                </>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}
