import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { money, monthLabel } from '../lib/periods';
import { Empty, Notice } from '../components/ui';

export default function ClientInvoices() {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    supabase.from('v2_invoices').select('*, v2_orgs(name)').order('month', { ascending: false })
      .then(({ data, error: e }) => { if (e) setError(e.message); setRows(data || []); });
  }, []);
  if (rows === null) return <div className="loading">Loading…</div>;
  return (
    <div className="page">
      <h1>Invoices</h1>
      {error && <Notice tone="bad">{error}</Notice>}
      {rows.length === 0 ? <Empty>No invoices yet. Each month's approved weeks are combined into one invoice.</Empty> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Month</th><th>Company</th><th className="num">Days</th><th className="num">Total</th><th>Status</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.id}><td>{monthLabel(r.month)}</td><td>{r.v2_orgs?.name}</td><td className="num">{Number(r.days)}</td><td className="num">{money(r.total, r.currency)}</td><td>{r.status === 'issued' ? 'Issued' : 'Void'}</td></tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}
