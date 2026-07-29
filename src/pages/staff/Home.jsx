import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../../lib/supabase';
import { money, sheetValue } from '../../lib/dates';
import { useTestMode } from '../../lib/testMode';

export default function StaffHome() {
  const [stats, setStats] = useState({ candidates: 0, placements: 0, pending: 0, clients: 0 });
  const [fin, setFin] = useState({ awaitingApproval: {}, approvedUnpaid: {}, paid: {} });
  const [showTest] = useTestMode();

  useEffect(() => {
    (async () => {
      const [c, p, cl] = await Promise.all([
        supabase.from('profiles').select('id, is_test').eq('role', 'candidate'),
        supabase.from('placements').select('id, active, profiles!placements_candidate_id_fkey(is_test)'),
        supabase.from('clients').select('id', { count: 'exact', head: true }),
      ]);
      const liveCandidates = (c.data || []).filter((r) => showTest || !r.is_test);
      const livePlacements = (p.data || []).filter((r) => r.active && (showTest || !r.profiles?.is_test));
      setStats({
        candidates: liveCandidates.length,
        placements: livePlacements.length,
        pending: 0, // set below once sheets are filtered
        clients: cl.count || 0,
      });

      // Financial rollup across every timesheet, grouped by currency.
      const { data: sheets } = await supabase
        .from('timesheets')
        .select('hours, status, payment_status, placements(rate_type, day_rate, currency), profiles!timesheets_candidate_id_fkey(is_test)');
      const liveSheets = (sheets || []).filter((s) => showTest || !s.profiles?.is_test);
      const acc = { awaitingApproval: {}, approvedUnpaid: {}, paid: {} };
      for (const s of liveSheets) {
        const pl = s.placements;
        const v = sheetValue(s.hours, pl?.day_rate, pl?.rate_type);
        if (v == null) continue;
        const cur = pl?.currency || 'GBP';
        const bucket = s.payment_status === 'paid' ? 'paid'
          : s.status === 'approved' ? 'approvedUnpaid'
          : s.status === 'submitted' ? 'awaitingApproval' : null;
        if (!bucket) continue;
        acc[bucket][cur] = (acc[bucket][cur] || 0) + v;
      }
      setFin(acc);
      setStats((st) => ({ ...st, pending: liveSheets.filter((s) => s.status === 'submitted').length }));
    })();
  }, [showTest]);

  // Format a per-currency bucket, e.g. "£4,400 + $1,200".
  const fmt = (bucket) => {
    const parts = Object.entries(bucket || {}).map(([cur, v]) => money(v, cur));
    return parts.length ? parts.join(' + ') : money(0, 'GBP');
  };

  return (
    <div>
      <h1>Dashboard</h1>
      <p className="sub">JumbiTech placement management.</p>

      <div className="metrics">
        <Link className="metric" to="/candidates"><div className="label">Candidates</div><div className="value">{stats.candidates}</div><div className="note">Registered on the platform</div></Link>
        <Link className="metric" to="/placements"><div className="label">Active placements</div><div className="value">{stats.placements}</div><div className="note">Currently engaged</div></Link>
        <Link className={`metric ${stats.pending ? "alert" : ""}`} to="/timesheets"><div className="label">Awaiting approval</div><div className="value">{stats.pending}</div><div className="note">Timesheets needing a decision</div></Link>
        <Link className="metric" to="/clients"><div className="label">Clients</div><div className="value">{stats.clients}</div><div className="note">Client organisations</div></Link>
      </div>

      <div className="section-head"><h2>Financial position</h2></div>
      <div className="metrics">
        <div className="metric alert">
          <div className="label">Awaiting approval</div>
          <div className="value">{fmt(fin.awaitingApproval)}</div>
          <div className="note">Submitted, not yet decided</div>
        </div>
        <div className="metric">
          <div className="label">Approved, unpaid</div>
          <div className="value">{fmt(fin.approvedUnpaid)}</div>
          <div className="note">Owed to contractors</div>
        </div>
        <div className="metric">
          <div className="label">Paid to date</div>
          <div className="value">{fmt(fin.paid)}</div>
          <div className="note">Marked paid by staff</div>
        </div>
      </div>
    </div>
  );
}
