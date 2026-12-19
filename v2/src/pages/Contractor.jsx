import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase, rpc } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import {
  DAY_TYPES, periodsFor, workingDays, opensOn, canSubmitOn, chargeable, dayLabel, periodLabel, money, todayIso, mondayOf, addDays, monthLabel,
} from '../lib/periods';
import { Empty, Notice, Status, Stat } from '../components/ui';

export default function Contractor() {
  const { uid } = useAuth();
  const [placements, setPlacements] = useState(null);
  const [rows, setRows] = useState([]);
  const [selected, setSelected] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const [{ data: pl, error: e1 }, { data: ps, error: e2 }] = await Promise.all([
      supabase.from('v2_placements').select('*, v2_orgs(name)').eq('contractor_id', uid).eq('active', true).order('start_date'),
      supabase.from('v2_periods').select('*').eq('contractor_id', uid),
    ]);
    if (e1 || e2) setError((e1 || e2).message);
    setPlacements(pl || []);
    setRows(ps || []);
  }, [uid]);
  useEffect(() => { load(); }, [load]);

  if (placements === null) return <div className="loading">Loading…</div>;
  if (!placements.length) return <Empty>You have no active placements yet. JumbiTech will set them up.</Empty>;

  return (
    <div className="page">
      <h1>My timesheets</h1>
      {error && <Notice tone="bad">{error}</Notice>}
      {placements.map((pl) => (
        <PlacementBlock key={pl.id} pl={pl} rows={rows.filter((r) => r.placement_id === pl.id)}
          selected={selected} onSelect={setSelected} onChanged={load} />
      ))}
    </div>
  );
}

function PlacementBlock({ pl, rows, selected, onSelect, onChanged }) {
  const periods = useMemo(() => periodsFor(pl), [pl]);
  const [approvers, setApprovers] = useState(null);
  useEffect(() => {
    let live = true;
    rpc('v2_placement_approvers', { p_placement: pl.id }).then((r) => live && setApprovers(r || [])).catch(() => live && setApprovers([]));
    return () => { live = false; };
  }, [pl.id]);
  const orgName = pl.v2_orgs?.name || (pl.approval_mode === 'client' ? approvers?.[0]?.org_name : '');
  const approverText = pl.approval_mode === 'auto' ? 'Approved automatically'
    : approvers === null ? '…'
    : approvers.length ? approvers.map((a) => a.full_name || a.org_name).join(', ') + (pl.approval_mode === 'client' && approvers[0]?.org_name ? ` (${approvers[0].org_name})` : '')
    : (pl.approval_mode === 'client' ? `${pl.v2_orgs?.name || 'the client'} (approver to be added)` : 'JumbiTech');

  const byStart = Object.fromEntries(rows.map((r) => [r.period_start, r]));
  const current = periods[0];
  const open = selected && selected.placement === pl.id ? selected : current ? { placement: pl.id, ...current } : null;
  const monthApproved = rows.filter((r) => r.status === 'approved' && r.period_start.slice(0, 7) === todayIso().slice(0, 7));

  return (
    <section className="card">
      <div className="card-head">
        <div>
          <h2>{pl.role_title || 'Placement'} {orgName && <span className="muted">· {orgName}</span>}</h2>
          <p className="muted small">{money(pl.day_rate, pl.currency)} a day</p>
        </div>
        <div className="stats">
          <Stat label="Approved this month" value={`${monthApproved.reduce((t, r) => t + Number(r.chargeable_days), 0)} days`} />
          <Stat label="Value this month" value={money(monthApproved.reduce((t, r) => t + Number(r.value), 0), pl.currency)} />
        </div>
      </div>
      <div className="split">
        <WeekCalendar periods={periods} byStart={byStart} open={open} onPick={(p) => onSelect({ placement: pl.id, ...p })} />
        {open && <WeekEditor key={open.start} pl={pl} period={open} row={byStart[open.start]} onChanged={onChanged} approverText={approverText} />}
      </div>
    </section>
  );
}

