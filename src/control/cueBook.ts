// THE SHOW'S CUES IN A SPREADSHEET (docs/work-specs/type-on-graphic/spec.md, "Cues in a spreadsheet";
// issue #4636): one Excel file with a tab for each graphic and a row for each cue, what a read of it
// would change, and the write that a second press makes.
//
// Everything is compared as the text of a cell: NoaCG's words as they would come back from one, so a
// file with nothing typed in it changes nothing.
//
// Pure, so scripts/cues-in-a-spreadsheet.test.mjs runs it in Node. ./bookFile.ts writes the file,
// ./cueBookMemory.ts keeps what this browser knows, components/home/CueBookDialog.tsx shows the list, and
// model/shows.ts `writeCueBook` makes the list again inside its one write.

import type { FieldDescriptor } from '../model/fieldModel';
import { mappedCueIds } from '../model/resultCues';
import { joinCards } from '../model/joinCues';
import { ownReaderHolds } from '../model/ownReaderHolds';
import { selectedFields, selectionReadOnly } from '../model/productionData';
import { cueKind } from '../model/controlCue';
import { folderMode, type Place } from '../model/showFolders';
import { ownSheetGraphics, type CueBookEdit, type Show } from '../model/shows';
import type { BookColumn, BookSheet } from './bookFile';
import { cellValue, sheetFields } from './cueSheet';
import { isQuizBoard } from './messageStaging';
import { pressedFields } from './makeSheet';
import { norm, quizFields } from './quizSheet';
import { cellName, CUES_MARK, type NoValueCell } from './sheetSource';

/** Empty rows under the cues of each tab, for new ones. */
export const EMPTY_ROWS = 20;
const MAX_CUES = 200;
const MAX_CELL = 32_767;
const VERSION = 1;
/** The cue's own name among a row's words; no field has an empty id. */
export const NAME = '';
const HIDDEN = 'NoaCG';
const READ_ME = 'Read me';
const NAME_HEADING = 'Cue';
const NUMBER_HEADING = 'NoaCG number';

/** Field id (or `NAME`) to the text of its cell. */
export type Words = Record<string, string>;

// ── What of a production is in the file ───────────────────────────────────────

export interface BookCue {
  id: string;
  label: string;
  words: Words;
  /** Fields not read for this cue alone: a prepared message's, a live candidate's. */
  off: ReadonlySet<string>;
}

export interface BookGraphic {
  id: string;
  name: string;
  /** The cue's name first, then every field the cue editor types. */
  fields: FieldDescriptor[];
  cues: BookCue[];
  /** Where a new cue goes, what goes on by itself before it, and the picture it takes along. */
  place: { at: Place; folder: string | null; next: string | null; picture: string | null };
}

export interface BookView {
  id: string;
  name: string;
  graphics: BookGraphic[];
  /** Graphics and cues that have no tab or row, and why. */
  left: { name: string; why: string }[];
  /** Every cue of the rundown, in the file or not: its place and its graphic. */
  cues: ReadonlyMap<string, { at: number; graphic: string }>;
}

const nameField: FieldDescriptor = { key: NAME, label: NAME_HEADING, kind: 'text', defaultValue: '' };

/** A text as it comes back from a cell. */
export function asCell(text: string): string {
  const kept = text
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
    // Half an emoji has no form in a file.
    .replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '');
  return kept.trim() === '' ? '' : kept;
}

/** A value as its cell shows it: a menu's label where only one choice has it, a switch as yes or no. */
function wordOf(d: FieldDescriptor, value: string): string {
  if (d.kind === 'toggle') return value === '1' || value === 'true' ? 'yes' : value === '0' || value === 'false' || value === '' ? 'no' : asCell(value);
  if (d.kind === 'select') {
    const option = d.options?.find((o) => o.value === value);
    const label = option ? asCell(option.label) : '';
    if (label && d.options!.every((o) => o === option || (norm(o.label) !== norm(label) && norm(o.value) !== norm(label)))) return label;
  }
  return asCell(value);
}

/** A cell as its field holds it. Undefined leaves what the cue has: an empty choice, colour, switch or name.
 *  Null is a value the field cannot hold. */
function valueOf(d: FieldDescriptor, word: string): string | null | undefined {
  if (d.key === NAME) return word.replace(/\s*\n\s*/g, ' ').trim() || undefined;
  if (d.kind === 'toggle' && /^(yes|no)$/i.test(word.trim())) return /^y/i.test(word.trim()) ? '1' : '0';
  return cellValue(d, d.kind === 'text' || d.kind === 'lines' ? word : word.trim(), []);
}

/** Whether two cells say the same to their field ("yes" and TRUE, a menu's label and its value). */
function same(d: FieldDescriptor, a: string, b: string): boolean {
  if (a === b) return true;
  const value = valueOf(d, a);
  return value !== null && value !== undefined && value === valueOf(d, b);
}

