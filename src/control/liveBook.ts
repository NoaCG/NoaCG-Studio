// THE LIVE FILE FOR ANY PRODUCTION (docs/work-specs/type-on-graphic/spec.md, "a live file for any
// production"; issue #4636): a workbook made from what a production's graphics show now, a tab for each
// of them, and what connecting it would do. Once connected, what is saved in it goes on air without Update.
// The words of single cues are another file, ./cueBook.ts.
//
// A graphic's fields follow the tab "NoaCG", a row for each, and its values are formulas over the cells
// typed in. NoaCG writes each formula's result itself, as the file is read before any spreadsheet program
// has worked it out. So `Typed` below builds a formula and its result together: change neither alone.
//
// components/home/MakeSheet.tsx shows and saves it; ./bookFile.ts writes the bytes.

import type { FieldDescriptor } from '../model/fieldModel';
import { cueKind } from '../model/controlCue';
import { joinCards } from '../model/joinCues';
import { sourcePrefix, type OfferedValue } from '../model/productionData';
import { mappedCueIds } from '../model/resultCues';
import type { Show } from '../model/shows';
import { bookFile, type BookSheet, type GridCell } from './bookFile';
import { asCell, oneEach, tabNamesOf } from './cellWords';
import { headingOf } from './cueBook';
import { quizBoard } from './cueTyping';
import { fieldTable } from './fieldTable';
import { FILE_MAX_BYTES, parseXlsx } from './fileSource';
import { plainText, sheetView, type SheetPlan } from './makeSheet';
import { cellName, fieldValue, offeredValues, sheetContent, type SheetRead } from './sheetSource';
import { columnName } from './xlsxFile';

/** The tab the graphics follow, as in a kit's workbook. */
export const LIVE_TAB = 'NoaCG';
const START = 'Start here';
const CHOICES = 'Choices';
const MAX_ROWS = 200;
const MAX_PARTS = 30;
const MAX_CELL = 32_767;
/** Bytes that a published production's one write can carry are 262,144 (rule 11 of the spec): the first
 *  file leaves room to type, and one that was typed in may use nearly all of it. */
const ROOM_TO_TYPE = 150_000;
const MAX_WRITE = 240_000;
export const MAX_GRAPHICS = 40;
/** Lines joined by one formula, which holds at most 8,192 characters. */
const CHUNK = 25;

// ── What of a production can go in ────────────────────────────────────────────

interface LiveGraphic {
  name: string;
  fields: FieldDescriptor[];
  /** Each field's title, by field; two of one title have a number. */
  titles: Record<string, string>;
  /** What it shows now, by field. */
  values: Record<string, string>;
  cues: { label: string; values: Record<string, string> }[];
}

export interface LiveView {
  can: LiveGraphic[];
  left: SheetPlan['left'];
}

const titlesOf = (fields: readonly FieldDescriptor[]) => {
  const titles = oneEach(fields.map(headingOf), [], (title, end) => title + end);
  return Object.fromEntries(fields.map((d, i) => [d.key, titles[i]]));
};

const DIFFERS = 'its cues have words of their own';

export function liveView(show: Show): LiveView {
  const joins = new Set(joinCards(show).map((c) => c.name));
  const results = mappedCueIds(show);
  const filled = new Set((show.cues ?? []).filter((c) => cueKind(c) === 'graphic' && results.has(c.id)).map((c) => c.sourceId));
  const view = sheetView(show);
  const out: LiveView = { can: [], left: [] };
  view.graphics.forEach((g, i) => {
    const { template, id } = show.graphics[i];
    const fields = g.fields.filter((d) => d.kind !== 'image' && !view.refuses(g.name, d.key));
    const why = template.foreign ? 'its values are typed in its own form'
      : quizBoard(show.graphics[i]) ? 'a quiz board'
        : joins.has(g.name) ? 'a Join card, which NoaCG fills'
          : filled.has(id) ? 'a vote or a question fills it'
            : g.reads ? 'it reads a sheet of its own'
              : Object.keys(view.bindings?.[g.name] ?? {}).length > 0 ? 'it follows something already'
                : fields.length === 0 ? 'nothing in it can be typed in a file'
                  : fields.some((d) => new Set(g.cues.map((c) => c.values[d.key])).size > 1) ? DIFFERS
                    : null;
    if (why) out.left.push({ graphic: g.name, why });
    else out.can.push({ name: g.name, fields, titles: titlesOf(fields), values: g.cues[0]?.values ?? Object.fromEntries(fields.map((d) => [d.key, String(d.defaultValue ?? '')])), cues: g.cues });
  });
  return out;
}

