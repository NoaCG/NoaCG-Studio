// THE AUDIENCE PICKERS (docs/work-specs/svg-template-library/spec.md, D6 and "Pickers and
// targets"; phase TL1).
//
// Join card, Vote results, Message and Word cloud each ask the operator which design to use. One
// list for all four, in this order: the production's compatible graphics, the active user's SAVED
// compatible graphics, then the built-in designs. "Compatible" is the feature's existing matcher
// (Join link; the vote fields; Message and Name minus quiz boards; the word cloud's fields), so a
// design is offered exactly where staging would accept it.
//
// A saved design already in the production (its copy links back to it by `graphicId`) is offered
// once, as the production's: choosing it again reuses that copy by IDENTITY, never by name. A
// saved design is copied in under a free name, because adding a graphic whose name the pool
// already holds would replace that graphic's design under its existing cues (model/shows.ts
// `addGraphicToShow`, model/poolIdentity.ts).
//
// Pure and Node-importable (scripts/audience-pickers.test.mjs): it reads records, writes nothing.

import type { Show, ShowCue } from '../model/shows';
import { untouchedSeed } from '../model/seedCue';
import { joinCards, joinLinkField } from '../model/joinCues';
import { wordCloudFields } from '../model/wordCloud';
import { freeName } from '../model/poolIdentity';
import { messageDestinations, MESSAGE_CARDS, takesMessages } from './messageStaging';
import { mappedCueIds } from '../model/resultCues.ts';
import { drawsScores, fitsResult, QUIZ_BOARDS, resultDestinations, RESULT_BOARDS, type VoteKind } from './resultStaging';
import { WORD_CLOUDS, wordDestinations } from './wordStaging';
import { ANSWER_WALLS, wallDestinations, wallFields } from './answerStaging';
import { boardFields, QUESTION_BOARDS, QUESTION_STRIPS, takesQuestion } from './questionStaging';
import { leaderboardDestinations, takesLeaderboard } from './leaderboardStaging';

type Field = { field: string; title?: string };

export type PickerKind = 'join' | 'results' | 'message' | 'words' | 'wall' | 'leaderboard' | 'question' | 'questions';

/** The catalog's quiz leaderboards (AC-8): a top five lower third and a top ten full board. */
export const LEADERBOARD_BOARDS: readonly { id: string; name: string }[] = [
  { id: 'lb01', name: 'Leaderboard Lower' },
  { id: 'lb02', name: 'Leaderboard Full' },
];

/** The catalog Join cards (templates/audience/joinCard.ts): the house card, and the code alone. */
export const JOIN_CARDS: readonly { id: string; name: string }[] = [
  { id: 'jc01', name: 'House Join Card' },
  { id: 'jc02', name: 'Join QR Code' },
];

/** A saved library design, as much of it as a picker reads (model/graphicDoc.ts). */
export interface SavedDesign {
  id: string;
  name: string;
  deleted?: boolean;
  template: { fields?: readonly Field[]; html?: string };
}

export type PickerGroup = 'production' | 'saved' | 'built-in';

export interface PickerItem {
  group: PickerGroup;
  /** What the button shows. */
  name: string;
  /** The button's accessible name: what it does, the design and where it comes from, unique in
   *  the list so a screen reader can tell two "House Vote" buttons apart (AC-10). */
  label: string;
  /** A production graphic's pool id, a saved design's library id, or a built-in's catalog id (for
   *  Messages, the built-in card's catalog name, which is what the card adder looks up). */
  id: string;
  /** Results only: a design that takes the vote's fields but draws no counts (#3426). Still
   *  offered, since it shows the question and options, but marked so the operator sees it before
   *  picking. */
  noScores?: true;
}

/** Results only: what kind of vote's results, and how many options (0: any). A rating board takes
 *  only a rating, a quiz board only a quiz (D6). */
export interface VoteFit {
  kind: VoteKind;
  options?: number;
}

const ANY_VOTE: VoteFit = { kind: 'choice' };

/** Whether a design's fields fit the feature: the matcher staging itself uses. */
export function fitsPicker(kind: PickerKind, fields: readonly Field[], vote: VoteFit = ANY_VOTE): boolean {
  if (kind === 'join') return joinLinkField(fields) !== null;
  if (kind === 'results') return fitsResult(fields, vote.kind, vote.options ?? 0);
  if (kind === 'message') return takesMessages(fields);
  if (kind === 'wall') return wallFields(fields) !== null;
  if (kind === 'leaderboard') return takesLeaderboard(fields);
  if (kind === 'question') return takesQuestion(fields);
  if (kind === 'questions') return boardFields(fields) !== null;
  return wordCloudFields(fields) !== null;
}

