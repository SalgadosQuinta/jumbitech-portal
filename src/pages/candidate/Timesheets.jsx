import { useEffect, useState, useCallback } from 'react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../context/AuthContext';
import { DAYS, mondayOf, weekLabel, sumHours, money, sheetValue, dayLabel, dayUnits, lineValue } from '../../lib/dates';

export default function Timesheets() {
  const { user } = useAuth();
  const [placements, setPlacements] = useState([]);
  const [placementId, setPlacementId] = useState('');
  const [weekStart] = useState(mondayOf());
  const [hours, setHours] = useState({});
  const [notes, setNotes] = useState('');
  const [dayNotes, setDayNotes] = useState({});
  const [existing, setExisting] = useState(null);
  const [history, setHistory] = useState([]);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  const loadHistory = useCallback(async () => {
    const { data } = await supabase
      .from('timesheets')
      .select('id, week_start, total_hours, hours, status, payment_status, payment_proofs, payment_reference, placement_id')
      .order('week_start', { ascending: false });
    setHistory(data || []);
  }, []);

  useEffect(() => {
    supabase
      .from('placements')
      .select('id, role_title, rate_type, day_rate, currency, clients(name)')
      .eq('active', true)
      .then(({ data }) => {
        setPlacements(data || []);
        if (data && data.length) setPlacementId(data[0].id);
      });
    loadHistory();
  }, [loadHistory]);

  // When the selected placement changes, load any existing sheet for this week.
  useEffect(() => {
    if (!placementId) return;
    supabase
      .from('timesheets')
      .select('*')
      .eq('placement_id', placementId)
      .eq('week_start', weekStart)
      .maybeSingle()
      .then(({ data }) => {
        setExisting(data || null);
        setHours(data?.hours || {});
        setDayNotes(data?.day_notes || {});
        setNotes(data?.notes || '');
      });
  }, [placementId, weekStart]);

  const locked = existing && ['approved', 'locked'].includes(existing.status);
  const placement = placements.find((p) => p.id === placementId);
  const daily = (placement?.rate_type || 'daily') === 'daily';

  function setDayType(key, value) {
    // Daily placements store a full day as 8 hours, a half day as 4, none as 0,
    // keeping the underlying data consistent with hourly placements.
    setHours((h) => ({ ...h, [key]: Number(value) }));
  }

  function setDay(key, value) {
    const v = Math.max(0, Math.min(24, Number(value) || 0));
    setHours((h) => ({ ...h, [key]: v }));
  }

  async function viewProof(path) {
    const { data, error } = await supabase.storage.from('payment-proofs').createSignedUrl(path, 60);
    if (error) { setMsg({ type: 'err', text: error.message }); return; }
    window.open(data.signedUrl, '_blank', 'noopener');
  }

  async function submit() {
    setBusy(true);
    setMsg(null);
    const total = sumHours(hours);
    const payload = {
      placement_id: placementId,
      candidate_id: user.id,
      week_start: weekStart,
      hours,
      total_hours: total,
      notes,
      day_notes: dayNotes,
      status: 'submitted',
      updated_at: new Date().toISOString(),
    };

    let error;
    if (existing) {
      ({ error } = await supabase.from('timesheets').update(payload).eq('id', existing.id));
    } else {
      ({ error } = await supabase.from('timesheets').insert(payload));
    }

    if (error) {
      setMsg({ type: 'err', text: error.message });
    } else {
      setMsg({ type: 'ok', text: 'Your timesheet has been submitted.' });
      await loadHistory();
    }
    setBusy(false);
  }

  return (
    <div>
      <h1>Weekly timesheet</h1>
      <p className="sub">{weekLabel(weekStart)}</p>

      {msg && <div className={`card ${msg.type}`}>{msg.text}</div>}

      {placements.length === 0 ? (
        <div className="card">You have no active placement yet. JumbiTech will set one up before you submit timesheets.</div>
      ) : (
        <>
          {placements.length > 1 && (
            <>
              <label>Placement</label>
              <select value={placementId} onChange={(e) => setPlacementId(e.target.value)}>
                {placements.map((p) => (
                  <option key={p.id} value={p.id}>{p.role_title || 'Placement'}{p.clients?.name ? ` · ${p.clients.name}` : ''}</option>
                ))}
              </select>
            </>
          )}

          {existing && <p><strong>Current status:</strong> <span className={`pill ${existing.status}`}>{existing.status}</span></p>}

          {locked ? (
            <div className="card warn">This week is approved and locked. Contact JumbiTech if a change is needed.</div>
          ) : (
            <div className="card">
              <table>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Worked</th>
                    <th>Rate</th>
                    <th>Notes</th>
                    <th style={{ textAlign: 'right' }}>Line total</th>
                  </tr>
                </thead>
                <tbody>
                  {DAYS.map(([key]) => {
                    const lv = placement?.day_rate != null
                      ? lineValue(hours[key], placement.day_rate, placement.rate_type)
                      : null;
                    return (
                      <tr key={key}>
                        <td style={{ whiteSpace: 'nowrap' }}>{dayLabel(weekStart, key)}</td>
                        <td>
                          {daily ? (
                            <select value={String(hours[key] ?? 0)} onChange={(e) => setDayType(key, e.target.value)}>
                              <option value="0">—</option>
                              <option value="4">Half day</option>
                              <option value="8">Full day</option>
                            </select>
                          ) : (
                            <input type="number" step="0.25" min="0" max="24" value={hours[key] ?? ''}
                                   onChange={(e) => setDay(key, e.target.value)} placeholder="0" />
                          )}
                        </td>
                        <td className="muted" style={{ whiteSpace: 'nowrap' }}>
                          {placement?.day_rate != null
                            ? `${money(placement.day_rate, placement.currency)} / ${daily ? 'day' : 'hour'}`
                            : '—'}
                        </td>
                        <td>
                          <input type="text" value={dayNotes[key] ?? ''} placeholder="Optional"
                                 onChange={(e) => setDayNotes((n) => ({ ...n, [key]: e.target.value }))} />
                        </td>
                        <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                          {lv == null ? '—' : money(lv, placement.currency)}
                        </td>
                      </tr>
                    );
                  })}
                  <tr>
                    <td><strong>Total</strong></td>
                    <td><strong>{daily ? `${(sumHours(hours) / 8).toLocaleString('en-GB')} days` : `${sumHours(hours)} hours`}</strong></td>
                    <td></td>
                    <td></td>
                    <td style={{ textAlign: 'right' }}>
                      <strong>{placement?.day_rate != null
                        ? money(sheetValue(hours, placement.day_rate, placement.rate_type), placement.currency)
                        : '—'}</strong>
                    </td>
                  </tr>
                </tbody>
              </table>
              {placement?.day_rate ? (
                <div className="card ok" style={{ marginTop: '1rem' }}>
                  <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '1rem', flexWrap: 'wrap' }}>
                    <div>
                      <div className="muted" style={{ fontSize: '.8rem', textTransform: 'uppercase', letterSpacing: '.06em' }}>Value of this timesheet</div>
                      <div style={{ fontSize: '1.75rem', fontWeight: 700, letterSpacing: '-.02em' }}>
                        {money(sheetValue(hours, placement.day_rate, placement.rate_type), placement.currency)}
                      </div>
                    </div>
                    <div className="muted" style={{ fontSize: '.85rem', textAlign: 'right' }}>
                      {daily
                        ? `${(sumHours(hours) / 8).toLocaleString('en-GB')} days × ${money(placement.day_rate, placement.currency)} per day`
                        : `${sumHours(hours)} hours × ${money(placement.day_rate, placement.currency)} per hour`}
                    </div>
                  </div>
                  <p className="muted" style={{ fontSize: '.8rem', margin: '.5rem 0 0' }}>
                    Indicative only, subject to approval by JumbiTech.
                  </p>
                </div>
              ) : null}

              <label htmlFor="notes">General notes for the week (optional)</label>
              <textarea id="notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
              <div style={{ marginTop: '1rem' }}>
                <button className="btn" onClick={submit} disabled={busy}>{busy ? 'Submitting…' : existing ? 'Update timesheet' : 'Submit timesheet'}</button>
              </div>
            </div>
          )}
        </>
      )}

      <h2>Submission history</h2>
      {history.length === 0 ? (
        <p className="muted">No timesheets submitted yet.</p>
      ) : (
        <table>
          <thead><tr><th>Week</th><th>Total hours</th><th>Value</th><th>Status</th><th>Payment</th></tr></thead>
          <tbody>
            {history.map((t) => (
              <tr key={t.id}>
                <td>{weekLabel(t.week_start)}</td>
                <td>{t.total_hours}</td>
                <td>{(() => { const pl = placements.find((p) => p.id === t.placement_id);
                  const v = sheetValue(t.hours, pl?.day_rate, pl?.rate_type);
                  return v == null ? '—' : money(v, pl?.currency); })()}</td>
                <td><span className={`pill ${t.status}`}>{t.status}</span></td>
                <td>
                  <span className={`pill ${t.payment_status === 'paid' ? 'approved' : 'draft'}`}>{t.payment_status || 'pending'}</span>
                  {(t.payment_proofs || []).length > 0 && (
                    <button className="btn sm ghost" style={{ marginLeft: '.4rem' }}
                            onClick={() => viewProof(t.payment_proofs[0].path)}>Proof</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
