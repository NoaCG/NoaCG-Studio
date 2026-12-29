// THE CLOSING NOTE: what a page that is going away has changed in a stored list, kept in
// localStorage because its last save may never reach the database (#4514).
//
// A write cannot start while an earlier transaction is unfinished, in this tab or in another one
// that is reading the save before, and the browser drops a write that has not started when its page
// goes. localStorage is written at once. The next page to start takes the note in, or another tab
// that is open, inside the transaction that stores it (model/durableStore.ts `takeClosing`).
//
// A NOTE CHANGES ONLY A RECORD THAT STILL SAYS WHAT THE EDIT WAS MADE ON. `was` holds the digest of
// each text the record may have had under the edit. A record that says anything else already has the
// edit, or somebody has changed it since: it is left alone. Only the members that changed are
// kept, and a note too large for the few megabytes localStorage has is not made.

import { sameStored } from './heldRecords.ts';
import { digest } from './recordStore.ts';

export const CLOSING_SAVES_KEY = 'spx-gfx-closing-saves';
/** The stored format. A note of another version is never read or written over here. */
const VERSION = 1;
/** Other notes of a closing page, a typed cue's (./owedCueEdit.ts) among them, need room too. */
const MOST_CHARACTERS = 500_000;

type Rec = { id?: unknown } & Record<string, unknown>;
/** `set`: the members that changed. `order`: every member's name, as the edited record has them. */
interface Change { was: string[]; set: Record<string, unknown>; order: string[] }
/** By list key, then by record id. */
type Lists = Record<string, Record<string, Change>>;

const digestOf = (record: Rec) => digest(JSON.stringify(record));

function parse(raw: string | null): Lists | null {
  if (raw === null) return {};
  try {
    const note = JSON.parse(raw) as { v?: unknown; lists?: Lists } | null;
    return note?.v === VERSION && typeof note.lists === 'object' && note.lists ? note.lists : null;
  } catch {
    return null;
  }
}

/** Which lists the note under `name` speaks of. */
export function closingLists(name: string): string[] {
  try { return Object.keys(parse(localStorage.getItem(name)) ?? {}); } catch { return []; }
}

/** Note how `now` differs from `bases`, the states of the list the database may still hold, the
 *  oldest first. Records that are new or gone are not noted. Never throws. Answers what it noted, by
 *  record id, for `withdrawClosing`. */
export function keepClosing(name: string, key: string, bases: readonly (readonly unknown[])[], now: readonly unknown[]): Record<string, string> {
  const noted: Record<string, string> = {};
  try {
    const lists = parse(localStorage.getItem(name));
    if (!lists) return noted;
    const byId = bases.map((base) => new Map((base as Rec[]).map((record) => [record.id, record])));
    const changes: Record<string, Change> = { ...lists[key] };
    for (const record of now as Rec[]) {
      const from = byId.map((base) => base.get(record.id)).filter((before): before is Rec => before !== undefined && !sameStored(record, before));
      if (typeof record.id !== 'string' || !from.length) continue;
      // Compared with every state it may be put on: a member changed and changed back differs from one of them.
      const set = Object.fromEntries(Object.entries(record).filter(([member, value]) => from.some((before) => !sameStored(value, before[member]))));
      changes[record.id] = { was: [...new Set(from.map(digestOf))], set, order: Object.keys(record) };
      noted[record.id] = JSON.stringify(changes[record.id]);
    }
    const note = JSON.stringify({ v: VERSION, lists: { ...lists, [key]: changes } });
    if (!Object.keys(changes).length || note.length > MOST_CHARACTERS) return {};
    localStorage.setItem(name, note);
    return noted;
  } catch {
    // No storage, or full: the database's own write is all there is, as before.
    return {};
  }
}

/** Take back what a page noted, where the note still says it: the page is shown again after all, so its
 *  saves land or are refused on screen, and a refused one must not come back at the next start. */
export function withdrawClosing(name: string, key: string, noted: Readonly<Record<string, string>>): void {
  try {
    const lists = parse(localStorage.getItem(name));
    if (!lists?.[key]) return;
    for (const [id, change] of Object.entries(noted)) if (JSON.stringify(lists[key][id]) === change) delete lists[key][id];
    if (!Object.keys(lists[key]).length) delete lists[key];
    store(name, lists);
  } catch { /* It stays, and changes nothing that has moved on. */ }
}

function store(name: string, lists: Lists): void {
  if (Object.keys(lists).length) localStorage.setItem(name, JSON.stringify({ v: VERSION, lists }));
  else localStorage.removeItem(name);
}

/** `records` with the note taken in, or null when it changes none of them. */
export function withClosing(name: string, key: string, records: readonly unknown[]): unknown[] | null {
  try {
    const changes = parse(localStorage.getItem(name))?.[key];
    if (!changes) return null;
    let changed = false;
    const next = (records as Rec[]).map((record) => {
      const change = changes[String(record.id)] as Change | undefined;
      if (!change?.was?.includes(digestOf(record))) return record;
      changed = true;
      return Object.fromEntries(change.order.map((member) => [member, (member in change.set ? change.set : record)[member]]));
    });
    return changed ? next : null;
  } catch {
    return null;
  }
}

/** The note as it stands, to forget exactly that one later. */
export function closingNote(name: string, key: string): string | null {
  try { return JSON.stringify(parse(localStorage.getItem(name))?.[key]) ?? null; } catch { return null; }
}

/** Forget what was noted of a list, unless a page has noted something else since. */
export function forgetClosing(name: string, key: string, note: string | null): void {
  try {
    const lists = parse(localStorage.getItem(name));
    if (!lists || !note || JSON.stringify(lists[key]) !== note) return;
    delete lists[key];
    store(name, lists);
  } catch { /* It stays, and changes nothing that has moved on. */ }
}
