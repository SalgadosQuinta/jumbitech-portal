import { useState } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';

// Shown when a user arrives via an invite or recovery link and must set a
// password before continuing. After saving, the normal flow resumes (MFA
// enrolment for new users, dashboard for existing).
export default function SetPassword() {
  const { hasMfaEnrolled, mfaSatisfied, refreshMfa, profile } = useAuth();
  const needsMfaFirst = hasMfaEnrolled && !mfaSatisfied && !profile?.mfa_exempt;
  const [code, setCode] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function verifyMfa(e) {
    e.preventDefault();
    setError('');
    setBusy(true);
    const { data: factors } = await supabase.auth.mfa.listFactors();
    const totp = factors?.totp?.[0];
    if (!totp) { setError('No authenticator found on this account. Contact JumbiTech.'); setBusy(false); return; }
    const { data: challenge, error: cErr } = await supabase.auth.mfa.challenge({ factorId: totp.id });
    if (cErr) { setError(cErr.message); setBusy(false); return; }
    const { error: vErr } = await supabase.auth.mfa.verify({ factorId: totp.id, challengeId: challenge.id, code });
    if (vErr) { setError(vErr.message); setBusy(false); return; }
    await refreshMfa();
    setBusy(false);
  }

  async function save(e) {
    e.preventDefault();
    setError('');
    if (pw.length < 10) { setError('Password must be at least 10 characters.'); return; }
    if (pw !== pw2) { setError('Passwords do not match.'); return; }
    setBusy(true);
    // Update password first, then metadata separately: a combined call fails
    // silently on some sessions and the user was left stuck with no reason shown.
    const { error: pwErr } = await supabase.auth.updateUser({ password: pw });
    if (pwErr) {
      const m = pwErr.message || 'Could not set your password.';
      setError(/same.*password|different from the old/i.test(m)
        ? 'Please choose a password different from your temporary one.'
        : m);
      setBusy(false);
      return;
    }
    const { error: metaErr } = await supabase.auth.updateUser({
      data: { invited: false, must_set_password: false },
    });
    if (metaErr) { setError(metaErr.message); setBusy(false); return; }
    sessionStorage.removeItem('jtp_recovery');
    window.location.hash = '#/';
    window.location.reload();
  }

  return (
    <div className="auth-wrap">
      <div className="auth-brand"><img src="/logo.png" alt="JumbiTech" /></div>
      <h1>Set your password</h1>
      <p className="sub">Choose the password you will use to sign in to the JumbiTech portal.</p>
      {error && <div className="card err">{error}</div>}
      {needsMfaFirst ? (
        <form onSubmit={verifyMfa}>
          <p>First, confirm it is you: enter the 6-digit code from your authenticator app.</p>
          <label htmlFor="code">Authentication code</label>
          <input id="code" type="text" inputMode="numeric" pattern="[0-9]*" maxLength={6}
                 value={code} onChange={(e) => setCode(e.target.value)} required autoFocus />
          <div style={{ marginTop: '1.25rem' }}>
            <button className="btn" type="submit" disabled={busy}>{busy ? 'Verifying…' : 'Verify'}</button>
          </div>
        </form>
      ) : (
      <form onSubmit={save}>
        <label htmlFor="pw">New password</label>
        <input id="pw" type="password" value={pw} onChange={(e) => setPw(e.target.value)} required minLength={10} autoComplete="new-password" />
        <label htmlFor="pw2">Confirm password</label>
        <input id="pw2" type="password" value={pw2} onChange={(e) => setPw2(e.target.value)} required autoComplete="new-password" />
        <p className="muted" style={{ fontSize: '.85rem' }}>At least 10 characters. You will set up or confirm two-factor authentication next.</p>
        <div style={{ marginTop: '1.25rem' }}>
          <button className="btn" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save and continue'}</button>
        </div>
      </form>
      )}
    </div>
  );
}
