// WHETHER SAVES AND PUBLISHES GO IN PARTS (docs/work-specs/live-publishing/designs/G4.md section 7).
//
// `partial_writes_state()` (migration 0119) says the server has the functions and whether the
// `partial_writes` switch is on. Off, unreadable or missing means whole saves and whole publishes,
// as before phase 7. The server's answer is kept for 30 s, so turning the switch off reaches every
// open page within that. A read that FAILED is kept only as long as the read itself took (at least
// 2 s, at most 30 s): after a short loss of connection the next use asks again, while a server that
// answers slowly never keeps a page waiting for most of its time (#4627).

import { getSupabase, sessionState } from './supabase';

const READ_EVERY_MS = 30_000;
/** The shortest time a failed read is kept: the automatic publisher's first retry comes after it. */
const FAILED_MIN_MS = 2_000;

/** The last answer; `failed`: the read failed, so `on` is the safe "off", not the server's word. */
let known: { on: boolean; until: number; failed: boolean } | null = null;
let asking: Promise<boolean> | null = null;
/** Moves when the account pauses: a question asked before that says nothing about the page after it. */
let asked = 0;
/** The server has no such function (an instance before 0119): never asked again in this page load. */
let absent = false;
// A lost session (a sign-out, an expiry) pauses account editing (syncController.ts), and drops the
// answer read while signed in, so the page stops reading in parts at once.
if (typeof window !== 'undefined') {
  window.addEventListener('noacg-account-authoring-pausing', () => {
    known = null;
    asking = null;
    asked += 1;
  });
}

export async function partialWritesOn(now: number = Date.now()): Promise<boolean> {
  if (absent) return false;
  // Units and images are named by SHA-256 (Web Crypto); a page without it writes whole (G4 R24).
  if (!(globalThis as { crypto?: { subtle?: unknown } }).crypto?.subtle) return false;
  if (known && now < known.until) return known.on;
  if (asking) return asking;
  const from = Date.now();
  const mine = asked;
  /** Keep the answer, unless the account paused while it was asked. */
  const keep = (on: boolean, failed: boolean): boolean => {
    if (mine !== asked) return false;
    const at = Date.now();
    const ms = failed ? Math.min(Math.max(at - from, FAILED_MIN_MS), READ_EVERY_MS) : READ_EVERY_MS;
    known = { on, until: at + ms, failed };
    return on;
  };
  asking = (async () => {
    try {
      const sb = await getSupabase();
      if (!sb) return false;
      // Signed out the answer is "off" without asking, and so are the reads in parts it would lead
      // to: the server grants them to accounts only (#2800). Not kept, so a sign-in reads at once.
      // A session lost to a failed refresh is not signed out: unknown, as a failed read is (#3130).
      const session = await sessionState(sb);
      if (session === 'lost') return keep(false, true);
      if (session !== 'live') {
        if (mine === asked) known = null;
        return false;
      }
      const { data, error } = await sb.rpc('partial_writes_state');
      if (error) {
        if (error.code === 'PGRST202') absent = true;
        return keep(false, !absent);
      }
      const state = (data ?? {}) as { installed?: unknown; on?: unknown };
      return keep(state.installed === true && state.on === true, false);
    } catch {
      return keep(false, true);
    } finally {
      if (mine === asked) asking = null;
    }
  })();
  return asking;
}

/** The same answer, or null when the server could not be asked: a failed read is not the switch
 *  turned off (the automatic publisher keeps its last answer, useAutoPublish.ts). */
export async function partialWritesKnown(now: number = Date.now()): Promise<boolean | null> {
  const on = await partialWritesOn(now);
  return !on && known?.failed ? null : on;
}

/** What each unit digest waits for: by default a later task; the production page adds "no send of
 *  this page in flight" (G4 section 2, R18) through `setUnitPace`. */
export function laterTask(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof MessageChannel === 'function') {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => resolve();
      channel.port2.postMessage(null);
    } else setTimeout(resolve, 0);
  });
}

let pace: () => Promise<void> = laterTask;

export function setUnitPace(next: () => Promise<void>): void {
  pace = next;
}

export function unitPace(): Promise<void> {
  return pace();
}

/** The revision each production record's last write from this page stored, with the identity it
 *  stored (the body's `updatedAt`, or the team token): the answer of the write itself, so the
 *  publisher need not read it back (G4 section 11). */
const written = new Map<string, { rev: number; identity: string }>();

export function noteWritten(id: string, rev: number, identity: string): void {
  written.set(id, { rev, identity });
}

export function writtenRevision(id: string): { rev: number; identity: string } | null {
  return written.get(id) ?? null;
}

/** Tests only. */
export function resetPartialWritesForTest(): void {
  written.clear();
  known = null;
  asking = null;
  asked += 1;
  absent = false;
}
