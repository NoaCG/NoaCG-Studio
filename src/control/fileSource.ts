// A LOCAL FILE AS A SOURCE (issue #2184): a CSV, Excel (.xlsx), text or JSON file on the operator's
// computer, chosen in Chrome's file picker and re-read while the production page is open.
//
// It is one more kind of source to the Sheet reader (./sheetSource.ts), the way a news feed is
// (./feedSource.ts): the same 5-second cadence and 10-second timeout, the same lease, diff,
// stale rule and Pause, the same format adapters and the same write road through the operator's
// door with its limits. Only the read differs: instead of fetching a tab's CSV it asks the file
// handle for the file, and reads it again only when the file's lastModified (or size) moved, so
// an unchanged file costs a stat every 5 s and writes nothing.
//
// The handle itself cannot travel with the production (it is this browser's, for this computer),
// so it is kept in this browser's IndexedDB under the source's id (./fileHandles.ts), and the
// source record holds only the file's name, its format and the shape its rows take. Chrome asks
// for permission again after a reload: until the operator grants it with one click the read fails
// with FILE_PERMISSION, the values hold, and three misses mark the data stale. The link is never
// dropped.
//
// .xlsx is read here with JSZip, already a dependency for exports and imports: a workbook is a
// zip of XML parts, and one sheet's cells, its shared strings and its date formats are all a
// broadcast list needs. No spreadsheet library is added.
//
// The sheet is the one the operator chose, found by its name and by nothing else: a program that
// writes the workbook anew can number its sheets differently (docs/work-specs/file-and-excel-sources,
// D4). A source saved before there was a choice names no sheet and reads the first. A text file is
// one list or one value (D2). A JSON file's payload goes through the evaluator a JSON address uses
// (./jsonSource.ts `projectJson`, D3), with the lists and mapping its record holds.
//
// A file is another program's, so it can be met at a bad moment (issue #4059). A changed file is
// used once its size and time have stopped moving, one written all the time is used between two
// writes, and one found empty must still be empty at the next read before it clears anything. Excel
// saves by deleting the old file and naming a new one after it, so a file that is not there is looked
// for again for a moment before it is said to be gone (issue #4595). Text
// is decoded by what the bytes are (../model/decodeText.ts). An Excel cell holding an error, or a
// formula saved without its result, has no value: it is named, never shown. A CSV holds an error as
// its word, so a cell that is exactly one of those words has no value either (issue #4121).
//
// Pure and Node-importable: scripts/file-source.test.mjs drives it with fake handles and a fake
// clock.

import type JSZipType from 'jszip';
import { detectSeparator, parseDelimited } from '../model/csv.js';
import { decodeText } from '../model/decodeText.js';
import { pastedCells } from './contentFormats.js';
import { canonicalJson, type JsonValue } from './externalSource.js';
import { createSheetReader, withoutErrors, type Cell, type NoValueCell, type SheetRead, type SheetReader, type SheetReaderOptions, type SheetShape, type SourceProject, type SourceRead } from './sheetSource.js';

/** The largest file read, as the server reads at most this much of a Sheet tab (api/_lib/dataTick.ts READ_BYTES). */
export const FILE_MAX_BYTES = 1_000_000;
/** The most cells a workbook's sheet may fill, empty ones between included: as many as a
 *  1 MB CSV of one-character cells holds. */
export const XLSX_MAX_CELLS = 500_000;
/** The most text a workbook may unpack to: a small zip can hold a very large sheet. */
export const XLSX_MAX_CHARS = 20_000_000;

/** How long a changed file's size and time must stay the same before it is used. */
export const FILE_SETTLE_MS = 500;
/** How many times one read looks again at a file that keeps changing, or that is not there. */
const SETTLE_LOOKS = 5;

export type FileFormat = 'csv' | 'xlsx' | 'text' | 'json';

/** The formats the picker offers, by extension. */
export const FILE_PICKER_TYPES = [
  {
    description: 'Excel, CSV, text or JSON',
    accept: {
      'text/csv': ['.csv'],
      'text/tab-separated-values': ['.tsv'],
      'text/plain': ['.txt'],
      'application/json': ['.json'],
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'],
    },
  },
];

/** A file's format from its name, or null when it is none of them. */
export function fileFormatOf(name: string): FileFormat | null {
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase();
  return ext === 'csv' || ext === 'tsv' ? 'csv' : ext === 'xlsx' ? 'xlsx' : ext === 'txt' ? 'text' : ext === 'json' ? 'json' : null;
}

