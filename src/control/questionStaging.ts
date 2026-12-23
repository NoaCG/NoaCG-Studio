// A QUESTIONS AND ANSWERS ON AIR (docs/work-specs/audience-question-types/spec.md AC-6): one chosen
// question with its upvotes on a lower third, and the top of the list on a full-screen board.
//
// The lower third is an Open question's lower third (control/answerStaging.ts `stageAnswerStrip`): the
// same cue key, the same steps and the same rewrite after a reject, on a graphic that also has an
// Upvotes field. The board is written here, its one cue kept under `boardKey(questionId)`.
//
// What it guarantees:
//  - ONLY APPROVED QUESTIONS are written: the caller hands in `rankQuestions` (model/questionOrder.ts),
//    the one order the operator, the phones' upvotes and the graphic share.
//  - The board's cue records the message behind each row, so hiding one later takes it off
//    (model/questionRows.ts).
//  - The figures are those of the press. A newer count reaches the cue with the next press, and air
//    only through Take or Update.
//
// Pure and Node-importable (scripts/audience-questions.test.mjs): the stores are handed in.

import type { MessageReceipt, Show } from '../model/shows';
import { planResultCue } from '../model/resultCues';
import { rowIds, rowText } from '../model/questionRows';
import { lastTitled } from '../model/wordCloud';
import { stripFields, upvotesField, type AnswerOutcome, type AnswerStagingDeps } from './answerStaging';

type Field = { field: string; title?: string };

/** The catalog's lower third for one question (src/templates/audience/topQuestions.ts). */
export const QUESTION_STRIPS: readonly { id: string; name: string }[] = [{ id: 'uq01', name: 'Audience Question Lower' }];
/** The catalog's full-screen top five. */
export const QUESTION_BOARDS: readonly { id: string; name: string }[] = [{ id: 'uq02', name: 'Top Questions Full' }];

/** Whether a graphic shows one question with its upvotes: a message's fields and an Upvotes field. */
export const takesQuestion = (fields: readonly Field[]): boolean => stripFields(fields) !== null && upvotesField(fields) !== null;

/** The `Show.resultCues` key of a question's board cue. */
export const boardKey = (questionId: string): string => `${questionId}#top`;

/** A board's fields: `Question N` and `Upvotes N` for every N from 1 that has both, and its Heading.
 *  Null when it has no first row. */
export function boardFields(fields: readonly Field[]): { heading: string | null; rows: { question: string; upvotes: string }[] } | null {
  const rows: { question: string; upvotes: string }[] = [];
  for (let n = 1; ; n++) {
    const question = lastTitled(fields, [`question ${n}`]);
    const upvotes = lastTitled(fields, [`upvotes ${n}`]);
    if (!question || !upvotes) break;
    rows.push({ question, upvotes });
  }
  return rows.length > 0 ? { heading: lastTitled(fields, ['heading']), rows } : null;
}

/** An approved question as the board writes it. `upvotes` is empty while they are switched off. */
export interface BoardQuestion {
  id: string;
  body: string;
  upvotes: string;
}

/** The questions a board of `size` rows draws: the first with any words. */
const shown = (questions: readonly BoardQuestion[], size: number) => questions.filter((q) => q.body.trim()).slice(0, size);

/** The values a board's fields get, every row past the last question empty; null for another graphic. */
export function boardValues(fields: readonly Field[], heading: string, questions: readonly BoardQuestion[]): Record<string, string> | null {
  const at = boardFields(fields);
  if (!at) return null;
  const top = shown(questions, at.rows.length);
  const values: Record<string, string> = at.heading ? { [at.heading]: heading } : {};
  at.rows.forEach((row, i) => {
    values[row.question] = top[i] ? rowText(top[i].body) : '';
    values[row.upvotes] = top[i]?.upvotes ?? '';
  });
  return values;
}

