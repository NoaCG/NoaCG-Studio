// The account's own username (#798, migration 0141): read, set, changed or cleared from the account
// menu, and read first wherever a person is shown. Offline nothing here runs (`getSupabase()` is
// null). Until 0141 is applied the table is missing: every read then answers "no username", once
// per page, so the app looks as it did before.

import { useEffect } from 'react';
import { create } from 'zustand';
import { getSupabase, hasSession, sessionState } from './supabase';
import { shownName, usernameProblem } from './usernameRules';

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

const store = create<MyUsername>(() => ({ userId: null, username: null }));

/** The account a read is held for: a read already made or under way for it is not repeated. */
let readFor: string | null = null;
/** Bumped by every save, so a read that started before a save never overwrites what it saved. */
let saves = 0;

/** Read the account's username into the store. A failed read leaves "none chosen" and is asked
 *  again by the next surface that wants the name. */
export async function loadMyUsername(userId: string | null): Promise<void> {
  if (!userId) {
    readFor = null;
    store.setState({ userId: null, username: null });
    return;
  }
  if (readFor === userId) return;
  readFor = userId;
  if (store.getState().userId !== userId) store.setState({ userId, username: null });
  const started = saves;
  const sb = await getSupabase();
  if (!sb || missing) return;
  if (!(await hasSession(sb))) {
    readFor = null;
    return;
  }
  const { data, error } = await sb.from('usernames').select('username').eq('user_id', userId).maybeSingle();
  if (error) {
    if (!noteMissing(error)) readFor = null;
    return;
  }
  if (store.getState().userId === userId && saves === started) {
    store.setState({ username: (data as { username: string } | null)?.username ?? null });
  }
}

/**
 * The signed-in account's username, or null while none is chosen or known. Every surface that
 * shows or prefills it asks through here, so a read that failed is tried again where it is needed.
 */
/** The signed-in account's username as this page last read or saved it, whoever it is for: a
 *  members list asks again when it changes, so a rename shows at once. */
export const useStoredUsername = (): string | null => store((s) => s.username);

export function useMyUsername(userId: string | null | undefined): string | null {
  useEffect(() => {
    if (userId) void loadMyUsername(userId);
  }, [userId]);
  return store((s) => (userId && s.userId === userId ? s.username : null));
}

/** The refusal for a save, in the words the menu shows. */
function saveFailure(error: Failure): string {
  if (error?.code === '23505') return 'That name is taken.';
  if (error?.code === '23514') return usernameProblem('') ?? 'That name cannot be used.';
  if (noteMissing(error)) return 'Usernames are not available yet.';
  return 'The username could not be saved.';
}

/** Set, change or (with an empty text) clear the account's username. Answers the refusal or null. */
export async function setMyUsername(text: string): Promise<{ error: string | null }> {
  const name = text.trim();
  if (name) {
    const problem = usernameProblem(name);
    if (problem) return { error: problem };
  }
  const sb = await getSupabase();
  const userId = store.getState().userId;
  if (!sb || !userId) return { error: 'Sign in to choose a username.' };
  const { error } = name
    ? await sb.from('usernames').upsert({ user_id: userId, username: name }, { onConflict: 'user_id' })
    : await sb.from('usernames').delete().eq('user_id', userId);
  if (error) return { error: saveFailure(error) };
  saves += 1;
  if (store.getState().userId === userId) store.setState({ username: name || null });
  return { error: null };
}

/** The usernames the reader may see among `userIds` (themself and teammates, by RLS), or null for
 *  a read that failed or a session that lapsed, worth asking again. Offline, signed out or before
 *  0141 the answer is an empty map: there is nothing to retry. A lapsed session sends nothing, so
 *  the server never logs an anonymous refusal. */
export async function readUsernames(userIds: string[]): Promise<Map<string, string> | null> {
  const out = new Map<string, string>();
  if (!userIds.length || missing) return out;
  const sb = await getSupabase();
  if (!sb) return out;
  const session = await sessionState(sb);
  if (session !== 'live') return session === 'lost' ? null : out;
  const { data, error } = await sb.from('usernames').select('user_id, username').in('user_id', [...new Set(userIds)]);
  if (error) return noteMissing(error) ? out : null;
  for (const row of (data ?? []) as { user_id: string; username: string }[]) out.set(row.user_id, row.username);
  return out;
}

/** readUsernames, with a failed read answering an empty map, so callers fall back to the names they
 *  already hold. */
export async function usernamesOf(userIds: string[]): Promise<Map<string, string>> {
  return (await readUsernames(userIds)) ?? new Map();
}

type Named = { userId: string; joinName: string; displayName: string; username: string | null };

/** Members as `usernames` names them: each shows as its username when it has one, else its join
 *  name. Pure, so a surface can keep the last answer on screen while it asks again. */
export function namedMembers<M extends Named>(members: M[], usernames: Map<string, string>): M[] {
  return members.map((m) => {
    const username = usernames.get(m.userId) ?? null;
    return { ...m, username, displayName: shownName(username, m.joinName) };
  });
}

/**
 * Members with their usernames read first (#798): each shows as its username when it has one.
 *
 * Kept OUT of `listMyTeamMembers` and the team store (src/backend/teamProductions.ts): a member
 * list is still whole without it, and a server without 0141 answers no names. Surfaces call this,
 * or `useNamedMembers` (src/components/teams/useNamedMembers.ts) on Home and the production page,
 * which reads `usernames` on the live surface since 0148 (#3283).
 */
export async function withUsernames<M extends Named>(members: M[]): Promise<M[]> {
  return namedMembers(members, await usernamesOf(members.map((m) => m.userId)));
}
