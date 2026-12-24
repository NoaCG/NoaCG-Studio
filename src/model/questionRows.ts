// THE QUESTIONS A CUE HOLDS AS ROWS (docs/work-specs/audience-question-types/spec.md, AC-5 and AC-6).
//
// A Questions and answers' top list is one cue with a pair of fields per question: its words and its
// upvotes. The cue's receipt (`MessageReceipt.rows`) records which message each row was written from,
// so a question the operator hides later comes off every cue holding it, copies of the cue included,
// and the rows below it move up. A question reworded in Messages is reworded on the row too, unless
// the operator typed over that row.
//
// Pure and Node-runnable (scripts/audience-questions.test.mjs): it works on the cue it is handed, and
// model/shows.ts `emptyMessageCues` and `rewordQuestionRows` make the write.

import type { MessageReceipt } from './shows';

/** The title of the field a question's upvotes go in. */
export const UPVOTES_TITLE = 'upvotes';

/** The part of a cue this reads and writes. */
interface RowsCue {
  values: Record<string, string>;
  stagedFrom?: MessageReceipt;
}

/** A question's words as a row holds them: one line. */
export const rowText = (body: string): string => body.replace(/\s*\n\s*/g, ' ').trim();

/** The message ids a cue's rows were written from. */
export const rowIds = (cue: RowsCue): string[] => (cue.stagedFrom?.rows ?? []).map((r) => r.id).filter(Boolean);

/** Every row as the cue holds it now, empty ones included, with the message it is. Matched by its words first, so a
 *  row the operator moved keeps its message; a row whose words were typed over is the message written
 *  in that place. */
function slotsOf(cue: RowsCue): { question: string; upvotes: string; id: string }[] {
  const receipt = cue.stagedFrom!;
  const rows = receipt.rows ?? [];
  const slots: { question: string; upvotes: string; id: string }[] = [];
  for (let i = 0; i < receipt.fields.length; i += 2) {
    slots.push({ question: String(cue.values[receipt.fields[i]] ?? ''), upvotes: String(cue.values[receipt.fields[i + 1]] ?? ''), id: '' });
  }
  const loose = rows.map((row, i) => ({ ...row, i })).filter((row) => {
    if (!row.id) return false;
    const slot = slots.find((s) => !s.id && s.question === row.text);
    if (slot) slot.id = row.id;
    return !slot;
  });
  for (const row of loose) if (slots[row.i] && !slots[row.i].id) slots[row.i].id = row.id;
  return slots;
}

/** Take these messages off the cue's rows and close the gap. One whose row can no longer be told (moved
 *  and typed over) takes every row that is no known message's with it: a hidden question never stays
 *  on a guess. True when a row went. */
export function dropRows(cue: RowsCue, ids: ReadonlySet<string>): boolean {
  const receipt = cue.stagedFrom;
  if (!receipt?.rows?.some((r) => ids.has(r.id))) return false;
  const slots = slotsOf(cue);
  const untold = receipt.rows.filter((r) => r.id && !slots.some((s) => s.id === r.id));
  const lost = untold.some((r) => ids.has(r.id));
  const left = slots.filter((s) => s.question.trim() !== '' && !ids.has(s.id) && !(lost && !s.id));
  const values = { ...cue.values };
  for (let i = 0; i < receipt.fields.length; i += 2) {
    values[receipt.fields[i]] = left[i / 2]?.question ?? '';
    values[receipt.fields[i + 1]] = left[i / 2]?.upvotes ?? '';
  }
  cue.values = values;
  const written = new Map(receipt.rows.map((r) => [r.id, r.text]));
  // A message whose row cannot be told stays on record past the last row, so hiding it later still
  // works, and its place is never read as another row's.
  const kept = untold.filter((r) => !ids.has(r.id));
  const row = (s?: { id: string; question: string }) => ({ id: s?.id ?? '', text: s ? written.get(s.id) ?? s.question : '' });
  cue.stagedFrom = { ...receipt, rows: [...(kept.length ? slots.map((_, i) => row(left[i])) : left.map(row)), ...kept] };
  return true;
}

/** Write a message's new words on its row while that still holds the words it was written with; a
 *  message left with no words leaves the board. True when a row changed. */
export function rewordRow(cue: RowsCue, id: string, body: string): boolean {
  const receipt = cue.stagedFrom;
  const row = receipt?.rows?.find((r) => r.id === id);
  const text = rowText(body);
  if (!receipt || !row || row.text === text) return false;
  const at = slotsOf(cue).findIndex((s) => s.id === id && s.question === row.text);
  if (at < 0) return false;
  if (!text) return dropRows(cue, new Set([id]));
  cue.values = { ...cue.values, [receipt.fields[at * 2]]: text };
  cue.stagedFrom = { ...receipt, rows: receipt.rows!.map((r) => (r.id === id ? { ...r, text } : r)) };
  return true;
}
