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
  const [payouts, setPayouts] = useState([]);
  const [selected, setSelected] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const [{ data: pl, error: e1 }, { data: ps, error: e2 }, { data: po }] = await Promise.all([
      supabase.from('v2_placements').select('*, v2_orgs(name)').eq('contractor_id', uid).eq('active', true).order('start_date'),
      supabase.from('v2_periods').select('*').eq('contractor_id', uid),
      supabase.from('v2_payouts').select('*').eq('contractor_id', uid).order('month', { ascending: false }),
    ]);
    if (e1 || e2) setError((e1 || e2).message);
    setPlacements(pl || []);
    setRows(ps || []);
    setPayouts(po || []);
  }, [uid]);
  useEffect(() => { load(); }, [load]);

  if (placements === null) return <div className="loading">Loading…</div>;
  if (!placements.length) return <Empty>You have no active placements yet. JumbiTech will set them up.</Empty>;

  return (
    <div className="page">
      <h1>My timesheets</h1>
      {error && <Notice tone="bad">{error}</Notice>}
      {placements.map((pl) => (
        <PlacementBlock key={pl.id} pl={pl} rows={rows.filter((r) => r.placement_id === pl.id)} payouts={payouts.filter((x) => x.placement_id === pl.id)}
          selected={selected} onSelect={setSelected} onChanged={load} />
      ))}
    </div>
  );
}

function PlacementBlock({ pl, rows, payouts, selected, onSelect, onChanged }) {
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
          <p className="muted small">{pl.contractor_rate != null ? `Your pay: ${money(pl.contractor_rate, pl.contractor_currency || pl.currency)} a day` : 'Pay rate to be confirmed by JumbiTech'}</p>
        </div>
        <div className="stats">
          <Stat label="Approved this month" value={`${monthApproved.reduce((t, r) => t + Number(r.chargeable_days), 0)} days`} />
          <Stat label="Pay earned this month" value={pl.contractor_rate != null ? money(monthApproved.reduce((t, r) => t + Number(r.chargeable_days), 0) * Number(pl.contractor_rate), pl.contractor_currency || pl.currency) : 'TBC'} />
        </div>
      </div>
      <div className="split">
        <WeekCalendar periods={periods} byStart={byStart} open={open} onPick={(p) => onSelect({ placement: pl.id, ...p })} />
        {open && <WeekEditor key={open.start} pl={pl} period={open} row={byStart[open.start]} onChanged={onChanged} approverText={approverText} />}
      </div>
      <PayRecord pl={pl} rows={rows} payouts={payouts} />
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
          {total} chargeable days{pl.contractor_rate != null ? ` · ${money(total * Number(pl.contractor_rate), pl.contractor_currency || pl.currency)} pay` : ''}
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

// Pay by month: approved days, pay due, and whether JumbiTech has paid it.
function PayRecord({ pl, rows, payouts }) {
  const rate = pl.contractor_rate != null ? Number(pl.contractor_rate) : null;
  const cur = pl.contractor_currency || pl.currency;
  const thisMonth = todayIso().slice(0, 7);
  const months = {};
  for (const r of rows) {
    const k = r.period_start.slice(0, 7);
    const m = (months[k] ||= { key: k, approved: 0, pending: 0 });
    if (r.status === 'approved') m.approved += Number(r.chargeable_days);
    else if (r.status === 'submitted') m.pending += Number(r.chargeable_days);
  }
  for (const p of payouts) months[p.month.slice(0, 7)] ||= { key: p.month.slice(0, 7), approved: 0, pending: 0 };
  const list = Object.values(months).sort((a, b) => (a.key < b.key ? 1 : -1));
  const paidOf = (k) => payouts.find((p) => p.month.slice(0, 7) === k);
  const paidBy = payouts.reduce((t, p) => ({ ...t, [p.currency]: (t[p.currency] || 0) + Number(p.amount) }), {});
  const paidText = Object.keys(paidBy).length ? Object.entries(paidBy).map(([c, v]) => money(v, c)).join(' + ') : money(0, cur);
  const owed = rate == null ? null : list.reduce((t, m) => t + (paidOf(m.key) ? 0 : m.approved * rate), 0);
  const fmtDate = (d) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

  return (
    <div className="pay">
      <div className="pay-head">
        <h3>My pay</h3>
        <div className="stats">
          <Stat label="Paid to date" value={paidText} />
          <Stat label="Yet to be paid" value={owed == null ? 'TBC' : money(owed, cur)} tone={owed ? 'warn' : ''} />
        </div>
      </div>
      {list.length === 0 ? <p className="muted small">Nothing yet. Pay builds up as your weeks are approved.</p> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Month</th><th className="num">Days approved</th><th className="num">Pay due</th><th className="num">Paid</th><th>Status</th></tr></thead>
            <tbody>
              {list.map((m) => {
                const p = paidOf(m.key);
                const due = rate == null ? null : m.approved * rate;
                let status;
                if (p) status = <span className="pill good">Paid {fmtDate(p.paid_on)}</span>;
                else if (m.key === thisMonth) status = <span className="pill neutral">Month in progress</span>;
                else if (m.pending > 0) status = <span className="pill warn">Awaiting approval</span>;
                else status = <span className="pill warn">Not yet paid</span>;
                return (
                  <tr key={m.key}>
                    <td>{monthLabel(m.key + '-01')}</td>
                    <td className="num">{m.approved}{m.pending > 0 && <em className="fc">+{m.pending} awaiting</em>}</td>
                    <td className="num">{due == null ? 'TBC' : money(due, cur)}</td>
                    <td className="num">{p ? money(p.amount, p.currency) : 'Not yet'}</td>
                    <td>{status}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="muted small">Pay is for approved days at your day rate. Payment is made monthly by JumbiTech after the month ends. Ask JumbiTech if anything looks wrong.</p>
    </div>
  );
}