/** Whether a live file is offered: two graphics can go in, and no sheet or file feeds anything yet. */
export const liveFileFor = (show: Show): boolean => !(show.sources ?? []).some((s) => s.kind === 'sheet' || s.kind === 'file') && liveView(show).can.length > 1;

export const hasOwnWords = (left: SheetPlan['left']): boolean => left.some((l) => l.why === DIFFERS);

// ── The formulas ──────────────────────────────────────────────────────────────

/** A formula with the text it comes to. */
interface Typed {
  formula: string;
  text: string;
}

const quoted = (text: string) => `"${text.replace(/"/g, '""')}"`;
const ref = (col: number, row: number) => `$${columnName(col)}$${row + 1}`;
const onTab = (tab: string, at: string) => `'${tab.replace(/'/g, "''")}'!${at}`;

/** A cell to type in, by its place in a range from the locked heading over it to the locked line under the
 *  last one: a cell that is cut and pasted takes every formula that names it along, but no range it is not the edge of. */
const placed = (col: number, head: number, end: number, row: number, tab?: string) => {
  const range = `${ref(col, head)}:${ref(col, end)}`;
  return `INDEX(${tab === undefined ? range : onTab(tab, range)},${row - head + 1})`;
};

/** As one part of a line: "|" parts a list's columns and a line break its rows. */
const partOf = (at: string, typed: string): Typed => ({ formula: `SUBSTITUTE(SUBSTITUTE(${at}&"","|","/"),CHAR(10)," ")`, text: typed.replace(/\|/g, '/').replace(/\n/g, ' ') });

/** Letters that spreadsheet programs may take for the same: MATCH does not tell capitals apart. */
const folded = (text: string) => text.normalize('NFKC').toLowerCase().replace(/ß/g, 'ss').replace(/ς/g, 'σ');

/** What a menu's or a switch's cell shows for each choice, or null where two could not be told apart. */
function choicesOf(d: FieldDescriptor): { word: string; value: string }[] | null {
  if (d.kind === 'toggle') return [{ word: 'yes', value: '1' }, { word: 'no', value: '0' }];
  const options = (d.options ?? []).filter((o, i, all) => all.findIndex((b) => b.value === o.value) === i);
  const labels = options.map((o) => asCell(o.label).replace(/\s+/g, ' ').trim());
  const words = options.map(({ value }, i) => {
    const own = labels[i] !== '' && labels[i].length <= 200 && options.every((o, j) => j === i || (folded(labels[j]) !== folded(labels[i]) && folded(o.value) !== folded(labels[i])));
    return { word: own ? labels[i] : value, value };
  }).filter((w) => w.word !== '');
  return new Set(words.map((w) => folded(w.word))).size === words.length && words.every((w) => w.word.length <= 200 && w.word === w.word.trim()) ? words : null;
}

// ── A list as a grid ──────────────────────────────────────────────────────────

interface List {
  /** The cells of each line, now. */
  lines: string[][];
  parts: number;
  /** What stands between two parts. */
  separator: string;
  /** Every line has as many "|", so a new one gets them all, also after its last filled part. */
  even: boolean;
  /** The parts a line must have: one that lacks some of them is not finished. */
  needed: number[];
}

/** Which parts a line must have: all of them, where no line now and none of the design's own leaves one empty.
 *  Otherwise some may stay empty, as an assist or a player who is not known yet, and it is only what a line starts
 *  with, if they all start with something. Lines of a single part ("# Crew") are no rows of a table. */
export function neededParts(parts: number, now: string[][], own: string[][]): number[] {
  const like = own.length > 0 && Math.max(...own.map((l) => l.length)) === parts ? [...now, ...own] : now;
  if (parts === 1 || now.length === 0 || like.some((l) => l.length === 1 || l[0] === '')) return [];
  const full = like.every((l) => l.length === parts && l.every((c) => c !== ''));
  return Array.from({ length: full ? parts : 1 }, (_, c) => c);
}

