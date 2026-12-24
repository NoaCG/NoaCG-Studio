// A QUIZ'S ANSWER NEVER ON A CUE BEFORE ITS REVEAL (docs/work-specs/audience-question-types/spec.md
// AC-3, D3).
//
// A Quiz question's correct option lives on the question alone (`Show.questions[].correct`); it goes
// live without it (questions.ts `toLive`), so no phone, chat vote or server round has it. A cue gets
// it only from result staging, once the operator pressed Reveal on the quiz's closed count
// (`revealed`). This is the rule that keeps it off every cue carrying a quiz that is NOT revealed,
// applied inside every write that lands on the record, as the hidden words' scrub is (wordCues.ts,
// W11): a press, its rebased pass, an undo, a team merge. So a Go live again, a Clear results, a
// write from a tab that read the question earlier, or a copy of the cue brings no answer back.
//
// A cue carries a quiz when it is one of the quiz's result cues (model/resultCues.ts), or, unmapped,
// when its Question holds the text of exactly one quiz. Only the answer fields are emptied: the letter
// ("Correct answer") and the share that got it right ("Correct").
//
// Pure and Node-runnable (scripts/result-staging.test.mjs).

import type { Show } from './shows';
import { readQuestions } from './questions.ts';
import { mappedCueIds, voteCueIds } from './resultCues.ts';
import { scrubHiddenWords } from './wordCues.ts';
import { lastTitled } from './wordCloud.ts';

/** The field a quiz result's correct option goes in, as its letter (A..H): the title the catalog
 *  quiz boards already give theirs (templates/quiz/shared.ts). */
export const QUIZ_CORRECT_TITLE = 'Correct answer';
/** The field a quiz result's share of right answers goes in ("62% right"). */
export const QUIZ_RIGHT_TITLE = 'Correct';

type Field = { field: string; title?: string };

const titled = (fields: readonly Field[], title: string): string | null => lastTitled(fields, [title.toLowerCase()]);

/** A graphic's quiz answer fields and its question field, or null when it has no answer field. */
export function quizAnswerFields(fields: readonly Field[]): { correct: string | null; right: string | null; question: string | null } | null {
  const correct = titled(fields, QUIZ_CORRECT_TITLE);
  const right = titled(fields, QUIZ_RIGHT_TITLE);
  return correct || right ? { correct, right, question: titled(fields, 'question') } : null;
}

/** Empty the answer fields on every cue that carries a quiz not revealed. Changes `show` in place;
 *  true when a cue changed. */
export function scrubUnrevealedQuiz(show: Pick<Show, 'questions' | 'cues' | 'graphics' | 'resultCues' | 'voteCues'>): boolean {
  // Every write runs this: a production with no quiz is not read any further.
  if (!Array.isArray(show.questions) || !show.questions.some((q) => (q as { type?: unknown } | null)?.type === 'quiz')) return false;
  const quizzes = readQuestions(show.questions).filter((q) => q.type === 'quiz');
  const hidden = quizzes.filter((q) => !q.revealed);
  if (!hidden.length || !show.cues?.length) return false;
  const mappedCues = mappedCueIds(show);
  const own = new Map(hidden.map((q) => [q.id, voteCueIds(show, q.id)]));
  const sameText = (text: string) => quizzes.filter((q) => q.text.trim() === text.trim()).length;
  let changed = false;
  for (const cue of show.cues) {
    const graphic = show.graphics.find((g) => g.id === cue.sourceId);
    const map = graphic ? quizAnswerFields(graphic.template.fields ?? []) : null;
    if (!map) continue;
    const carries = hidden.some((q) => {
      if (own.get(q.id)!.includes(cue.id)) return true;
      const asked = map.question ? (cue.values?.[map.question] ?? '').trim() : '';
      return !mappedCues.has(cue.id) && asked !== '' && asked === q.text.trim() && sameText(q.text) === 1;
    });
    if (!carries) continue;
    const empty = [map.correct, map.right].filter((f): f is string => !!f && (cue.values?.[f] ?? '') !== '');
    if (!empty.length) continue;
    cue.values = { ...cue.values, ...Object.fromEntries(empty.map((f) => [f, ''])) };
    changed = true;
  }
  return changed;
}

/** The audience rules every write applies to the record it lands on: hidden words (W11) and an
 *  unrevealed quiz's answer (AC-3) off every cue. True when a cue changed. */
export function scrubAudienceCues(show: Pick<Show, 'questions' | 'cues' | 'graphics' | 'resultCues' | 'voteCues'>): boolean {
  const words = scrubHiddenWords(show);
  const quiz = scrubUnrevealedQuiz(show);
  return words || quiz;
}
