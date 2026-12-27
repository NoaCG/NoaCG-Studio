// A QUIZ FROM A SPREADSHEET (issue #764): one file holding every question and its answers becomes
// one rundown cue per question on a quiz graphic, instead of each being typed in.
//
// The file is read by ./fileSource.ts, the same reader a file source uses (CSV with its BOM and
// separator handled, .xlsx through JSZip), so one spreadsheet reads the same everywhere. Columns
// match the graphic's fields by TITLE, the rule the Data workspace already uses, so every quiz
// board in the catalog qualifies: the show board (two to four answers, its "Answers shown" field
// set from the row), and the fixed boards of two, three and four answers.
//
// All or nothing: the first row that cannot become a correct question refuses the whole file with
// that row's number, and nothing is written. A question half-imported is one an operator finds on
// air.
//
// Pure apart from the file read, so scripts/quiz-sheet.test.mjs runs it in Node.

import { parseBehaviourData } from '../blocks/behaviourData.js';
import type { CueAuto } from '../model/shows';
import type { SpxTemplate } from '../model/types';
import { AFTER_MAX_S, AFTER_MIN_S, cleanAfter } from './cueAuto';
import { CUT_FILE, decodeText } from '../model/decodeText.js';
import { cellNames, type Cell, type NoValueCell } from './sheetSource.js';
import { FILE_MAX_BYTES, fileFormatOf, parseXlsx, readCsvFile, type FileLike } from './fileSource.js';

/** The most cues one file adds: a show's worth, and a bound on what one write puts in the rundown. */
export const SHEET_MAX_ROWS = 200;

/** A quiz graphic's fields, found by title. */
export interface QuizFields {
  question: string;
  /** The answer fields in letter order, from A. */
  answers: string[];
  correct: string;
  /** "Answers shown", when the graphic takes its answer count from data (the show board). */
  count?: string;
  /** A board that shows an answer's row only while the answer has text (`emptyAnswersHide`), so
   *  a question may leave its last answers empty. */
  fewer?: boolean;
  /** The fields a new question starts empty: the pick and any audience result. */
  clear: string[];
}

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
/** A column name or field title as they are compared: case and spacing are not a difference. */
export const norm = (text: string) => text.trim().replace(/\s+/g, ' ').toLowerCase();

/** The quiz fields of a template, or null when it is not a quiz board this import can fill. */
export function quizFields(template: Pick<SpxTemplate, 'fields' | 'foreign'>): QuizFields | null {
  // An imported OGraf package plays typed data, not field values, so a title match would fill
  // values it never reads.
  if (template.foreign) return null;
  const byTitle = new Map(template.fields.map((f) => [norm(f.title ?? ''), f.field]));
  const question = byTitle.get('question');
  const correct = byTitle.get('correct answer');
  const answers: string[] = [];
  for (const letter of LETTERS) {
    const field = byTitle.get(`answer ${letter.toLowerCase()}`);
    if (!field) break;
    answers.push(field);
  }
  if (!question || !correct || answers.length < 2) return null;
  const count = byTitle.get('answers shown');
  const clear = ['selected answer', 'audience results'].map((t) => byTitle.get(t)).filter((f): f is string => !!f);
  return { question, answers, correct, ...(count ? { count } : {}), clear };
}

/** Does a board draw nothing for an answer with no text? An imported board's recipe says so on the
 *  answer key's own field, in the table the board plays by (templates/behaviours/quiz.ts `pickSpec`).
 *  A built-in quiz carries the function that does it (templates/quiz/shared.ts); one saved before
 *  that has no such function and still draws an empty box. */
