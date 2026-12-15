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
import { planResultCue, type ResultPlan, type ResultTargetKey } from '../model/resultCues';
import { ratingAverage, ratingScale } from '../model/questions';
import { lastTitled, voteBoardFields } from './messageStaging';
import { countSays, graphicLanguage, voteCountLine } from './voteCountWords';
import { POLL_LIVE_ON, POLL_LIVE_TITLE, POLL_STATUS_CLOSED, POLL_STATUS_OPEN, POLL_STATUS_TITLE } from '../model/voteFields';

type Field = { field: string; title?: string };

/** The live vote boards the catalog offers when the production has no result graphic (S5), by
 *  catalog id and the name the operator reads (src/templates/poll/index.ts). */
export const RESULT_BOARDS: readonly { id: string; name: string }[] = [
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
  { id: 'pl15', name: 'Rating Lower' },
  { id: 'pl16', name: 'Rating Full' },
];

/** The built-in rating boards (pl15, pl16): offered for a rating only (D6). */
export const RATING_BOARD_IDS: ReadonlySet<string> = new Set(['pl15', 'pl16']);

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
  return {
    question: board.question,
    options: board.options,
    count: lastTitled(fields, VOTE_COUNT_TITLES),
    // The status is a machine-readable token and the live switch a fact the board obeys; both
    // titles come from the module that emits the fields (templates/behaviours/vote.ts).
    status: lastTitled(fields, [POLL_STATUS_TITLE.toLowerCase()]),
    live: lastTitled(fields, [POLL_LIVE_TITLE.toLowerCase()]),
    average: lastTitled(fields, [AVERAGE_TITLE.toLowerCase()]),
  };
}

/**
 * Whether a vote's options are a rating's: the one test every part of the results uses, the phones
 * and chat votes too (questions.ts `ratingScale`), so the picker, the button, the write and the
 * follow can never disagree about it.
 */
export function isRatingRound(round: { options: readonly string[] }): boolean {
  return ratingScale(round.options) !== null;
}

/** Whether a graphic's vote fields fit a vote (D6): a rating board, one with an Average, takes
 *  only a rating; every other vote board takes both. */
export function fitsVote(map: PollFieldMap | null, rating: boolean): map is PollFieldMap {
  return map !== null && (rating || !map.average);
}

/** Which remembered graphic a vote's results go on: a rating's own, or the vote's. */
export const voteTarget = (rating: boolean): ResultTargetKey => (rating ? 'ratingTarget' : 'resultTarget');

