import type { AuthStatus } from '../../backend/auth';
import type { CarriedProduction } from './bringProduction';
import { parseRoute } from '../../app/router.ts';

/**
 * "SIGN IN AND BRING THIS PRODUCTION" (#2948, owner decision 2026-12-09). Signing in opens the
 * account's own library and never carries the signed-out workspace along (backend/accountLibrary.ts),
 * so a visitor who built a production first and signed in second lost sight of it. This explicit
 * action moves only the production on screen: its whole record (bringProduction.ts) is written before
 * the sign-in, while the signed-out library is loaded, and saved in the account after the reload the
 * sign-in causes. A plain sign-in writes no note, so it brings nothing.
 *
 * The note lives in this tab's sessionStorage only until the next page load: an account page load
 * takes it into memory (`bootBring`) and a signed-out one drops it, so it can never wait for a later,
 * plain sign-in. The signed-out copy is left as it was.
 */

/** This tab's request, kept for the one reload a sign-in causes. */
export const BRING_KEY = 'noacg-sign-in-bring';

export interface BringNote {
  /** The signed-out production's id: the route the reload comes back to. */
  id: string;
  /** Names the production in the durable store's one bring slot (`readBringSlot`). */
  token: string;
  /** Publish was pressed: the brought production publishes once it opens. */
  publish: boolean;
}

export interface BringStash {
  token: string;
  production: CarriedProduction;
}

/** Whether the production on screen offers the bring: a personal production with work, while the
 *  signed-out workspace is loaded and nobody is signed in. An empty production needs no move
 *  (its name already follows the sign-in, signInAtOpen.ts). */
export function offersBring(f: {
  show: { teamId?: string; graphics: readonly unknown[] } | null;
  backendConfigured: boolean;
  authStatus: AuthStatus;
  /** `libraryInUse()`: null for the signed-out workspace. */
  library: string | null;
}): boolean {
  return !!f.show && !f.show.teamId && f.show.graphics.length > 0
    && f.backendConfigured && f.authStatus === 'signed-out' && f.library === null;
}

/** The note this page load keeps in memory, from what the tab held when it loaded. Only an account
 *  library's load that comes back to the noted production keeps it; any other load spends it. */
export function bootBring(f: { note: BringNote | null; library: string | null; hash: string }): BringNote | null {
  if (!f.note || f.library === null) return null;
  const route = parseRoute(f.hash);
  return route.view === 'production' && route.id === f.note.id ? f.note : null;
}

/** The note to install now: the page routes to the noted production, which this library does not
 *  hold, and the account's library is open for writing. */
export function bringFor(f: { pending: BringNote | null; routeId: string; found: boolean; authoring: boolean }): BringNote | null {
  if (!f.pending || f.found || !f.authoring) return null;
  return f.pending.id === f.routeId ? f.pending : null;
}

/** Storage that may throw or hold anything: a failed read is "nothing noted". */
export function readBringNote(raw: string | null): BringNote | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<BringNote> | null;
    return v && typeof v.id === 'string' && typeof v.token === 'string'
      ? { id: v.id, token: v.token, publish: v.publish === true }
      : null;
  } catch {
    return null;
  }
}

/** The slot's production, only when it is the one this note asked for (another tab may have filled
 *  the one slot since). */
export function readBringStash(raw: string | null, token: string): CarriedProduction | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<BringStash> | null;
    if (!v || v.token !== token || !Array.isArray(v.production?.show?.graphics)) return null;
    return v.production;
  } catch {
    return null;
  }
}

/** The dialog's reason line for each door: the move is said before the sign-in, never after. */
export const BRING_REASON = 'Sign in and this production moves into your account.';
export const BRING_TO_PUBLISH_REASON =
  'Publishing a production puts it online, and that needs a free account. Sign in and this production moves into your account and publishes.';
