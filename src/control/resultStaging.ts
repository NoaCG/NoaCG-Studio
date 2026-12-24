// RESULTS TO THE RUNDOWN (docs/work-specs/interaction/spec.md, "Results to the rundown"; AC-9;
// the Rules S1 to S11 in its phase 3 notes).
//
// A multiple-choice question's counts become an ordinary cue's field VALUES on a result graphic,
// and the operator takes that cue like any other. The renderer never learns votes exist: a vote
// board draws whatever numbers are in its fields, exactly as it does for a hand-typed rehearsal.
//
// What it guarantees:
//  - One question, one result cue (S1). Which cue is saved with the production
//    (`Show.resultCues`), and update-or-add is decided on the record as stored when the write runs
//    (model/shows.ts `stageShowResult`, model/resultCues.ts), so a second press, a reload, another
//    tab or a synced second operator updates the same cue (S2, S4).
//  - A deleted cue, or one whose graphic lost the result fields, gets a new cue and the note says
//    why (S3). Nothing is picked without the operator's choice (S5).
//  - It reaches no command log and sends nothing (S8): it writes the record. The `deps` handed in
//    are record writers only, which scripts/result-staging.test.mjs checks.
//
// Pure and Node-importable: the stores it writes through are handed in by the caller.

import type { Show } from '../model/shows';
import { planResultCue, voteCueIds, type ResultPlan, type ResultTargetKey } from '../model/resultCues.ts';
import { isRatingRound, optionLetter, quizCorrectFor, ratingAverage, readQuestions } from '../model/questions';
import { quizAnswerFields, QUIZ_CORRECT_TITLE } from '../model/quizCues';

export { isRatingRound };
import { lastTitled, voteBoardFields } from './messageStaging';
import { countSays, graphicLanguage, voteCountLine } from './voteCountWords';
import { POLL_LIVE_ON, POLL_LIVE_TITLE, POLL_STATUS_CLOSED, POLL_STATUS_OPEN, POLL_STATUS_TITLE } from '../model/voteFields';

type Field = { field: string; title?: string };

/** The live vote boards the catalog offers when the production has no result graphic (S5), by
 *  catalog id and the name the operator reads (src/templates/poll/index.ts). */
export const RESULT_BOARDS: readonly { id: string; name: string; kind?: 'rating' | 'quiz' }[] = [
  { id: 'pl01', name: 'House Vote' },
  { id: 'pl02', name: 'Sport Vote' },
  { id: 'pl03', name: 'Glass Vote' },
  { id: 'pl04', name: 'Clean Vote' },
  { id: 'pl05', name: 'Floor Vote' },
  { id: 'pl06', name: 'Result Bars Full' },
  { id: 'pl07', name: 'Result Bars Lower' },
  { id: 'pl08', name: 'Result Bars Side' },
  { id: 'pl09', name: 'Result Columns Full' },
  { id: 'pl10', name: 'Result Columns Lower' },
  { id: 'pl11', name: 'Result Columns Side' },
  { id: 'pl12', name: 'Result Donut Full' },
  { id: 'pl13', name: 'Result Donut Lower' },
  { id: 'pl14', name: 'Result Donut Side' },
  // The rating boards: offered for a rating only (D6).
  { id: 'pl15', name: 'Rating Lower', kind: 'rating' },
  { id: 'pl16', name: 'Rating Full', kind: 'rating' },
  // The quiz result boards: offered for a quiz only (D5, D6).
  { id: 'pl17', name: 'Quiz Lower', kind: 'quiz' },
  { id: 'pl18', name: 'Quiz Full', kind: 'quiz' },
];

/** The catalog's quiz answer boards (templates/quiz), offered for a quiz (AC-4) when their answer
 *  rows fit its options: `answers` is their row count, `shown` that an "Answers shown" choice lets
 *  them use 2 up to that many. */
