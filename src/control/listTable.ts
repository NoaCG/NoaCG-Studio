// A LIST BOX AS A TABLE. An agent's or a designer's list field holds one row a line with "|" between
// the cells, and its title names them: "Results (home | 6-4 | away | note)". The operator surfaces
// draw such a box as rows and columns; the value stays the same text, so the graphic reads what it
// always read.
//
// PURE. `listEdits` ships in the two exported operator pages as its own source, so it reads nothing
// outside its body and uses no syntax the build lowers into a shared helper (no `?.`, no `??`).

import type { FieldDescriptor } from '../model/fieldModel';

const MAX_COLUMNS = 10;

/** The columns a list field's title names, or null: they stand in the brackets at its end, after its
 *  colon ("Results: home | score | away"), or are the whole title when there are three or more. Each has
 *  to read as a heading, so "Items (use | between the two languages)" is no table, nor a title that goes on ("Team | value | …"). */
function titledColumns(field: Pick<FieldDescriptor, 'kind' | 'label'>): string[] | null {
  if (field.kind !== 'lines' || field.label.length > 300 || /…|\.\.\./.test(field.label)) return null;
  const label = field.label.replace(/["“”]/g, '').trim();
  const open = label.endsWith(')') ? label.lastIndexOf('(') : -1;
  // The cue editor writes the field's id before its title: "F2 · Match | Player | Score".
  const said = (open >= 0 ? label.slice(open + 1, -1) : label).replace(/^F\d+ · /i, '');
  const colon = said.lastIndexOf(': ');
  const least = open < 0 && colon < 0 ? 3 : 2;
  const columns = said.slice(colon + 1).split('|').map((c) => c.trim().replace(/\s+/g, ' '));
  if (columns.length < least || columns.length > MAX_COLUMNS) return null;
  if (columns.some((c) => c === '' || c.length > 24 || c.split(' ').length > 3)) return null;
  return columns.map((c) => c.charAt(0).toUpperCase() + c.slice(1));
}

/** The columns a list is drawn with: those its title names, else those of our own design (./listShapes.ts), or null for a text box. */
export const listColumns = (field: Pick<FieldDescriptor, 'kind' | 'label' | 'list'>): string[] | null => titledColumns(field) ?? (field.list?.columns.length ? field.list.columns : null);

/** How a list of our own design parts its lines; undefined where the title names the columns. */
export const listShape = (field: Pick<FieldDescriptor, 'kind' | 'label' | 'list'>) => (field.list?.columns.length && !titledColumns(field) ? field.list : undefined);

/** What the field is called over its table. */
export const listLabel = (field: Pick<FieldDescriptor, 'kind' | 'label' | 'list'>): string =>
  titledColumns(field) || field.label.includes('|') ? listName(field.label) : field.label;

/** What such a title says beside its columns: "Results" of "Results (home | score)", or nothing where
 *  the columns are the whole title. The field's id before it stays. */
export function listName(label: string): string {
  const open = label.trim().endsWith(')') ? label.lastIndexOf('(') : -1;
  const colon = label.lastIndexOf(': ');
  return (open >= 0 ? label.slice(0, open) : colon >= 0 ? label.slice(0, colon) : (/^F\d+(?= · )/.exec(label)?.[0] ?? '')).trim();
}

/** The edits of such a box, for this many columns. Each takes the box's text and answers the new one;
 *  a line nobody edited keeps its text as it stood, spaces included. In a list of our own designs no
 *  line is a heading (`words`): "#NoaCG" is a word like any other. */
export function listEdits(columns: number, words = false) {
  const linesOf = (value: string) => (value === '' ? [] : value.replace(/\r\n?/g, '\n').split('\n'));
  // One space each side of a "|" belongs to it; more is somebody typing. A line may leave the space
  // out ("Protoss |"). The last column takes what a line has beyond the columns, so no edit loses it.
  const cellsOf = (line: string) => {
    const parts = line.split('|');
    const all = parts.length > columns ? parts.slice(0, columns - 1).concat(parts.slice(columns - 1).join('|')) : parts;
    const cells = all.map((c, i) => {
      if (c.trim() === '') return '';
      const from = i > 0 ? c.replace(/^ /, '') : c;
      return i < all.length - 1 ? from.replace(/ $/, '') : from;
    });
    while (cells.length < columns) cells.push('');
    return cells;
  };
  // Rows emptied at the end are gone; one between others stays, as an empty line does in the box.
  const textOf = (lines: string[]) => {
    let end = lines.length;
    while (end > 0 && lines[end - 1].replace(/[|\s]/g, '') === '') end -= 1;
    return lines.slice(0, end).join('\n');
  };
  // A "|" typed into a cell would move every cell after it; the last column has none after it.
  const plain = (text: string) => text.replace(/\s*\|\s*/g, ' / ').replace(/[\r\n\t]+/g, ' ');
  // A line keeps the number of cells it was written with, as "# Heading" is not "# Heading | | ".
  const put = (lines: string[], row: number, col: number, texts: string[]) => {
    while (lines.length <= row) lines.push('');
    let count = lines[row].trim() === '' ? columns : lines[row].split('|').length;
    const cells = cellsOf(lines[row]);
    texts.forEach((text, i) => {
      const at = Math.min(col + i, columns - 1);
      if (text !== '') count = Math.max(count, at + 1);
      if (col + i >= columns) {
        if (texts.slice(i).some((rest) => rest !== '')) cells[at] += ' | ' + text;
      } else cells[at] = at < columns - 1 ? plain(text) : text.replace(/[\r\n\t]+/g, ' ');
    });
    lines[row] = cells.some((c) => c.trim() !== '') ? cells.slice(0, Math.min(count, columns)).join(' | ') : '';
  };
  const emptied = (value: string) => {
    const lines = linesOf(value);
    const heading = (line: string) => !words && /^\s*#/.test(line);
    const kinds = lines.map((line) => (heading(line) ? '' : cellsOf(line)[0])).filter((name) => /\d/.test(name))
      .map((name) => name.replace(/\d+/g, '').trim().toLowerCase());
    if (!kinds.some((kind, i) => kind !== '' && kinds.indexOf(kind) !== i)) return '';
    return textOf(lines.map((line) => {
      const name = cellsOf(line)[0];
      return heading(line) ? line : name === '' ? '' : [name].concat(Array(columns - 1).fill('')).join(' | ');
    }));
  };
  return {
    /** The rows as cells. */
    rows: (value: string) => linesOf(value).map(cellsOf),
    /** One cell typed; a row past the last one is a new row. */
    set: (value: string, row: number, col: number, text: string) => {
      const lines = linesOf(value);
      put(lines, row, col, [text]);
      return textOf(lines);
    },
    remove: (value: string, row: number) => textOf(linesOf(value).filter((_, i) => i !== row)),
    /** What Clear all leaves: nothing, or the first column where it names the rows, and the "# Heading" lines
     *  among them. It does where two first cells are the same but for their number, as "Quarter-final 1"
     *  and "Quarter-final 2" are. */
    emptied,
    /** What a second Clear all takes: what stands there now, or what the first took where nobody has
     *  written in the list since. */
    taken: (was: string, now: string) => (now === emptied(was) ? was : now),
    /** What Undo makes of a list that Clear all took `was` from, with what was written in `now` since. A
     *  row still under a name Clear all kept gets its new cells back in that row; any other written row
     *  is added at the end, so no row's score comes to stand beside another's name. */
    restored: (was: string, now: string) => {
      const left = emptied(was);
      if (now === left) return was;
      const lines = linesOf(was);
      const names = lines.map((line) => cellsOf(line)[0].trim());
      const written = linesOf(now);
      const typed = written.map((line) => cellsOf(line)[0].trim());
      const count = (all: string[], name: string) => all.filter((other) => other === name).length;
      const more: string[] = [];
      written.forEach((line, row) => {
        if (line.trim() === '' || linesOf(left).indexOf(line) >= 0) return;
        const name = typed[row];
        // Two rows of one name are told apart by their order, while both are there.
        if (left === '' || name === '' || !count(names, name) || count(names, name) !== count(typed, name)) {
          more.push(line);
          return;
        }
        let at = names.indexOf(name);
        for (let before = count(typed.slice(0, row), name); before > 0; before -= 1) at = names.indexOf(name, at + 1);
        cellsOf(line).forEach((text, col) => {
          if (col > 0 && text !== '') put(lines, at, col, [text]);
        });
      });
      return textOf(lines.concat(more));
    },
    /** Cells copied from a spreadsheet, or lines with "|", put in from this cell on; null for a plain
     *  word, which the box takes as any other. */
    paste: (value: string, row: number, col: number, text: string) => {
      const pasted = text.replace(/\r\n?/g, '\n').replace(/\n+$/, '');
      if (!/[\n\t|]/.test(pasted)) return null;
      const mark = pasted.indexOf('\t') >= 0 ? '\t' : '|';
      const lines = linesOf(value);
      pasted.split('\n').forEach((line, i) => put(lines, row + i, col, line.split(mark).map((c) => c.trim())));
      return textOf(lines);
    },
  };
}

/** `listEdits` as a page's script declares it: the exported operator pages' copy. */
export const LIST_EDITS_PAGE_JS = `var listEdits = (${String(listEdits)});`;