function WeekEditor({ pl, period, row, onChanged, approverText }) {
  const days = workingDays(period.start, period.end);
  const [values, setValues] = useState(() => ({ ...(row?.days || {}) }));
  const [notes, setNotes] = useState(row?.notes || '');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const editable = !row || ['draft', 'queried'].includes(row.status);
  const today = todayIso();
  const canSubmit = canSubmitOn(period.start, period.end, today);
  const forecast = new Set(row?.forecast || []);
  const unentered = days.filter((d) => !values[d]);
  const total = chargeable({ ...values, ...Object.fromEntries(unentered.map((d) => [d, 'full'])) });

  async function save(submit) {
    setBusy(true); setMsg(null);
    try {
      const id = await rpc('v2_save_days', { p_placement: pl.id, p_start: period.start, p_end: period.end, p_days: values, p_notes: notes });
      if (submit) await rpc('v2_submit', { p_period: id });
      setMsg({ tone: 'good', text: submit ? 'Submitted for approval.' : 'Saved.' });
      await onChanged();
    } catch (e) {
      setMsg({ tone: 'bad', text: e.message });
    }
    setBusy(false);
  }

  return (
    <div className="editor">
      <div className="editor-head">
        <h3>{periodLabel(period)}</h3>
        <Status status={row?.status || 'none'} />
      </div>
      {row?.status === 'queried' && <Notice tone="bad">Returned: {row.decision_note || 'please check and resubmit.'}</Notice>}
      {row?.status === 'approved' && <Notice tone="good">Approved{row.on_behalf ? ' by JumbiTech on the client’s behalf' : ''}. Ask JumbiTech if something needs to change.</Notice>}
      <div className="days">
        {days.map((d) => (
          <div key={d} className={`day ${d > today ? 'future' : ''}`}>
            <span className="day-l">{dayLabel(d)}{forecast.has(d) && <em className="fc">forecast</em>}</span>
            <div className="chips" role="radiogroup" aria-label={dayLabel(d)}>
              {DAY_TYPES.map((t) => (
                <button key={t.id} role="radio" aria-checked={values[d] === t.id} disabled={!editable}
                  className={`chip ${values[d] === t.id ? 'on' : ''} t-${t.id}`}
                  onClick={() => setValues({ ...values, [d]: t.id })}>{t.short}</button>
              ))}
            </div>
          </div>
        ))}
      </div>
      <label className="notes">Notes for the approver<textarea rows="2" value={notes} disabled={!editable} onChange={(e) => setNotes(e.target.value)} /></label>
      <div className="editor-foot">
        <div className="muted small">
          {total} chargeable days · {money(total * Number(pl.day_rate), pl.currency)}
          {editable && unentered.length > 0 && <><br />{unentered.length} day(s) not entered will be submitted as worked and marked forecast.</>}
        </div>
        {editable && (
          <div className="row">
            <button className="btn" disabled={busy} onClick={() => save(false)}>Save</button>
            <button className="btn primary" disabled={busy || !canSubmit} onClick={() => save(true)}
              title={canSubmit ? '' : `Submission opens on ${dayLabel(opensOn(period.start, period.end))}`}>
              Submit week
            </button>
          </div>
        )}
      </div>
      <p className="approver small"><span className="muted">Approver:</span> {approverText}</p>
      {editable && !canSubmit && <p className="muted small">Submission opens on {dayLabel(opensOn(period.start, period.end))}.</p>}
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
    </div>
  );
}

// Vertical calendar: months newest first, weeks in date order within each month.
function WeekCalendar({ periods, byStart, open, onPick }) {
  const today = todayIso();
  const months = [];
  for (const p of periods) {
    if (!workingDays(p.start, p.end).length) continue;
    const key = p.start.slice(0, 7);
    let m = months.find((x) => x.key === key);
    if (!m) { m = { key, label: monthLabel(p.start), weeks: [] }; months.push(m); }
    m.weeks.push(p);
  }
  return (
    <div className="weeks" aria-label="Weeks by month">
      <div className="cal-key" aria-label="Key">
        {[['full', 'Worked'], ['half', 'Half day'], ['leave', 'Leave or holiday'], ['sick', 'Sick'], ['off', 'Not working'], ['', 'Not entered']].map(([t, l]) => (
          <span key={l}><i className={`cal-d ${t ? 't-' + t : ''}`} />{l}</span>
        ))}
        <span><i className="cal-d today" />Today</span>
      </div>
      {months.map((m) => (
        <div key={m.key} className="cal-month">
          <div className="cal-title">{m.label}</div>
          <div className="cal-row cal-dow" aria-hidden="true"><span /> {['M', 'T', 'W', 'T', 'F'].map((d, i) => <span key={i}>{d}</span>)}<span /></div>
          {m.weeks.slice().reverse().map((p, i) => {
            const r = byStart[p.start];
            const mon = mondayOf(p.start);
            const active = open && open.start === p.start;
            return (
              <button key={p.start} className={`cal-row week ${active ? 'on' : ''}`} onClick={() => onPick(p)}
                aria-label={`Week ${i + 1}, ${periodLabel(p)}`}>
                <span className="cal-wk">Week {i + 1}<small>w/c {dayLabel(mon).replace(/^\w+ /, '')}</small></span>
                {[0, 1, 2, 3, 4].map((k) => {
                  const d = addDays(mon, k);
                  const inside = d >= p.start && d <= p.end;
                  const t = r?.days?.[d];
                  return <span key={k} className={`cal-d ${inside ? '' : 'out'} ${t ? 't-' + t : ''} ${d === today ? 'today' : ''}`}>{inside ? Number(d.slice(8)) : ''}</span>;
                })}
                <Status status={r?.status || 'none'} />
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}
