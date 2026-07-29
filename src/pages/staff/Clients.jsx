import { useEffect, useState, useCallback } from 'react';
import { supabase } from '../../lib/supabase';
import { useTestMode } from '../../lib/testMode';

export default function Clients() {
  const [clients, setClients] = useState([]);
  const [counts, setCounts] = useState({});   // client_id -> placement counts
  const [name, setName] = useState('');
  const [isTest, setIsTest] = useState(false);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [showTest, setShowTest] = useTestMode();

  const load = useCallback(async () => {
    const [c, p] = await Promise.all([
      supabase.from('clients').select('id, name, is_test, created_at').order('name'),
      supabase.from('placements').select('id, client_id, active'),
    ]);
    setClients(c.data || []);
    const acc = {};
    for (const pl of p.data || []) {
      if (!pl.client_id) continue;
      acc[pl.client_id] = acc[pl.client_id] || { total: 0, active: 0 };
      acc[pl.client_id].total += 1;
      if (pl.active) acc[pl.client_id].active += 1;
    }
    setCounts(acc);
  }, []);

  useEffect(() => { load(); }, [load]);

  const visible = clients.filter((c) => showTest || !c.is_test);
  const hiddenCount = clients.filter((c) => c.is_test).length;

  async function add() {
    if (!name.trim()) return;
    setBusy(true); setMsg(null);
    const { error } = await supabase.from('clients').insert({ name: name.trim(), is_test: isTest });
    if (error) setMsg({ type: 'err', text: error.message });
    else { setMsg({ type: 'ok', text: 'Client added.' }); setName(''); setIsTest(false); load(); }
    setBusy(false);
  }

  async function toggleTest(client, next) {
    setBusy(true); setMsg(null);
    const { error } = await supabase.from('clients').update({ is_test: next }).eq('id', client.id);
    if (error) setMsg({ type: 'err', text: error.message });
    else { setMsg({ type: 'ok', text: next ? 'Marked as a test client.' : 'Marked as a live client.' }); load(); }
    setBusy(false);
  }

  async function remove(client) {
    const c = counts[client.id];
    if (c && c.total > 0) {
      setMsg({ type: 'err', text: `${client.name} still has ${c.total} placement${c.total === 1 ? '' : 's'}. Remove or reassign those first.` });
      return;
    }
    if (!window.confirm(`Delete ${client.name}? This cannot be undone.`)) return;
    setBusy(true); setMsg(null);
    const { error } = await supabase.from('clients').delete().eq('id', client.id);
    if (error) setMsg({ type: 'err', text: error.message });
    else { setMsg({ type: 'ok', text: 'Client deleted.' }); load(); }
    setBusy(false);
  }

  return (
    <div>
      <h1>Clients</h1>
      <p className="sub">The end-client organisations candidates are placed into.</p>
      {msg && <div className={`card ${msg.type}`}>{msg.text}</div>}

      <div className="card">
        <h3 style={{ marginTop: 0 }}>Add a client</h3>
        <label>Organisation name</label>
        <input type="text" value={name} onChange={(e) => setName(e.target.value)} />
        <label style={{ display: 'flex', alignItems: 'center', gap: '.5rem' }}>
          <input type="checkbox" style={{ width: 'auto' }} checked={isTest}
                 onChange={(e) => setIsTest(e.target.checked)} />
          This is a test client (excluded from live views)
        </label>
        <div style={{ marginTop: '1rem' }}>
          <button className="btn" onClick={add} disabled={busy}>{busy ? 'Adding…' : 'Add client'}</button>
        </div>
      </div>

      <div className="section-head">
        <h2>All clients</h2>
        <label style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '.4rem', fontWeight: 500, fontSize: '.88rem' }}>
          <input type="checkbox" style={{ width: 'auto' }} checked={showTest}
                 onChange={(e) => setShowTest(e.target.checked)} />
          Show test clients
        </label>
      </div>

      {!showTest && hiddenCount > 0 && (
        <div className="card warn" style={{ marginTop: 0 }}>
          {hiddenCount} test {hiddenCount === 1 ? 'client is' : 'clients are'} hidden.{' '}
          <a href="#" onClick={(e) => { e.preventDefault(); setShowTest(true); }}>Show them</a>
        </div>
      )}

      {visible.length === 0 ? <p className="muted">No clients yet.</p> : (
        <table>
          <thead>
            <tr><th>Name</th><th>Placements</th><th>Test</th><th>Added</th><th>Actions</th></tr>
          </thead>
          <tbody>
            {visible.map((c) => {
              const n = counts[c.id] || { total: 0, active: 0 };
              return (
                <tr key={c.id}>
                  <td>{c.name}{c.is_test && <span className="badge-warn" style={{ marginLeft: '.4rem' }}>TEST</span>}</td>
                  <td>{n.total === 0 ? <span className="muted">None</span> : `${n.total} (${n.active} active)`}</td>
                  <td>
                    <label style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '.35rem', fontWeight: 500, fontSize: '.85rem' }}>
                      <input type="checkbox" style={{ width: 'auto' }} checked={!!c.is_test}
                             onChange={(e) => toggleTest(c, e.target.checked)} />
                      Test
                    </label>
                  </td>
                  <td>{new Date(c.created_at).toLocaleDateString('en-GB')}</td>
                  <td>
                    <button className="btn sm ghost" disabled={busy || n.total > 0}
                            title={n.total > 0 ? 'Client has placements and cannot be deleted' : 'Delete this client'}
                            onClick={() => remove(c)}>
                      Delete
                    </button>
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
