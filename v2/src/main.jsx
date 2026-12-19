import { createRoot } from 'react-dom/client';
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './lib/auth';
import Shell from './components/Shell';
import SignIn from './pages/SignIn';
import Contractor from './pages/Contractor';
import Approvals from './pages/Approvals';
import ClientInvoices from './pages/ClientInvoices';
import { OpsOverview, OpsTimesheets, OpsInvoices, OpsClients, OpsPeople, OpsPlacements, OpsAudit, OpsClientDetail, OpsViewAs, OpsPayments } from './pages/Ops';
import { Empty } from './components/ui';
import './styles.css';

function Home() {
  const { isOps, isContractor, isApprover, realOps } = useAuth();
  if (isOps) return <Navigate to="/ops" replace />;
  if (isApprover) return <Navigate to="/approvals" replace />;
  if (isContractor) return <Navigate to="/timesheets" replace />;
  if (realOps) return <Navigate to="/ops/view-as" replace />;
  return <Empty>Your account is not set up in the new portal yet. Ask JumbiTech to add you.</Empty>;
}

function Gate() {
  const { loading, session, mfaDone, memberships, isOps, isContractor, isApprover, realOps, viewing } = useAuth();
  if (loading || (session && mfaDone && memberships === null)) return <div className="loading">Loading…</div>;
  if (!session || !mfaDone) return <SignIn />;
  return (
    <Shell>
      <Routes>
        <Route path="/" element={<Home />} />
        {isContractor && <Route path="/timesheets" element={<Contractor />} />}
        {isApprover && <Route path="/approvals" element={<Approvals />} />}
        {isApprover && <Route path="/client-invoices" element={<ClientInvoices />} />}
        {isOps && <Route path="/ops" element={<OpsOverview />} />}
        {isOps && <Route path="/ops/timesheets" element={<OpsTimesheets />} />}
        {isOps && <Route path="/ops/invoices" element={<OpsInvoices />} />}
        {isOps && <Route path="/ops/payments" element={<OpsPayments />} />}
        {isOps && <Route path="/ops/clients" element={<OpsClients />} />}
        {isOps && <Route path="/ops/clients/:id" element={<OpsClientDetail />} />}
        {isOps && <Route path="/ops/people" element={<OpsPeople />} />}
        {isOps && <Route path="/ops/placements" element={<OpsPlacements />} />}
        {isOps && <Route path="/ops/audit" element={<OpsAudit />} />}
        {realOps && !viewing && <Route path="/ops/view-as" element={<OpsViewAs />} />}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Shell>
  );
}

createRoot(document.getElementById('root')).render(
  <AuthProvider><HashRouter><Gate /></HashRouter></AuthProvider>,
);
