// A ROW CHOSEN FOR SEVERAL FIELDS STAYS WHOLE IN A MERGE (#5372, whose comment has the rules M1 to M6). A list of
// the dashboard fills several cues from one row of a table, and *Load row* one cue. The three-way merge
// (./teamShowMerge.ts) settles cues and fields one by one, so another computer's count beside a choice could
// put one district's name over another's votes.
//
// Nothing of a choice is saved. The record holds the tables, the lists and what the cues held before, so a side
// that CHOSE is known by its cues going from one row to another. Every field of such a group then comes from one
// side. Where that cannot be told for sure, the saved version stands for the whole group.
//
// Pure but for the moments of this page's own choices. Runtime imports carry `.ts`, so Node loads it.

import type { Show, ShowCue, ShowDataset } from './shows';
import { SIDES, columnsFilled, hasSideFields } from './datasetFields.ts';
import { fieldDescriptors } from './fieldDescriptors.ts';
import { selectedFields } from './productionData.ts';
import { cueTakenWhole, sameValue } from './rundownHistory.ts';

/** How long a choice of this page stands over what was saved meanwhile. An older one goes back. */
export const CHOICE_STANDS_MS = 60_000;

type Values = Readonly<Record<string, string>>;
/** What this page put into a cue when it chose a row, and what the cue held before, back to the first of several
 *  choices in a row: a save can carry the last of them. */
interface Made { at: number; values: Values; before: readonly Values[]; seen?: boolean }
/** By cue. A cue has one for each row that fills other fields of it: the two sides of a score, or two tables. */
const made = new Map<string, Made[]>();
const overlap = (a: object, b: object) => Object.keys(a).some((f) => f in b);
/** Whether a cue shows `one` in a field that it and `other` tell apart. */
const shows = (now: Values, one: Values, other: Values, fields: Values) => Object.keys(fields).some((f) => (one[f] ?? '') !== (other[f] ?? '') && (now[f] ?? '') === (one[f] ?? ''));
/** A row was chosen on this page, or the choice undone. `before`: the cues as they were. */
export function rowChosen(showId: string, cues: Iterable<readonly [cueId: string, values: Values]>, before: Show['cues'], at = Date.now()): void {
  for (const [id, values] of cues) {
    const key = `${showId}:${id}`, all = made.get(key) ?? [], held = before?.find((c) => c.id === id)?.values ?? {};
    const last = all.find((m) => overlap(m.values, values));
    const follows = !!last && at - last.at <= CHOICE_STANDS_MS && shows(held, last.values, last.before[last.before.length - 1], last.values);
    made.set(key, [{ at, values, before: [...(follows ? last.before : []), held] }, ...all.filter((m) => !overlap(m.values, values))]);
  }
}

/** The production as this page has it now. A choice whose cue went back to the row before is over: an edit made
 *  after that is no part of it. */
export function rowsRead(show: Show): void {
  if (made.size === 0) return;
  for (const cue of show.cues ?? []) {
    const key = `${show.id}:${cue.id}`, all = made.get(key);
    if (!all) continue;
    const stand = all.filter((put) => {
      if (put.before.some((was) => shows(cue.values, put.values, was, put.values))) put.seen = true;
      else if (put.seen && put.before.some((was) => shows(cue.values, was, put.values, put.values))) return false;
      return true;
    });
    if (stand.length === 0) made.delete(key);
    else if (stand.length < all.length) made.set(key, stand);
  }
}

interface GroupCue {
  id: string;
  /** Field to column. */
  fill: Record<string, string>;
  /** Those of them that can tell rows apart: every kind but a number. */
  texts: string[];
}
/** The fields that one row fills. */
interface RowGroup {
  key: string;
  table: string;
  list: boolean;
  cues: GroupCue[];
}

type Sides = { base: Show; ours: Show; theirs: Show };
const cueOf = (show: Show, id: string) => show.cues?.find((c) => c.id === id);
/** Whether a table has the shape this reads. One that has not chooses nothing, and never stops a save. */
const sound = new WeakMap<ShowDataset, boolean>();
function tableOf(show: Show, id: string): ShowDataset | undefined {
  const table = show.datasets?.find((t) => t?.id === id);
  if (!table) return undefined;
  let fine = sound.get(table);
  if (fine === undefined) {
    fine = Array.isArray(table.columns) && table.columns.every((c) => typeof c?.label === 'string')
      && Array.isArray(table.rows) && table.rows.every((row) => !!row?.values);
    sound.set(table, fine);
  }
  return fine ? table : undefined;
}
const held = (cue: ShowCue | undefined, field: string) => cue?.values?.[field] ?? '';

