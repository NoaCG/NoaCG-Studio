// WHAT A POOL GRAPHIC GIVES ITS CUES: the layer they air on and the values a new one starts with. Pure, so
// what runs without the browser's store (control/showChange.ts) reads the same as ./shows.ts, which exports
// them on.

import type { SavedGraphic } from './packets';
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

/** A cue's starting values: the template's own field defaults (what update() falls back to). */
export function seedValues(fields: SpxTemplate['fields']): Record<string, string> {
  const values: Record<string, string> = {};
  for (const f of fields) values[f.field] = f.value ?? '';
  return values;
}
