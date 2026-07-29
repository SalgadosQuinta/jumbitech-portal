import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../context/AuthContext';
import { money, sheetValue } from '../../lib/dates';

export default function CandidateHome() {
  const { profile } = useAuth();
  const [placements, setPlacements] = useState([]);
  const [sheets, setSheets] = useState([]);

  useEffect(() => {
    supabase
      .from('placements')
      .select('id, role_title, rate_type, day_rate, currency, active, clients(name)')
      .eq('active', true)
      .then(({ data }) => setPlacements(data || []));
    supabase
      .from('timesheets')
      .select('id, placement_id, hours, status, payment_status')
      .then(({ data }) => setSheets(data || []));
  }, []);

  // Payment summary, per currency in case placements differ.
  const totals = {};
  for (const s of sheets) {
    const pl = placements.find((p) => p.id === s.placement_id);
    const v = sheetValue(s.hours, pl?.day_rate, pl?.rate_type);
    if (v == null) continue;
    const cur = pl?.currency || 'GBP';
    totals[cur] = totals[cur] || { owed: 0, paid: 0 };
    if (s.status === 'approved' && s.payment_status !== 'paid') totals[cur].owed += v;
    if (s.payment_status === 'paid') totals[cur].paid += v;
  }
  const fmt = (key) => {
    const parts = Object.entries(totals).map(([cur, t]) => money(t[key], cur)).filter(Boolean);
    return parts.length ? parts.join(' + ') : money(0, placements[0]?.currency || 'GBP');
  };
  const awaitingApproval = sheets.filter((s) => s.status === 'submitted').length;

  return (
    <div>
      <h1>Welcome, {profile?.full_name || 'candidate'}</h1>
      <p className="sub">Your JumbiTech placements, timesheets and documents in one place.</p>

      {placements.length > 0 && (
        <div className="card accent">
          <h3 style={{ marginTop: 0 }}>Current placement</h3>
          {placements.map((p) => (
            <p key={p.id} style={{ margin: '.25rem 0' }}>
              {p.role_title || 'Placement'}{p.clients?.name ? ` · ${p.clients.name}` : ''}
              {p.day_rate ? ` · ${money(p.day_rate, p.currency)}/day` : ''}
            </p>
          ))}
        </div>
      )}

      <div className="grid">
        <Link className="tile" to="/timesheets"><h3>{fmt('owed')}</h3><p>Approved, awaiting payment</p></Link>
        <Link className="tile" to="/timesheets"><h3>{fmt('paid')}</h3><p>Paid to date</p></Link>
        <Link className="tile" to="/timesheets"><h3>{awaitingApproval}</h3><p>Timesheets awaiting approval</p></Link>
      </div>

      <div className="grid">
        <Link className="tile" to="/timesheets">
          <h3>Submit a timesheet</h3>
          <p>Enter your hours for the week and submit for approval.</p>
        </Link>
        <Link className="tile" to="/contracts">
          <h3>View contracts</h3>
          <p>Download the documents relating to your placement.</p>
        </Link>
        <Link className="tile" to="/profile">
          <h3>My profile</h3>
          <p>Keep your details and skills up to date.</p>
        </Link>
      </div>
    </div>
  );
}