/** M1. Every list of either side, and every table with each single cue it fills. */
function groupsOf({ base, ours, theirs }: Sides): RowGroup[] {
  const sides = [theirs, ours, base];
  const results = new Set(sides.flatMap((s) => Object.values(s.resultCues ?? {})));
  const fills = new Map<string, GroupCue | null>();
  const fillOf = (table: string, id: string, side: string | null): GroupCue | null => {
    const key = JSON.stringify([table, id, side]);
    const known = fills.get(key);
    if (known !== undefined) return known;
    const copies = sides.flatMap((s) => cueOf(s, id) ?? []);
    const graphic = sides.flatMap((s) => s.graphics?.find((g) => g.id === copies[0]?.sourceId) ?? [])[0];
    const from = [ours, theirs, base].flatMap((s) => tableOf(s, table) ?? [])[0];
    const fields = graphic?.template?.fields;
    let cue: GroupCue | null = null;
    if (fields && from && !results.has(id) && copies.every((c) => c.typed === undefined)) {
      const kinds = fieldDescriptors(fields).filter((k) => typeof k.label === 'string');
      const others = new Set(sides.flatMap((s) => [
        ...(s.graphics ?? []).filter((g) => g.id === graphic.id).flatMap((g) => Object.keys(s.bindings?.[g.name] ?? {})),
        ...copies.flatMap((c) => selectedFields(c, s.collections)),
      ]));
      const fill = Object.fromEntries(Object.entries(columnsFilled(from, kinds, hasSideFields(kinds) ? side : null)).filter(([field]) => !others.has(field)));
      const numbers = new Set(kinds.filter((k) => k.kind === 'number').map((k) => k.key));
      if (Object.keys(fill).length > 0) cue = { id, fill, texts: Object.keys(fill).filter((f) => !numbers.has(f)) };
    }
    fills.set(key, cue);
    return cue;
  };
  const sidesOf = (id: string): (string | null)[] => {
    const sourceId = sides.flatMap((s) => cueOf(s, id) ?? [])[0]?.sourceId;
    const fields = sides.flatMap((s) => s.graphics?.find((g) => g.id === sourceId)?.template?.fields ?? []);
    return hasSideFields(fieldDescriptors(fields).filter((k) => typeof k.label === 'string')) ? [...SIDES] : [null];
  };
  const groups = new Map<string, RowGroup>();
  const add = (list: boolean, table: string, side: string | null, ids: readonly string[]) => {
    const cues = ids.flatMap((id) => fillOf(table, id, side) ?? []);
    const key = JSON.stringify([list, table, side, cues.map((c) => c.id)]);
    if (cues.length > 0) groups.set(key, { key, table, list, cues });
  };
  const pagesOf = (show: Show) => (Array.isArray(show.dashboardPages) ? show.dashboardPages : []);
  for (const show of sides) for (const b of pagesOf(show).flatMap((p) => p?.groups ?? []).flatMap((g) => g?.buttons ?? [])) {
    if (b?.kind === 'list') add(true, b.target, b.option ?? null, b.cues ?? []);
  }
  const tables = new Set(sides.flatMap((s) => (s.datasets ?? []).flatMap((t) => t?.id ?? [])));
  const before = new Map(base.cues?.map((c) => [c.id, c.values]));
  const ids = new Set([ours, theirs].flatMap((s) => (s.cues ?? []).filter((c) => before.has(c.id) && !sameValue(c.values, before.get(c.id))).map((c) => c.id)));
  for (const table of tables) for (const id of ids) for (const side of sidesOf(id)) add(false, table, side, [id]);
  return [...groups.values()];
}

const cellOf = (row: ShowDataset['rows'][number], column: string) => row.values[column] ?? '';
/** The rows whose texts are all in this cue: each row where the cue shows none of its own, as with a figure alone. */
const fitting = (rows: ShowDataset['rows'], show: Show, { id, fill, texts }: GroupCue) =>
  rows.filter((row) => texts.every((f) => cellOf(row, fill[f]) === held(cueOf(show, id), f)));