export interface ResultRound {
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
export function tallyValues(round: ResultRound, tally: ResultTally, map: PollFieldMap, closed: boolean, liveFigures: boolean, notYet = false, lang = ''): Record<string, string> {
  const values: Record<string, string> = {
    [map.question]: round.question,
    [map.options]: round.options.map((label, i) => `${label} | ${tally.counts[i] ?? 0}`).join('\n'),
  };
  if (map.count) values[map.count] = voteCountLine(tally.total, lang, notYet ? null : closed ? 'closed' : 'open');
  if (map.status) values[map.status] = notYet ? '' : closed ? POLL_STATUS_CLOSED : POLL_STATUS_OPEN;
  if (map.live) values[map.live] = liveFigures ? POLL_LIVE_ON : '';
  if (map.average) values[map.average] = ratingAverage(round.options, tally.counts);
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

/** The production's result graphics that fit a vote (`rating`: a rating's, D6), in pool order. */
export function resultDestinations(show: Pick<Show, 'graphics'>, rating = false): ResultDestination[] {
  return show.graphics.filter((g) => fitsVote(pollFieldMap(g.template.fields ?? []), rating)).map((g) => ({ graphicId: g.id, name: g.name }));
}

/** The remembered result graphic of a vote or a rating while it can still take results. Never a guess. */
export function rememberedResultTarget(show: Pick<Show, 'graphics' | 'resultTarget' | 'ratingTarget'>, rating = false): ResultDestination | null {
  const id = rating ? show.ratingTarget : show.resultTarget;
  if (!id) return null;
  return resultDestinations(show, rating).find((d) => d.graphicId === id) ?? null;
}

/** Where a press of "Add results to rundown" would write for this question, as the button names it:
 *  its result cue's graphic while that cue can take results, else the remembered graphic, else
 *  null (the press asks). The same planner the write uses, so the button never names one graphic
 *  and write another. */
export function resultDestinationOf(show: Pick<Show, 'graphics' | 'cues' | 'resultCues' | 'resultTarget' | 'ratingTarget'>, questionId: string, rating = false): ResultDestination | null {
  const plan = planResultCue(show, questionId, (fields) => fitsVote(pollFieldMap(fields), rating), null, voteTarget(rating));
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

/** Whether a question's result cue still says voting is open: its status token where the graphic
 *  has one, else its count line. False with no cue, or a graphic with neither field. */
export function resultCueSaysOpen(show: Pick<Show, 'graphics' | 'cues' | 'resultCues'>, questionId: string): boolean {
  const found = resultCueMap(show, show.resultCues?.[questionId]);
  return found ? cueSays(found, 'open') : false;
}

/** Whether a result cue says its vote closed, as the closing sweep writes it with the final counts.
 *  True for a cue that is gone or no longer on a result graphic: there is nothing to wait for. */
export function resultCueSaysClosed(show: Pick<Show, 'graphics' | 'cues'> | null, cueId: string): boolean {
  const found = show ? resultCueMap(show, cueId) : null;
  return found ? cueSays(found, 'closed') : true;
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
  show: Pick<Show, 'graphics' | 'cues' | 'resultCues'>,
  before: readonly ClosableRound[] | null,
  after: readonly R[],
  openedId: string | null,
  closingId: string | null = null,
): R[] {
  const closedByCall = (r: R) => r.id === closingId || (before !== null && before.find((x) => x.id === r.id)?.closedAt !== r.closedAt);
  return after.filter(
    (r) => r.closedAt && r.kind === 'poll' && r.questionId && r.id !== openedId && (closedByCall(r) || resultCueSaysOpen(show, r.questionId)),
  );
}

/** What staging writes through: the record writer and the durable commit. Nothing that sends. */
export interface ResultStagingDeps {
  stage: (
    showId: string,
    questionId: string,
    opts: {
      /** `html`: the graphic's document, for the language its count line is worded in (#3419). */
      valuesFor: (fields: readonly Field[], html?: string) => Record<string, string> | null;
      label: string;
      chosen?: string | null;
      adopt?: string | null;
      closeOnly?: boolean;
      joinLink?: (joinSlug: string) => string;
      /** Where an explicit pick is remembered: a vote's or a rating's (D6). */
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
  show: Pick<Show, 'id' | 'graphics'>,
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
  const rating = isRatingRound(input.round);
  const valuesFor = (fields: readonly Field[], html?: string) => {
    const map = pollFieldMap(fields);
    return fitsVote(map, rating) ? tallyValues(input.round, input.tally, map, input.closed, input.liveFigures, input.notYet === true && !input.closed, graphicLanguage(html)) : null;
  };
  const made = deps.stage(show.id, input.questionId, { valuesFor, label: input.label, chosen: input.chosen, adopt: input.adopt, closeOnly: input.closeOnly, joinLink: input.joinLink, target: voteTarget(rating) });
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
        ? `✓ The result cue on “${graphic}” now carries the final ${votes}. Take it when you want them on air.`
        : `✓ Updated the result cue on “${graphic}” with ${votes}. While voting runs, its counts follow on air by themselves.`,
    };
  }
  const why = plan.replaced ? `${replacedWords(plan.replaced)} ` : '';
  return { ok: true, kind: 'added', cueId, graphic, message: `✓ ${why}Added a result cue on “${graphic}”. It airs when you Take it. Nothing has gone out.` };
}

function replacedWords(replaced: 'deleted' | 'no-fields' | 'moved'): string {
  if (replaced === 'deleted') return 'The earlier result cue was deleted, so this is a new one.';
  if (replaced === 'no-fields') return 'The earlier result cue’s graphic no longer has the result fields, so this is a new one.';
  return 'The earlier result cue stays in the rundown as an ordinary cue.';
}
