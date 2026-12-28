// WHAT A POOL GRAPHIC GIVES ITS CUES: the layers they air on and the values a new one starts with. Pure, so
// what runs without the browser's store (control/showChange.ts) reads the same as ./shows.ts, which exports
// them on.

import { casparRouted } from './controlCue.ts';
import type { SavedGraphic } from './packets';
import type { Show } from './shows';
import type { SpxTemplate } from './types';

/** Where the count starts, and what a record saved before the field reads as. */
export const DEFAULT_PLAYOUT_LAYER = 20;
/** The range CasparCG accepts, and therefore the range the control offers. */
export const MIN_PLAYOUT_LAYER = 1;
export const MAX_PLAYOUT_LAYER = 100;

/** A pool graphic's layer — the stored number, or the default for a record saved before the
 *  field existed (additive-optional read, `root/version-every-persisted-format-ship-breaking`). */
export function graphicLayer(graphic: Pick<SavedGraphic, 'layer'>): number {
  const n = Number(graphic.layer);
  return Number.isFinite(n) && n >= MIN_PLAYOUT_LAYER && n <= MAX_PLAYOUT_LAYER
    ? Math.round(n)
    : DEFAULT_PLAYOUT_LAYER;
}

/** The lowest layer no graphic of the pool is using, from the default upward — what the
 *  duplicate-layer warning offers as its one-click fix. */
export function nextFreeLayer(graphics: Pick<SavedGraphic, 'layer'>[]): number {
  const used = new Set(graphics.map(graphicLayer));
  for (let n = DEFAULT_PLAYOUT_LAYER; n <= MAX_PLAYOUT_LAYER; n++) if (!used.has(n)) return n;
  for (let n = MIN_PLAYOUT_LAYER; n < DEFAULT_PLAYOUT_LAYER; n++) if (!used.has(n)) return n;
  return DEFAULT_PLAYOUT_LAYER;
}

/** The layer an OBS scene's own copy of a graphic gets: free of the graphics and of the server's templates. */
export const sceneCopyLayer = (show: Pick<Show, 'playoutItems'>) => (graphics: Pick<SavedGraphic, 'layer'>[]): number =>
  nextFreeLayer([...graphics, ...(show.playoutItems ?? []).filter((i) => i.kind === 'template' && casparRouted(i))]);

/** A cue's starting values: the template's own field defaults (what update() falls back to). */
export function seedValues(fields: SpxTemplate['fields']): Record<string, string> {
  const values: Record<string, string> = {};
  for (const f of fields) values[f.field] = f.value ?? '';
  return values;
}