function listOf(d: FieldDescriptor, value: string): List | string {
  const read = (text: string) => {
    const plain = plainText(d, text);
    return plain === '' ? [] : plain.split('\n').map((line) => line.split('|'));
  };
  const lines = read(value);
  // An empty list takes the columns of the graphic's own.
  const like = lines.length > 0 ? lines : read(String(d.defaultValue ?? ''));
  const source = lines.length > 0 ? value : String(d.defaultValue ?? '');
  if (like.length === 0) return `${d.label} is empty`;
  if (lines.length > MAX_ROWS) return `${d.label} has more than ${MAX_ROWS} rows`;
  const parts = Math.max(...like.map((l) => l.length));
  if (parts > MAX_PARTS) return `${d.label} has more than ${MAX_PARTS} columns`;
  const between = new Set(source.match(/ *\| */g));
  const filled = like.filter((l) => l.some((c) => c !== ''));
  const even = parts > 1 && filled.every((l) => l.length === parts);
  return { lines, parts, separator: between.size === 1 ? [...between][0] : '|', even, needed: neededParts(parts, filled, read(String(d.defaultValue ?? '')).filter((l) => l.some((c) => c !== ''))) };
}

/** What stands over a list: its title and its columns' names. A title like "Table: Team | Played | Points" names them. */
function headsOf(d: FieldDescriptor, title: string, parts: number): { title: string; columns: string[] } {
  const said = /^(.*?)(?:: | ?\()([^:()]*\|[^()]*)\)?$/.exec(title);
  const columns = said?.[2].split('|').map((c) => c.trim()) ?? [];
  if (parts > 1 && columns.length === parts && columns.every(Boolean) && title === headingOf(d)) return { title: said![1], columns };
  return { title, columns: Array.from({ length: parts }, (_, i) => (parts === 1 ? 'Line' : `Column ${i + 1}`)) };
}