/** `making` a file: no more cues of a graphic than a tab takes with its empty rows under them. */
export function bookView(show: Show, making = false): BookView {
  const results = mappedCueIds(show);
  const joins = new Set(joinCards(show).map((c) => c.graphicId));
  const own = new Set([...ownSheetGraphics(show), ...ownReaderHolds(show.id)]);
  const all = show.cues ?? [];
  const left: BookView['left'] = [];
  const graphics: BookGraphic[] = [];
  for (const id of new Set(all.filter((c) => cueKind(c) === 'graphic').map((c) => c.sourceId))) {
    const g = show.graphics.find((x) => x.id === id);
    if (!g) continue;
    const skip = (why: string) => void left.push({ name: g.name, why });
    if (g.template.foreign) { skip('its values are typed in its own form'); continue; }
    if (quizFields(g.template) || isQuizBoard(g.template.fields ?? [])) { skip('a quiz board: use Import questions'); continue; }
    if (joins.has(id)) { skip('a Join card, which NoaCG fills'); continue; }
    if (own.has(g.name)) { skip('it reads its own sheet'); continue; }
    const pressed = pressedFields(g.template.js ?? '');
    const typed = sheetFields(g.template).filter((d) => d.kind !== 'image' && !pressed.has(d.key) && !show.bindings?.[g.name]?.[d.key]);
    if (!typed.length) { skip('nothing in it is typed in a cue'); continue; }
    const fields = [nameField, ...typed];
    const mine = all.filter((c) => c.sourceId === id && cueKind(c) === 'graphic');
    const cues: BookCue[] = [];
    for (const c of mine) {
      if (results.has(c.id)) { left.push({ name: c.label, why: 'a vote or a question fills it' }); continue; }
      if (c.typed !== undefined || selectionReadOnly(c, show.collections)) { left.push({ name: c.label, why: 'it was set up another way' }); continue; }
      cues.push({
        id: c.id,
        label: c.label,
        words: Object.fromEntries(fields.map((d) => [d.key, d.key === NAME ? asCell(c.label) : wordOf(d, String(c.values?.[d.key] ?? d.defaultValue ?? ''))])),
        off: new Set([...(c.stagedFrom?.fields ?? []), ...selectedFields(c, show.collections)]),
      });
    }
    if (!cues.length) continue;
    if (cues.length > MAX_CUES + (making ? 0 : EMPTY_ROWS)) { skip(`more than ${MAX_CUES} cues`); continue; }
    if (cues.some((c) => Object.values(c.words).some((w) => w.length > MAX_CELL))) { skip('a text too long for a cell'); continue; }
    const last = all.find((c) => c.id === cues[cues.length - 1].id)!;
    const folder = show.folders?.find((f) => f.id === last.folderId);
    // An All together folder takes one cue of a graphic: a new one goes after it.
    const after = folder && folderMode(folder) === 'together' ? folder : null;
    const before = after ? all.filter((c) => c.folderId === after.id) : [last];
    graphics.push({
      id,
      name: g.name,
      fields,
      cues,
      place: {
        at: after ? { afterFolder: after.id } : { after: last.id },
        folder: folder?.id ?? null,
        next: before.find((c) => c.auto?.then === 'next' || c.auto?.then === 'out-next')?.label ?? null,
        picture: sheetFields(g.template).some((d) => d.kind === 'image' && String(last.values?.[d.key] ?? d.defaultValue ?? '') !== '') ? last.label : null,
      },
    });
  }
  return { id: show.id, name: show.name, graphics, left, cues: new Map(all.map((c, at) => [c.id, { at, graphic: c.sourceId }])) };
}

// ── Making the file ───────────────────────────────────────────────────────────

/** Names that are one each, whatever their capitals: "Name 1", "Name 2" for two of a kind. */
export function oneEach(names: readonly string[], taken: readonly string[], cut: (name: string, end: string) => string): string[] {
  const used = new Set(taken.map((t) => t.toLowerCase()));
  const often = (name: string) => names.filter((n) => n.toLowerCase() === name.toLowerCase()).length > 1 || used.has(name.toLowerCase());
  const plain = names.map((name) => !often(name));
  names.forEach((name, i) => plain[i] && used.add(name.toLowerCase()));
  return names.map((name, i) => {
    if (plain[i]) return name;
    for (let n = 1; ; n += 1) {
      const numbered = cut(name, ` ${n}`);
      if (used.has(numbered.toLowerCase())) continue;
      used.add(numbered.toLowerCase());
      return numbered;
    }
  });
}

export const headingOf = (d: FieldDescriptor) => asCell(d.label).replace(/\s+/g, ' ').trim().slice(0, 200) || d.key;
const headingsOf = (fields: readonly FieldDescriptor[]) => [NAME_HEADING, ...oneEach(fields.slice(1).map(headingOf), [NAME_HEADING, NUMBER_HEADING], (name, end) => name + end), NUMBER_HEADING];

