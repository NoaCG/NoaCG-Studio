// A GOOGLE SHEET AS A SOURCE: its link, its CSV, what its rows write into the production tree,
// and the one browser reader that follows it (docs/work-specs/sheet-data-flow/spec.md, "While the
// show runs"; docs/work-specs/data-sources/spec.md, phase C1b).
//
// The reader stores the sheet id and tab and builds the export address itself, so a pasted link
// is never fetched as given. The export answers a browser from any origin and needs only "Anyone
// with the link can view" (measured 2026-10-16); "Publish to the web" CSV is the documented
// fallback and is accepted too.
//
// Its cadence is measured, not chosen: an edit shows in the export within 441 to 1,011 ms
// (docs/work-specs/data-sources/evidence/sheet-latency.md, 20 edits) and an hour of 5-second reads
// met no refusal, slowest read 855 ms (evidence/sheet-endurance.md). So the browser reads every
// 5 s with a 10 s timeout, an edit reaches the graphic in about 5.9 s at worst, and three missed
// reads (15 s) mark the data stale.
//
// What a read writes. Rows go through the graphic's own format adapter (./contentFormats.ts) into
// strings under the source's own prefix, `sheet.<id>.lines` (`.rows` and `.headers` for
// standings) or `sheet.<id>.values.<key>` for Name/Value and `Field ID,Label,Value` rows. Only
// paths a field is connected to are written, and only those whose text differs from what this
// reader last wrote: the diff is against the reader's own snapshot, never against the tree, so an
// operator's ± on a connected value holds until that cell changes (sheet D4), and Resume after a
// Pause writes only cells that changed while paused. A failed read writes nothing; a valid list
// read with no rows writes "" (it clears the field on air); a missing keyed row writes nothing
// and says so. A graphic whose name changes while a cell of it is broken takes nothing of the read
// (./wholeGraphic.ts).
//
// One active reader per source: a lease in this browser's storage, renewed with every read. A
// second tab shows the owner's status and does not read. An answer that arrives after the lease
// moved, after Disconnect or after the reader stopped writes nothing.
//
// A source can also feed message candidates (`inbox`). That consumer receives rows and has no
// writer: nothing it is handed can reach the tree or the command log.
//
// Pure and Node-importable (production-page spec §5.2): every door arrives through `io`, so
// scripts/sheet-source.test.mjs drives it with a fake clock, fetch and storage.

import { fillList, STARTER_HEADERS, graphicListFormat, valueFor, type FilledRow, type GraphicShape, type ListAdapter, type ListFormat } from './contentFormats.js';
import { isTableSheet, tableCells, type TableCell } from './sheetTable.js';
import { parseDelimited } from '../model/csv.js';
import { namesNote, shownKey, waitingGraphics, waitingWords, type FollowedGraphic, type Waiting } from './wholeGraphic.js';
import { isSourcePath, mergePatch, patchForPath, sourcePrefix, type JsonObject, type OfferedValue } from '../model/productionData.js';

export { isSourcePath, sourceIdOf, sourcePaths, sourcePrefix } from '../model/productionData.js';
// The one value a path writes for all its fields: the shared evaluator's rule (./sourceMapping.ts).
export { connectedFields, pathValue } from './sourceMapping.js';
import type { FieldDescriptor } from '../model/fieldModel';

/** How often the open page reads a Sheet (evidence/sheet-endurance.md). */
export const SHEET_READ_MS = 5_000;
/** How long one read may take before it counts as missed (sheet-endurance: slowest 855 ms). */
export const SHEET_TIMEOUT_MS = 10_000;
/** Missed reads before the data is marked stale: 15 s in the browser (sheet AC-6). */
export const SHEET_STALE_MISSES = 3;
/** How long a reader's claim lasts unrenewed: three reads, so a closed tab hands over soon. */
export const SHEET_LEASE_MS = 3 * SHEET_READ_MS;

// ── The link ──────────────────────────────────────────────────────────────────

/** A Sheet tab as the reader stores it. `gid` null is "the first tab", which the operator
 *  confirmed because the link named none. `published` is a "Publish to the web" address. */
export interface SheetLink {
  sheetId: string;
  gid: string | null;
  published?: boolean;
}

