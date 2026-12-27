// A GRAPHIC'S VALUES AS A TABLE IN A SPREADSHEET, written and read back.
//
//   NoaCG table                      | Name   | Race | Score
//   Quarter-final 1, upper player    | Serral | Zerg | 0
//
//   NoaCG values                     | Value
//   Title                            | Playoffs
//
// The rows and columns are the ones the operator's boxes are laid out in (./fieldTable.ts). A graphic
// without them keeps the data template, Field ID, Label and Value (./contentFormats.ts). The words in
// the first cell of a block are what makes a tab this and not a plain list of names and values, so no
// sheet from before it reads otherwise. Under them everything goes by name: rows and columns may be
// moved, and ones of the user's own are left alone.
//
// PURE: Node, the server tick and the CLI's bridge read it.

import type { FieldDescriptor } from '../model/fieldModel';
import { fieldTable, type FieldTableRow } from './fieldTable.js';

const TABLE = 'NoaCG table';
const VALUES = 'NoaCG values';
const words = (text: string): string => text.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
const isHead = (cell: string | undefined): boolean => [TABLE, VALUES].some((head) => words(cell ?? '') === words(head));

/** One value of such a tab: its key as a binding names it (`values.<key>`), its title, its cell. */
export interface TableCell {
  key: string;
  label: string;
  row: number;
  col: number;
}

/** The title a cell stands for, in the order a field's own title has it: row, column, note. */
function cellTitle(row: string, column: string): string {
  const open = row.trimEnd().endsWith(')') ? row.lastIndexOf(' (') : -1;
  return open > 0 ? `${row.slice(0, open).trim()} ${column.trim()} ${row.slice(open + 1).trim()}` : `${row.trim()} ${column.trim()}`;
}

/** Whether a tab's first filled row opens a block of this kind. */
export const isTableSheet = (rows: readonly (readonly string[])[]): boolean => isHead(rows.find((r) => r.some((c) => c.trim() !== ''))?.[0]);

/** Every cell of the tab's blocks that a field could follow, in the tab's order. */
export function tableCells(rows: readonly (readonly string[])[]): TableCell[] {
  const out: TableCell[] = [];
  let head: readonly string[] | null = null;
  rows.forEach((cells, row) => {
    const name = cells[0] ?? '';
    if (isHead(name)) {
      head = cells;
      return;
    }
    if (!head) return;
    if (words(name) === '') {
      // A row without a name that says the headings again opened a block of its own, and its first
      // cell was lost. Read on, its rows would go under the headings of the block above.
      const headings = head.slice(1).map(words).filter(Boolean);
      if (cells.slice(1).some((c) => headings.includes(words(c)))) head = null;
      return;
    }
    const single = words(head[0]) === words(VALUES);
    const last = single ? 1 : head.length - 1;
    for (let col = 1; col <= last; col += 1) {
      if (!single && words(head[col] ?? '') === '') continue;
      const label = single ? name.trim() : cellTitle(name, head[col]);
      const key = words(label);
      // A path's step of digits only would index a list (model/productionData.ts `getPath`).
      if (key !== '' && !/^\d+$/.test(key)) out.push({ key, label, row, col });
    }
  });
  return out;
}

const rowName = (row: FieldTableRow): string => `${row.section ? `${row.section}, ` : ''}${row.title}${row.note ? ` (${row.note})` : ''}`;

/** The tab for these fields with their present values, and the cell's key each of them follows; null
 *  when their titles make no table. */
export function tableSheet(fields: readonly FieldDescriptor[], values: Record<string, string>): { rows: string[][]; keys: Record<string, string> } | null {
  const table = fieldTable(fields);
  if (!table) return null;
  const byKey = new Map(fields.map((f) => [f.key, f]));
  const value = (key: string) => values[key] ?? String(byKey.get(key)!.defaultValue ?? '');
  const alone = [...table.before, ...table.after];
  const rows = [
    [TABLE, ...table.columns],
    ...table.rows.map((r) => [rowName(r), ...r.cells.map((key) => (key ? value(key) : ''))]),
    ...(alone.length ? [[], [VALUES, 'Value'], ...alone.map((key) => [byKey.get(key)!.label, value(key)])] : []),
  ];
  const at = new Map<string, string>();
  table.rows.forEach((r, i) => r.cells.forEach((key, c) => key && at.set(`${i + 1}:${c + 1}`, key)));
  alone.forEach((key, i) => at.set(`${table.rows.length + 3 + i}:1`, key));
  const keys: Record<string, string> = {};
  const taken = new Set<string>();
  for (const cell of tableCells(rows)) {
    const field = at.get(`${cell.row}:${cell.col}`);
    if (!field) continue;
    // Two fields of one title could not be told apart when the tab is read, and a title that a cell
    // does not give back (a remark on one column only) would not find its field.
    if (taken.has(cell.key) || words(byKey.get(field)!.label) !== cell.key) return null;
    taken.add(cell.key);
    keys[field] = cell.key;
  }
  return Object.keys(keys).length === fields.length ? { rows, keys } : null;
}
