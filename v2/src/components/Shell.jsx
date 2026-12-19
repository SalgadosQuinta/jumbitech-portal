import { NavLink } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { BUILD } from '../lib/supabase';
import { Brand } from './ui';

const ROLE_LABEL = { contractor: 'Contractor', approver: 'Approver', client_admin: 'Client administrator', ops: 'Operations', admin: 'Administrator' };

export default function Shell({ children }) {
  const { isOps, isContractor, isApprover, name, signOut, memberships, realOps, viewing, stopViewAs } = useAuth();
  const links = [];
  if (isContractor) links.push(['/timesheets', 'My timesheets']);
  if (isApprover) links.push(['/approvals', 'Approvals'], ['/client-invoices', 'Invoices']);
  if (isOps) links.push(['/ops', 'Overview'], ['/ops/timesheets', 'Timesheets'], ['/ops/invoices', 'Invoicing'], ['/ops/payments', 'Contractor pay'],
    ['/ops/clients', 'Clients'], ['/ops/people', 'People'], ['/ops/placements', 'Placements'], ['/ops/audit', 'Activity']);
  if (realOps && !viewing) links.push(['/ops/view-as', 'View as']);
  const orgNames = (memberships || []).map((m) => m.v2_orgs?.name).filter(Boolean);

  return (
    <div className="shell">
      <div className="staging-bar">Staging: test version of the new portal. Live data is not affected.</div>
      {viewing && (
        <div className="viewas-bar" role="status">
          <span>Viewing as <b>{viewing.name}</b> ({[...new Set(viewing.roles)].map((r) => ROLE_LABEL[r] || r).join(', ')}, {viewing.orgs.join(', ')}). Sample data. Everything you do is recorded as you, acting as this person.</span>
          <button className="btn sm" onClick={stopViewAs}>Stop viewing as</button>
        </div>
      )}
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
