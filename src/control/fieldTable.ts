// ROWS AND COLUMNS FROM THE NAMES OF A GRAPHIC'S FIELDS, read and never authored.
//
// A bracket of eight players has a name, a race and a score for each: 26 boxes in one long column.
// Their titles already say the table: "Quarter-final 1, upper player: name" is a section, a row
// and a column. Every operator surface and the spreadsheet made for a graphic read it here.
//
// People and agents word titles differently, so the last word is a column as well as what follows a
// colon ("Player 1 score" and "Player 1: score"). A wrong table is worse than none, so what only the
// last word says has to be borne out: by numbered rows, by a colon elsewhere, or by a table without a
// hole. It takes three rows and two columns that share rows. Two teams side by side are not this:
// ./cueFieldGroups.ts bands those.
//
// PURE, no imports that run: Node (scripts/field-table.test.mjs) and the CLI's bridge read it.

import type { FieldDescriptor } from '../model/fieldModel';

/** A title is at most this long to be read, so no value of an imported design's can be slow to. */
const MAX_TITLE = 200;
const MIN_ROWS = 3;
const MIN_COLUMNS = 2;

export interface FieldTableRow {
  /** What the row's title says before its last comma ("Quarter-final 1"), or null. */
  section: string | null;
  title: string;
  /** What all of the row's titles say in brackets at their end ("winner of quarter-final 1"), or null. */
  note: string | null;
  /** The field of each column, in the columns' order; null where the row has none. */
  cells: (string | null)[];
}

export interface FieldTable {
  columns: string[];
  rows: FieldTableRow[];
  /** The fields shown on their own before and after the table, in the template's order. */
  before: string[];
  after: string[];
}

type Titled = Pick<FieldDescriptor, 'key' | 'label' | 'kind'>;

/** A value of several lines or a picture does not fit a cell. */
const CELL_KINDS: readonly FieldDescriptor['kind'][] = ['text', 'number', 'select', 'toggle', 'color'];

interface Read {
  key: string;
  head: string;
  column: string;
  note: string | null;
  sure: boolean;
}

/** Only where it is the same letter still: "ß" and "ı" have no capital that reads back. */
const upper = (text: string): string => {
  const capital = text.charAt(0).toUpperCase();
  return capital.toLowerCase() === text.charAt(0) ? capital + text.slice(1) : text;
};

function readTitle({ key, label }: Titled): Read | null {
  let title = label.trim().replace(/\s+/g, ' ');
  if (title.length > MAX_TITLE) return null;
  let note: string | null = null;
  const open = title.endsWith(')') ? title.lastIndexOf(' (') : -1;
  if (open > 0) {
    note = title.slice(open + 2, -1).trim() || null;
    title = title.slice(0, open).trim();
  }
  const at = Math.max(title.lastIndexOf(': '), title.lastIndexOf(' - '), title.lastIndexOf(' \u2013 '), title.lastIndexOf(' \u2014 '));
  if (at > 0) {
    const column = title.slice(title[at] === ':' ? at + 2 : at + 3).trim();
    return column ? { key, head: title.slice(0, at).trim(), column, note, sure: true } : null;
  }
  const last = title.lastIndexOf(' ');
  const column = title.slice(last + 1);
  // "Team A" and "Player 1" name a row, not a column.
  if (last <= 0 || !/^\p{L}{2,}$/u.test(column)) return null;
  return { key, head: title.slice(0, last), column, note, sure: false };
}

const id = (text: string): string => text.toLowerCase();

/** The largest set of these titles whose columns share rows, or null: a "best of" for each round
 *  stands beside the players' table, not in it. */
function largest(reads: readonly Read[]): Read[] | null {
  const headsOf = new Map<string, Set<string>>();
  for (const r of reads) headsOf.set(id(r.column), (headsOf.get(id(r.column)) ?? new Set()).add(id(r.head)));
  let left = [...headsOf].filter(([, heads]) => heads.size >= MIN_ROWS);
  let best: Read[] | null = null;
  while (left.length > 0) {
    const columns = new Set([left[0][0]]);
    const heads = new Set(left[0][1]);
    for (let grew = true; grew; ) {
      grew = false;
      for (const [column, its] of left) {
        if (columns.has(column) || ![...its].some((h) => heads.has(h))) continue;
        columns.add(column);
        its.forEach((h) => heads.add(h));
        grew = true;
      }
    }
    left = left.filter(([column]) => !columns.has(column));
    const found = reads.filter((r) => columns.has(id(r.column)));
    if (columns.size >= MIN_COLUMNS && found.length > (best?.length ?? 0)) best = found;
  }
  return best;
}

