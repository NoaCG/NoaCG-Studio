// THE SHEET MADE FOR ONE GRAPHIC, for the `noacg sheet` command: its rows, which cell each field
// follows, and, once somebody has filled it in, what every field would take from it. The studio's
// Connect data reads the same sheet with the same functions, so what the check says is what a
// production does with it.

import { fieldDescriptors } from './controlModel';
import { dataSheetRows, graphicListFormat, numberCells, scalarFields, starterRows } from './contentFormats';
import { readSheetFile, type SheetFile } from './quizSheet';
import { fieldValue, listLeaves, offeredValues, parseSheetLink, readSheet, sheetContent, sheetShapeFor, SHEET_TIMEOUT_MS, type Cell, type NoValueCell, type SheetShape } from './sheetSource';
import { xlsxFile } from './xlsxFile';
import { proposeMapping } from '../model/productionData';
import type { FieldDescriptor } from '../model/fieldModel';
import type { SpxTemplate } from '../model/types';

/** A field and the value of the sheet it follows: `leaf` is the end of a binding's path,
 *  "sheet.<name>.<leaf>". */
export interface SheetFollows {
  field: string;
  label: string;
  leaf: string;
}

export interface GraphicDataSheet {
  shape: SheetShape;
  rows: string[][];
  /** The cells of fields that take only a number (./xlsxFile.ts). */
  numbers: ReadonlySet<string>;
  follows: SheetFollows[];
  /** The titles of the fields the sheet does not carry: a picture, what stands beside a list, or a
   *  title that two fields have. */
  left: string[];
}

const PREFIX = 'sheet.s.';

/** What the rows give each field, matched by name as Connect data proposes it. */
function match(template: SpxTemplate, rows: string[][], noValue?: readonly NoValueCell[], blanks?: readonly Cell[]) {
  const graphic = { type: template.type, template };
  const fields = fieldDescriptors(template.fields).filter((d) => d.kind !== 'image');
  const shape = sheetShapeFor(graphic, rows, fields);
  const content = sheetContent(shape, rows, noValue, blanks, graphicListFormat(graphic)?.cells);
  const offered = offeredValues('s', shape, content, 'sheet', graphic);
  return { fields, shape, content, offered, mapping: proposeMapping(fields, offered, {}, () => false) };
}

/** The sheet to start from, holding the values the graphic has now. */
export function graphicDataSheet(template: SpxTemplate): GraphicDataSheet {
  const graphic = { type: template.type, template };
  const fields = fieldDescriptors(template.fields);
  const values = Object.fromEntries(template.fields.map((f) => [f.field, f.value ?? '']));
  const format = graphicListFormat(graphic);
  const rows = format ? starterRows(format, values) : dataSheetRows(scalarFields(graphic, fields), values);
  const numbers = format ? new Set<string>() : numberCells(scalarFields(graphic, fields));
  const shape = sheetShapeFor(graphic, rows, fields);
  const label = (key: string) => fields.find((d) => d.key === key)?.label ?? key;
  // A list with nothing in it yet offers nothing to match, so its fields are named by its shape.
  const follows = shape === 'values'
    ? match(template, rows).mapping.flatMap((m) => (m.path ? [{ field: m.fieldId, label: m.label, leaf: m.path.slice(PREFIX.length) }] : []))
    : listLeaves(shape, graphic).flatMap((l) => (l.field && fields.some((d) => d.key === l.field) ? [{ field: l.field, label: label(l.field), leaf: l.leaf }] : []));
  return { shape, rows, numbers, follows, left: fields.filter((d) => !follows.some((f) => f.field === d.key)).map((d) => d.label) };
}

export const graphicDataSheetFile = (template: SpxTemplate): Promise<Uint8Array> => {
  const { rows, numbers } = graphicDataSheet(template);
  return xlsxFile(rows, numbers);
};

export interface CheckedField extends SheetFollows {
  /** What the field would show, or null when it would keep what it has. */
  value: string | null;
  /** Why it would keep it. */
  problem?: string;
}

export type CheckedSheet =
  | { ok: true; shape: SheetShape; fields: CheckedField[]; missing: string[]; problems: string[]; workbook?: { sheets: string[]; sheet: string } }
  | { ok: false; error: string };

const isLink = (from: string | SheetFile): from is string => typeof from === 'string';

/** Read a filled-in sheet, a Google Sheet's link or a file, and say what every field takes from it.
 *  `missing` are fields that a sheet for this graphic would carry and this one does not. In a workbook
 *  with several sheets `tab` names the one to read; without it, the first that gives a graphic of keyed
 *  values the most is read, and a list the first one. The answer names it (`workbook`). */
export async function checkGraphicSheet(template: SpxTemplate, from: string | SheetFile, tab?: string): Promise<CheckedSheet> {
  let rows: string[][];
  let noValue: NoValueCell[] | undefined;
  let blanks: Cell[] | undefined;
  let workbook: { sheets: string[]; sheet: string } | undefined;
  if (isLink(from)) {
    const read = parseSheetLink(from);
    if ('error' in read) return { ok: false, error: read.error };
    const sheet = await readSheet((url, init) => fetch(url, init), read.link, AbortSignal.timeout(SHEET_TIMEOUT_MS));
    if (!sheet.ok) return { ok: false, error: `${sheet.error}. ${sheet.fix}` };
    ({ rows, noValue, blanks } = sheet);
  } else {
    let file = await readSheetFile(from, tab ?? null);
    if (!file.ok) return file;
    const gives = (read: { rows: string[][]; noValue?: NoValueCell[]; blanks?: Cell[] }) => {
      const { shape, mapping } = match(template, read.rows, read.noValue, read.blanks);
      return shape === 'values' ? mapping.filter((m) => m.path).length : 0;
    };
    if (tab === undefined && file.workbook) {
      let most = gives(file);
      for (const name of file.workbook.sheets.slice(1)) {
        const other = await readSheetFile(from, name);
        const count = other.ok ? gives(other) : 0;
        if (other.ok && count > most) [file, most] = [other, count];
      }
    }
    ({ rows, noValue, blanks, workbook } = file);
  }
  const { fields, shape, content, offered, mapping } = match(template, rows, noValue, blanks);
  const byKey = new Map<string, FieldDescriptor>(fields.map((d) => [d.key, d]));
  const followed = mapping.flatMap((m): CheckedField[] => {
    if (!m.path) return [];
    const text = offered.find((o) => o.path === m.path)!.sample;
    const value = fieldValue(byKey.get(m.fieldId)!, text);
    const field = { field: m.fieldId, label: m.label, leaf: m.path.slice(PREFIX.length) };
    if (value !== null) return [{ ...field, value }];
    const options = byKey.get(m.fieldId)!.options?.map((o) => o.value);
    return [{ ...field, value, problem: `it cannot hold "${text}"${options ? `; it takes ${options.join(', ')}` : ''}` }];
  });
  // Counted from the graphic, never from what matches: a title no sheet can give back is missing too.
  const sheet = graphicDataSheet(template);
  const expected = sheet.shape === 'values' ? scalarFields({ type: template.type, template }, fields).map((d) => ({ field: d.key, label: d.label })) : sheet.follows;
  return { ok: true, shape, fields: followed, missing: expected.filter((e) => !followed.some((f) => f.field === e.field)).map((e) => e.label), problems: content.problems, ...(workbook ? { workbook } : {}) };
}
