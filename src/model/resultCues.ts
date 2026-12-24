// WHICH CUE A QUESTION'S RESULT IS STAGED ONTO (docs/work-specs/interaction/spec.md, "Results to
// the rundown"; the Rules S1 to S11 in its phase 3 notes).
//
// `Show.resultCues` maps a question's id to its one result cue, and it is saved with the
// production: a reload, another tab and another operator read the same mapping, so "Add results to
// rundown" pressed again updates that cue rather than adding a second (S1, S2). The decision is
// made here, on the production as it is stored when the write runs (model/shows.ts
// `stageShowResult` calls this inside its rebased write, S4), and nothing here airs anything.
//
// ONE RESULT CUE PER GRAPHIC (#4093): a vote, rating or quiz prepared on a lower third and then, with
// Change, on a full screen keeps both. The question's id names the cue the next press goes to; each
// one is kept in `Show.voteCues`, so its counts follow and its final counts are written too
// (`voteCueIds`). That is a field of its own because an older page reads every id in `resultCues` as
// one question's only cue, and would leave a quiz's answer on the others when it is taken back.
//
// Pure and Node-runnable (scripts/result-staging.test.mjs): type imports only.

import type { Show } from './shows';

type Field = { field: string; title?: string };

/** The production key that remembers where a question's result goes. An Open question's lower
 *  third remembers where messages go (`messageTarget`): one answer is one message on air. */
export type ResultTargetKey = 'resultTarget' | 'ratingTarget' | 'quizTarget' | 'wordTarget' | 'messageTarget' | 'wallTarget' | 'questionTarget' | 'questionBoardTarget';

/** Why a question with a mapped cue gets a new one: its cue is gone, its graphic can no longer
 *  take results (S3), or the operator chose another graphic after Change (S16). */
export type ResultReplaced = 'deleted' | 'no-fields' | 'moved';

export type ResultPlan =
  /** The mapped cue exists and its graphic has the result fields: write into it (S2). */
  | { kind: 'update'; cueId: string; graphicId: string }
  /** Add one cue on `graphicId` and map it (S3). */
  | { kind: 'add'; graphicId: string; replaced: ResultReplaced | null }
  /** No graphic to add on: the operator chooses one (S5). */
  | { kind: 'choose'; replaced: ResultReplaced | null };

/** The production's mapping, read defensively: only string to string entries count. */
export function readResultCues(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (typeof v === 'string' && v) out[k] = v;
  }
  return out;
}

/** The `Show.voteCues` key of one cue of a question. */
export const voteCueKey = (questionId: string, cueId: string): string => `${questionId}#${cueId}`;

/** The targets of a question whose counts follow it: its cues on several graphics all stay its. */
const VOTE_TARGETS: ReadonlySet<ResultTargetKey> = new Set(['resultTarget', 'ratingTarget', 'quizTarget']);
const isVoteTarget = (target: ResultTargetKey): boolean => VOTE_TARGETS.has(target);

type Mapped = Pick<Show, 'resultCues' | 'voteCues'>;

/** Every cue id a question's result is mapped to, any question's. */
export const mappedCueIds = (show: Mapped): Set<string> => new Set([show.resultCues, show.voteCues].flatMap((map) => Object.values(readResultCues(map))));

/** The cues in the rundown that carry a question's result, the one its next press goes to first.
 *  With `takes`, another of them counts only while the result is written to it: its graphic takes
 *  it, and it holds no typed data or live candidate, whose bytes stay as they are. */
export function voteCueIds(show: Pick<Show, 'graphics' | 'cues'> & Mapped, questionId: string, takes?: (fields: readonly Field[]) => boolean): string[] {
  const own = readResultCues(show.resultCues)[questionId];
  const others = Object.entries(readResultCues(show.voteCues)).filter(([key]) => key.startsWith(voteCueKey(questionId, ''))).map(([, id]) => id);
  return [...new Set([own, ...others])].filter((id) => {
    const cue = show.cues?.find((c) => c.id === id);
    if (!cue || !takes || id === own) return !!cue;
    return cue.typed === undefined && cue.selection === undefined && takes(show.graphics.find((g) => g.id === cue.sourceId)?.template.fields ?? []);
  });
}

/** Map a question's press to `cueId`. A vote's cues are only ever added to `voteCues`, never taken
 *  off, so two operators pressing Change at once lose none in the merge (model/teamShowMerge.ts). */