export const QUIZ_BOARDS: readonly { id: string; name: string; answers: number; shown?: true }[] = [
  { id: 'qz01', name: 'Arena Quiz', answers: 4 },
  { id: 'qz02', name: 'House Quiz', answers: 4 },
  { id: 'qz03', name: 'Glass Quiz', answers: 4 },
  { id: 'qz04', name: 'Clean Quiz', answers: 4 },
  { id: 'qz09', name: 'Sport Triple', answers: 3 },
  { id: 'qz10', name: 'House Triple', answers: 3 },
  { id: 'qz11', name: 'Glass Triple', answers: 3 },
  { id: 'qz12', name: 'Clean Triple', answers: 3 },
  { id: 'qz05', name: 'Arena Split', answers: 2 },
  { id: 'qz06', name: 'House Split', answers: 2 },
  { id: 'qz07', name: 'Glass Split', answers: 2 },
  { id: 'qz08', name: 'Clean Split', answers: 2 },
  { id: 'qz13', name: 'Sticker Quiz', answers: 4, shown: true },
  { id: 'qz14', name: 'Showtime Quiz', answers: 4, shown: true },
  { id: 'qz15', name: 'Arcade Quiz', answers: 4, shown: true },
];

/** What a vote's results are: a Multiple choice question's, a rating's (D2) or a quiz's (D3). */
export type VoteKind = 'choice' | 'rating' | 'quiz';

/** The title of the field a rating's average goes in (D2): "3.8", one decimal, empty with no votes. */
export const AVERAGE_TITLE = 'Average';

/** The titles the optional count field goes by. */
export const VOTE_COUNT_TITLES = ['vote count', 'votes', 'count', 'total'] as const;

export interface PollFieldMap {
  question: string;
  options: string;
  count: string | null;
  status: string | null;
  live: string | null;
  /** A rating's average (D2). A graphic with one is a rating board and takes only ratings (D6). */
  average: string | null;
  /** A quiz's correct option as its letter, and its share of right answers ("62% right") (D3). A
   *  graphic with either is a quiz board and takes only quizzes (D6). */
  correct: string | null;
  right: string | null;
}

/**
 * Which of a graphic's fields hold a vote, matched BY TITLE (the spec's field contract: Question,
 * Options, and optional Vote count, Vote status and Live figures). `null` means this graphic is not
 * one: staging a tally into a name strap would be worse than saying there is nowhere to put it.
 *
 * THE LAST MATCH WINS: on imported artwork the vote's own fields sit after the designer's layers,
 * and a designer's unbound "Question" layer must not take the round's question.
 */
export function pollFieldMap(fields: readonly Field[]): PollFieldMap | null {
  const board = voteBoardFields(fields);
  if (!board) return null;
  const quiz = quizAnswerFields(fields);
  return {
    question: board.question,
    options: board.options,
    count: lastTitled(fields, VOTE_COUNT_TITLES),
    // The status is a machine-readable token and the live switch a fact the board obeys; both
    // titles come from the module that emits the fields (templates/behaviours/vote.ts).
    status: lastTitled(fields, [POLL_STATUS_TITLE.toLowerCase()]),
    live: lastTitled(fields, [POLL_LIVE_TITLE.toLowerCase()]),
    average: lastTitled(fields, [AVERAGE_TITLE.toLowerCase()]),
    correct: quiz?.correct ?? null,
    right: quiz?.right ?? null,
  };
}

/** Whether a graphic's vote fields fit a vote (D6): a rating board, one with an Average, takes
 *  only a rating; a quiz board, one with a correct answer field, only a quiz; every other vote board
 *  takes all three. */
export function fitsVote(map: PollFieldMap | null, kind: VoteKind): map is PollFieldMap {
  return map !== null && (kind === 'rating' || !map.average) && (kind === 'quiz' || !(map.correct || map.right));
}

/** A catalog quiz answer board's fields (templates/quiz: Question, Answer A.., Correct answer, and
 *  optional Audience results and Answers shown), or null when the graphic is not one. A vote board
 *  (one with Options) never is. */
export interface QuizBoardMap {
  question: string;
  answers: string[];
  correct: string;
  audience: string | null;
  shown: string | null;
}

export function quizBoardMap(fields: readonly Field[]): QuizBoardMap | null {
  if (voteBoardFields(fields)) return null;
  const question = lastTitled(fields, ['question']);
  const correct = lastTitled(fields, [QUIZ_CORRECT_TITLE.toLowerCase()]);
  const answers: string[] = [];
  for (let i = 0; i < 8; i++) {
    const field = lastTitled(fields, [`answer ${optionLetter(i).toLowerCase()}`]);
    if (!field) break;
    answers.push(field);
  }
  if (!question || !correct || answers.length < 2) return null;
  return { question, answers, correct, audience: lastTitled(fields, ['audience results']), shown: lastTitled(fields, ['answers shown']) };
}

