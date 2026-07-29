import { NavLink } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { APP_BUILD } from '../lib/config';
import { useTestMode } from '../lib/testMode';

const NAV = {
  candidate: [
    ['/', 'Overview', true],
    ['/timesheets', 'Timesheets'],
    ['/contracts', 'Contracts'],
    ['/profile', 'My profile'],
  ],
  staff: [
    ['/', 'Dashboard', true],
    ['/candidates', 'People'],
    ['/placements', 'Placements'],
    ['/timesheets', 'Timesheets'],
    ['/approvals', 'Approvals'],
    ['/clients', 'Clients'],
  ],
  client: [
    ['/', 'Overview', true],
    ['/placements', 'Placements'],
    ['/approvals', 'Approvals'],
  ],
};

// Staff get an enterprise admin console: persistent sidebar, dense content area.
function AdminShell({ items, profile, signOut, children }) {
  const [showTestAccounts, setShowTestAccounts] = useTestMode();
  return (
    <div className="admin-layout">
      <aside className="admin-side">
        <div className="side-brand">
          <img src="/logo.png" alt="" className="brand-mark" />
          <span>Jumbi<em>Tech</em></span>
        </div>
        <div className="side-label">Administration</div>
        {items.map(([to, label, end]) => (
          <NavLink key={to} to={to} end={end} className={({ isActive }) => (isActive ? 'active' : '')}>
            {label}
          </NavLink>
        ))}
        <div className="side-foot">
          Build {APP_BUILD}<br />{navigator.onLine ? 'Connected' : 'Offline'}
        </div>
      </aside>
      <div className="admin-main">
        <header className="admin-top">
          <strong style={{ fontSize: '.95rem' }}>Placement management</strong>
          <label style={{ margin: 0, marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: '.4rem', fontWeight: 500, fontSize: '.85rem' }}>
            <input type="checkbox" style={{ width: 'auto' }} checked={showTestAccounts}
                   onChange={(e) => setShowTestAccounts(e.target.checked)} />
            Show test accounts
          </label>
          <span className="who" style={{ marginLeft: '1rem' }}>{profile?.full_name || profile?.email} · Staff</span>
          <button className="btn ghost sm" onClick={signOut}>Log out</button>
        </header>
        {showTestAccounts && (
          <div style={{ background: '#FBEEE0', color: '#8A5A16', padding: '.5rem 1.75rem', fontSize: '.85rem', fontWeight: 600 }}>
            Test accounts are visible. Figures shown include test data and do not reflect live totals.
          </div>
        )}
        <div className="admin-body">{children}</div>
      </div>
    </div>
  );
}

export default function Shell({ children }) {
  const { profile, role, signOut } = useAuth();
  const items = NAV[role] || [];

  if (role === 'staff') {
    return <AdminShell items={items} profile={profile} signOut={signOut}>{children}</AdminShell>;
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <img src="/logo.png" alt="" className="brand-mark" />
          <span>Jumbi<em>Tech</em></span>
        </div>
        <nav>
          {items.map(([to, label, end]) => (
            <NavLink key={to} to={to} end={end} className={({ isActive }) => (isActive ? 'active' : '')}>
              {label}
            </NavLink>
          ))}
        </nav>
        <div className="spacer" />
        <span className="who">{profile?.full_name || profile?.email}</span>
        <button className="btn ghost sm" onClick={signOut}>Log out</button>
      </header>
      <main className="container">{children}</main>
      <footer className="container muted" style={{ fontSize: '.78rem', paddingTop: 0 }}>
        Build {APP_BUILD} · {navigator.onLine ? 'online' : 'offline'}
      </footer>
    </div>
  );
}
