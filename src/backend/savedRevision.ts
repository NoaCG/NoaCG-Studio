// THE SAVED REVISION OF A PRODUCTION (docs/work-specs/live-publishing/designs/G3.md section 1).
//
// The server numbers every stored version of a production record (`rev`, migration 0117): a
// `documents` row of kind `show` for a personal production, a `team_productions` row for a team
// one. A publish names the revision it was built from, so it must know that the record it builds
// from IS that revision. The server's own copy of the record's identity says so, read in two small
// columns and never the body: the client's `updatedAt` inside the stored body (`body_updated_at`,
// 0107) for a personal record, the compare-and-swap token for a team one. When this tab's record
// carries the same identity, its content is the stored revision.
//
// Answers `{ rev }`, or what to wait for: `local` (this tab holds an edit the server has not
// confirmed: its save is on its way and owes a publish), `server` (the server holds a newer save:
// bring the record up first). Null when the revision cannot be known: offline, signed out, a read
// that failed, or an instance without 0117.

import { getSupabase } from './supabase';
import { refreshTeams, teamConfirmedToken, teamEditOwed } from './teamProductions';
import { syncNow } from './syncController';
import type { Show } from '../model/shows';
import { partialWritesOn, writtenRevision } from './partialWrites';
import { catchUpDue } from './recordFollow';

/** Whether this tab's record is a stored revision, and which; null when it cannot be known. */
export type ConfirmedRevision = { rev: number } | { wait: 'local' | 'server' } | null;

/** Bring this tab's copy of the record up to the server's newest save: a team production by the
 *  team read (`asked`: a press asked for it), a personal one by a sync. */
export function catchUpRecord(teamId: string | null | undefined, asked = true): Promise<unknown> {
  return teamId ? refreshTeams(asked) : syncNow();
}

/** The record's current saved revision on the server (no body), or null when it cannot be read. */
export async function storedRevision(show: Pick<Show, 'id' | 'teamId'>): Promise<{ rev: number; identity: string | null } | null> {
  const sb = await getSupabase();
  if (!sb) return null;
  const read = show.teamId
    ? sb.from('team_productions').select('rev, identity:updated_at').eq('id', show.id).maybeSingle()
    : sb.from('documents').select('rev, identity:body_updated_at').eq('id', show.id).eq('kind', 'show').maybeSingle();
  const { data, error } = await read;
  if (error || !data) return null;
  const row = data as { rev?: unknown; identity?: unknown };
  if (typeof row.rev !== 'number') return null;
  return { rev: row.rev, identity: typeof row.identity === 'string' ? row.identity : null };
}

/** Whether `show`, as this tab holds it, is exactly a stored revision, and which. */
export async function confirmedRevision(show: Show): Promise<ConfirmedRevision> {
  if (show.teamId && teamEditOwed(show.id)) return { wait: 'local' };
  // The team token is the store's, not this object's: read it with `show` (same tick) and again
  // after the read, so a record adopted meanwhile is never confirmed as the newer revision.
  const before = show.teamId ? teamConfirmedToken(show.id) : show.updatedAt;
  // With parts on, a write of this page answered the revision it stored and its identity (G4
  // section 11): when this record still carries that identity, that is its revision, unread.
  const own = writtenRevision(show.id);
  if (own && before !== null && sameIdentity(before, own.identity, !!show.teamId) && (await partialWritesOn())) {
    const now = show.teamId ? teamConfirmedToken(show.id) : show.updatedAt;
    if (now === before) return { rev: own.rev };
  }
  const stored = await storedRevision(show);
  if (!stored) return null;
  const mine = show.teamId ? teamConfirmedToken(show.id) : show.updatedAt;
  if (mine !== before) return { wait: 'server' };
  if (mine !== null && stored.identity !== null && sameIdentity(mine, stored.identity, !!show.teamId)) return { rev: stored.rev };
  if (show.teamId) return { wait: 'server' };
  // A personal record: the newer client time says which side is ahead (the sync engine's own rule).
  return Date.parse(show.updatedAt) > Date.parse(stored.identity ?? '') ? { wait: 'local' } : { wait: 'server' };
}

/** How often an open Live dock asks whether its production moved on the server: the team poll's
 *  interval (teamProductions.ts `POLL_MS`). */
export const FOLLOW_EVERY_MS = 15_000;

/**
 * THE DOCK FOLLOWS ITS RECORD (#3377). A Live dock in OBS's browser shares no storage with the
 * operator's, and a personal sync pass runs only on a local edit, a sign-in, coming online or a
 * window focus, so a Shared mark saved in Chrome stayed off the dock until it was reloaded. This
 * reads the record's stored identity (two small columns, no body) every `everyMs` and, when the
 * server moved past this page's copy (`catchUpDue`), brings the record up as a publish does: a sync
 * pass, or the team read, whose library write the page re-reads. Not gated on the page being
 * visible: what OBS's dock browser reports for that is not known. Returns the stop.
 */
export function followRecord(read: () => Pick<Show, 'id' | 'teamId' | 'updatedAt'> | null, everyMs = FOLLOW_EVERY_MS): () => void {
  let seen: string | null | undefined;
  let busy = false;
  let stopped = false;
  const look = async () => {
    const show = read();
    if (!show || busy) return;
    busy = true;
    try {
      const stored = await storedRevision(show);
      const now = read();
      if (stopped || !stored || !now) return;
      const due = catchUpDue(seen, stored.identity, now.teamId ? teamConfirmedToken(now.id) : now.updatedAt, !!now.teamId);
      seen = stored.identity;
      if (due) await catchUpRecord(now.teamId, false);
    } catch {
      // A read that failed says nothing: the next one asks again.
    } finally {
      busy = false;
    }
  };
  const timer = setInterval(() => void look(), everyMs);
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}

/** A team token compares as an instant (the server may spell it differently); a body time as text. */
function sameIdentity(mine: string, stored: string, team: boolean): boolean {
  if (!team) return mine === stored;
  const a = Date.parse(mine);
  const b = Date.parse(stored);
  return Number.isFinite(a) && a === b;
}