/** Put a list on a tab from `row` on. Answers its text and the row after it. */
function putList(put: (row: number, col: number, cell: GridCell) => void, heads: { title: string; columns: string[] }, list: List, row: number, aside: number): { value: Typed[]; next: number } {
  const { lines, parts, separator, even, needed } = list;
  const many = Math.min(MAX_ROWS, Math.max(lines.length + 10, 12));
  const head = row + 1;
  const end = head + many + 1;
  put(row, 0, { text: heads.title, look: 'name' });
  heads.columns.forEach((name, c) => put(head, c, { text: name, look: 'head' }));
  // Hidden, and locked: each cell as a part, whether its row is filled, its line, and the lines joined.
  const [filledAt, lineAt, joinedAt] = [aside + MAX_PARTS, aside + MAX_PARTS + 1, aside + MAX_PARTS + 2];
  put(head, filledAt, { text: lines.length, formula: `MAX(${ref(filledAt, head + 1)}:${ref(filledAt, end - 1)})`, look: 'worked' });
  const texts: string[] = [];
  for (let i = 1; i <= many; i += 1) {
    const at = head + i;
    const cells = Array.from({ length: parts }, (_, c) => lines[i - 1]?.[c] ?? '');
    const made = cells.map((typed, c) => partOf(placed(c, head, end, at), typed));
    cells.forEach((typed, c) => {
      put(at, c, { text: typed, look: 'type' });
      put(at, aside + c, { ...made[c], look: 'worked' });
    });
    const names = cells.map((_, c) => ref(aside + c, at));
    const any = `${names.join('&')}<>""`;
    put(at, filledAt, { text: made.some((m) => m.text !== '') ? i : 0, formula: `IF(${any},${i},0)`, look: 'worked' });
    // Without `even` a line ends at its last filled part.
    let line: Typed = { formula: names[parts - 1], text: made[parts - 1].text };
    for (let c = parts - 2; c >= 0; c -= 1) {
      const rest = `${quoted(separator)}&${line.formula}`;
      const ends = !even && made.slice(c + 1).every((m) => m.text === '');
      line = {
        formula: `${names[c]}&${even ? rest : `IF(${names.slice(c + 1).join('&')}="","",${rest})`}`,
        text: made[c].text + (ends ? '' : separator + line.text),
      };
    }
    // An empty row between two filled ones is an empty line.
    if (even) line = { formula: `IF(${any},${line.formula},"")`, text: made.some((m) => m.text !== '') ? line.text : '' };
    const unfinished = `AND(${any},OR(${needed.map((c) => `${names[c]}=""`).join(',')}))`;
    if (needed.length > 0) line.formula = `IF(${unfinished},NA(),${line.formula})`;
    const text = i > lines.length ? '' : (i > 1 ? '\n' : '') + line.text;
    put(at, lineAt, { text, formula: `IF(${i}>${ref(filledAt, head)},"",${i > 1 ? 'CHAR(10)&' : ''}${line.formula})`, look: 'worked' });
    if (needed.length > 0) {
      // The first one that is missing, short enough for its column.
      const lacks = needed.map((c) => ({ name: names[c], said: quoted([...heads.columns[c]].length > 14 ? `${[...heads.columns[c]].slice(0, 13).join('')}…` : heads.columns[c]) }));
      const which = lacks.slice(0, -1).reduceRight((rest, l) => `IF(${l.name}="",${l.said},${rest})`, lacks[lacks.length - 1].said);
      put(at, parts + 1, { text: '', formula: `IF(ISERROR(${names.join('&')}),"This row has an error",IF(${unfinished},"Fill "&${which}&", or type -",""))`, look: 'wrong' });
    }
    texts.push(text);
  }
  const value: Typed[] = [];
  for (let from = 0; from < many; from += CHUNK) {
    const here = texts.slice(from, from + CHUNK);
    const text = here.join('');
    put(head + 1 + from, joinedAt, { text, formula: here.map((_, i) => ref(lineAt, head + 1 + from + i)).join('&'), look: 'worked' });
    value.push({ formula: ref(joinedAt, head + 1 + from), text });
  }
  for (let c = 0; c < parts; c += 1) put(end, c, { text: c === 0 ? 'The list ends here' : '', look: 'end' });
  return { value, next: end + 2 };
}

// ── The workbook ──────────────────────────────────────────────────────────────

/** A field and the row of the NoaCG tab that is made for it. */
export interface LiveRow {
  graphic: string;
  field: string;
  kind: FieldDescriptor['kind'];
  name: string;
}

interface Laid {
  sheet: BookSheet;
  values: Map<string, Typed>;
}

class Choices {
  readonly cells: GridCell[][] = [];
  private readonly at = new Map<string, number>();
  /** The cells with these words, and those with their values. */
  of(words: readonly { word: string; value: string }[]): { words: string; values: string } {
    const key = JSON.stringify(words);
    const col = this.at.get(key) ?? this.at.size * 2;
    if (!this.at.has(key)) {
      this.at.set(key, col);
      words.forEach(({ word, value }, r) => {
        const row = (this.cells[r] ??= []);
        row[col] = { text: word, look: 'name' };
        row[col + 1] = { text: value, look: 'name' };
      });
    }
    const range = (c: number) => onTab(CHOICES, `${ref(c, 0)}:${ref(c, words.length - 1)}`);
    return { words: range(col), values: range(col + 1) };
  }
}