/** What a file source's record says about its file (model/shows.ts `FileShowSource`). */
export interface FileChoice {
  name: string;
  file?: string;
  format: FileFormat;
  sheet?: string;
}

/**
 * The record of a chosen file. A production page opened before sheets could be chosen would read the
 * first sheet in place of the chosen one, so for a chosen sheet `name`, which that page compares with
 * the file it is given, holds what no Windows file can be called, and `file` the file's own name.
 * A JSON file likewise, which an earlier page would read as a CSV.
 */
export function fileChoice(file: string, format: FileFormat, sheet?: string): FileChoice {
  if (format === 'json') return { name: `${file} > JSON`, file, format };
  return sheet === undefined ? { name: file, format } : { name: `${file} > ${sheet}`, file, format, sheet };
}

/** The file's own name. */
export const fileNameOf = (c: Pick<FileChoice, 'name' | 'file'>): string => c.file ?? c.name;

/** Where a source's handle is kept in this browser (./fileHandles.ts): one that an older page cannot
 *  read right, a chosen sheet or a text file, or a JSON file, under a key that page does not look for. */
export const fileHandleKey = (sourceId: string, c: Pick<FileChoice, 'format' | 'sheet'>): string =>
  c.format === 'json' ? `${sourceId}:3` : c.sheet !== undefined || c.format === 'text' ? `${sourceId}:2` : sourceId;

// ── The handle, as much of it as a read uses ──────────────────────────────────

export interface FileLike {
  name: string;
  size: number;
  lastModified: number;
  arrayBuffer: () => Promise<ArrayBuffer>;
}

export interface FileHandleLike {
  name: string;
  getFile: () => Promise<FileLike>;
  queryPermission?: (d: { mode: 'read' }) => Promise<PermissionState>;
  requestPermission?: (d: { mode: 'read' }) => Promise<PermissionState>;
}

/** What the read says when this browser has the handle but Chrome wants permission again. The
 *  status line matches on it to offer the one-click Allow. */
export const FILE_PERMISSION = 'needs your permission to read it again';
/** What the read says when this browser has no handle for the source (another computer, or the
 *  browser's site data was cleared). The status line offers Choose the file. */
export const FILE_NOT_HERE = 'this computer has not chosen the file';
/** What the read says when the chosen file is no longer where it was (moved or deleted): choosing
 *  it again under the same source keeps every connection. */
export const FILE_GONE = 'can’t find the file (moved, renamed or deleted)';
/** Choose the file… takes only a file of the same name, so a renamed file is named back first. */
export const GONE_FIX = 'Put it back under the same name, or choose it where it is now.';

export const FILE_TOO_LARGE = { error: 'the file is larger than 1 MB', fix: 'Keep it under 1 MB, or move older rows to another file.' };

/** Thrown by a handle that knows itself why this page cannot have the file (./bridgeFile.ts). */
export class FileRefusal extends Error {
  readonly answer: { error: string; fix: string };
  constructor(answer: { error: string; fix: string }) {
    super(answer.error);
    this.answer = answer;
  }
}

/** Whether a failing status needs the operator's click, and which. */
export function fileAsk(error: string | null | undefined): 'allow' | 'choose' | null {
  return error === FILE_PERMISSION ? 'allow' : error === FILE_NOT_HERE || error === FILE_GONE ? 'choose' : null;
}

// ── Parsing ───────────────────────────────────────────────────────────────────

/** A CSV file's rows: a BOM dropped, and its separator found (a comma, or the semicolon European
 *  Excel writes, or a tab, which wins in a .tsv that has one). Blank rows stay where they are, as in a Sheet's export. */
export function parseCsvFile(text: string, name = ''): string[][] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  return parseDelimited(src, /\.tsv$/i.test(name) && src.includes('\t') ? '\t' : detectSeparator(src));
}

/**
 * A text file's rows in the shape its graphic takes: for a list, its lines as Paste rows reads them;
 * else one value, the whole text without its last line breaks, named after the file, so
 * `home_score.txt` holds "home score".
 */
export function readTextFile(text: string, name: string, shape: SheetShape): SheetRead & { ok: true } {
  return withoutErrors(shape === 'values' ? [['Name', 'Value'], [textFileLabel(name), text.replace(/[\r\n]+$/, '')]] : pastedCells(text));
}

