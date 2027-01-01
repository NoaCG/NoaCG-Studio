// A FILE BROUGHT IN AGAIN REPLACES ITS TABLE (#5421). The table keeps its identity, so lists, cues and "load next
// row" go on with it. What goes, changes and is new is counted first, because nobody can tell a cell typed in
// NoaCG from one that came from a file. The rules are in the issue.
//
// Pure: scripts/table-replace.test.mjs runs it in Node.

import type { DatasetColumn, DatasetRow, ShowDataset } from './shows';

export interface TableFile { header: string[]; rows: string[][] }

/** What replacing a table would do. */
export interface TableReplace {
  next: ShowDataset;
  /** The rows that the file does not have, by their first cell, empty ones too. */
  gone: string[];
  changed: number;
  added: number;
  /** The names of the columns that the file does not have. */
  columns: string[];
  /** The rows that stay are in another order. */
  moved: boolean;
  /** The file holds just what the table does. */
  same: boolean;
}

const plain = (text: string) => text.trim().toLowerCase();

/** The tables a file can be a newer version of. A second download is called "artists (1)". */
export function tablesNamed(tables: readonly ShowDataset[], name: string): ShowDataset[] {
  const names = new Set([name, name.replace(/\s*\(\d+\)\s*$/, '')].map(plain));
  return tables.filter((table) => names.has(plain(table.name)));
}

/** Pairs by name, the first with the first and the second with the second, so that two of one name are two. */
function pairs<A, B>(from: readonly A[], nameA: (a: A) => string, to: readonly B[], nameB: (b: B) => string): Map<B, A> {
  const left = new Map<string, A[]>();
  for (const a of from) left.set(nameA(a), [...(left.get(nameA(a)) ?? []), a]);
  const out = new Map<B, A>();
  for (const b of to) {
    const a = left.get(nameB(b))?.shift();
    if (a !== undefined) out.set(b, a);
  }
  return out;
}

const cell = (row: DatasetRow, key: string) => row.values[key] ?? '';

/** `mint` makes the identity of a new row. */
export function planReplace(table: ShowDataset, file: TableFile, mint: () => string): TableReplace {
  const heads = file.header.map((label, at) => ({ label: label.trim(), at })).filter(({ label }) => label !== '');
  const known = pairs(table.columns, (c) => plain(c.label), heads, (h) => plain(h.label));
  let free = table.columns.reduce((max, c) => Math.max(max, Number(c.key.slice(1)) + 1 || 0), table.nextColumn ?? 0);
  const cols = heads.map((h) => ({ at: h.at, key: known.get(h)?.key ?? `c${free++}`, label: h.label }));
  const columns: DatasetColumn[] = cols.map(({ key, label }) => ({ key, label }));
  const has = new Set(columns.map((c) => c.key));
  const shared = table.columns.filter((c) => has.has(c.key));
  // A row is known by its first column, or by the first one that both have.
  const first = shared[0];
  const at = cols.find((c) => c.key === first?.key)?.at;
  const was = new Map<string[], DatasetRow>();
  if (first) {
    const places = shared.map((c) => ({ key: c.key, at: cols.find((h) => h.key === c.key)!.at }));
    // Of two rows with one name, the one that is just the same is paired first.
    for (const [cells, row] of pairs(table.rows, (r) => JSON.stringify(places.map((p) => cell(r, p.key))), file.rows, (cells) => JSON.stringify(places.map((p) => cells[p.at] ?? '')))) was.set(cells, row);
    const taken = new Set(was.values());
    for (const [cells, row] of pairs(table.rows.filter((r) => !taken.has(r)), (r) => cell(r, first.key).trim(), file.rows.filter((cells) => !was.has(cells)), (cells) => (cells[at!] ?? '').trim())) was.set(cells, row);
  }
  const rows: DatasetRow[] = file.rows.map((cells) => ({ id: was.get(cells)?.id ?? mint(), values: Object.fromEntries(cols.map((c) => [c.key, cells[c.at] ?? ''])) }));
  const kept = new Map([...was.values()].map((row) => [row.id, row]));
  const filled = (row: DatasetRow) => Object.values(row.values).some((v) => v.trim() !== '');
  const gone = table.rows.filter((row) => !kept.has(row.id) && filled(row)).map((row) => (table.columns[0] ? cell(row, table.columns[0].key).trim() : ''));
  const changed = rows.filter((row) => kept.has(row.id) && shared.some((c) => cell(row, c.key) !== cell(kept.get(row.id)!, c.key))).length;
  const added = file.rows.length - was.size;
  const left = table.columns.filter((c) => !has.has(c.key)).map((c) => c.label);
  const stay = rows.filter((row) => kept.has(row.id)).map((row) => row.id);
  const moved = JSON.stringify(stay) !== JSON.stringify(table.rows.filter((row) => kept.has(row.id)).map((row) => row.id));
  return {
    // With no rows there is one to type into, as in a first import.
    next: { ...table, columns, rows: rows.length > 0 ? rows : [{ id: mint(), values: {} }], nextColumn: free },
    gone, changed, added, columns: left, moved,
    same: !moved && gone.length + changed + added + left.length === 0 && JSON.stringify(columns) === JSON.stringify(table.columns),
  };
}

const rowsOf = (n: number) => `${n} row${n === 1 ? '' : 's'}`;
const some = (names: readonly string[]) => {
  const said = names.filter(Boolean).slice(0, 3);
  return said.length === 0 ? '' : ` (${said.join(', ')}${names.length > said.length ? ', …' : ''})`;
};

/** The question, in words. `fills`: the field titles that a column of this name fills in the show's graphics. */
export function replaceWords(table: ShowDataset, { next, gone, changed, added, columns, moved }: TableReplace, file: TableFile, fills: (column: string) => readonly string[]): string {
  const more = next.columns.filter((c) => !table.columns.some((was) => was.key === c.key)).length;
  const counts = [gone.length && `${rowsOf(gone.length)} removed${some(gone)}`, changed && `${changed} changed`, added && `${added} new`, more && `${more} new column${more === 1 ? '' : 's'}`].filter(Boolean);
  const lost = columns.map((name) => {
    if (next.columns.some((c) => plain(c.label) === plain(name))) return ` The file has fewer columns called “${name}”, so one is removed.`;
    const into = fills(name);
    return ` The file has no column “${name}”${into.length ? `, which fills ${into.join(', ')}` : ''}, so it is removed.`;
  });
  const what = counts.length ? counts.join(', ') : `The same rows${moved ? ' in another order' : ''}`;
  return `Replace “${table.name}” (${rowsOf(table.rows.length)}) with the file (${rowsOf(file.rows.length)})? ${what}.${lost.join('')}`;
}

/** The old table back. Column keys used since are not used again. */
export const putBack = (was: ShowDataset, now: ShowDataset): ShowDataset => ({ ...was, nextColumn: now.nextColumn });
