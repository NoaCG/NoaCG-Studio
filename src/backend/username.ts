// The account's own username (#798, migration 0141): read, set, changed or cleared from the account
// menu, and read first wherever a person is shown. Offline nothing here runs (`getSupabase()` is
// null). Until 0141 is applied the table is missing: every read then answers "no username", once
// per page, so the app looks as it did before.

import { create } from 'zustand';
import { getSupabase, hasSession } from './supabase';
import { usernameProblem } from './usernameRules';

/** PostgREST and Postgres codes for a table that is not there yet. */
const MISSING = new Set(['PGRST205', '42P01']);
let missing = false;

type Failure = { code?: string; message: string } | null;

function noteMissing(error: Failure): boolean {
  if (error && error.code && MISSING.has(error.code)) missing = true;
  return missing;
}

interface MyUsername {
  /** The account this answer is for, so a sign-out or switch never shows the last one's name. */
  userId: string | null;
  username: string | null;
}

/** The signed-in account's username, for the surfaces that show or prefill it. */
export const useMyUsername = create<MyUsername>(() => ({ userId: null, username: null }));

/** The account a read was last started for: every surface that mounts the account control asks,
 *  and one read per account is enough. */
let readFor: string | null = null;

/** Read the account's username into the store. A failed read leaves "none chosen". */
export async function loadMyUsername(userId: string | null): Promise<void> {
  if (!userId) {
    readFor = null;
    useMyUsername.setState({ userId: null, username: null });
    return;
  }
  if (readFor === userId) return;
  readFor = userId;
  if (useMyUsername.getState().userId !== userId) useMyUsername.setState({ userId, username: null });
  const sb = await getSupabase();
  if (!sb || missing) return;
  if (!(await hasSession(sb))) {
    readFor = null;
    return;
  }
  const { data, error } = await sb.from('usernames').select('username').eq('user_id', userId).maybeSingle();
  if (error) {
    // A missing table stays missing for this page; any other failure may be asked again.
    if (!noteMissing(error)) readFor = null;
    return;
  }
  if (useMyUsername.getState().userId === userId) {
    useMyUsername.setState({ username: (data as { username: string } | null)?.username ?? null });
  }
}

/** The refusal for a save, in the words the menu shows. */
function saveFailure(error: Failure): string {
  if (!error) return 'The username was not saved.';
  if (error.code === '23505') return 'That name is taken.';
  if (error.code === '23514') return usernameProblem('') ?? 'That name cannot be used.';
  if (noteMissing(error)) return 'Usernames are not available yet.';
  return error.message;
}

/** Set, change or (with an empty text) clear the account's username. Answers the refusal or null. */
export async function setMyUsername(text: string): Promise<{ error: string | null }> {
  const name = text.trim();
  if (name) {
    const problem = usernameProblem(name);
    if (problem) return { error: problem };
  }
  const sb = await getSupabase();
  const userId = useMyUsername.getState().userId;
  if (!sb || !userId) return { error: 'Sign in to choose a username.' };
  const { error } = name
    ? await sb.from('usernames').upsert({ user_id: userId, username: name }, { onConflict: 'user_id' })
    : await sb.from('usernames').delete().eq('user_id', userId);
  if (error) return { error: saveFailure(error) };
  if (useMyUsername.getState().userId === userId) useMyUsername.setState({ username: name || null });
  return { error: null };
}

/** The usernames the reader may see among `userIds` (themself and teammates, by RLS). A failed or
 *  impossible read answers an empty map, so callers fall back to the names they already hold. */
export async function usernamesOf(userIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!userIds.length || missing) return out;
  const sb = await getSupabase();
  if (!sb) return out;
  const { data, error } = await sb.from('usernames').select('user_id, username').in('user_id', [...new Set(userIds)]);
  if (error) {
    noteMissing(error);
    return out;
  }
  for (const row of (data ?? []) as { user_id: string; username: string }[]) out.set(row.user_id, row.username);
  return out;
}
