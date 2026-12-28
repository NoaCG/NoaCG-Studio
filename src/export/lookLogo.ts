// THE LOOK'S LOGO IN A PRODUCTION EXPORT. On air the logo is laid over each graphic
// (control/productionLook.ts); a package is a snapshot an operator goes on using without NoaCG, so
// here it becomes the design's own picture, and an operator can still pick another there.
//
// A cue and a saved entry hold a copy of the design's picture among their values, so each one that
// still has it takes the logo with the design. One with a picture of its own keeps it, and so does a
// cue that keeps its style (`keepStyle`): the design's file stays in the package for it.
//
// The show and library passed in are never changed: what comes back is a copy for one export, with
// the logo's switch gone, so passing it again does nothing more.

import { readAdjust } from '../model/adjust.ts';
import { brandSlotField } from '../model/brandSlot.ts';
import { withBrandLogo } from '../model/packets';
import { resolveSavedGraphicDoc, type GraphicDoc } from '../model/library';
import type { Show } from '../model/shows';
import { isForeignGraphic } from '../model/foreignPackage.ts';
import { lookLogoFile, productionLookOf } from '../control/productionLook.ts';

/** `keepStyle`, or a record of a later build, keeps the look out (control/cueAdjust.ts `effectiveAdjust`). */
const keepsOut = (raw: unknown): boolean => {
  const read = readAdjust(raw);
  return read.status === 'read-only' || (read.status === 'ok' && !!read.record.keepStyle);
};

export function withLookLogoBaked(show: Show, library: GraphicDoc[]): { show: Show; library: GraphicDoc[] } {
  const logo = productionLookOf(show) && show.lookLogo ? lookLogoFile(show) : null;
  if (!logo) return { show, library };
  const docs: GraphicDoc[] = [];
  /** Per pool graphic that took the logo: its values with the design's picture replaced. */
  const swaps = new Map<string, { field: string; own: string; swap: (values: Record<string, string>) => Record<string, string> }>();
  const graphics = show.graphics.map((g) => {
    const slot = isForeignGraphic(g.template) || keepsOut(g.adjust) ? null : brandSlotField(g.template);
    if (!slot) return g;
    const own = String(slot.value ?? '');
    const swap = (values: Record<string, string>) => (slot.field in values && values[slot.field].trim() === own.trim() ? { ...values, [slot.field]: logo.path } : values);
    swaps.set(g.id, { field: slot.field, own, swap });
    const doc = resolveSavedGraphicDoc(g, library);
    if (doc) docs.push({ ...doc, id: g.id, entries: doc.entries.map((e) => ({ ...e, values: swap(e.values) })) });
    return { ...g, template: withBrandLogo(g.template, logo), ...(doc ? { graphicId: g.id } : {}) };
  });
  const cues = show.cues?.map((c) => {
    const s = swaps.get(c.sourceId);
    if (!s) return c;
    // Kept as designed: said outright, since the design's default is now the logo.
    return { ...c, values: keepsOut(c.adjust) ? { ...c.values, [s.field]: c.values[s.field] ?? s.own } : s.swap(c.values) };
  });
  const { lookLogo: _baked, ...rest } = show;
  return { show: { ...rest, graphics, ...(cues ? { cues } : {}) }, library: [...library, ...docs] };
}
