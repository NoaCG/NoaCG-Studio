// AN OPEN QUESTION'S ANSWERS ON AIR (issue #3425): one chosen answer on a lower third.
//
// The answers to an Open question are its messages. The operator approves them on the question's
// own row, chooses one, and steps to the next or the previous. The chosen answer becomes the values
// of the question's ONE lower-third cue, on a graphic that takes messages (the production's
// "where messages go", `Show.messageTarget`): its body and its name, nothing else.
//
// What it guarantees:
//  - ONLY AN APPROVED ANSWER is ever written (`approvedAnswers`): new and rejected answers never
//    reach a value. A step moves within the approved answers only.
//  - One question, one lower-third cue, kept in `Show.resultCues` under `stripKey(questionId)` and
//    decided on the record as stored when the write runs (model/shows.ts `stageShowResult`), so a
//    second press, a reload or another tab updates the same cue.
//  - The cue records WHICH answer it holds (`ShowCue.stagedFrom.candidateId`). When that answer is
//    rejected or anonymised on this page, the caller rewrites the cue (`closeOnly`), and a rejected
//    answer leaves the cue empty rather than on it.
//  - It sends nothing: it writes the record, and Take airs the cue.
//
// Pure and Node-importable (scripts/answer-staging.test.mjs): the stores are handed in.

import type { MessageReceipt, Show } from '../model/shows';
import { planResultCue, type ResultPlan } from '../model/resultCues';
import { isQuizBoard, messageFields } from './messageStaging';

type Field = { field: string; title?: string };

/** An answer as this module reads it: an AudienceSubmission satisfies it. */
export interface AnswerRow {
  id: string;
  roundId?: string | null;
  status: 'new' | 'approved' | 'rejected';
  createdAt: string;
}

/** What airs for an answer: `broadcastValues` of the submission, computed by the caller. */
export interface AnswerAir {
  author: string;
  body: string;
}

/** The `Show.resultCues` key of a question's lower-third cue. */
export const stripKey = (questionId: string): string => `${questionId}#strip`;

