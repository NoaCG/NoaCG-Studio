import { useEffect, useState } from 'react';
import { commitDurableKey, readBringSlot, writeBringSlot } from '../../model/durableStore';
import { loadShows, type Show } from '../../model/shows';
import { BRING_KEY, bringFor, readBringStash, type BringNote, type BringStash } from './bringOnSignIn';
import { carryProduction, installProduction } from './bringProduction';
import { raiseStorageAlert } from '../../store/storageAlert';
import { storageFull } from '../../model/reserveWords';
import { clearBringSlotFor, pendingBring, setPublishOnOpen, spendBring } from './signInBringNote';

/**
 * Prepare the bring for `show` before the sign-in dialog opens (bringOnSignIn.ts): the page's pending
 * edits saved, the whole production written to the one bring slot, then this tab's note. Answers
 * null when ready, or the sentence saying why not.
 */
export async function prepareBring(show: Show, publish: boolean, flush: () => Promise<unknown>): Promise<string | null> {
  try {
    await flush();
    // The move takes the production's own record and its graphics' library records.
    const saveError = (await Promise.all([commitDurableKey('spx-gfx-shows'), commitDurableKey('spx-gfx-graphics')])).find(Boolean);
    if (saveError) return saveError;
    const current = loadShows().find((s) => s.id === show.id) ?? show;
    const token = crypto.randomUUID();
    const stash: BringStash = { token, production: await carryProduction(current) };
    await writeBringSlot(JSON.stringify(stash));
    const note: BringNote = { id: current.id, token, publish };
    sessionStorage.setItem(BRING_KEY, JSON.stringify(note));
    return null;
  } catch (error) {
    try { sessionStorage.removeItem(BRING_KEY); } catch { /* nothing noted */ }
    return `This production could not be prepared to move into your account (${error instanceof Error ? error.message : String(error)}).`;
  }
}

/**
 * After the sign-in's reload, on the account's library: save the noted production there and
 * open it. `bringing` is true from the first render that routes to it, so the page never
 * says the production is gone while it is on its way. The note is spent as the install starts, so a
 * reload in the middle cannot make a second copy; a failure before the install says why, and the
 * work is still in the signed-out workspace.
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
    const due = bringFor({ pending: pendingBring(), routeId, found, authoring });
    if (!due) return;
    spendBring();
    setMoving(true);
    void (async () => {
      let made: Awaited<ReturnType<typeof installProduction>>;
      try {
        const stash = readBringStash(await readBringSlot(), due.token);
        if (stash) await clearBringSlotFor(due.token);
        if (!stash) throw new Error('its saved copy is no longer on this device');
        made = await installProduction(stash);
      } catch (e) {
        setMoving(false);
        setError(`This production could not be moved into your account (${e instanceof Error ? e.message : String(e)}). It is still on this device: sign out to find it there.`);
        return;
      }
      const { show, liveDataKept } = made;
      // Publishing now would air the seed instead of what the page showed (#4048).
      if (!liveDataKept) {
        raiseStorageAlert({
          action: `Moving “${show.name}” into your account`,
          error: storageFull('This browser had no room for the shared data.'),
          outcome: 'The production is in your account, but its shared data is back at its starting values. Check it before you publish.',
        });
      } else if (due.publish) setPublishOnOpen(show.id);
      open(show.id);
    })();
  }, [routeId, found, authoring, open]);
  return { bringing: (waiting || moving) && !error, error };
}
