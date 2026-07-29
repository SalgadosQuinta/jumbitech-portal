import { useEffect, useState, useCallback } from 'react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../context/AuthContext';
import {
  DAYS, mondayOf, sumHours, money, dayLabel, lineValue,
  periodStart, periodLabel, monthlyDays, periodValue, shiftPeriod,
  monthGrid, monthDaysFromDates, monthHoursFromDates,
  DAY_TYPES, dayTypeMeta, unexplainedWeekdays,
} from '../../lib/dates';

export default function Timesheets() {
  const { user } = useAuth();
  const [placements, setPlacements] = useState([]);
  const [placementId, setPlacementId] = useState('');
  const [start, setStart] = useState(mondayOf());
  const [hours, setHours] = useState({});
  const [dayNotes, setDayNotes] = useState({});
  const [dayTypes, setDayTypes] = useState({});
  const [selectedDay, setSelectedDay] = useState(null);
  const [notes, setNotes] = useState('');
  const [existing, setExisting] = useState(null);
  const [history, setHistory] = useState([]);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  const placement = placements.find((p) => p.id === placementId);
  const frequency = placement?.timesheet_frequency || 'weekly';
  const monthly = frequency === 'monthly';
  const daily = (placement?.rate_type || 'daily') === 'daily';

  const loadHistory = useCallback(async () => {
    const { data } = await supabase
      .from('timesheets')
      .select('id, week_start, period_type, total_hours, hours, status, payment_status, payment_proofs, decision_note, placement_id')
      .order('week_start', { ascending: false });
    setHistory(data || []);
  }, []);

  useEffect(() => {
    supabase
      .from('placements')
      .select('id, role_title, rate_type, timesheet_frequency, day_rate, currency, clients(name)')
      .eq('active', true)
      .then(({ data }) => {
        setPlacements(data || []);
        if (data && data.length) setPlacementId(data[0].id);
      });
    loadHistory();
  }, [loadHistory]);

  // Jump to the placement's current period when it changes.
  useEffect(() => {
    if (!placement) return;
    setStart(periodStart(placement.timesheet_frequency || 'weekly'));
  }, [placementId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Load whatever exists for this placement and period.
  useEffect(() => {
    if (!placementId || !start) return;
    supabase
      .from('timesheets')
      .select('*')
      .eq('placement_id', placementId)
      .eq('week_start', start)
      .maybeSingle()
      .then(({ data }) => {
        setExisting(data || null);
        setHours(data?.hours || {});
        setDayNotes(data?.day_notes || {});
        setDayTypes(data?.day_types || {});
        setSelectedDay(null);
        setNotes(data?.notes || '');
        setMsg(null);
      });
  }, [placementId, start]);

  const locked = existing && ['approved', 'locked'].includes(existing.status);
  const grid = monthly ? monthGrid(start) : [];
  const missingDays = monthly ? unexplainedWeekdays(start, hours, dayTypes) : [];
  const totalDays = monthly ? monthDaysFromDates(hours) : sumHours(hours) / 8;
  const totalHours = monthly ? monthHoursFromDates(hours) : sumHours(hours);
  const value = placement?.day_rate != null
    ? periodValue(monthly ? 'monthly' : 'weekly', hours, placement.day_rate, placement.rate_type)
    : null;

  const setDay = (key, v) => setHours((h) => ({ ...h, [key]: Math.max(0, Math.min(24, Number(v) || 0)) }));
  const setDayType = (key, v) => setHours((h) => ({ ...h, [key]: Number(v) }));
  function applyDayType(key, typeKey) {
    const meta = dayTypeMeta(typeKey);
    setHours((h) => {
      const out = { ...h };
      if (!meta || meta.hours === 0) delete out[key]; else out[key] = meta.hours;
      return out;
    });
    setDayTypes((t) => {
      const out = { ...t };
      if (!typeKey) delete out[key]; else out[key] = typeKey;
      return out;
    });
  }

  async function submit() {
    setBusy(true);
    setMsg(null);
    const payload = {
      placement_id: placementId,
      candidate_id: user.id,
      week_start: start,
      period_type: monthly ? 'monthly' : 'weekly',
      hours,
      day_notes: dayNotes,
      day_types: dayTypes,
      total_hours: monthly ? monthHoursFromDates(hours) : sumHours(hours),
      notes,
      status: 'submitted',
      updated_at: new Date().toISOString(),
    };
    let error;
    if (existing) ({ error } = await supabase.from('timesheets').update(payload).eq('id', existing.id));
    else ({ error } = await supabase.from('timesheets').insert(payload));

    if (error) {
      setMsg({ type: 'err', text: error.message });
    } else {
      setMsg({ type: 'ok', text: 'Timesheet submitted.' });
      await loadHistory();
      const { data } = await supabase.from('timesheets').select('*')
        .eq('placement_id', placementId).eq('week_start', start).maybeSingle();
      setExisting(data || null);
    }
    setBusy(false);
  }

  async function viewProof(path) {
    const { data, error } = await supabase.storage.from('payment-proofs').createSignedUrl(path, 60);
    if (error) { setMsg({ type: 'err', text: error.message }); return; }
    window.open(data.signedUrl, '_blank', 'noopener');
  }

  // Twelve periods back, so earlier unsubmitted periods stay reachable.
  const current = periodStart(frequency);
  const periodOptions = [];
  for (let i = 0; i < 12; i += 1) {
    periodOptions.push(shiftPeriod(monthly ? 'monthly' : 'weekly', current, -i));
  }

  const rateLabel = placement?.day_rate != null
    ? `${money(placement.day_rate, placement.currency)} / ${daily ? 'day' : 'hour'}` : '—';

  return (
    <div>
      <h1>Timesheets</h1>
      <p className="sub">
        {placement
          ? `${monthly ? 'Monthly' : 'Weekly'} timesheet · ${placement.role_title || 'Placement'}${placement.clients?.name ? ` · ${placement.clients.name}` : ''}`
          : 'Submit your time.'}
      </p>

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
                  <option key={p.id} value={p.id}>
                    {p.role_title || 'Placement'}{p.clients?.name ? ` · ${p.clients.name}` : ''}
                  </option>
                ))}
              </select>
            </>
          )}

          <label>{monthly ? 'Month' : 'Week'}</label>
          <div style={{ display: 'flex', gap: '.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
            <button className="btn sm ghost" onClick={() => setStart(shiftPeriod(monthly ? 'monthly' : 'weekly', start, -1))}>
              ← Previous
            </button>
            <select value={start} onChange={(e) => setStart(e.target.value)} style={{ maxWidth: 260 }}>
              {periodOptions.map((s) => (
                <option key={s} value={s}>{periodLabel(monthly ? 'monthly' : 'weekly', s)}</option>
              ))}
            </select>
            <button className="btn sm ghost" disabled={start >= current}
                    onClick={() => setStart(shiftPeriod(monthly ? 'monthly' : 'weekly', start, 1))}>
              Next →
            </button>
          </div>
          <p className="muted" style={{ fontSize: '.85rem' }}>
            Any period can be filled in, including earlier ones you have not submitted yet.
          </p>

          {existing?.status === 'rejected' && (
            <div className="card warn">
              <strong>This timesheet has been returned for editing.</strong>
              {existing.decision_note ? <p style={{ margin: '.4rem 0 0' }}>{existing.decision_note}</p> : null}
              <p className="muted" style={{ margin: '.4rem 0 0', fontSize: '.85rem' }}>
                Make your changes below and submit it again.
              </p>
            </div>
          )}

          {existing && (
            <p>
              <strong>Status:</strong>{' '}
              <span className={`pill ${existing.status}`}>{existing.status}</span>{' '}
              <span className={`pill ${existing.payment_status === 'paid' ? 'approved' : 'draft'}`}>
                {existing.payment_status || 'pending'}
              </span>
            </p>
          )}

          {locked ? (
            <div className="card warn">This period is approved and locked. Contact JumbiTech if a change is needed.</div>
          ) : (
            <div className="card">
              {monthly ? (
                <>
                  <div className="card accent" style={{ marginTop: 0 }}>
                    <h3 style={{ margin: '0 0 .5rem', fontSize: '1rem' }}>How to complete your timesheet</h3>
                    <ol className="how-to">
                      <li><strong>Click a date</strong> to open the options for that day.</li>
                      <li>Choose <span className="chip chip-full">full day</span> or <span className="chip chip-half">half day</span> if you worked, or the reason you did not: public holiday, annual leave, sick, or not a working day.</li>
                      <li>Add a note if anything needs explaining.</li>
                      <li>Every weekday should be accounted for. Any left blank are listed below the calendar.</li>
                      <li>Check the total days and value, then <strong>Submit timesheet</strong>.</li>
                    </ol>
                    <p className="muted" style={{ margin: '.5rem 0 0', fontSize: '.85rem' }}>
                      JumbiTech will review and approve it. You can come back and change it any time before it is approved.
                    </p>
                  </div>
                  <table className="cal">
                    <thead>
                      <tr>
                        {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <th key={d}>{d}</th>)}
                      </tr>
                    </thead>
                    <tbody>
                      {grid.map((week, wi) => (
                        <tr key={wi}>
                          {week.map((cell, ci) => {
                            if (!cell) return <td key={ci} className="cal-empty" />;
                            const h = Number(hours[cell.key]) || 0;
                            const tKey = dayTypes[cell.key];
                            const meta = dayTypeMeta(tKey);
                            const unexplained = !cell.weekend && h === 0 && !tKey;
                            const cls = h >= 8 ? 'cal-full'
                              : h > 0 ? 'cal-half'
                              : tKey ? 'cal-other'
                              : cell.weekend ? 'cal-weekend'
                              : 'cal-missing';
                            return (
                              <td key={ci}
                                  className={`cal-cell ${cls} ${selectedDay === cell.key ? 'cal-selected' : ''}`}
                                  onClick={() => setSelectedDay(selectedDay === cell.key ? null : cell.key)}
                                  title={unexplained ? 'Not yet accounted for' : (meta?.label || '')}>
                                <span className="cal-day">{cell.day}</span>
                                <span className="cal-mark">{meta ? meta.short : ''}</span>
                                {dayNotes[cell.key] ? <span className="cal-note">•</span> : null}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>

                  {selectedDay && (
                    <div className="card accent day-editor">
                      <h3 style={{ margin: '0 0 .5rem', fontSize: '1rem' }}>
                        {new Date(selectedDay + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}
                      </h3>
                      <div className="type-options">
                        {DAY_TYPES.map((t) => (
                          <button key={t.key}
                                  className={`btn sm ${dayTypes[selectedDay] === t.key ? '' : 'ghost'}`}
                                  onClick={() => applyDayType(selectedDay, t.key)}>
                            {t.label}
                          </button>
                        ))}
                        <button className="btn sm ghost" onClick={() => applyDayType(selectedDay, null)}>Clear</button>
                      </div>
                      <label htmlFor="day-note">Note for this day (optional)</label>
                      <input id="day-note" type="text" placeholder="e.g. client site visit"
                             value={dayNotes[selectedDay] ?? ''}
                             onChange={(e) => setDayNotes((n) => ({ ...n, [selectedDay]: e.target.value }))} />
                      <div style={{ marginTop: '.75rem' }}>
                        <button className="btn sm ghost" onClick={() => setSelectedDay(null)}>Done</button>
                      </div>
                    </div>
                  )}

                  {missingDays.length > 0 && (
                    <div className="card warn">
                      <strong>{missingDays.length} weekday{missingDays.length === 1 ? '' : 's'} not yet accounted for.</strong>
                      <p className="muted" style={{ margin: '.35rem 0 .5rem', fontSize: '.85rem' }}>
                        Click each one and choose whether you worked or why you did not.
                      </p>
                      <div className="type-options">
                        {missingDays.map((k) => (
                          <button key={k} className="btn sm ghost" onClick={() => setSelectedDay(k)}>
                            {new Date(k + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <table>
                    <thead><tr><th>Summary</th><th>Days</th><th>Rate</th><th style={{ textAlign: 'right' }}>Total</th></tr></thead>
                    <tbody>
                      <tr>
                        <td>{periodLabel('monthly', start)}</td>
                        <td>{totalDays.toLocaleString('en-GB')} days{!daily && ` (${totalHours} hours)`}</td>
                        <td className="muted">{rateLabel}</td>
                        <td style={{ textAlign: 'right' }}><strong>{value == null ? '—' : money(value, placement.currency)}</strong></td>
                      </tr>
                    </tbody>
                  </table>
                </>
              ) : (
              <>
              <div className="card accent" style={{ marginTop: 0 }}>
                <h3 style={{ margin: '0 0 .5rem', fontSize: '1rem' }}>How to complete your timesheet</h3>
                <ol className="how-to">
                  <li>For each date, choose what applies: full or half day worked, or the reason you did not work such as public holiday, annual leave or sick.</li>
                  <li>Add a note against any day if something needs explaining.</li>
                  <li>Check the total and value at the bottom, then <strong>Submit timesheet</strong>.</li>
                </ol>
                <p className="muted" style={{ margin: '.5rem 0 0', fontSize: '.85rem' }}>
                  JumbiTech will review and approve it. You can change it any time before it is approved.
                </p>
              </div>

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
                      ? lineValue(hours[key], placement.day_rate, placement.rate_type) : null;
                    return (
                      <tr key={key}>
                        <td style={{ whiteSpace: 'nowrap' }}>{dayLabel(start, key)}</td>
                        <td>
                          {daily ? (
                            <select value={dayTypes[key] || ''} onChange={(e) => applyDayType(key, e.target.value || null)}>
                              <option value="">— not set —</option>
                              {DAY_TYPES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
                            </select>
                          ) : (
                            <input type="number" step="0.25" min="0" max="24" placeholder="0"
                                   value={hours[key] ?? ''} onChange={(e) => setDay(key, e.target.value)} />
                          )}
                        </td>
                        <td className="muted" style={{ whiteSpace: 'nowrap' }}>{rateLabel}</td>
                        <td>
                          <input type="text" placeholder="Optional" value={dayNotes[key] ?? ''}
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
                    <td><strong>{daily ? `${totalDays.toLocaleString('en-GB')} days` : `${sumHours(hours)} hours`}</strong></td>
                    <td></td><td></td>
                    <td style={{ textAlign: 'right' }}>
                      <strong>{value == null ? '—' : money(value, placement.currency)}</strong>
                    </td>
                  </tr>
                </tbody>
              </table>
              </>
              )}

              {placement?.day_rate != null && (
                <div className="card ok" style={{ marginTop: '1rem' }}>
                  <div className="muted" style={{ fontSize: '.8rem', textTransform: 'uppercase', letterSpacing: '.06em' }}>
                    Value of this timesheet
                  </div>
                  <div style={{ fontSize: '1.75rem', fontWeight: 700, letterSpacing: '-.02em' }}>
                    {money(value, placement.currency)}
                  </div>
                  <p className="muted" style={{ fontSize: '.8rem', margin: '.35rem 0 0' }}>
                    Indicative only, subject to approval by JumbiTech.
                  </p>
                </div>
              )}

              <label htmlFor="notes">General notes for the period (optional)</label>
              <textarea id="notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
              <div style={{ marginTop: '1rem' }}>
                <button className="btn" onClick={submit} disabled={busy}>
                  {busy ? 'Submitting…' : existing ? 'Update timesheet' : 'Submit timesheet'}
                </button>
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
          <thead><tr><th>Period</th><th>Total</th><th>Value</th><th>Status</th><th>Payment</th></tr></thead>
          <tbody>
            {history.map((t) => {
              const pl = placements.find((p) => p.id === t.placement_id);
              const v = periodValue(t.period_type || 'weekly', t.hours, pl?.day_rate, pl?.rate_type);
              return (
                <tr key={t.id}>
                  <td>{periodLabel(t.period_type || 'weekly', t.week_start)}</td>
                  <td>{t.period_type === 'monthly' ? `${monthDaysFromDates(t.hours) || monthlyDays(t.hours)} days` : `${t.total_hours} hours`}</td>
                  <td>{v == null ? '—' : money(v, pl?.currency)}</td>
                  <td><span className={`pill ${t.status}`}>{t.status}</span></td>
                  <td>
                    <span className={`pill ${t.payment_status === 'paid' ? 'approved' : 'draft'}`}>
                      {t.payment_status || 'pending'}
                    </span>
                    {(t.payment_proofs || []).length > 0 && (
                      <button className="btn sm ghost" style={{ marginLeft: '.4rem' }}
                              onClick={() => viewProof(t.payment_proofs[0].path)}>Proof</button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}