export function emptyAnswersHide(js: string, fields: Pick<QuizFields, 'correct'>): boolean {
  return /^function applyEmptyAnswers\(/m.test(js) || parseBehaviourData(js)?.kinds?.[fields.correct]?.inUse !== undefined;
}

/** One question as read from the file. */
export interface QuizQuestion {
  /** The spreadsheet row it came from, as the spreadsheet numbers it. */
  row: number;
  question: string;
  answers: string[];
  /** The correct answer's letter. */
  correct: string;
  /** Seconds on air, from a filled Duration cell. */
  duration?: number;
}

export type QuizSheet =
  | { ok: true; questions: QuizQuestion[]; ignored: string[] }
  | { ok: false; error: string };

type Column = { kind: 'question' } | { kind: 'correct' } | { kind: 'duration' } | { kind: 'answer'; index: number } | { kind: 'other'; name: string };

/** A header cell's column. "Answer E" is an answer even past the graphic's last, so a row that
 *  fills it is refused as too many; a bare "E" past the last is some other column, such as a
 *  question number "N". */
function columnOf(cell: string, max: number): Column {
  const name = norm(cell);
  if (name === 'question') return { kind: 'question' };
  if (name === 'correct' || name === 'correct answer') return { kind: 'correct' };
  if (name === 'duration') return { kind: 'duration' };
  const [, word, letter] = /^(answer )?([a-z])$/.exec(name) ?? [];
  const index = letter ? LETTERS.indexOf(letter.toUpperCase()) : -1;
  if (letter && (word || index < max)) return { kind: 'answer', index };
  return { kind: 'other', name: cell.trim() };
}

/** A Duration cell as a timed cue's length: a number of seconds, with a decimal comma or a trailing
 *  "s" allowed. A clock form such as 0:30 is null, since Excel reads that one as 30 minutes, and so
 *  are three decimals, since "1,200" is a thousand separator. */
export function durationSeconds(cell: string): number | null {
  const [, digits] = /^(\d+(?:[.,]\d{1,2})?)\s*s?$/i.exec(cell) ?? [];
  return digits ? cleanAfter(Number(digits.replace(',', '.'))) : null;
}

export const durationError = (row: number) => `Row ${row}: Duration must be seconds, from ${AFTER_MIN_S} to ${AFTER_MAX_S}.`;

const lettersText = (n: number) => {
  const l = LETTERS.slice(0, n).split('');
  return `${l.slice(0, -1).join(', ')} or ${l[l.length - 1]}`;
};

/**
 * Read a table of cells into questions for a graphic, or refuse it with the first wrong row.
 *
 * A HEADER is a first row with a cell named "Question"; its other columns are named Answer A (or
 * just A) and so on, and Correct (or Correct answer), in any order. A Duration column is optional
 * and sets a question's seconds on air. Any other column is reported as ignored (./sheetCues.ts
 * then fills the board's other fields from those). With NO header each row is the question, then its
 * answers, then the correct letter in its last filled cell, so a fixed-width export and a ragged one
 * read alike.
 *
 * `rows[i]` is spreadsheet row i + 1; blank rows are skipped and keep the numbering. `noValue` names
 * the empty cells that hold an error, which may have been the correct letter.
 */
export function readQuizSheet(rows: readonly (readonly string[])[], fields: QuizFields, noValue: readonly NoValueCell[] = []): QuizSheet {
  const max = fields.answers.length;
  const min = fields.count || fields.fewer ? 2 : max;
  const filled = rows.map((cells, i) => ({ row: i + 1, cells: cells.map((c) => c.trim()) })).filter((r) => r.cells.some((c) => c !== ''));
  const first = filled[0]?.cells ?? [];
  const columns = first.map((cell) => columnOf(cell, max));
  const header = columns.some((c) => c.kind === 'question');
  const ignored: string[] = [];
  if (header) {
    if (!columns.some((c) => c.kind === 'correct')) return { ok: false, error: 'The header row has no Correct column.' };
    const answerCols = columns.filter((c) => c.kind === 'answer').length;
    if (answerCols < 2) return { ok: false, error: 'The header row needs at least two answer columns, Answer A and Answer B.' };
    const answerAt = new Set(columns.flatMap((c) => (c.kind === 'answer' ? [c.index] : [])));
    const gap = Array.from({ length: Math.max(...answerAt) }, (_, i) => i).find((i) => !answerAt.has(i));
    if (gap !== undefined) return { ok: false, error: `The header row skips Answer ${LETTERS[gap]}.` };
    const seen = new Set<string>();
    for (const [i, c] of columns.entries()) {
      if (c.kind === 'other') continue;
      const key = c.kind === 'answer' ? `answer ${c.index}` : c.kind;
      // Two columns for one field would leave one of them unread, silently.
      if (seen.has(key)) return { ok: false, error: `The header row has ${first[i].trim()} twice.` };
      seen.add(key);
    }
    for (const c of columns) if (c.kind === 'other' && c.name) ignored.push(c.name);
  }
  const body = header ? filled.slice(1) : filled;
  if (body.length === 0) return { ok: false, error: 'That file has no questions.' };
  if (body.length > SHEET_MAX_ROWS) return { ok: false, error: `That file has ${body.length} questions. Import at most ${SHEET_MAX_ROWS} at a time.` };

  const questions: QuizQuestion[] = [];
  for (const { row, cells } of body) {
    let question = '', correct = '', duration = '';
    let slots: string[] = [];
    if (header) {
      columns.forEach((c, i) => {
        const value = cells[i] ?? '';
        if (c.kind === 'question') question = value;
        else if (c.kind === 'correct') correct = value;
        else if (c.kind === 'duration') duration = value;
        else if (c.kind === 'answer') slots[c.index] = value;
      });
      slots = Array.from(slots, (v) => v ?? '');
    } else {
      // The row's last filled cell is the correct answer, as a LETTER. Each row's own extent, not
      // the file's: an .xlsx pads every row to the widest. A letter only, so a row whose key was
      // left out (its last answer now in the key's place) is refused rather than read. So is one
      // whose key holds an error.
      const end = cells.reduce((at, c, i) => (c !== '' ? i + 1 : at), 0);
      question = cells[0];
      correct = end > 1 && !noValue.some((c) => c.row === row - 1 && c.col >= end) ? cells[end - 1] : '';
      slots = cells.slice(1, Math.max(1, end - 1));
      if (correct && !/^[a-z]$/i.test(correct)) {
        return { ok: false, error: `Row ${row}: without a header row the last cell is the correct answer, as a letter ${lettersText(Math.max(2, Math.min(slots.length, max)))}.` };
      }
    }
    while (slots.length && slots[slots.length - 1] === '') slots.pop();
    if (!question) return { ok: false, error: `Row ${row} has no question.` };
    const gap = slots.findIndex((v) => v === '');
    if (gap >= 0) return { ok: false, error: `Row ${row} skips answer ${LETTERS[gap]}.` };
    if (slots.length > max) return { ok: false, error: `Row ${row} has ${slots.length} answers. This graphic shows ${min === max ? '' : 'at most '}${max}.` };
    if (slots.length < min) {
      return { ok: false, error: min === max ? `Row ${row} has ${slots.length} answer${slots.length === 1 ? '' : 's'}. This graphic shows ${max}.` : `Row ${row} needs at least two answers.` };
    }
    if (!correct) return { ok: false, error: `Row ${row} has no correct answer.` };
    // The letter, or the answer's own words, which is how many quiz sheets write it. Where the
    // two would name different answers (answers that are themselves letters) the row is refused
    // rather than guessed: a wrong key reveals the wrong answer on air.
    const byLetter = /^[a-z]$/i.test(correct) ? LETTERS.indexOf(correct.toUpperCase()) : -1;
    const words = norm(correct);
    const byWords = slots.findIndex((a) => norm(a) === words);
    const at = byLetter >= 0 && byLetter < slots.length ? byLetter : byWords;
    if (at < 0) return { ok: false, error: `Row ${row}: the correct answer must be ${lettersText(slots.length)}.` };
    if (byWords >= 0 && byWords !== at) return { ok: false, error: `Row ${row}: "${correct}" names answer ${LETTERS[at]} by its letter and answer ${LETTERS[byWords]} by its words.` };
    const seconds = duration ? durationSeconds(duration) : undefined;
    if (seconds === null) return { ok: false, error: durationError(row) };
    questions.push({ row, question, answers: slots, correct: LETTERS[at], ...(seconds === undefined ? {} : { duration: seconds }) });
  }
  return { ok: true, questions, ignored };
}

/** A spreadsheet file, as much of it as a read uses. */
export type SheetFile = Pick<FileLike, 'name' | 'size' | 'arrayBuffer'>;

/** Read a chosen file's cells: CSV (or TSV) and .xlsx, as a file source reads them. `note` names the
 *  cells that hold an error, or a formula saved without its result: they are read as empty. */
export async function readSheetFile(file: SheetFile, sheet?: string | null): Promise<{ ok: true; rows: string[][]; noValue?: NoValueCell[]; blanks?: Cell[]; note?: string; workbook?: { sheets: string[]; sheet: string } } | { ok: false; error: string }> {
  const format = fileFormatOf(file.name);
  if (!format || format === 'text' || format === 'json') return { ok: false, error: 'Choose a CSV or Excel (.xlsx) file.' };
  if (file.size > FILE_MAX_BYTES) return { ok: false, error: `That file is larger than ${FILE_MAX_BYTES / 1_000_000} MB.` };
  try {
    const bytes = await file.arrayBuffer();
    const text = format === 'csv' ? decodeText(bytes) : '';
    if (text === null) return { ok: false, error: CUT_FILE };
    const read = format === 'csv' ? readCsvFile(text, file.name) : await parseXlsx(bytes, sheet);
    return read.ok ? { ok: true, rows: read.rows, ...(read.workbook ? { workbook: read.workbook } : {}), ...(read.noValue ? { noValue: read.noValue, ...(read.blanks ? { blanks: read.blanks } : {}), note: `No value in ${cellNames(read.noValue)}, read as empty.` } : {}) } : { ok: false, error: `This file ${read.error}. ${read.fix}` };
  } catch {
    // A damaged workbook part, or a file changed or removed since it was chosen.
    return { ok: false, error: 'That file could not be read. Save it again as .xlsx or CSV.' };
  }
}

/** A question's cue values over the quiz cue's own: the unused answers empty, the pick and any
 *  audience result clear, so nothing of the cue's own question carries over. */
export function quizCueValues(base: Record<string, string>, fields: QuizFields, q: QuizQuestion): Record<string, string> {
  const values = { ...base, [fields.question]: q.question, [fields.correct]: q.correct };
  fields.answers.forEach((field, i) => { values[field] = q.answers[i] ?? ''; });
  if (fields.count) values[fields.count] = String(q.answers.length);
  for (const field of fields.clear) values[field] = '';
  return values;
}

/** An imported cue's timed end over that of the cue it was imported from: its Duration replaces the
 *  length and keeps what the cue does then, Out for a manual one. With no Duration that timing stays. */
export function sheetCueAuto(base: CueAuto | undefined, q: { duration?: number }): CueAuto | undefined {
  return q.duration === undefined ? base : { after: q.duration, then: base?.then ?? 'out' };
}

/** The fields an import would fill that the production binds to its data, which would air instead. */
export function boundQuizFields(fields: QuizFields, bound: Record<string, unknown> | undefined): string[] {
  if (!bound) return [];
  return [fields.question, ...fields.answers, fields.correct, ...(fields.count ? [fields.count] : [])].filter((f) => f in bound);
}
