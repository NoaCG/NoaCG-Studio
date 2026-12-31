// ONE CHOICE FROM A TABLE FOR SEVERAL GRAPHICS (docs/work-specs/dashboard-pages/list-rules.md): the rows a list
// has, which one its cues hold, which one is on air, what waits to be sent and what a press of Update asks first.
//
// It writes and sends nothing: choosing is the page's own write into the cues, and Update is one verb
// (./graphicVerbs.ts `updateTexts`). Which column fills which field is ./cueData.ts, the editor's own Load row.
//
// Runtime imports carry `.ts`, so scripts/list-button.test.mjs runs it in Node.

import type { DashboardButton } from '../model/dashboardPages';
import type { ShowDataset } from '../model/shows';
import { cueDataRows, datasetMatches, hasSideFields } from './cueData.ts';

type Values = Readonly<Record<string, string>>;

/** One cue as the page knows it now. */
export interface ListCue {
  id: string;
  label: string;
  graphic: string;
  fields: readonly { key: string; label: string }[];
  /** Fields that are never the list's to fill: connected ones, a live candidate's, a running vote's. */
  others: Readonly<Record<string, unknown>>;
  /** The fields that a press on air moves. */
  figures: ReadonlySet<string>;
  /** Its data is typed OGraf data, or this version cannot read it. */
  typed: boolean;
  /** As the operator sees it, typing included. */
  values: Values;
  /** Its graphic shows it now. */
  live: boolean;
  /** What its graphic was last sent, while it shows this cue; null where nobody knows. */
  aired: Values | null;
}

/** What this page last chose with one list: what each cue held, what it got, and what was on air then. */
export interface Choice {
  was: ReadonlyMap<string, Values>;
  wrote: ReadonlyMap<string, Values>;
  aired: ReadonlyMap<string, Values | null>;
}

/** A list's table, its cues that are still there, and its side. */
export type ListFacts = (b: Pick<DashboardButton, 'id' | 'target' | 'option' | 'cues'>) => readonly [table: ShowDataset | undefined, cues: readonly ListCue[], side: string | undefined];

export interface ListRow {
  id: string;
  name: string;
  /** What its next two columns hold. */
  more: string;
}

/** One cue whose text on air is not what it holds. */
export interface ListWait {
  graphic: string;
  cueId: string;
  label: string;
  texts: Values;
}

export interface ListState {
  /** The table's name, or why there is no list. */
  name: string;
  gone: boolean;
  /** What its button says of the choice. */
  chosen: { rows: ReadonlySet<string>; name: string; word: string };
  /** The rows that are on air, by their names. */
  air: ReadonlySet<string>;
  waits: readonly ListWait[];
  /** Null: nobody hears what is on air. */
  count: number | null;
  /** What a first press says instead of sending, or null. */
  question: string | null;
  /** Why a press would do nothing, or null. */
  refused: string | null;
  /** One cue only. */
  one: boolean;
}

export const TABLE_GONE = 'This table was removed';
export const CUES_GONE = 'Its cues were removed';
/** How many rows are drawn at once. */
export const ROWS_DRAWN = 200;

/** A cell that was never filled is an empty one. */
const cell = (values: Values, key: string) => values[key] ?? '';

/** Field to column, of what the table fills in this cue; empty where it fills nothing. */
function fillOf(table: ShowDataset, cue: Pick<ListCue, 'fields' | 'others' | 'typed'>, side: string | undefined): Record<string, string> {
  if (cue.typed) return {};
  const ids = { ...table, rows: [{ id: 'columns', values: Object.fromEntries(table.columns.map((c) => [c.key, c.key])) }] };
  const row = cueDataRows([...cue.fields], [ids]).find((r) => r.side === null || r.side === side);
  return Object.fromEntries(Object.entries(row?.values ?? {}).filter(([key]) => !(key in cue.others)));
}

