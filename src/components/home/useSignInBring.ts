import { useEffect, useRef, useState } from 'react';
import { getAccessToken } from '../../backend/auth';
import { commitDurableWrites, libraryInUse, readBringSlot, writeBringSlot } from '../../model/durableStore';
import { loadShows, setRundownColor, setShowLook, setShowLookApplied, setShowLoudnessTarget, setShowOutputSetup, type Show } from '../../model/shows';
import { buildPack, installPack, parsePack } from '../../packs/graphicsPack';
import { BRING_KEY, bootBring, bringFor, bringSettings, readBringNote, readBringStash, type BringNote, type BringSettings } from './bringOnSignIn';

// The bring (bringOnSignIn.ts) as this page load holds it. Read once per page load, the first time
// the production page asks: an account library's load keeps a note for its own route and spends the
// stored one; a signed-out load drops it, so a closed dialog can never bring on a later sign-in.
let booted = false;
let pending: BringNote | null = null;
/** The production a bring just made that should publish when its page opens. */
let publishOnOpen: string | null = null;

const dropNote = () => {
  try { sessionStorage.removeItem(BRING_KEY); } catch { /* nothing to drop */ }
};

function pendingBring(): BringNote | null {
  if (!booted) {
    booted = true;
    let raw: string | null = null;
    try { raw = sessionStorage.getItem(BRING_KEY); } catch { /* unreadable: nothing noted */ }
    if (raw !== null) {
      pending = bootBring({ note: readBringNote(raw), library: libraryInUse(), hash: window.location.hash });
      dropNote();
      if (!pending) void writeBringSlot(null).catch(() => {});
    }
  }
  return pending;
}

/**
 * Prepare the bring for `show` before the sign-in dialog opens: the page's pending edits saved, the
 * production's package written to the one bring slot, then this tab's note. Answers null when ready,
 * or the sentence saying why not (the dialog should not open then).
 */
export async function prepareBring(show: Show, publish: boolean, flush: () => Promise<unknown>): Promise<string | null> {
  pendingBring();
  try {
    await flush();
    const saveError = await commitDurableWrites();
    if (saveError) return saveError;
    const current = loadShows().find((s) => s.id === show.id) ?? show;
    const token = crypto.randomUUID();
    const pack = await buildPack(current);
    await writeBringSlot(JSON.stringify({ token, pack, settings: bringSettings(current) }));
    const note: BringNote = { id: current.id, token, publish };
    sessionStorage.setItem(BRING_KEY, JSON.stringify(note));
    return null;
  } catch (error) {
    dropNote();
    return `This production could not be prepared to move into your account (${error instanceof Error ? error.message : String(error)}).`;
  }
}

/**
 * The sign-in dialog closed with no session: the bring it was opened for is forgotten, so a later
 * plain sign-in brings nothing. Asked of the auth client rather than this render's status, because
 * the dialog also closes itself the moment a session lands, and the two may reach React apart.
 */
export function useForgetBringOnClose(signInOpen: boolean): void {
  const wasOpen = useRef(signInOpen);
  useEffect(() => {
    const closed = wasOpen.current && !signInOpen;
    wasOpen.current = signInOpen;
    if (!closed) return;
    let noted = false;
    try { noted = sessionStorage.getItem(BRING_KEY) !== null; } catch { /* nothing to forget */ }
    if (!noted) return;
    void getAccessToken().catch(() => null).then((token) => {
      if (token) return;
      dropNote();
      void writeBringSlot(null).catch(() => {});
    });
  }, [signInOpen]);
}

async function applySettings(showId: string, settings: BringSettings): Promise<void> {
  if (settings.outputSetup) setShowOutputSetup(showId, settings.outputSetup);
  if (settings.lookApplied && settings.look) setShowLookApplied(showId, true, settings.look);
  else if (settings.look) setShowLook(showId, settings.look);
  if (settings.loudnessTarget !== undefined) setShowLoudnessTarget(showId, settings.loudnessTarget);
  for (const [key, color] of Object.entries(settings.rundownColors ?? {})) setRundownColor(showId, key, color);
  const error = await commitDurableWrites();
  if (error) throw new Error(error);
}

/**
 * After the sign-in's reload, on the account's library: install the noted production's package and
 * open what it made. `bringing` is true from the first render that routes to it, so the page never
 * says the production is gone while it is on its way. The note is spent before the install, so a
 * reload in the middle cannot make a second copy; a failure says why, and the work is still in the
 * signed-out workspace.
 */
export function useBroughtProduction(io: {
  routeId: string;
  found: boolean;
  authoring: boolean;
  open: (id: string) => void;
}): { bringing: boolean; error: string | null } {
  const { routeId, found, authoring, open } = io;
  const [error, setError] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);
  const note = pendingBring();
  const waiting = !!note && note.id === routeId && !found;
  useEffect(() => {
    const due = bringFor({ pending, routeId, found, authoring });
    if (!due) return;
    pending = null;
    setMoving(true);
    void (async () => {
      try {
        const stash = readBringStash(await readBringSlot(), due.token);
        await writeBringSlot(null).catch(() => {});
        if (!stash) throw new Error('its package is no longer on this device');
        const { pack, error: refused } = parsePack(JSON.stringify(stash.pack));
        if (!pack) throw new Error(refused ?? 'its package could not be read');
        const made = await installPack(pack);
        await applySettings(made.id, stash.settings);
        if (due.publish) publishOnOpen = made.id;
        open(made.id);
      } catch (e) {
        setMoving(false);
        setError(`This production could not be moved into your account (${e instanceof Error ? e.message : String(e)}). It is still on this device: sign out to find it there.`);
      }
    })();
  }, [routeId, found, authoring, open]);
  return { bringing: (waiting || moving) && !error, error };
}

/** Whether the production now opening was brought by a Publish press; answers true once. */
export function takePublishOnOpen(showId: string): boolean {
  if (publishOnOpen !== showId) return false;
  publishOnOpen = null;
  return true;
}
