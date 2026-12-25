// A LIST BOX AS A TABLE. An agent's or a designer's list field holds one row a line with "|" between
// the cells, and its title names them: "Results (home | 6-4 | away | note)". The operator surfaces
// draw such a box as rows and columns; the value stays the same text, so the graphic reads what it
// always read.
//
// PURE. `listEdits` ships in the two exported operator pages as its own source, so it reads nothing
// outside its body and uses no syntax the build lowers into a shared helper (no `?.`, no `??`).

const MAX_COLUMNS = 10;

/** The columns a list field's title names, or null: the brackets at its end, else what follows its
 *  last colon, else the whole title. Each has to read as a heading, so "Items (use | between the two
 *  languages)" is no table. */
export function listColumns(field: { kind: string; label: string }): string[] | null {
  if (field.kind !== 'lines' || field.label.length > 300) return null;
  const label = field.label.trim();
  const open = label.endsWith(')') ? label.lastIndexOf('(') : -1;
  const said = open >= 0 ? label.slice(open + 1, -1) : label.slice(label.lastIndexOf(': ') + 1);
  const columns = said.split('|').map((c) => c.trim().replace(/\s+/g, ' '));
  if (columns.length < 2 || columns.length > MAX_COLUMNS) return null;
  if (columns.some((c) => c === '' || c.length > 24 || c.split(' ').length > 3)) return null;
  return columns.map((c) => c.charAt(0).toUpperCase() + c.slice(1));
}

/** The edits of such a box, for this many columns. Each takes the box's text and answers the new one;
 *  a line nobody edited keeps its text as it stood, spaces included. */
export function listEdits(columns: number) {
  const linesOf = (value: string) => (value === '' ? [] : value.replace(/\r\n?/g, '\n').split('\n'));
  // The last column takes what a line has beyond the columns, so no edit loses it.
  const cellsOf = (line: string) => {
    const all = line.split('|').map((c) => c.trim());
    const cells = all.slice(0, columns - 1);
    cells.push(all.slice(columns - 1).join(' | '));
    while (cells.length < columns) cells.push('');
    return cells;
  };
  // Rows emptied at the end are gone; one between others stays, as an empty line does in the box.
  const textOf = (lines: string[]) => {
    let end = lines.length;
    while (end > 0 && lines[end - 1].replace(/[|\s]/g, '') === '') end -= 1;
    return lines.slice(0, end).join('\n');
  };
  // A "|" typed into a cell would move every cell after it.
  const plain = (text: string) => text.replace(/\s*\|\s*/g, ' / ').replace(/[\r\n\t]+/g, ' ');
  const put = (lines: string[], row: number, col: number, texts: string[]) => {
    while (lines.length <= row) lines.push('');
    const cells = cellsOf(lines[row]);
    texts.forEach((text, i) => {
      if (col + i < columns) cells[col + i] = plain(text);
    });
    lines[row] = cells.some((c) => c.trim() !== '') ? cells.join(' | ') : '';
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