const VERB: Record<PickerKind, string> = { join: 'Join card on', results: 'Results on', message: 'Prepare on', words: 'Word cloud on', wall: 'Answer wall on', leaderboard: 'Leaderboard on', question: 'Question on', questions: 'Top questions on' };
const FROM: Record<PickerGroup, string> = { production: 'in this production', saved: 'saved design', 'built-in': 'built-in' };

/** The production's own graphics the feature can use, as staging names them. */
function productionDesigns(show: Pick<Show, 'graphics' | 'bindings' | 'messageTarget'>, kind: PickerKind, vote: VoteFit): { id: string; name: string }[] {
  if (kind === 'question' || kind === 'questions') return show.graphics.filter((g) => fitsPicker(kind, g.template.fields ?? [])).map(({ id, name }) => ({ id, name }));
  const pool =
    kind === 'join'
      ? joinCards(show)
      : kind === 'results'
        ? resultDestinations(show, vote.kind, vote.options ?? 0)
        : kind === 'message'
          ? messageDestinations(show)
          : kind === 'wall'
            ? wallDestinations(show)
            : kind === 'leaderboard'
              ? leaderboardDestinations(show)
              : wordDestinations(show);
  return pool.map((d) => ({ id: d.graphicId, name: d.name }));
}

function builtIns(kind: PickerKind, vote: VoteFit): { id: string; name: string }[] {
  if (kind === 'join') return [...JOIN_CARDS];
  if (kind === 'results') {
    const board = ({ id, name }: { id: string; name: string }) => ({ id, name });
    const votes = RESULT_BOARDS.filter((b) => !b.kind).map(board);
    // A rating's or a quiz's own boards first, as they are the ones that show its average or its
    // answer; for a quiz, then the catalog quiz boards with rows for its options.
    const own = vote.kind === 'choice' ? [] : RESULT_BOARDS.filter((b) => b.kind === vote.kind).map(board);
    const n = vote.options ?? 0;
    const answers = vote.kind === 'quiz' ? QUIZ_BOARDS.filter((b) => n === 0 || b.answers === n || (b.shown && n >= 2 && n <= b.answers)).map(board) : [];
    return [...own, ...answers, ...votes];
  }
  if (kind === 'message') return MESSAGE_CARDS.map((name) => ({ id: name, name }));
  if (kind === 'wall') return [...ANSWER_WALLS];
  if (kind === 'leaderboard') return [...LEADERBOARD_BOARDS];
  if (kind === 'question') return [...QUESTION_STRIPS];
  if (kind === 'questions') return [...QUESTION_BOARDS];
  return [...WORD_CLOUDS];
}

/**
 * What "Add Join card to rundown" does when the operator has not picked: open the picker while
 * there is a choice to make (several Join cards and none remembered, or none and more than one
 * design to add), else stage onto the one card (`null`) or add the one design there is. Either way
 * a press ends in at most one cue.
 */
export function joinPress(card: string | null | 'choose', items: readonly PickerItem[]): 'choose' | { board: string } | { saved: string } | null {
  if (card === 'choose') return 'choose';
  if (card !== null) return null;
  if (items.length !== 1) return 'choose';
  const [only] = items;
  return only.group === 'saved' ? { saved: only.id } : { board: only.id };
}

/** Whether a saved design already has its copy in the production (linked by identity). */
export function linkedCopy(show: Pick<Show, 'graphics'>, savedId: string): string | null {
  return show.graphics.find((g) => g.graphicId === savedId && !g.sceneCopyOf)?.id ?? null;
}

/** Every design the picker offers: production first, then saved, then built-in (D6). */
export function pickerItems(
  show: Pick<Show, 'graphics' | 'bindings' | 'messageTarget'>,
  library: readonly SavedDesign[],
  kind: PickerKind,
  /** Results only: what the question's results are (D6). */
  vote: VoteFit = ANY_VOTE,
): PickerItem[] {
  // Built-in boards all draw their counts; a production or saved design is asked (#3426).
  const scoreless = (html: string | undefined) => kind === 'results' && drawsScores(html) === false;
  const raw: { group: PickerGroup; id: string; name: string; noScores: boolean }[] = [
    ...productionDesigns(show, kind, vote).map((d) => ({ group: 'production' as const, ...d, noScores: scoreless(show.graphics.find((g) => g.id === d.id)?.template.html) })),
    ...library
      .filter((doc) => !doc.deleted && fitsPicker(kind, doc.template.fields ?? [], vote) && !linkedCopy(show, doc.id))
      .map((doc) => ({ group: 'saved' as const, id: doc.id, name: doc.name, noScores: scoreless(doc.template.html) })),
    ...builtIns(kind, vote).map((d) => ({ group: 'built-in' as const, ...d, noScores: false })),
  ];
  const used = new Set<string>();
  return raw.map(({ noScores, ...item }) => {
    const label = freeName(used, `${VERB[kind]} ${item.name}, ${FROM[item.group]}${noScores ? ', shows no scores' : ''}`);
    used.add(label);
    return noScores ? { ...item, label, noScores: true as const } : { ...item, label };
  });
}

