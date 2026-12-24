import type { SoundAssetRef } from '../../model/types';
import type { PackStamp } from '../../model/graphicDoc';
import { sameTemplate } from '../../model/copySettle';
import { keptWrite } from '../../model/keptWrite';
import { createGraphic, freeGraphicName, loadGraphics, packStampFor, resolveSavedGraphicDoc, type ControlEntry } from '../../model/library';
import { loadLooks } from '../../model/packets';
import { isOwnPictureGraphic } from '../../model/poolIdentity';
import type { JsonObject } from '../../model/productionData';
import { loadLiveData, saveLiveData } from '../../model/productionState';
import { adoptShowChecked, type Show } from '../../model/shows';
import { rememberSound, soundBlob } from '../../assets/soundAssets';
import { dataUrlToBlob, fileToDataUrl as blobToDataUrl } from '../../assets/assetUtils';

/**
 * WHAT A SIGN-IN MOVES (#2948, #4116): the production's WHOLE record, as a duplicate keeps it, so
 * every kind of cue, shortcut, typed value, folder, source and setting arrives, and so does whatever
 * the record gains later. It is not the package (packs/graphicsPack.ts), which is a file for other
 * people and leaves things out on purpose: this one never leaves the browser.
 *
 * Beside the record go the things it only points at in the library it came from: each graphic's
 * saved entries and community stamp, and the sound files.
 */
export interface CarriedProduction {
  show: Show;
  /** By pool graphic id, from the library record the graphic is linked to. */
  library: Record<string, { entries: ControlEntry[]; fromPack: PackStamp | null }>;
  sounds: { ref: SoundAssetRef; data: string }[];
  /** The shared data as it runs (model/productionState.ts), not its seed: the publish that follows
   *  the sign-in airs what the page showed (#4048). */
  liveData: JsonObject;
}

export async function carryProduction(show: Show): Promise<CarriedProduction> {
  const library = loadGraphics();
  const refs = new Map<string, SoundAssetRef>();
  for (const g of show.graphics) {
    for (const ref of g.soundConfig?.assets ?? []) refs.set(ref.hash, ref);
    for (const { audio } of g.template.assets) if (audio) refs.set(audio.hash, audio);
  }
  return {
    show,
    library: Object.fromEntries(show.graphics.map((g) => [g.id, {
      entries: resolveSavedGraphicDoc(g, library)?.entries ?? [],
      fromPack: packStampFor(g, library),
    }])),
    sounds: await Promise.all([...refs.values()].map(async (ref) => ({ ref, data: await blobToDataUrl(await soundBlob(ref)) }))),
    liveData: loadLiveData(show.id, show.data),
  };
}

/**
 * Save a carried production in the open library: its graphics as library records, then the record
 * itself in one write. Throws with a sentence for the user when storage refuses one.
 * `liveDataKept` is false when this browser had no room for the shared data as it runs: the
 * production is saved, but its page starts from the seed.
 */
export async function installProduction({ show, library, sounds, liveData }: CarriedProduction): Promise<{ show: Show; liveDataKept: boolean }> {
  for (const { ref, data } of sounds) {
    const kept = await rememberSound({ path: ref.name, data: dataUrlToBlob(data) });
    if (kept.hash !== ref.hash) throw new Error(`its sound “${ref.name}” could not be read`);
  }
  const graphicIds = new Map<string, string>();
  /** Copies of one library graphic (an OBS scene has its own) share its new record too, while they
   *  hold the same design. */
  const made: { from: string; template: Show['graphics'][number]['template']; id: string }[] = [];
  for (const g of show.graphics) {
    // The production's own picture graphic never had a library record.
    if (isOwnPictureGraphic(g)) continue;
    const shared = made.find((m) => m.from === g.graphicId && sameTemplate(m.template, g.template));
    if (shared) {
      graphicIds.set(g.id, shared.id);
      continue;
    }
    const name = freeGraphicName(g.name) || g.name;
    const { doc, kept } = keptWrite(() => createGraphic({ ...g.template, name }, {
      name,
      // Its entries keep their ids: a cue names the one it was made from (`ShowCue.entryId`).
      entries: library[g.id]?.entries,
      fromPack: library[g.id]?.fromPack,
    }), ['spx-gfx-graphics']);
    const refused = await kept;
    if (refused) throw new Error(refused);
    graphicIds.set(g.id, doc.id);
    if (g.graphicId) made.push({ from: g.graphicId, template: g.template, id: doc.id });
  }
  const record = structuredClone(show);
  // A saved brand is a record of the library left behind; the look it gave is in the production.
  if (!loadLooks().some((look) => look.id === record.brandId)) delete record.brandId;
  const { show: adopted, kept } = keptWrite(() => adoptShowChecked(record, graphicIds));
  const refused = await kept;
  if (refused) throw new Error(refused);
  saveLiveData(adopted.id, liveData);
  // The write says nothing when storage refuses it, so it is read back.
  const liveDataKept = JSON.stringify(loadLiveData(adopted.id, adopted.data)) === JSON.stringify(liveData);
  return { show: adopted, liveDataKept };
}
