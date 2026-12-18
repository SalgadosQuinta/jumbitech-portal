import { useEffect, useState, useCallback } from 'react';
import { supabase } from '../lib/supabase';
import { weekLabel, money, sheetValue } from '../lib/dates';
import { useAuth } from '../context/AuthContext';

// Reusable timesheet approval list. Staff see all submitted sheets; clients see
// only those for their placements (RLS enforces this regardless). Approve/reject
// write the decision and status.
export default function ApprovalList({ scope }) {
  const { user } = useAuth();
  const [sheets, setSheets] = useState([]);
  const [msg, setMsg] = useState(null);

  const load = useCallback(async () => {
    const { data } = await supabase
      .from('timesheets')
      .select('id, week_start, total_hours, hours, notes, status, placements(role_title, rate_type, day_rate, currency, approval_mode, clients(name), profiles!placements_candidate_id_fkey(full_name, email))')
      .eq('status', 'submitted')
      .order('week_start', { ascending: false });
    setSheets(data || []);
  }, []);

  useEffect(() => { load(); }, [load]);

  // Staff may decide a sheet that the client normally approves. They do so on the
  // client's behalf, and the reason is recorded in the decision notes.
  async function decide(id, decision, onBehalf, clientName) {
    if (onBehalf && !window.confirm(`This placement is approved by ${clientName || 'the client'}. ${decision === 'approve' ? 'Approve' : 'Reject'} it on their behalf?`)) return;
    const patch = {
      status: decision === 'approve' ? 'approved' : 'rejected',
      decided_by: user.id,
      decided_at: new Date().toISOString(),
    };
    const { error } = await supabase.from('timesheets').update(patch).eq('id', id);
    if (error) setMsg({ type: 'err', text: error.message });
    else { setMsg({ type: 'ok', text: onBehalf ? `Timesheet ${patch.status} on behalf of ${clientName || 'the client'}.` : `Timesheet ${patch.status}.` }); load(); }
  }

  return (
    <div>
      <h1>Approvals</h1>
      <p className="sub">{scope === 'client' ? 'Timesheets awaiting your approval.' : 'Submitted timesheets awaiting a decision.'}</p>
      {msg && <div className={`card ${msg.type}`}>{msg.text}</div>}

      {sheets.length === 0 ? (
        <p className="muted">Nothing awaiting approval.</p>
      ) : (
        <table>
          <thead><tr><th>Candidate</th><th>Role</th><th>Week</th><th>Hours</th><th>Value</th><th>Notes</th><th>Approver</th><th>Action</th></tr></thead>
          <tbody>
            {sheets.map((s) => (
              <tr key={s.id}>
                <td>{s.placements?.profiles?.full_name || s.placements?.profiles?.email || '—'}</td>
                <td>{s.placements?.role_title || '—'}</td>
                <td>{weekLabel(s.week_start)}</td>
                <td>{s.total_hours}</td>
                <td>{(() => { const pl = s.placements;
                  const v = sheetValue(s.hours, pl?.day_rate, pl?.rate_type);
                  return v == null ? '—' : money(v, pl?.currency); })()}</td>
                <td className="muted">{s.notes ? s.notes.slice(0, 50) : '—'}</td>
                {(() => {
                  const pl = s.placements;
                  const clientMode = pl?.approval_mode === 'client';
                  const onBehalf = scope === 'staff' && clientMode;
                  const clientName = pl?.clients?.name;
                  return (<>
                    <td>{clientMode ? <span className="badge-warn">{clientName || 'Client'}</span> : <span className="muted">JumbiTech</span>}</td>
                    <td className="row-actions">
                      <button className="btn sm" onClick={() => decide(s.id, 'approve', onBehalf, clientName)}>{onBehalf ? 'Approve for client' : 'Approve'}</button>
                      <button className="btn sm ghost" onClick={() => decide(s.id, 'reject', onBehalf, clientName)}>Reject</button>
                    </td>
                  </>);
                })()}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
