// The account setting "Allow NoaCG to use my data to improve NoaCG" (#3436, migration 0157).
// It lives on the account, not in the browser, because an agent saves through the CLI. Every change
// is a new row; the newest one is the setting, and no row means off. The server dates each row and
// names the account itself, so this module only ever sends `allowed`.
//
// Offline, signed out or before 0157 is applied there is no setting to show: every read answers
// null and the Settings row stays absent.

import { getSupabase, hasSession } from './supabase';

export interface ImprovementConsent {
  allowed: boolean;
  /** When the newest change was made, or null for an account that never changed it (off). */
  changedAt: string | null;
}

/** PostgREST and Postgres codes for a table that is not there yet. */
const MISSING = new Set(['PGRST205', '42P01']);

/** The signed-in account's setting, or null when there is none to show. */
export async function readImprovementConsent(): Promise<ImprovementConsent | null> {
  const sb = await getSupabase();
  if (!sb || !(await hasSession(sb))) return null;
  const { data, error } = await sb
    .from('improvement_consent')
    .select('allowed, changed_at')
    .order('seq', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) {
    if (error.code && MISSING.has(error.code)) return null;
    throw new Error('The setting could not be read.');
  }
  const row = data as { allowed: boolean; changed_at: string } | null;
  return row ? { allowed: row.allowed, changedAt: row.changed_at } : { allowed: false, changedAt: null };
}

/** Record a change and answer the setting as the server now has it. */
export async function setImprovementConsent(allowed: boolean): Promise<ImprovementConsent> {
  const sb = await getSupabase();
  if (!sb || !(await hasSession(sb))) throw new Error('Sign in to change this setting.');
  const { data, error } = await sb
    .from('improvement_consent')
    .insert({ allowed })
    .select('allowed, changed_at')
    .single();
  if (error || !data) throw new Error('The setting could not be saved.');
  const row = data as { allowed: boolean; changed_at: string };
  return { allowed: row.allowed, changedAt: row.changed_at };
}
