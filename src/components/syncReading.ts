import { CLOUD_NO_ANSWER, cloudFailureWords } from '../backend/supabase';
import type { SyncState } from '../backend/syncController';

/** How long a save may stay unconfirmed before the chip turns amber (playout-workflow-
 *  simplification D14): a routine save takes seconds, and saying "not saved" for each was noise. */
export const NOT_SYNCED_AFTER_MS = 60_000;

/** What the chip says: green confirmed, grey a save in flight (quiet), amber a save that is late or
 *  failed, grey "Local" for a device-only workspace with no account to sync to. */
export type Tone = 'ok' | 'quiet' | 'warn' | 'local';
export type Reading = {
  tone: Tone; summary: string; detail: string; action: 'sync' | 'sign-in' | 'resume';
  /** Whose work this is (#2129): the signed-in account's email, only when the work on screen is
   *  saved under that account. Null for a device-only workspace, an expired session, or a library
   *  still bound to another account mid-switch, where naming the signed-in account would be wrong. */
  account: string | null;
};

/** A team production's save state, as the production page holds it. */
export interface TeamSave {
  productionId: string;
  /** The team's name, so a confirmed save says where it went. */
  name?: string;
  saving?: 'pending' | 'failed';
  note?: string | null;
  /** The team's last read failed, so what is on screen may be out of date. */
  readError?: string | null;
}

/** What the reading depends on besides the sync state. Passed in so the words can be checked in Node. */
export interface SyncContext {
  now: number;
  /** The browser reports no network. */
  offline: boolean;
  /** The account whose library is in use (`libraryInUse()`), or null for the device-only workspace. */
  library: string | null;
  /** The signed-in account, or null signed out or with an expired session. */
  user: { id: string; email?: string | null } | null;
}

type Words = Omit<Reading, 'account'>;
const synced = (detail: string): Words => ({ tone: 'ok', summary: 'Synced', detail, action: 'sync' });
const notSynced = (detail: string, action: Words['action'] = 'sync'): Words => ({ tone: 'warn', summary: 'Not synced', detail, action });
/** A save in flight: quiet, until the oldest unconfirmed change (`since`) is a minute old. */
const inFlight = (detail: string, late: string, since: number | null | undefined, now: number): Words =>
  since != null && now - since >= NOT_SYNCED_AFTER_MS ? notSynced(late) : { tone: 'quiet', summary: 'Syncing', detail, action: 'sync' };

const STILL_WAITING = 'Still waiting for the cloud. Changes stay on this device.';
const OFFLINE = 'Offline. Changes stay on this device until you reconnect.';
const failure = (detail: string, offline: boolean): string => {
  const said = cloudFailureWords(detail);
  return said === CLOUD_NO_ANSWER && offline ? OFFLINE : said;
};

/** The personal library's words. Failures and an expired session show at once; a save in flight
 *  is quiet until its oldest unconfirmed change is a minute old. Never Synced before confirmation. */
function describe(state: SyncState, { now, offline, library }: SyncContext): Words {
  switch (state.phase) {
    case 'synced': {
      const at = state.verifiedAt ? ` at ${new Date(state.verifiedAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}` : '';
      const conflicts = state.last?.conflicts ? ` ${state.last.conflicts} conflicting edits were kept as copies.` : '';
      return synced(`Saved to the cloud${at}.${conflicts}`);
    }
    case 'syncing':
      if (offline) return inFlight(OFFLINE, OFFLINE, state.unconfirmedSince, now);
      return inFlight(state.detail ?? (library && state.firstPass ? 'Checking the cloud revision.' : 'Changes on this device are being saved.'), STILL_WAITING, state.unconfirmedSince, now);
    case 'pending': {
      const detail = offline ? OFFLINE : 'Changes on this device are waiting to be saved.';
      return inFlight(detail, detail, state.unconfirmedSince, now);
    }
    case 'error': {
      // Every record failing for one reason is that reason, once, not a list of them.
      const records = state.last?.failures ?? [];
      if (records.length > 0 && records.every((f) => cloudFailureWords(f.message) === CLOUD_NO_ANSWER)) return notSynced(failure(CLOUD_NO_ANSWER, offline));
      const listed = records.reduce((line, f) => line.replace(f.message, () => cloudFailureWords(f.message)), state.detail ?? 'Cloud save failed. Pending changes stay on this device.');
      return notSynced(failure(listed, offline));
    }
    case 'offline':
      return library
        ? notSynced('Sign in to resume. Pending work stays on this device.', 'resume')
        : { tone: 'local', summary: 'Saved on this device only', detail: 'Sign in to keep your work in the cloud and on your other devices.', action: 'sign-in' };
  }
}

/** A team production's own save (backend/teamProductions.ts), in the same words. A session or a
 *  network that is gone holds up this operator's saves and the teammates' alike, so neither reads
 *  as Synced, whatever the last save did. `since` is the oldest change no team save confirmed. */
function describeTeam(team: TeamSave, state: SyncState, since: number | null, context: SyncContext): Words {
  const { now, offline } = context;
  if (state.phase === 'offline') return describe(state, context);
  if (team.saving === 'failed') return notSynced(failure(team.note ?? 'The save failed.', offline));
  if (offline) return inFlight(OFFLINE, OFFLINE, team.saving === 'pending' ? since : state.unconfirmedSince, now);
  if (team.saving === 'pending') return inFlight(failure(team.note ?? 'Saving to the team.', offline), STILL_WAITING, since, now);
  if (team.readError) return notSynced(failure(team.readError, offline));
  return synced(`Saved to ${team.name?.trim().replace(/\.$/, '') || 'the team'}.`);
}

/** The chip's reading: where the work is saved, and whose it is. A team production's work belongs
 *  to the team, which its words name; its account line is who is saving to it. */
export function readSync(state: SyncState, context: SyncContext, team?: { save: TeamSave; since: number | null }): Reading {
  const words = team ? describeTeam(team.save, state, team.since, context) : describe(state, context);
  const { user, library } = context;
  const ours = !!user && (!!team || library === user.id);
  // An expired session can keep its user in the auth state (syncController ends it on a timer), so
  // a reading that asks to resume names nobody either way.
  const named = ours && words.tone !== 'local' && words.action !== 'resume';
  return { ...words, account: named ? user!.email ?? null : null };
}