/** M2. The ids of the rows a side's cues hold: those that every cue which fits a row has in common. */
function rowsHeld(show: Show, { table, cues }: RowGroup, whole = false): string[] {
  const rows = tableOf(show, table)?.rows ?? [];
  const fits = cues.flatMap((cue) => {
    if (!cueOf(show, cue.id) || !cue.texts.some((f) => held(cueOf(show, cue.id), f).trim() !== '')) return [];
    const of = fitting(rows, show, cue);
    return of.length > 0 ? [new Set(of)] : [];
  });
  const common = [...(fits[0] ?? [])].filter((row) => fits.every((of) => of.has(row)));
  return common.filter((row) => !whole || cues.every(({ id, fill }) => {
    const cue = cueOf(show, id);
    return !cue || Object.entries(fill).every(([f, column]) => cellOf(row, column) === held(cue, f));
  })).map((row) => row.id);
}

type Did = 'chose' | 'unsure' | 'same' | 'edited';
/** What a side did to a group, the rows it holds now, and the cues that are part of the choice. */
interface Done { did: Did; rows: string[]; cues: GroupCue[]; known: boolean }
const changedCue = (base: Show, side: Show, { id, fill }: GroupCue): boolean => {
  const [was, is] = [cueOf(base, id), cueOf(side, id)];
  return !!is && Object.keys(fill).some((f) => held(was, f) !== held(is, f));
};
/** M3. `own`: what this page put into a cue when it chose a row, not long ago. */
function didOf(base: Show, side: Show, other: Show, group: RowGroup, own: (cue: GroupCue) => Made | undefined = () => undefined): Done {
  const both = group.cues.filter(({ id }) => cueOf(base, id) && cueOf(side, id));
  const moved = both.filter(({ id, texts }) => texts.some((f) => held(cueOf(base, id), f) !== held(cueOf(side, id), f)));
  // This page chose since `base`. A choice that `base` holds already, or that somebody answered with another, is
  // over, and a later edit is no choice.
  const known = moved.length > 0 && moved.every((cue) => {
    const { id, texts } = cue;
    const put = own(cue), from = cueOf(base, id);
    return !!put && texts.some((f) => f in put.values && put.values[f] !== held(from, f));
  }) && moved.some((cue) => own(cue)!.before.some((was) => cue.texts.every((f) => (was[f] ?? '') === held(cueOf(base, cue.id), f))));
  const [was, rows] = [rowsHeld(base, group), rowsHeld(side, group)];
  const is = new Set(rows);
  const still = was.filter((id) => is.has(id));
  const alike = still.length === was.length && rows.length === was.length;
  // Texts that are alike in every row ("Reds", "Blues") fit many rows, and a name that fits none says nothing.
  // So a changed text is the same row only where it left exactly the rows it found.
  const did = moved.length === 0 ? (still.length > 0 ? 'same' : 'edited')
    : alike && (was.length === 1 || (was.length > 1 && !known)) ? 'same'
    : known ? 'chose'
    : rows.length === 0 || (still.length > 0 && still.length === was.length) ? 'edited'
    : was.length > 0 && still.length === 0 ? 'chose'
    : rowsHeld(side, group, true).length > 0 ? 'unsure' : 'edited';
  // A cue the choice left as it was is part of it only where it does not tell the row by itself ("Reds", "0"):
  // else it held the chosen row before, or never got it, and nothing in it was made for another row.
  const all = tableOf(side, group.table)?.rows ?? [];
  // What this page put there names its row, also where a name was put right by hand since.
  const put = known ? all.filter((row) => group.cues.every((cue) => cue.texts.every((f) => (own(cue)?.values[f] ?? cellOf(row, cue.fill[f])) === cellOf(row, cue.fill[f])))) : [];
  const chosen = new Set(put.length > 0 ? put : all.filter((row) => is.has(row.id)));
  const holdsAll = (put: Values | undefined, { id, fill }: GroupCue) => !!put && Object.keys(fill).every((f) => put[f] === held(cueOf(side, id), f));
  const took = (cue: GroupCue) => fitting(all, side, cue).some((row) => !chosen.has(row))
    && (known ? holdsAll(own(cue)?.values, cue) : [...chosen].some((row) => Object.entries(cue.fill).every(([f, column]) => cellOf(row, column) === held(cueOf(side, cue.id), f))));
  const cues = group.cues.filter((cue) => cueOf(side, cue.id) && cueOf(other, cue.id) && (changedCue(base, side, cue) || took(cue)));
  return { did, rows: [...chosen].map((row) => row.id), cues, known };
}