/** Where a press of "Add top questions to rundown" would write, as the button names it. */
export function boardDestinationOf(show: Parameters<typeof planResultCue>[0], questionId: string): { graphicId: string; name: string } | null {
  const plan = planResultCue(show, boardKey(questionId), (fields) => boardFields(fields) !== null, null, 'questionBoardTarget');
  const g = plan.kind === 'choose' ? undefined : show.graphics.find((x) => x.id === plan.graphicId);
  return g ? { graphicId: g.id, name: g.name } : null;
}

/** The questions a question's board cue holds and the round it was written from (its receipt). */
export function boardHolds(show: Pick<Show, 'cues' | 'resultCues'>, questionId: string): { roundId: string; ids: string[] } | null {
  const cue = (show.cues ?? []).find((c) => c.id === show.resultCues?.[boardKey(questionId)]);
  const prefix = `${boardKey(questionId)}@`;
  if (!cue?.stagedFrom?.candidateId.startsWith(prefix)) return null;
  return { roundId: cue.stagedFrom.candidateId.slice(prefix.length), ids: rowIds(cue) };
}

/**
 * Write the ranked, approved `questions` on the question's board cue, as many as the graphic has rows
 * for. With none yet, before Go live for one, the cue holds the heading alone.
 */
export async function stageQuestionBoard(
  show: Pick<Show, 'id' | 'graphics'>,
  input: { questionId: string; roundId: string; heading: string; questions: readonly BoardQuestion[]; label: string; at: string; chosen?: string | null; adopt?: string | null },
  deps: Omit<AnswerStagingDeps, 'stage'> & {
    stage: (
      showId: string,
      key: string,
      opts: {
        valuesFor: (fields: readonly Field[]) => Record<string, string> | null;
        label: string;
        chosen?: string | null;
        adopt?: string | null;
        target: 'questionBoardTarget';
        stagedFrom: (fields: readonly Field[]) => MessageReceipt | null;
      },
    ) => ReturnType<AnswerStagingDeps['stage']>;
  },
): Promise<AnswerOutcome> {
  const made = deps.stage(show.id, boardKey(input.questionId), {
    valuesFor: (fields) => boardValues(fields, input.heading, input.questions),
    label: input.label,
    chosen: input.chosen,
    adopt: input.adopt,
    target: 'questionBoardTarget',
    stagedFrom: (fields) => {
      const at = boardFields(fields);
      return at
        ? {
            candidateId: `${boardKey(input.questionId)}@${input.roundId}`,
            fields: at.rows.flatMap((r) => [r.question, r.upvotes]),
            at: input.at,
            rows: shown(input.questions, at.rows.length).map((q) => ({ id: q.id, text: rowText(q.body) })),
          }
        : null;
    },
  });
  deps.setShows(made.shows);
  const choose: AnswerOutcome = { ok: false, choose: true, message: 'Choose where the top questions go.' };
  if (made.error) return { ok: false, choose: false, message: `The top questions were not written: ${made.error}` };
  if (made.outcome().plan?.kind === 'choose') return choose;
  const failure = await deps.commit();
  const stored = deps.reread();
  deps.setShows(stored);
  if (failure) return { ok: false, choose: false, message: `The top questions were not written: ${failure}` };
  const { plan, cueId } = made.outcome();
  if (!plan || plan.kind === 'choose' || !cueId) return choose;
  const g = (stored.find((s) => s.id === show.id) ?? show).graphics.find((x) => x.id === plan.graphicId);
  const n = shown(input.questions, boardFields(g?.template.fields ?? [])?.rows.length ?? 0).length;
  const on = `The top questions cue on “${g?.name ?? 'the graphic'}”`;
  return {
    ok: true,
    kind: plan.kind === 'update' ? 'updated' : 'added',
    cueId,
    graphic: g?.name ?? 'the graphic',
    message: n
      ? `✓ ${on} holds ${n} ${n === 1 ? 'question' : 'questions'}. Take it, or Update it if it is on air.`
      : `✓ ${on} has no questions yet. Press again once some are approved.`,
  };
}
