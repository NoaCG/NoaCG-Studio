// THE ORDER OF A LIST'S ROWS: by a column the operator names, or by the rule a graphic declares.
//
// A ranking's graphic says on the list field's element which value decides, and whether high or low
// is best: `data-order='{"by":[{"column":"Points","top":"high"}]}'`. Whoever makes the graphic writes
// it, because only the graphic knows: goals, golf strokes and lap times read alike from outside.
// Nothing here guesses a rule from a column's name.
//
// PURE, on the same text a list field holds: a row a line, "|" between the cells (./listTable.ts).
// A line with "# " in front parts the list: the rows between two of them order among themselves. A
// row with nothing to compare ("DNF", an empty cell) goes last, after it an empty line, and equal
// rows keep the order they stand in, so ordering twice changes nothing.

/** One thing rows are compared by: a column, or a sum of columns with their weights. */
export interface OrderKey {
  column?: string;
  sum?: Record<string, number>;
  top: 'high' | 'low';
  /** A value with "+" in front is that far behind the best one without: "1:02.3", "+0.4". */
  gaps?: boolean;
  /** What words are worth: `{ "E": 0 }` in golf. */
  words?: Record<string, number>;
}

export interface OrderRule {
  /** The first key that tells two rows apart decides. */
  by: OrderKey[];
  /** Columns that follow others as they change (`counted`): `{ "Points": { "Won": 3, "Drawn": 1 } }`. */
  count?: Record<string, Record<string, number>>;
  /** The column that holds the place, written 1, 2, 3. Rows equal in every key share one, and a row
   *  with nothing to compare by the first key has none. */
  place?: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isNumbers = (value: unknown): value is Record<string, number> => isRecord(value) && Object.values(value).every((n) => typeof n === 'number' && Number.isFinite(n));

/** The rule in a `data-order` attribute, or null when it is no rule for these columns: a rule that
 *  names a column the list does not have orders nothing. */
export function readOrderRule(text: string | null | undefined, columns: readonly string[]): OrderRule | null {
  if (!text) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(raw) || !Array.isArray(raw.by) || raw.by.length === 0) return null;
  const has = (name: string) => at(columns, name) >= 0;
  const count = raw.count ?? {};
  if (!isRecord(count) || !Object.entries(count).every(([name, parts]) => has(name) && isNumbers(parts) && Object.keys(parts).every(has))) return null;
  if (raw.place !== undefined && !(typeof raw.place === 'string' && has(raw.place))) return null;
  const by: OrderKey[] = [];
  for (const key of raw.by) {
    if (!isRecord(key) || (key.top !== 'high' && key.top !== 'low')) return null;
    if (typeof key.column === 'string' ? !has(key.column) : !isNumbers(key.sum) || !Object.keys(key.sum).every(has)) return null;
    if (key.words !== undefined && !isNumbers(key.words)) return null;
    by.push(key as unknown as OrderKey);
  }
  return { by, count: count as OrderRule['count'], place: raw.place as string | undefined };
}

const CHARS: Record<string, string> = { quot: '"', apos: "'", amp: '&', lt: '<', gt: '>' };
const decoded = (text: string) =>
  text.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(quot|apos|amp|lt|gt));/gi, (all, ten, hex, name) => {
    if (name) return CHARS[name.toLowerCase()];
    const code = ten ? Number(ten) : parseInt(hex, 16);
    return code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });

/** The attributes of each element of an HTML text, in turn. What stands in a comment, or as text in a
 *  script or a style, is no element. */
