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
// THE STRING STAYS THE TRUTH. A held record is used only for exactly the text it was read from or
// written as, so a refused write rolled back, another tab's write adopted, a change of account and
// the localStorage fallback need nothing here: their text differs, and it is parsed.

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

interface Held { text: string; value: unknown }
/** Per key, the newest first. A second one stays only while a write that is not in use yet (an
 *  undo waiting for its transaction) stands before the text still being read. */
const held = new Map<string, Held[]>();

function matching(entries: readonly Held[], text: string): Held | undefined {
  const entry = entries.find((e) => e.text === text);
  // The same text in another string: name this one, so the next comparison is of one string with itself.
  if (entry) entry.text = text;
  return entry;
}

/** The records `text`, the value `key` holds now, stands for. Not a copy: never handed out. */
function current(key: string, text: string): unknown {
  const entries = held.get(key) ?? [];
  let entry = matching(entries, text);
  if (!entry) held.set(key, [entry = { text, value: JSON.parse(text) }]);
  else if (entry === entries[0]) entries.length = 1;
  return entry.value;
}

/** `JSON.parse(text)` for the value `key` holds now, as a copy the caller owns. Throws as it does. */
export function readHeld<T>(key: string, text: string): T {
  return storedCopy(current(key, text)) as T;
}

/** A copy of the first record `match` accepts in the list `key` holds now, without copying the
 *  others. `match` only looks: it is handed the held record. */
export function findHeld<T>(key: string, text: string, match: (record: T) => boolean): T | undefined {
  const list = current(key, text);
  return Array.isArray(list) ? storedCopy((list as T[]).find(match)) : undefined;
}

/** `JSON.stringify(value)` for a value about to be written to `key`, held so that no read parses it.
 *  A value that did not change answers the very text it was read from. */
export function writeHeld(key: string, value: unknown): string {
  const entries = held.get(key) ?? [];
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
 * not held.
 */
export function heldReader(key: string): <T>(text: string) => T {
  const before = [...(held.get(key) ?? [])];
  return <T>(text: string): T => {
    const entry = matching([...(held.get(key) ?? []), ...before], text);
    return entry ? storedCopy(entry.value) as T : JSON.parse(text) as T;
  };
}