/** One graphic's tab, or why it has none. */
function layOut(g: LiveGraphic, tab: string, choices: Choices): Laid | string {
  const cells: GridCell[][] = [];
  const put = (row: number, col: number, cell: GridCell) => void ((cells[row] ??= [])[col] = cell);
  const menus: { cell: string; from: string }[] = [];
  const values = new Map<string, Typed>();
  const byKey = new Map(g.fields.map((d) => [d.key, d]));
  const lists = new Map<string, List>();
  for (const d of g.fields) {
    if (g.values[d.key].length > MAX_CELL) return `${d.label} is too long for a cell`;
    if (d.kind !== 'lines') continue;
    const list = listOf(d, g.values[d.key]);
    if (typeof list === 'string') return list;
    lists.set(d.key, list);
  }
  const words = new Map<string, { word: string; value: string }[]>();
  for (const d of g.fields) {
    if (d.kind !== 'toggle' && d.kind !== 'select') continue;
    const found = choicesOf(d);
    if (!found?.length) return `${d.label} has choices that a file cannot tell apart`;
    words.set(d.key, found);
  }

  /** A cell to type a field's value in, and the formula that reads it. */
  const enter = (d: FieldDescriptor, row: number, col: number, head: number, end: number) => {
    const now = g.values[d.key];
    const at = placed(col, head, end, row, tab);
    const menu = words.get(d.key);
    if (!menu) {
      put(row, col, { text: now, look: 'type' });
      values.set(d.key, { formula: `${at}&""`, text: now });
      return;
    }
    const from = choices.of(menu);
    put(row, col, { text: menu.find((w) => w.value === now)?.word ?? '', look: 'type' });
    menus.push({ cell: cellName({ row, col }), from: from.words });
    // MATCH reads ~ * and ? as signs. An emptied choice is no choice, where the graphic has none of that kind.
    const empty = now === '' || d.options?.some((o) => o.value === '') ? '""' : 'NA()';
    values.set(d.key, {
      formula: `IF(${at}&""="",${empty},INDEX(${from.values},MATCH(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(${at}&"","~","~~"),"?","~?"),"*","~*"),${from.words},0))&"")`,
      text: now,
    });
  };

  put(0, 0, { text: asCell(g.name), look: 'title' });
  const single = g.fields.filter((d) => d.kind !== 'lines');
  const table = fieldTable(single);
  const alone = table ? [...table.before, ...table.after].map((key) => byKey.get(key)!) : single;
  let row = 2;
  if (alone.length > 0) {
    const end = row + alone.length + 1;
    put(row, 0, { text: '', look: 'head' });
    put(row, 1, { text: 'Value', look: 'head' });
    alone.forEach((d, i) => {
      put(row + 1 + i, 0, { text: g.titles[d.key], look: 'name' });
      enter(d, row + 1 + i, 1, row, end);
    });
    put(end, 1, { text: '', look: 'end' });
    row = end + 2;
  }
  if (table) {
    const end = row + table.rows.length + 1;
    ['', ...table.columns].forEach((name, c) => put(row, c, { text: asCell(name), look: 'head' }));
    table.rows.forEach((r, i) => {
      const at = row + 1 + i;
      put(at, 0, { text: asCell(`${r.section ? `${r.section}, ` : ''}${r.title}${r.note ? ` (${r.note})` : ''}`), look: 'name' });
      r.cells.forEach((key, c) => (key ? enter(byKey.get(key)!, at, c + 1, row, end) : put(at, c + 1, { text: '', look: 'none' })));
    });
    table.columns.forEach((_, c) => put(end, c + 1, { text: '', look: 'end' }));
    row = end + 2;
  }
  const shown = Math.max(2, 1 + (table?.columns.length ?? 0), ...[...lists.values()].map((l) => l.parts));
  const aside = shown + 2;
  for (const d of g.fields) {
    const list = lists.get(d.key);
    if (!list) continue;
    const { value, next } = putList(put, headsOf(d, g.titles[d.key], list.parts), list, row, aside);
    values.set(d.key, { formula: `${value.map((v) => onTab(tab, v.formula)).join('&')}&""`, text: value.map((v) => v.text).join('') });
    row = next;
  }

  const width = (col: number) => {
    const longest = Math.max(0, ...cells.flatMap((r) => (r?.[col] && r[col].look !== 'title' ? [Math.max(...String(r[col].text).split('\n').map((l) => l.length))] : [])));
    return Math.min(60, Math.max(col === 0 ? 24 : 14, longest + 3));
  };
  const widths = Array.from({ length: shown }, (_, c) => width(c));
  if (lists.size > 0) widths.push(4, 32, ...Array.from({ length: MAX_PARTS + 3 }, () => 0));
  return { sheet: { kind: 'form', name: tab, widths, cells: Array.from(cells, (r) => r ?? []), menus }, values };
}