export function* elementsOf(html: string): Generator<Record<string, string>> {
  const tag = /<([a-z][\w-]*)((?:\s+[^\s"'=<>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*\/?>/iy;
  const lower = html.toLowerCase();
  for (let i = html.indexOf('<'); i >= 0; i = html.indexOf('<', i)) {
    if (html.startsWith('<!--', i)) {
      i = html.indexOf('-->', i + 4);
      if (i < 0) return;
      continue;
    }
    tag.lastIndex = i;
    const found = tag.exec(html);
    if (!found) {
      i += 1;
      continue;
    }
    const attributes: Record<string, string> = {};
    for (const [, name, double, single, bare] of found[2].matchAll(/([^\s"'=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g)) attributes[name.toLowerCase()] ??= decoded(double ?? single ?? bare ?? '');
    yield attributes;
    i = tag.lastIndex;
    const name = found[1].toLowerCase();
    if (!['script', 'style', 'textarea', 'title', 'template'].includes(name)) continue;
    i = lower.indexOf(`</${name}`, i);
    if (i < 0) return;
  }
}

/** The rule a graphic declares for one of its list fields, read from the text of its HTML. */
export function orderRuleOf(html: string, field: string, columns: readonly string[]): OrderRule | null {
  if (!html.includes('data-order')) return null;
  for (const attributes of elementsOf(html)) if (attributes.id === field) return readOrderRule(attributes['data-order'], columns);
  return null;
}

const QUOTES = 'it is no JSON. Write the attribute in single quotes and everything in it in double ones.';
/** What is wrong with the rules that a graphic declares, a sentence each. Where a rule cannot be read the
 *  operator sees no "Order by itself" and nothing says why, so `noacg validate` does. `columns`: those of
 *  each list field, null for a field that is no table. */
export function orderRuleProblems(html: string, columns: ReadonlyMap<string, string[] | null>): string[] {
  if (!html.includes('data-order')) return [];
  // The first inner quote ends such an attribute, and the element is not read at all.
  // A comment without an end takes the rest, as in a page, so the text is read only once.
  const broken = [...html.matchAll(/<!--(?:[\s\S]*?-->|[\s\S]*)|\s(data-order)\s*=\s*"\s*\{\s*"/g)].some(([, outsideComments]) => outsideComments);
  const problems = broken ? [`data-order: ${QUOTES}`] : [];
  for (const { id = '', 'data-order': text } of elementsOf(html)) {
    // Others use the attribute for a number of their own.
    if (!text?.trim().startsWith('{')) continue;
    const own = columns.get(id);
    const said = own === undefined ? `it stands on ${id ? `"${id}"` : 'an element without an id'}, which is no list field. Put it on the element of the field that holds the rows.`
      : own === null ? 'the title of its field names no columns. End the title with them in brackets, as in "Table (Team | Won | Points)".'
        : readOrderRule(text, own) ? null
          : unread(text, own);
    if (said) problems.push(`data-order${own === undefined ? '' : ` of ${id}`}: ${said}`);
  }
  return problems;
}
function unread(text: string, columns: string[]): string {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return QUOTES;
  }
  const { by, count, place } = raw as { by?: unknown; count?: unknown; place?: unknown };
  const keys = (Array.isArray(by) ? by : []).filter(isRecord);
  const counts = isRecord(count) ? count : {};
  const named = [
    ...keys.flatMap((key) => (typeof key.column === 'string' ? [key.column] : isRecord(key.sum) ? Object.keys(key.sum) : [])),
    ...Object.entries(counts).flatMap(([name, parts]) => [name, ...(isRecord(parts) ? Object.keys(parts) : [])]),
    ...(typeof place === 'string' ? [place] : []),
  ];
  const strange = [...new Set(named)].filter((name) => at(columns, name) < 0);
  if (strange.length) return `it names ${strange.map((name) => `"${name}"`).join(' and ')}, and the columns are ${columns.join(' | ')}.`;
  return '"by" is a list, and each entry has a "column" or a "sum" and says "top": "high" or "low". The weights in "sum", "count" and "words" are numbers.';
}

/** All that orders and counts, in one function that reads nothing outside its body and uses no syntax the
 *  build lowers into a shared helper (no `?.`, no `??`): the two exported operator pages carry its source. */
export function listOrdering(words = false) {
  const at = (columns: readonly string[], name: string) => columns.findIndex((c) => c.toLowerCase() === name.trim().toLowerCase());

  /** "12", "1 204", "-3", "+5", "2,5", "45 %" and "1:02.3" as a number, a clock as its seconds; else null.
   *  A comma before three digits groups thousands, as ./adjustedValue.ts reads it, but not in a clock nor
   *  `among` clocks: "59,999" beside "1:02,345" is under a minute. */
  function valueOf(text: string, among: readonly string[] = [text]): number | null {
    const clocks = among.some((other) => /\d:\d/.test(other));
    const plain = text.trim().replace(/[\u2212\u2013]/g, '-').replace(/(\d)[ \u00a0\u202f](?=\d{3}(\D|$))/g, '$1').replace(/,(?=\d{3}(\D|$))/g, clocks ? '.' : '').replace(',', '.').replace(/\s*%$/, '');
    if (!/^[+-]?(\d+:){0,2}(\d+(\.\d+)?|\.\d+)$/.test(plain)) return null;
    const value = plain.replace(/^[+-]/, '').split(':').reduce((sum, part) => sum * 60 + Number(part), 0);
    return plain.startsWith('-') ? -value : value;
  }

  const linesOf = (value: string) => value.replace(/\r\n?/g, '\n').split('\n');

  const cellsOf = (line: string, columns: number): string[] => {
    const parts = line.split('|').map((c) => c.trim());
    return parts.length > columns ? [...parts.slice(0, columns - 1), parts.slice(columns - 1).join(' | ')] : parts;
  };

  const written = (line: string, columns: number, col: number, text: string): string => {
    if ((cellsOf(line, columns)[col] || '') === text) return line;
    // The other cells stay as typed, a space at the end of a word included.
    const parts = line.split('|');
    const cells = parts.length > columns ? [...parts.slice(0, columns - 1), parts.slice(columns - 1).join('|')] : parts;
    while (cells.length <= col) {
      const last = cells.length - 1;
      cells[last] = last > 0 && cells[last].trim() === '' ? '  ' : `${cells[last]} `;
      cells.push('');
    }
    cells[col] = `${col > 0 ? ' ' : ''}${text}${col < cells.length - 1 ? ' ' : ''}`;
    return cells.join('|');
  };

  // In a list of our own designs "#" starts a word (./listShapes.ts).
  const isHeading = (line: string) => !words && /^\s*#/.test(line);

  /** The list's line numbers, each part of it in the order `each` gives its rows. Headings stay where they
   *  are, and empty lines end their part, so also a row left with nothing but its place. */
  function parted(lines: readonly string[], columns: number, each: (rows: string[][], numbers: number[]) => number[], place = -1): number[] {
    const out: number[] = [];
    let part: number[] = [];
    let empty: number[] = [];
    const close = () => {
      out.push(...each(part.map((i) => cellsOf(lines[i], columns)), part).map((i) => part[i]), ...empty);
      part = [];
      empty = [];
    };
    lines.forEach((line, i) => {
      if (!isHeading(line)) return void (cellsOf(line, columns).some((cell, col) => col !== place && cell !== '') ? part : empty).push(i);
      close();
      out.push(i);
    });
    close();
    return out;
  }

  /** What each row is worth for one key; null has nothing to compare. */
  function worth(rows: readonly string[][], columns: readonly string[], key: OrderKey): (number | null)[] {
    const read = (text: string, among?: readonly string[]): number | null => {
      const word = Object.keys(key.words || {}).find((w) => w.toLowerCase() === text.trim().toLowerCase());
      return word === undefined ? valueOf(text, among) : key.words![word];
    };
    if (key.column === undefined) return rows.map((row) => summed(row, columns, key.sum!, read));
    const texts = rows.map((row) => row[at(columns, key.column!)] || '');
    const values = texts.map((text) => read(text, texts));
    if (!key.gaps) return values;
    const behind = (text: string) => text.trim().startsWith('+');
    const whole = values.filter((v, i): v is number => v !== null && !behind(texts[i]));
    const best = whole.length === 0 ? 0 : key.top === 'high' ? Math.max(...whole) : Math.min(...whole);
    return values.map((v, i) => (v === null || !behind(texts[i]) ? v : key.top === 'high' ? best - v : best + v));
  }

  /** The weighted sum, an empty cell as nought; null when all are empty or one is no number. */
  function summed(row: readonly string[], columns: readonly string[], parts: Record<string, number>, read: (text: string) => number | null): number | null {
    let sum = 0;
    let any = false;
    for (const [name, weight] of Object.entries(parts)) {
      const text = (row[at(columns, name)] || '').trim();
      const value = read(text);
      if (value === null && isBlank(text)) continue;
      if (value === null) return null;
      sum += value * weight;
      any = true;
    }
    return any ? Number(sum.toFixed(6)) : null;
  }

  const isBlank = (text: string) => /^\s*[-\u2013\u2014]?\s*$/.test(text);
  /** Whether every column of a sum is empty, or has a dash for none. */
  const nothing = (row: readonly string[], columns: readonly string[], parts: Record<string, number>) => Object.keys(parts).every((name) => isBlank(row[at(columns, name)] || ''));

  /** Better first, nothing last; 0 when they are equal. */
  const compare = (a: number | null, b: number | null, top: 'high' | 'low'): number =>
    a === null || b === null ? Number(a === null) - Number(b === null) : top === 'high' ? b - a : a - b;

  /** Which line of the list stands where in the rule's order, and the place each of its lines has. */
  function placed(lines: readonly string[], columns: readonly string[], rule: OrderRule): { order: number[]; places: Map<number, string> } {
    const places = new Map<number, string>();
    const order = parted(lines, columns.length, (rows, numbers) => {
      const worths = rule.by.map((key) => worth(rows, columns, key));
      const between = (a: number, b: number) => {
        for (let k = 0; k < rule.by.length; k += 1) {
          const difference = compare(worths[k][a], worths[k][b], rule.by[k].top);
          if (difference !== 0) return difference;
        }
        return 0;
      };
      const sorted = rows.map((_, i) => i).sort((a, b) => between(a, b) || a - b);
      let place = 0;
      sorted.forEach((i, n) => {
        if (n === 0 || between(sorted[n - 1], i) !== 0) place = n + 1;
        places.set(numbers[i], worths[0][i] === null ? '' : String(place));
      });
      return sorted;
    }, rule.place === undefined ? -1 : at(columns, rule.place));
    lines.forEach((line, i) => !places.has(i) && !isHeading(line) && places.set(i, ''));
    return { order, places };
  }

  /** The order the rule gives: which line of `value` stands at each line. */
  const orderOf = (value: string, columns: readonly string[], rule: OrderRule): number[] => placed(linesOf(value), columns, rule).order;

  /** The list in the rule's order, its places written where the rule names their column. */
  function ordered(value: string, columns: readonly string[], rule: OrderRule): string {
    const lines = linesOf(value);
    const { order, places } = placed(lines, columns, rule);
    return order.map((i) => {
      const place = places.get(i);
      return rule.place === undefined || place === undefined ? lines[i] : written(lines[i], columns.length, at(columns, rule.place), place);
    }).join('\n');
  }

  /** One row after an edit, its counted columns moved by what the edit changed: a win typed as 11 where
   *  10 stood adds three points to what stands there. So points taken from a team stay taken, and
   *  points typed by hand stay as typed. No wins is none: emptied, they take their points along, and the
   *  first ones count from nought. Points that stand beside empty columns were given by hand, and are not
   *  counted again when the columns are filled in. `was` is the row before the edit; `typed` says which of its
   *  columns were typed in since, whatever stands there now. */
  function counted(was: string, now: string, columns: readonly string[], rule: OrderRule, typed: (column: number) => boolean = () => false): string {
    let row = now;
    const before = cellsOf(was, columns.length);
    const after = cellsOf(now, columns.length);
    for (const [name, parts] of Object.entries(rule.count || {})) {
      const col = at(columns, name);
      const stood = before[col] || '';
      if (typed(col) || (after[col] || '') !== stood) continue;
      const from = nothing(before, columns, parts) ? 0 : summed(before, columns, parts, valueOf);
      const to = nothing(after, columns, parts) ? 0 : summed(after, columns, parts, valueOf);
      if (to === null || to === from) continue;
      const old = valueOf(stood);
      if (stood === '') row = written(row, columns.length, col, String(to));
      else if (old !== null && from !== null && !(old > 0 && nothing(before, columns, parts))) {
        const figure = Number((old + to - from).toFixed(6));
        // 12.50 keeps its two decimals, as a press does (./adjustedValue.ts).
        const two = /^[^:]*[.,]\d\d$/.test(stood.trim()) && Number(figure.toFixed(2)) === figure;
        row = written(row, columns.length, col, two ? figure.toFixed(2) : String(figure));
      }
    }
    return row;
  }

  /** A list being filled in, each of its rows counted from what the list held before. `typed` says which cells
   *  were typed in since. */
  function countedRows(was: string, now: string, columns: readonly string[], rule: OrderRule, typed: (row: number, column: number) => boolean): string {
    const before = was.split('\n');
    return now.split('\n').map((line, row) => counted(before[row] || '', line, columns, rule, (col) => typed(row, col))).join('\n');
  }

  /** Where a row of `before` stands in a list that came from elsewhere, or -1 when that can't be told. It is
   *  known by its first cell that no rule writes, and two rows of one name cannot be told apart. The empty
   *  row after the last one stays the one after the last. */
  function rowIn(before: string, after: string, row: number, columns: readonly string[], rule?: OrderRule | null): number {
    const written = rule ? Object.keys(rule.count || {}).concat(rule.place === undefined ? [] : [rule.place]).map((name) => at(columns, name)) : [];
    const own = Math.max(0, columns.findIndex((_, col) => written.indexOf(col) < 0));
    const names = (value: string) => (value === '' ? [] : linesOf(value).map((line) => (cellsOf(line, columns.length)[own] || '').trim()));
    const old = names(before);
    const now = names(after);
    const name = old[row] || '';
    if (name === '') return before.split('\n')[row] ? -1 : now.length;
    return [old, now].every((list) => list.indexOf(name) === list.lastIndexOf(name)) ? now.indexOf(name) : -1;
  }

  /** A row without its place, which the rule writes and nobody types. */
  const unplaced = (line: string, columns: readonly string[], rule: OrderRule): string =>
    cellsOf(line, columns.length).filter((_, col) => rule.place === undefined || col !== at(columns, rule.place)).join('|');

  /** The list by one column, as a press on its heading asks: numbers and times best first, words A to Z.
   *  Gaps and words are read as the graphic's rule for the column says. */
  function sortedBy(value: string, columns: readonly string[], column: number, top: 'high' | 'low', rule?: OrderRule | null): string {
    const key = rule && rule.by.find((one) => one.column !== undefined && at(columns, one.column) === column);
    const lines = linesOf(value);
    const order = parted(lines, columns.length, (rows) => {
      const texts = rows.map((row) => row[column] || '');
      const values = key ? worth(rows, columns, key) : texts.map((text) => valueOf(text, texts));
      const words = values.every((v) => v === null);
      return rows.map((_, i) => i).sort((a, b) => {
        if (!words) return compare(values[a], values[b], top) || a - b;
        if (texts[a] === '' || texts[b] === '') return Number(texts[a] === '') - Number(texts[b] === '') || a - b;
        return texts[a].localeCompare(texts[b]) * (top === 'high' ? 1 : -1) || a - b;
      });
    });
    if (!words) return order.map((i) => lines[i]).join('\n');
    // In a list of our own designs an empty line stays where it is: a standings table counts it as a place.
    const empty = lines.map((line) => /^[|\s]*$/.test(line));
    const rest = order.filter((i) => !empty[i]);
    return lines.map((line, i) => (empty[i] ? line : lines[rest.shift()!])).join('\n');
  }

  /** One row a step up or down. A column of places keeps its numbers where they stand. */
  function movedRow(value: string, row: number, step: -1 | 1, columns: readonly string[] = [], rule?: OrderRule | null): string {
    const lines = linesOf(value);
    const to = row + step;
    if (row < 0 || row >= lines.length || to < 0 || to >= lines.length) return value;
    const place = !rule || rule.place === undefined || isHeading(lines[row]) || isHeading(lines[to]) ? -1 : at(columns, rule.place);
    const [here, there] = [row, to].map((i) => cellsOf(lines[i], columns.length)[place] || '');
    [lines[row], lines[to]] = [lines[to], lines[row]];
    if (place >= 0) {
      lines[row] = written(lines[row], columns.length, place, here);
      lines[to] = written(lines[to], columns.length, place, there);
    }
    return lines.join('\n');
  }

  return { at, valueOf, orderOf, ordered, counted, countedRows, rowIn, unplaced, sortedBy, movedRow };
}

const titled = listOrdering();
const own = listOrdering(true);
/** The ordering of a list whose title names its columns, or of one of our own designs. */
export const orderingOf = (shape: unknown) => (shape ? own : titled);
const { at, valueOf, orderOf, ordered, counted, countedRows, rowIn, unplaced, sortedBy, movedRow } = titled;
export { valueOf, orderOf, ordered, counted, countedRows, rowIn, unplaced, sortedBy, movedRow };

/** `listOrdering` as a page's script declares it: the exported operator pages' copy. */
export const LIST_ORDER_PAGE_JS = `var listOrdering = (${String(listOrdering)});`;
