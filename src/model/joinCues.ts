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
//  - A question's result cue is never a Join cue (#3422): on a vote board with a QR layer the
//    result cue is the question's own, and "Add results to rundown" fills its link.
//
// A QUESTION ON THE CARD (#3422). A Join card with a Question field and no Options field (an
// imported design with a `Question` text layer and a `QR` layer) takes the question selected on
// the Interaction page with its link, so the code sits beside the question with nothing typed. A
// card with Question AND Options is a vote board: its question, options and counts come from "Add
// results to rundown" (control/resultStaging.ts), which also fills its link, so this press leaves
// them alone. A card with no Question field gets the link only, as before.
//
// Decided on the production as stored when the write runs (model/shows.ts `stageShowJoin`), like a
// result cue (./resultCues.ts). Pure and Node-importable (scripts/audience-pickers.test.mjs).

import type { Show } from './shows';
import { readResultCues } from './resultCues.ts';
import { VOTE_OPTIONS_TITLES, VOTE_QUESTION_TITLES } from './voteFields.ts';
import { wordCloudFields } from './wordCloud.ts';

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

/** The LAST field titled one of `wanted`, as the vote's own mapping reads titles. */
function lastTitled(fields: readonly Field[], wanted: readonly string[]): string | null {
  let found: string | null = null;
  for (const f of fields) if (wanted.includes((f.title ?? '').trim().toLowerCase())) found = f.field;
  return found;
}

/** Where a Join card shows a question: its Question field, or null for a card with none, for a
 *  vote board (Question and Options), whose question comes with its result, for a word cloud
 *  (Question and Words), whose heading comes with its words, and for a Q&A card (a Name field),
 *  whose Question is an audience member's message. */
export function joinQuestionField(fields: readonly Field[]): string | null {
  if (!joinLinkField(fields) || lastTitled(fields, VOTE_OPTIONS_TITLES) || wordCloudFields(fields) || lastTitled(fields, QA_NAME_TITLES)) return null;
  return lastTitled(fields, VOTE_QUESTION_TITLES);
}

/** The name titles a Q&A card's asker goes by (control/messageStaging.ts NAME_TITLES, which the
 *  model layer cannot import; scripts/audience-pickers.test.mjs holds the two lists equal). */
export const QA_NAME_TITLES = ['name', 'author', 'from', 'sender', 'handle', 'asked by'] as const;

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
export function planJoinCue(show: Pick<Show, 'graphics' | 'cues' | 'joinTarget' | 'resultCues'>, chosen: string | null = null, adopt: string | null = null): JoinPlan {
  const card = joinCardOf(show, chosen);
  if (card === null) return { kind: 'none' };
  if (card === 'choose') return { kind: 'choose' };
  const graphic = show.graphics.find((g) => g.id === card)!;
  const field = joinLinkField(graphic.template.fields ?? [])!;
  // A question's result cue stays its result cue, whatever its link holds.
  const results = new Set(Object.values(readResultCues(show.resultCues)));
  const cues = (show.cues ?? []).filter((c) => c.sourceId === card && !results.has(c.id));
  const cue = cues.find((c) => c.id === adopt) ?? cues.find((c) => c.label === JOIN_CUE_LABEL) ?? cues.find((c) => !(c.values?.[field] ?? '').trim());
  return cue ? { kind: 'update', cueId: cue.id, graphicId: card } : { kind: 'add', graphicId: card };
}

// A RENAMED LINK (interaction spec, "Join card and QR layer"; #2320). A cue keeps the link it was
// filled with, and the old `/j/<name>` stops working when the name changes, so Interaction offers
// to move the cues that carry an old name (every name this page gave up since the last move). A
// cue carries one when its Join link, read as an address on any origin, is `/j/<old>`,
// `/join/<old>` or `/join?p=<old>` (the join page's three doors, join/joinPath.ts, read here
// without importing it, as the model layer imports nothing above it): a link filled on a preview,
// another origin or in an older form is the same dead link. Only plain cues move: a cue with a
// live candidate, typed data or a control message keeps its bytes (shows.ts `patchShowChecked`
// refuses a write that touches them), so it is neither counted nor written.

/** The ids of the cues whose Join link leads to one of the join names `slugs`. */
export function joinCuesWithName(show: Pick<Show, 'graphics' | 'cues'>, slugs: readonly string[]): string[] {
  const names = new Set(slugs.filter(Boolean));
  if (!names.size) return [];
  const fields = new Map(show.graphics.map((g) => [g.id, joinLinkField(g.template.fields ?? [])]));
  return (show.cues ?? [])
    .filter((c) => {
      const field = fields.get(c.sourceId);
      if (!field || c.selection !== undefined || c.typed !== undefined || c.control !== undefined) return false;
      const name = linkName(c.values?.[field]);
      return name !== null && names.has(name);
    })
    .map((c) => c.id);
}

/** Point every cue whose Join link leads to one of `fromSlugs` at `toLink`: values only, nothing
 *  airs. Returns how many cues changed. */
export function relinkJoinCues(show: Pick<Show, 'graphics' | 'cues'>, fromSlugs: readonly string[], toLink: string): number {
  const ids = new Set(joinCuesWithName(show, fromSlugs));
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

/** The join name a stored link leads to, or null when it is not a join address. A link typed
 *  without its scheme (`noacg.studio/j/name`) counts too. */
function linkName(value: string | undefined): string | null {
  const text = (value ?? '').trim();
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  // Only the join page's own paths: another site's `?p=` is not a join link. A query `p` wins over
  // a path, as on the join page.
  const path = /^\/j(?:oin)?(?:\/([^/]*)\/?)?$/.exec(url.pathname);
  if (!path) return null;
  const query = url.searchParams.get('p');
  if (query) return query;
  try {
    return path[1] ? decodeURIComponent(path[1]) : null;
  } catch {
    return null;
  }
}
