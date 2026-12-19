import { useEffect, useState } from 'react';
import { supabase, message, STAGING_URL } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { Brand, Notice } from '../components/ui';

// Sign in: password or magic link, then the authenticator. Enrolment is forced
// for anyone without an authenticator. Nobody reaches data without aal2.
export default function SignIn() {
  const { session, mfaEnrolled, reload } = useAuth();
  const [mode, setMode] = useState('password');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const idle = sessionStorage.getItem('jt2_idle') === '1';

  useEffect(() => { if (session) sessionStorage.removeItem('jt2_idle'); }, [session]);

  async function withPassword(e) {
    e.preventDefault(); setError(''); setBusy(true);
    const { error: err } = await supabase.auth.signInWithPassword({ email, password });
    setBusy(false);
    if (err) setError(message(err)); else reload();
  }

  async function withLink(e) {
    e.preventDefault(); setError(''); setBusy(true);
    const { error: err } = await supabase.auth.signInWithOtp({
      email, options: { shouldCreateUser: false, emailRedirectTo: STAGING_URL },
    });
    setBusy(false);
    if (err) setError(message(err)); else setSent(true);
  }

  if (session) return mfaEnrolled ? <MfaVerify /> : <MfaEnrol />;

  return (
    <AuthLayout>
      <h1 className="auth-title">Sign in</h1>
      <p className="muted">Accounts are created by JumbiTech. Every sign in also needs your authenticator code.</p>
      {idle && <Notice tone="warn">You were signed out after 30 minutes without activity.</Notice>}
      {error && <Notice tone="bad">{error}</Notice>}
      <div className="seg" role="tablist" aria-label="Sign in method">
        <button role="tab" aria-selected={mode === 'password'} className={mode === 'password' ? 'on' : ''} onClick={() => { setMode('password'); setError(''); }}>Password</button>
        <button role="tab" aria-selected={mode === 'link'} className={mode === 'link' ? 'on' : ''} onClick={() => { setMode('link'); setError(''); setSent(false); }}>Email link</button>
      </div>
      {mode === 'password' ? (
        <form onSubmit={withPassword} className="stack">
          <label>Work email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="username" /></label>
          <label>Password<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" /></label>
          <button className="btn primary" disabled={busy}>{busy ? 'Signing in…' : 'Continue'}</button>
        </form>
      ) : sent ? (
        <Notice tone="good">If that address has an account, a sign in link is on its way. It works once and expires after 15 minutes.</Notice>
      ) : (
        <form onSubmit={withLink} className="stack">
          <label>Work email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="username" /></label>
          <button className="btn primary" disabled={busy}>{busy ? 'Sending…' : 'Email me a sign in link'}</button>
        </form>
      )}
      <button className="btn ghost" disabled title="Available on request for client companies">Sign in with your company account (SSO)</button>
    </AuthLayout>
  );
}

function MfaVerify() {
  const { reload, signOut } = useAuth();
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function verify(e) {
    e.preventDefault(); setError(''); setBusy(true);
    const { data: factors } = await supabase.auth.mfa.listFactors();
    const f = factors?.totp?.[0];
    if (!f) { setBusy(false); setError('No authenticator found on this account.'); return; }
    const { error: err } = await supabase.auth.mfa.challengeAndVerify({ factorId: f.id, code: code.replace(/\s/g, '') });
    setBusy(false);
    if (err) setError(message(err)); else reload();
  }

  return (
    <AuthLayout>
      <h1 className="auth-title">Enter your code</h1>
      <p className="muted">Open your authenticator app and enter the 6 digit code for JumbiTech.</p>
      {error && <Notice tone="bad">{error}</Notice>}
      <form onSubmit={verify} className="stack">
        <label>Authenticator code<input className="code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={code} onChange={(e) => setCode(e.target.value)} required autoFocus /></label>
        <button className="btn primary" disabled={busy}>{busy ? 'Checking…' : 'Verify and continue'}</button>
      </form>
      <p className="muted small">Lost your device? Ask JumbiTech to reset your authenticator. Resets are checked and logged.</p>
      <button className="btn ghost" onClick={signOut}>Use a different account</button>
    </AuthLayout>
  );
}

function MfaEnrol() {
  const { reload, signOut } = useAuth();
  const [qr, setQr] = useState(null);
  const [factorId, setFactorId] = useState(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    (async () => {
      const { data: existing } = await supabase.auth.mfa.listFactors();
      for (const f of existing?.all || []) if (f.status === 'unverified') await supabase.auth.mfa.unenroll({ factorId: f.id });
      const { data, error: err } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: `JumbiTech ${Date.now()}` });
      if (!alive) return;
      if (err) setError(message(err)); else { setFactorId(data.id); setQr(data.totp.qr_code); }
    })();
    return () => { alive = false; };
  }, []);

  async function verify(e) {
    e.preventDefault(); setError('');
    const { error: err } = await supabase.auth.mfa.challengeAndVerify({ factorId, code: code.replace(/\s/g, '') });
    if (err) setError(message(err)); else reload();
  }

  return (
    <AuthLayout>
      <h1 className="auth-title">Set up your authenticator</h1>
      <p className="muted">JumbiTech requires an authenticator app for every account. Scan the code with Microsoft Authenticator, Google Authenticator or similar.</p>
      {error && <Notice tone="bad">{error}</Notice>}
      <div className="qr">{qr ? <img src={qr} alt="QR code to scan with your authenticator app" width="180" height="180" /> : <span className="muted">Preparing…</span>}</div>
      <form onSubmit={verify} className="stack">
        <label>Code from the app<input className="code" inputMode="numeric" maxLength={7} value={code} onChange={(e) => setCode(e.target.value)} required /></label>
        <button className="btn primary" disabled={!factorId}>Confirm</button>
      </form>
      <button className="btn ghost" onClick={signOut}>Cancel and sign out</button>
    </AuthLayout>
  );
}

function AuthLayout({ children }) {
  return (
    <div className="auth">
      <aside className="auth-side">
        <Brand dark />
        <div>
          <h2>Timesheets, approvals and invoices in one place.</h2>
          <p>Contractors submit each week. Clients approve in one click. JumbiTech combines the approved weeks into one monthly invoice.</p>
        </div>
        <ul className="auth-points">
          <li>Authenticator code required for every account</li>
          <li>Each client sees only its own people and timesheets</li>
          <li>Signed out automatically after 30 minutes idle</li>
        </ul>
      </aside>
      <main className="auth-main"><div className="auth-card">{children}</div></main>
    </div>
  );
}