/**
 * The fields a result board's own presses carry (Continue, Close voting, Show result, an answer
 * board's events): the on-air cue's figures go out as an update ahead of the press
 * (control/graphicVerbs.ts `figuresFor`). A vote board's counts, status and average, and a quiz's
 * answer once revealed, so a Reveal reaches air on Continue as on Update (AC-4). A catalog answer
 * board's answer key and audience shares likewise; its words stay the cue's, aired by Take.
 */
export function resultFigureFields(fields: readonly Field[]): string[] {
  const map = pollFieldMap(fields);
  if (map) return [map.options, map.count, map.status, map.average, map.correct, map.right].filter((f): f is string => !!f);
  const board = quizBoardMap(fields);
  return board ? [board.correct, board.audience].filter((f): f is string => !!f) : [];
}

/** Whether a quiz answer board has rows for `options` answers (0: not known yet, any). */
export function fitsQuizBoard(map: QuizBoardMap | null, options: number): map is QuizBoardMap {
  if (!map) return false;
  return options === 0 || map.answers.length === options || (map.shown !== null && options >= 2 && options <= map.answers.length);
}

/** Whether a graphic takes the results of a vote of `kind` with `options` options (0: any count):
 *  THE fit test the picker, the button, the write and the remembered graphic all make (D6). */
export function fitsResult(fields: readonly Field[], kind: VoteKind, options = 0): boolean {
  return fitsVote(pollFieldMap(fields), kind) || (kind === 'quiz' && fitsQuizBoard(quizBoardMap(fields), options));
}

/** Which remembered graphic a vote's results go on: a rating's own, a quiz's own, or the vote's. */
const TARGETS = { choice: 'resultTarget', rating: 'ratingTarget', quiz: 'quizTarget' } as const satisfies Record<VoteKind, ResultTargetKey>;
export const voteTarget = (kind: VoteKind): (typeof TARGETS)[VoteKind] => TARGETS[kind];

/** What a vote's results are, from its question's type (which never changes, R8) and the options it
 *  goes live with: THE one rule the picker, the button and the write share. */
export function voteKind(type: string | undefined, options: readonly string[]): VoteKind {
  return type === 'quiz' ? 'quiz' : isRatingRound({ options }) ? 'rating' : 'choice';
}

/** A question's vote kind, its type read from the production's list. */
export function voteKindOf(show: Pick<Show, 'questions'> | null | undefined, questionId: string, round: { options: readonly string[] }): VoteKind {
  return voteKind(readQuestions(show?.questions).find((q) => q.id === questionId)?.type, round.options);
}

export interface ResultRound {
  /** The server round (a count): what a quiz's reveal is of. Absent before the question went live. */
  id?: string;
  question: string;
  options: readonly string[];
}

export interface ResultTally {
  counts: readonly number[];
  total: number;
}

/**
 * A round's counts as field values: the board's own `Label | count` lines, the count line (a
 * sentence for a human), the status (a token for the board) and whether the figures run live. The
 * live value is written on every stage, so unticking the switch takes the figures back off.
 * `notYet`: a question that has never gone live (#3423), whose board says neither open nor closed.
 * `lang`: the graphic's declared language (`graphicLanguage`), which the count line is worded in
 * (#3419); '' keeps today's English.
 */
export function tallyValues(round: ResultRound, tally: ResultTally, map: PollFieldMap, closed: boolean, liveFigures: boolean, notYet = false, lang = '', correct: number | null = null): Record<string, string> {
  const values: Record<string, string> = {
    [map.question]: round.question,
    [map.options]: round.options.map((label, i) => `${label} | ${tally.counts[i] ?? 0}`).join('\n'),
  };
  if (map.count) values[map.count] = voteCountLine(tally.total, lang, notYet ? null : closed ? 'closed' : 'open');
  if (map.status) values[map.status] = notYet ? '' : closed ? POLL_STATUS_CLOSED : POLL_STATUS_OPEN;
  if (map.live) values[map.live] = liveFigures ? POLL_LIVE_ON : '';
  if (map.average) values[map.average] = ratingAverage(round.options, tally.counts);
  // A quiz's answer: written on every stage, empty until the reveal (AC-3), so a write never
  // leaves an answer a later state should not carry.
  if (map.correct) values[map.correct] = correct === null ? '' : optionLetter(correct);
  if (map.right) values[map.right] = rightLine(tally, correct);
  return values;
}

