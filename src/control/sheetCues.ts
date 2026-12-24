// ONE SPREADSHEET, ONE GRAPHIC'S CUES (issue #764): the import both the studio's rundown and the
// `noacg` command line run, so a file reads the same through either. A quiz board takes the quiz
// reader (./quizSheet.ts), any other graphic the title-matched one (./cueSheet.ts).
//
// Pure, so scripts/cue-sheet.test.mjs runs it in Node.

import { isImageAsset } from '../assets/assetUtils';
import type { FieldDescriptor } from '../model/fieldModel';
import type { SpxTemplate } from '../model/types';
import { cellError, cellValue, readCueSheet, sheetFields } from './cueSheet';
import { emptyAnswersHide, norm, quizCueValues, quizFields, readQuizSheet, readSheetFile, type QuizFields, type QuizSheet, type SheetFile } from './quizSheet';
import type { NoValueCell } from './sheetSource';

/** One cue a row makes: only the values the file sets, to lay over the cue or the graphic's defaults. */
export interface RowCue {
  label: string;
  values: Record<string, string>;
  /** Seconds on air, from a filled Duration cell. */
  duration?: number;
}

/** `note` names the cells that had no value and were left empty (./quizSheet.ts `readSheetFile`). */
export type GraphicSheet = { ok: true; cues: RowCue[]; ignored: string[]; note?: string } | { ok: false; error: string };

type SheetTemplate = Pick<SpxTemplate, 'fields' | 'foreign' | 'assets'> & { js?: string };

/** The file's rows as cues of this graphic, or the first thing wrong with it. */
export function readGraphicSheet(rows: readonly (readonly string[])[], template: SheetTemplate, noValue?: readonly NoValueCell[]): GraphicSheet {
  const fields = sheetFields(template);
  const images = template.assets.map((a) => a.path).filter(isImageAsset);
  const quiz = quizFields(template);
  if (quiz) {
    const board = { ...quiz, fewer: emptyAnswersHide(template.js ?? '', quiz) };
    const sheet = readQuizSheet(rows, board, noValue);
    return sheet.ok ? quizCues(rows, sheet, board, fields, images) : sheet;
  }
  if (!fields.length) return { ok: false, error: 'This graphic has no fields a file can fill.' };
  const sheet = readCueSheet(rows, fields, images);
  if (!sheet.ok) return sheet;
  return { ok: true, cues: sheet.cues.map(({ row: _row, ...cue }) => cue), ignored: sheet.ignored };
}

/** The questions as cues, with the board's OTHER fields (a round, a prize) filled by the columns
 *  the quiz reader left that carry their title, as a file does on any other graphic. */
function quizCues(
  rows: readonly (readonly string[])[],
  sheet: Extract<QuizSheet, { ok: true }>,
  quiz: QuizFields,
  fields: readonly FieldDescriptor[],
  images: readonly string[],
): GraphicSheet {
  const own = new Set([quiz.question, ...quiz.answers, quiz.correct, quiz.count, ...quiz.clear]);
  const head = sheet.ignored.length ? rows.find((r) => r.some((c) => c.trim() !== '')) ?? [] : [];
  const columns = head.flatMap((cell, at) => {
    const name = cell.trim();
    const named = sheet.ignored.includes(name) ? fields.filter((d) => !own.has(d.key) && norm(d.label) === norm(name)) : [];
    // Two fields of one title: a column cannot say which it fills, so it stays ignored.
    return named.length === 1 ? [{ name, at, field: named[0] }] : [];
  });
  const twice = columns.find((c, i) => columns.slice(0, i).some((other) => other.field === c.field));
  if (twice) return { ok: false, error: `The header row has ${twice.name} twice.` };

  const cues: RowCue[] = [];
  for (const [i, q] of sheet.questions.entries()) {
    const values = quizCueValues({}, quiz, q);
    for (const { name, at, field } of columns) {
      const cell = (rows[q.row - 1][at] ?? '').trim();
      const value = cellValue(field, cell, images);
      if (value === null) return { ok: false, error: cellError(q.row, name, cell) };
      if (value !== undefined) values[field.key] = value;
    }
    cues.push({ label: `${i + 1}. ${q.question}`, values, ...(q.duration === undefined ? {} : { duration: q.duration }) });
  }
  return { ok: true, cues, ignored: sheet.ignored.filter((name) => !columns.some((c) => c.name === name)) };
}

/** A sheet's answer with its file's note: a refused row may be refused because of such a cell. */
export function withNote(sheet: GraphicSheet, note: string | undefined): GraphicSheet {
  if (!note) return sheet;
  return sheet.ok ? { ...sheet, note } : { ...sheet, error: `${sheet.error} ${note}` };
}

/** The longest cue label a delivery takes (api/_lib/me/packageShape.ts PACKAGE_LIMITS.cueLabel). */
const DELIVERED_LABEL_MAX = 120;

/** Cut to fit, never through an emoji: the database refuses half a character. */
function shortLabel(label: string): string {
  if (label.length <= DELIVERED_LABEL_MAX) return label;
  return `${label.slice(0, DELIVERED_LABEL_MAX - 1).replace(/[\uD800-\uDBFF]$/, '').trimEnd()}…`;
}

/**
 * A file's cues for a delivery (`--rundown guests.csv` on `noacg save` and `noacg pack`). `timed`
 * says the caller sends each cue's Duration on: a command line tool from before that would drop
 * it, so a file that sets one is refused there rather than losing it.
 */
export async function deliveredSheetCues(template: Parameters<typeof readGraphicSheet>[1], file: SheetFile, timed = false): Promise<GraphicSheet> {
  const read = await readSheetFile(file);
  if (!read.ok) return read;
  const sheet = readGraphicSheet(read.rows, template, read.noValue);
  if (!sheet.ok) return withNote(sheet, read.note);
  if (!timed && sheet.cues.some((c) => c.duration !== undefined)) {
    return { ok: false, error: 'This version of the noacg tool cannot set Duration. Update it, or leave that column out.' };
  }
  return withNote({ ...sheet, cues: sheet.cues.map((c) => ({ ...c, label: shortLabel(c.label) })) }, read.note);
}