/** Excel's rules for a tab's name: 31 characters, none of []:*?/\, no apostrophe at an end, and not a name in `taken`. */
export function tabNames(graphics: readonly { name: string }[], taken: readonly string[]): string[] {
  const clean = graphics.map((g) => asCell(asCell(g.name).replace(/[[\]:*?/\\]+/g, ' ').replace(/\s+/g, ' ').replace(/^[' ]+|[' ]+$/g, '').slice(0, 31)).replace(/[' ]+$/, '') || 'Graphic');
  return oneEach(clean, [...taken, 'History'], (name, end) => name.slice(0, 31 - end.length).trimEnd() + end);
}

const README = [
  'If Excel shows a yellow bar over the cells, press Enable Editing in it first.',
  '1. Type in the white cells. One row is one cue. Leave the grey ones as they are.',
  '2. For a new cue, fill the next empty row.',
  '3. To sort, use the arrows in the heading row, so that whole rows move together.',
  '4. Save the file. In NoaCG, open the rundown’s + Add menu, Cues in a spreadsheet, and press Read again.',
  'NoaCG then lists what would change. Nothing changes until you press Change there, and nothing goes on air from this file.',
];

export interface MadeBook {
  file: string;
  sheets: BookSheet[];
  /** The words of every cue, as they are in the file and in NoaCG. */
  words: Record<string, Words>;
}

export function makeBook(view: BookView, newId: () => string): MadeBook {
  const file = newId();
  const meta: string[][] = [[CUES_MARK, String(VERSION)], ['production', view.id, asCell(view.name)], ['file', file]];
  const words: MadeBook['words'] = {};
  const tabs = tabNames(view.graphics, [HIDDEN, READ_ME]);
  const sheets = view.graphics.map((g, i): BookSheet => {
    const headings = headingsOf(g.fields);
    meta.push(['graphic', g.id, tabs[i], asCell(g.name)]);
    g.fields.forEach((d, at) => meta.push(['column', g.id, d.key, headings[at]]));
    const off = new Set<string>();
    const rows = g.cues.map((c, r) => {
      meta.push(['cue', g.id, c.id]);
      words[c.id] = c.words;
      return [
        ...g.fields.map((d, at) => {
          if (c.off.has(d.key)) off.add(`${r}:${at}`);
          if (c.off.has(d.key)) meta.push(['off', c.id, d.key]);
          else if (c.words[d.key] !== '') meta.push(['word', c.id, d.key, c.words[d.key]]);
          return c.words[d.key];
        }),
        c.id,
      ];
    });
    for (let n = 0; n < EMPTY_ROWS; n += 1) {
      const id = newId();
      meta.push(['empty', g.id, id]);
      rows.push([...g.fields.map(() => ''), id]);
    }
    const longest = (at: number) => Math.max(...rows.map((r) => Math.max(...r[at].split('\n').map((l) => l.length))), headings[at].length + 4);
    const columns = [
      ...g.fields.map((d, at): BookColumn => ({
        heading: headings[at],
        width: Math.min(60, Math.max(14, longest(at) + 2)),
        ...(d.kind === 'lines' ? { wrap: true } : {}),
        ...(d.kind === 'toggle' ? { menu: ['yes', 'no'] } : d.kind === 'select' ? { menu: d.options?.map((o) => wordOf(d, o.value)) } : {}),
      })),
      { heading: NUMBER_HEADING, width: 16, grey: true },
    ];
    return { kind: 'table', name: tabs[i], columns, rows, off };
  });
  return { file, words, sheets: [{ kind: 'text', name: READ_ME, lines: [asCell(view.name) || 'Cues', ...README] }, ...sheets, { kind: 'hidden', name: HIDDEN, rows: meta }] };
}

// ── Reading it ────────────────────────────────────────────────────────────────

export interface ParsedSheet {
  name: string;
  hidden: boolean;
  rows: string[][];
  noValue: NoValueCell[];
}

interface ReadRow {
  id: string;
  /** Where it is, for the person: "Name, row 5". */
  at: string;
  /** Only the cells that could be read. */
  words: Words;
  /** Each word's cell, by its name in the spreadsheet. */
  cells: Record<string, string>;
}

export interface ReadBook {
  file: string;
  production: { id: string; name: string };
  /** `keys`: the columns that are there. */
  graphics: { id: string; name: string; keys: string[]; headings: Record<string, string>; rows: ReadRow[]; read: boolean }[];
  /** The numbers the file was made with, and whether each was a cue's or an empty row's. */
  numbers: Map<string, { graphic: string; empty: boolean }>;
  /** The words when it was made; an empty one is not listed. */
  words: Map<string, Words>;
  off: Map<string, Set<string>>;
  problems: string[];
}

const NOT_OURS = 'NoaCG did not make this file. To make cues from a list of your own, use Import cues in a cue’s menu.';
const LIVE = 'This file feeds the graphics by itself, so it is not read here. For the words of single cues, save the file from this window.';
const NO_TAB = 'NoaCG’s own hidden tab is missing, so this file cannot be read. Make a new file, and copy the words into it.';

export function readBook(sheets: readonly ParsedSheet[]): { ok: true; book: ReadBook } | { ok: false; error: string } {
  const meta = sheets.find((s) => s.rows[0]?.[0] === CUES_MARK);
  if (!meta && sheets.some((s) => s.name === HIDDEN && s.rows[0]?.[0] === 'Name' && s.rows[0]?.[1] === 'Value')) return { ok: false, error: LIVE };
  if (!meta) return { ok: false, error: sheets.some((s) => s.rows.some((r) => r.includes(NUMBER_HEADING))) ? NO_TAB : NOT_OURS };
  if (!(Number(meta.rows[0][1]) <= VERSION)) return { ok: false, error: 'This file was made by a later version of NoaCG. Reload the page and read it again.' };
  const lines = (kind: string) => meta.rows.filter((r) => r[0] === kind).map((r) => r.slice(1).map((c) => c ?? ''));
  const [[production = '', name = ''] = []] = lines('production');
  const [[file = ''] = []] = lines('file');
  if (!production || !file) return { ok: false, error: NO_TAB };

  const numbers: ReadBook['numbers'] = new Map();
  for (const [graphic, id] of lines('cue')) numbers.set(id, { graphic, empty: false });
  for (const [graphic, id] of lines('empty')) numbers.set(id, { graphic, empty: true });
  const words: ReadBook['words'] = new Map();
  for (const [id, key, word = ''] of lines('word')) words.set(id, { ...words.get(id), [key]: word });
  const off: ReadBook['off'] = new Map();
  for (const [id, key] of lines('off')) off.set(id, (off.get(id) ?? new Set()).add(key));

  const problems: string[] = [];
  const graphics: ReadBook['graphics'] = lines('graphic').map(([id, , label]) => ({ id, name: label, keys: [], headings: Object.fromEntries(lines('column').filter((c) => c[0] === id).map((c) => [c[1], c[2]])), rows: [], read: false }));

  // A tab is known by most of its numbers, so it may be renamed and moved.
  const tabs = sheets.flatMap((sheet) => {
    if (sheet === meta) return [];
    const found = new Map<string, number>();
    for (const cell of new Set(sheet.rows.flat().map((c) => c.trim()))) {
      const graphic = numbers.get(cell)?.graphic;
      if (graphic) found.set(graphic, (found.get(graphic) ?? 0) + 1);
    }
    const [most] = [...found].sort((a, b) => b[1] - a[1]);
    return most ? [{ sheet, graphic: most[0] }] : [];
  });
  for (const g of graphics) {
    const mine = tabs.filter((t) => t.graphic === g.id);
    if (!mine.length) problems.push(`${g.name}: its tab is not in the file.`);
    else if (mine.length > 1) problems.push(`${g.name}: this tab is there twice (${mine.map((t) => t.sheet.name).join(', ')}). Delete the copy.`);
    else readTab(mine[0].sheet, g, numbers, problems);
  }
  // One number on two tabs could mean either row.
  const seen = new Map<string, ReadRow[]>();
  for (const g of graphics) for (const row of g.rows) seen.set(row.id, [...(seen.get(row.id) ?? []), row]);
  for (const rows of seen.values()) if (rows.length > 1) problems.push(`${rows.map((r) => r.at).join(' and ')} have the same NoaCG number, so they are not read.`);
  for (const g of graphics) g.rows = g.rows.filter((row) => seen.get(row.id)!.length === 1);
  return { ok: true, book: { file, production: { id: production, name }, graphics, numbers, words, off, problems } };
}

function readTab(sheet: ParsedSheet, g: ReadBook['graphics'][number], numbers: ReadBook['numbers'], problems: string[]): void {
  const wanted = Object.entries(g.headings);
  const known = new Set([...wanted.map(([, h]) => norm(h)), norm(NUMBER_HEADING)]);
  const score = (row: readonly string[]) => row.filter((c) => c.trim() !== '' && known.has(norm(c))).length;
  const head = sheet.rows.slice(0, 20).reduce((best, row, at) => (score(row) > score(sheet.rows[best]) ? at : best), 0);
  const heads = (sheet.rows[head] ?? []).map((c) => norm(c));
  // The numbers' column is the one that holds them, whatever its heading says now.
  const held = (col: number) => sheet.rows.filter((row) => numbers.has((row[col] ?? '').trim())).length;
  const numberAt = heads.reduce((best, _, col) => (held(col) > held(best) ? col : best), 0);
  const columns = wanted.flatMap(([key, heading]) => {
    const at = heads.flatMap((h, col) => (h === norm(heading) && col !== numberAt ? [col] : []));
    if (at.length === 1) return [{ key, col: at[0] }];
    problems.push(at.length ? `${sheet.name}: the heading “${heading}” is there twice, so it is not read.` : `${sheet.name}: the column “${heading}” is not there, so it is not read.`);
    return [];
  });
  g.read = true;
  g.keys = columns.map((c) => c.key);
  const lost = new Map(sheet.noValue.map((c) => [`${c.row}:${c.col}`, c]));
  sheet.rows.forEach((cells, r) => {
    if (r === head) return;
    const at = `${sheet.name}, row ${r + 1}`;
    const id = (cells[numberAt] ?? '').trim();
    const words: Words = {};
    const places: Record<string, string> = {};
    let failed = false;
    for (const { key, col } of columns) {
      places[key] = `${sheet.name} ${cellName({ row: r, col })}`;
      const bad = lost.get(`${r}:${col}`);
      if (bad) {
        failed = true;
        if (id) problems.push(`${places[key]} has no value (${bad.why}), so it is not read.`);
      } else words[key] = asCell(cells[col] ?? '');
    }
    const filled = failed || Object.values(words).some((w) => w !== '');
    if (!filled) return;
    const known = numbers.get(id);
    if (!id || lost.has(`${r}:${numberAt}`)) {
      if (r > head) problems.push(`${at} has no NoaCG number, so it is not read.`);
    } else if (!known) problems.push(`${at} has a NoaCG number that is not this file’s, so it is not read.`);
    else if (known.graphic !== g.id) problems.push(`${at} has the NoaCG number of another graphic, so it is not read.`);
    else g.rows.push({ id, at, words, cells: places });
  });
}

/** Whose file it is: this production's, another's, or perhaps this one's from before it had this id. */
export function bookOf(book: ReadBook, view: Pick<BookView, 'id' | 'cues'>, library: ReadonlySet<string>): 'this' | 'other' | 'maybe' {
  if (book.production.id === view.id) return 'this';
  return !library.has(book.production.id) && [...book.numbers.keys()].some((id) => view.cues.has(id)) ? 'maybe' : 'other';
}

// ── What it would change ──────────────────────────────────────────────────────

/** What this browser keeps of one file: each cue's words at the last read, in the file and in NoaCG (null
 *  while a new row was only declined), and what was read of it before. */
export interface BookMemory {
  /** This browser made the file, so it knows every word that was in it. */
  made?: boolean;
  words: Record<string, { file: Words; here: Words | null }>;
  /** `by`: a change of this cue was applied or declined, last from a chosen copy or from the remembered file.
   *  `words`: what chosen copies brought to each field since the remembered file last changed it. */
  read: Record<string, { by: 'copy' | 'file' | null; words: Record<string, string[]> }>;
}

/** What the page knows of air. `cues` null: it cannot tell. */
export interface BookAir {
  cues: ReadonlySet<string> | null;
  folders: ReadonlySet<string>;
}

export interface FieldChange {
  key: string;
  label: string;
  /** NoaCG's word and the file's. */
  from: string;
  to: string;
  /** Which side changed it. A field only NoaCG changed keeps its word. */
  by: 'file' | 'both' | 'here';
  value: string;
}

export interface CueLine {
  id: string;
  graphicId: string;
  graphic: string;
  name: string;
  kind: 'change' | 'new' | 'differs';
  fields: FieldChange[];
  onAir: boolean;
  /** Its folder is running. */
  running: boolean;
  /** Ticked at first. */
  tick: boolean;
  /** Not ticked by "Tick all" either. */
  held: boolean;
  /** Its words seem to have come from another number, or to have gone to one. */
  moved: boolean;
  /** Why it is not ticked, where its fields do not say it. */
  why: string | null;
  /** The cue whose picture a new one takes along. */
  pictureOf: string | null;
  /** What a new one copies and where it goes: the graphic's last cue, its words and its place. */
  takes: string | null;
}

export interface CueList {
  lines: CueLine[];
  /** Cues whose words differ, though the file did not change them. */
  differs: CueLine[];
  problems: string[];
  /** Cues of the rundown with no words in the file. */
  missing: number;
  moved: boolean;
  /** This browser knows nothing of some cue here, so nothing of it is ticked. */
  first: boolean;
  airUnknown: boolean;
  /** Words both sides have, which the memory may take at once. */
  agreed: BookMemory['words'];
}

export interface ReadHow {
  /** A copy chosen beside the remembered file, whose old words are no change. */
  chosen: boolean;
  memory: BookMemory | null;
}

export function listChanges(view: BookView, book: ReadBook, { chosen, memory }: ReadHow, air: BookAir): CueList {
  const problems = [...book.problems];
  const lines: CueLine[] = [];
  const differs: CueLine[] = [];
  const agreed: CueList['agreed'] = {};
  let missing = 0, moved = false, first = false;
  for (const g of view.graphics) {
    const tab = book.graphics.find((x) => x.id === g.id);
    if (!tab) missing += g.cues.length;
    if (!tab?.read) continue;
    const fields = g.fields.filter((d) => tab.keys.includes(d.key));
    const gone = tab.keys.filter((key) => !g.fields.some((d) => d.key === key));
    if (gone.length) problems.push(`${g.name}: ${gone.map((key) => tab.headings[key]).join(', ')} ${gone.length === 1 ? 'is' : 'are'} not typed in a cue any more, so not read.`);
    const rows = new Map(tab.rows.map((r) => [r.id, r]));
    const made = (id: string, key: string) => book.words.get(id)?.[key] ?? '';
    const last = (id: string, key: string) => (chosen ? undefined : memory?.words[id]?.file[key]) ?? made(id, key);
    /** A word this browser has seen in this file already, by the other way than now: no news. */
    const seen = (id: string, key: string, word: string) => !!memory?.read[id]?.words[key]?.includes(word) || (chosen && memory?.words[id]?.file[key] === word && word !== made(id, key));
    const shifted = movedRows(fields, tab.rows, book, g.id, made, last);
    missing += g.cues.filter((c) => !rows.has(c.id)).length;

    /** A cell's value, or what is wrong with it once. */
    const usable = (d: FieldDescriptor, row: ReadRow): string | null | undefined => {
      const value = valueOf(d, row.words[d.key]);
      if (value === null) problems.push(`${row.cells[d.key]} cannot be “${row.words[d.key]}”, so it is not read.`);
      return value;
    };
    // A row that is empty now is known from here on: what is typed in it later is new.
    for (const [id, n] of book.numbers) if (n.empty && n.graphic === g.id && !rows.has(id) && !view.cues.has(id) && !memory?.words[id]) agreed[id] = { file: {}, here: null };
    const line = (id: string, name: string, kind: CueLine['kind'], changes: FieldChange[], held: string | null | boolean, known: boolean): CueLine => {
      const onAir = kind !== 'new' && !!air.cues?.has(id);
      const running = kind === 'new' && g.place.folder !== null && air.folders.has(g.place.folder);
      if (!known) first = true;
      if (shifted.has(id)) moved = true;
      const stop = onAir || running || !air.cues || shifted.has(id) || !!held;
      return { id, graphicId: g.id, graphic: g.name, name, kind, fields: changes, onAir, running, held: stop, moved: shifted.has(id), tick: !stop && known, why: running ? 'Its folder is running.' : typeof held === 'string' ? held : null, pictureOf: kind === 'new' ? g.place.picture : null, takes: kind === 'new' ? takesOf(g) : null };
    };

    for (const cue of g.cues) {
      const row = rows.get(cue.id);
      if (!row) continue;
      const base = memory?.words[cue.id];
      const before = !!memory?.read[cue.id]?.by;
      const changes: FieldChange[] = [];
      let known = chosen ? !!memory?.made : base !== undefined;
      for (const d of fields) {
        const to = row.words[d.key];
        if (to === undefined || cue.off.has(d.key) || book.off.get(cue.id)?.has(d.key)) continue;
        const from = cue.words[d.key];
        if (same(d, to, from)) {
          const kept = (agreed[cue.id] ??= { file: {}, here: {} });
          kept.file[d.key] = to;
          kept.here![d.key] = from;
          continue;
        }
        const wasThere = last(cue.id, d.key);
        const wasHere = (chosen ? undefined : base?.here?.[d.key]) ?? made(cue.id, d.key);
        if (!chosen && base && base.file[d.key] === undefined) known = false;
        const there = !same(d, to, wasThere) && ((chosen && before) || !seen(cue.id, d.key, to)), here = !same(d, from, wasHere);
        // An emptied menu, colour, switch or name leaves what the cue has.
        if (valueOf(d, to) === undefined) continue;
        const value = usable(d, row);
        if (value === null || value === undefined) continue;
        changes.push({ key: d.key, label: d.key === NAME ? NAME_HEADING : d.label, from, to, by: there ? (here ? 'both' : 'file') : 'here', value });
      }
      if (!changes.length) continue;
      const both = changes.some((c) => c.by === 'both');
      if (!changes.some((c) => c.by !== 'here')) {
        differs.push({ ...line(cue.id, cue.label, 'differs', changes, true, true), tick: false });
        continue;
      }
      const other = both && chosen && book.numbers.get(cue.id)?.empty && !book.words.has(cue.id);
      const held = other
        ? `NoaCG has ${cue.label} for this row. If this is somebody else, use another empty row.`
        : both ? true : chosen && before ? 'A change of this cue was read before.' : null;
      lines.push(line(cue.id, cue.label, 'change', changes, held, known));
    }

    for (const row of tab.rows) {
      const number = book.numbers.get(row.id)!;
      if (view.cues.has(row.id)) continue;
      if (!number.empty) {
        const name = row.words[NAME] || made(row.id, NAME) || row.at;
        problems.push(`${name} is no longer in the rundown, so its row is not read.`);
        continue;
      }
      const base = memory?.words[row.id];
      const removed = !!base?.here || (chosen ? !!memory?.read[row.id]?.by : memory?.read[row.id]?.by === 'copy');
      const changes = fields.flatMap((d): FieldChange[] => {
        const to = row.words[d.key] ?? '';
        const value = to === '' ? undefined : usable(d, row);
        return value === null || value === undefined ? [] : [{ key: d.key, label: d.key === NAME ? NAME_HEADING : d.label, from: '', to, by: 'file', value }];
      });
      if (!changes.length) continue;
      const name = newName(g, changes);
      const declined = !chosen && base && !base.here && fields.every((d) => same(d, row.words[d.key] ?? '', base.file[d.key] ?? ''));
      if (declined) {
        differs.push({ ...line(row.id, name, 'new', changes, true, true), tick: false });
        continue;
      }
      const why = removed ? 'This row was read before, and is not in the rundown.' : g.place.next !== null ? `Goes on air by itself after ${g.place.next}.` : null;
      lines.push(line(row.id, name, 'new', changes, why, !!memory?.made || (!chosen && base !== undefined)));
    }
  }
  for (const g of book.graphics) {
    if (view.graphics.some((x) => x.id === g.id) || !g.read) continue;
    problems.push(`${g.name} is no longer in the rundown, or its cues are not typed any more, so its tab is not read.`);
  }
  return { lines, differs, problems, missing, moved, first: first && lines.length > 0, airUnknown: !air.cues, agreed };
}

const takesOf = (g: BookGraphic) => {
  const last = g.cues[g.cues.length - 1];
  return JSON.stringify([last.id, last.words, g.place]);
};

/** Its own name, or the first filled text. */
function newName(g: BookGraphic, changes: readonly FieldChange[]): string {
  const name = changes.find((c) => c.key === NAME);
  if (name) return name.value;
  const text = changes.find((c) => /^(text|lines)$/.test(g.fields.find((d) => d.key === c.key)!.kind)) ?? changes[0];
  return text.to.trim().split('\n')[0];
}

/** ROWS WHOSE WORDS CAME FROM ANOTHER NUMBER, column by column: sorted or moved without the numbers. A text
 *  that another number had at the last read is here now, and there is nothing there now, or a third one's text:
 *  a word typed again beside its first, or handed over with a new one in its place, is not a move. A menu, a switch or a number says the same in many rows by chance, so there,
 *  and for the words from when the file was made, it takes two rows. The rows the words left are named too. */
function movedRows(fields: readonly FieldDescriptor[], rows: readonly ReadRow[], book: ReadBook, graphic: string, made: (id: string, key: string) => string, last: (id: string, key: string) => string): Set<string> {
  const out = new Set<string>();
  const now = new Map(rows.map((r) => [r.id, r.words]));
  const numbers = [...book.numbers].filter(([, n]) => n.graphic === graphic).map(([id]) => id);
  /** From one number to one other: how many of its texts went there. Two are a guest who moved, not a title handed over. */
  const went = new Map<string, number>();
  for (const { key, kind } of fields) {
    const had = new Map<string, Set<string>>();
    for (const id of numbers) for (const word of [made(id, key), last(id, key)]) if (word !== '') had.set(word, (had.get(word) ?? new Set()).add(id));
    const came = rows.filter((r) => {
      const word = r.words[key];
      return !!word && word !== last(r.id, key) && [...(had.get(word) ?? [])].some((id) => id !== r.id);
    });
    const gone = (r: ReadRow) => numbers.filter((id) => {
      const there = now.get(id)?.[key] ?? '';
      return id !== r.id && last(id, key) === r.words[key] && there !== r.words[key] && (there === '' || [...(had.get(there) ?? [])].some((other) => other !== id));
    });
    const from = came.flatMap(gone);
    const left = came.some((r) => [...had.get(r.words[key])!].some((id) => id !== r.id && now.get(id)?.[key] !== r.words[key]));
    const many = came.length > 1 && left;
    const text = kind === 'text' || kind === 'lines';
    for (const r of came) for (const id of numbers) {
      if (id === r.id || last(id, key) !== r.words[key] || now.get(id)?.[key] === r.words[key]) continue;
      // With several rows moved, a new text in the first one's old place is no handover: Nina typed above the others.
      if (many) from.push(id);
      const pair = JSON.stringify([id, r.id]);
      if (text) went.set(pair, (went.get(pair) ?? 0) + 1);
    }
    if (many || (from.length && text)) for (const id of [...came.map((r) => r.id), ...from]) out.add(id);
  }
  for (const [pair, texts] of went) if (texts > 1) for (const id of JSON.parse(pair) as string[]) out.add(id);
  return out;
}

// ── The write ─────────────────────────────────────────────────────────────────

/** What the ticked cues write. A new cue's texts are the row's own: never the copied cue's. */
export function bookEdit(view: BookView, list: CueList, ticked: ReadonlySet<string>): CueBookEdit {
  const chosen = [...list.lines, ...list.differs].filter((l) => ticked.has(l.id));
  const values = (l: CueLine) => Object.fromEntries(l.fields.filter((f) => f.key !== NAME && (l.kind === 'differs' || f.by !== 'here')).map((f) => [f.key, f.value]));
  return {
    changes: chosen.filter((l) => l.kind !== 'new').map((l) => {
      const name = l.fields.find((f) => f.key === NAME && (l.kind === 'differs' || f.by !== 'here'));
      return { id: l.id, ...(name ? { label: name.value.trim() } : {}), values: values(l) };
    }),
    adds: view.graphics.flatMap((g) => {
      const cues = chosen.filter((l) => l.kind === 'new' && l.graphicId === g.id);
      const empty = Object.fromEntries(g.fields.filter((d) => d.key !== NAME && valueOf(d, '') === '').map((d) => [d.key, '']));
      return cues.length ? [{ like: g.cues[g.cues.length - 1].id, at: g.place.at, cues: cues.map((l) => ({ id: l.id, label: l.name, values: { ...empty, ...values(l) } })) }] : [];
    }),
  };
}

const wordsKey = (list: CueList) => JSON.stringify([...list.lines, ...list.differs].map((l) => [l.id, l.kind, l.name, l.graphic, l.why !== null && !l.running, l.fields, l.takes]));

/** Whether a list made now is the one the person looked at: the same words, and no ticked cue that has gone
 *  on air, or whose folder has started, since. */
export function sameList(shown: CueList, now: CueList, ticked: ReadonlySet<string>): boolean {
  if (wordsKey(shown) !== wordsKey(now) || (now.airUnknown && !shown.airUnknown)) return false;
  const risk = new Map([...shown.lines, ...shown.differs].map((l) => [l.id, l.onAir || l.running]));
  return [...now.lines, ...now.differs].every((l) => !ticked.has(l.id) || !(l.onAir || l.running) || risk.get(l.id));
}

/** The ticks of a list that was made again: those of the list before, except where a cue is now in doubt.
 *  A cue that was in doubt then keeps its tick only while everything about its line is the same. */
export function keptTicks(was: { list: CueList; ticked: ReadonlySet<string> }, next: CueList): Set<string> {
  const before = new Map([...was.list.lines, ...was.list.differs].map((l) => [l.id, l]));
  const unknown = next.airUnknown && !was.list.airUnknown;
  const all = (l: CueLine) => JSON.stringify({ ...l, tick: false });
  return new Set([...next.lines, ...next.differs].filter((l) => {
    const old = before.get(l.id);
    return old ? was.ticked.has(l.id) && (!l.held || (!unknown && all(l) === all(old))) : l.tick;
  }).map((l) => l.id));
}

export const LOOK_AGAIN = 'The production has changed. Look again.';

/** The one write's own look (model/shows.ts `writeCueBook`): the list made again from the production as it is
 *  stored, and what it writes only while that is the list the person pressed Change on. */
export function agreedEdit(stored: Show, book: ReadBook, how: ReadHow, shown: CueList, ticked: ReadonlySet<string>, air: BookAir): CueBookEdit | string {
  const view = bookView(stored);
  const now = listChanges(view, book, how, air);
  return sameList(shown, now, ticked) ? bookEdit(view, now, ticked) : LOOK_AGAIN;
}

/** The cues whose tick the person took away: only those NoaCG had ticked. */
export const declinedOf = (list: CueList, ticked: ReadonlySet<string>): string[] => list.lines.filter((l) => l.tick && !ticked.has(l.id)).map((l) => l.id);

/** Whether a cue holds what its line wrote. */
export function lineLanded(view: BookView, line: CueLine): boolean {
  const g = view.graphics.find((x) => x.id === line.graphicId);
  const cue = g?.cues.find((c) => c.id === line.id);
  return !!cue && line.fields.every((f) => {
    if (f.by === 'here' && line.kind !== 'differs') return true;
    const d = g!.fields.find((x) => x.key === f.key);
    return !d || same(d, cue.words[f.key], asCell(f.key === NAME ? f.to.trim() : f.to)) || cue.words[f.key] === asCell(f.value);
  });
}

/** The memory after a read, or after a press: `applied` as they are in the rundown now, `declined` the cues
 *  whose tick the person took away. A cue NoaCG left unticked moves nothing. */
export function remember(memory: BookMemory | null, book: ReadBook, view: BookView, chosen: boolean, agreed: BookMemory['words'], applied: readonly string[] = [], declined: readonly string[] = []): BookMemory {
  const next: BookMemory = { ...(memory?.made ? { made: true } : {}), words: { ...memory?.words }, read: { ...memory?.read } };
  if (chosen) {
    for (const g of book.graphics) for (const { id, words } of g.rows) {
      const took = applied.includes(id) || declined.includes(id);
      const news = Object.entries(took ? words : (agreed[id]?.file ?? {})).filter(([key, word]) => word !== (book.words.get(id)?.[key] ?? ''));
      if (!news.length && !took) continue;
      const old = next.read[id];
      next.read[id] = { by: took ? 'copy' : (old?.by ?? null), words: { ...old?.words, ...Object.fromEntries(news.map(([key, word]) => [key, [...new Set([...(old?.words[key] ?? []), word])]])) } };
    }
    return next;
  }
  for (const [id, both] of Object.entries(agreed)) next.words[id] = { file: { ...next.words[id]?.file, ...both.file }, here: both.here && { ...next.words[id]?.here, ...both.here } };
  // The remembered file has moved past what copies brought to these fields.
  for (const [id, { file }] of Object.entries(agreed)) {
    const old = next.read[id];
    if (old) next.read[id] = { ...old, words: Object.fromEntries(Object.entries(old.words).filter(([key]) => file[key] === undefined)) };
  }
  for (const id of [...applied, ...declined]) next.read[id] = { by: 'file', words: {} };
  const rows = new Map(book.graphics.flatMap((g) => g.rows.map((r) => [r.id, r] as const)));
  const cues = new Map(view.graphics.flatMap((g) => g.cues.map((c) => [c.id, c] as const)));
  for (const id of [...applied, ...declined]) {
    const row = rows.get(id);
    // A cell that could not be read stands as it was when the file was made.
    const unread = Object.fromEntries(Object.keys(row?.cells ?? {}).map((key) => [key, book.words.get(id)?.[key] ?? '']));
    if (row) next.words[id] = { file: { ...unread, ...next.words[id]?.file, ...row.words }, here: cues.get(id)?.words ?? null };
  }
  return next;
}

/** What a browser that makes the file knows of it. */
export const newMemory = (made: Pick<MadeBook, 'words'>): BookMemory => ({ made: true, words: Object.fromEntries(Object.entries(made.words).map(([id, words]) => [id, { file: words, here: words }])), read: {} });