/** An option's whole-number share of the votes, 0 with none. */
const sharePercent = (tally: ResultTally, i: number): number => (tally.total > 0 ? Math.round(((tally.counts[i] ?? 0) / tally.total) * 100) : 0);

/** The share of right answers, "62% right", or '' before the reveal or with no votes. */
export function rightLine(tally: ResultTally, correct: number | null): string {
  return correct === null || tally.total <= 0 ? '' : `${sharePercent(tally, correct)}% right`;
}

/** A quiz's result on a catalog quiz answer board (AC-4): the question, one option per row (the
 *  rows it does not use emptied and, where it can, hidden), the audience's shares in row order, and
 *  the correct letter only after the reveal. */
export function quizBoardValues(round: ResultRound, tally: ResultTally, map: QuizBoardMap, correct: number | null): Record<string, string> {
  const values: Record<string, string> = { [map.question]: round.question, [map.correct]: correct === null ? '' : optionLetter(correct) };
  map.answers.forEach((field, i) => (values[field] = round.options[i] ?? ''));
  if (map.shown) values[map.shown] = String(round.options.length);
  if (map.audience) {
    values[map.audience] = round.options.map((_, i) => sharePercent(tally, i)).join(' | ');
  }
  return values;
}

/** The vote layers that draw an option's count: its bar, its percentage or its figure
 *  (templates/behaviours/vote.ts). A board's total line alone is not a score. */
const SCORE_ROLES = new Set(['bar', 'percent', 'count']);

/**
 * Whether a result graphic draws the counts it is given (#3426): true or false for imported
 * artwork, whose bound layers carry their vote role on the artwork itself
 * (`data-noacg-role="option/1"`, blocks/behaviourData.ts), and null for any other graphic, which
 * is trusted by its field titles. A card with a Question layer and Option layers but no bar,
 * percentage or figure layer takes the vote's fields and shows the options without their counts.
 */
export function drawsScores(html: string | undefined): boolean | null {
  const roles = [...(html ?? '').matchAll(/data-noacg-role\s*=\s*["']([^"']*)["']/g)].flatMap((m) => m[1].split(/\s+/).map((t) => t.split('/')[0]));
  if (!roles.includes('option')) return null;
  return roles.some((r) => SCORE_ROLES.has(r));
}

export interface ResultDestination {
  graphicId: string;
  name: string;
}

/** The production's result graphics that fit a vote of `kind` with `options` options (D6), in pool order. */
export function resultDestinations(show: Pick<Show, 'graphics'>, kind: VoteKind = 'choice', options = 0): ResultDestination[] {
  return show.graphics.filter((g) => fitsResult(g.template.fields ?? [], kind, options)).map((g) => ({ graphicId: g.id, name: g.name }));
}

/** The remembered result graphic of a vote, a rating or a quiz while it can still take results. Never a guess. */
export function rememberedResultTarget(show: Pick<Show, 'graphics' | 'resultTarget' | 'ratingTarget' | 'quizTarget'>, kind: VoteKind = 'choice', options = 0): ResultDestination | null {
  const id = show[voteTarget(kind)];
  if (!id) return null;
  return resultDestinations(show, kind, options).find((d) => d.graphicId === id) ?? null;
}

/** Where a press of "Add results to rundown" would write for this question, as the button names it:
 *  its result cue's graphic while that cue can take results, else the remembered graphic, else
 *  null (the press asks). The same planner the write uses, so the button never names one graphic
 *  and write another. */
export function resultDestinationOf(
  show: Pick<Show, 'graphics' | 'cues' | 'resultCues' | 'voteCues' | 'resultTarget' | 'ratingTarget' | 'quizTarget'>,
  questionId: string,
  kind: VoteKind = 'choice',
  options = 0,
): ResultDestination | null {
  const plan = planResultCue(show, questionId, (fields) => fitsResult(fields, kind, options), null, voteTarget(kind));
  if (plan.kind === 'choose') return null;
  const g = show.graphics.find((x) => x.id === plan.graphicId);
  return g ? { graphicId: g.id, name: g.name } : null;
}

/** A round as the closing sweep needs it. */
export interface ClosableRound {
  id: string;
  kind: string;
  questionId: string | null;
  closedAt: string | null;
  options?: readonly string[];
}

