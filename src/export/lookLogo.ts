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
import type { SpxTemplate } from '../model/types';
import { isForeignGraphic } from '../model/foreignPackage.ts';
import { LOOK_LOGO_DIR } from '../control/cueAdjust.ts';
import { lookLogoFile, productionLookOf } from '../control/productionLook.ts';

/** `keepStyle`, or a record of a later build, keeps the look out (control/cueAdjust.ts `effectiveAdjust`). */
const keepsOut = (raw: unknown): boolean => {
  const read = readAdjust(raw);
  return read.status === 'read-only' || (read.status === 'ok' && !!read.record.keepStyle);
};

/** The file a picture value names, as the graphic's document reads it (preview/composeDocument.ts
 *  `pictureFile`): its bytes where the design holds them, else the path without a leading `./`. */
const pictureFile = (template: SpxTemplate, value: unknown): string => {
  const path = String(value ?? '').trim().replace(/^\.\//, '');
  const data = template.assets.find((a) => a.path === path)?.data;
  return typeof data === 'string' ? data : path;
};

type Values = Record<string, string>;

export function withLookLogoBaked(show: Show, library: GraphicDoc[]): {
  show: Show;
  library: GraphicDoc[];
  /** The values a graphic loads with under a cue, as given for the show passed in, as the package draws them. */
  baked: (graphicId: string, cue: { adjust?: unknown } | undefined, values: Values) => Values;
} {
  const file = productionLookOf(show) && show.lookLogo ? lookLogoFile(show) : null;
  if (!file) return { show, library, baked: (_id, _cue, values) => values };
  // In the pictures folder itself, where a playout system offers its files to pick from.
  const logo = { ...file, path: `images/${file.path.slice(LOOK_LOGO_DIR.length).replace(/\//g, '-')}` };
  const docs: GraphicDoc[] = [];
  /** Per pool graphic that took the logo: its values with the design's picture replaced. */
  const swaps = new Map<string, { field: string; own: string; swap: (values: Values) => Values }>();
  const graphics = show.graphics.map((g) => {
    const slot = isForeignGraphic(g.template) || keepsOut(g.adjust) ? null : brandSlotField(g.template);
    if (!slot) return g;
    const own = String(slot.value ?? '');
    const ownFile = pictureFile(g.template, own);
    const swap = (values: Values) => (slot.field in values && pictureFile(g.template, values[slot.field]) === ownFile ? { ...values, [slot.field]: logo.path } : values);
    swaps.set(g.id, { field: slot.field, own, swap });
    const doc = resolveSavedGraphicDoc(g, library);
    if (doc) docs.push({ ...doc, id: g.id, entries: doc.entries.map((e) => ({ ...e, values: swap(e.values) })) });
    return { ...g, template: withBrandLogo(g.template, logo), ...(doc ? { graphicId: g.id } : {}) };
  });
  const { lookLogo: _baked, ...rest } = show;
  const baked = (id: string, cue: { adjust?: unknown } | undefined, values: Values): Values => {
    const s = swaps.get(id);
    if (!s) return values;
    // Kept as designed: said outright, since the design's default is now the logo.
    return keepsOut(cue?.adjust) ? { ...values, [s.field]: values[s.field] ?? s.own } : s.swap(values);
  };
  const cues = show.cues?.map((c) => (swaps.has(c.sourceId) ? { ...c, values: baked(c.sourceId, c, c.values) } : c));
  return {
    show: { ...rest, graphics, ...(cues ? { cues } : {}) },
    library: [...library, ...docs],
    baked,
  };
}
