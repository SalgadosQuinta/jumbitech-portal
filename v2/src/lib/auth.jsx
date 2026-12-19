import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { supabase, getViewAs, setViewAs } from './supabase';

const Ctx = createContext(null);
const IDLE_MS = 30 * 60 * 1000; // signed out after 30 minutes without activity

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null);
  const [aal, setAal] = useState(null);
  const [memberships, setMemberships] = useState(null);
  const [loading, setLoading] = useState(true);
  const [realOps, setRealOps] = useState(false);
  const [viewing, setViewing] = useState(null); // the sample person being viewed as
  const lastActive = useRef(Date.now());

  const load = useCallback(async (s) => {
    setSession(s);
    if (!s) { setAal(null); setMemberships(null); setRealOps(false); setViewing(null); setViewAs(''); return; }
    const { data: level } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    setAal(level ?? null);
    if (level?.currentLevel === 'aal2') {
      const { data: ops } = await supabase.rpc('v2_real_is_ops');
      setRealOps(!!ops);
      let who = s.user.id;
      let person = null;
      const asId = getViewAs();
      if (asId && ops) {
        const { data: people } = await supabase.rpc('v2_sample_people');
        const rows = (people || []).filter((p) => p.user_id === asId);
        if (rows.length) {
          who = asId;
          person = { id: asId, name: rows[0].full_name || rows[0].email, roles: rows.map((r) => r.role), orgs: rows.map((r) => r.org_name) };
        } else {
          setViewAs('');
        }
      } else if (asId) {
        setViewAs('');
      }
      setViewing(person);
      const { data } = await supabase
        .from('v2_members')
        .select('org_id, role, full_name, email, active, v2_orgs(id, name, kind, is_test)')
        .eq('user_id', who)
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
      if (/access_token=|refresh_token=|error_description=/.test(window.location.hash)) {
        window.history.replaceState(null, '', window.location.pathname + window.location.search + '#/');
      }
      await load(data.session);
      setLoading(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => { load(s); });
    return () => { alive = false; sub.subscription.unsubscribe(); };
  }, [load]);

  // Idle sign out. Activity in any tab counts, because the session is shared
  // across tabs: one idle background tab must not sign out the tab in use.
  // A page restored by the Back button checks the shared time, not its own.
  useEffect(() => {
    if (!session) return undefined;
    const KEY = 'jt2_last_active';
    const shared = () => { try { return Number(localStorage.getItem(KEY)) || 0; } catch { return 0; } };
    const touch = () => {
      const now = Date.now();
      if (now - lastActive.current < 15000 && shared()) return;
      lastActive.current = now;
      try { localStorage.setItem(KEY, String(now)); } catch { /* ignore */ }
    };
    touch();
    const events = ['mousemove', 'keydown', 'click', 'touchstart', 'scroll', 'focus', 'pageshow'];
    events.forEach((e) => window.addEventListener(e, touch, { passive: true }));
    const timer = setInterval(async () => {
      const last = Math.max(lastActive.current, shared());
      if (document.visibilityState === 'visible' && Date.now() - last > IDLE_MS) {
        sessionStorage.setItem('jt2_idle', '1');
        setViewAs('');
        await supabase.auth.signOut({ scope: 'local' });
      }
    }, 30000);
    return () => { events.forEach((e) => window.removeEventListener(e, touch)); clearInterval(timer); };
  }, [session]);

  const roles = new Set((memberships || []).map((m) => m.role));
  const agency = (memberships || []).find((m) => m.v2_orgs?.kind === 'agency');
  const value = {
    session,
    user: session?.user ?? null,
    uid: viewing?.id || session?.user?.id || null, // the effective person (view as)
    realOps,
    viewing,
    startViewAs: (id) => { setViewAs(id); window.location.hash = '#/'; window.location.reload(); },
    stopViewAs: () => { setViewAs(''); window.location.hash = '#/ops/view-as'; window.location.reload(); },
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
    signOut: () => { setViewAs(''); return supabase.auth.signOut({ scope: 'local' }); },
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useAuth = () => useContext(Ctx);
