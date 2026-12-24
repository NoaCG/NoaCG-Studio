// ONE SPREADSHEET, ONE GRAPHIC'S CUES (issue #764): the import both the studio's rundown and the
// `noacg` command line run, so a file reads the same through either. A quiz board takes the quiz
// reader (./quizSheet.ts), any other graphic the title-matched one (./cueSheet.ts).
//
// Pure, so scripts/cue-sheet.test.mjs runs it in Node.

import { isImageAsset } from '../assets/assetUtils';
import type { SpxTemplate } from '../model/types';
import { readCueSheet, sheetFields } from './cueSheet';
import { quizCueValues, quizFields, readQuizSheet, readSheetFile, type SheetFile } from './quizSheet';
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

/** The file's rows as cues of this graphic, or the first thing wrong with it. */
export function readGraphicSheet(rows: readonly (readonly string[])[], template: Pick<SpxTemplate, 'fields' | 'foreign' | 'assets'>, noValue?: readonly NoValueCell[]): GraphicSheet {
  const quiz = quizFields(template);
  if (quiz) {
    const sheet = readQuizSheet(rows, quiz, noValue);
    if (!sheet.ok) return sheet;
    return {
      ok: true,
      cues: sheet.questions.map((q, i) => ({ label: `${i + 1}. ${q.question}`, values: quizCueValues({}, quiz, q), ...(q.duration === undefined ? {} : { duration: q.duration }) })),
      ignored: sheet.ignored,
    };
  }
  const fields = sheetFields(template);
  if (!fields.length) return { ok: false, error: 'This graphic has no fields a file can fill.' };
  const sheet = readCueSheet(rows, fields, template.assets.map((a) => a.path).filter(isImageAsset));
  if (!sheet.ok) return sheet;
  return { ok: true, cues: sheet.cues.map(({ row: _row, ...cue }) => cue), ignored: sheet.ignored };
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
