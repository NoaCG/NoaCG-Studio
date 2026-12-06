import type { AuthStatus } from '../../backend/auth';

/**
 * THE ACCOUNT QUESTION, ASKED WHEN A PRODUCTION OPENS (#2128). A signed-out visitor used to meet
 * it first at Publish, after the work was done. Now the cloud chip opens its own panel ("Saved on
 * this device only" and Sign in) once, the first time a signed-out visitor opens a production that
 * is still empty. The panel is not modal: any press elsewhere closes it and still lands, so work
 * that stays on this device is never held up, and the Publish gate is unchanged.
 *
 * Only an EMPTY production asks, because signing in opens the account's own library and never
 * carries the signed-out workspace along (backend/accountLibrary.ts): asking over finished work
 * would offer a sign-in that hides it. An empty production loses nothing, and its name follows the
 * visitor into the account (`carriedProduction`), so the page they signed in from opens again.
 */

/** Set on this device once the question was asked, whatever the answer was. */
export const ASKED_KEY = 'noacg-sign-in-asked';
/** This tab's empty signed-out production, kept for the reload a sign-in causes. */
export const CARRY_KEY = 'noacg-sign-in-carry';

export interface AskFacts {
  /** The auth state has answered (never 'loading'), with no session. */
  authStatus: AuthStatus;
  /** The chip's reading is the device-only workspace: tone 'local', action 'sign-in'. Offline
   *  builds render no chip, and an expired session reads 'resume' instead. */
  deviceOnly: boolean;
  /** A personal production with no graphics yet; a team production already has an account. */
  emptyPersonal: boolean;
  /** The browser reports no network, where a sign-in cannot work. */
  offline: boolean;
  /** This device was asked before. */
  asked: boolean;
}

/** Whether the chip opens its panel by itself, now. */
export function asksSignInAtOpen(f: AskFacts): boolean {
  return f.authStatus === 'signed-out' && f.deviceOnly && f.emptyPersonal && !f.offline && !f.asked;
}

export interface Carry {
  id: string;
  name: string;
}

export interface CarryFacts {
  /** The production on screen, or null when this library does not hold it. */
  show: { id: string; name: string; teamId?: string; empty: boolean } | null;
  backendConfigured: boolean;
  authStatus: AuthStatus;
  /** The account whose library is loaded (`libraryInUse()`), null for the signed-out workspace. */
  library: string | null;
}

/**
 * What the tab should remember for the next page load: the empty signed-out production as it is
 * now, 'forget' once it holds work, or 'keep' to leave the note as it is. The note is written while
 * the visitor is still signed out, so the reload that a sign-in starts finds it whatever it raced.
 */
export function carryNote(f: CarryFacts, current: Carry | null): Carry | 'forget' | 'keep' {
  const { show } = f;
  if (!show || show.teamId) return 'keep';
  if (!show.empty) return current?.id === show.id ? 'forget' : 'keep';
  if (!f.backendConfigured || f.authStatus !== 'signed-out' || f.library !== null) return 'keep';
  return current?.id === show.id && current.name === show.name ? 'keep' : { id: show.id, name: show.name };
}

/**
 * The production to make in the account after a sign-in: the page's route names a production this
 * account does not hold, the account's library is the one loaded, and the tab's note is for that
 * same production. Null otherwise.
 */
export function carriedProduction(f: {
  routeId: string;
  found: boolean;
  /** The account lookup answered that it does not hold the production. */
  lookedUp: boolean;
  user: { id: string } | null;
  library: string | null;
  note: Carry | null;
}): Carry | null {
  if (f.found || !f.lookedUp || !f.user || f.library !== f.user.id) return null;
  return f.note?.id === f.routeId ? f.note : null;
}

/** Storage that may throw (private mode, a full quota): a failed read is "nothing noted". */
export function readCarry(raw: string | null): Carry | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<Carry> | null;
    return v && typeof v.id === 'string' && typeof v.name === 'string' ? { id: v.id, name: v.name } : null;
  } catch {
    return null;
  }
}
