// WHICH INTERACTION PICKERS A GRAPHIC FITS (#3430), for `noacg inspect` (bridge/bridgeApi.ts) and
// the agent skill's contract reference (cli/skill/noacg-graphic/references/contract.md, section 8).
//
// The pickers find a graphic by its field TITLES, in English whatever language is on air. The
// titles listed here are the matchers' own constants, and "fits" is the matcher itself
// (audiencePickers.ts `fitsPicker`), so what inspect says is what the Interaction page offers.
// scripts/interaction-fit.test.mjs fails when the skill's table and this list drift apart.
//
// A NEAR MISS is a picker the graphic lacks a needed field for while it carries one of the picker's
// OWN fields (`signal`: Options, Vote status, Live figures, Words, Answer cards, Upvotes), usually because
// the missing title was written in the on-air language. A shared or everyday title is no evidence:
// a quiz's Question, a lower third's Heading or a card's Name says nothing about a vote.
//
// Pure and Node-importable: it reads field lists, nothing else.

import { fitsPicker, type PickerKind } from './audiencePickers';
import { BODY_TITLES, NAME_TITLES, VOTE_OPTIONS_TITLES, VOTE_QUESTION_TITLES } from './messageStaging';
import { AVERAGE_TITLE, VOTE_COUNT_TITLES, type VoteKind } from './resultStaging';
import { QUIZ_CORRECT_TITLE, QUIZ_RIGHT_TITLE } from '../model/quizCues';

const VOTE_KINDS: readonly VoteKind[] = ['choice', 'rating', 'quiz'];
import { WALL_CARDS_TITLE, WALL_HEADING_TITLE } from './answerStaging';
import { JOIN_LINK_TITLE } from '../model/joinCues';
import { UPVOTES_TITLE } from '../model/questionRows';
import { POLL_LIVE_TITLE, POLL_STATUS_TITLE } from '../model/voteFields';
import { WORD_QUESTION_TITLES, WORD_WORDS_TITLES } from '../model/wordCloud';

type Field = { field: string; title?: string };

/** One field a picker reads: any one of `titles` (lower case, matched trimmed and case-blind).
 *  `signal`: only this picker uses these titles, so carrying one makes a missing field a near miss. */
export interface PickerField {
  titles: readonly string[];
  needed: boolean;
  signal?: boolean;
}

export interface InteractionPicker {
  kind: PickerKind;
  /** The picker as the Interaction page names it. */
  name: string;
  fields: readonly PickerField[];
}

const lower = (t: string) => t.toLowerCase();

export const INTERACTION_PICKERS: readonly InteractionPicker[] = [
  {
    kind: 'results',
    name: 'Results',
    fields: [
      { titles: VOTE_QUESTION_TITLES, needed: true },
      { titles: VOTE_OPTIONS_TITLES, needed: true, signal: true },
      { titles: VOTE_COUNT_TITLES, needed: false },
      { titles: [lower(POLL_STATUS_TITLE)], needed: false, signal: true },
      { titles: [lower(POLL_LIVE_TITLE)], needed: false, signal: true },
      // A rating's average (audience-question-types D2): a board with it takes ratings only.
      { titles: [lower(AVERAGE_TITLE)], needed: false },
      // A quiz's answer and its share right (D3): a board with them takes quizzes only.
      { titles: [lower(QUIZ_CORRECT_TITLE)], needed: false },
      { titles: [lower(QUIZ_RIGHT_TITLE)], needed: false },
    ],
  },
  { kind: 'join', name: 'Join card', fields: [{ titles: [lower(JOIN_LINK_TITLE)], needed: true }] },
  {
    kind: 'words',
    name: 'Word cloud',
    fields: [
      { titles: WORD_QUESTION_TITLES, needed: true },
      { titles: WORD_WORDS_TITLES, needed: true, signal: true },
    ],
  },
  {
    kind: 'wall',
    name: 'Answer wall',
    fields: [
      { titles: [WALL_HEADING_TITLE], needed: true },
      { titles: [WALL_CARDS_TITLE], needed: true, signal: true },
    ],
  },
  // The quiz leaderboard (audience-question-types AC-8): rows from 1, as many as have both fields.
  {
    kind: 'leaderboard',
    name: 'Leaderboard',
    fields: [
      { titles: ['name 1'], needed: true, signal: true },
      { titles: ['points 1'], needed: true },
    ],
  },
  // A Questions and answers (AC-6): one question with its upvotes, and the top of the list as rows from
  // 1, as many as have both fields.
  {
    kind: 'question',
    name: 'Audience question',
    fields: [
      { titles: BODY_TITLES, needed: true },
      { titles: NAME_TITLES, needed: false },
      { titles: [UPVOTES_TITLE], needed: true, signal: true },
    ],
  },
  {
    kind: 'questions',
    name: 'Top questions',
    fields: [
      { titles: ['heading'], needed: false },
      { titles: ['question 1'], needed: true },
      { titles: ['upvotes 1'], needed: true, signal: true },
    ],
  },
  {
    kind: 'message',
    name: 'Message',
    fields: [
      { titles: BODY_TITLES, needed: true },
      { titles: NAME_TITLES, needed: false },
    ],
    // Never a graphic that fits Results or Word cloud, nor a quiz (QUIZ_EVIDENCE_TITLES): fitsPicker
    // carries those rules, and the skill's table states them in words.
  },
];

/** A title as a person writes it: `vote count` -> `Vote count`. */
const displayTitle = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);

export interface InteractionFit {
  /** The pickers that offer this graphic, by name. */
  fits: string[];
  /** Pickers it nearly fits, with the needed title of each field it lacks. */
  near: { picker: string; missing: string[] }[];
}

/** Whether a field carries one of `titles`, compared as the matchers compare. */
const hasTitle = (fields: readonly Field[], titles: readonly string[]): boolean => fields.some((f) => titles.includes((f.title ?? '').trim().toLowerCase()));

export function interactionFit(fields: readonly Field[]): InteractionFit {
  // Results of any kind: a rating board takes only a rating, a quiz board only a quiz (D6).
  const fits = INTERACTION_PICKERS.filter((p) => (p.kind === 'results' ? VOTE_KINDS.some((kind) => fitsPicker(p.kind, fields, { kind })) : fitsPicker(p.kind, fields)));
  const near: InteractionFit['near'] = [];
  for (const p of INTERACTION_PICKERS) {
    if (fits.includes(p) || !p.fields.some((f) => f.signal && hasTitle(fields, f.titles))) continue;
    const missing = p.fields.filter((f) => f.needed && !hasTitle(fields, f.titles)).map((f) => displayTitle(f.titles[0]));
    if (missing.length) near.push({ picker: p.name, missing });
  }
  return { fits: fits.map((p) => p.name), near };
}
