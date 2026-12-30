// STORED RECORDS, HELD PARSED (docs/work-specs/per-document-library-storage, step 1).
//
// A stored list is one JSON string, and reading it used to parse all of it: every production with
// its pictures, on every edit and again on every re-read after it. This module keeps the parsed form
// beside the string it came from, so a string is parsed once, however often it is read.
//
// A READ IS A COPY THAT SHARES THE TEXT. Callers edit what they read in place, so each gets objects
// of its own. A JavaScript string never changes, so an image or a stylesheet is one string
// however many copies name it, and a copy costs the number of objects, not of characters.
//
// THE STRING STAYS THE TRUTH, for a library stored as text. A held record is used only for exactly
// the text it was read from or written as, so a refused write rolled back, another tab's write
// adopted, a change of account and the localStorage fallback need nothing here: their text differs,
// and it is parsed. A library stored one record at a time (./recordStore.ts) has no text: the list of
// its held records takes the string's place (`HeldList`).

const roundTrip = (value: unknown): unknown => {
  const text = JSON.stringify(value) as string | undefined;
  return text === undefined ? undefined : JSON.parse(text);
};
/** What JSON leaves out of an object and writes as null in an array. */
const absent = (value: unknown): boolean => value === undefined || typeof value === 'function' || typeof value === 'symbol';
const scalar = (value: unknown): unknown => (typeof value === 'number' ? (Number.isFinite(value) ? value + 0 : null) : value);
/** An object whose JSON is its own members: anything else (a Date, a boxed value) goes through JSON. */
const plain = (value: object): boolean => {
  const proto: unknown = Object.getPrototypeOf(value);
  return (proto === Object.prototype || proto === null) && typeof (value as { toJSON?: unknown }).toJSON !== 'function';
};

/** `JSON.parse(JSON.stringify(value))`, sharing every string instead of writing and reading it. */
export function storedCopy<T>(value: T): T {
  return copy(value) as T;
}
function copy(value: unknown): unknown {
  if (typeof value !== 'object' || value === null) return scalar(value);
  if (Array.isArray(value)) {
    const out: unknown[] = new Array(value.length);
    for (let i = 0; i < value.length; i++) out[i] = absent(value[i]) ? null : copy(value[i]);
    return out;
  }
  if (!plain(value)) return roundTrip(value);
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value)) {
    const member = copy((value as Record<string, unknown>)[key]);
    if (absent(member)) continue;
    // Assigned, this one name would set the prototype; JSON.parse makes it a member.
    if (key === '__proto__') Object.defineProperty(out, key, { value: member, writable: true, enumerable: true, configurable: true });
    else out[key] = member;
  }
  return out;
}

/** `storedCopy` of a value that is a stored copy already, as every held record is: plain objects, arrays
 *  and scalars, so nothing has to be left out or converted, and an object keeps its shape. */
function heldCopy(value: unknown): unknown {
  if (typeof value !== 'object' || value === null) return value;
  if (Array.isArray(value)) {
    const out: unknown[] = value.slice();
    for (let i = 0; i < out.length; i++) if (typeof out[i] === 'object') out[i] = heldCopy(out[i]);
    return out;
  }
  // The spread makes every name a member, `__proto__` too, so the assignments below only replace.
  const out = { ...value } as Record<string, unknown>;
  for (const key in out) {
    const member = out[key];
    if (typeof member === 'object' && member !== null) out[key] = heldCopy(member);
  }
  return out;
}

/** Whether `value` is written as the same JSON as `held`, a stored copy: member order counts, as it
 *  does in the text. Text the two share compares at once. */
export function sameStored(value: unknown, held: unknown): boolean {
  const own = scalar(value);
  if (own === held) return true;
  if (typeof own !== 'object' || own === null) return false;
  if (!Array.isArray(own) && !plain(own)) return sameStored(roundTrip(own), held);
  if (typeof held !== 'object' || held === null) return false;
  if (Array.isArray(own)) {
    if (!Array.isArray(held) || own.length !== held.length) return false;
    for (let i = 0; i < own.length; i++) if (!sameStored(absent(own[i]) ? null : own[i], held[i])) return false;
    return true;
  }
  if (Array.isArray(held)) return false;
  const keys = Object.keys(held);
  let at = 0;
  for (const key of Object.keys(own)) {
    const member = (own as Record<string, unknown>)[key];
    if (absent(member)) continue;
    if (keys[at++] !== key || !sameStored(member, (held as Record<string, unknown>)[key])) return false;
  }
  return at === keys.length;
}

/**
 * A list stored one record at a time (./recordStore.ts), as one value. It stands where the list's
 * text stands for a library still stored as text: two readings are the same list when they are the
 * same object. Its records are never changed and never handed out, and a record that did not change
 * is the SAME object in the next list, so what an edit changed is found without reading any text.
 */