const count = (reads: readonly Read[], of: (r: Read) => string): number => new Set(reads.map(of).map(id)).size;

/** The table these fields make, or null when their titles do not say one. */
export function fieldTable(fields: readonly Titled[]): FieldTable | null {
  const all = fields.filter((f) => CELL_KINDS.includes(f.kind)).map(readTitle).filter((r) => r !== null);
  const borne = new Set(all.filter((r) => r.sure || /\d/.test(r.head)).map((r) => id(r.column)));
  const whole = largest(all);
  const kept = largest(all.filter((r) => borne.has(id(r.column)))) ?? (whole && whole.length === count(whole, (r) => r.head) * count(whole, (r) => r.column) ? whole : null);
  if (!kept) return null;

  const columns = new Map<string, string>();
  for (const r of kept) if (!columns.has(id(r.column))) columns.set(id(r.column), upper(r.column));
  const order = [...columns.keys()];
  const rows = new Map<string, FieldTableRow>();
  for (const r of kept) {
    const comma = r.head.lastIndexOf(', ');
    const row = rows.get(id(r.head)) ?? {
      section: comma > 0 ? r.head.slice(0, comma).trim() : null,
      title: upper(comma > 0 ? r.head.slice(comma + 2).trim() : r.head),
      note: r.note,
      cells: order.map(() => null),
    };
    const at = order.indexOf(id(r.column));
    // Two fields for one cell: the titles do not say which is which.
    if (row.cells[at] !== null) return null;
    row.cells[at] = r.key;
    if (row.note !== r.note) row.note = null;
    rows.set(id(r.head), row);
  }

  const inTable = new Set(kept.map((r) => r.key));
  const first = fields.findIndex((f) => inTable.has(f.key));
  const alone = fields.map((f, i) => ({ key: f.key, i })).filter((f) => !inTable.has(f.key));
  return {
    columns: [...columns.values()],
    rows: [...rows.values()],
    before: alone.filter((f) => f.i < first).map((f) => f.key),
    after: alone.filter((f) => f.i > first).map((f) => f.key),
  };
}

/** The fields in a table's cells. */
export const tableCells = (table: Pick<FieldTable, 'rows'>) => table.rows.flatMap((row) => row.cells);

/** What "Clear all" gives the cells of a table: a name goes empty, a score to nought, a switch off,
 *  and a choice to its own none. What has no empty value, a colour or a choice between races, stays.
 *  So does a cell that a button of the graphic sends as it stands: that press goes on air without an
 *  Update, and only an Update may put an emptied cell there. And so does a clock: it is set and run,
 *  not filled in. */
export function clearedCells(
  fields: readonly Pick<FieldDescriptor, 'key' | 'kind' | 'min' | 'max' | 'options'>[],
  keys: readonly (string | null)[],
  buttons: readonly { payload?: readonly string[] }[],
  clocks: readonly string[] = [],
): Record<string, string> {
  const cells = new Set(keys);
  const kept = new Set([...clocks, ...buttons.flatMap((b) => b.payload ?? [])]);
  const cleared: Record<string, string> = {};
  for (const f of fields) {
    if (!cells.has(f.key) || kept.has(f.key)) continue;
    if (f.kind === 'text' || f.kind === 'lines') cleared[f.key] = '';
    else if (f.kind === 'number') cleared[f.key] = String(Math.min(f.max ?? Infinity, Math.max(f.min ?? -Infinity, 0)));
    else if (f.kind === 'toggle') cleared[f.key] = '0';
    else if (f.kind === 'select') {
      const none = f.options?.find((o) => o.value === '' || o.value.toLowerCase() === 'none');
      if (none) cleared[f.key] = none.value;
    }
  }
  return cleared;
}

/** What Clear all took away and nobody has written in since, for each cue: what its Undo brings back.
 *  A cell written in, typed or by a button, is that writer's, also when they wrote the nought it was
 *  emptied to. */
export function clearedStore() {
  const cues = new Map<string, Record<string, string>>();
  return {
    of: (cueId: string): Readonly<Record<string, string>> => cues.get(cueId) ?? {},
    cleared: (cueId: string, was: Record<string, string>) => void cues.set(cueId, { ...cues.get(cueId), ...was }),
    wrote: (cueId: string, keys: Iterable<string>) => {
      const was = cues.get(cueId);
      if (was) for (const key of keys) delete was[key];
    },
  };
}
export type ClearedStore = ReturnType<typeof clearedStore>;
