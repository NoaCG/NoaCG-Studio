// WHICH CUE "ADD JOIN CARD TO RUNDOWN" WRITES (docs/work-specs/svg-template-library/spec.md,
// "Pickers and targets"; phase TL1).
//
// A Join card is any pool graphic with a field titled `Join link`: the catalog's Join card and an
// imported design with a `QR` layer (templates/importedDesign/svgQr.ts) alike. The press puts the
// production's CURRENT link into that card's Join cue:
//
//  - The card is the one the operator just picked (`chosen`), else the remembered `joinTarget`
//    while it is still a Join card, else the production's only Join card. With none, the caller
//    offers the Join picker (saved designs and the two built-ins, control/audiencePickers.ts
//    `joinPress`); with several, it asks once and the pick is remembered.
//  - One Join cue per card: the cue this press made before (labelled Join card), else a cue with
//    no link yet (a seeded cue), is updated, so a second press, a renamed link or a reload never
//    adds a blank or second cue. Another cue the operator prepared on the card keeps its values;
//    a card with no Join cue gets one.
//  - An explicit pick that is no longer a Join card (another tab replaced it) is never redirected
//    to another card: the operator is asked again.
//
// Decided on the production as stored when the write runs (model/shows.ts `stageShowJoin`), like a
// result cue (./resultCues.ts). Pure: type imports and the import-free join path parser only
// (scripts/audience-pickers.test.mjs).

import { joinSlugFrom } from '../join/joinPath';
import type { Show } from './shows';

type Field = { field: string; title?: string };

/** The field a Join card's link goes in: the title the QR layer and the catalog card share. */
export const JOIN_LINK_TITLE = 'Join link';
/** The rundown label of the cue "Add Join card to rundown" writes. */
export const JOIN_CUE_LABEL = 'Join card';

/** The LAST field titled Join link (an imported design appends it after the artwork's fields), or
 *  null when the graphic is not a Join card. */
export function joinLinkField(fields: readonly Field[]): string | null {
  let found: string | null = null;
  for (const f of fields) if ((f.title ?? '').trim().toLowerCase() === JOIN_LINK_TITLE.toLowerCase()) found = f.field;
  return found;
}

export type JoinPlan =
  /** Write the link into this cue of the card. */
  | { kind: 'update'; cueId: string; graphicId: string }
  /** The card has no cue: add one holding the link. */
  | { kind: 'add'; graphicId: string }
  /** No Join card in the production: offer the picker of designs to add (`joinPress`). */
  | { kind: 'none' }
  /** Several Join cards and none remembered: the operator picks once. */
  | { kind: 'choose' };

/** The production's Join cards, in pool order. */
export function joinCards(show: Pick<Show, 'graphics'>): { graphicId: string; name: string }[] {
  return show.graphics.filter((g) => joinLinkField(g.template.fields ?? [])).map((g) => ({ graphicId: g.id, name: g.name }));
}

/** The Join card a press would fill, without writing: chosen, remembered, or the only one. */
export function joinCardOf(show: Pick<Show, 'graphics' | 'joinTarget'>, chosen: string | null = null): string | null | 'choose' {
  const cards = joinCards(show).map((c) => c.graphicId);
  if (chosen) return cards.includes(chosen) ? chosen : 'choose';
  if (show.joinTarget && cards.includes(show.joinTarget)) return show.joinTarget;
  if (cards.length === 1) return cards[0];
  return cards.length === 0 ? null : 'choose';
}

/**
 * Decide where the link goes. `adopt` is a cue on the chosen card that this press should fill
 * (a design copied in a moment ago arrives with its one seeded cue).
 */
export function planJoinCue(show: Pick<Show, 'graphics' | 'cues' | 'joinTarget'>, chosen: string | null = null, adopt: string | null = null): JoinPlan {
  const card = joinCardOf(show, chosen);
  if (card === null) return { kind: 'none' };
  if (card === 'choose') return { kind: 'choose' };
  const graphic = show.graphics.find((g) => g.id === card)!;
  const field = joinLinkField(graphic.template.fields ?? [])!;
  const cues = (show.cues ?? []).filter((c) => c.sourceId === card);
  const cue = cues.find((c) => c.id === adopt) ?? cues.find((c) => c.label === JOIN_CUE_LABEL) ?? cues.find((c) => !(c.values?.[field] ?? '').trim());
  return cue ? { kind: 'update', cueId: cue.id, graphicId: card } : { kind: 'add', graphicId: card };
}

// A RENAMED LINK (interaction spec, "Join card and QR layer"; #2320). A cue keeps the link it was
// filled with, and the old `/j/<name>` stops working when the name changes, so Interaction offers
// to move the cues that carry it. A cue carries the old name when its Join link, read as an
// address on any origin, is `/j/<old>` or `/join/<old>` (../join/joinPath.ts): a link filled on a
// preview, another origin or in the older readable form is the same dead link. Only plain cues
// move: a cue with a live candidate, typed data or a control message keeps its bytes (shows.ts
// `patchShowChecked` refuses a write that touches them), so it is neither counted nor written.

/** The ids of the cues whose Join link leads to the join name `slug`. */
export function joinCuesWithName(show: Pick<Show, 'graphics' | 'cues'>, slug: string): string[] {
  if (!slug) return [];
  const fields = new Map(show.graphics.map((g) => [g.id, joinLinkField(g.template.fields ?? [])]));
  return (show.cues ?? [])
    .filter((c) => {
      const field = fields.get(c.sourceId);
      if (!field || c.selection !== undefined || c.typed !== undefined || c.control !== undefined) return false;
      return linkName(c.values?.[field]) === slug;
    })
    .map((c) => c.id);
}

/** Point every cue whose Join link leads to `fromSlug` at `toLink`: values only, nothing airs.
 *  Returns how many cues changed. */
export function relinkJoinCues(show: Pick<Show, 'graphics' | 'cues'>, fromSlug: string, toLink: string): number {
  const ids = new Set(joinCuesWithName(show, fromSlug));
  let changed = 0;
  for (const cue of show.cues ?? []) {
    if (!ids.has(cue.id)) continue;
    const field = joinLinkField(show.graphics.find((g) => g.id === cue.sourceId)!.template.fields ?? [])!;
    if (cue.values?.[field] === toLink) continue;
    cue.values = { ...cue.values, [field]: toLink };
    changed++;
  }
  return changed;
}

/** The join name a stored link leads to, or null when it is not a join address. */
function linkName(value: string | undefined): string | null {
  try {
    const url = new URL((value ?? '').trim());
    return joinSlugFrom(url.pathname, url.search);
  } catch {
    return null;
  }
}