/** A result cue and its graphic's vote fields, or null when the cue is gone or its graphic is no
 *  longer a result graphic. */
export function resultCueMap(show: Pick<Show, 'graphics' | 'cues'>, cueId: string | undefined): { cue: NonNullable<Show['cues']>[number]; fields: readonly Field[]; map: PollFieldMap; lang: string } | null {
  const cue = cueId ? (show.cues ?? []).find((c) => c.id === cueId) : undefined;
  const template = (cue ? show.graphics.find((x) => x.id === cue.sourceId) : undefined)?.template;
  const fields = template?.fields ?? [];
  const map = cue ? pollFieldMap(fields) : null;
  return cue && map ? { cue, fields, map, lang: graphicLanguage(template?.html) } : null;
}

/** Whether a result cue says its vote is in `state`: its status token where the graphic has one,
 *  else its count line. */
function cueSays(found: NonNullable<ReturnType<typeof resultCueMap>>, state: 'open' | 'closed'): boolean {
  const { cue, map } = found;
  if (map.status && cue.values[map.status]) return cue.values[map.status] === (state === 'open' ? POLL_STATUS_OPEN : POLL_STATUS_CLOSED);
  if (map.status && state === 'open') return false;
  return map.count ? countSays(cue.values[map.count] ?? '', state) : false;
}

/** The cues a vote's result is written on: its own, and each other one that still takes it (#4093). */
export function resultCueIds(show: Pick<Show, 'graphics' | 'cues' | 'resultCues' | 'voteCues' | 'questions'>, questionId: string, options: readonly string[]): string[] {
  return voteCueIds(show, questionId, (fields) => fitsResult(fields, voteKindOf(show, questionId, { options }), options.length));
}

/** Whether one of a question's result cues still says voting is open: its status token where the
 *  graphic has one, else its count line. False with no cue, or a graphic with neither field. */
export function resultCueSaysOpen(show: Pick<Show, 'graphics' | 'cues' | 'resultCues' | 'voteCues' | 'questions'>, questionId: string, options: readonly string[] = []): boolean {
  return resultCueIds(show, questionId, options).some((id) => {
    const found = resultCueMap(show, id);
    return found ? cueSays(found, 'open') : false;
  });
}

/** The Options lines of a vote board's cue that says its vote closed, else null. Read while a vote
 *  runs, it is the result an earlier Stop left (a reopened question, or one that went live again). */
export function closedCueOptions(show: Pick<Show, 'graphics' | 'cues'> | null, cueId: string): string | null {
  const found = show ? resultCueMap(show, cueId) : null;
  return found && cueSays(found, 'closed') ? (found.cue.values[found.map.options] ?? '') : null;
}

/** Whether a result cue carries its closed vote's result, as the closing sweep writes it with the
 *  final counts. A vote board says closed, and its Options are not the ones an `earlier` Stop left
 *  (`closedCueOptions` while the vote ran) unless those are the final ones too. A catalog answer
 *  board, which has no words for it, holds the shares in `finals` (null: not read yet, so not
 *  known). True where there is nothing to wait for: a cue that is gone, no longer on a result
 *  graphic, or on an answer board that does not fit the vote's `options`, which the sweep does not
 *  write to. */
export function resultCueSaysClosed(show: Pick<Show, 'graphics' | 'cues'> | null, cueId: string, options: number, finals: Record<string, string> | null, earlier: string | null): boolean {
  const found = show ? resultCueMap(show, cueId) : null;
  if (found) {
    const held = closedCueOptions(show, cueId);
    return held !== null && (held !== earlier || held === finals?.[found.map.options]);
  }
  const cue = show?.cues?.find((c) => c.id === cueId);
  const board = cue ? quizBoardMap(show?.graphics.find((g) => g.id === cue.sourceId)?.template.fields ?? []) : null;
  if (!cue || !fitsQuizBoard(board, options) || !board.audience) return true;
  return finals !== null && cue.values[board.audience] === finals[board.audience];
}

/**
 * The closing sweep (S26, S29): the poll rounds to finalise after Stop or Go live, from the
 * provider's readings just `before` and just `after` the call. A round the call closed is always
 * finalised (Stop's own `closing` round, or one whose closed time changed between the readings),
 * whatever its cue says: a reopened question's cue can still say "closed" from an earlier Stop
 * while its counts have moved on. Any other closed round whose cue still says "open" is finalised
 * too (a close elsewhere that found no cue yet). The round just opened never is.
 */