/**
 * How a saved design comes into the production: its linked copy when there is one (reused by
 * identity), else a new copy under a name no pool graphic holds.
 */
export function savedCopyPlan(show: Pick<Show, 'graphics'>, saved: Pick<SavedDesign, 'id' | 'name'>): { reuse: string } | { name: string } {
  const copy = linkedCopy(show, saved.id);
  if (copy) return { reuse: copy };
  return { name: freeName(show.graphics.map((g) => g.name), saved.name) };
}

/**
 * The cue a pick should fill on a graphic it just brought in: the graphic's only cue while that
 * cue is still exactly what adding the graphic seeded (model/seedCue.ts; `name` is the graphic's,
 * which the seed takes as its label) and no question's result maps to it. A copy made a moment
 * ago, or one a failed save left behind, is filled rather than left blank beside a second cue.
 */
export function seededCue(
  show: Pick<Show, 'cues' | 'resultCues' | 'voteCues'>,
  graphicId: string,
  seed: Record<string, string>,
  name?: string,
): string | null {
  const cues = (show.cues ?? []).filter((c) => c.sourceId === graphicId);
  if (cues.length !== 1) return null;
  const [cue] = cues;
  if (mappedCueIds(show).has(cue.id)) return null;
  return untouchedSeed(cue as ShowCue & Record<string, unknown>, name ?? cue.label, seed) ? cue.id : null;
}

type Seed = (fields: Show['graphics'][number]['template']['fields']) => Record<string, string>;

/** The sample cue a pick added with its graphic, while it is still untouched (#2683). A graphic a
 *  pick adds records that cue's id (`pickSeed`), so a cue the operator made later, identical as it
 *  may be, is never taken for it. A saved design's copy from before that record is matched as
 *  before: its one untouched cue. */
function pickSample(show: Pick<Show, 'cues' | 'resultCues' | 'voteCues'>, g: Show['graphics'][number], seed: Seed): string | null {
  const cue = seededCue(show, g.id, seed(g.template.fields), g.name);
  return !g.pickSeed || cue === g.pickSeed.cue ? cue : null;
}

/**
 * The untouched seeded cue of a production graphic that a pick brought in (a saved design's copy
 * or a built-in), null when it has none left, or undefined for any other graphic. Every road to a
 * destination asks it - a pick, the remembered target, a question's own result graphic - so a
 * retry after a failed read or write fills the cue the first try left, whichever road it takes
 * (R2, #2683). An OBS scene's copy carries the marks along but is the scene's own, so it is never
 * one. `seed` is model/shows.ts `seedValues`, handed in so this stays Node-importable.
 */
export function copySeededCue(
  show: Pick<Show, 'graphics' | 'cues' | 'resultCues' | 'voteCues'>,
  graphicId: string | null | undefined,
  seed: Seed,
): string | null | undefined {
  const g = graphicId ? show.graphics.find((x) => x.id === graphicId && !x.sceneCopyOf) : undefined;
  return g && (g.pickSeed || g.graphicId) ? pickSample(show, g, seed) : undefined;
}

/**
 * A built-in picked again after its first pick failed (#2683): the graphic that pick added from the
 * same catalog design, with its sample cue still untouched, to fill rather than adding a second
 * graphic beside it. Null when there is none, and then the built-in is added as before.
 */
export function catalogLeftover(
  show: Pick<Show, 'graphics' | 'cues' | 'resultCues' | 'voteCues'>,
  catalogId: string,
  seed: Seed,
): { graphicId: string; cueId: string } | null {
  for (const g of show.graphics) {
    if (g.sceneCopyOf || g.pickSeed?.catalog !== catalogId) continue;
    const cueId = pickSample(show, g, seed);
    if (cueId) return { graphicId: g.id, cueId };
  }
  return null;
}