/** One field of one cue, and the side it comes from: `saved` where ours goes back. */
export interface RowField { cueId: string; field: string; from: 'ours' | 'saved' }
export const fieldKey = ({ cueId, field }: Pick<RowField, 'cueId' | 'field'>): string => `${cueId}\n${field}`;
export interface RowChoices {
  fields: RowField[];
  /** The groups of ours that stand, by the fields they are checked by at the end. */
  stands: { key: string; fields: RowField[] }[];
}

export interface RowsIn {
  /** Groups whose choice did not survive the merge: they go back. */
  back: ReadonlySet<string>;
  /** Our last save got no answer, and the saved version is somebody else's. */
  inDoubt?: boolean;
  now?: number;
}

/** M4. Which side every field of a chosen row comes from. Nothing where nobody chose, or the other side left the row alone. */
export function settleRows(sides: Sides, { back, inDoubt = false, now = Date.now() }: RowsIn): RowChoices {
  const { base, ours, theirs } = sides;
  const none: RowChoices = { fields: [], stands: [] };
  if (![ours, theirs].some((s) => s.datasets?.length)) return none;
  const changed = (side: Show, cues: readonly GroupCue[]) => cues.some((cue) => !!cueOf(base, cue.id) && changedCue(base, side, cue));
  const all = groupsOf(sides).filter((g) => changed(ours, g.cues) || changed(theirs, g.cues));
  if (!all.some((g) => changed(ours, g.cues)) || !all.some((g) => changed(theirs, g.cues))) return none;
  const own = ({ id, fill }: GroupCue) => made.get(`${ours.id}:${id}`)?.find((put) => now - put.at <= CHOICE_STANDS_MS && overlap(put.values, fill));
  const judged = all.map((group) => ({ group, ours: didOf(base, ours, theirs, group, own), theirs: didOf(base, theirs, ours, group) }));
  type Judged = (typeof judged)[number];
  /** A list that knows the row before and after answers for the single cues in it. */
  const answered = (side: 'ours' | 'theirs', j: Judged) => !j.group.list && judged.some((l) => l.group.list && l.group.table === j.group.table
    && (l[side].did === 'chose' || l[side].did === 'same') && l.group.cues.some((c) => c.id === j.group.cues[0].id && Object.keys(j.group.cues[0].fill).every((f) => f in c.fill)));
  const moved = (side: 'ours' | 'theirs') => judged.filter((j) => (j[side].did === 'chose' || j[side].did === 'unsure') && !answered(side, j));
  const agreed = (j: Judged) => j.ours.rows.length === j.theirs.rows.length && j.theirs.did !== 'edited' && j.ours.did !== 'edited'
    && new Set([...j.ours.rows, ...j.theirs.rows]).size === j.ours.rows.length;
  const saved = moved('theirs').filter((j) => !agreed(j));
  const mine = moved('ours').filter((j) => !agreed(j));
  const shares = (a: readonly GroupCue[], b: readonly GroupCue[]) => a.some((x) => b.some((y) => x.id === y.id && Object.keys(x.fill).some((f) => f in y.fill)));
  /** A cue the merge can only take whole from the saved version cannot hold our choice. */
  const whole = (j: Judged) => j.ours.cues.some(({ id }) => {
    const [b, o, t] = [base, ours, theirs].map((s) => cueOf(s, id));
    return !!b && !!o && !!t && (cueTakenWhole(b, o) || cueTakenWhole(b, t));
  });
  const goes = new Set(mine.filter((j) => back.has(j.group.key) || saved.some((s) => shares(j.ours.cues, s.theirs.cues))
    || (changed(theirs, j.ours.cues) && (inDoubt || !j.ours.known || whole(j)))));
  for (let before = -1; before !== goes.size;) {
    before = goes.size;
    for (const j of mine) if (!goes.has(j) && [...goes].some((g) => shares(j.ours.cues, g.ours.cues))) goes.add(j);
  }
  const fieldsOf = (cues: readonly GroupCue[], from: RowField['from']): RowField[] => cues.flatMap(({ id, fill }) => Object.keys(fill).map((field) => ({ cueId: id, field, from })));
  const stands = mine.filter((j) => !goes.has(j)).map((j) => ({ key: j.group.key, fields: fieldsOf(j.ours.cues, 'ours') }));
  const fields = new Map<string, RowField>();
  for (const f of [...stands.flatMap((s) => s.fields), ...saved.flatMap((j) => fieldsOf(j.theirs.cues, 'saved')), ...[...goes].flatMap((j) => fieldsOf(j.ours.cues, 'saved'))]) fields.set(fieldKey(f), f);
  return { fields: [...fields.values()], stands };
}