export function roundsToFinalise<R extends ClosableRound>(
  show: Pick<Show, 'graphics' | 'cues' | 'resultCues' | 'voteCues' | 'questions'>,
  before: readonly ClosableRound[] | null,
  after: readonly R[],
  openedId: string | null,
  closingId: string | null = null,
): R[] {
  const closedByCall = (r: R) => r.id === closingId || (before !== null && before.find((x) => x.id === r.id)?.closedAt !== r.closedAt);
  return after.filter(
    (r) => r.closedAt && r.kind === 'poll' && r.questionId && r.id !== openedId && (closedByCall(r) || resultCueSaysOpen(show, r.questionId, r.options)),
  );
}

/** What staging writes through: the record writer and the durable commit. Nothing that sends. */
export interface ResultStagingDeps {
  stage: (
    showId: string,
    questionId: string,
    opts: {
      /** `html`: the graphic's document, for the language its count line is worded in (#3419). */
      /** `show`: the record this pass writes, which a quiz's reveal is read from (AC-3). */
      valuesFor: (fields: readonly Field[], html?: string, show?: Show) => Record<string, string> | null;
      label: string;
      chosen?: string | null;
      adopt?: string | null;
      closeOnly?: boolean;
      joinLink?: (joinSlug: string) => string;
      /** Where an explicit pick is remembered: a vote's, a rating's or a quiz's (D6). */
      target?: ResultTargetKey;
    },
  ) => { shows: Show[]; error: string | null; outcome: () => { plan: ResultPlan | null; cueId: string | null } };
  commit: () => Promise<string | null>;
  setShows: (shows: Show[]) => void;
  /** The productions as stored, read after the write landed. */
  reread: () => Show[];
  /** The round as the provider has it now, with its counts; null when it cannot be read (S29). */
  recheck?: () => Promise<{ closed: boolean; tally: ResultTally } | null>;
}

export type ResultOutcome =
  | { ok: true; kind: 'updated' | 'added' | 'none'; cueId: string | null; graphic: string; message: string }
  | { ok: false; choose: boolean; message: string };

/**
 * Stage (or, with `closed` on Stop, finalise) a question's result. `chosen` is a graphic the
 * operator just picked; `adopt` a catalog board's seeded cue on it. The ✓ is said only once the
 * durable write landed; a refused write says so (S6).
 */