interface Fill { cue: ListCue; fill: Record<string, string> }
interface Read {
  table: ShowDataset;
  fills: Fill[];
  /** The column that names a row: the first that fills a text in every cue, or else in one. */
  names: string | null;
}

function read(table: ShowDataset, cues: readonly ListCue[], side: string | undefined): Read {
  const fills = cues.map((cue) => ({ cue, fill: fillOf(table, cue, side) })).filter(({ fill }) => Object.keys(fill).length > 0);
  const names = (c: { key: string }) => ({ cue, fill }: Fill) => Object.entries(fill).some(([key, column]) => column === c.key && !cue.figures.has(key));
  const column = table.columns.find((c) => fills.length > 0 && fills.every(names(c))) ?? table.columns.find((c) => fills.some(names(c)));
  return { table, fills, names: column?.key ?? null };
}

/** The rows of a table by what one column holds. A table is a new one after every edit. */
const indexes = new WeakMap<ShowDataset, Map<string, Map<string, ShowDataset['rows']>>>();
function rowsWith(table: ShowDataset, column: string, text: string): ShowDataset['rows'] {
  let columns = indexes.get(table);
  if (!columns) indexes.set(table, (columns = new Map()));
  let index = columns.get(column);
  if (!index) {
    columns.set(column, (index = new Map()));
    for (const row of table.rows) {
      const at = cell(row.values, column);
      const same = index.get(at);
      if (same) same.push(row);
      else index.set(at, [row]);
    }
  }
  return index.get(text) ?? [];
}

/** The text that names a row in what a cue, or its graphic, holds. */
const nameIn = ({ names }: Read, { fill }: Fill, values: Values): string | null => {
  const key = names && Object.keys(fill).find((k) => fill[k] === names);
  return key ? cell(values, key) : null;
};
/** The rows these values are of: whole, or by the name alone. */
function rowsOf(r: Read, f: Fill, values: Values): { whole: ShowDataset['rows']; named: ShowDataset['rows'] } {
  const name = nameIn(r, f, values);
  const named = name === null || name.trim() === '' ? [] : rowsWith(r.table, r.names!, name);
  const from = name === null ? r.table.rows : rowsWith(r.table, r.names!, name);
  return { whole: from.filter((row) => Object.entries(f.fill).every(([key, column]) => cell(row.values, column) === cell(values, key))), named };
}

const shared = (lists: readonly ShowDataset['rows'][]): ShowDataset['rows'] => (lists[0] ?? []).filter((row) => lists.every((list) => list.includes(row)));

/** Whether this page chose what the cue holds now in the list's fields. */
const choseIt = (choice: Choice | undefined, { cue, fill }: Fill): boolean => {
  const wrote = choice?.wrote.get(cue.id);
  return !!wrote && Object.keys(fill).every((key) => key in wrote && wrote[key] === cell(cue.values, key));
};

const differing = ({ cue, fill }: Fill): string[] => Object.keys(fill).filter((key) => cell(cue.values, key) !== cell(cue.aired ?? {}, key));

/** The cue holds another row than its graphic shows (L2). A name put right by hand is the same row: nobody chose it
 *  here, no row has it, and the name on air is a row's. */
function staged(r: Read, f: Fill, choice: Choice | undefined): boolean {
  const { cue } = f;
  if (!cue.aired) return true;
  if (!differing(f).some((key) => !cue.figures.has(key))) return false;
  const [holds, airs] = [nameIn(r, f, cue.values), nameIn(r, f, cue.aired)];
  if (holds === null || airs === null || choseIt(choice, f)) return true;
  return rowsWith(r.table, r.names!, holds).length > 0 || rowsWith(r.table, r.names!, airs).length === 0;
}

/** The two names are two rows of the table, so a figure that differs is the other row's own. */
const twoRows = (r: Read, f: Fill): boolean => {
  const [holds, airs] = [nameIn(r, f, f.cue.values), nameIn(r, f, f.cue.aired ?? {})];
  return holds !== null && airs !== null && holds !== airs && rowsWith(r.table, r.names!, holds).length > 0 && rowsWith(r.table, r.names!, airs).length > 0;
};