/** What a text file's one value is called. */
export function textFileLabel(name: string): string {
  const words = (s: string) => s.replace(/[_.]+/g, ' ').trim();
  const stem = words(name.replace(/\.[^.]*$/, ''));
  // A name of digits alone cannot be a value's (sheetSource `keyOf`), so it keeps its extension.
  return stem === '' || /^\d+$/.test(stem) ? words(name) : stem;
}

export const readCsvFile = (text: string, name?: string): SheetRead & { ok: true } => withoutErrors(parseCsvFile(text, name));

/** A JSON file's payload, or why it has none: one half written never parses. */
export function readJsonFile(text: string): SourceRead {
  if (text.trim() === '') return { ok: false, error: 'the file is empty', fix: 'Reading carries on by itself.' };
  try {
    const payload = JSON.parse(text) as JsonValue;
    // Nesting deep enough to exhaust the stack: JSON.parse takes it, the evaluator would not.
    canonicalJson(payload);
    return { ok: true, payload };
  } catch {
    return { ok: false, error: 'can’t read it as JSON', fix: 'Check the file in the program that writes it. Reading carries on by itself.' };
  }
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** XML text as the cell holds it: entities, and Excel's own `_x000D_` escapes. */
export function xmlText(raw: string): string {
  return raw
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) =>
      e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : (ENTITIES[e] ?? m),
    )
    .replace(/_x([0-9a-f]{4})_/gi, (_m, h: string) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\r\n?/g, '\n');
}

export const attrs = (text: string): Record<string, string> => {
  const out: Record<string, string> = {};
  // A relationship id is `r:id` whatever its namespace prefix.
  for (const m of text.matchAll(/([\w:]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) out[/:id$/.test(m[1]) ? 'r:id' : m[1]] = m[2] ?? m[3];
  return out;
};

/** Every `<t>` run of a string item, phonetic guides left out. */
const runs = (xml: string): string =>
  xmlText(
    [...xml.replace(/<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g, '').matchAll(/<(?:\w+:)?t\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?t>)/g)]
      .map((m) => m[1] ?? '')
      .join(''),
  );

/** Excel's built-in date and time formats. */
const DATE_FORMATS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58]);
const PERCENT_FORMATS = new Set([9, 10]);

type CellFormat = { date: boolean; time: boolean; seconds: boolean; percent: boolean };

function cellFormats(styles: string | null): CellFormat[] {
  if (!styles) return [];
  const codes = new Map<number, string>();
  for (const m of styles.matchAll(/<(?:\w+:)?numFmt\b([^>]*)\/?>/g)) {
    const a = attrs(m[1]);
    if (a.numFmtId) codes.set(Number(a.numFmtId), xmlText(a.formatCode ?? ''));
  }
  const xfs = /<(?:\w+:)?cellXfs\b[^>]*>([\s\S]*?)<\/(?:\w+:)?cellXfs>/.exec(styles)?.[1] ?? '';
  return [...xfs.matchAll(/<(?:\w+:)?xf\b([^>]*?)(?:\/>|>)/g)].map((m) => {
    const id = Number(attrs(m[1]).numFmtId ?? 0);
    // A custom code's letters outside its quoted text and [colour] or [$-locale] brackets.
    const code = (codes.get(id) ?? '').replace(/"[^"]*"|\[[^\]]*\]|\\./g, '').toLowerCase();
    const custom = codes.has(id) && !DATE_FORMATS.has(id);
    const percent = PERCENT_FORMATS.has(id) || (custom && code.includes('%'));
    const timeLike = custom ? /[hs]/.test(code) : [18, 19, 20, 21, 22, 45, 46, 47].includes(id);
    const dateLike = custom ? /[dy]/.test(code) || (/m/.test(code) && !/[hs]/.test(code)) : DATE_FORMATS.has(id) && !(id >= 18 && id <= 21) && !(id >= 45 && id <= 47);
    return { date: dateLike, time: timeLike, seconds: custom ? code.includes('s') : [19, 21, 45, 46, 47].includes(id), percent };
  });
}

/** A number as Excel shows it plainly: no float noise (0.1 + 0.2 is 0.3). */
const plain = (n: number): string => String(Number(n.toPrecision(15)));

const pad = (n: number) => String(n).padStart(2, '0');

