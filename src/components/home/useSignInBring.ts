import { useEffect, useState } from 'react';
import { commitDurableKey, readBringSlot, writeBringSlot } from '../../model/durableStore';
import { loadShows, setCueAdjust, setGraphicAdjust, setRundownColor, setShowLook, setShowLookApplied, setShowLoudnessTarget, setShowOutputSetup, type Show } from '../../model/shows';
import { loadLiveData, saveLiveData } from '../../model/productionState';
import { readAdjust, type AdjustPatch } from '../../model/adjust';
import { buildPack, installPack, parsePack } from '../../packs/graphicsPack';
import { BRING_KEY, bringFor, bringSettings, readBringStash, type BringNote, type BringSettings } from './bringOnSignIn';
import { raiseStorageAlert } from '../../store/storageAlert';
import { clearBringSlotFor, pendingBring, setPublishOnOpen, spendBring } from './signInBringNote';

/**
 * Prepare the bring for `show` before the sign-in dialog opens (bringOnSignIn.ts): the page's pending
 * edits saved, the production's package written to the one bring slot, then this tab's note. Answers
 * null when ready, or the sentence saying why not.
 */
export async function prepareBring(show: Show, publish: boolean, flush: () => Promise<unknown>): Promise<string | null> {
  try {
    await flush();
    // The package takes the production's own record and, for its designs, the library's.
    const saveError = (await Promise.all([commitDurableKey('spx-gfx-shows'), commitDurableKey('spx-gfx-graphics')])).find(Boolean);
    if (saveError) return saveError;
    const current = loadShows().find((s) => s.id === show.id) ?? show;
    const token = crypto.randomUUID();
    const pack = JSON.stringify(await buildPack(current));
    await writeBringSlot(JSON.stringify({ token, pack, settings: { ...bringSettings(current), liveData: loadLiveData(current.id, current.data) } }));
    const note: BringNote = { id: current.id, token, publish };
    sessionStorage.setItem(BRING_KEY, JSON.stringify(note));
    return null;
  } catch (error) {
    try { sessionStorage.removeItem(BRING_KEY); } catch { /* nothing noted */ }
    return `This production could not be prepared to move into your account (${error instanceof Error ? error.message : String(error)}).`;
  }
}

/** A stored place-and-size record as the patch that rebuilds it; null for one a later build wrote. */
function adjustPatch(raw: unknown): AdjustPatch | null {
  const read = readAdjust(raw);
  if (read.status !== 'ok') return null;
  const { v: _v, ...patch } = read.record;
  return patch;
}

/** The settings beside the package, onto the new production, confirmed saved. False when one was
 *  refused: the production is moved, but a publish would not send what its owner set up. */
async function applySettings(made: Show, settings: BringSettings): Promise<boolean> {
  const showId = made.id;
  let ok = true;
  if (settings.outputSetup) ok = !setShowOutputSetup(showId, settings.outputSetup).error && ok;
  if (settings.lookApplied && settings.look) ok = !setShowLookApplied(showId, true, settings.look).error && ok;
  else if (settings.look) setShowLook(showId, settings.look);
  if (settings.loudnessTarget !== undefined) setShowLoudnessTarget(showId, settings.loudnessTarget);
  for (const [key, color] of Object.entries(settings.rundownColors ?? {})) setRundownColor(showId, key, color);
  if (settings.liveData) saveLiveData(showId, settings.liveData);
  for (const [name, raw] of Object.entries(settings.graphicAdjust ?? {})) {
    const graphic = made.graphics.find((g) => g.name === name);
    const patch = adjustPatch(raw);
    ok = !!graphic && !!patch && !setGraphicAdjust(showId, graphic.id, patch).error && ok;
  }
  // The package's rundown is written in order (`installPack`), so its cue i is the production's cue i.
  (settings.cueAdjust ?? []).forEach((raw, i) => {
    if (raw === null) return;
    const cue = made.cues?.[i];
    const patch = adjustPatch(raw);
    ok = !!cue && !!patch && !setCueAdjust(showId, cue.id, patch).error && ok;
  });
  const refused = await commitDurableKey('spx-gfx-shows');
  if (refused) {
    raiseStorageAlert({
      action: `Moving “${made.name}” into your account`,
      error: refused,
      outcome: 'The production is in your account, but some of its settings were not saved. Check them before you publish.',
    });
  }
  return !refused && ok;
}

/**
 * After the sign-in's reload, on the account's library: install the noted production's package and
 * open what it made. `bringing` is true from the first render that routes to it, so the page never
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
      let made: Show;
      let settings: BringSettings;
      try {
        const stash = readBringStash(await readBringSlot(), due.token);
        if (stash) await clearBringSlotFor(due.token);
        if (!stash) throw new Error('its saved copy is no longer on this device');
        const { pack, error: refused } = parsePack(stash.pack);
        if (!pack) throw new Error(refused ?? 'its saved copy could not be read');
        settings = stash.settings;
        made = await installPack(pack);
      } catch (e) {
        setMoving(false);
        setError(`This production could not be moved into your account (${e instanceof Error ? e.message : String(e)}). It is still on this device: sign out to find it there.`);
        return;
      }
      // The production is in the account now, whatever follows: it opens. A setting storage
      // refused is said in the storage alert, and stops the publish it would have changed.
      const settled = await applySettings(made, settings);
      if (due.publish && settled) setPublishOnOpen(made.id);
      open(made.id);
    })();
  }, [routeId, found, authoring, open]);
  return { bringing: (waiting || moving) && !error, error };
}