export async function stageResults(
  show: Pick<Show, 'id' | 'graphics' | 'questions'>,
  input: {
    questionId: string;
    round: ResultRound;
    tally: ResultTally;
    closed: boolean;
    liveFigures: boolean;
    /** The cue's name when one is added (the caller's words, so they stay where copy is checked). */
    label: string;
    chosen?: string | null;
    adopt?: string | null;
    closeOnly?: boolean;
    /** A question that has never gone live (#3423): its words and every option at 0. */
    notYet?: boolean;
    /** The operator's press only (#3422): the production's link for its stored join name, written
     *  into the same cue when its graphic has a Join link field (a vote board with a QR layer). The
     *  closing write and the follow never pass it, so a renamed link moves only by the operator's
     *  relink, and an unpublished production leaves the field as it is. */
    joinLink?: (joinSlug: string) => string;
  },
  deps: ResultStagingDeps,
): Promise<ResultOutcome> {
  // A question's type never changes (R8), so this copy's says what kind of results these are.
  const kind = voteKindOf(show, input.questionId, input.round);
  // Whether the last pass wrote a quiz's answer, for the note.
  let answered = false;
  const valuesFor = (fields: readonly Field[], html?: string, stored?: Show) => {
    // A quiz's answer is read from the record this pass writes, never from the caller's copy: a
    // reveal taken back in another tab (a Go live, Clear results) is never written back (AC-3).
    const question = kind === 'quiz' && stored ? readQuestions(stored.questions).find((q) => q.id === input.questionId) : undefined;
    const correct = quizCorrectFor(question, { id: input.round.id, closed: input.closed });
    answered = correct !== null;
    const map = pollFieldMap(fields);
    if (fitsVote(map, kind)) return tallyValues(input.round, input.tally, map, input.closed, input.liveFigures, input.notYet === true && !input.closed, graphicLanguage(html), correct);
    const board = kind === 'quiz' ? quizBoardMap(fields) : null;
    return fitsQuizBoard(board, input.round.options.length) ? quizBoardValues(input.round, input.tally, board, correct) : null;
  };
  const made = deps.stage(show.id, input.questionId, { valuesFor, label: input.label, chosen: input.chosen, adopt: input.adopt, closeOnly: input.closeOnly, joinLink: input.joinLink, target: voteTarget(kind) });
  deps.setShows(made.shows);
  if (made.error) return { ok: false, choose: false, message: `No result was written: ${made.error}` };
  // This tab's run: when it found nowhere to write, nothing was written and the operator chooses.
  // Stop's close-only write always reaches the stored record, whose link this tab may not have
  // heard of yet (S13), so it is judged only after it landed.
  const asked = made.outcome().plan;
  if (!input.closeOnly && (!asked || asked.kind === 'choose')) {
    return { ok: false, choose: true, message: asked?.replaced ? replacedWords(asked.replaced) : 'Choose where results go.' };
  }
  const failure = await deps.commit();
  // What the STORED write decided, which can differ from this tab's guess (S4, S15).
  const stored = deps.reread();
  deps.setShows(stored);
  const after = stored.find((s) => s.id === show.id) ?? show;
  const { plan: landed, cueId } = made.outcome();
  if (!failure && input.closeOnly && (!landed || landed.kind !== 'update' || !cueId)) return { ok: true, kind: 'none', cueId: null, graphic: '', message: '' };
  // The stored record had nowhere to write (another tab removed the graphic or its fields): no
  // result was written, and the operator chooses again.
  if (!failure && (!landed || landed.kind === 'choose' || !cueId)) {
    return { ok: false, choose: true, message: landed?.kind === 'choose' && landed.replaced ? replacedWords(landed.replaced) : 'Choose where results go.' };
  }
  const plan = landed && landed.kind !== 'choose' ? landed : asked && asked.kind !== 'choose' ? asked : null;
  if (!plan) return { ok: false, choose: false, message: `No result was written: ${failure}` };
  const graphic = after.graphics.find((g) => g.id === plan.graphicId)?.name ?? 'the graphic';
  if (failure) {
    return {
      ok: false,
      choose: false,
      message: plan.kind === 'update' ? `The result cue on “${graphic}” was not updated: ${failure}` : `No result cue was added for “${graphic}”: ${failure}`,
    };
  }
  // S29: an open write re-reads the round once it landed. If it closed meanwhile (a Stop or a Go
  // live in another tab or by another operator found no cue yet), this press makes the closing
  // write itself, so the cue never stays "voting open" on a closed vote (S26).
  if (!input.closed && !input.closeOnly && deps.recheck) {
    const now = await deps.recheck();
    if (now?.closed) {
      const closing = await stageResults(show, { ...input, tally: now.tally, closed: true, closeOnly: true, chosen: null, adopt: null, joinLink: undefined }, { ...deps, recheck: undefined });
      if (!closing.ok) return closing;
      if (closing.kind === 'updated') {
        return { ...closing, message: `✓ Voting closed meanwhile, so the result cue on “${closing.graphic}” carries the final counts. Take it when you want them on air.` };
      }
    }
  }
  const votes = `${input.tally.total} ${input.tally.total === 1 ? 'vote' : 'votes'}`;
  if (plan.kind === 'update') {
    return {
      ok: true,
      kind: 'updated',
      cueId,
      graphic,
      message: input.closed
        ? `✓ The result cue on “${graphic}” now carries the final ${votes}${answered ? ' and the answer' : ''}. Take it when you want them on air.`
        : `✓ Updated the result cue on “${graphic}” with ${votes}. While voting runs, its counts follow on air by themselves.`,
    };
  }
  const why = plan.replaced ? `${replacedWords(plan.replaced)} ` : '';
  return { ok: true, kind: 'added', cueId, graphic, message: `✓ ${why}Added a result cue on “${graphic}”. It airs when you Take it. Nothing has gone out.` };
}

function replacedWords(replaced: 'deleted' | 'no-fields' | 'moved'): string {
  if (replaced === 'deleted') return 'The earlier result cue was deleted, so this is a new one.';
  if (replaced === 'no-fields') return 'The earlier result cue’s graphic no longer has the result fields, so this is a new one.';
  return 'The earlier result cue stays in the rundown and follows the vote too.';
}
