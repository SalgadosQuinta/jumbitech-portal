import { useEffect, useState, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../../lib/supabase';
import { audit } from '../../lib/audit';
import { tempPassword } from '../../lib/passwords';
import { useTestMode } from '../../lib/testMode';

// Candidate management. Staff can see all candidate profiles, promote a user's
// role, and upload a contract PDF against a candidate.
export default function Candidates() {
  const [candidates, setCandidates] = useState([]);
  const [showTest, setShowTest] = useTestMode();
  const [msg, setMsg] = useState(null);

  // Invite state.
  const [invite, setInvite] = useState({ email: '', full_name: '', role: 'candidate', mode: 'password', is_test: false });
  const [inviteResult, setInviteResult] = useState(null);
  const [actionLink, setActionLink] = useState(null);

  async function callAdmin(payload) {
    const { data, error } = await supabase.functions.invoke('admin-users', { body: payload });
    if (error) {
      let detail = error.message;
      try { const ctx = await error.context?.json?.(); if (ctx?.error) detail = ctx.error; } catch { /* keep default */ }
      throw new Error(detail);
    }
    if (data?.error) throw new Error(data.error);
    return data;
  }

  async function sendInvite() {
    setMsg(null); setInviteResult(null);
    if (!invite.email) { setMsg({ type: 'err', text: 'Email is required.' }); return; }
    try {
      const payload = { action: 'invite', email: invite.email, full_name: invite.full_name, role: invite.role, is_test: invite.is_test };
      let pw = null;
      if (invite.mode === 'password') { pw = tempPassword(); payload.password = pw; }
      const res = await callAdmin(payload);
      setInviteResult({ ...res, temp_password: pw });
      setInvite({ email: '', full_name: '', role: 'candidate', mode: 'password', is_test: false });
      load();
    } catch (e) { setMsg({ type: 'err', text: e.message }); }
  }



  // Contract upload state.
  const [uploadFor, setUploadFor] = useState('');
  const [label, setLabel] = useState('');
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data } = await supabase
      .from('profiles')
      .select('id, full_name, email, role, mfa_exempt, is_test, candidate_profiles(headline, phone, location, skills)')
      .order('full_name');
    setCandidates(data || []);
  }, []);

  useEffect(() => { load(); }, [load]);

  async function toggleTest(id, isTest) {
    setMsg(null);
    try {
      await callAdmin({ action: 'update', user_id: id, is_test: isTest });
      setMsg({ type: 'ok', text: isTest ? 'Marked as a test account.' : 'Marked as a live account.' });
      load();
    } catch (e) { setMsg({ type: 'err', text: e.message }); }
  }

  async function changeRole(id, role) {
    const { error } = await supabase.from('profiles').update({ role }).eq('id', id);
    if (error) setMsg({ type: 'err', text: error.message });
    else { setMsg({ type: 'ok', text: 'Role updated.' }); audit('profile.role_change', 'profile', id, { role }); load(); }
  }

  async function uploadContract() {
    if (!uploadFor || !file || !label) {
      setMsg({ type: 'err', text: 'Choose a candidate, a label, and a PDF.' });
      return;
    }
    if (file.type !== 'application/pdf') {
      setMsg({ type: 'err', text: 'Contracts must be PDF files.' });
      return;
    }
    setBusy(true);
    setMsg(null);

    // Path convention: <candidate_uid>/<uuid>.pdf so storage RLS can check owner.
    const contractId = crypto.randomUUID();
    const path = `${uploadFor}/${contractId}.pdf`;

    const { error: upErr } = await supabase.storage.from('contracts').upload(path, file, {
      contentType: 'application/pdf',
      upsert: false,
    });
    if (upErr) { setMsg({ type: 'err', text: upErr.message }); setBusy(false); return; }

    const { error: rowErr } = await supabase.from('contracts').insert({
      candidate_id: uploadFor,
      label,
      storage_path: path,
    });
    if (rowErr) { setMsg({ type: 'err', text: rowErr.message }); setBusy(false); return; }

    setMsg({ type: 'ok', text: 'Contract uploaded.' });
    setLabel(''); setFile(null); setUploadFor('');
    setBusy(false);
  }

  const visible = candidates.filter((c) => showTest || !c.is_test);
  const hiddenCount = candidates.filter((c) => c.is_test).length;
  const candidateOptions = visible.filter((c) => c.role === 'candidate');

  return (
    <div>
      <h1>People</h1>
      <p className="sub">Everyone with a portal account. Create accounts here; nobody can self-register.</p>
      {msg && <div className={`card ${msg.type}`}>{msg.text}</div>}

      <div className="card accent">
        <h3 style={{ marginTop: 0 }}>Invite a new user</h3>
        <p className="muted">Accounts are created here only. The system attempts to email an invite; a setup link is also shown below to copy and send yourself.</p>
        <label>Full name</label>
        <input type="text" value={invite.full_name} onChange={(e) => setInvite((v) => ({ ...v, full_name: e.target.value }))} />
        <label>Email</label>
        <input type="email" value={invite.email} onChange={(e) => setInvite((v) => ({ ...v, email: e.target.value }))} />
        <label>Role</label>
        <select value={invite.role} onChange={(e) => setInvite((v) => ({ ...v, role: e.target.value }))}>
          <option value="candidate">Candidate</option>
          <option value="staff">Staff</option>
          <option value="client">Client</option>
        </select>
        <label style={{ display: 'flex', alignItems: 'center', gap: '.5rem' }}>
          <input type="checkbox" style={{ width: 'auto' }} checked={invite.is_test}
                 onChange={(e) => setInvite((v) => ({ ...v, is_test: e.target.checked }))} />
          This is a test account (excluded from live figures)
        </label>
        <label>Onboarding method</label>
        <select value={invite.mode} onChange={(e) => setInvite((v) => ({ ...v, mode: e.target.value }))}>
          <option value="password">Temporary password (recommended - you send it to them)</option>
          <option value="link">Emailed setup link</option>
        </select>
        <div style={{ marginTop: '1rem' }}>
          <button className="btn" onClick={sendInvite}>Create and invite</button>
        </div>
        {inviteResult && (
          <div className="card ok" style={{ marginTop: '1rem' }}>
            {inviteResult.temp_password ? (
              <>
                <p>Account created. Send the user this temporary password - it is shown once, and they must choose their own on first sign-in:</p>
                <h2 style={{ letterSpacing: '2px', marginTop: 0 }}>{inviteResult.temp_password}</h2>
              </>
            ) : (
              <p>Account created. {inviteResult.emailed ? 'An invite email has been attempted.' : 'The invite email could not be sent.'}</p>
            )}
            {inviteResult.setup_link && (
              <>
                <p><strong>Setup link (send this to the user):</strong></p>
                <textarea readOnly value={inviteResult.setup_link} rows={3} onFocus={(e) => e.target.select()} />
              </>
            )}
          </div>
        )}
        {actionLink && (
          <div className="card ok" style={{ marginTop: '1rem' }}>
            <p><strong>{actionLink.label}</strong></p>
            <textarea readOnly value={actionLink.link} rows={3} onFocus={(e) => e.target.select()} />
          </div>
        )}
      </div>

      <div className="card">
        <h3 style={{ marginTop: 0 }}>Upload a contract</h3>
        <label>Candidate</label>
        <select value={uploadFor} onChange={(e) => setUploadFor(e.target.value)}>
          <option value="">Select candidate</option>
          {candidateOptions.map((c) => <option key={c.id} value={c.id}>{c.full_name || c.email}</option>)}
        </select>
        <label>Document label</label>
        <input type="text" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Contract of engagement" />
        <label>PDF file</label>
        <input type="file" accept="application/pdf" onChange={(e) => setFile(e.target.files[0])} />
        <div style={{ marginTop: '1rem' }}>
          <button className="btn" onClick={uploadContract} disabled={busy}>{busy ? 'Uploading…' : 'Upload contract'}</button>
        </div>
      </div>

      <div className="section-head">
        <h2>All users</h2>
        <label style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '.4rem', fontWeight: 500, fontSize: '.88rem' }}>
          <input type="checkbox" style={{ width: 'auto' }} checked={showTest}
                 onChange={(e) => setShowTest(e.target.checked)} />
          Show test accounts
        </label>
      </div>
      {!showTest && hiddenCount > 0 && (
        <div className="card warn" style={{ marginTop: 0 }}>
          {hiddenCount} test {hiddenCount === 1 ? 'account is' : 'accounts are'} hidden.{' '}
          <a href="#" onClick={(e) => { e.preventDefault(); setShowTest(true); }}>Show them</a>
        </div>
      )}
      <table>
        <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Test</th><th>Security</th><th>Actions</th></tr></thead>
        <tbody>
          {visible.map((c) => (
            <tr key={c.id}>
              <td><Link to={`/candidates/${c.id}`}>{c.full_name || c.email}</Link></td>
              <td>{c.email}</td>

              <td>
                <select value={c.role} onChange={(e) => changeRole(c.id, e.target.value)}>
                  <option value="candidate">Candidate</option>
                  <option value="staff">Staff</option>
                  <option value="client">Client</option>
                </select>
              </td>
              <td>
                <label style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '.35rem', fontWeight: 500, fontSize: '.85rem' }}>
                  <input type="checkbox" style={{ width: 'auto' }} checked={!!c.is_test}
                         disabled={c.role === 'staff'}
                         title={c.role === 'staff' ? 'Staff accounts cannot be test accounts' : ''}
                         onChange={(e) => toggleTest(c.id, e.target.checked)} />
                  Test
                </label>
              </td>
              <td>{c.mfa_exempt
                ? <span className="badge-warn">MFA off</span>
                : <span className="badge-ok">MFA required</span>}</td>
              <td className="row-actions">
                <Link className="btn sm ghost" to={`/candidates/${c.id}`}>Manage</Link>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
