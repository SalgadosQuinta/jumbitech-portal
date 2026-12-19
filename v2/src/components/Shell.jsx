import { NavLink } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { BUILD } from '../lib/supabase';
import { Brand } from './ui';

export default function Shell({ children }) {
  const { isOps, isContractor, isApprover, name, signOut, memberships } = useAuth();
  const links = [];
  if (isContractor) links.push(['/timesheets', 'My timesheets']);
  if (isApprover) links.push(['/approvals', 'Approvals'], ['/client-invoices', 'Invoices']);
  if (isOps) links.push(['/ops', 'Overview'], ['/ops/timesheets', 'Timesheets'], ['/ops/invoices', 'Invoicing'],
    ['/ops/clients', 'Clients'], ['/ops/people', 'People'], ['/ops/placements', 'Placements'], ['/ops/audit', 'Activity']);
  const orgNames = (memberships || []).map((m) => m.v2_orgs?.name).filter(Boolean);

  return (
    <div className="shell">
      <div className="staging-bar">Staging: test version of the new portal. Live data is not affected.</div>
      <header className="top">
        <Brand />
        <nav className="nav" aria-label="Main">
          {links.map(([to, label]) => <NavLink key={to} to={to} end={to === '/ops'}>{label}</NavLink>)}
        </nav>
        <div className="who">
          <span className="who-name">{name}<small>{orgNames.join(', ')}</small></span>
          <button className="btn ghost sm" onClick={signOut}>Sign out</button>
        </div>
      </header>
      <main className="content">{children}</main>
      <footer className="foot">JumbiTech Portal · {BUILD}</footer>
    </div>
  );
}