/** What the first tab says, for each program the workbook is made for. */
const README = {
  file: [
    'What you save in this file goes to the graphics at once, also to one that is on air.',
    '1. Open it in Excel. If a yellow bar shows, press Enable Editing in it. Turn AutoSave off.',
    '2. Each graphic has a tab. Type in the cells with a border, then press Ctrl+S (on a Mac ⌘S).',
    '3. A graphic keeps what it had while something in its tab is not right.',
    'The NoaCG tab is what the graphics read. Do not type in it or rename it.',
    'A graphic whose cues have words of their own is not here. Those words have a file of their own: in the rundown of NoaCG, + Add, Cues in a spreadsheet.',
  ],
  sheet: [
    'What you type in this Sheet goes to the graphics at once, also to one that is on air. A cell counts when you leave it.',
    'Each graphic has a tab. Type in the cells with a border.',
    'To take out a row of a list, empty its cells. Do not insert or delete rows, and do not rename or delete a tab.',
    'A graphic keeps what it had while something in its tab is not right. A value you emptied may wait until it is put right too.',
    'Anyone who has the link can read this whole Sheet.',
    'The NoaCG tab is what the graphics read. Do not type in it.',
    'A graphic whose cues have words of their own is not here. Those words have a file of their own: in the rundown of NoaCG, + Add, Cues in a spreadsheet.',
  ],
};

type Rows = SheetRead & { ok: true };
/** An Excel file, or the same workbook as a Google Sheet. */
export type SheetKind = 'file' | 'sheet';

export interface LiveBook {
  bytes: Uint8Array;
  /** The NoaCG tab as the reader reads it. */
  read: Rows;
  rows: LiveRow[];
  /** Graphics that could not go in, and why. */
  left: SheetPlan['left'];
}

/** The live file of these graphics. One of which a value does not come back from the reader is left out. */
export async function liveBook(view: LiveView, name: string, chosen: (graphic: string) => boolean, kind: SheetKind = 'file'): Promise<LiveBook> {
  const left: LiveBook['left'] = [];
  for (let graphics = view.can.filter((g) => chosen(g.name)); ; ) {
    const choices = new Choices();
    const tabs = tabNamesOf(graphics.map((g) => g.name), [LIVE_TAB, START, CHOICES, 'History']);
    const laid = graphics.flatMap((g, i) => {
      const made = layOut(g, tabs[i], choices);
      if (typeof made !== 'string') return [{ g, ...made }];
      left.push({ graphic: g.name, why: made });
      return [];
    });
    // A dot parts the steps of a value's path, and the reader takes it for a space.
    // Lists come last: a Sheet's link cannot tell an emptied value from what an error above it left empty.
    const every = laid.flatMap(({ g, values }) => g.fields.map((d) => ({ g, d, value: values.get(d.key)! })));
    const all = [...every.filter(({ d }) => d.kind !== 'lines'), ...every.filter(({ d }) => d.kind === 'lines')];
    const names = oneEach(all.map(({ g, d }) => asCell(`${g.name}: ${g.titles[d.key]}`).replace(/[.\s]+/g, ' ').trim()), [], (at, end) => at + end);
    const rows = all.map(({ g, d }, i): LiveRow => ({ graphic: g.name, field: d.key, kind: d.kind, name: names[i] }));
    const grid = (tab: string, widths: number[], cells: GridCell[][], hidden = false): BookSheet => ({ kind: 'form', name: tab, widths, cells: Array.from(cells, (r) => r ?? []), hidden });
    const bytes = await bookFile([
      grid(START, [100], [[{ text: asCell(name) || (kind === 'file' ? 'Live file' : 'Live sheet'), look: 'title' }], ...README[kind].map((text): GridCell[] => [{ text, look: 'words' }])]),
      ...laid.map((l) => l.sheet),
      grid(LIVE_TAB, [40, 90], [[{ text: 'Name', look: 'head' }, { text: 'Value', look: 'head' }], ...all.map(({ value }, i): GridCell[] => [{ text: names[i], look: 'name' }, { ...value, look: 'worked' }])]),
      ...(choices.cells.length > 0 ? [grid(CHOICES, [], choices.cells, true)] : []),
    ]);
    const read = await parseXlsx(bytes, LIVE_TAB);
    if (!read.ok) throw new Error(read.error);
    const found = liveValues(read, 'x', rows);
    const lost = new Set(all.filter(({ g, d }, i) => {
      const text = found.get(rows[i])?.text;
      const back = text === undefined ? null : fieldValue(d, text);
      return back === null || plainText(d, back) !== plainText(d, g.values[d.key]);
    }).map(({ g }) => g.name));
    if (lost.size === 0) return { bytes, read, rows, left };
    for (const graphic of lost) left.push({ graphic, why: 'one of its values would not stay the same in a file' });
    graphics = graphics.filter((g) => !lost.has(g.name) && !left.some((l) => l.graphic === g.name));
  }
}

