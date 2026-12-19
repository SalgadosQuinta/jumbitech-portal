import { useCallback, useEffect, useState } from 'react';
import { supabase, rpc } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { DAY_TYPES, dayLabel, money, periodLabel } from '../lib/periods';
import { Empty, Modal, Notice, Status, Stat } from '../components/ui';

// Days worked, split into full and half days, from the week's entries.
export function daysWorked(row) {
  const v = Object.values(row.days || {});
  const full = v.filter((t) => t === 'full').length;
  const half = v.filter((t) => t === 'half').length;
  const parts = [full && `${full} full`, half && `${half} half`].filter(Boolean).join(', ');
  return { total: Number(row.chargeable_days), text: parts || 'none' };
}

export const PERIOD_SELECT = '*, v2_placements(role_title, day_rate, currency, approval_mode, contractor_id, contractor_name), v2_orgs(name)';

// Client approver: weeks waiting, one click approve, or return with a note.
export default function Approvals() {
  const { clientOrgs } = useAuth();
  const [rows, setRows] = useState(null);
  const [tab, setTab] = useState('waiting');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const { data, error: e } = await supabase.from('v2_periods').select(PERIOD_SELECT).order('period_start', { ascending: false }).limit(300);
    if (e) setError(e.message);
    setRows(data || []);
  }, []);
  useEffect(() => { load(); }, [load]);

  if (rows === null) return <div className="loading">Loading…</div>;
  const waiting = rows.filter((r) => r.status === 'submitted' && r.v2_placements?.approval_mode === 'client');
  const shown = tab === 'waiting' ? waiting : rows.filter((r) => r.status !== 'draft');

  return (
    <div className="page">
      <h1>Approvals <span className="muted">· {clientOrgs.map((o) => o.name).join(', ')}</span></h1>
      {error && <Notice tone="bad">{error}</Notice>}
      <div className="stats">
        <Stat label="Waiting for you" value={waiting.length} tone={waiting.length ? 'warn' : ''} />
        <Stat label="Approved this month" value={rows.filter((r) => r.status === 'approved' && r.period_start.slice(0, 7) === new Date().toISOString().slice(0, 7)).length} />
      </div>
      <div className="seg">
        <button className={tab === 'waiting' ? 'on' : ''} onClick={() => setTab('waiting')}>Waiting ({waiting.length})</button>
        <button className={tab === 'all' ? 'on' : ''} onClick={() => setTab('all')}>History</button>
      </div>
      {shown.length === 0 ? <Empty>{tab === 'waiting' ? 'Nothing waiting for approval.' : 'No timesheets yet.'}</Empty> : (
        <PeriodTable rows={shown} onChanged={load} mode="client" />
      )}
    </div>
  );
}

export function PeriodTable({ rows, onChanged, mode }) {
  const [open, setOpen] = useState(null);
  return (
    <>
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Week</th>{mode === 'ops' && <th>Client</th>}<th>Contractor</th><th>Role</th><th className="num">Days worked</th>{mode === 'ops' && <th className="num">Value</th>}<th>Status</th><th /></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td>{periodLabel(r)}</td>
                {mode === 'ops' && <td>{r.v2_orgs?.name}</td>}
                <td>{r.v2_placements?.contractor_name || '…'}</td>
                <td>{r.v2_placements?.role_title}</td>
                <td className="num">{Number(r.chargeable_days)} <span className="muted small">({daysWorked(r).text})</span>{(r.forecast || []).length > 0 && <em className="fc">incl. forecast</em>}</td>
                {mode === 'ops' && <td className="num">{money(r.value, r.v2_placements?.currency)}</td>}
                <td><Status status={r.status} />{r.on_behalf && <em className="fc">on behalf</em>}{r.invoice_id && <em className="fc">invoiced</em>}</td>
                <td><button className="btn sm" onClick={() => setOpen(r)}>{r.status === 'submitted' ? 'Review' : 'View'}</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {open && <Review row={open} name={open.v2_placements?.contractor_name} mode={mode} onClose={() => setOpen(null)} onDone={async () => { setOpen(null); await onChanged(); }} />}
    </>
  );
}

function Review({ row, name, mode, onClose, onDone }) {
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pl = row.v2_placements || {};
  const behalf = mode === 'ops' && pl.approval_mode === 'client';
  const canDecide = row.status === 'submitted' && (mode === 'ops' || pl.approval_mode === 'client');

  async function act(fn, args) {
    setBusy(true); setError('');
    try { await rpc(fn, args); await onDone(); } catch (e) { setError(e.message); setBusy(false); }
  }

  return (
    <Modal title={`${name || 'Contractor'} · ${periodLabel(row)}`} onClose={onClose}>
      <p className="muted small">{row.v2_orgs?.name} · {pl.role_title}{mode === 'ops' ? ` · ${money(pl.day_rate, pl.currency)} a day` : ''}</p>
      <table className="table compact">
        <tbody>
          {Object.keys(row.days || {}).sort().map((d) => (
            <tr key={d}><td>{dayLabel(d)}</td><td>{DAY_TYPES.find((t) => t.id === row.days[d])?.label}{(row.forecast || []).includes(d) && <em className="fc">forecast</em>}</td></tr>
          ))}
        </tbody>
      </table>
      <p><b>{Number(row.chargeable_days)} days worked</b> <span className="muted">({daysWorked(row).text})</span>{mode === 'ops' && <b> · {money(row.value, pl.currency)}</b>}</p>
      {row.notes && <Notice>Contractor note: {row.notes}</Notice>}
      {row.decision_note && row.status !== 'submitted' && <Notice>Decision note: {row.decision_note}</Notice>}
      {error && <Notice tone="bad">{error}</Notice>}
      {canDecide && (
        <div className="stack">
          {behalf && <Notice tone="warn">You are deciding on {row.v2_orgs?.name}’s behalf. A reason is required and the client will see it.</Notice>}
          <label>{behalf ? 'Reason (required)' : 'Note (required to return)'}<textarea rows="2" value={note} onChange={(e) => setNote(e.target.value)} /></label>
          <div className="row">
            <button className="btn" disabled={busy} onClick={() => act('v2_decide', { p_period: row.id, p_approve: false, p_note: note })}>Return to contractor</button>
            <button className="btn primary" disabled={busy} onClick={() => act('v2_decide', { p_period: row.id, p_approve: true, p_note: note })}>{behalf ? 'Approve on client’s behalf' : 'Approve week'}</button>
          </div>
        </div>
      )}
      {mode === 'ops' && row.status === 'approved' && (
        <div className="stack">
          <label>Reason for reopening<textarea rows="2" value={note} onChange={(e) => setNote(e.target.value)} /></label>
          {row.invoice_id && <Notice tone="warn">This week is already on an invoice. A credit note or extra invoice will be needed for any difference.</Notice>}
          <button className="btn" disabled={busy} onClick={() => act('v2_reopen', { p_period: row.id, p_reason: note })}>Reopen week</button>
        </div>
      )}
    </Modal>
  );
}
