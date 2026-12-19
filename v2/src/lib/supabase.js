import { createClient } from '@supabase/supabase-js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../../../src/lib/config';

// Same project and same session store as the live portal: a person signed in
// on one is signed in on the other. All data protection is in the database.
export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
});

export const BUILD = 'v2-staging-2026-12-19.2';
export const STAGING_URL = 'https://portal.jumbitech.com/staging/';

// Turn a database error into a plain sentence.
export function message(err) {
  if (!err) return '';
  const m = err.message || String(err);
  return m.replace(/^.*?ERROR:\s*/i, '');
}

export async function rpc(name, args) {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(message(error));
  return data;
}