/** Whether a file is more than one write to a published production, or one read of a file, can carry. */
export function tooMuch(book: LiveBook, read: Rows, id: string, typed: boolean): boolean {
  // A row goes as a write, in the snapshot and in the content the reader keeps, which is text in the text.
  const row = [...liveValues(read, id, book.rows).values()];
  const bytes = new TextEncoder().encode(JSON.stringify([row, row, JSON.stringify(row)])).length;
  return new Set(book.rows.map((r) => r.graphic)).size > MAX_GRAPHICS || bytes > (typed ? MAX_WRITE : ROOM_TO_TYPE) || book.bytes.byteLength > FILE_MAX_BYTES;
}

// ── What connecting it does ───────────────────────────────────────────────────

/** What a read of the file has for each row, by the row made for the field. */
function liveValues(read: Rows, id: string, rows: readonly LiveRow[], kind: SheetKind = 'file'): Map<LiveRow, { path: string; text: string }> {
  const offered = new Map(offeredValues(id, 'values', sheetContent('values', read.rows, read.noValue, read.blanks), kind).map((o: OfferedValue) => [o.path, o.sample]));
  return new Map(rows.flatMap((row) => {
    const path = `${sourcePrefix(id, kind)}.values.${row.name}`;
    const text = offered.get(path);
    return text === undefined ? [] : [[row, { path, text }] as const];
  }));
}

/** What a read of the file would fill and change in the production as it is now. All of a graphic, or none of it. */
export function planLive(view: LiveView, read: Rows, id: string, book: Pick<LiveBook, 'rows' | 'left'>, kind: SheetKind = 'file'): SheetPlan {
  const found = liveValues(read, id, book.rows, kind);
  const plan: SheetPlan = { entries: [], fills: [], left: [...book.left], changes: [] };
  const byGraphic = new Map<string, LiveRow[]>();
  for (const row of book.rows) byGraphic.set(row.graphic, [...(byGraphic.get(row.graphic) ?? []), row]);
  for (const [name, rows] of byGraphic) {
    const g = view.can.find((o) => o.name === name);
    const field = (row: LiveRow) => g?.fields.find((d) => d.key === row.field && d.kind === row.kind);
    const skip = (why: string) => void plan.left.push({ graphic: name, why });
    if (!g) { skip(view.left.find((l) => l.graphic === name)?.why ?? 'it is not in the production any more'); continue; }
    if (g.fields.length !== rows.length || !rows.every(field)) { skip('its fields are others now'); continue; }
    const values = rows.map((row) => ({ row, d: field(row)!, at: found.get(row) })).map(({ row, d, at }) => ({ row, d, path: at?.path, to: at ? fieldValue(d, at.text) : null }));
    const wrong = values.find((v) => v.to === null);
    if (wrong) { skip(`the ${kind === 'file' ? 'file' : 'Sheet'} has nothing it can show for ${wrong.d.label}`); continue; }
    plan.fills.push(name);
    for (const { row, path } of values) plan.entries.push({ graphic: name, fieldId: row.field, path: path! });
    for (const cue of g.cues.length > 0 ? g.cues : [{ label: g.name, values: g.values }]) {
      for (const { d, to } of values) {
        if (plainText(d, to!) !== plainText(d, cue.values[d.key])) plan.changes.push({ graphic: name, cue: cue.label, fieldId: d.key, from: cue.values[d.key], to: to! });
      }
    }
  }
  for (const l of view.left) if (!byGraphic.has(l.graphic)) plan.left.push(l);
  return plan;
}
