// THE ORDER OF A LIST'S ROWS: by a column the operator names, or by the rule a graphic declares.
//
// A ranking's graphic says on the list field's element which value decides, and whether high or low
// is best: `data-order='{"by":[{"column":"Points","top":"high"}]}'`. Whoever makes the graphic writes
// it, because only the graphic knows: goals, golf strokes and lap times read alike from outside.
// Nothing here guesses a rule from a column's name.
//
// PURE, on the same text a list field holds: a row a line, "|" between the cells (./listTable.ts).
// A line with "# " in front and an empty line part the list: the rows between them order among
// themselves. A row with nothing to compare ("DNF", an empty cell) goes last, and equal rows keep
// the order they stand in, so ordering twice changes nothing.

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

/** The rule a graphic declares for one of its list fields. */
export function orderRuleOf(html: string, field: string, columns: readonly string[]): OrderRule | null {
  if (!html.includes('data-order')) return null;
  const element = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html').getElementById(field);
  return readOrderRule(element?.getAttribute('data-order'), columns);
}

const at = (columns: readonly string[], name: string) => columns.findIndex((c) => c.toLowerCase() === name.trim().toLowerCase());

/** "12", "1 204", "-3", "+5", "2,5" and "1:02.3" as a number, a clock as its seconds; else null. A
 *  comma before three digits groups thousands, as ./adjustedValue.ts reads it. */
export function valueOf(text: string): number | null {
  const plain = text.trim().replace(/[\u2212\u2013]/g, '-').replace(/(\d)[ \u00a0\u202f](?=\d{3}(\D|$))/g, '$1').replace(/,(?=\d{3}(\D|$))/g, '').replace(',', '.');
  if (!/^[+-]?(\d+:){0,2}\d+(\.\d+)?$/.test(plain)) return null;
  const value = plain.replace(/^[+-]/, '').split(':').reduce((sum, part) => sum * 60 + Number(part), 0);
  return plain.startsWith('-') ? -value : value;
}

const linesOf = (value: string) => value.replace(/\r\n?/g, '\n').split('\n');

const cellsOf = (line: string, columns: number): string[] => {
  const parts = line.split('|').map((c) => c.trim());
  return parts.length > columns ? [...parts.slice(0, columns - 1), parts.slice(columns - 1).join(' | ')] : parts;
};

const written = (line: string, columns: number, col: number, text: string): string => {
  const cells = cellsOf(line, columns);
  if ((cells[col] ?? '') === text) return line;
  while (cells.length <= col) cells.push('');
  cells[col] = text;
  return cells.join(' | ');
};

/** The list's line numbers, each part of it in the order `each` gives its rows. Headings and empty
 *  lines stay where they are. */
function parted(lines: readonly string[], columns: number, each: (rows: string[][]) => number[]): number[] {
  const out: number[] = [];
  let part: number[] = [];
  const close = () => {
    out.push(...each(part.map((i) => cellsOf(lines[i], columns))).map((i) => part[i]));
    part = [];
  };
  lines.forEach((line, i) => {
    if (!/^\s*#/.test(line) && line.replace(/[|\s]/g, '') !== '') return void part.push(i);
    close();
    out.push(i);
  });
  close();
  return out;
}

/** What each row is worth for one key; null has nothing to compare. */
function worth(rows: readonly string[][], columns: readonly string[], key: OrderKey): (number | null)[] {
  const read = (text: string): number | null => {
    const word = Object.keys(key.words ?? {}).find((w) => w.toLowerCase() === text.trim().toLowerCase());
    return word === undefined ? valueOf(text) : key.words![word];
  };
  if (key.column === undefined) return rows.map((row) => summed(row, columns, key.sum!, read));
  const texts = rows.map((row) => row[at(columns, key.column!)] ?? '');
  const values = texts.map(read);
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
    const text = (row[at(columns, name)] ?? '').trim();
    if (text === '') continue;
    const value = read(text);
    if (value === null) return null;
    sum += value * weight;
    any = true;
  }
  return any ? Number(sum.toFixed(6)) : null;
}

/** Better first, nothing last; 0 when they are equal. */
const compare = (a: number | null, b: number | null, top: 'high' | 'low'): number =>
  a === null || b === null ? Number(a === null) - Number(b === null) : top === 'high' ? b - a : a - b;

/** Which line of the list stands where in the rule's order, and the place each row has. */
function placed(lines: readonly string[], columns: readonly string[], rule: OrderRule): { order: number[]; places: Map<number, string> } {
  const places = new Map<number, string>();
  let from = 0;
  const order = parted(lines, columns.length, (rows) => {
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
      places.set(from + n, worths[0][i] === null ? '' : String(place));
    });
    // Counted in the list's own lines: a heading or an empty line follows each part.
    from += rows.length + 1;
    return sorted;
  });
  return { order, places };
}

/** The order the rule gives: which line of `value` stands at each line. */
export const orderOf = (value: string, columns: readonly string[], rule: OrderRule): number[] => placed(linesOf(value), columns, rule).order;

/** The list in the rule's order, its places written where the rule names their column. */
export function ordered(value: string, columns: readonly string[], rule: OrderRule): string {
  const lines = linesOf(value);
  const { order, places } = placed(lines, columns, rule);
  return order.map((i, n) => {
    const place = places.get(n);
    return rule.place === undefined || place === undefined ? lines[i] : written(lines[i], columns.length, at(columns, rule.place), place);
  }).join('\n');
}

/** One row after an edit, its counted columns moved by what the edit changed: a win typed as 11 where
 *  10 stood adds three points to what stands there. So points taken from a team stay taken, and
 *  points typed by hand stay as typed. `was` is the row before the edit. */
export function counted(was: string, now: string, columns: readonly string[], rule: OrderRule): string {
  let row = now;
  const before = cellsOf(was, columns.length);
  const after = cellsOf(now, columns.length);
  for (const [name, parts] of Object.entries(rule.count ?? {})) {
    const col = at(columns, name);
    const stood = before[col] ?? '';
    if ((after[col] ?? '') !== stood) continue;
    const from = summed(before, columns, parts, valueOf);
    const to = summed(after, columns, parts, valueOf);
    if (to === null || to === from) continue;
    const old = valueOf(stood);
    if (stood === '') row = written(row, columns.length, col, String(to));
    else if (old !== null && from !== null) row = written(row, columns.length, col, String(Number((old + to - from).toFixed(6))));
  }
  return row;
}

/** The list by one column, as a press on its heading asks: numbers and times best first, words A to Z. */
export function sortedBy(value: string, columns: readonly string[], column: number, top: 'high' | 'low'): string {
  const lines = linesOf(value);
  return parted(lines, columns.length, (rows) => {
    const texts = rows.map((row) => row[column] ?? '');
    const values = texts.map(valueOf);
    const words = values.every((v) => v === null);
    return rows.map((_, i) => i).sort((a, b) => {
      if (!words) return compare(values[a], values[b], top) || a - b;
      if (texts[a] === '' || texts[b] === '') return Number(texts[a] === '') - Number(texts[b] === '') || a - b;
      return texts[a].localeCompare(texts[b]) * (top === 'high' ? 1 : -1) || a - b;
    });
  }).map((i) => lines[i]).join('\n');
}

/** One row a step up or down. */
export function movedRow(value: string, row: number, step: -1 | 1): string {
  const lines = linesOf(value);
  if (row < 0 || row >= lines.length || row + step < 0 || row + step >= lines.length) return value;
  [lines[row], lines[row + step]] = [lines[row + step], lines[row]];
  return lines.join('\n');
}
