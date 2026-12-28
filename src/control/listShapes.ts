// OUR OWN LISTS AS TABLES (#4765). A list field of a design of ours holds one row a line with "|"
// between the cells, as an agent's does (./listTable.ts), but its title names no columns: "Options",
// "Maps". So its columns are read from what the graphic IS, the runtime that draws the list, as
// filling from a sheet does (./contentFormats.ts). A graphic saved before this gets its table too, and
// no design, title or value changes.
//
// Each of these runtimes parts a line its own way. The tables work on lines of one plain form, and
// `listLines` turns the graphic's text into it and back, so nothing else splits a line.

import type { FieldDescriptor } from '../model/fieldModel';
import { listFormatFor, type TableCells } from './contentFormats';
import { listEdits } from './listTable';
import { litNamesOf } from './litNames';

/** The rows and columns of a list whose title names none, and how the graphic parts a line: at each
 *  "|", the last cell taking what is left (`first`), or at the last "|" alone, so that a name may hold
 *  one (`last`). Three have a short form for a line without some of its cells: "VER +0.000" is parted at
 *  its last spaces (`spaced`), a match without a result has three parts (`fixture`), and a line without
 *  "|" is the second cell (`second`). */
export type ListShape = NonNullable<FieldDescriptor['list']>;

const CELLS: Record<TableCells, ListShape> = {
  numbers: { columns: ['Name', 'Number'], reading: 'first' },
  bars: { columns: ['Name', 'Value'], reading: 'first' },
  figures: { columns: ['Name', 'Figure'], reading: 'last' },
  // factRowsRuntimeJs (templates/infographics/pack4/listRuntimes.ts).
  facts: { columns: ['Term', 'Explanation'], reading: 'second' },
};

/** Each runtime by a piece of its own code: the field it reads, and how. `scripts/list-shapes.test.mjs`
 *  holds each to its own designs over the whole catalog. */
