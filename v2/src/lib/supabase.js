import { createClient } from '@supabase/supabase-js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../../../src/lib/config';

// Same project and same session store as the live portal: a person signed in
// on one is signed in on the other. All data protection is in the database.
//
// Staging "View as": a JumbiTech ops user can act as a SAMPLE person. The id is
// kept for this browser tab only and sent as a header on data requests. The
// database honours it only for real ops users with MFA, and only for sample
// people (@sample.invalid); for anyone else it is ignored.
export const VIEW_AS_KEY = 'jt2_view_as';
export const getViewAs = () => { try { return sessionStorage.getItem(VIEW_AS_KEY) || ''; } catch { return ''; } };
export function setViewAs(id) {
  try { if (id) sessionStorage.setItem(VIEW_AS_KEY, id); else sessionStorage.removeItem(VIEW_AS_KEY); } catch { /* ignore */ }
}
const viewAsFetch = (input, init = {}) => {
  const id = getViewAs();
  const url = typeof input === 'string' ? input : input?.url || '';
  if (id && url.includes('/rest/v1/')) {
    const headers = new Headers(init.headers || (typeof input !== 'string' ? input.headers : undefined));
    headers.set('x-jt-view-as', id);
    return fetch(input, { ...init, headers });
  }
  return fetch(input, init);
};

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  global: { fetch: viewAsFetch },
});

export const BUILD = 'v2-staging-2026-12-19.5';
export const STAGING_URL = 'https://portal.jumbitech.com/staging/';

// Turn a database error into a plain sentence.
export function message(err) {
  if (!err) return '';
  const m = (err.message || String(err)).replace(/^.*?ERROR:\s*/i, '').trim();
  if (!m || m === '{}' || m === '[object Object]') return 'Something went wrong on our side, for example the email could not be sent. Please try again shortly, or sign in with your password.';
  return m;
}

export async function rpc(name, args) {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(message(error));
  return data;
}
