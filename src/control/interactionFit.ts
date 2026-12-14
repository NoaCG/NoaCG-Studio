// WHICH INTERACTION PICKERS A GRAPHIC FITS (#3430), for `noacg inspect` (bridge/bridgeApi.ts) and
// the agent skill's contract reference (cli/skill/noacg-graphic/references/contract.md, section 8).
//
// The pickers find a graphic by its field TITLES, in English whatever language is on air. The
// titles listed here are the matchers' own constants, and "fits" is the matcher itself
// (audiencePickers.ts `fitsPicker`), so what inspect says is what the Interaction page offers.
// scripts/interaction-fit.test.mjs fails when the skill's table and this list drift apart.
//
// A NEAR MISS is a picker with two needed fields where the graphic has one and lacks the other: the
// usual cause is a title written in the on-air language. A field a fitting picker already uses is
// no evidence (a vote board's Question does not make it a near word cloud).
//
// Pure and Node-importable: it reads field lists, nothing else.

import { fitsPicker, type PickerKind } from './audiencePickers';
import { BODY_TITLES, NAME_TITLES, QUIZ_EVIDENCE_TITLES, VOTE_OPTIONS_TITLES, VOTE_QUESTION_TITLES } from './messageStaging';
import { VOTE_COUNT_TITLES } from './resultStaging';
import { WALL_CARDS_TITLE, WALL_HEADING_TITLE } from './answerStaging';
import { JOIN_LINK_TITLE } from '../model/joinCues';
import { POLL_LIVE_TITLE, POLL_STATUS_TITLE } from '../model/voteFields';
import { WORD_QUESTION_TITLES, WORD_WORDS_TITLES } from '../model/wordCloud';

type Field = { field: string; title?: string };

/** One field a picker reads: any one of `titles` (lower case, matched trimmed and case-blind). */
export interface PickerField {
  titles: readonly string[];
  needed: boolean;
}

export interface InteractionPicker {
  kind: PickerKind;
  /** The picker as the Interaction page names it. */
  name: string;
  fields: readonly PickerField[];
  /** Titles that keep a graphic out of this picker even when its fields match. */
  excludedBy?: readonly string[];
}

const lower = (t: string) => t.toLowerCase();

export const INTERACTION_PICKERS: readonly InteractionPicker[] = [
  {
    kind: 'results',
    name: 'Results',
    fields: [
      { titles: VOTE_QUESTION_TITLES, needed: true },
      { titles: VOTE_OPTIONS_TITLES, needed: true },
      { titles: VOTE_COUNT_TITLES, needed: false },
      { titles: [lower(POLL_STATUS_TITLE)], needed: false },
      { titles: [lower(POLL_LIVE_TITLE)], needed: false },
    ],
  },
  { kind: 'join', name: 'Join card', fields: [{ titles: [lower(JOIN_LINK_TITLE)], needed: true }] },
  {
    kind: 'words',
    name: 'Word cloud',
    fields: [
      { titles: WORD_QUESTION_TITLES, needed: true },
      { titles: WORD_WORDS_TITLES, needed: true },
    ],
  },
  {
    kind: 'wall',
    name: 'Answer wall',
    fields: [
      { titles: [WALL_HEADING_TITLE], needed: true },
      { titles: [WALL_CARDS_TITLE], needed: true },
    ],
  },
  {
    kind: 'message',
    name: 'Message',
    fields: [
      { titles: BODY_TITLES, needed: true },
      { titles: NAME_TITLES, needed: false },
    ],
    // A vote board's or word cloud's Question is the question asked, and a quiz's is the quiz's.
    excludedBy: QUIZ_EVIDENCE_TITLES,
  },
];

/** A title as a person writes it: `vote count` -> `Vote count`. */
export const displayTitle = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);

export interface InteractionFit {
  /** The pickers that offer this graphic, by name. */
  fits: string[];
  /** Pickers it nearly fits, with the needed title of each field it lacks. */
  near: { picker: string; missing: string[] }[];
}

/** The LAST field titled one of `titles`, the matchers' own rule. */
function lastTitled(fields: readonly Field[], titles: readonly string[]): string | null {
  let found: string | null = null;
  for (const f of fields) if (titles.includes((f.title ?? '').trim().toLowerCase())) found = f.field;
  return found;
}

export function interactionFit(fields: readonly Field[]): InteractionFit {
  const fitting = INTERACTION_PICKERS.filter((p) => fitsPicker(p.kind, fields));
  const used = new Set(
    fitting.filter((p) => p.kind !== 'message').flatMap((p) => p.fields.map((f) => lastTitled(fields, f.titles)).filter((id): id is string => id !== null)),
  );
  const near: InteractionFit['near'] = [];
  for (const p of INTERACTION_PICKERS) {
    const needed = p.fields.filter((f) => f.needed);
    if (fitting.includes(p) || needed.length < 2) continue;
    const found = needed.map((f) => lastTitled(fields, f.titles));
    const evidence = found.filter((id): id is string => id !== null && !used.has(id));
    const missing = needed.filter((_, i) => found[i] === null).map((f) => displayTitle(f.titles[0]));
    if (evidence.length && missing.length) near.push({ picker: p.name, missing });
  }
  return { fits: fitting.map((p) => p.name), near };
}
