// WHO IS LIT IN A LIST, BY NAME (#4759). The line-ups, standings and timing towers light the row their
// field names (`litRowJs`, templates/competition/results/shared.ts). This is the operator's side of it:
// the names to choose from, the next and the previous one, and the box that goes with its person when the
// list is edited on the same page.
//
// The two exported operator pages carry `litNaming` as its own source, as they carry the list tables. So
// it reads nothing outside its body and uses no syntax the build lowers into a shared helper (no `?.`, no
// `??`, no spread).

import type { FieldDescriptor } from '../model/fieldModel';

/** Which list a field names a row of, how the graphic parts and counts its lines, and its text now.
 *  `rows` and `spaced` count the rows drawn, `places` counts a line without a name too. */
export type LitNames = NonNullable<FieldDescriptor['names']>;
export type LitReading = LitNames['reading'];

/** The field that says who is lit and its list, or null: a graphic whose code reads no "NAME (2)" gets no
 *  box of names, so one saved or exported before this keeps what it has. */
export function litNamesOf(js: string): { key: string; names: LitNames } | null {
  const key = /function litRow\(\) \{[\s\S]*?getElementById\('(f\d+)'\)/.exec(js)?.[1];
  if (!key || !js.includes('var numbered = ')) return null;
  const reading = js.includes('function timingParts(line)') ? 'spaced' : js.includes("setAttribute('data-positions'") ? 'places' : 'rows';
  return { key, names: { list: 'f2', reading, text: '' } };
}

export function litNaming() {
  /** A line with a name: its place in the count, and how many places the list has. */
  type Row = { line: number; place: number; of: number; name: string };
  // A box whose person left the list, by its key: the name it still holds, and the line of the list as it
  // stands now where that row was: the first one after it, or (`there`) the row itself without a name.
  // `back` is the car number it held, for when a row has that name again. `typed` is a name that came up in
  // a line being typed: "GOBLIN" on the way to "GOBLIN KING" is not the one who left.
  const left: Record<string, { value: string; line: number; there: boolean; back: string; typed: boolean }> = Object.create(null);
  const low = (text: string) => text.trim().toLowerCase();

  /** The name on a line, as its graphic parts it. */
  const nameOn = (raw: string, reading: LitReading): string => {
    const line = raw.trim();
    return reading === 'spaced' && line.indexOf('|') < 0 ? line.replace(/^(.*\S)\s+\S+$/, '$1') : line.split('|')[0].trim();
  };
  const rowsOf = (text: string, reading: LitReading): Row[] => {
    const out: Row[] = [];
    let place = 0;
    (reading === 'places' ? text.trimEnd() : text).split('\n').forEach((raw, line) => {
      const name = nameOn(raw, reading);
      if (reading === 'places' || name !== '') place++;
      if (name !== '') out.push({ line: line, place: place, of: 0, name: name });
    });
    out.forEach((row) => { row.of = place; });
    return out;
  };
  const same = (rows: Row[], name: string) => rows.filter((row) => low(row.name) === low(name));

  /** The row this value lights, as the graphic finds it; null for nobody. */
  const find = (rows: Row[], value: string): Row | null => {
    const text = low(value);
    const named = same(rows, text);
    if (named.length > 0) return named[0];
    const numbered = /^(.*\S) \((\d+)\)$/.exec(text);
    if (numbered) {
      const all = same(rows, numbered[1]);
      if (all.length > 0) return all[Math.min(Number(numbered[2]), all.length) - 1] || null;
    }
    if (rows.length === 0 || !isNumber(text)) return null;
    const asked = Math.max(1, Math.min(placeOf(text), rows[0].of));
    return rows.filter((row) => row.place === asked)[0] || null;
  };
  const placeOf = (text: string) => (text.trim() === '' ? 1 : parseInt(text, 10));
  const isNumber = (text: string) => text === '' || /^[+-]?\d+([.,]\d+)?$/.test(text);
  /** What the box holds for this row, one of `rows` itself. */
  const valueOf = (rows: Row[], row: Row): string => {
    const all = same(rows, row.name);
    const value = all.length > 1 ? row.name + ' (' + (all.indexOf(row) + 1) + ')' : row.name;
    // A name that would light another row, "GOBLIN (2)" beside two GOBLINs, is told by its place, and
    // beside a row named by that figure with a "+", which the graphic counts the same.
    return [value, String(row.place)].filter((text) => find(rows, text) === row)[0] || '+' + row.place;
  };

  /** Where a line of `was` stands in `now`: its line, or -1 when it left. */
  const lineIn = (was: string, now: string, line: number, reading: LitReading): number => {
    const a = was.split('\n');
    const b = now.split('\n');
    let top = 0;
    while (top < a.length && top < b.length && a[top] === b[top]) top++;
    let end = 0;
    while (end < a.length - top && end < b.length - top && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
    if (line < top) return line;
    if (line >= a.length - end) return b.length - (a.length - line);
    // One line edited in its place.
    if (a.length === b.length && a.length - top - end === 1) return line;
    const lineOf = (reads: (text: string) => string): number => {
      const wanted = reads(a[line]);
      if (wanted === '') return -1;
      let before = 0;
      for (let i = top; i < line; i++) if (reads(a[i]) === wanted) before++;
      let found = -1;
      for (let i = top; i < b.length - end; i++) if (reads(b[i]) === wanted && (found < 0 || before-- > 0)) found = i;
      return found;
    };
    const whole = lineOf((text) => text);
    return whole >= 0 ? whole : lineOf((text) => low(nameOn(text, reading)));
  };
  /** The same, and a name new to the list in its place is the same row too: a list pasted over the old. */
  const rowIn = (was: string, now: string, line: number, reading: LitReading): number => {
    const found = lineIn(was, now, line, reading);
    if (found >= 0) return found;
    const there = rowsOf(now, reading).filter((row) => row.line === line)[0];
    return there && same(rowsOf(was, reading), there.name).length === 0 ? line : -1;
  };

  return {
    /** What a press on the box offers. */
    offers: (text: string, reading: LitReading): string[] => {
      const rows = rowsOf(text, reading);
      return rows.map((row) => valueOf(rows, row));
    },
    /** Which of these offers the value lights, or -1. */
    at: (text: string, value: string, reading: LitReading): number => {
      const rows = rowsOf(text, reading);
      const row = find(rows, value);
      return row ? rows.indexOf(row) : -1;
    },
    /** What the box shows for its value: the name a number means, where the list has one there. */
    shown: (text: string, value: string, reading: LitReading): string => {
      const rows = rowsOf(text, reading);
      const row = isNumber(low(value)) ? find(rows, value) : null;
      return row ? valueOf(rows, row) : value;
    },
    /** What was typed, as the value it makes: a name of the list, whole or by its number. Null for
     *  anything else. */
    typed: (text: string, typed: string, reading: LitReading): string | null => {
      const rows = rowsOf(text, reading);
      if (rows.length === 0) return typed.trim();
      const row = low(typed) === '' ? null : find(rows, typed);
      return row ? valueOf(rows, row) : null;
    },
    /** The next (1) or the previous (-1) name, round at the ends. `key` names the box. */
    step: (key: string, text: string, value: string, dir: number, reading: LitReading): string => {
      const rows = rowsOf(text, reading);
      if (rows.length === 0) return value;
      const row = find(rows, value);
      if (row) {
        delete left[key];
        return valueOf(rows, rows[(rows.indexOf(row) + dir + rows.length) % rows.length]);
      }
      const line = left[key] && left[key].value === value ? left[key].line : 0;
      const beside = rows.filter((other) => (dir > 0 ? other.line >= line : other.line < line));
      if (beside.length > 0) return valueOf(rows, beside[dir > 0 ? 0 : beside.length - 1]);
      return valueOf(rows, rows[dir > 0 ? 0 : rows.length - 1]);
    },
    /** The box after an edit of its list from `was` to `now`. Off air a number is a place, and a box whose
     *  person left goes on to who took the place. On air a number becomes the name it means, and the name
     *  of one who left stays, so that nobody else is lit. */
    follow: (key: string, was: string, now: string, value: string, reading: LitReading, onAir: boolean): string => {
      const rows = rowsOf(now, reading);
      const before = rowsOf(was, reading);
      const number = isNumber(low(value)) && same(before, value).length === 0;
      const stood = find(before, value);
      if (number && (!onAir || !stood)) return value;
      const name = number && stood ? valueOf(before, stood) : value;
      const gap = left[key] && left[key].value === value ? left[key] : null;
      if (!stood) {
        const again = gap && gap.back !== '' && same(rows, gap.back).length > 0 ? gap.back : value;
        const back = find(rows, again);
        const old = was.split('\n');
        const isNew = now.split('\n').filter((text) => old.indexOf(text) < 0).length;
        if (back && onAir && isNew < 2 && !(gap && gap.there && gap.line === back.line)) {
          left[key] = { value: again, line: back.line, there: false, back: '', typed: true };
        }
        if (back || !gap) return again;
      }
      const typed = onAir && gap !== null && gap.typed;
      const line = stood ? stood.line : gap ? gap.line : 0;
      const to = stood || (gap && gap.there) ? rowIn(was, now, line, reading) : -1;
      const at = rows.filter((row) => row.line === to)[0];
      // A car number no row has any more would be read as a place, so it is never kept.
      const figure = isNumber(low(name)) && same(before, name).length > 0 && same(rows, name).length === 0;
      if (at && !(typed && low(at.name) !== low(stood!.name))) {
        const next = find(rows, name) === at && !figure ? name : valueOf(rows, at);
        if (typed) left[key] = { value: next, line: to, there: false, back: '', typed: true };
        return next;
      }
      let next = to;
      const lines = was.split('\n').length;
      for (let i = stood ? line + 1 : line; next < 0 && i < lines; i++) next = lineIn(was, now, i, reading);
      if (next < 0) next = now.split('\n').length;
      if (to < 0 && !onAir && rows.length > 0) return valueOf(rows, rows.filter((row) => row.line >= next)[0] || rows[0]);
      // Its name may still be another's: of two GOBLINs one left, and "GOBLIN (0)" is nobody.
      const stays = stood && (figure || find(rows, name)) ? stood.name + ' (0)' : name;
      left[key] = { value: stays, line: next, there: to >= 0 && !typed, back: figure ? name : stood || !gap ? '' : gap.back, typed: false };
      return stays;
    },
  };
}

/** The studio's own, for every page of it: a box is named by its cue and its field. */
export const litBoxes = litNaming();

/** The names a press shows, narrowed to those with what is being typed in them. */
export function namesShown(offers: string[], draft: string | null): string[] {
  const typed = (draft || '').trim().toLowerCase();
  return offers.filter((name) => name.toLowerCase().indexOf(typed) >= 0);
}

/** Which of those Enter takes: the one typed whole (`typed`), else the first. None (-1) for an empty box, and
 *  for a number, which is a place in the list and not the first name with that figure in it. */
export function nameMarked(shown: string[], draft: string, typed: string | null): number {
  if (/^\s*\d*\s*$/.test(draft)) return -1;
  return Math.max(0, typed === null ? 0 : shown.indexOf(typed));
}

/** All of it as a page's script declares it: the exported operator pages' copy. */
export const LIT_NAMES_PAGE_JS = `var litBoxes = (${String(litNaming)})();\nvar namesShown = (${String(namesShown)});\nvar nameMarked = (${String(nameMarked)});`;

/** An edit of a graphic's values, with the box that names a row of an edited list taken along. */
export function withLitName(
  descriptors: readonly FieldDescriptor[],
  edit: Record<string, string>,
  at: { box: (key: string) => string; valueOf: (key: string) => string; onAir: boolean; fixed?: (key: string) => boolean },
): Record<string, string> {
  const d = descriptors.find((field) => field.names && edit[field.names.list] !== undefined);
  if (!d?.names || edit[d.key] !== undefined || at.fixed?.(d.key)) return edit;
  const value = at.valueOf(d.key);
  const next = litBoxes.follow(at.box(d.key), at.valueOf(d.names.list), edit[d.names.list], value, d.names.reading, at.onAir);
  return next === value ? edit : { ...edit, [d.key]: next };
}
