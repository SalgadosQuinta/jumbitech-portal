import { useState } from 'react';
import { supabase } from '../lib/supabase';

export default function Login() {
  const [mode, setMode] = useState('signin'); // signin | mfa | otp
  const [sent, setSent] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [factorId, setFactorId] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function signIn(e) {
    e.preventDefault();
    setError('');
    setBusy(true);
    const { error: signErr } = await supabase.auth.signInWithPassword({ email, password });
    if (signErr) {
      setError(signErr.message);
      setBusy(false);
      return;
    }
    // Check whether a second factor is required to reach aal2.
    const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (aal?.nextLevel === 'aal2' && aal?.currentLevel !== 'aal2') {
      const { data: factors } = await supabase.auth.mfa.listFactors();
      const totp = factors?.totp?.[0];
      if (totp) {
        setFactorId(totp.id);
        setMode('mfa');
        setBusy(false);
        return;
      }
    }
    // No MFA enrolled yet, or already satisfied: the app router will route them
    // onward (to enrolment if needed).
    window.location.reload();
  }

  async function sendLink(e) {
    e.preventDefault();
    setError('');
    setBusy(true);
    const { error: otpErr } = await supabase.auth.signInWithOtp({
      email,
      options: { shouldCreateUser: false },
    });
    if (otpErr) { setError(otpErr.message); setBusy(false); return; }
    setSent(true);
    setBusy(false);
  }

  async function verify(e) {
    e.preventDefault();
    setError('');
    setBusy(true);
    const { data: challenge, error: cErr } = await supabase.auth.mfa.challenge({ factorId });
    if (cErr) { setError(cErr.message); setBusy(false); return; }
    const { error: vErr } = await supabase.auth.mfa.verify({
      factorId,
      challengeId: challenge.id,
      code,
    });
    if (vErr) { setError(vErr.message); setBusy(false); return; }
    window.location.reload();
  }

  return (
    <div className="auth-wrap">
      <div className="auth-brand">
        <img src="/logo.png" alt="JumbiTech" />
      </div>
      <h1>JumbiTech <span style={{ color: 'var(--bronze)' }}>Portal</span></h1>
      <p className="sub">Sign in to access your account. Accounts are created by JumbiTech; contact your consultant if you need access.</p>

      {error && <div className="card err">{error}</div>}

      {mode === 'signin' && (
        <form onSubmit={signIn}>
          <label htmlFor="email">Email</label>
          <input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="username" />
          <label htmlFor="pw">Password</label>
          <input id="pw" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" />
          <div style={{ marginTop: '1.25rem' }}>
            <button className="btn" type="submit" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
          </div>
          <p className="muted" style={{ marginTop: '1rem' }}>
            Trouble signing in?{' '}
            <a href="#" onClick={(e) => { e.preventDefault(); setError(''); setSent(false); setMode('otp'); }}>Email me a sign-in link</a>
          </p>
        </form>
      )}

      {mode === 'otp' && (
        <form onSubmit={sendLink}>
          {sent ? (
            <div className="card ok">
              <p>If that email has a portal account, a sign-in link is on its way. Open it on this device. Delivery can take a few minutes; check spam too.</p>
            </div>
          ) : (
            <>
              <p>Enter your account email and we will send a one-time sign-in link.</p>
              <label htmlFor="otpemail">Email</label>
              <input id="otpemail" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="username" />
              <div style={{ marginTop: '1.25rem' }}>
                <button className="btn" type="submit" disabled={busy}>{busy ? 'Sending…' : 'Send sign-in link'}</button>
              </div>
            </>
          )}
          <p className="muted" style={{ marginTop: '1rem' }}>
            <a href="#" onClick={(e) => { e.preventDefault(); setError(''); setMode('signin'); }}>Back to password sign-in</a>
          </p>
        </form>
      )}


      {mode === 'mfa' && (
        <form onSubmit={verify}>
          <p>Enter the 6-digit code from your authenticator app.</p>
          <label htmlFor="code">Authentication code</label>
          <input id="code" type="text" inputMode="numeric" pattern="[0-9]*" maxLength={6}
                 value={code} onChange={(e) => setCode(e.target.value)} required autoFocus />
          <div style={{ marginTop: '1.25rem' }}>
            <button className="btn" type="submit" disabled={busy}>{busy ? 'Verifying…' : 'Verify'}</button>
          </div>
        </form>
      )}
    </div>
  );
}