/** A date or time serial in the format's terms: 2026-11-06, 19:30, or both. */
function serialText(serial: number, f: CellFormat, date1904: boolean): string {
  const ms = Math.round((serial + (date1904 ? 1462 : 0) - 25569) * 86_400_000);
  const d = new Date(ms);
  const day = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  const time = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}${f.seconds ? `:${pad(d.getUTCSeconds())}` : ''}`;
  if (f.date && f.time) return `${day} ${time}`;
  return f.time ? time : day;
}

/** Column letters to a 0-based index: A is 0, AA is 26. */
export const columnOf = (ref: string): number | null => {
  const letters = /^([A-Z]+)\d*$/i.exec(ref)?.[1]?.toUpperCase();
  if (!letters) return null;
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
};

const TOO_LARGE: SheetRead & { ok: false } = { ok: false, error: 'the workbook is too large to read', fix: 'Keep the file under 1 MB, or move older rows to another file.' };
const NOT_A_WORKBOOK: SheetRead & { ok: false } = { ok: false, error: 'can’t read it as an Excel workbook', fix: 'Save it again as .xlsx or CSV.' };

const sheetGone = (sheet: string): SheetRead & { ok: false } => ({
  ok: false,
  error: `can’t find the sheet “${sheet}”`,
  fix: 'Give the sheet that name again, or choose another one with Connect data… and pick its values there.',
});

/** A workbook's zip, whether its dates count from 1904, and its sheets, before any of them is read. */
export async function openXlsx(bytes: ArrayBuffer | Uint8Array): Promise<{ zip: JSZipType; date1904: boolean; listed: { name: string; hidden: boolean; rel: Record<string, string> | undefined }[] } | (SheetRead & { ok: false })> {
  const JSZip = (await import('jszip')).default;
  let zip: InstanceType<typeof JSZip>;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    return NOT_A_WORKBOOK;
  }
  // What the parts unpack to, from the zip's own directory, before anything is inflated: a small
  // zip can hold a very large sheet. JSZip keeps the size on each entry's (untyped) `_data`.
  const unpacked = Object.values(zip.files).reduce((sum, f) => sum + Number((f as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0), 0);
  if (unpacked > XLSX_MAX_CHARS) return TOO_LARGE;
  const part = async (path: string) => (await zip.file(path)?.async('string')) ?? null;
  const workbook = await part('xl/workbook.xml');
  if (!workbook) return NOT_A_WORKBOOK;
  const date1904 = /<(?:\w+:)?workbookPr\b[^>]*\bdate1904\s*=\s*["'](1|true)["']/.test(workbook);
  const parts = new Map<string, Record<string, string>>();
  for (const m of ((await part('xl/_rels/workbook.xml.rels')) ?? '').matchAll(/<(?:\w+:)?Relationship\b([^>]*?)\/?>/g)) {
    const a = attrs(m[1]);
    parts.set(a.Id, a);
  }
  const listed = [...workbook.matchAll(/<(?:\w+:)?sheet\b([^>]*?)\/?>/g)].map((m) => {
    const a = attrs(m[1]);
    return { name: xmlText(a.name ?? ''), hidden: /hidden$/i.test(a.state ?? ''), rel: parts.get(a['r:id']) };
  });
  return { zip, date1904, listed };
}

/**
 * One sheet of a workbook as rows of text, as a Sheet's CSV export gives them: each cell as
 * Excel shows it plainly (shared and inline strings, numbers without float noise, TRUE/FALSE,
 * dates as 2026-11-06 and times as 19:30), missing rows and cells empty, every row as wide as
 * the widest. An error, and a formula saved without its result, is empty and named in `noValue`.
 *
 * `sheet` names the sheet; null asks for the first visible one, and either way the answer lists the
 * sheets to choose from. Absent, it is the workbook's first sheet, whatever it is called.
 */
export async function parseXlsx(bytes: ArrayBuffer | Uint8Array, sheet?: string | null): Promise<SheetRead> {
  const book = await openXlsx(bytes);
  if (!('zip' in book)) return book;
  const { zip, date1904, listed } = book;
  if (sheet === undefined) return parseSheet(zip, listed[0]?.rel?.Target, true, date1904);
  // A chart on a sheet of its own has no cells.
  const cells = listed.filter((s) => !/\/(chart|dialog)sheet$/i.test(s.rel?.Type ?? ''));
  const visible = cells.filter((s) => !s.hidden);
  const chosen = sheet === null ? (visible[0] ?? cells[0]) : cells.find((s) => s.name === sheet);
  const sheets = visible.map((s) => s.name);
  if (!chosen) return sheet === null ? NOT_A_WORKBOOK : { ...sheetGone(sheet), workbook: { sheets, sheet } };
  return { ...(await parseSheet(zip, chosen.rel?.Target, listed.length === 1, date1904)), workbook: { sheets, sheet: chosen.name } };
}

/** Every sheet of a workbook, hidden ones too, each read as `parseXlsx` reads one. */
export async function parseWorkbook(bytes: ArrayBuffer | Uint8Array): Promise<{ ok: true; sheets: { name: string; hidden: boolean; rows: string[][]; noValue: NoValueCell[] }[] } | (SheetRead & { ok: false })> {
  const book = await openXlsx(bytes);
  if (!('zip' in book)) return book;
  const sheets = [];
  for (const { name, hidden, rel } of book.listed) {
    if (/\/(chart|dialog)sheet$/i.test(rel?.Type ?? '')) continue;
    const read = await parseSheet(book.zip, rel?.Target, book.listed.length === 1, book.date1904);
    if (!read.ok) return read;
    sheets.push({ name, hidden, rows: read.rows, noValue: read.noValue ?? [] });
  }
  return { ok: true, sheets };
}

/** One sheet's cells, from its part in the zip. `only`: with no part of its own to be found, it is the
 *  usual first one. */
async function parseSheet(zip: JSZipType, target: string | undefined, only: boolean, date1904: boolean): Promise<SheetRead> {
  const part = async (path: string) => (await zip.file(path)?.async('string')) ?? null;
  const usual = 'xl/worksheets/sheet1.xml';
  const sheetPath = target ? (target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`) : only ? usual : '';
  const sheetFile = zip.file(sheetPath) ?? (only ? zip.file(usual) : null);
  if (!sheetFile) return NOT_A_WORKBOOK;
  const sheet = await sheetFile.async('string');
  if (sheet.length > XLSX_MAX_CHARS) return TOO_LARGE;
  const shared = [...((await part('xl/sharedStrings.xml')) ?? '').matchAll(/<(?:\w+:)?si\b[^>]*>([\s\S]*?)<\/(?:\w+:)?si>/g)].map((m) => runs(m[1]));
  const formats = cellFormats(await part('xl/styles.xml'));

  // Only cells with text are kept while reading, so a formatting-only cell far to the right or a
  // value far down cannot make the grid; its size is checked before it is built.
  const filled = new Map<number, Map<number, string>>();
  const noValue: NoValueCell[] = [];
  const blanks: Cell[] = [];
  let width = 0;
  let height = 0;
  let nextRow = 0;
  for (const r of sheet.matchAll(/<(?:\w+:)?row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?row>)/g)) {
    const at = Number(attrs(r[1]).r ?? nextRow + 1) - 1;
    if (!Number.isInteger(at) || at < nextRow) continue;
    nextRow = at + 1;
    let nextCol = 0;
    for (const c of (r[2] ?? '').matchAll(/<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
      const a = attrs(c[1]);
      const col = a.r ? (columnOf(a.r) ?? nextCol) : nextCol;
      nextCol = col + 1;
      const inner = c[2] ?? '';
      const v = /<(?:\w+:)?v\b[^>]*>([\s\S]*?)<\/(?:\w+:)?v>/.exec(inner)?.[1];
      // Excel marks a formula whose real result is an empty text `str`; any other has no result.
      const unsaved = !v?.trim() && a.t !== 'str' && a.t !== 'inlineStr' && /<(?:\w+:)?f\b/.test(inner);
      if (a.t === 'e' || unsaved) {
        noValue.push({ row: at, col, why: unsaved ? 'no saved result' : xmlText(v ?? '').trim(), ...(unsaved ? { fills: 'self' as const } : xmlText(v ?? '').trim() === '#SPILL!' ? { fills: 'stopped' as const } : {}) });
        continue;
      }
      let text: string;
      if (a.t === 'inlineStr') text = runs(/<(?:\w+:)?is\b[^>]*>([\s\S]*?)<\/(?:\w+:)?is>/.exec(inner)?.[1] ?? '');
      else if (!v?.trim()) text = v ?? '';
      else if (a.t === 's') text = shared[Number(v)] ?? '';
      else if (a.t === 'b') text = v.trim() === '1' ? 'TRUE' : 'FALSE';
      else if (a.t === 'str') text = xmlText(v);
      else {
        const n = Number(v);
        const f = formats[Number(a.s ?? 0)];
        text = !Number.isFinite(n) ? xmlText(v) : f?.percent ? `${plain(n * 100)}%` : f && (f.date || f.time) && n >= 0 ? serialText(n, f, date1904) : plain(n);
      }
      if (text.trim() === '') {
        if (a.t === 'str') blanks.push({ row: at, col });
        continue;
      }
      if (!filled.has(at)) filled.set(at, new Map());
      filled.get(at)!.set(col, text);
      width = Math.max(width, col + 1);
      height = Math.max(height, at + 1);
    }
  }
  // A Sheet's export ends at its last row with anything in it, as wide as its widest row.
  if (width * height > XLSX_MAX_CELLS) return TOO_LARGE;
  const rows: string[][] = [];
  for (let at = 0; at < height; at += 1) {
    const cells = filled.get(at);
    rows.push(Array.from({ length: width }, (_, col) => cells?.get(col) ?? ''));
  }
  return { ok: true, rows, ...(noValue.length > 0 ? { noValue, ...(blanks.length > 0 ? { blanks } : {}) } : {}) };
}