/** Read a pasted link: an ordinary share link, a tab's address, an export or a published CSV. */
export function parseSheetLink(text: string): { link: SheetLink } | { error: string } {
  const notSheet = { error: 'That is not a Google Sheets link. In the Sheet, use Share, then Copy link.' };
  let url: URL;
  try {
    url = new URL(text.trim());
  } catch {
    return notSheet;
  }
  if (url.hostname !== 'docs.google.com') return notSheet;
  // A browser signed in to several Google accounts puts `/u/<n>` before the id.
  const path = url.pathname.replace(/^\/spreadsheets\/u\/\d+\//, '/spreadsheets/');
  const published = /^\/spreadsheets\/d\/e\/([A-Za-z0-9_-]{10,})\//.exec(path + '/');
  const shared = /^\/spreadsheets\/d\/([A-Za-z0-9_-]{10,})(?:\/|$)/.exec(path);
  const id = published?.[1] ?? (shared && shared[1] !== 'e' ? shared[1] : null);
  if (!id) return notSheet;
  const gid = /(?:^|[#&?])gid=(\d+)/.exec(`${url.search}${url.hash}`)?.[1] ?? null;
  return { link: published ? { sheetId: id, gid, published: true } : { sheetId: id, gid } };
}

/** The address the reader fetches, built from the stored id and tab, never from the pasted text. */
export function sheetCsvUrl(link: SheetLink): string {
  const id = encodeURIComponent(link.sheetId);
  if (link.published) {
    return `https://docs.google.com/spreadsheets/d/e/${id}/pub?output=csv${link.gid !== null ? `&gid=${link.gid}&single=true` : ''}`;
  }
  return `https://docs.google.com/spreadsheets/d/${id}/export?format=csv${link.gid !== null ? `&gid=${link.gid}` : ''}`;
}

// ── One read ──────────────────────────────────────────────────────────────────

/** The part of `fetch` a read uses. */
export type SheetFetch = (url: string, init: { signal: AbortSignal }) => Promise<{ ok: boolean; status: number; text: () => Promise<string> }>;

/** A cell's place, 0-based. */
export interface Cell {
  row: number;
  col: number;
}

/** A cell that has no value to show: a formula's error, or a formula saved without its result
 *  (control/fileSource.ts, an Excel file). Its text in `rows` is ''. `to` is the last cell
 *  that failed formula left empty with it (`failedCells`), and `fills` says when it cannot have
 *  filled others (`self`), or that a cell typed in its range is what stopped it (`stopped`). */
export interface NoValueCell extends Cell {
  why: string;
  fills?: 'self' | 'stopped';
  to?: Cell;
}

/** Column A is 0, AA is 26. */
const columnLetters = (col: number): string => (col < 26 ? '' : columnLetters(Math.floor(col / 26) - 1)) + String.fromCharCode(65 + (col % 26));

export const cellName = (c: Cell): string => `${columnLetters(c.col)}${c.row + 1}`;

/** Cells as the spreadsheet names them, with why each has no value: "B4 (#DIV/0!), B7:B9 (#N/A) and
 *  2 more". Three at most, as the text travels with the source's status. */
export function cellNames(cells: readonly NoValueCell[]): string {
  const named = cells.slice(0, cells.length > 4 ? 3 : 4).map((c) => `${cellName(c)}${c.to ? `:${cellName(c.to)}` : ''} (${c.why})`);
  const last = cells.length > named.length ? `${cells.length - named.length} more` : named.length > 1 ? named.pop()! : null;
  return last === null ? named.join('') : `${named.join(', ')} and ${last}`;
}

export type SheetRead =
  /** `blanks`: empty cells known to be so on purpose, a formula of their own giving no text (Excel). */
  | { ok: true; rows: string[][]; noValue?: NoValueCell[]; blanks?: Cell[]; workbook?: WorkbookSheets }
  | { ok: false; error: string; fix: string; workbook?: WorkbookSheets };

/** The sheets a workbook offers, in its order with the hidden ones left out, and the one read
 *  (control/fileSource.ts `parseXlsx`, when a sheet is asked for). */
export interface WorkbookSheets {
  sheets: string[];
  sheet: string;
}

/** What one read of any source answers: a Sheet read, or a JSON source's parsed payload
 *  (./jsonSource.ts), which the reader's `project` evaluates. */
export type SourceRead = SheetRead | { ok: true; payload: unknown };

/**
 * What one JSON payload comes to for a source's connected paths (./jsonSource.ts `projectJson`):
 * the text each bound path takes, what could not be used, said plainly, and the payload's
 * fingerprint, which moves "last changed".
 */
export interface ProjectedRead {
  writes: Record<string, string>;
  problems: string[];
  fingerprint: string;
  /** A projection's own memory between reads (obs-scenes OS5b, B12): kept with the snapshot under
   *  keys starting `#`, which no path can take, and written to no field. null forgets a key; a key
   *  left out keeps what the snapshot held. */
  memory?: Record<string, string | null>;
  /** What the operator can pick from this read (SheetStatus `choices`): null offers nothing,
   *  absent keeps what the last read offered. */
  choices?: { id: string; label: string }[] | null;
}

/** A snapshot key that is a projection's memory, never a path. */
export const isMemoryKey = (key: string): boolean => key.startsWith('#');

/** What the projection is handed with each payload: what this source last wrote, and its memory. */
export type SourceProject = (payload: unknown, previous: Readonly<Record<string, string>>) => ProjectedRead;

/** The words a failed formula shows in a Google Sheet's export and in a file Excel saves as CSV or
 *  text, there in Excel's own language, so the Finnish ones too. Only a whole cell in these very
 *  letters is one: any other text that begins with # is text. */
const ERROR_WORDS = new Set([
  '#DIV/0!', '#N/A', '#REF!', '#VALUE!', '#NAME?', '#NUM!', '#NULL!', '#ERROR!', '#SPILL!', '#CALC!',
  '#JAKO/0!', '#PUUTTUU!', '#VIITTAUS!', '#ARVO!', '#NIMI?', '#LUKU!', '#TYHJÄ!', '#LEVITTYMINEN!',
]);

/** The words a file or a Sheet uses when something typed in a formula's range stopped it. Google
 *  Sheets has no word of its own for that: its `#REF!` can mean it, Excel's never does. */
const STOPPED_FILE = new Set(['#SPILL!', '#LEVITTYMINEN!']);
const STOPPED_SHEET = new Set(['#REF!']);
/** What a Google Sheet shows in a formula's cell while it still fetches another Sheet or a page. */
const FETCHING = 'Loading...';

/** Cells as text, with each failed formula empty and named in `noValue`. */
export function withoutErrors(all: string[][], from: 'file' | 'sheet' = 'file'): SheetRead & { ok: true } {
  const stopped = from === 'sheet' ? STOPPED_SHEET : STOPPED_FILE;
  const noValue: NoValueCell[] = [];
  const rows = all.map((cells, row) =>
    cells.map((cell, col) => {
      const why = cell.trim();
      if (!ERROR_WORDS.has(why) && !(from === 'sheet' && why === FETCHING)) return cell;
      noValue.push({ row, col, why, ...(stopped.has(why) ? { fills: 'stopped' as const } : {}) });
      return '';
    }),
  );
  return { ok: true, rows, ...(noValue.length > 0 ? { noValue } : {}) };
}

const NOT_SHARED = 'In the Sheet, use Share and set General access to “Anyone with the link”, Viewer.';

/** Fetch the tab once and read its cells. Every failure names its fix; none returns rows. */
export async function readSheet(fetcher: SheetFetch, link: SheetLink, signal: AbortSignal): Promise<SheetRead> {
  let response: Awaited<ReturnType<SheetFetch>>;
  let text: string;
  try {
    response = await fetcher(sheetCsvUrl(link), { signal });
    text = await response.text();
  } catch (error) {
    if (signal.aborted) return { ok: false, error: 'Google did not answer in 10 seconds', fix: 'Reading carries on by itself.' };
    // The server tick reads at most so many bytes of a tab (api/_lib/dataTick.ts READ_BYTES).
    if ((error as { code?: string }).code === 'too_large') return { ok: false, error: 'the tab is too large to read', fix: 'Keep the tab under 1 MB, or move older rows to another tab.' };
    // An unshared Sheet answers with a redirect to Google's sign-in, which a browser refuses to
    // read from another origin: it arrives here as a network error, like being offline.
    void error;
    return { ok: false, error: 'can’t read it (not shared, or offline)', fix: `${NOT_SHARED} Check this computer is online.` };
  }
  if (response.status === 401 || response.status === 403) return { ok: false, error: 'can’t read it (not shared)', fix: NOT_SHARED };
  if (response.status === 400 || response.status === 404) {
    return link.gid !== null
      ? { ok: false, error: 'can’t find the tab', fix: 'The tab or the Sheet was deleted, or the link is wrong. Connect the tab again.' }
      : { ok: false, error: 'can’t find the Sheet', fix: 'It was deleted, or the link is wrong. Connect it again.' };
  }
  if (!response.ok) return { ok: false, error: `Google refused the read (${response.status})`, fix: 'Reading carries on by itself.' };
  // A sign-in page that did come back (same origin, or a proxy) is not the Sheet's cells.
  if (/^\s*<(!doctype|html)/i.test(text)) return { ok: false, error: 'can’t read it (not shared)', fix: NOT_SHARED };
  return withoutErrors(parseDelimited(text, ','), 'sheet');
}

// ── What the rows write ───────────────────────────────────────────────────────

/** How a source's rows become values: one of the list adapters, or keyed values. */
export type SheetShape = ListAdapter | 'values';

/**
 * The shape a graphic's connection reads, decided by what the graphic is (contentFormats). A board of
 * names and figures also takes keyed values, which it read before it took a table: its `rows` are
 * those when they are the data template, or when they name its fields by id or label (`fields`): one
 * under a "Name, Value" heading, else two or most of them, as one row may share a field's name by
 * chance, a "Date" among key figures.
 */
export function sheetShapeFor(graphic: GraphicShape, rows?: readonly (readonly string[])[] | null, fields: readonly { key: string; label: string }[] = []): SheetShape {
  const format = graphicListFormat(graphic);
  if (!format) return 'values';
  if (format.cells && rows) {
    if (isTableSheet(rows)) return 'values';
    const word = (cell: string | undefined) => (cell ?? '').trim().toLowerCase();
    const names = new Set(fields.flatMap((f) => [word(f.key), word(f.label)]));
    const filled = rows.filter((r) => !isBlank(r));
    const head = filled[0]?.map(word) ?? [];
    if (head.includes('field id') && head.includes('value')) return 'values';
    const headed = ['name', 'field'].includes(head[0]) && head[1] === 'value';
    const matching = filled.filter((r) => names.has(word(r[0]))).length;
    if (matching > (headed ? 0 : 1) || matching * 2 > filled.length) return 'values';
  }
  return format.adapter;
}

/** What one read of a tab holds, as leaves under the source's prefix (`lines`, `values.f2`). */
export interface SheetContent {
  /** leaf (relative to `sheet.<id>`) -> the string it writes. */
  leaves: Record<string, string>;
  /** leaf -> what the operator reads it as: a label from the tab, or the adapter's name. */
  labels: Record<string, string>;
  /** The lines a list writes, each malformed one flagged, for the preview. */
  preview: FilledRow[];
  /** Rows the read could not use, said plainly. Nothing in them is written. */
  problems: string[];
  /** Leaves the tab names but gives no one value (on two rows, or a cell without a value): said once
   *  in `problems`, never again as missing. */
  held?: string[];
  /** Why a held leaf has no value, for the line that names the cell a graphic waits for. */
  why?: Record<string, string>;
  /** A valid read with no rows. */
  empty: boolean;
  /** Keyed by the data template's Field ID, so each key names a field of the graphic. */
  byFieldId: boolean;
}

/**
 * The leaves a list adapter writes, and the field each one fills on its graphic. Given the
 * graphic, an imported design names its own list field when its list takes this shape (its
 * credits list is wherever its recipe put it) and no field otherwise, so a leaf is never keyed to
 * whatever text happens to be f0. A native graphic, or none given, keeps f0 (f2 and f3 for
 * standings).
 */
export function listLeaves(shape: ListAdapter, graphic?: GraphicShape): { leaf: string; field?: string; label: string }[] {
  const leaves = shape === 'standings' ? [{ leaf: 'rows', field: 'f2', label: 'Rows' }, { leaf: 'headers', field: 'f3', label: 'Column headings' }] : [{ leaf: 'lines', field: 'f0', label: 'Lines' }];
  if (graphic?.type !== 'imported-design') return leaves;
  // An imported design's only list is a credits list (contentFormats `graphicListFormat`).
  const own = graphicListFormat(graphic);
  return leaves.map((l, i) => ({ ...l, field: own?.adapter === shape && i === 0 ? own.main : undefined }));
}

const isBlank = (row: readonly string[]): boolean => row.every((c) => c.trim() === '');

/**
 * Every cell without a value (by `row:col`), with the failed cell it goes back to. One formula can
 * fill many cells (`IMPORTRANGE`, `QUERY`, `ARRAYFORMULA`), and when it fails only its own cell says
 * so: the cells it had filled are empty. They cannot be told from cells someone emptied, so the empty
 * cells to the right of a failed cell, and those below as far as its column stays empty, count as
 * its own. A cell typed over in such a range fails the formula for the whole of it, so one stopped
 * that way (`fills`) reaches past the filled cells below it, and `across` those beside it too.
 * `blanks` are never its own.
 *
 * One pass over the rows, so a tab full of failed cells takes no longer than another.
 */
function failedCells(rows: readonly (readonly string[])[], noValue: readonly NoValueCell[], blanks: readonly Cell[], across = false): Map<string, NoValueCell> {
  const out = new Map(noValue.map((c) => [`${c.row}:${c.col}`, c]));
  if (noValue.length === 0) return out;
  const failed = new Map<number, NoValueCell[]>();
  for (const c of noValue) if (c.fills !== 'self') failed.set(c.row, [...(failed.get(c.row) ?? []), c]);
  const taken = new Set([...out.keys(), ...blanks.map((c) => `${c.row}:${c.col}`)]);
  /** Column of a failed cell -> that cell, reaching down from it, and how far right. */
  const down = new Map<number, { by: NoValueCell; right: number }>();
  for (let row = 0; row < rows.length; row += 1) {
    const here = failed.get(row);
    if (down.size === 0 && !here) continue;
    const cells = rows[row];
    const empty = (col: number) => (cells[col] ?? '').trim() === '' && !taken.has(`${row}:${col}`);
    for (const [col, { by }] of down) if (by.fills !== 'stopped' && !empty(col)) down.delete(col);
    for (const by of here ?? []) {
      let right = by.col;
      if (across && by.fills === 'stopped') right = Math.max(right, cells.length - 1);
      else while (right + 1 < cells.length && empty(right + 1)) right += 1;
      if ((down.get(by.col)?.right ?? -1) < right) down.set(by.col, { by, right });
    }
    let reach: { by: NoValueCell; right: number } | null = null;
    for (let col = 0; col < cells.length; col += 1) {
      const from = down.get(col);
      if (from && (!reach || reach.right < Math.max(col, from.right))) reach = from;
      if (reach && col <= reach.right && empty(col)) out.set(`${row}:${col}`, reach.by);
    }
  }
  return out;
}

interface FailedCell extends Cell {
  by: NoValueCell;
}

/** Cells of `failedCells` as the ranges to name, each from its failed cell on. */
function failedRanges(cells: readonly FailedCell[]): NoValueCell[] {
  const ranges = new Map<NoValueCell, Cell>();
  for (const { row, col, by } of cells) {
    const to = ranges.get(by) ?? { row: by.row, col: by.col };
    ranges.set(by, { row: Math.max(to.row, row), col: Math.max(to.col, col) });
  }
  return [...ranges].map(([by, to]) => (to.row === by.row && to.col === by.col ? by : { ...by, to }));
}

/** Whether a list's graphic draws a row at all: a schedule board skips a row without a time or a
 *  programme, a standings board one without a name, and a ticker reads two cells. */
function draws(shape: ListAdapter, row: readonly string[]): boolean {
  const [a = '', b = ''] = row.map((c) => c.trim());
  if (shape === 'lines') return a !== '' || b !== '';
  if (shape === 'schedule') return (a !== '' && b !== '') || a.includes('|');
  return shape === 'standings' ? a !== '' : !isBlank(row);
}

/** The first column past the table: the first one, after its first text, holding nothing at all. */
function tableEnd(rows: readonly (readonly string[])[], noValue: readonly NoValueCell[]): number {
  const used = new Set(noValue.map((c) => c.col));
  for (const row of rows) for (let col = 0; col < row.length; col += 1) if (row[col].trim() !== '') used.add(col);
  let end = 0;
  while (end < rows[0]?.length && !used.has(end)) end += 1;
  while (used.has(end)) end += 1;
  return end;
}

/**
 * A list's rows without those a cell without a value took the point of, and whether what is left
 * may be shown. A cell like that is left empty and the other rows go on updating, but:
 *  - a row its graphic would then not draw goes, since a blank one reads as a section break;
 *  - nothing moves under the wrong label: a credit whose role is lost goes with the names under it,
 *    and a ticker line whose label is lost follows a blank line, which closes the label above;
 *  - the list keeps what it has when no row is left to draw, or no name in the credits;
 *  - standings also do when a heading is lost, or a whole row between others: the board counts its
 *    columns by heading and its places by line, so either would show wrong ones.
 */
function withoutLost(shape: ListAdapter, rows: string[][], lost: readonly NoValueCell[]): { rows: string[][]; hold: boolean } {
  if (lost.length === 0) return { rows, hold: false };
  const inRow = new Set(lost.map((c) => c.row));
  if (shape === 'standings') {
    const heading = rows.findIndex((r, i) => inRow.has(i) || !isBlank(r));
    const filled = rows.map((r) => !isBlank(r));
    const hold = inRow.has(heading) || !rows.some((r, i) => i > heading && draws(shape, r)) || filled.slice(0, filled.lastIndexOf(true)).some((f, i) => !f && inRow.has(i));
    return { rows, hold };
  }
  const noFirst = new Set(lost.filter((c) => c.col === 0).map((c) => c.row));
  const kept: string[][] = [];
  let underLost = false;
  rows.forEach((row, i) => {
    if (shape === 'credits') {
      underLost = noFirst.has(i) || (underLost && !isBlank(row) && row[0].trim() === '');
      if (underLost) return;
    }
    if (inRow.has(i) && !draws(shape, row)) return;
    if (shape === 'lines' && noFirst.has(i)) kept.push(['']);
    kept.push(row);
  });
  const header = STARTER_HEADERS[shape];
  const isHeader = (row: string[]) => header !== null && header.every((h, i) => row[i]?.trim().toLowerCase() === h.toLowerCase());
  const shown = kept.filter((row) => draws(shape, row) && !isHeader(row));
  // Credits that lost their names would show the roles alone.
  const nameless = shape === 'credits' && lost.some((c) => c.col > 0) && !shown.some((row) => !isBlank(row.slice(1)));
  // A table that lost every figure may still have its headings ("Party, Seats"), and no row under them.
  // A first row with a digit is a row: a time, or a figure.
  const headingOnly = shape === 'schedule' && shown.length === 1 && shown[0] === rows.find((r) => !isBlank(r)) && !/\d/.test(shown[0].slice(0, 2).join(' '));
  return { rows: kept, hold: shown.length === 0 || nameless || headingOnly };
}

/**
 * The cells below a failed one that a list would show empty without what the formula had filled
 * there: a ticker's bare labels, teams without points, credits cut short. The list keeps what it has
 * then. A blank that is the list's own grammar is not one: a row outside the table, a blank row
 * between credits or ticker lines, an empty first cell under a role or a label, and a role, label or
 * heading on a row of its own.
 */
function emptiedBelow(shape: ListAdapter, rows: readonly (readonly string[])[], noValue: readonly NoValueCell[], blanks: readonly Cell[], end: number): FailedCell[] {
  const labelled = shape === 'credits' || shape === 'lines';
  const failed = failedCells(rows, noValue, blanks);
  const text = (row: number, col: number) => (rows[row]?.[col] ?? '').trim();
  const blank = rows.map((cells) => isBlank(cells.slice(0, end)));
  const nothingIn = (row: number) => blank[row] ?? true;
  const out: FailedCell[] = [];
  for (const [key, by] of failed) {
    const [row, col] = key.split(':').map(Number);
    if (row <= by.row || col >= end) continue;
    if (nothingIn(row)) {
      if (labelled ? by.col > 0 || !nothingIn(by.row) : !failed.has(`${row}:0`)) continue;
    } else if (labelled && (col === 0 || text(row, 0).startsWith('#') || (text(row + 1, 0) === '' && text(row + 1, 1) !== ''))) continue;
    out.push({ row, col, by });
  }
  return out;
}

/**
 * Read a tab's rows in a shape. A cell without a value (`noValue`) never clears anything by itself:
 * a keyed field keeps what it has, and a list goes by `withoutLost`. `cells` is
 * the board under review, whose rows are flagged by its own rule.
 */
export function sheetContent(shape: SheetShape, rows: string[][], noValue: readonly NoValueCell[] = [], blanks: readonly Cell[] = [], cells?: ListFormat['cells']): SheetContent {
  if (shape === 'values') return { ...keyedValues(rows, noValue, blanks), empty: rows.every(isBlank) && noValue.length === 0 };
  const format: ListFormat = shape === 'standings' ? { adapter: shape, main: 'rows', headers: 'headers' } : { adapter: shape, main: 'lines', ...(shape === 'schedule' && cells ? { cells } : {}) };
  // A ticker and a schedule read two columns, so an error past them is nothing to them. One apart
  // from any other list is named, and changes nothing.
  const twoCells = shape === 'lines' || shape === 'schedule';
  const read = twoCells ? noValue.filter((c) => c.col < 2) : noValue;
  const end = twoCells || read.length === 0 ? 2 : tableEnd(rows, read);
  const left = withoutLost(shape, rows, read.filter((c) => c.col < end));
  const fill = fillList(format, left.rows);
  // A schedule board skips "21:00 |" and "21:00" alike, and a fact sheet reads only the second as
  // one text. The saved shape does not say which of them the source feeds.
  if (shape === 'schedule') fill.values.lines = fill.values.lines.replace(/ \|$/gm, '');
  const emptied = emptiedBelow(shape, rows, read, blanks, end);
  const hold = left.hold || emptied.length > 0 || (read.length > 0 && fill.values[format.main] === '');
  return {
    leaves: hold ? {} : fill.values,
    // A list's labels are its adapter's (`listLeaves`), so the read carries none.
    labels: {},
    preview: hold ? [] : fill.rows,
    problems: read.length === 0 ? [] : [`No value in ${cellNames(failedRanges([...read.map((c) => ({ ...c, by: c })), ...emptied]))}${hold ? ', so the list keeps what it has' : ', left out of the list'}`],
    ...(hold ? { held: Object.keys(fill.values) } : {}),
    empty: rows.every(isBlank) && read.length === 0,
    byFieldId: false,
  };
}

/**
 * What a source offers a graphic's mapping review: each leaf's path, label and sample, and the
 * field it was made for when the source says so (a list adapter's own field, a Field ID).
 * `graphic` is the graphic under review, so a list leaf names the field it really fills.
 */
export function offeredValues(sourceId: string, shape: SheetShape, content: SheetContent, kind: 'sheet' | 'feed' | 'file', graphic?: GraphicShape): OfferedValue[] {
  const prefix = sourcePrefix(sourceId, kind);
  if (shape !== 'values') {
    return listLeaves(shape, graphic).filter((l) => !content.held?.includes(l.leaf)).map((l) => ({ path: `${prefix}.${l.leaf}`, label: l.label, sample: content.leaves[l.leaf] ?? '', ...(l.field ? { key: l.field } : {}) }));
  }
  return Object.keys(content.leaves).map((leaf) => ({
    path: `${prefix}.${leaf}`,
    label: content.labels[leaf] ?? leaf,
    sample: content.leaves[leaf],
    ...(content.byFieldId ? { key: leaf.slice('values.'.length) } : {}),
  }));
}

/** A key as a path segment: dots would split it, and an all-digit segment indexes an array. */
const keyOf = (cell: string): string | null => {
  const key = cell.replace(/\./g, ' ').replace(/\s+/g, ' ').trim();
  return key === '' || /^\d+$/.test(key) ? null : key;
};

/**
 * The cells of a table tab (./sheetTable.ts) as `values.<key>`, by `keyedValues`' rules: a title on two
 * cells and a cell without a value keep what their field has.
 */
function tableValues(rows: string[][], noValue: readonly NoValueCell[], blanks: readonly Cell[]): Omit<SheetContent, 'empty'> {
  const cells = tableCells(rows);
  const lost = failedCells(rows, noValue, blanks, true);
  const at = new Map<string, TableCell[]>();
  for (const cell of cells) at.set(cell.key, [...(at.get(cell.key) ?? []), cell]);
  const leaves: Record<string, string> = {};
  const labels: Record<string, string> = {};
  const held: string[] = [];
  const why: Record<string, string> = {};
  const problems: string[] = [];
  const unread: FailedCell[] = [];
  for (const [key, [cell, again]] of at) {
    const by = lost.get(`${cell.row}:${cell.col}`);
    if (again || by) {
      held.push(`values.${key}`);
      why[`values.${key}`] = again ? `${cell.label} (twice)` : `${cellName(cell)} (${by!.why})`;
      if (again) problems.push(`${cell.label} is in ${cellName(cell)} and ${cellName(again)}, so it keeps its value`);
      else unread.push({ row: cell.row, col: cell.col, by: by! });
      continue;
    }
    leaves[`values.${key}`] = (rows[cell.row][cell.col] ?? '').replace(/\r\n?/g, '\n');
    labels[`values.${key}`] = cell.label;
  }
  // A heading or a row's name that failed: its cells carry no title, so nothing takes them.
  for (const c of noValue) if (c.col === 0 || !cells.some((o) => o.row === c.row)) unread.push({ row: c.row, col: c.col, by: c });
  if (unread.length > 0) problems.push(`No value in ${cellNames(failedRanges(unread))}, so ${unread.length === 1 ? 'its field keeps what it has' : 'their fields keep what they have'}`);
  const preview = Object.keys(leaves).map((leaf) => ({ text: `${labels[leaf]}: ${leaves[leaf]}` }));
  return { leaves, labels, preview, problems, held, why, byFieldId: false };
}

/**
 * Name/Value rows, or the data template's `Field ID,Label,Value` rows, as `values.<key>`.
 *
 * Every row is read before anything is decided, so a duplicate is caught whichever copy comes
 * first, and then neither copy is written: the field keeps its value (data-sources AC-13). An
 * empty Value is a value, and clears its field; a cell without a value (`noValue`) keeps it, and so
 * does an empty one its failed formula may have filled (`failedCells`).
 */
function keyedValues(rows: string[][], noValue: readonly NoValueCell[], blanks: readonly Cell[]): Omit<SheetContent, 'empty'> {
  if (isTableSheet(rows)) return tableValues(rows, noValue, blanks);
  const filled = rows.map((cells, i) => ({ cells, row: i + 1 })).filter((r) => r.cells.some((c) => c.trim() !== ''));
  const head = filled[0]?.cells.map((c) => c.trim().toLowerCase()) ?? [];
  // The data template's Field ID or Value heading failed: which column holds the values is not known,
  // so no field may take one. Its place is known by the two headings left.
  const at = { id: head.indexOf('field id'), label: head.indexOf('label'), value: head.indexOf('value') };
  const lostHead = noValue.filter(
    (c) => c.row === (filled[0]?.row ?? 0) - 1 && at.label >= 0 && ((at.id >= 0 && at.value < 0 && c.col > at.label) || (at.id < 0 && at.value >= 0 && c.col < at.label)),
  );
  if (lostHead.length > 0) {
    const ids = filled.slice(1).map((r) => keyOf(r.cells[Math.max(0, head.indexOf('field id'))] ?? ''));
    return { leaves: {}, labels: {}, preview: [], problems: [`No value in ${cellNames(lostHead)}, a column heading, so the fields keep what they have`], held: ids.filter((id) => id !== null).map((id) => `values.${id}`), byFieldId: false };
  }
  const template = head.includes('field id') && head.includes('value');
  const idAt = template ? head.indexOf('field id') : 0;
  const valueAt = template ? head.indexOf('value') : 1;
  const labelAt = template ? head.indexOf('label') : 0;
  const named = !template && head[0] !== undefined && ['name', 'field'].includes(head[0]) && head[1] === 'value';
  const body = template || named ? filled.slice(1) : filled;

  const problems: string[] = [];
  const lost = failedCells(rows, noValue, blanks, true);
  const unread: FailedCell[] = [];
  const seen = new Map<string, { rows: number[]; value: string; label: string; lost?: NoValueCell }>();
  for (const { cells, row } of body) {
    const key = keyOf(cells[idAt] ?? '');
    const lostKey = lost.get(`${row - 1}:${idAt}`);
    if (lostKey) {
      unread.push({ row: row - 1, col: idAt, by: lostKey });
      continue;
    }
    if (!key) {
      problems.push(`Row ${row} has no usable ${template ? 'Field ID' : 'name'}`);
      continue;
    }
    const before = seen.get(key);
    const value = (cells[valueAt] ?? '').replace(/\r\n?/g, '\n');
    const label = (cells[labelAt] ?? '').trim() || key;
    seen.set(key, { rows: [...(before?.rows ?? []), row], value, label: before?.label ?? label, lost: lost.get(`${row - 1}:${valueAt}`) });
  }
  const leaves: Record<string, string> = {};
  const labels: Record<string, string> = {};
  const held: string[] = [];
  const why: Record<string, string> = {};
  for (const [key, { rows: at, value, label, lost: cell }] of seen) {
    if (at.length > 1) {
      problems.push(`${key} is on rows ${at.join(' and ')}, so it keeps its value`);
      why[`values.${key}`] = `${key} (twice)`;
      held.push(`values.${key}`);
      continue;
    }
    if (cell) {
      unread.push({ row: at[0] - 1, col: valueAt, by: cell });
      why[`values.${key}`] = `${cellName({ row: at[0] - 1, col: valueAt })} (${cell.why})`;
      held.push(`values.${key}`);
      continue;
    }
    leaves[`values.${key}`] = value;
    labels[`values.${key}`] = label;
  }
  if (unread.length > 0) problems.push(`No value in ${cellNames(failedRanges(unread))}, so ${unread.length === 1 ? 'its field keeps what it has' : 'their fields keep what they have'}`);
  const preview = Object.keys(leaves).map((leaf) => ({ text: `${labels[leaf]}: ${leaves[leaf]}` }));
  return { leaves, labels, preview, problems, held, why, byFieldId: template };
}

/** The followed values a tab cannot give (`missing`, by name) or gives empty (`blank`), and how many are
 *  followed: what is lost if it takes the place of the one they come from. `accept` as in `sheetWrites`. */
export function missingFrom(
  content: Pick<SheetContent, 'leaves'>,
  sourceId: string,
  followed: readonly string[],
  accept: (path: string, text: string) => string | null,
): { missing: string[]; blank: number; of: number } {
  const from = `${sourcePrefix(sourceId, 'sheet')}.`;
  const paths = [...new Set(followed)];
  const cell = (path: string): string | undefined => (Object.prototype.hasOwnProperty.call(content.leaves, path.slice(from.length)) ? content.leaves[path.slice(from.length)] : undefined);
  const missing = paths.filter((p) => cell(p) === undefined || accept(p, cell(p)!) === null);
  return { missing: missing.map((p) => p.slice(from.length).replace(/^values\./, '')), blank: paths.filter((p) => cell(p)?.trim() === '').length, of: paths.length };
}

/**
 * What one read writes: the connected paths whose text differs from what this reader last
 * wrote, as one merge patch, and the snapshot to diff the next read against.
 *
 * A connected path the read does not carry (a keyed row that went missing) writes nothing and is
 * reported; its snapshot entry stays, so it is written again only once the row returns changed.
 */
export function sheetWrites(
  sourceId: string,
  content: Pick<SheetContent, 'leaves'>,
  connected: ReadonlySet<string>,
  snapshot: Readonly<Record<string, string>>,
  accept: (path: string, text: string) => string | null = (_path, text) => text,
): { patch: JsonObject; snapshot: Record<string, string>; missing: string[]; unfit: string[] } {
  let patch: JsonObject = {};
  const next: Record<string, string> = {};
  const missing: string[] = [];
  const unfit: string[] = [];
  for (const path of [...connected].sort()) {
    if (!isSourcePath(sourceId, path)) continue;
    // The leaf after `<kind>.<id>.`.
    const leaf = path.split('.').slice(2).join('.');
    const cell = content.leaves[leaf];
    // A row gone from the tab, or a cell its field cannot hold ("abc" for a score), writes nothing
    // and is reported: the field keeps its last good value, as after a failed read. What is
    // written is the field's own form of the cell ("TRUE" is "1" for a toggle).
    const value = cell === undefined ? null : accept(path, cell);
    if (value === null) {
      (cell === undefined ? missing : unfit).push(leaf);
      if (snapshot[path] !== undefined) next[path] = snapshot[path];
      continue;
    }
    next[path] = value;
    if (snapshot[path] === value) continue;
    const one = patchForPath(path, value);
    if (one) patch = mergePatch(patch, one) as JsonObject;
  }
  return { patch, snapshot: next, missing, unfit };
}

/** The form a field of this kind takes a cell in, or null when it cannot hold it (contentFormats'
 *  `valueFor`, which the data template's importer uses). Empty always clears. */
export const fieldValue: (d: FieldDescriptor, text: string) => string | null = valueFor;


// ── The reader ────────────────────────────────────────────────────────────────

/** What a source's line says. `reader` is whether THIS page reads it, another tab does, or the
 *  server tick does (published, with every page that could read it closed). */
export interface SheetStatus {
  state: 'waiting' | 'ok' | 'empty' | 'failing' | 'paused';
  reader: 'this' | 'other' | 'server';
  /** The last good read, and the last read that changed what the tab holds (ms). */
  checkedAt: number | null;
  changedAt: number | null;
  /** When reads started failing, and why, with the fix. */
  failingSince: number | null;
  error: string | null;
  fix: string | null;
  /** Reads missed in a row; three make the data stale until the next good read. */
  missed: number;
  stale: boolean;
  /** Rows the last good read could not use, or connected rows it no longer carries. */
  problems: string[];
  /** What the operator can pick from the last good read (obs-scenes OS5b: a bracket's matches),
   *  shared with every tab through the lease. Absent for every other source. */
  choices?: { id: string; label: string }[];
  /** The graphics that keep their old values whole at the last good read (./wholeGraphic.ts), and
   *  what waits for them. Absent when none does. */
  waiting?: Waiting;
  /** Published only: whether the server reads this source once every page is closed. Absent
   *  when unpublished, where nothing reads with the page closed. */
  closedPage?: boolean;
}

/** What a reader keeps between reads, wherever its lease lives. */
export interface SheetReadState {
  /** Connected path -> the text last written there. */
  snapshot: Record<string, string>;
  /** The tab content's fingerprint, for "last changed". */
  content: string | null;
  status: SheetStatus;
}

/** One source's claim and memory in this browser, shared by its tabs. */
export interface SheetLease extends SheetReadState {
  owner: string;
  /** A new claim's id: renewing keeps it, a handover changes it. */
  claim: string;
  until: number;
  /** Which tree the snapshot was written into: an unpublished tree, or a published slug's. */
  world: string;
}

/**
 * Where a source's lease and read state live, and the one road its reads write by: this
 * browser's storage while unpublished, the published row once published (migration 0097, through
 * control/hostedControl.ts), so the browser readers and the server tick share one lease.
 */
export interface SheetLeaseDoor {
  /** Take or renew the lease. `held` false: another reader has it, and this is what it says. */
  claim: (claim: string | null) => Promise<
    | { held: true; claim: string; state: SheetReadState; paused?: boolean }
    | { held: false; status: SheetStatus | null; reader: 'other' | 'server' }
  >;
  /**
   * Write a read's changed paths (text by path) and keep `next`, under the claim, in one step.
   * `false`: the claim moved, or the source was paused or let go, and nothing was written or kept.
   * A path the destination refused keeps its earlier snapshot.
   */
  settle: (claim: string, writes: Record<string, string>, next: SheetReadState) => Promise<boolean>;
  /** Let the lease go, so another reader takes over at once. */
  release: () => void;
}

export interface SheetReaderIo {
  now: () => number;
  setTimer: (run: () => void, ms: number) => unknown;
  clearTimer: (timer: unknown) => void;
  fetch: SheetFetch;
  /** The browser's shared lease storage, keyed per production and source (unpublished). */
  readLease: (key: string) => SheetLease | null;
  /** False when the storage refused the write (full, or unavailable). */
  writeLease: (key: string, lease: SheetLease) => boolean | void;
  /** An exception inside a read, for the browser's error reporting: the reader itself goes on. */
  reportError: (error: unknown) => void;
  /** The published row's lease (control/hostedControl.ts `publishedLeaseDoor`): when given, the
   *  storage above is not used. */
  door?: SheetLeaseDoor;
}

export interface SheetReaderOptions {
  /** Unique per production and source: the lease's key. */
  key: string;
  sourceId: string;
  /** The tab a Sheet reader reads (absent when `read` is given). */
  link?: SheetLink;
  /** Why this page cannot read the source at all, asked before each claim, or null when it can.
   *  A page that cannot read never takes or keeps the lease, so it cannot starve a page that can:
   *  a local file is readable only on the computer that picked it (control/fileSource.ts). */
  canRead?: (signal: AbortSignal) => Promise<{ error: string; fix: string } | null>;
  /** One read of another kind of source, in a Sheet read's form (control/feedSource.ts). */
  read?: (signal: AbortSignal) => Promise<SourceRead>;
  /** How a payload read becomes values (a JSON source, ./jsonSource.ts): asked once per good read,
   *  with the bindings of that moment. */
  project?: SourceProject;
  /** How often it reads (SHEET_READ_MS), and how long one read may take (SHEET_TIMEOUT_MS). */
  everyMs?: number;
  timeoutMs?: number;
  /** How often the lease is renewed between reads (everyMs): a published row holds a lease at most
   *  a minute (0097), so a source read every 5 minutes renews it in between. The lease lasts three
   *  renewals, as a Sheet's lasts three reads. */
  renewMs?: number;
  shape: SheetShape;
  /** This page, among the browser's tabs. */
  tab: string;
  /** The tree this page writes: switching it starts a fresh snapshot. */
  world: string;
  io: SheetReaderIo;
  /** The connected paths now: read at every read, so a new connection is written at once. */
  connected: () => ReadonlySet<string>;
  /** The text in the form the fields connected to a path take it, or null when one cannot hold
   *  it; absent, every text is written as it is. */
  accept?: (path: string, text: string) => string | null;
  /** The graphics that follow this source, so that one with a broken cell can wait whole. */
  graphics?: () => FollowedGraphic[];
  /** What the production's data shows now, by path; null while this page has not read it. */
  shown?: () => ((path: string) => string | undefined) | null;
  /** Read that data anew: asked while a graphic waits, since another page may have let it go. */
  readShown?: () => Promise<unknown>;
  paused: () => boolean;
  /** The writer behind this browser's own lease (productionDataSession.applySourcePatch): true when
   *  the write landed, false when nothing did, or the paths it left out while the rest landed. */
  write: (patch: JsonObject) => Promise<boolean | string[]>;
  /** The message-candidate consumer: rows only, and no way to write. */
  inbox?: (rows: readonly (readonly string[])[]) => void;
  onStatus: (status: SheetStatus) => void;
}

export interface SheetReader {
  /** Read now rather than at the next interval (Connect, Resume). */
  poke: () => void;
  /** Stop for good: an answer still in flight writes nothing, and the lease is let go. */
  stop: () => void;
  /** Let the lease go now and claim it again at the next read: the page is going away (a reload
   *  or a closed tab runs no cleanup), so the next page or the tick need not wait out the lease. */
  release: () => void;
  /** This page holds the source's lease as of its last read (the inbox consumer's fence). */
  holds: () => boolean;
  /** The claim this page holds as of its last read, or null: the same id through renewals, a new
   *  one after the lease lapsed or went to another reader. */
  claim: () => string | null;
}

export const initialStatus = (reader: SheetStatus['reader']): SheetStatus => ({
  state: 'waiting',
  reader,
  checkedAt: null,
  changedAt: null,
  failingSince: null,
  error: null,
  fix: null,
  missed: 0,
  stale: false,
  problems: [],
});

/** A missed read: the values hold, and three in a row mark the data stale (sheet AC-6). */
export function missedStatus(before: SheetStatus, read: { error: string; fix: string }, now: number, reader: SheetStatus['reader']): SheetStatus {
  const missed = before.missed + 1;
  return {
    ...before,
    state: 'failing',
    reader,
    failingSince: before.failingSince ?? now,
    error: read.error,
    fix: read.fix,
    missed,
    stale: missed >= SHEET_STALE_MISSES,
  };
}

/** The first cell of the hidden tab in the file with a show's cues (./cueBook.ts). */
export const CUES_MARK = 'NoaCG cues';

/**
 * The values a read did not bring, in words, `missing` by name: a line each, or one for a linked file without
 * most of them (#4829), which is another file or one whose names were changed. Only the words differ.
 */
function missingWords(missing: readonly string[], source: { sourceId: string; shape: SheetShape; connected: ReadonlySet<string> }): string[] {
  const of = source.shape === 'values' ? [...source.connected].filter((p) => p.startsWith(`${sourcePrefix(source.sourceId, 'file')}.`)).length : 0;
  if (of > 0 && missing.length >= 3 && missing.length * 2 > of) {
    return [`${missing.length} of the ${of} values the graphics follow are not in this file, such as “${missing[0]}”, so they keep what they have. If it is another file, save the right one here again. If names were changed in it, change them back`];
  }
  return missing.map((name) => `${name} is missing from the tab, so it keeps its value`);
}

/** A good read: checked now, changed now only when the tab's content moved, and what it could
 *  not use said plainly. Clears stale, even when nothing changed. */
export function readStatus(
  before: SheetReadState,
  content: SheetContent,
  writes: Pick<ReturnType<typeof sheetWrites>, 'missing' | 'unfit'>,
  now: number,
  reader: SheetStatus['reader'],
  source: Parameters<typeof missingWords>[1],
): { status: SheetStatus; fingerprint: string } {
  const fingerprint = JSON.stringify(content.leaves);
  const missing = missingWords(writes.missing.filter((leaf) => !content.held?.includes(leaf)).map((leaf) => leaf.replace(/^values\./, '')), source);
  // The page shows the first few, so what says the most comes first.
  const problems = [
    ...(missing.length === 1 ? missing : []),
    ...writes.unfit.map((leaf) => `${leaf.replace(/^values\./, '')} holds “${content.leaves[leaf]}”, which not every field connected to it can show, so it keeps its value`),
    ...content.problems,
    ...(missing.length === 1 ? [] : missing),
  ];
  const status: SheetStatus = {
    ...initialStatus(reader),
    state: content.empty ? 'empty' : 'ok',
    checkedAt: now,
    changedAt: before.content === fingerprint ? before.status.changedAt ?? now : now,
    problems,
    ...(before.status.closedPage === undefined ? {} : { closedPage: before.status.closedPage }),
  };
  return { status, fingerprint };
}

/**
 * What waited is all on screen (the operator pressed "Show the new values"): it counts as written, so a
 * value the operator changes afterwards holds until its cell changes, through a pause as well. A reader that did not know
 * the screen may have held what was there already: that is no press, and nothing is remembered of it.
 */
function letThrough(held: SheetReadState, shown: ((path: string) => string | undefined) | undefined): SheetReadState {
  const { waiting, ...status } = held.status;
  if (!waiting || !shown || Object.keys(waiting.writes).length === 0 || Object.entries(waiting.writes).some(([path, text]) => shown(path) !== text)) return held;
  const said = new Set(waitingWords(waiting));
  const quiet = { ...status, problems: status.problems.filter((p) => !said.has(p)) };
  if (waiting.blind) return { ...held, status: quiet };
  const notes = Object.fromEntries(waiting.graphics.filter((w) => w.lost).map((w) => [shownKey(w.graphic), namesNote(w)]));
  return { ...held, snapshot: { ...held.snapshot, ...waiting.writes, ...notes }, status: quiet };
}

/**
 * What one read comes to, for the browser reader and the server tick alike: the state to keep and
 * the changed paths as text by path. A failed read keeps the snapshot and counts a miss.
 */
export function nextReadState(
  before: SheetReadState,
  result: SourceRead,
  source: {
    sourceId: string;
    shape: SheetShape;
    connected: ReadonlySet<string>;
    accept?: (path: string, text: string) => string | null;
    project?: SourceProject;
    graphics?: readonly FollowedGraphic[];
    shown?: (path: string) => string | undefined;
  },
  now: number,
  reader: SheetStatus['reader'],
): { next: SheetReadState; writes: Record<string, string> } {
  const held = letThrough(before, source.shown);
  if (!result.ok) return { next: { ...held, status: missedStatus(held.status, result, now, reader) }, writes: {} };
  if ('payload' in result) {
    if (!source.project) return { next: { ...held, status: missedStatus(held.status, { error: 'this source is not read here', fix: 'Connect it again.' }, now, reader) }, writes: {} };
    return projectedState(held, source.project(result.payload, held.snapshot), source, now, reader);
  }
  const content = sheetContent(source.shape, result.rows, result.noValue, result.blanks);
  const written = sheetWrites(source.sourceId, content, source.connected, held.snapshot, source.accept);
  const whole = source.shape === 'values' && source.graphics ? wholeGraphics(held, content, written, source.graphics, source) : null;
  const { status, fingerprint } = readStatus(held, content, written, now, reader, source);
  // The cues file has a hidden tab of the live file's name, so it is read here: what it holds is no value.
  if (source.shape === 'values' && result.rows[0]?.[0] === CUES_MARK && [...source.connected].some((p) => p.startsWith(`${sourcePrefix(source.sourceId, 'file')}.`))) {
    status.problems = ['This is the file with the show’s cues, not the live file. Save the live file here again. The graphics keep their values'];
  }
  if (whole?.waiting) {
    status.waiting = whole.waiting;
    status.problems = [...waitingWords(whole.waiting), ...status.problems];
  }
  const snapshot = whole ? whole.snapshot : written.snapshot;
  const writes: Record<string, string> = {};
  for (const [path, text] of Object.entries(snapshot)) if (!isMemoryKey(path) && held.snapshot[path] !== text) writes[path] = text;
  return { next: { snapshot, content: fingerprint, status }, writes };
}

/** What a read of named values keeps back for the graphics that wait (./wholeGraphic.ts), and the
 *  snapshot without it. */
function wholeGraphics(
  held: SheetReadState,
  content: SheetContent,
  written: ReturnType<typeof sheetWrites>,
  graphics: readonly FollowedGraphic[],
  source: { sourceId: string; connected: ReadonlySet<string>; shown?: (path: string) => string | undefined },
): { waiting: Waiting | null; snapshot: Record<string, string> } {
  const leafOf = (path: string) => path.split('.').slice(2).join('.');
  const none = new Set([...written.missing, ...written.unfit]);
  const read: Record<string, string> = {};
  for (const [path, text] of Object.entries(written.snapshot)) if (!none.has(leafOf(path))) read[path] = text;
  const nameOf = (path: string) => leafOf(path).replace(/^values\./, '');
  const { waiting, keep, memory } = waitingGraphics({
    graphics,
    read,
    cause: (path) => content.why?.[leafOf(path)] ?? `${nameOf(path)} (${content.leaves[leafOf(path)] === undefined ? 'missing' : `“${content.leaves[leafOf(path)].slice(0, 20)}”`})`,
    nameOf,
    snapshot: held.snapshot,
    shown: source.shown,
    before: held.status.waiting,
  });
  const snapshot: Record<string, string> = { ...memory };
  for (const [path, text] of Object.entries(written.snapshot)) {
    const kept = keep.has(path) ? held.snapshot[path] : text;
    if (kept !== undefined) snapshot[path] = kept;
  }
  return { waiting, snapshot };
}

/**
 * A JSON read as one snapshot (obs-scenes OS5a, R6): every connected path the projection gives a
 * value is written when it differs from what this source last wrote, so an operator's value holds
 * until the source's changes; a path it gives none keeps its snapshot and its field its value.
 * Checked now; changed now only when the payload's fingerprint moved.
 */
function projectedState(
  held: SheetReadState,
  read: ProjectedRead,
  source: { sourceId: string; connected: ReadonlySet<string> },
  now: number,
  reader: SheetStatus['reader'],
): { next: SheetReadState; writes: Record<string, string> } {
  const snapshot: Record<string, string> = {};
  const writes: Record<string, string> = {};
  for (const path of [...source.connected].sort()) {
    if (!isSourcePath(source.sourceId, path)) continue;
    const value = read.writes[path];
    if (value === undefined) {
      if (held.snapshot[path] !== undefined) snapshot[path] = held.snapshot[path];
      continue;
    }
    snapshot[path] = value;
    if (held.snapshot[path] !== value) writes[path] = value;
  }
  // The projection's memory travels with the snapshot, through a handover and the published row.
  for (const [key, value] of Object.entries(held.snapshot)) if (isMemoryKey(key)) snapshot[key] = value;
  for (const [key, value] of Object.entries(read.memory ?? {})) {
    if (!isMemoryKey(key)) continue;
    if (value === null) delete snapshot[key];
    else snapshot[key] = value;
  }
  const status: SheetStatus = {
    ...initialStatus(reader),
    state: 'ok',
    checkedAt: now,
    changedAt: held.content === read.fingerprint ? (held.status.changedAt ?? now) : now,
    problems: read.problems,
    ...(read.choices ? { choices: read.choices } : read.choices === undefined && held.status.choices ? { choices: held.status.choices } : {}),
    ...(held.status.closedPage === undefined ? {} : { closedPage: held.status.closedPage }),
  };
  return { next: { snapshot, content: read.fingerprint, status }, writes };
}

/** Text by path as one merge patch. */
export function patchOf(writes: Record<string, string>): JsonObject {
  let patch: JsonObject = {};
  for (const [path, text] of Object.entries(writes)) {
    const one = patchForPath(path, text);
    if (one) patch = mergePatch(patch, one) as JsonObject;
  }
  return patch;
}

/** A read that threw where none should: a fault of ours, said as a missed read. */
const FAULT = { ok: false as const, error: 'the read stopped on an unexpected error', fix: 'Reading carries on by itself.' };

let claims = 0;

/** A reader's lease: three of its renewals (its reads, for a Sheet), so a closed tab hands over soon. */
export const leaseOf = (o: Pick<SheetReaderOptions, 'everyMs' | 'renewMs'>): number => 3 * (o.renewMs ?? o.everyMs ?? SHEET_READ_MS);

/** The unpublished lease: this browser's storage, shared by its tabs. */
function localLeaseDoor(o: SheetReaderOptions, alive: () => boolean): SheetLeaseDoor {
  const { io } = o;
  // When the browser's storage refuses the lease (full, or private mode), this page keeps its lease
  // in memory and goes on reading: an open page never stands down silently. Tabs then cannot see
  // each other's lease, so two such tabs may both read; their writes are the same values.
  let memory: SheetLease | null = null;
  const readLease = (): SheetLease | null => memory ?? io.readLease(o.key);
  const writeLease = (lease: SheetLease): void => {
    if (memory || io.writeLease(o.key, lease) === false) memory = lease;
  };
  /** Still ours, unstopped, with this claim. */
  const ours = (claimId: string): SheetLease | null => {
    if (!alive()) return null;
    const lease = readLease();
    return lease && lease.owner === o.tab && lease.claim === claimId && lease.until > io.now() ? lease : null;
  };
  return {
    claim: async () => {
      const now = io.now();
      const held = readLease();
      if (held && held.owner !== o.tab && held.until > now) return { held: false, status: held.status, reader: 'other' };
      const mine = held?.owner === o.tab && held.until > now;
      const fresh = held && held.world === o.world;
      const lease: SheetLease = {
        owner: o.tab,
        claim: mine ? held.claim : `${o.tab}:${(claims += 1)}`,
        until: now + leaseOf(o),
        world: o.world,
        snapshot: fresh ? held.snapshot : {},
        content: fresh ? held.content : null,
        status: { ...(fresh ? held.status : initialStatus('this')), reader: 'this' },
      };
      writeLease(lease);
      // Two tabs claiming in one moment: the storage holds one of them, and the other stands down.
      if (readLease()?.claim !== lease.claim) return { held: false, status: readLease()?.status ?? null, reader: 'other' };
      return { held: true, claim: lease.claim, state: lease };
    },
    settle: async (claimId, writes, next) => {
      let held = ours(claimId);
      if (!held) return false;
      let snapshot = next.snapshot;
      if (Object.keys(writes).length > 0) {
        const landed = await o.write(patchOf(writes));
        held = ours(claimId);
        if (!held) return false;
        // What did not land is tried again: the snapshot keeps what was there before for it.
        if (!landed) snapshot = { ...held.snapshot };
        else if (Array.isArray(landed)) {
          snapshot = { ...snapshot };
          for (const path of landed) {
            if (held.snapshot[path] === undefined) delete snapshot[path];
            else snapshot[path] = held.snapshot[path];
          }
        }
      }
      writeLease({ ...held, until: io.now() + leaseOf(o), ...next, snapshot });
      return true;
    },
    release: () => {
      const lease = readLease();
      if (lease?.owner === o.tab) writeLease({ ...lease, until: 0 });
    },
  };
}

/** How long a read waits for `readShown` before it goes with what the page holds. */
const SHOWN_WAIT_MS = 3000;

export function createSheetReader(o: SheetReaderOptions): SheetReader {
  const { io } = o;
  const every = o.everyMs ?? SHEET_READ_MS;
  const renew = o.renewMs ?? every;
  /** When this page last read, and whether the next turn must read whatever the time (Connect, Resume). */
  let lastRead: number | null = null;
  let forced = false;
  let stopped = false;
  let timer: unknown = null;
  let busy = false;
  let last: string | null = null;
  let door = io.door ?? localLeaseDoor(o, () => !stopped);
  /** The claim this page holds, as far as it knows: renewed at every read. */
  let claimId: string | null = null;
  /** What the line last said, for a lease the door could not reach. */
  let shown: SheetStatus | null = null;
  /** This page's own last reason it could not read (`canRead`), so its missed reads keep counting
   *  while it briefly shows another page's status. */
  let unable: SheetStatus | null = null;

  const report = (status: SheetStatus) => {
    const text = JSON.stringify(status);
    shown = status;
    if (text === last) return;
    last = text;
    o.onStatus(status);
  };

  const schedule = (ms: number) => {
    if (stopped) return;
    if (timer !== null) io.clearTimer(timer);
    timer = io.setTimer(() => {
      timer = null;
      void tick();
    }, ms);
  };

  const tick = async () => {
    if (stopped || busy) return;
    busy = true;
    try {
      await read();
    } catch (error) {
      // Nothing thrown inside a read may end the reading: the next read is set first, then the line
      // says this one was missed, and the error still reaches the browser's own error reporting.
      if (!stopped) {
        schedule(renew);
        report(missedStatus(shown ?? initialStatus('this'), FAULT, io.now(), 'this'));
        handOver();
      }
      io.reportError(error);
    } finally {
      busy = false;
    }
  };

  /** After an exception: the lease goes, so a page this fault does not reach (or the tick) can read
   *  instead; with no other reader, this page claims it again at its next read. */
  const handOver = () => {
    claimId = null;
    door.release();
  };

  const read = async () => {
    const started = io.now();
    // Asked under the read's own timeout, so a check that hangs never keeps the reader busy.
    let cannot: { error: string; fix: string } | null = null;
    if (o.canRead) {
      const ask = new AbortController();
      const cut = io.setTimer(() => ask.abort(), o.timeoutMs ?? SHEET_TIMEOUT_MS);
      try {
        cannot = await o.canRead(ask.signal).catch(() => null);
      } finally {
        io.clearTimer(cut);
      }
    }
    if (stopped) return;
    if (cannot) {
      // This page cannot read: it never keeps the lease. When another page holds it, its status is
      // the source's; otherwise nothing reads, so this page's reason counts as a missed read and
      // the data goes stale after three, as for a failed read.
      const peek = await door.claim(claimId).catch(() => null);
      if (stopped) return;
      claimId = null;
      if (peek && !peek.held) {
        report({ ...(peek.status ?? initialStatus(peek.reader)), reader: peek.reader });
      } else {
        door.release();
        const before = unable ?? initialStatus('this');
        if (o.paused() || peek?.paused) report({ ...before, state: 'paused' });
        else report((unable = missedStatus(before, cannot, io.now(), 'this')));
      }
      // As after a read: a check that hung for its timeout tries again at once, so it goes stale on
      // a Sheet's clock; one that failed fast keeps the cadence.
      schedule(Math.max(0, started + renew - io.now()));
      return;
    }
    unable = null;
    const answer = await door.claim(claimId).catch((error: Error) => error);
    if (stopped) return;
    if (answer instanceof Error && (answer as { code?: string }).code === 'no_lease') {
      // An instance that has not run migration 0097 (or holds it back while outputs are live):
      // this browser's own lease and the operator door, as before published leases existed.
      door = localLeaseDoor(o, () => !stopped);
      claimId = null;
      schedule(0);
      return;
    }
    if (answer instanceof Error) {
      // The published lease could not be reached (offline, or an instance behind on its
      // migrations): a missed read, said as one, so the line goes stale rather than silent.
      claimId = null;
      const fix = 'Reading carries on by itself.';
      report(missedStatus(shown ?? initialStatus('this'), { error: `the published production did not answer (${answer.message})`, fix }, io.now(), 'this'));
      schedule(renew);
      return;
    }
    if (!answer.held) {
      claimId = null;
      report({ ...(answer.status ?? initialStatus(answer.reader)), reader: answer.reader });
      schedule(renew);
      return;
    }
    claimId = answer.claim;
    if (answer.state.status.waiting && o.readShown) {
      let late: unknown;
      const waited = new Promise<void>((resolve) => (late = io.setTimer(resolve, SHOWN_WAIT_MS)));
      await Promise.race([o.readShown().catch(() => undefined), waited]);
      io.clearTimer(late);
      if (stopped) return;
    }
    const held = letThrough(answer.state, o.shown?.() ?? undefined);
    // Paused here, or on the published row by another page.
    if (o.paused() || answer.paused) {
      // Paused keeps the snapshot as it was, so Resume writes only what changed meanwhile.
      const status: SheetStatus = { ...held.status, state: 'paused', reader: 'this' };
      await door.settle(answer.claim, {}, { ...held, status }).catch(() => false);
      if (!stopped) report(status);
      schedule(renew);
      return;
    }
    // Between reads, the claim above has only renewed the lease.
    if (!forced && lastRead !== null && io.now() - lastRead < every) {
      schedule(Math.min(renew, lastRead + every - io.now()));
      return;
    }
    forced = false;
    lastRead = started;
    const abort = new AbortController();
    const cut = io.setTimer(() => abort.abort(), o.timeoutMs ?? SHEET_TIMEOUT_MS);
    let result: SourceRead;
    try {
      result = o.read ? await o.read(abort.signal) : await readSheet(io.fetch, o.link!, abort.signal);
    } catch (error) {
      io.reportError(error);
      result = FAULT;
    } finally {
      io.clearTimer(cut);
    }
    // Stopped or paused while the read was in flight: this answer writes nothing. A handover
    // meanwhile is the door's to find, in the same step as the write.
    if (stopped) return;
    if (o.paused()) {
      schedule(0);
      return;
    }
    let turned: ReturnType<typeof nextReadState>;
    try {
      turned = nextReadState(held, result, { ...o, connected: o.connected(), graphics: o.graphics?.(), shown: o.shown?.() ?? undefined }, io.now(), 'this');
    } catch (error) {
      // Kept with the lease like any missed read, so the next reader goes on counting from it.
      io.reportError(error);
      result = FAULT;
      turned = { next: { ...held, status: missedStatus(held.status, FAULT, io.now(), 'this') }, writes: {} };
    }
    const { next, writes } = turned;
    const kept = await door.settle(answer.claim, writes, next);
    if (stopped) return;
    if (!kept) {
      // Handed over, disconnected or let go meanwhile: claim again at the next read, and show the
      // owner's status then rather than inventing one now.
      claimId = null;
      schedule(renew);
      return;
    }
    // Only the lease's holder feeds the inbox: an old owner's late read would put back what the
    // new owner's newer read took out.
    if (result.ok && 'rows' in result && o.inbox) o.inbox(result.rows.map((r) => Object.freeze([...r])));
    report(next.status);
    if (result === FAULT) {
      // Not at once, however late the read was: the lease let go must reach the published row first.
      schedule(renew);
      handOver();
      return;
    }
    schedule(Math.max(0, started + renew - io.now()));
  };

  schedule(0);
  return {
    poke: () => {
      forced = true;
      schedule(0);
    },
    holds: () => !stopped && claimId !== null,
    claim: () => (stopped ? null : claimId),
    stop: () => {
      if (stopped) return;
      stopped = true;
      if (timer !== null) io.clearTimer(timer);
      // Let the lease go at once, so another open tab, or the tick, takes over at its next read.
      door.release();
    },
    release: () => {
      if (stopped) return;
      claimId = null;
      door.release();
    },
  };
}

/**
 * ONE WRITE AT A TIME, THE NEWEST VALUE LAST: how a page keeps a published row's sources in step
 * with its own (ProductionPage, data-sources C2). A value pushed while a write is in flight waits
 * for it and replaces any value still waiting, so a slow Pause can never land after the Resume
 * that followed it. A failed write is tried again after `retryMs`, unless a newer value is waiting.
 */
export function latestWriter<T>(
  write: (value: T) => Promise<void>,
  io: Pick<SheetReaderIo, 'setTimer' | 'clearTimer'> & { retryMs: number; failed: (error: Error) => void },
): { push: (value: T) => void; stop: () => void } {
  let waiting: { value: T } | null = null;
  let busy = false;
  let stopped = false;
  let timer: unknown = null;
  const pump = () => {
    if (busy || stopped || !waiting) return;
    const { value } = waiting;
    waiting = null;
    busy = true;
    write(value).then(
      () => {
        busy = false;
        pump();
      },
      (error: Error) => {
        busy = false;
        if (stopped) return;
        waiting ??= { value };
        io.failed(error);
        if (timer !== null) io.clearTimer(timer);
        timer = io.setTimer(() => {
          timer = null;
          pump();
        }, io.retryMs);
      },
    );
  };
  return {
    push: (value) => {
      waiting = { value };
      pump();
    },
    stop: () => {
      stopped = true;
      if (timer !== null) io.clearTimer(timer);
    },
  };
}

// ── The page's view of its readers ────────────────────────────────────────────

/** Each source's status, held outside React so a read every 5 s re-renders only the lines that
 *  show it, never the page. `poke` asks a source's reader to read now. */
export interface SourceStatusStore {
  get: (sourceId: string) => SheetStatus | undefined;
  set: (sourceId: string, status: SheetStatus | undefined) => void;
  subscribe: (listener: () => void) => () => void;
  poke: (sourceId: string) => void;
  /** The page's readers answer pokes through this. */
  onPoke: (handler: (sourceId: string) => void) => void;
}

export function createSourceStatusStore(): SourceStatusStore {
  const statuses = new Map<string, SheetStatus>();
  const listeners = new Set<() => void>();
  let poker: (sourceId: string) => void = () => {};
  return {
    get: (id) => statuses.get(id),
    set: (id, status) => {
      if (status) statuses.set(id, status);
      else statuses.delete(id);
      for (const listener of [...listeners]) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    poke: (id) => poker(id),
    onPoke: (handler) => {
      poker = handler;
    },
  };
}
