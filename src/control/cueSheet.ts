// CUES FROM A SPREADSHEET (issue #764, docs/RUNDOWN_AUTOMATION_PLAN.md item 6): one file with a row
// per guest, name or headline becomes one rundown cue per row on the graphic it was imported from.
// A quiz board has its own reader (./quizSheet.ts), which knows what a correct question is.
//
// The first row names the columns, and a column fills the field with the same TITLE, the rule the
// Data workspace uses. A field no column names keeps the value of the cue the file was imported
// from. All or nothing: the first row that does not fit refuses the whole file with its number.
//
// Pure, so scripts/cue-sheet.test.mjs runs it in Node.

import type { SpxTemplate } from '../model/types';
import type { FieldDescriptor } from '../model/fieldModel';
import { parseHex } from '../assets/paletteExtract';
import { fieldDescriptors } from './controlModel';
import { durationError, durationSeconds, norm, SHEET_MAX_ROWS } from './quizSheet';
import { fieldValue } from './sheetSource';

/** The fields a file can fill: what the operator edits in the cue. An imported OGraf package plays
 *  typed data, not field values, so it has none. */
export function sheetFields(template: Pick<SpxTemplate, 'fields' | 'foreign'>): FieldDescriptor[] {
  return template.foreign ? [] : fieldDescriptors(template.fields);
}

/** One cue as read from the file. */
export interface SheetCue {
  /** The spreadsheet row it came from, as the spreadsheet numbers it. */
  row: number;
  label: string;
  /** Field id to value, for the columns the file has. */
  values: Record<string, string>;
  /** Seconds on air, from a filled Duration cell. */
  duration?: number;
}

export type CueSheet =
  | { ok: true; cues: SheetCue[]; ignored: string[]; /** The fields the file fills. */ filled: string[] }
  | { ok: false; error: string };

/** A cell as its field holds it, or null when it cannot. Undefined leaves the cue's own value: a
 *  colour, a choice and a switch have no empty form. An empty text, number or picture is empty, so
 *  a guest with no title never wears the title of the cue the file was imported from. */
function cellValue(d: FieldDescriptor, cell: string, images: readonly string[]): string | null | undefined {
  if (cell === '') return d.kind === 'color' || d.kind === 'select' || d.kind === 'toggle' ? undefined : '';
  if (d.kind === 'text') return cell.replace(/\s*[\r\n]+\s*/g, ' ');
  // A choice may be written as the operator reads it.
  if (d.kind === 'select') return fieldValue(d, cell) ?? d.options?.find((o) => norm(o.label) === norm(cell))?.value ?? null;
  // The hex the colour control writes, # or not: any other text would paint nothing.
  if (d.kind === 'color') return parseHex(cell) ? `#${cell.replace('#', '')}` : null;
  // A picture the graphic does not have would air as a gap, and a file name two pictures share is a guess.
  if (d.kind === 'image') {
    if (/^https?:\/\//i.test(cell) || images.includes(cell)) return cell;
    const named = images.filter((path) => path.split('/').pop() === cell);
    return named.length === 1 ? named[0] : null;
  }
  return fieldValue(d, cell);
}

/**
 * Read a table of cells into cues for a graphic, or refuse it with the first wrong row.
 *
 * A Duration column sets a cue's seconds on air, unless the graphic has a field of that title. Any
 * other column that names no field is ignored and reported. A cue is labelled with its first filled
 * text cell. `rows[i]` is spreadsheet row i + 1; blank rows are skipped and keep the numbering.
 */
export function readCueSheet(rows: readonly (readonly string[])[], fields: readonly FieldDescriptor[], images: readonly string[] = []): CueSheet {
  const [head, ...body] = rows.map((cells, i) => ({ row: i + 1, cells: cells.map((c) => c.trim()) })).filter((r) => r.cells.some((c) => c !== ''));
  if (!head) return { ok: false, error: 'That file has no rows.' };
  const columns = head.cells.map((name) => ({ name, fields: name ? fields.filter((d) => norm(d.label) === norm(name)) : [] }));
  const matched = columns.filter((c) => c.fields.length);
  if (!matched.length) {
    const names = [...new Set(fields.map((d) => d.label))];
    return { ok: false, error: `The first row must name columns after this graphic's fields: ${names.slice(0, 6).join(', ')}${names.length > 6 ? ' and more' : ''}.` };
  }
  // Filling both would air one text twice.
  const shared = matched.find((c) => c.fields.length > 1);
  if (shared) return { ok: false, error: `This graphic has ${shared.fields.length} fields named ${shared.fields[0].label}, so a column cannot fill just one. Rename them first.` };
  const isDuration = (c: (typeof columns)[number]) => !c.fields.length && norm(c.name) === 'duration';
  const used = columns.filter((c) => c.fields.length || isDuration(c));
  // Two columns for one field would leave one of them unread, silently.
  const twice = used.find((c, i) => used.slice(0, i).some((other) => norm(other.name) === norm(c.name)));
  if (twice) return { ok: false, error: `The header row has ${twice.name} twice.` };
  if (!body.length) return { ok: false, error: 'That file has no rows under its header.' };
  if (body.length > SHEET_MAX_ROWS) return { ok: false, error: `That file has ${body.length} rows. Import at most ${SHEET_MAX_ROWS} at a time.` };

  const cues: SheetCue[] = [];
  for (const { row, cells } of body) {
    const values: Record<string, string> = {};
    let label = '', first = '', duration: number | undefined;
    for (const [i, column] of columns.entries()) {
      const cell = cells[i] ?? '';
      if (isDuration(column) && cell) {
        const seconds = durationSeconds(cell);
        if (seconds === null) return { ok: false, error: durationError(row) };
        duration = seconds;
      }
      for (const d of column.fields) {
        const value = cellValue(d, cell, images);
        if (value === null) return { ok: false, error: `Row ${row}: ${column.name} cannot be "${cell}".` };
        if (value !== undefined) values[d.key] = value;
        first ||= cell;
        if (d.kind === 'text' || d.kind === 'lines') label ||= cell;
      }
    }
    // Only columns the graphic does not have: a cue of it would show nothing from this row.
    if (!first) return { ok: false, error: `Row ${row} has nothing for this graphic.` };
    cues.push({ row, label: (label || first).split(/[\r\n]/)[0], values, ...(duration === undefined ? {} : { duration }) });
  }
  return {
    ok: true,
    cues,
    ignored: columns.filter((c) => c.name && !used.includes(c)).map((c) => c.name),
    filled: matched.flatMap((c) => c.fields.map((d) => d.key)),
  };
}
