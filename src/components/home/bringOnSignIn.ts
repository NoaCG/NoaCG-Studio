import type { AuthStatus } from '../../backend/auth';
import type { JsonObject } from '../../model/productionData';
import type { Show } from '../../model/shows';
import { parseRoute } from '../../app/router.ts';

/**
 * "SIGN IN AND BRING THIS PRODUCTION" (#2948, owner decision 2026-12-09). Signing in opens the
 * account's own library and never carries the signed-out workspace along (backend/accountLibrary.ts),
 * so a visitor who built a production first and signed in second lost sight of it. This explicit
 * action moves only the production on screen: its package (packs/graphicsPack.ts, the production
 * import) is written before the sign-in, while the signed-out library is loaded, and installed in the
 * account after the reload the sign-in causes. A plain sign-in writes no note, so it brings nothing.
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
  /** Names the package in the durable store's one bring slot (`readBringSlot`). */
  token: string;
  /** Publish was pressed: the brought production publishes once it opens. */
  publish: boolean;
}

/** The production's own settings the package format does not carry, moved beside it. Each is
 *  self-contained (it names no graphic, cue or folder id), so it stays right on the new record. */
export type BringSettings = Partial<Pick<Show, 'look' | 'lookApplied' | 'outputSetup' | 'loudnessTarget' | 'rundownColors'>> & {
  /** Each graphic's place, size and style (`SavedGraphic.adjust`), by its pool name. */
  graphicAdjust?: Record<string, unknown>;
  /** Each exported cue's own exception (`ShowCue.adjust`), in the package's cue order: the cues
   *  of a pool graphic, as `buildPack` writes them. Null where the cue has none. */
  cueAdjust?: unknown[];
  /** The shared data as it runs (model/productionState.ts). The package carries the seed alone, and
   *  the publish that follows the sign-in airs what the page showed (#4048). */
  liveData?: JsonObject;
};

export interface BringStash {
  token: string;
  /** The package file's text (`buildPack`), as Export would write it: `parsePack` reads it once. */
  pack: string;
  settings: BringSettings;
}

/** Whether the production on screen offers the bring: a personal production with work, while the
 *  signed-out workspace is loaded and nobody is signed in. An empty production needs no package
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

export function bringSettings(show: Show): BringSettings {
  const out: BringSettings = {};
  if (show.look) out.look = structuredClone(show.look);
  if (show.lookApplied) out.lookApplied = true;
  if (show.outputSetup) out.outputSetup = structuredClone(show.outputSetup);
  if (show.loudnessTarget !== undefined) out.loudnessTarget = show.loudnessTarget;
  if (show.rundownColors) out.rundownColors = structuredClone(show.rundownColors);
  // Applied at playout, never baked into a template, so the package alone would reset them.
  const graphicAdjust = Object.fromEntries(show.graphics.filter((g) => g.adjust).map((g) => [g.name, structuredClone(g.adjust)]));
  if (Object.keys(graphicAdjust).length) out.graphicAdjust = graphicAdjust;
  const pooled = new Set(show.graphics.map((g) => g.id));
  const exported = (show.cues ?? []).filter((c) => pooled.has(c.sourceId));
  if (exported.some((c) => c.adjust)) out.cueAdjust = exported.map((c) => (c.adjust ? structuredClone(c.adjust) : null));
  return out;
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

/** The slot's package, only when it is the one this note asked for (another tab may have filled
 *  the one slot since). */
export function readBringStash(raw: string | null, token: string): Pick<BringStash, 'pack' | 'settings'> | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<BringStash> | null;
    if (!v || v.token !== token || typeof v.pack !== 'string') return null;
    return { pack: v.pack, settings: v.settings && typeof v.settings === 'object' ? v.settings : {} };
  } catch {
    return null;
  }
}

/** The dialog's reason line for each door: the move is said before the sign-in, never after. */
export const BRING_REASON = 'Sign in and this production moves into your account.';
export const BRING_TO_PUBLISH_REASON =
  'Publishing a production puts it online, and that needs a free account. Sign in and this production moves into your account and publishes.';