// ── One read ──────────────────────────────────────────────────────────────────

/** A promise that gives up when the read's 10-second signal fires: file reads do not watch it
 *  themselves, and a stalled one would otherwise keep the reader busy for good. */
function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new DOMException('timed out', 'TimeoutError'));
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(new DOMException('timed out', 'TimeoutError'));
    signal.addEventListener('abort', stop, { once: true });
    work.then(
      (value) => {
        signal.removeEventListener('abort', stop);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', stop);
        reject(error);
      },
    );
  });
}

export const TIMED_OUT = { ok: false as const, error: 'the file did not open in time', fix: 'Reading carries on by itself.' };

const NOT_NOW = { ok: false as const, error: 'can’t read the file just now', fix: 'Reading carries on by itself.' };
const STILL_WRITTEN = { ok: false as const, error: 'the file is still being written', fix: 'Reading carries on by itself.' };
const EMPTY_NOW = { ok: false as const, error: 'the file is empty', fix: 'If it still is at the next read, its fields clear.' };
const CUT_LETTER = { ok: false as const, error: 'the file ends in the middle of a letter', fix: 'If this stays, save it again as UTF-8.' };

const errorName = (error: unknown): string => (error && typeof error === 'object' && 'name' in error ? String((error as { name: unknown }).name) : '');

