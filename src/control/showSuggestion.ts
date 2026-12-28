// A SUGGESTION FOR AN EXISTING SHOW (docs/work-specs/change-show/spec.md): the file an agent edits, what its
// edits suggest or why they cannot be suggested (A3, A4, C1 to C3), and the strict reader of a suggestion that
// comes from outside (S4). Nothing here changes a show; ./showChange.ts lists and makes the changes.
//
// Pure and free of the browser's store.

import type { FieldDescriptor } from '../model/fieldModel';
import { sameValue } from '../model/rundownHistory.ts';
import { foldersContiguous } from '../model/showFolders.ts';
import { cellValue } from './cueSheet.ts';
import { reasonOf } from './cueTyping.ts';
import { TEXT_LIMIT, type ReadField, type ReadRow, type ShowReading } from './showReading.ts';
import { rowKey, shifts, type Spot } from './showOrder.ts';

const VERSION = 1;
const MAX_ROWS = 200;
const MAX_BYTES = 500_000;
/** A show with more rows is not changed this way: comparing two orders takes time by the square of them. */
const MAX_SHOW_ROWS = 2_000;
const MAX_NAME = 200;
const READ_DAYS = 30;
export const READ_AGAIN = 'Read the show again.';
export const RELOAD = 'A later version of NoaCG made this suggestion. Reload the page.';

/** One text of a row: `part` is `name`, `note` or `values.<field>`. */
export interface PartChange { part: string; was: string; to: string }

export interface ShowSuggestion {
  v: typeof VERSION;
  show: { id: string; name: string };
  /** Every row as it was read, and as it should be: new rows in place, removed ones where they stand. */
  read: Spot[];
  order: Spot[];
  changes: { id: string; parts: PartChange[] }[];
  adds: { id: string; graphic: string; name: string; note: string; values: Record<string, string> }[];
  /** `print`: the cue as it was read. */
  removes: { id: string; print: string }[];
  /** The names, as they were read, of the rows and folders it is about, for one that is gone by then. The one
   *  text here that Studio may not have: a page shows it as a quoted name, never as its own words. */
  names: Record<string, string>;
}

/** The rows and folders it moves (./showOrder.ts keys): the fewest that explain its order. */
export function movesOf({ read, order, removes }: Pick<ShowSuggestion, 'read' | 'order' | 'removes'>): Set<string> {
  const gone = new Set(removes.map((r) => r.id));
  const left = (spots: readonly Spot[]) => spots.filter(([id]) => !gone.has(id));
  return shifts(left(read), left(order)).moved;
}

// ── Values ────────────────────────────────────────────────────────────────────