/** A record with these fields of its cues as `value` has them; undefined takes the field out. A cue it lacks stays away. */
export function withFields(show: Show, fields: readonly RowField[], value: (f: RowField, cue: ShowCue) => string | undefined): Show {
  if (!fields.length || !show.cues) return show;
  const by = new Map<string, RowField[]>();
  for (const f of fields) by.set(f.cueId, [...(by.get(f.cueId) ?? []), f]);
  return { ...show, cues: show.cues.map((cue) => {
    const mine = by.get(cue.id);
    if (!mine) return cue;
    const values = { ...cue.values };
    for (const f of mine) {
      const v = value(f, cue);
      if (v === undefined) delete values[f.field];
      else values[f.field] = v;
    }
    return { ...cue, values };
  }) };
}

/** A row that a record got between two reads of it: its fields, by cue, and the names of the two rows, each
 *  empty where its texts fit rows of several names. */
export interface RowSeen { name: string; before: string; fields: RowField[] }
/** The rows chosen between `was` and `now`, two reads of one production. */
export function rowsChosen(was: Show, now: Show): RowSeen[] {
  if (!now.datasets?.length || sameValue(was.cues, now.cues)) return [];
  const name = (show: Show, group: RowGroup, ids: readonly string[]) => {
    const table = tableOf(show, group.table);
    const names = new Set(table?.rows.filter((r) => ids.includes(r.id)).map((row) => table.columns.map((c) => row.values[c.key] ?? '').find((v) => v.trim() !== '') ?? ''));
    return names.size === 1 ? [...names][0] : '';
  };
  const seen = groupsOf({ base: was, ours: was, theirs: now }).flatMap((group) => {
    const { did, rows, cues } = didOf(was, now, was, group);
    if (did !== 'chose' && did !== 'unsure') return [];
    return [{ list: group.list, name: name(now, group, rows), before: name(was, group, rowsHeld(was, group)),
      fields: cues.flatMap(({ id, fill }) => Object.keys(fill).map((field): RowField => ({ cueId: id, field, from: 'saved' }))) }];
  });
  // A list first: it says more than the single cues in it.
  return seen.sort((a, b) => Number(b.list) - Number(a.list));
}

const FIGURE = /^-?\d*([.,]\d*)?$/;
/** The fields, by cue, that came to hold another row between two reads. Nearly every read is a count, which turns no
 *  row, so the tables are read only where a text changed. */
export function rowsTurned(was: Show, now: Show): (readonly [cueId: string, fields: string[]])[] {
  if (was.cues === now.cues) return [];
  const before = new Map(was.cues?.map((cue) => [cue.id, cue.values]));
  const text = now.cues?.some(({ id, values }) => {
    const then = before.get(id);
    return !!then && then !== values && Object.entries(values ?? {}).some(([field, value]) => value !== then[field] && !(FIGURE.test(value.trim()) && FIGURE.test((then[field] ?? '').trim())));
  });
  // One row can be found in several tables, each of which fills other fields of the cue.
  const turned = new Map<string, Set<string>>();
  if (text) for (const { cueId, field } of rowsChosen(was, now).flatMap(({ fields }) => fields)) turned.set(cueId, (turned.get(cueId) ?? new Set()).add(field));
  return [...turned].map(([cueId, fields]) => [cueId, [...fields]] as const);
}

/** A show as its graphics on air say it, by cue: what a page that only now reads what is on air compares its cues with. */
export const asAired = (show: Show, aired: ReadonlyMap<string, Readonly<Record<string, string>>>): Show =>
  ({ ...show, cues: show.cues?.map((cue) => (aired.has(cue.id) ? { ...cue, values: { ...cue.values, ...aired.get(cue.id) } } : cue)) });
