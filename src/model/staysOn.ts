// AN UPLOADED PICTURE THAT STAYS ON WHEN THE NEXT PICTURE COMES (docs/PLAYOUT_DASHBOARD.md §5).
//
// Every picture of Upload image is a cue of ONE pool graphic, so a Take of a photo replaces the one
// before it. A logo has to stay: ticked, its cue plays a picture graphic of its own, marked
// `staysOn`, on a layer above the photos. Unticked, that graphic shares the photos' layer, where a
// Take of one replaces the other (control/ografOutcome.ts `layerPeers`), so no picture, place or
// size ever moves between graphics, and nothing another device changed meanwhile can be lost.
//
// Pure over a production record, so scripts/stays-on.test.mjs runs it in Node.

import { casparRouted, isGraphicCue } from './controlCue.ts';
import { addPoolCopy } from './obsScenes.ts';
import { typedReadOnly } from './ografTyped.ts';
import { MAX_PLAYOUT_LAYER, MIN_PLAYOUT_LAYER, graphicLayer, nextFreeLayer } from './poolGraphic.ts';
import { isOwnPictureGraphic } from './poolIdentity.ts';
import { replaceDefinitionInHtml } from './spxDefinition.ts';
import type { SavedGraphic } from './packets';
import type { Show } from './shows';
import type { SpxTemplate } from './types';

/** The one field of a picture graphic (templates/picture.ts `PICTURE_FIELD`). */
const PICTURE = 'f0';

type Pool = Pick<Show, 'graphics' | 'playoutItems'>;

/** An uploaded picture's graphic that the next picture leaves up. */
export const staysOn = (graphic: Pick<SavedGraphic, 'type' | 'graphicId' | 'staysOn'>): boolean => isOwnPictureGraphic(graphic) && graphic.staysOn === true;

/** The layers taken: every graphic's, and every CasparCG template's. */
function takenLayers(show: Pool): Set<number> {
  return new Set([...show.graphics, ...(show.playoutItems ?? []).filter((i) => i.kind === 'template' && casparRouted(i))].map(graphicLayer));
}

const photosOf = (show: Pool): SavedGraphic[] => show.graphics.filter((g) => isOwnPictureGraphic(g) && g.staysOn !== true);

/**
 * The layer a NEW graphic of uploaded pictures starts on: the next free one, or with pictures that
 * stay on in the pool, the nearest free one below them all, so the photos come under the logo. Null
 * when none is free there.
 */
export function newPictureLayer(show: Pool): number | null {
  const kept = show.graphics.filter(staysOn).map(graphicLayer);
  if (!kept.length) return nextFreeLayer(show.graphics);
  const taken = takenLayers(show);
  for (let n = Math.min(...kept) - 1; n >= MIN_PLAYOUT_LAYER; n -= 1) if (!taken.has(n)) return n;
  return null;
}

/** The graphic with one picture left in it, which is also what it opens with. */
function onlyPicture(template: SpxTemplate, path: string): SpxTemplate {
  const fields = template.fields.map((f) => (f.field === PICTURE ? { ...f, value: path } : f));
  return { ...template, html: replaceDefinitionInHtml(template.html, template.settings, fields), fields, assets: template.assets.filter((a) => a.path === path) };
}

/**
 * Set or clear the tick of one cue, in place. Answers whether anything changed, or why it may not.
 * A cue that shares its graphic gets its own copy, refused as a layer of its own is (shows.ts
 * `setCueLayer`); `onAir` says whether the cue is up.
 */
export function setStaysOn(show: Show, cueId: string, on: boolean, { id, onAir }: { id: string; onAir: boolean }): boolean | string {
  const cue = show.cues?.find((c) => c.id === cueId);
  if (!cue || !isGraphicCue(cue)) return false;
  const graphic = show.graphics.find((g) => g.id === cue.sourceId);
  if (!graphic || !isOwnPictureGraphic(graphic) || staysOn(graphic) === on) return false;
  if (!on) {
    delete graphic.staysOn;
    const photos = photosOf(show).find((g) => g.id !== graphic.id);
    if (photos) graphic.layer = graphicLayer(photos);
    return true;
  }
  const shared = (show.cues ?? []).some((c) => c.id !== cue.id && isGraphicCue(c) && c.sourceId === graphic.id);
  const below = photosOf(show).filter((g) => shared || g.id !== graphic.id).map(graphicLayer);
  let layer = graphicLayer(graphic);
  if (shared || below.some((n) => n >= layer)) {
    const taken = takenLayers(show);
    layer = Math.max(...below) + 1;
    while (taken.has(layer)) layer += 1;
    if (layer > MAX_PLAYOUT_LAYER) return 'No layer is free above the other pictures. Give them a lower layer first, under Advanced.';
  }
  if (!shared) {
    if (layer !== graphicLayer(graphic)) graphic.layer = layer;
    graphic.staysOn = true;
    return true;
  }
  if (onAir) return `Take "${cue.label}" off air before you change this.`;
  if (cue.selection !== undefined) return `"${cue.label}" shows a live candidate, so it cannot stay on by itself.`;
  if (cue.typed !== undefined && typedReadOnly(cue)) return `"${cue.label}" was saved by a newer version, so this cannot be changed here.`;
  addPoolCopy(show, graphic.id, { id, base: graphic.name, layer });
  const copy = show.graphics.find((g) => g.id === id)!;
  copy.staysOn = true;
  // Its own picture is all it needs: a second copy of every upload would double what each output
  // loads. A picture a connected field chooses can be any of them, so then all stay.
  const path = String(cue.values[PICTURE] ?? '');
  if (show.bindings?.[graphic.name]?.[PICTURE] === undefined && copy.template.assets.some((a) => a.path === path)) copy.template = onlyPicture(copy.template, path);
  cue.sourceId = id;
  return true;
}