/** What makes a press unsure (L4), in the words of the question; null where it goes at once. */
function doubt(r: Read, waiting: readonly Fill[], different: boolean, choice: Choice | undefined): string | null {
  if (different) return 'These hold different rows. Press again to send them as they are.';
  const unseen = waiting.find(({ cue }) => !cue.aired);
  if (unseen) return `This page has not seen what ${unseen.cue.label} shows. Press again to send it.`;
  for (const f of waiting) {
    const { cue } = f;
    const figure = differing(f).find((key) => cue.figures.has(key) && !(choseIt(choice, f) && cell(choice!.aired.get(cue.id) ?? {}, key) === cell(cue.aired!, key)));
    if (figure === undefined || twoRows(r, f)) continue;
    const label = cue.fields.find((d) => d.key === figure)?.label ?? figure;
    const [airs, holds] = [cell(cue.aired!, figure) || 'empty', cell(cue.values, figure) || 'empty'];
    return `${cue.label}: ${label} is ${airs} on air and ${holds} in the cue. Press again to send ${holds}.`;
  }
  return null;
}

/** What a list shows, and what a press of its Update would do. `known`: the page hears what is on air. */
export function listState(table: ShowDataset | undefined, cues: readonly ListCue[], side: string | undefined, known: boolean, choice: Choice | undefined): ListState {
  const nothing = { chosen: { rows: new Set<string>(), name: '', word: '' }, air: new Set<string>(), waits: [], count: 0, question: null, one: cues.length === 1 };
  if (!table) return { ...nothing, name: TABLE_GONE, gone: true, refused: TABLE_GONE };
  const r = read(table, cues, side);
  if (r.fills.length === 0) return { ...nothing, name: table.name, gone: true, chosen: { ...nothing.chosen, name: CUES_GONE }, refused: CUES_GONE };

  const held = r.fills.map((f) => rowsOf(r, f, f.cue.values));
  const whole = shared(held.map((h) => h.whole));
  // A cue without the name is of the named row, unless it holds just what another row has.
  const naming = r.fills.map((f) => nameIn(r, f, f.cue.values) !== null);
  const named = shared(held.flatMap((h, i) => (naming[i] ? [h.named] : h.whole.length ? [h.whole] : [])));
  const different = !whole.length && !named.length && held.some((h) => h.whole.length > 0 || h.named.length > 0);
  const rows = whole.length ? whole : named;
  const chosen = {
    rows: new Set(rows.map((row) => row.id)),
    name: rows.length ? nameOf(table, rows[0], r.names) : different ? 'Different rows' : 'Nothing chosen',
    word: rows.length && !whole.length ? 'Changed' : '',
  };

  const live = known ? r.fills.filter(({ cue }) => cue.live) : [];
  const says = live.filter((f) => f.cue.aired && nameIn(r, f, f.cue.aired) !== null);
  const air = new Set((says.length ? says : live).flatMap((f) => (f.cue.aired ? rowsOf(r, f, f.cue.aired)[says.length ? 'named' : 'whole'] : []).map((row) => row.id)));
  const waiting = live.filter((f) => !f.cue.aired || differing(f).length > 0);
  const waits = waiting.map((f): ListWait => {
    const keys = f.cue.aired ? differing(f) : Object.keys(f.fill);
    return { graphic: f.cue.graphic, cueId: f.cue.id, label: f.cue.label, texts: Object.fromEntries(keys.map((key) => [key, cell(f.cue.values, key)])) };
  });
  return {
    name: table.name,
    gone: false,
    chosen,
    air,
    waits,
    count: known ? waits.length : null,
    question: doubt(r, waiting, different, choice),
    refused: !known ? 'Cannot see what is on air.' : live.length === 0 ? 'None of these is on air.' : waits.length === 0 ? 'Nothing waits to be sent.' : null,
    one: r.fills.length === 1,
  };
}