const RUNTIMES: { field: (js: string, html: string) => string | undefined; shape: ListShape }[] = [
  // templates/poll/pollMotion.ts. An imported poll reads its own (importedDesign/behaviourRuntime.ts) and stays a text box.
  { field: (js) => /function pollRows\(\) \{\s*var source = document\.getElementById\('(f\d+)'\);/.exec(js)?.[1], shape: { columns: ['Option', 'Votes'], reading: 'last' } },
  // templates/competition/esports/shared.ts and mr04.ts.
  { field: (js) => (js.includes("var winner = (split === -1 ? '' : line.slice(split + 1))") ? 'f1' : undefined), shape: { columns: ['Map', 'Winner: A, B or -'], reading: 'first' } },
  { field: (js) => (js.includes("var decision = (split === -1 ? '' : line.slice(split + 1))") ? 'f1' : undefined), shape: { columns: ['Map', 'BAN or PICK, A or B'], reading: 'first' } },
  // rebuildPeriods (templates/scoreboards/boardRuntimes.ts), its field in the markup.
  { field: (js, html) => (js.includes('function rebuildPeriods()') ? /<div id="(f\d+)" class="scoreboard-periods-src/.exec(html)?.[1] : undefined), shape: { columns: ['Period', 'Home', 'Away'], reading: 'first' } },
  // STANDINGS_RUNTIME_JS (templates/competition/results/shared.ts), which draws a column a heading.
  { field: (js) => (js.includes("getElementById('f3') || { textContent: '' }).textContent") && js.includes('-row-cells') ? 'f2' : undefined), shape: { columns: [], reading: 'first', headings: 'f3' } },
  // TIMING_RUNTIME_JS (the same file).
  { field: (js) => (js.includes('function timingParts(line)') ? 'f2' : undefined), shape: { columns: ['Name', 'Time', 'Status'], reading: 'spaced' } },
  // fixtureRowsRuntimeJs (templates/infographics/sportsRuntimes.ts) and recapRowsRuntimeJs (pack4/listRuntimes.ts).
  { field: (js) => (js.includes('<span class="infographic-fixture-when">') ? 'f0' : undefined), shape: { columns: ['When', 'Home', 'Result', 'Away'], reading: 'fixture' } },
  { field: (js) => (js.includes('<span class="infographic-owner">') ? 'f0' : undefined), shape: { columns: ['Who', 'Action'], reading: 'second' } },
  // templates/audience/audienceRuntime.ts.
  { field: (js) => (js.includes('function audienceQueueEntries()') ? 'f0' : undefined), shape: { columns: ['Question', 'Name', 'Source'], reading: 'first' } },
  { field: (js) => (js.includes('function audienceWordsRead()') ? 'f2' : undefined), shape: { columns: ['Word', 'Count'], reading: 'last' } },
  { field: (js) => (js.includes('function audienceWallRead()') ? 'f2' : undefined), shape: { columns: ['Answer', 'Name'], reading: 'last' } },
];

/** The shape of one list field of a graphic, or null when no runtime of ours that parts its lines reads it. */
export function listShapeOf(template: { js?: string; html?: string }, fieldId: string): ListShape | null {
  const { js = '', html = '' } = template;
  const own = RUNTIMES.find((runtime) => runtime.field(js, html) === fieldId);
  if (own) return own.shape;
  const format = listFormatFor({ type: 'infographic', template }, fieldId);
  if (format?.adapter !== 'schedule') return null;
  return format.cells ? CELLS[format.cells] : { columns: ['Time', 'Programme'], reading: 'first' };
}

/** A graphic's fields, its lists with their shape and the box that names a row of one with its list. */
export const withListShapes = (descriptors: FieldDescriptor[], template: { js?: string; html?: string }): FieldDescriptor[] => {
  const lit = litNamesOf(template.js ?? '');
  return descriptors.map((d) => {
    if (d.key === lit?.key && d.kind === 'text') return { ...d, names: lit.names };
    const shape = d.kind === 'lines' ? listShapeOf(template, d.key) : null;
    return shape ? { ...d, list: shape } : d;
  });
};

/** The columns of a standings list under its headings, "W | L | PTS", without the empty ones, which the
 *  graphic draws no column for either; none for a list with no headings, or with more than a table takes.
 *  It ships in the exported operator pages as `listLines` does. */
export function headedColumns(headings: string): string[] {
  const names = headings.split('|').map((name) => name.trim()).filter((name) => name !== '');
  return names.length === 0 || names.length > 9 ? [] : ['Name'].concat(names);
}

/** A graphic's fields, each that reads another field with what that one holds now: a list with the columns
 *  its headings name, and a box of names with the list it names a row of. */
export function linkedFields(descriptors: FieldDescriptor[], valueOf: (key: string) => unknown): FieldDescriptor[] {
  if (!descriptors.some((d) => d.list?.headings || d.names)) return descriptors;
  return descriptors.map((d) => {
    if (d.names) return { ...d, names: { ...d.names, text: String(valueOf(d.names.list) ?? '') } };
    return d.list?.headings ? { ...d, list: { ...d.list, columns: headedColumns(String(valueOf(d.list.headings) ?? '')) } } : d;
  });
}

/** A list's text as the tables read it (`into`), and an edited table as the graphic's text (`out`). It
 *  ships in the two exported operator pages as its own source, so it reads nothing outside its body and
 *  uses no syntax the build lowers into a shared helper (no `?.`, no `??`). */
export function listLines(columns: number, reading: ListShape['reading']) {
  // A "|" inside the name of a `last` list stands as a bar of its own in the table, where "|" parts the
  // cells. In the others only the last cell can hold one, and there it stays as it is.
  const BAR = '\u2758';
  const linesOf = (value: string) => value.replace(/\r\n?/g, '\n').split('\n');
  // One space each side of a "|" belongs to it; more is somebody typing.
  const before = (text: string) => text.replace(/ $/, '');
  const after = (text: string) => text.replace(/^ /, '');
  /** A line cut at its first marks, as many as part the columns. */
  const cut = (line: string, mark: string): string[] => {
    const parts = line.split(mark);
    return parts.length <= columns ? parts : parts.slice(0, columns - 1).concat(parts.slice(columns - 1).join(mark));
  };
  /** The short form of a line written out. */
  const whole = (line: string): string => {
    if (line.trim() === '') return line;
    if (reading === 'fixture' && line.split('|').length === 3) return line.replace(/\|([^|]*)$/, '|  |$1');
    if (line.indexOf('|') >= 0) return line;
    return reading === 'second' ? ' | ' + line : reading === 'spaced' ? line.replace(/^(.*\S)\s+(\S+)\s*$/, '$1 | $2') : line;
  };
  const read = (row: string): string => {
    if (row.trim() === '') return '';
    const line = whole(row);
    const at = line.lastIndexOf('|');
    const cells = reading === 'last'
      ? at < 0 ? [line] : [before(line.slice(0, at)).split('|').join(BAR), after(line.slice(at + 1))]
      : cut(line, '|').map((cell, i, all) => (i < all.length - 1 ? before(i > 0 ? after(cell) : cell) : i > 0 ? after(cell) : cell));
    while (cells.length < columns) cells.push('');
    return cells.join(' | ');
  };
  // Without empty cells at the end: "NAVI" is written as "NAVI", as somebody types it.
  const written = (line: string): string => {
    const cells = cut(line, ' | ');
    const none = (cell: string) => cell.trim() === '';
    // An empty first cell leaves no mark, unless the second holds one that would be taken for it.
    if (reading === 'second') return none(cells[1]) ? (none(cells[0]) ? '' : cells[0] + ' |') : !none(cells[0]) ? cells.join(' | ') : cells[1].indexOf('|') < 0 ? cells[1] : '| ' + cells[1];
    if (reading === 'fixture' && !none(cells[3])) {
      return none(cells[2]) ? [cells[0], cells[1], cells[3].replace(/\s*\|\s*/g, ' / ')].join(' | ') : cells.join(' | ');
    }
    // Three parts would be a match to come, against the result.
    if (reading === 'fixture' && !none(cells[2])) return cells.slice(0, 3).join(' | ') + ' |';
    while (cells.length > 1 && none(cells[cells.length - 1])) cells.pop();
    // Of a name alone the last word would be the time.
    if (reading === 'spaced' && cells.length === 1 && /\S\s+\S/.test(cells[0])) return cells[0] + ' |';
    if (reading !== 'last') return cells.join(' | ');
    // A "|" typed in the last cell would make its first part a piece of the name.
    if (cells.length > 1) cells[1] = cells[1].replace(/\s*\|\s*/g, ' / ');
    cells[0] = cells[0].split(BAR).join('|');
    return cells.length === 1 && cells[0].indexOf('|') >= 0 ? cells[0] + ' |' : cells.join(' | ');
  };
  const into = (value: string) => (value === '' ? '' : linesOf(value).map(read).join('\n'));
  return {
    into,
    /** Lines with "|" copied from such a list, as they are pasted into the table from this column on. */
    pasted: (text: string, col: number) => {
      if (reading === 'first' || text.indexOf('\t') >= 0) return text;
      const lines = linesOf(text);
      if (reading === 'last') {
        return lines.map((line) => {
          const at = line.lastIndexOf('|');
          return at < 0 ? line : line.slice(0, at).split('|').join(BAR) + line.slice(at);
        }).join('\n');
      }
      // Whole lines start in the first column. Those without a "|" are such a list's where another line shows
      // it, and otherwise one column's cells.
      if (col > 0) return text;
      const short = lines.some((line) => (line.indexOf('|') >= 0 || (reading === 'spaced' && /\s\S*([+:.]\S*\d|\d\S*[+:.])\S*\s*$/.test(line))));
      return short ? lines.map(whole).join('\n') : text;
    },
    /** `was` is the text before the edit: a line nobody edited keeps its text as it stood, spaces included. */
    out: (table: string, was: string): string => {
      if (table === '') return '';
      const now = linesOf(table);
      const raw = linesOf(was);
      const stood = raw.map(read);
      // Two lines can read the same and be drawn differently ("NAVI | 3" and "NAVI | 3 |"), so each keeps its
      // own text: by its place from the top and from the end, and in between in their order.
      let top = 0;
      while (top < now.length && top < raw.length && now[top] === stood[top]) top++;
      let end = 0;
      while (end < now.length - top && end < raw.length - top && now[now.length - 1 - end] === stood[raw.length - 1 - end]) end++;
      const taken: Record<number, boolean> = Object.create(null);
      return now.map((line, at) => {
        if (line === '') return '';
        if (at < top) return raw[at];
        if (at >= now.length - end) return raw[raw.length - (now.length - at)];
        let own = -1;
        for (let i = top; i < raw.length - end && own < 0; i++) if (stood[i] === line && !taken[i]) own = i;
        taken[own] = true;
        // One line more than there were is a copy.
        return own >= 0 ? raw[own] : stood.indexOf(line) >= 0 ? raw[stood.indexOf(line)] : written(line);
      }).join('\n');
    },
  };
}

/** `listLines` as a page's script declares it: the exported operator pages' copy. */
export const LIST_LINES_PAGE_JS = `var listLines = (${String(listLines)});\nvar headedColumns = (${String(headedColumns)});`;

/** What Clear all and Undo make of a list's text, for a list whose title names its columns and for one of ours. */
export function listClearing(columns: readonly string[], shape?: ListShape) {
  const edits = listEdits(columns.length, !!shape);
  if (!shape) return { emptied: edits.emptied, taken: edits.taken, restored: edits.restored };
  const lines = listLines(columns.length, shape.reading);
  const emptied = (value: string) => lines.out(edits.emptied(lines.into(value)), value);
  return {
    emptied,
    taken: (was: string, now: string) => (now === emptied(was) ? was : now),
    restored: (was: string, now: string) => (now === emptied(was) ? was : lines.out(edits.restored(lines.into(was), lines.into(now)), `${was}\n${now}`)),
  };
}