/** Characters no text holds: control characters but a tab and a line break, and half an emoji. */
// eslint-disable-next-line no-control-regex
const BROKEN = /[\u0000-\u0008\u000b-\u001f\u007f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

function textRefusal(label: string, text: string, oneLine: boolean): string | null {
  if (text.length > TEXT_LIMIT) return `${label} is longer than ${TEXT_LIMIT.toLocaleString('en-US')} characters.`;
  if (BROKEN.test(text)) return `${label} has a character that cannot be shown.`;
  return oneLine && /\n/.test(text) ? `${label} is one line.` : null;
}

/** A text as its field holds it, or why it cannot. */
export function heldValue(d: FieldDescriptor, text: string): { value: string } | { refused: string } {
  const refused = textRefusal(d.label, text, d.kind !== 'lines');
  if (refused) return { refused };
  // An empty choice is a choice where the menu has one.
  if (d.kind === 'select' && d.options?.some((o) => o.value === text)) return { value: text };
  const value = d.kind === 'text' || d.kind === 'lines' ? text : cellValue(d, text.trim(), []);
  if (value === undefined) return { refused: `${d.label} cannot be empty.` };
  return value === null ? { refused: `${d.label} cannot be “${text}”.` } : { value };
}

/** Why a name or a note cannot be this, or null. */
export const partRefusal = (part: 'name' | 'note', text: string): string | null =>
  textRefusal(part === 'name' ? 'The name' : 'The note', text, part === 'name') ?? (part === 'name' && !text.trim() ? 'The name cannot be empty.' : null);

const descriptor = (f: ReadField): FieldDescriptor => ({ key: f.id, label: f.label, kind: f.kind, defaultValue: f.starts, ...(f.options ? { options: f.options } : {}) });

// ── The file ──────────────────────────────────────────────────────────────────

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => !!v && typeof v === 'object' && !Array.isArray(v);
const own = (o: object, key: string) => Object.prototype.hasOwnProperty.call(o, key);

/** A row of the file. What cannot be changed stands beside the rest with its reason. */
function fileRow(row: ReadRow): Json {
  const { print: _print, later, kind, graphic, ...rest } = row;
  return { ...(kind === 'graphic' ? { graphic } : { kind }), ...rest, ...(later ? { later } : {}) };
}

export interface ShowFile { noacg: 'show'; v: typeof VERSION; show: ShowReading['show']; graphics: ShowReading['graphics']; folders: ShowReading['folders']; rows: Json[] }

/** The show as the file an agent edits. */
export const showFile = (reading: ShowReading): ShowFile => ({ noacg: 'show', v: VERSION, show: reading.show, graphics: reading.graphics, folders: reading.folders, rows: reading.rows.map(fileRow) });

/** What is kept beside the file: what was read, and when. `settled`: its suggestion was answered. */
export interface ShowRead { at: string; settled?: boolean; show: ShowReading }

export type Suggested =
  | { ok: true; suggestion: ShowSuggestion; /** The file with the ids of its new rows. */ file: Json; changed: number }
  | { ok: false; refusals: string[] };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const NEW_KEYS = new Set(['id', 'graphic', 'name', 'note', 'folder', 'values']);

/**
 * WHAT THE EDITED FILE SUGGESTS, compared with what was read, or everything that cannot be suggested, each by
 * its row's name. `newId` gives a new row its id, which goes back into the file, so that sending it twice is
 * the same row.
 */
export function suggestChange(read: ShowRead, edited: unknown, { newId, now }: { newId: () => string; now: number }): Suggested {
  const no = (...refusals: string[]): Suggested => ({ ok: false, refusals });
  const age = now - Date.parse(read?.at);
  if (!isObject(read) || read.settled || !(age < READ_DAYS * 86_400_000) || !isObject(read.show) || read.show.v !== 1) return no(READ_AGAIN);
  const reading = read.show;
  const file = showFile(reading);
  if (!isObject(edited) || edited.noacg !== 'show') return no('This is not a show file from NoaCG.');
  if (edited.v !== VERSION) return no(READ_AGAIN);
  if (reading.rows.length > MAX_SHOW_ROWS) return no(`This show has more than ${MAX_SHOW_ROWS} rows, too many to change this way.`);
  if (!isObject(edited.show) || edited.show.id !== reading.show.id) return no(`This file is of another show, not “${reading.show.name}”.`);
  if (!Array.isArray(edited.rows) || (!edited.rows.length && reading.rows.length)) return no('The file has no rows. To remove a row, write `"remove": true` in it.');

  const refusals: string[] = [];
  const refuse = (why: string) => void refusals.push(why);
  if (!sameValue(edited.show, file.show)) refuse('The show’s name cannot be changed here.');
  for (const [key, what] of [['graphics', 'Graphics'], ['folders', 'Folders']] as const) {
    if (own(edited, key) && !sameValue(edited[key], file[key])) refuse(`${what} cannot be changed here, only the rows.`);
  }
  for (const key of Object.keys(edited)) if (!own(file, key)) refuse(`NoaCG does not know “${key}” in the file.`);

  const was = new Map(reading.rows.map((r, i) => [r.id, { row: r, as: file.rows[i] }]));
  const graphics = new Map(reading.graphics.map((g) => [g.id, g]));
  const folderNames = new Map(reading.folders.map((f) => [f.id, f.name]));
  const seen = new Set<string>();
  const order: Spot[] = [];
  const suggestion: ShowSuggestion = { v: VERSION, show: reading.show, read: reading.rows.map((r) => [r.id, r.folder] as const), order, changes: [], adds: [], removes: [], names: {} };

  /** An id, or a name that only one has. */
  const named = (what: string, all: readonly { id: string; name: string }[], value: unknown, row: string): string | null => {
    if (all.some((x) => x.id === value)) return value as string;
    const same = all.filter((x) => x.name === value);
    if (same.length === 1) return same[0].id;
    refuse(same.length ? `${row}: ${same.length} ${what}s are called “${String(value)}”. Write the id.` : `${row}: there is no ${what} “${String(value)}” in the show.`);
    return null;
  };
  const text = (v: unknown) => (typeof v === 'string' ? v.replace(/\r\n?/g, '\n') : null);

  const rows = edited.rows.map((raw: unknown, i: number): unknown => {
    if (!isObject(raw)) { refuse(`Row ${i + 1} is not a row.`); return raw; }
    const known = typeof raw.id === 'string' ? was.get(raw.id) : undefined;
    const given = text(raw.name)?.trim();
    const name = known?.row.name || given || `Row ${i + 1}`;
    if (typeof raw.id === 'string' && seen.has(raw.id)) { refuse(`${name}: its id is in the file twice. Leave out the id of a new row.`); return raw; }
    if (typeof raw.id === 'string') seen.add(raw.id);
    const folder = raw.folder === null || raw.folder === undefined ? null : named('folder', reading.folders, raw.folder, name);

    if (known) {
      const { row, as } = known;
      const later = row.later ? `${name}: a later version of NoaCG made it, so it can only be moved` : null;
      if (own(raw, 'remove') && typeof raw.remove !== 'boolean') refuse(`${name}: “remove” is true or false.`);
      if (raw.remove === true) {
        if (later) refuse(`${later}.`);
        suggestion.removes.push({ id: row.id, print: row.print });
        order.push([row.id, row.folder]);
        return raw;
      }
      const parts: PartChange[] = [];
      const change = (part: string, label: string, before: string, value: unknown, held: (t: string) => { value: string } | { refused: string }) => {
        const to = text(value);
        if (to === null) refuse(value === undefined ? `${name}: ${label} is missing. To empty it, write "".` : `${name}: ${label} is a text in quotes.`);
        else if (to !== text(before)) {
          const kept = held(to);
          if ('refused' in kept) refuse(`${name}: ${kept.refused}`);
          else if (kept.value !== before) parts.push({ part, was: before, to: kept.value });
        }
      };
      const plain = (part: 'name' | 'note') => (t: string) => {
        const refused = partRefusal(part, t);
        return refused ? { refused } : { value: part === 'name' ? t.trim() : t };
      };
      change('name', '“name”', row.name, raw.name, plain('name'));
      change('note', '“note”', row.note, raw.note, plain('note'));
      const fields = graphics.get(row.graphic ?? '')?.fields ?? [];
      const values = raw.values === undefined && !Object.keys(row.values).length ? {} : raw.values;
      if (!isObject(values)) refuse(`${name}: “values” is missing.`);
      else {
        for (const [key, before] of Object.entries(row.values)) {
          const f = fields.find((x) => x.id === key);
          if (f) change(`values.${key}`, `“${f.label}”`, before, own(values, key) ? values[key] : undefined, (t) => heldValue(descriptor(f), t));
        }
        for (const key of Object.keys(values)) if (!own(row.values, key)) refuse(notChanged(name, key, row.fixed ?? reasonOf(row.kept, key) ?? reasonOf(graphics.get(row.graphic ?? '')?.kept, key)));
      }
      for (const key of Object.keys(raw)) {
        if (['id', 'name', 'note', 'folder', 'values', 'remove'].includes(key)) continue;
        if (!own(as, key)) refuse(`${name}: NoaCG does not know “${key}” in a row.`);
        else if (!sameValue(raw[key], as[key])) refuse(`${name}: “${key}” cannot be changed here.`);
      }
      if (later && (parts.length || folder !== row.folder)) refuse(`${later}, and keeps its folder.`);
      if (parts.length) suggestion.changes.push({ id: row.id, parts });
      order.push([row.id, folder]);
      return raw;
    }

    if (own(raw, 'id') && !(typeof raw.id === 'string' && UUID.test(raw.id))) { refuse(`${name}: there is no row with this id in the show. Leave out the id of a new row.`); return raw; }
    for (const key of Object.keys(raw)) if (!NEW_KEYS.has(key)) refuse(`${name}: NoaCG does not know “${key}” in a new row.`);
    const id = named('graphic', reading.graphics, raw.graphic, name);
    const g = id === null ? undefined : graphics.get(id);
    if (!g) return raw;
    if (g.fixed) { refuse(`${name}: no new row of ${g.name} can be made here (${g.fixed}).`); return raw; }
    const values: Record<string, string> = {};
    if (raw.values !== undefined && !isObject(raw.values)) refuse(`${name}: “values” holds a text for each field.`);
    else for (const [key, value] of Object.entries(raw.values ?? {})) {
      const f = g.fields.find((x) => x.id === key), to = text(value);
      if (!f) refuse(notChanged(name, key, reasonOf(g.kept, key)));
      else if (to === null) refuse(`${name}: “${f.label}” is a text in quotes.`);
      else {
        const kept = heldValue(descriptor(f), to);
        if ('refused' in kept) refuse(`${name}: ${kept.refused}`);
        else values[key] = kept.value;
      }
    }
    for (const part of ['name', 'note'] as const) {
      if (raw[part] === undefined) continue;
      const refused = text(raw[part]) === null ? `“${part}” is a text in quotes.` : partRefusal(part, text(raw[part])!);
      if (refused) refuse(`${name}: ${refused}`);
    }
    const row = { id: typeof raw.id === 'string' ? raw.id : newId(), graphic: g.id, name: given || firstText(g.fields, values) || g.name, note: text(raw.note) ?? '', values };
    suggestion.adds.push(row);
    order.push([row.id, folder]);
    return { ...raw, id: row.id };
  });

  for (const { row } of was.values()) if (!seen.has(row.id)) refuse(`${row.name} is not in the file. To remove it, write \`"remove": true\` in its row.`);
  const removed = new Set(suggestion.removes.map((r) => r.id));
  if (!refusals.length) {
    const split = splitFolder(order.filter(([id]) => !removed.has(id)));
    if (split) refuse(`The rows of the folder “${folderNames.get(split)}” do not stand together.`);
  }
  if (refusals.length) return { ok: false, refusals };

  const moved = movesOf(suggestion);
  const about = new Set([...suggestion.changes, ...suggestion.removes].map((c) => rowKey(c.id)).concat(...moved));
  const changed = about.size + suggestion.adds.length;
  const folders = new Set(order.map(([, folder]) => folder));
  suggestion.names = Object.fromEntries([
    ...reading.rows.filter((r) => about.has(rowKey(r.id))).map((r) => [r.id, nameText(r.name)]),
    ...reading.folders.filter((f) => folders.has(f.id)).map((f) => [f.id, nameText(f.name)]),
  ]);
  if (changed > MAX_ROWS) return no(`A suggestion changes at most ${MAX_ROWS} rows. This one changes ${changed}. Send it in parts.`);
  if (bytes(suggestion) > MAX_BYTES) return no('This suggestion is too large. Send it in parts.');
  return { ok: true, suggestion, file: { ...edited, rows }, changed };
}

const notChanged = (row: string, field: string, why: string | undefined) => (why ? `${row}: “${field}” cannot be changed here: ${why}.` : `${row}: there is no field “${field}”.`);

const nameText = (name: string) => name.slice(0, MAX_NAME).replace(new RegExp(BROKEN, 'g'), '');

const firstText = (fields: readonly ReadField[], values: Record<string, string>) =>
  fields.filter((f) => f.kind === 'text' || f.kind === 'lines').map((f) => (values[f.id] ?? '').trim().split('\n')[0]).find((t) => t !== '');

/** A folder whose rows do not stand together, or null. */
function splitFolder(order: readonly Spot[]): string | null {
  const members = order.map(([id, folder]) => ({ id, ...(folder === null ? {} : { folderId: folder }) }));
  return foldersContiguous(members) ? null : order.map(([, f]) => f).find((f) => f !== null && !foldersContiguous(members.map((m) => ({ id: m.id, ...(m.folderId === f ? { folderId: f } : {}) }))))!;
}

const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;

// ── From outside ──────────────────────────────────────────────────────────────

const isText = (v: unknown): v is string => typeof v === 'string' && v.length <= TEXT_LIMIT && !BROKEN.test(v);
const isId = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 200 && isText(v);
const only = (o: Json, keys: readonly string[]) => Object.keys(o).every((k) => keys.includes(k)) && keys.every((k) => own(o, k));
const texts = (o: unknown): o is Record<string, string> => isObject(o) && Object.entries(o).every(([k, v]) => isId(k) && isText(v));
const list = <T>(v: unknown, each: (o: Json) => boolean): v is T[] => Array.isArray(v) && v.every((o) => isObject(o) && each(o));
const spots = (v: unknown): v is Spot[] => Array.isArray(v) && v.every((s) => Array.isArray(s) && s.length === 2 && isId(s[0]) && (s[1] === null || isId(s[1]))) && new Set(v.map((s) => s[0])).size === v.length;

/** A suggestion as it comes from outside, read strictly: whatever made it, nothing in it is trusted. */
export function readSuggestion(raw: unknown): { ok: true; suggestion: ShowSuggestion } | { ok: false; error: string } {
  const bad = { ok: false as const, error: 'This suggestion cannot be read.' };
  if (!isObject(raw)) return bad;
  if (typeof raw.v === 'number' && raw.v > VERSION) return { ok: false, error: RELOAD };
  if (raw.v !== VERSION || !only(raw, ['v', 'show', 'read', 'order', 'changes', 'adds', 'removes', 'names'])) return bad;
  const { show, read, order, changes, adds, removes, names } = raw;
  if (!isObject(show) || !only(show, ['id', 'name']) || !isId(show.id) || typeof show.name !== 'string' || !spots(read) || !spots(order) || read.length > MAX_SHOW_ROWS || !isObject(names)) return bad;
  if (!Object.values(names).every((n) => isText(n) && n.length <= MAX_NAME)) return bad;
  if (!list<ShowSuggestion['changes'][number]>(changes, (c) => only(c, ['id', 'parts']) && isId(c.id) && list<PartChange>(c.parts, (p) => only(p, ['part', 'was', 'to']) && isId(p.part) && /^(name|note|values\..+)$/s.test(p.part) && typeof p.was === 'string' && p.was.length <= TEXT_LIMIT && isText(p.to)))) return bad;
  if (!list<ShowSuggestion['adds'][number]>(adds, (a) => only(a, ['id', 'graphic', 'name', 'note', 'values']) && isId(a.id) && UUID.test(a.id) && isId(a.graphic) && isText(a.name) && isText(a.note) && texts(a.values))) return bad;
  if (!list<ShowSuggestion['removes'][number]>(removes, (r) => only(r, ['id', 'print']) && isId(r.id) && isId(r.print))) return bad;
  const was = new Set(read.map(([id]) => id)), is = new Set(order.map(([id]) => id));
  const fresh = new Set(adds.map((a) => a.id)), gone = new Set(removes.map((r) => r.id)), touched = new Set(changes.map((c) => c.id));
  const whole = fresh.size === adds.length && gone.size === removes.length && touched.size === changes.length
    && order.length === read.length + adds.length
    && read.every(([id]) => is.has(id)) && adds.every((a) => is.has(a.id) && !was.has(a.id))
    && [...gone, ...touched].every((id) => was.has(id)) && [...touched].every((id) => !gone.has(id))
    && changes.every((c) => c.parts.length > 0 && new Set(c.parts.map((p) => p.part)).size === c.parts.length)
    && bytes(raw) <= MAX_BYTES && new Set([...changes, ...removes].map((c) => rowKey(c.id)).concat(...movesOf({ read, order, removes }))).size + adds.length <= MAX_ROWS
    && !splitFolder(order.filter(([id]) => !gone.has(id)));
  return whole ? { ok: true, suggestion: raw as unknown as ShowSuggestion } : bad;
}