/** The first of these columns that holds something, or its place in the table. */
const nameOf = (table: ShowDataset, row: ShowDataset['rows'][number], names: string | null): string =>
  (names ? cell(row.values, names) : '') || table.columns.map((c) => cell(row.values, c.key)).find((v) => v.trim() !== '') || `Row ${table.rows.indexOf(row) + 1}`;

/** The rows that hold `find` in any cell, in the table's order: `ROWS_DRAWN` of them, and how many more there are. */
export function listRows(table: ShowDataset, cues: readonly ListCue[], side: string | undefined, find: string): { rows: ListRow[]; more: number } {
  const { names } = read(table, cues, side);
  const words = find.trim().toLowerCase();
  const found = words ? table.rows.filter((row) => table.columns.some((c) => cell(row.values, c.key).toLowerCase().includes(words))) : table.rows;
  const beside = table.columns.filter((c) => c.key !== (names ?? table.columns[0]?.key)).slice(0, 2);
  return {
    rows: found.slice(0, ROWS_DRAWN).map((row) => ({ id: row.id, name: nameOf(table, row, names), more: beside.map((c) => cell(row.values, c.key)).filter(Boolean).join(' · ') })),
    more: Math.max(0, found.length - ROWS_DRAWN),
  };
}

/** What choosing a row writes, by cue; null when the row or every cue is gone. */
export function rowValues(table: ShowDataset | undefined, cues: readonly ListCue[], side: string | undefined, rowId: string): Map<string, Record<string, string>> | null {
  const row = table?.rows.find((x) => x.id === rowId);
  if (!table || !row) return null;
  const { fills } = read(table, cues, side);
  return fills.length ? new Map(fills.map(({ cue, fill }) => [cue.id, Object.fromEntries(Object.entries(fill).map(([key, column]) => [key, cell(row.values, column)]))])) : null;
}

/** What *Undo* puts back: what the cues held before the choice, where they still hold what it wrote. */
export function choiceBack(choice: Choice | undefined, cues: readonly Pick<ListCue, 'id' | 'values'>[]): Map<string, Record<string, string>> | null {
  const back = new Map<string, Record<string, string>>();
  for (const { id, values } of cues) {
    const [was, wrote] = [choice?.was.get(id), choice?.wrote.get(id)];
    if (!was || !wrote) continue;
    const put = Object.fromEntries(Object.keys(wrote).filter((key) => cell(values, key) === wrote[key] && cell(was, key) !== wrote[key]).map((key) => [key, cell(was, key)]));
    if (Object.keys(put).length) back.set(id, put);
  }
  return back.size ? back : null;
}

/** The fields of a cue that this list fills, while the cue holds another row than its graphic shows (L2). */
export function stagedFields(table: ShowDataset | undefined, cues: readonly ListCue[], side: string | undefined, cueId: string, choice: Choice | undefined): string[] {
  if (!table) return [];
  const r = read(table, cues, side);
  const f = r.fills.find((x) => x.cue.id === cueId);
  return f && staged(r, f, choice) ? Object.keys(f.fill) : [];
}

export interface ListOffer {
  table: string;
  name: string;
  option?: string;
  cues: string[];
}
/** Every table that fills a cue, once for each side of a two-sided graphic (L7). */
export function listOffers(tables: readonly ShowDataset[], cues: readonly ListCue[]): ListOffer[] {
  return tables.flatMap((table) => {
    const usable = cues.filter((cue) => !cue.typed && datasetMatches([...cue.fields], table));
    const sides = usable.some((cue) => hasSideFields([...cue.fields])) ? ['A', 'B'] : [undefined];
    return sides.flatMap((side) => {
      const fills = read(table, usable, side).fills.map(({ cue }) => cue.id);
      return fills.length ? [{ table: table.id, name: table.name, ...(side ? { option: side } : {}), cues: fills }] : [];
    });
  });
}