export function mapResultCue(show: Pick<Show, 'cues'> & Mapped, questionId: string, cueId: string, target: ResultTargetKey = 'resultTarget'): void {
  const map = readResultCues(show.resultCues);
  if (isVoteTarget(target)) {
    const ids = [map[questionId], cueId].filter((id) => show.cues?.some((c) => c.id === id));
    show.voteCues = { ...readResultCues(show.voteCues), ...Object.fromEntries(ids.map((id) => [voteCueKey(questionId, id), id])) };
  }
  show.resultCues = { ...map, [questionId]: cueId };
}

const questionField = (fields: readonly Field[]) => fields.filter((f) => f.title?.trim().toLowerCase() === 'question').pop()?.field;

/** What a cue's Question says, or null with no such field. */
export function cueQuestion(show: Pick<Show, 'graphics' | 'cues'>, cueId: string | undefined): string | null {
  const cue = show.cues?.find((c) => c.id === cueId);
  const field = questionField(show.graphics.find((g) => g.id === cue?.sourceId)?.template.fields ?? []);
  return field ? (cue?.values?.[field] ?? null) : null;
}

/** Write a vote's result on its cues other than `cueId` (#4093). An operator may have shortened the
 *  Question on one of them, so it moves only where it still reads `asked`: what the pressed cue read
 *  before the press reworded it, or null when the press went to another graphic. */
export function writeOtherVoteCues(
  show: Pick<Show, 'graphics' | 'cues'> & Mapped,
  questionId: string,
  cueId: string,
  valuesFor: (fields: readonly Field[], html?: string) => Record<string, string> | null,
  asked: string | null,
  target: ResultTargetKey = 'resultTarget',
): void {
  if (!isVoteTarget(target)) return;
  for (const id of voteCueIds(show, questionId, (fields) => valuesFor(fields) !== null)) {
    if (id === cueId) continue;
    const cue = show.cues!.find((c) => c.id === id)!;
    const template = show.graphics.find((g) => g.id === cue.sourceId)?.template;
    const values = { ...valuesFor(template?.fields ?? [], template?.html) };
    const question = questionField(template?.fields ?? []);
    if (question && cue.values[question] !== asked) delete values[question];
    cue.values = { ...cue.values, ...values };
  }
}

/**
 * Decide where a question's result goes.
 *
 * - The mapped cue, while it exists and its graphic still `takes` results (S2), unless the operator
 *   just chose another graphic (`chosen`, after Change: S16).
 * - Otherwise `chosen` (the graphic the operator just picked), else the remembered result graphic
 *   while it still takes results, else the operator is asked (S3, S5). Nothing is picked by
 *   elimination.
 * - A vote that already has a cue on the chosen graphic gets no second one there: that cue is
 *   updated. With its cue gone and none chosen, another cue it has is next (#4093).
 */
export function planResultCue(
  show: Pick<Show, 'graphics' | 'cues' | 'resultCues' | 'voteCues' | 'resultTarget' | 'ratingTarget' | 'quizTarget' | 'wordTarget' | 'messageTarget' | 'wallTarget' | 'questionTarget' | 'questionBoardTarget'>,
  questionId: string,
  takes: (fields: readonly Field[]) => boolean,
  chosen?: string | null,
  /** Which remembered graphic applies: a vote's result graphic, or a Word question's word cloud
   *  (`Show.wordTarget`, interaction phase 6, W7). One question still has one result cue. */
  target: ResultTargetKey = 'resultTarget',
): ResultPlan {
  const graphicTakes = (id: string | undefined | null) => {
    const g = id ? show.graphics.find((x) => x.id === id) : undefined;
    return g ? takes(g.template.fields ?? []) : false;
  };
  const mapped = readResultCues(show.resultCues)[questionId];
  let replaced: ResultReplaced | null = null;
  if (mapped) {
    const cue = (show.cues ?? []).find((c) => c.id === mapped);
    if (!cue) replaced = 'deleted';
    else if (!graphicTakes(cue.sourceId)) replaced = 'no-fields';
    else if (chosen && chosen !== cue.sourceId && graphicTakes(chosen)) replaced = 'moved';
    else return { kind: 'update', cueId: cue.id, graphicId: cue.sourceId };
  }
  const kept = isVoteTarget(target) ? voteCueIds(show, questionId, takes).flatMap((id) => show.cues!.find((c) => c.id === id && id !== mapped) ?? []) : [];
  const picked = chosen && graphicTakes(chosen) ? chosen : null;
  const held = kept.find((c) => !picked || c.sourceId === picked);
  if (held) return { kind: 'update', cueId: held.id, graphicId: held.sourceId };
  if (picked) return { kind: 'add', graphicId: picked, replaced };
  const remembered = show[target];
  if (graphicTakes(remembered)) return { kind: 'add', graphicId: remembered!, replaced };
  return { kind: 'choose', replaced };
}