type FileStamp = Pick<FileLike, 'lastModified' | 'size'>;
const unmoved = (a: FileStamp, b: FileStamp): boolean => a.lastModified === b.lastModified && a.size === b.size;

/**
 * The read a file source's reader runs every 5 s. It looks the handle up (this browser's), checks
 * Chrome still lets the page read it (never asking: a prompt needs the operator's click), and
 * reads and parses the file only when its lastModified or size moved; otherwise it answers the
 * rows it read last, which the reader's diff turns into no write at all.
 *
 * `once` is a single read whose answer the operator looks at (the Connect review): an empty file is
 * then said to be empty at once, with no second read to wait for. `wait` is the clock, for the test.
 * `sheet` is `parseXlsx`'s. A text file is read in its graphic's `shape`, under the file's `name`.
 *
 * `parses` counts the file's real reads, for the test.
 */
export function fileRead(o: { handle: () => Promise<FileHandleLike | null>; format: FileFormat; sheet?: string | null; shape?: SheetShape; name?: string; once?: boolean; wait?: (ms: number) => Promise<void> }): {
  read: (signal: AbortSignal) => Promise<SourceRead>;
  /** Why this page cannot read the file at all (no handle here, no permission yet), or null. */
  canRead: (signal: AbortSignal) => Promise<{ error: string; fix: string } | null>;
  parses: () => number;
} {
  const wait = o.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  let last: { stamp: FileStamp; read: SourceRead } | null = null;
  /** The file as the read before this one last saw it: unchanged since, it has already settled. So a
   *  slow network folder, where one read has no time for every look, still gets there. */
  let seen: FileStamp | null = null;
  /** The last read found the file empty and did not believe it yet: any other end to a read forgets it. */
  let foundEmpty = false;
  /** The file was looked for as long as a save may take, in vain: until it is there again, it is not waited for. */
  let gaveUp = false;
  /** Looks that missed the file: what was known of it before one may have been replaced since. */
  let misses = 0;
  const forget = () => {
    seen = null;
    last = null;
    misses += 1;
  };
  let parses = 0;
  /**
   * The file, which a program that is saving it can take away for a moment. `held`: wait for one that
   * cannot be opened too.
   */
  const open = async (handle: FileHandleLike, signal: AbortSignal, held: boolean): Promise<FileLike> => {
    let miss: unknown = null;
    for (let looks = 1; ; looks += 1) {
      try {
        if (miss) await untilAborted(wait(FILE_SETTLE_MS), signal);
        const file = await untilAborted(handle.getFile(), signal);
        gaveUp = false;
        return file;
      } catch (error) {
        foundEmpty = false;
        const name = errorName(error);
        // Out of time while looking for it: that it is not there says more.
        const late = miss !== null && name === 'TimeoutError';
        const gone = name === 'NotFoundError' || (error instanceof FileRefusal && error.answer.error === FILE_GONE);
        const other = error instanceof FileRefusal || name === 'TimeoutError' || name === 'NotAllowedError' || name === 'SecurityError';
        // Not chosen: what is chosen next may be another file of the same size and time.
        if (gone || !other || (error instanceof FileRefusal && error.answer.error === FILE_NOT_HERE)) forget();
        if (!late && !gone && (other || !held)) throw error;
        if (late || gaveUp || looks > SETTLE_LOOKS) {
          gaveUp = true;
          throw late ? miss : error;
        }
        miss = error;
      }
    }
  };
  /** Why this page cannot read the file at all: no handle here, or no permission yet. */
  const access = async (): Promise<{ handle: FileHandleLike } | { error: string; fix: string }> => {
    const handle = await o.handle().catch(() => null);
    if (!handle) {
      forget();
      return { error: FILE_NOT_HERE, fix: 'Choose the file on this computer to keep reading it.' };
    }
    const state = handle.queryPermission ? await handle.queryPermission({ mode: 'read' }).catch(() => 'prompt' as const) : 'granted';
    if (state !== 'granted') return { error: FILE_PERMISSION, fix: 'Press Allow to go on reading it.' };
    return { handle };
  };
  /** The file as it is now, or why it cannot be had. */
  const look = async (handle: FileHandleLike, signal: AbortSignal): Promise<{ file: FileLike } | (SheetRead & { ok: false })> => {
    let file: FileLike;
    try {
      file = await open(handle, signal, true);
    } catch (error) {
      if (error instanceof FileRefusal) return { ok: false, ...error.answer };
      const name = errorName(error);
      if (name === 'TimeoutError') return TIMED_OUT;
      if (name === 'NotFoundError') return { ok: false, error: FILE_GONE, fix: GONE_FIX };
      if (name === 'NotAllowedError' || name === 'SecurityError') return { ok: false, error: FILE_PERMISSION, fix: 'Press Allow to go on reading it.' };
      return NOT_NOW;
    }
    if (file.size > FILE_MAX_BYTES) return { ok: false, ...FILE_TOO_LARGE };
    return { file };
  };
  /** What a settled file's bytes hold. */
  const parse = async (bytes: ArrayBuffer, wasEmpty: boolean): Promise<SourceRead> => {
    parses += 1;
    if (o.format === 'xlsx') return parseXlsx(bytes, o.sheet);
    const text = decodeText(bytes);
    const doubted = text?.trim() === '' && !wasEmpty && !o.once;
    foundEmpty = doubted;
    if (text === null) return CUT_LETTER;
    if (doubted) return EMPTY_NOW;
    if (o.format === 'json') return readJsonFile(text);
    return o.format === 'text' ? readTextFile(text, o.name ?? '', o.shape ?? 'values') : readCsvFile(text, o.name);
  };
  const read = async (signal: AbortSignal): Promise<SourceRead> => {
    // Only a file that is empty and still for this whole read counts as empty for the second time.
    let wasEmpty = foundEmpty;
    foundEmpty = false;
    const before = misses;
    let can: Awaited<ReturnType<typeof access>>;
    try {
      can = await untilAborted(access(), signal);
    } catch {
      return TIMED_OUT;
    }
    if (!('handle' in can)) return { ok: false, ...can };
    const { handle } = can;
    const found = await look(handle, signal);
    if (!('file' in found)) return found;
    let { file } = found;
    if (last && unmoved(last.stamp, file)) return last.read;
    const known = seen !== null && unmoved(seen, file);
    let grows = true;
    let shrank = false;
    let grew = false;
    let settling = misses;
    try {
      for (let looks = 1; looks <= SETTLE_LOOKS; looks += 1) {
        let settled = known && looks === 1;
        if (!settled) {
          await untilAborted(wait(FILE_SETTLE_MS), signal);
          const again = await look(handle, signal);
          if (!('file' in again)) return again;
          settled = unmoved(file, again.file);
          wasEmpty &&= settled;
          // Missed since, or smaller for the first time: a new file is being written, and only grows from here.
          // Smaller once more, or after it grew, it is written all the time.
          const missed = misses !== settling;
          const shrinks = again.file.size < file.size;
          grows = missed || (shrinks ? !shrank && !grew : grows && again.file.size > file.size);
          shrank = !missed && (shrank || shrinks);
          grew = !missed && (grew || again.file.size > file.size);
          settled &&= !missed;
          settling = misses;
          file = again.file;
        }
        // Still moving: looked at once more, then taken between two writes, so a file written all
        // the time goes on updating. One that only grows is more likely half written, so it gets
        // every look first; an empty one is never taken, because that is how many writes begin.
        if (!settled && (looks === 1 || file.size === 0 || (grows && looks < SETTLE_LOOKS))) continue;
        let bytes: ArrayBuffer;
        try {
          bytes = await untilAborted(file.arrayBuffer(), signal);
        } catch (error) {
          if (errorName(error) === 'TimeoutError') return TIMED_OUT;
          // Chrome refuses the bytes of a file that changed since it was looked at.
          wasEmpty = false;
          continue;
        }
        // Not for a file unchanged since the last read: Chrome's own refusal covers it, and a slow
        // folder may have no time for one more look.
        if (!known || looks > 1) {
          const after = await look(handle, signal);
          if (!('file' in after)) return after;
          // Missed since it began to settle, it may be another file, which has to settle too.
          if (misses !== settling) {
            settling = misses;
            file = after.file;
            grows = true;
            continue;
          }
          if (!unmoved(file, after.file)) {
            wasEmpty = false;
            file = after.file;
            continue;
          }
        }
        const answer = await untilAborted(parse(bytes, wasEmpty && misses === before), signal);
        if (answer.ok) last = { stamp: { lastModified: file.lastModified, size: file.size }, read: answer };
        return answer;
      }
    } catch (error) {
      return errorName(error) === 'TimeoutError' ? TIMED_OUT : NOT_NOW;
    } finally {
      seen = misses !== before ? null : { lastModified: file.lastModified, size: file.size };
    }
    return STILL_WRITTEN;
  };
  // A check that times out is a missed read at once, as a Sheet read that times out is: the data
  // goes stale on the Sheet's clock, and this page leaves the lease to one that can open the file.
  const canRead = async (signal: AbortSignal) => {
    try {
      const can = await untilAborted(access(), signal);
      if (!('handle' in can)) return can;
      // A handle whose file is gone cannot read either: another computer's may.
      await open(can.handle, signal, false);
    } catch (error) {
      if (error instanceof FileRefusal) return { error: error.answer.error, fix: error.answer.fix };
      const name = errorName(error);
      if (name === 'NotFoundError') return { error: FILE_GONE, fix: GONE_FIX };
      if (name === 'TimeoutError') return { error: TIMED_OUT.error, fix: TIMED_OUT.fix };
    }
    return null;
  };
  return { read, canRead, parses: () => parses };
}

/** A file source's reader: the Sheet reader, at the Sheet's cadence, with the file's read. A page
 *  that cannot read the file (another computer, or no permission yet) never holds the lease, so on
 *  a published production it cannot keep the computer that has the file from reading it. A JSON
 *  file's payload goes to `project`. */
export function createFileReader(
  o: Omit<SheetReaderOptions, 'link' | 'read' | 'project'> & { project?: SourceProject } & { handle: () => Promise<FileHandleLike | null>; file: FileChoice },
): SheetReader & { parses: () => number } {
  const { handle, file: choice, ...rest } = o;
  const file = fileRead({ handle, format: choice.format, sheet: choice.sheet, shape: rest.shape, name: fileNameOf(choice), wait: (ms) => new Promise((resolve) => void o.io.setTimer(resolve, ms)) });
  return { ...createSheetReader({ ...rest, read: file.read, canRead: file.canRead }), parses: file.parses };
}