/** The round's approved answers, oldest first. The only list a graphic is ever written from. */
export function approvedAnswers<R extends AnswerRow>(rows: readonly R[], roundId: string | null | undefined): R[] {
  if (!roundId) return [];
  return rows.filter((r) => r.roundId === roundId && r.status === 'approved').sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** The answer the question's lower-third cue holds now, by submission id, or null. */
export function stripAnswerId(show: Pick<Show, 'cues' | 'resultCues'>, questionId: string): string | null {
  const cueId = show.resultCues?.[stripKey(questionId)];
  const cue = cueId ? (show.cues ?? []).find((c) => c.id === cueId) : undefined;
  return cue?.stagedFrom?.candidateId ?? null;
}

/** The approved answer `by` places from `currentId` (clamped, never wrapping), or the first one
 *  when the current answer is not among them. Null when none is approved. */
export function stepAnswer<R extends AnswerRow>(approved: readonly R[], currentId: string | null, by: number): R | null {
  if (!approved.length) return null;
  const at = approved.findIndex((r) => r.id === currentId);
  if (at < 0) return approved[0];
  return approved[Math.max(0, Math.min(approved.length - 1, at + by))];
}

/** Fields that belong to one message rather than the card (a Q&A card's Answer, any Source). */
const COMPANIONS = ['answer', 'source'];

/** The lower third's fields on a graphic: where a message lands, minus quiz boards. */
export function stripFields(fields: readonly Field[]): { body: string; name: string | null } | null {
  return isQuizBoard(fields) ? null : messageFields(fields);
}

/** The values the answer fills on a graphic, or null when it takes no message. With no answer
 *  (`air` null) the body and the name are emptied: nothing that is no longer approved stays. */
export function stripValues(fields: readonly Field[], air: AnswerAir | null): Record<string, string> | null {
  const at = stripFields(fields);
  if (!at) return null;
  const values: Record<string, string> = {};
  for (const f of fields) {
    if (f.field !== at.body && f.field !== at.name && COMPANIONS.includes((f.title ?? '').trim().toLowerCase())) values[f.field] = '';
  }
  values[at.body] = air?.body ?? '';
  if (at.name) values[at.name] = air?.author ?? '';
  return values;
}

/** Where a press would write the question's lower third, as the button names it: its cue's
 *  graphic while that takes messages, else where messages go, else null (the press asks). The
 *  planner the write uses, so the button never names one graphic and writes another. */
export function stripDestinationOf(
  show: Pick<Show, 'graphics' | 'cues' | 'resultCues' | 'resultTarget' | 'wordTarget' | 'messageTarget'>,
  questionId: string,
): { graphicId: string; name: string } | null {
  const plan = planResultCue(show, stripKey(questionId), (fields) => stripFields(fields) !== null, null, 'messageTarget');
  if (plan.kind === 'choose') return null;
  const g = show.graphics.find((x) => x.id === plan.graphicId);
  return g ? { graphicId: g.id, name: g.name } : null;
}

/** What staging writes through: the record writer and the durable commit. Nothing that sends. */
export interface AnswerStagingDeps {
  stage: (
    showId: string,
    key: string,
    opts: {
      valuesFor: (fields: readonly Field[]) => Record<string, string> | null;
      label: string;
      chosen?: string | null;
      adopt?: string | null;
      closeOnly?: boolean;
      target: 'messageTarget';
      stagedFrom: (fields: readonly Field[]) => MessageReceipt | null;
    },
  ) => { shows: Show[]; error: string | null; outcome: () => { plan: ResultPlan | null; cueId: string | null } };
  commit: () => Promise<string | null>;
  setShows: (shows: Show[]) => void;
  reread: () => Show[];
}

export type AnswerOutcome =
  | { ok: true; kind: 'updated' | 'added' | 'none'; cueId: string | null; graphic: string; message: string }
  | { ok: false; choose: boolean; message: string };

/**
 * Put `answer` (an APPROVED answer, or null to empty the cue) on the question's lower-third cue.
 * `chosen` is a graphic the operator just picked, `adopt` a catalog card's seeded cue on it.
 * `closeOnly` writes only into an existing cue and never adds one: the rewrite after a reject or an
 * anonymise. The ✓ is said only once the durable write landed.
 */
export async function stageAnswerStrip(
  show: Pick<Show, 'id' | 'graphics'>,
  input: {
    questionId: string;
    answer: { id: string; air: AnswerAir } | null;
    label: string;
    at: string;
    chosen?: string | null;
    adopt?: string | null;
    closeOnly?: boolean;
  },
  deps: AnswerStagingDeps,
): Promise<AnswerOutcome> {
  const { answer } = input;
  const made = deps.stage(show.id, stripKey(input.questionId), {
    valuesFor: (fields) => stripValues(fields, answer?.air ?? null),
    label: input.label,
    chosen: input.chosen,
    adopt: input.adopt,
    closeOnly: input.closeOnly,
    target: 'messageTarget',
    stagedFrom: (fields) => {
      const at = stripFields(fields);
      return answer && at ? { candidateId: answer.id, fields: at.name ? [at.body, at.name] : [at.body], at: input.at } : null;
    },
  });
  deps.setShows(made.shows);
  if (made.error) return { ok: false, choose: false, message: `The lower third was not written: ${made.error}` };
  const asked = made.outcome().plan;
  if (!input.closeOnly && (!asked || asked.kind === 'choose')) return { ok: false, choose: true, message: 'Choose where the answer goes.' };
  const failure = await deps.commit();
  const stored = deps.reread();
  deps.setShows(stored);
  const after = stored.find((s) => s.id === show.id) ?? show;
  const { plan: landed, cueId } = made.outcome();
  if (!failure && input.closeOnly && (!landed || landed.kind !== 'update' || !cueId)) return { ok: true, kind: 'none', cueId: null, graphic: '', message: '' };
  if (!failure && (!landed || landed.kind === 'choose' || !cueId)) return { ok: false, choose: true, message: 'Choose where the answer goes.' };
  const plan = landed && landed.kind !== 'choose' ? landed : asked && asked.kind !== 'choose' ? asked : null;
  const graphic = (plan && after.graphics.find((g) => g.id === plan.graphicId)?.name) ?? 'the graphic';
  if (failure || !plan) return { ok: false, choose: false, message: `The lower third on “${graphic}” was not written: ${failure}` };
  if (!answer) {
    return { ok: true, kind: 'updated', cueId, graphic, message: `The answer is off the lower third cue on “${graphic}”, which is empty now. If it is on air, press Update.` };
  }
  if (plan.kind === 'update') {
    return { ok: true, kind: 'updated', cueId, graphic, message: `✓ The lower third cue on “${graphic}” shows this answer. Take it, or Update it if it is on air.` };
  }
  return { ok: true, kind: 'added', cueId, graphic, message: `✓ Added a lower third cue on “${graphic}” with this answer. It airs when you Take it.` };
}
