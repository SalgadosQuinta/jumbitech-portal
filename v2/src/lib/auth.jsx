import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { supabase } from './supabase';

const Ctx = createContext(null);
const IDLE_MS = 30 * 60 * 1000; // signed out after 30 minutes without activity

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null);
  const [aal, setAal] = useState(null);
  const [memberships, setMemberships] = useState(null);
  const [loading, setLoading] = useState(true);
  const lastActive = useRef(Date.now());

  const load = useCallback(async (s) => {
    setSession(s);
    if (!s) { setAal(null); setMemberships(null); return; }
    const { data: level } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    setAal(level ?? null);
    if (level?.currentLevel === 'aal2') {
      const { data } = await supabase
        .from('v2_members')
        .select('org_id, role, full_name, email, active, v2_orgs(id, name, kind, is_test)')
        .eq('user_id', s.user.id)
        .eq('active', true);
      setMemberships(data || []);
    } else {
      setMemberships(null);
    }
  }, []);

  useEffect(() => {
    let alive = true;
    supabase.auth.getSession().then(async ({ data }) => {
      if (!alive) return;
      await load(data.session);
      setLoading(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => { load(s); });
    return () => { alive = false; sub.subscription.unsubscribe(); };
  }, [load]);

  // Idle sign out.
  useEffect(() => {
    if (!session) return undefined;
    const touch = () => { lastActive.current = Date.now(); };
    const events = ['mousemove', 'keydown', 'click', 'touchstart', 'scroll'];
    events.forEach((e) => window.addEventListener(e, touch, { passive: true }));
    const timer = setInterval(async () => {
      if (Date.now() - lastActive.current > IDLE_MS) {
        sessionStorage.setItem('jt2_idle', '1');
        await supabase.auth.signOut();
      }
    }, 30000);
    return () => { events.forEach((e) => window.removeEventListener(e, touch)); clearInterval(timer); };
  }, [session]);

  const roles = new Set((memberships || []).map((m) => m.role));
  const agency = (memberships || []).find((m) => m.v2_orgs?.kind === 'agency');
  const value = {
    session,
    user: session?.user ?? null,
    loading,
    aal,
    mfaDone: aal?.currentLevel === 'aal2',
    mfaEnrolled: aal?.nextLevel === 'aal2',
    memberships,
    isOps: roles.has('ops') || roles.has('admin'),
    isAdmin: roles.has('admin'),
    isContractor: roles.has('contractor'),
    isApprover: roles.has('approver') || roles.has('client_admin'),
    clientOrgs: (memberships || []).filter((m) => m.v2_orgs?.kind === 'client').map((m) => m.v2_orgs),
    name: agency?.full_name || (memberships || [])[0]?.full_name || session?.user?.email || '',
    reload: async () => { const { data } = await supabase.auth.getSession(); await load(data.session); },
    signOut: () => supabase.auth.signOut(),
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useAuth = () => useContext(Ctx);