export class HeldList {
  readonly records: readonly unknown[];
  constructor(records: readonly unknown[]) { this.records = records; }
}
/** What a list key holds: its JSON text, or its records. */
export type DurableValue = string | HeldList;

/** The keys whose list is stored one record at a time in the library in use. */
const recordKeys = new Set<string>();
export function storeByRecord(key: string, on: boolean): void {
  if (on) recordKeys.add(key);
  else recordKeys.delete(key);
}

const idOf = (value: unknown): string | undefined => {
  const id = typeof value === 'object' && value !== null ? (value as { id?: unknown }).id : undefined;
  return typeof id === 'string' ? id : undefined;
};

/** `storedCopy(value)`, naming `held`'s own objects wherever they say the same: `held` itself when
 *  nothing changed. Members of an array that have an id are matched by it. */
export function sharedCopy(value: unknown, held: unknown): unknown {
  const own = scalar(value);
  if (own === held) return held;
  if (typeof own !== 'object' || own === null) return own;
  if (typeof held !== 'object' || held === null) return copy(own);
  if (Array.isArray(own)) {
    if (!Array.isArray(held)) return copy(own);
    let byId: Map<string, unknown> | undefined;
    let same = own.length === held.length;
    const out: unknown[] = new Array(own.length);
    for (let i = 0; i < own.length; i++) {
      const id = idOf(own[i]);
      let match: unknown = held[i];
      if (id !== undefined && idOf(match) !== id) {
        byId ??= new Map(held.flatMap((member) => { const key = idOf(member); return key === undefined ? [] : [[key, member] as const]; }));
        match = byId.get(id);
      }
      out[i] = absent(own[i]) ? null : sharedCopy(own[i], match);
      if (out[i] !== held[i]) same = false;
    }
    return same ? held : out;
  }
  if (Array.isArray(held)) return copy(own);
  if (!plain(own)) return sharedCopy(roundTrip(own), held);
  const out: Record<string, unknown> = {};
  const keys = Object.keys(held);
  let at = 0, same = true;
  for (const key of Object.keys(own)) {
    const raw = (own as Record<string, unknown>)[key];
    if (absent(raw)) continue;
    const before = Object.prototype.hasOwnProperty.call(held, key) ? (held as Record<string, unknown>)[key] : undefined;
    const member = sharedCopy(raw, before);
    if (absent(member)) continue;
    if (keys[at++] !== key || member !== before) same = false;
    if (key === '__proto__') Object.defineProperty(out, key, { value: member, writable: true, enumerable: true, configurable: true });
    else out[key] = member;
  }
  return same && at === keys.length ? held : out;
}

interface Held { text: DurableValue; value: unknown }
/** Per key, the newest first. A second one stays only while a write that is not in use yet (an
 *  undo waiting for its transaction) stands before the text still being read. */
const held = new Map<string, Held[]>();

/** Run `work` on another list under `key`, and hold what was held before it again afterwards: the
 *  list itself is then not parsed a second time (./durableStore.ts `buildApart`). */
export function heldAside<T>(key: string, work: () => T): T {
  const before = held.get(key);
  held.delete(key);
  try { return work(); }
  finally {
    if (before) held.set(key, before);
    else held.delete(key);
  }
}

function matching(entries: readonly Held[], text: DurableValue): Held | undefined {
  const entry = entries.find((e) => e.text === text);
  // The same text in another string: name this one, so the next comparison is of one string with itself.
  if (entry) entry.text = text;
  return entry;
}

/** The records `text`, the value `key` holds now, stands for. Not a copy: never handed out. */
function current(key: string, text: DurableValue): unknown {
  const entries = held.get(key) ?? [];
  let entry = matching(entries, text);
  if (!entry) held.set(key, [entry = { text, value: typeof text === 'string' ? JSON.parse(text) : text.records }]);
  else if (entry === entries[0]) entries.length = 1;
  return entry.value;
}

/** `JSON.parse(text)` for the value `key` holds now, as a copy the caller owns. Throws as it does. */
export function readHeld<T>(key: string, text: DurableValue): T {
  return heldCopy(current(key, text)) as T;
}

/** The records of the list `key` holds now, to edit and store again. A member that is no record is left
 *  out, and a value that is no list, or does not read, has none. */
export function readRecords<T extends object>(key: string, text: DurableValue): T[] {
  try {
    const list = readHeld<unknown>(key, text);
    return Array.isArray(list) ? list.filter((record): record is T => typeof record === 'object' && record !== null) : [];
  } catch { return []; }
}

/**
 * For a save that rewrites the list `key` holds now from records read with `shape`, which fills in what an
 * old one lacks: answers the stored record that `record` is the unchanged reading of, or undefined. The save
 * then stores that one. Stored as it was read it would count as edited, and this tab's copy of it would
 * replace what another tab has just made of it (#5080). Only for `writeHeld`: a held record.
 */
export function storedAsRead<T extends { id: string }>(key: string, text: DurableValue, shape: (stored: T) => T): (record: T) => T | undefined {
  let list: unknown;
  try { list = current(key, text); } catch { /* unreadable: every record is stored as given */ }
  const stored = new Map<string, T>();
  for (const record of Array.isArray(list) ? list as T[] : []) {
    const id = idOf(record);
    if (id !== undefined && !stored.has(id)) stored.set(id, record);
  }
  return (record) => {
    const before = stored.get(record.id);
    return before && sameStored(record, shape(before)) ? before : undefined;
  };
}

/** A copy of the first record `match` accepts in the list `key` holds now, without copying the
 *  others. `match` only looks: it is handed the held record. */
export function findHeld<T>(key: string, text: DurableValue, match: (record: T) => boolean): T | undefined {
  const list = current(key, text);
  return Array.isArray(list) ? heldCopy((list as T[]).find(match)) as T | undefined : undefined;
}

/** The value to write to `key` for the list it holds now with `record` in the place of the first record
 *  `match` accepts. The others are the held ones, so they are neither copied nor compared. Null when
 *  none matches. */
export function replaceHeld<T>(key: string, text: DurableValue, match: (record: T) => boolean, record: T): DurableValue | null {
  const list = current(key, text);
  const at = Array.isArray(list) ? (list as T[]).findIndex(match) : -1;
  if (at < 0) return null;
  const next = [...list as T[]];
  next[at] = record;
  return writeHeld(key, next);
}

/** `value`, a list about to be stored by record, as the list to store: `bases` lend their records
 *  that say the same, the first that has one. A list equal to one of them IS that one, and one that
 *  borrows nothing new is itself. */
export function shareList(value: HeldList | readonly unknown[], bases: readonly HeldList[]): HeldList {
  const given = value instanceof HeldList ? value : null, own = value instanceof HeldList ? value.records : value;
  // Nearly every record stands where it stood, so the ids are looked up only once one does not.
  const byId: Map<unknown, unknown>[] = [];
  const find = (at: number, i: number, id: unknown) => (idOf(bases[at].records[i]) === id ? bases[at].records[i]
    : (byId[at] ??= new Map(bases[at].records.map((record) => [idOf(record), record]))).get(id));
  const records = own.map((record, i) => {
    let nearest: unknown;
    const id = idOf(record);
    for (let at = 0; at < bases.length; at++) {
      const before = find(at, i, id);
      if (before === undefined) continue;
      if (sameStored(record, before)) return before;
      nearest ??= before;
    }
    // A held record is a stored copy already.
    return given ? record : sharedCopy(record, nearest);
  });
  const is = (list: HeldList) => list.records.length === records.length && list.records.every((record, i) => record === records[i]);
  return bases.find(is) ?? (given && is(given) ? given : new HeldList(records));
}

/** The value to write to `key` for `value`: `JSON.stringify(value)`, or its records where the key is
 *  stored by record. Held, so that no read parses it. A value that did not change answers the very
 *  text (or list) it was read from. */
export function writeHeld(key: string, value: unknown): DurableValue {
  const entries = held.get(key) ?? [];
  if (recordKeys.has(key) && Array.isArray(value)) {
    const list = shareList(value, entries.flatMap((entry) => (typeof entry.text === 'string' ? [] : [entry.text])));
    if (!entries.some((entry) => entry.text === list)) held.set(key, [{ text: list, value: list.records }, ...entries.slice(-1)]);
    return list;
  }
  const same = entries.find((entry) => sameStored(value, entry.value));
  if (same) return same.text;
  const text = JSON.stringify(value);
  held.set(key, [{ text, value: storedCopy(value) }, ...entries.slice(-1)]);
  return text;
}

/**
 * A reader of text that may not be what `key` holds now: a transaction's own read of the database, or
 * a write's receipt. It knows the records held when it was made as well as those held when it is
 * asked, so a write that lands on the list it was made from parses nothing. Other text is parsed and
 * not held. `find` copies only the first record `match` accepts, as `findHeld` does.
 */
export function heldReader(key: string): { <T>(text: DurableValue): T; find: <T>(text: DurableValue, match: (record: T) => boolean) => T | undefined } {
  const before = [...(held.get(key) ?? [])];
  const look = (text: DurableValue): unknown => (typeof text !== 'string' ? text.records
    : matching([...(held.get(key) ?? []), ...before], text)?.value ?? JSON.parse(text));
  return Object.assign(<T>(text: DurableValue): T => heldCopy(look(text)) as T, {
    find: <T>(text: DurableValue, match: (record: T) => boolean): T | undefined => heldCopy((look(text) as T[]).find(match)) as T | undefined,
  });
}

/** The records of `value`, for a reader that only looks. Null when it is not a list. */
export function heldRecordsOf(key: string, value: DurableValue): readonly unknown[] | null {
  if (typeof value !== 'string') return value.records;
  const entry = matching(held.get(key) ?? [], value);
  const list: unknown = entry ? entry.value : JSON.parse(value);
  return Array.isArray(list) ? list : null;
}
