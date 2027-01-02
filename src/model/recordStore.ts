// ONE STORED VALUE PER RECORD (docs/work-specs/per-document-library-storage, step 2).
//
// A list key (the graphics library, the productions, ...) is stored either as ONE JSON text under its
// own name, as every build before this one wrote it, or one record at a time as below. This module is
// the second form: its names, its values, and the reads and writes inside a transaction the durable
// store (./durableStore.ts) opened. It holds no state about which form a library is in.
//
//   <list>/<record id>              the record. A production's designs are taken out of it:
//   <list>/<record id>/<design id>  one design of that production
//   <list>//index                   which records there are, in order, and the revision of each part
//   <list>//from                    what the text said when it was last the same as the records, to merge
//                                   what an older build, or a tab that had not heard, wrote to it since
//   <list>//unread/<record id>      a value that did not read, kept aside before its name was used again
//
// THE INDEX SAYS THE LIST IS STORED THIS WAY. Every write reads it in its own transaction, so a tab
// that has not heard of the switch cannot store the text as if it were still the truth.
//
// A REVISION NAMES CONTENT. It is a fresh token each time a record or a design is stored, kept in the
// stored value and in the index. Two tabs compare revisions, never text. A record's own value is the
// last word on it: the index is corrected from it when the library is opened.
//
// A DESIGN TAKEN OUT OF A PRODUCTION STAYS STORED until a page next starts (`sweep`). A tab that closes as it
// saves, before it has heard of that, stores the production with the design still named, and without the
// design's value the whole production would not read.
//
// WRITTEN BACK AS TEXT, THE RECORDS STAY AND ONLY THE INDEX GOES. A tab that closes as it saves commits
// before it can read that the index is gone, and its save puts the index back. The library is then one of
// records again, whole, and the text is merged into it from `//from`. With the other records deleted, that
// one save would have been the whole library. A later conversion stores over them, for the same reason.

import { HeldList, shareList } from './heldRecords.ts';
import { uuid } from './id.ts';

/** The lists that can be stored by record. */
export const RECORD_KEYS = ['spx-gfx-graphics', 'spx-gfx-shows', 'spx-gfx-video-saved', 'spx-gfx-looks', 'spx-gfx-packets'] as const;
export type RecordKey = (typeof RECORD_KEYS)[number];
export const isRecordKey = (key: string): key is RecordKey => (RECORD_KEYS as readonly string[]).includes(key);

export const indexName = (list: string) => `${list}//index`;
const fromName = (list: string) => `${list}//from`;
const recordName = (list: string, id: string) => `${list}/${encodeURIComponent(id)}`;
const partName = (list: string, id: string, part: string) => `${recordName(list, id)}/${encodeURIComponent(part)}`;
/** Every value of `list` in this form: `0` is the character after `/`. */
const listRange = (list: string) => IDBKeyRange.bound(`${list}/`, `${list}0`, false, true);
const partRange = (list: string, id: string) => IDBKeyRange.bound(`${recordName(list, id)}/`, `${recordName(list, id)}0`, false, true);

type Rec = { id: string } & Record<string, unknown>;
interface Entry { rev: string; parts: Map<string, string> }
export interface RecordIndex {
  /** Fresh with every write, so a tab knows whether the index is the one it last saw. */
  token: string;
  /** In list order. */
  entries: Map<string, Entry>;
}

/** The revision each held record and design was stored under. A held object never changes, so its
 *  revision is its content's. */
const revisions = new WeakMap<object, string>();
/** A stored value that did not read, and the record it stands for: kept, never written over. */
export interface Unreadable { id: string; raw: unknown }

const NO_INDEX: RecordIndex = { token: '', entries: new Map() };
const token = () => uuid();

const indexStart = (token: string) => `{"v":1,"t":${JSON.stringify(token)},`;
function indexText(index: RecordIndex): string {
  return `${indexStart(index.token)}"r":${JSON.stringify([...index.entries].map(([id, e]) => (e.parts.size ? [id, e.rev, [...e.parts]] : [id, e.rev])))}}`;
}
function parseIndex(raw: unknown): RecordIndex | null {
  if (typeof raw !== 'string') return null;
  let version: unknown = 1;
  try {
    const value = JSON.parse(raw) as { v: number; t: string; r: [string, string, [string, string][]?][] };
    version = value.v;
    if (version === 1) return { token: value.t, entries: new Map(value.r.map(([id, rev, parts]) => [id, { rev, parts: new Map(parts) }])) };
  } catch { /* An index that does not read names nothing: the records speak for themselves (`loadRecords`). */ }
  if (version !== 1) throw new Error('This library was stored by a newer version.');
  return NO_INDEX;
}

const asked = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error ?? new Error('IndexedDB read failed'));
});

export function readIndex(store: IDBObjectStore, list: string): Promise<RecordIndex | null> {
  return asked(store.get(indexName(list))).then(parseIndex);
}

/** Read the index only where it is not the one `known` names: null for that one, `undefined` for none. */
export async function readIndexUnless(store: IDBObjectStore, list: string, known: RecordIndex): Promise<RecordIndex | null | undefined> {
  const raw = await asked(store.get(indexName(list)) as IDBRequest<unknown>);
  if (raw === undefined) return undefined;
  return typeof raw === 'string' && raw.startsWith(indexStart(known.token)) ? null : parseIndex(raw);
}

/** A production's designs, when each has an id of its own: they are stored apart from it. */
function partsOf(key: RecordKey, record: Rec): Rec[] | null {
  const list = key === 'spx-gfx-shows' ? record.graphics : null;
  if (!Array.isArray(list)) return null;
  const ids = new Set(list.map((g: { id?: unknown } | null) => g?.id));
  return ids.size === list.length && [...ids].every((id) => typeof id === 'string' && id) ? list as Rec[] : null;
}

/** Whether a list can be stored by record: each needs an id of its own. */
export function storable(records: readonly unknown[]): records is readonly Rec[] {
  const ids = new Set(records.map((r) => (r as { id?: unknown } | null)?.id));
  return ids.size === records.length && [...ids].every((id) => typeof id === 'string' && id);
}

/** Give each record and design its revision: a held one that was stored keeps it. */
function revisionOf(value: object): string {
  let rev = revisions.get(value);
  if (!rev) revisions.set(value, rev = token());
  return rev;
}

/** What an edit changed: the records that are not `base`'s own objects, and the ids that left. */
function changes(base: HeldList, next: HeldList): { changed: Rec[]; removed: string[] } {
  const before = new Set(base.records), ids = new Set((next.records as Rec[]).map((r) => r.id));
  return {
    changed: (next.records as Rec[]).filter((r) => !before.has(r)),
    removed: (base.records as Rec[]).map((r) => r.id).filter((id) => !ids.has(id)),
  };
}

/**
 * Store what an edit changed from `base` to `next`, onto the records `index` describes, and answer the
 * index after it. A record the edit did not touch is left as it is stored, whoever stored it. Throws
 * when a put is refused at once; the caller aborts.
 */
export function putChanges(store: IDBObjectStore, key: RecordKey, list: string, base: HeldList, next: HeldList, index: RecordIndex, unreadable: readonly Unreadable[] = []): RecordIndex {
  if (!storable(next.records)) throw new Error('A saved record has no id of its own.');
  const { changed, removed } = changes(base, next);
  const entries = new Map(index.entries);
  for (const record of changed) {
    const rev = revisionOf(record), old = entries.get(record.id);
    if (old?.rev === rev) continue;
    // A value that did not read is kept aside before anything takes its name.
    const lost = unreadable.find((u) => u.id === record.id);
    if (lost) store.put(lost.raw, `${list}//unread/${encodeURIComponent(record.id)}`);
    const parts = partsOf(key, record);
    const named = new Map((parts ?? []).map((part) => [part.id, revisionOf(part)]));
    for (const part of parts ?? []) {
      const partRev = named.get(part.id)!;
      if (old?.parts.get(part.id) !== partRev) store.put(JSON.stringify({ r: partRev, v: part }), partName(list, record.id, part.id));
    }
    store.put(JSON.stringify(parts ? { r: rev, g: [...named], v: { ...record, graphics: 0 } } : { r: rev, v: record }), recordName(list, record.id));
    entries.set(record.id, { rev, parts: named });
  }
  for (const id of removed) {
    store.delete(recordName(list, id));
    store.delete(partRange(list, id));
    entries.delete(id);
  }
  const after: RecordIndex = { token: token(), entries: inOrder(base, next, entries) };
  store.put(indexText(after), indexName(list));
  return after;
}

/** The stored order after an edit: the edit's own, unless other tabs added records it does not know.
 *  Those stay where they are, and the edit's new ones go before or after the rest, as it put them. */
function inOrder<T>(base: HeldList, next: HeldList, entries: ReadonlyMap<string, T>): Map<string, T> {
  const own = (next.records as Rec[]).map((r) => r.id), mine = new Set(own);
  let order = own;
  if ([...entries.keys()].some((id) => !mine.has(id))) {
    const was = new Set((base.records as Rec[]).map((r) => r.id)), lead = own.findIndex((id) => was.has(id));
    const first = new Set(own.slice(0, Math.max(lead, 0)));
    order = [...first, ...[...entries.keys()].filter((id) => !first.has(id))];
  }
  return new Map(order.flatMap((id) => { const entry = entries.get(id); return entry ? [[id, entry] as const] : []; }));
}

/** What one edit of a list stored as text, from `base` to `next`, makes of the records `stored` now:
 *  what another tab stored meanwhile stays, unless the edit changed that very record. Null where a
 *  record cannot be told from the others by its id. */
export function joinEdit(stored: readonly unknown[], base: readonly unknown[], next: readonly unknown[]): readonly unknown[] | null {
  if (![stored, base, next].every(storable)) return null;
  const from = shareList(base, []), to = shareList(next, [from]);
  const { changed, removed } = changes(from, to);
  const records = new Map((stored as readonly Rec[]).map((record) => [record.id, record]));
  for (const record of changed) records.set(record.id, record);
  for (const id of removed) records.delete(id);
  return [...inOrder(from, to, records).values()];
}

/** The record a stored value and its designs stand for, or null when it does not read. */
function assemble(raw: unknown, part: (id: string, rev: string) => object | null): { record: Rec; entry: Entry } | null {
  try {
    const body = JSON.parse(raw as string) as { r: string; g?: [string, string][]; v: Rec };
    if (typeof body.r !== 'string' || typeof body.v?.id !== 'string') return null;
    if (body.g) {
      const graphics = body.g.map(([id, rev]) => part(id, rev));
      if (graphics.includes(null)) return null;
      body.v.graphics = graphics;
    }
    revisions.set(body.v, body.r);
    return { record: body.v, entry: { rev: body.r, parts: new Map(body.g) } };
  } catch { return null; }
}
function readPart(raw: unknown): object | null {
  try {
    const part = JSON.parse(raw as string) as { r: string; v: object };
    revisions.set(part.v, part.r);
    return part.v;
  } catch { return null; }
}

export interface LoadedRecords { list: HeldList; index: RecordIndex; unreadable: Unreadable[] }

/** Every record of a list stored this way. The records speak for themselves: one the index does not
 *  name, or names by an older revision, is taken as it is stored, and one it names that is gone is gone. */
export async function loadRecords(store: IDBObjectStore, list: string): Promise<LoadedRecords | null> {
  const index = await readIndex(store, list);
  if (!index) return null;
  const [names, values] = await Promise.all([asked(store.getAllKeys(listRange(list))), asked(store.getAll(listRange(list)) as IDBRequest<unknown[]>)]);
  const stored = new Map(names.map((name, i) => [String(name), values[i]]));
  const ids = new Set(index.entries.keys());
  for (const name of stored.keys()) {
    const rest = name.slice(list.length + 1);
    if (rest && !rest.includes('/')) ids.add(decodeURIComponent(rest));
  }
  const records: Rec[] = [], entries = new Map<string, Entry>(), unreadable: Unreadable[] = [];
  for (const id of ids) {
    const raw = stored.get(recordName(list, id));
    if (raw === undefined) continue;
    const found = assemble(raw, (part) => readPart(stored.get(partName(list, id, part))));
    if (found) { records.push(found.record); entries.set(id, found.entry); }
    else { unreadable.push({ id, raw }); entries.set(id, index.entries.get(id) ?? { rev: '', parts: new Map() }); }
  }
  return { list: new HeldList(records), index: { token: index.token, entries }, unreadable };
}

/** Ask what is stored under `ids`, before a put in the same step replaces it. Answers null where that is
 *  what `held` has, and otherwise how to put it back. A value that does not read counts as no change. */
export async function storedSince(store: IDBObjectStore, list: string, held: HeldList, ids: readonly string[]): Promise<(() => void) | null> {
  const before = await Promise.all(ids.map((id) => asked(store.get(recordName(list, id)) as IDBRequest<unknown>)));
  const own = new Map((held.records as Rec[]).map((record) => [record.id, revisions.get(record)]));
  const moved = ids.some((id, i) => {
    const raw = before[i], rev = own.get(id);
    if (typeof raw !== 'string') return raw === undefined;
    if (rev !== undefined && raw.startsWith(`{"r":${JSON.stringify(rev)},`)) return false;
    try { return (JSON.parse(raw) as { r: unknown }).r !== rev; } catch { return false; }
  });
  return moved ? () => ids.forEach((id, i) => (before[i] === undefined ? store.delete(recordName(list, id)) : store.put(before[i], recordName(list, id)))) : null;
}

/** Whether `held` has a record of `ids`, or a design of one, in another revision than `index` names: a page
 *  that closed as it saved can leave a record that names an older design than the one stored. */
export function behind(key: RecordKey, held: HeldList, index: RecordIndex, ids: readonly string[]): boolean {
  const differs = (rev: string | undefined, value: object) => rev === undefined || revisions.get(value) !== rev;
  return (held.records as Rec[]).some((record) => {
    if (!ids.includes(record.id)) return false;
    const entry = index.entries.get(record.id);
    return differs(entry?.rev, record) || (partsOf(key, record) ?? []).some((part) => differs(entry?.parts.get(part.id), part));
  });
}

/** The ids whose stored revision is not the held one, or that are held or stored alone. */
export function staleIds(held: HeldList, index: RecordIndex): Set<string> {
  const out = new Set(index.entries.keys());
  for (const record of held.records as Rec[]) {
    if (index.entries.get(record.id)?.rev === revisions.get(record) && revisions.has(record)) out.delete(record.id);
    else out.add(record.id);
  }
  return out;
}

/** The ids an edit from `base` to `next` changes. */
export function changedIds(base: HeldList, next: HeldList): string[] {
  const { changed, removed } = changes(base, next);
  return [...changed.map((r) => r.id), ...removed];
}

/** `held`, with the records `ids` names as they are stored now. Reads those only, and of a
 *  production only the designs whose revision `held` does not have. */
export async function refreshRecords(store: IDBObjectStore, key: RecordKey, list: string, held: HeldList, ids: Iterable<string>, index: RecordIndex): Promise<HeldList> {
  const byId = new Map((held.records as Rec[]).map((r) => [r.id, r]));
  await Promise.all([...ids].map(async (id) => {
    // Asked for by name even where the index does not have it: a page that closed as it saved may have
    // left an index from before another tab's new record. A deleted record's value is gone.
    const raw = await asked(store.get(recordName(list, id)));
    if (raw === undefined) { byId.delete(id); return; }
    const own = new Map((byId.has(id) ? partsOf(key, byId.get(id)!) ?? [] : []).map((part) => [revisions.get(part), part]));
    let wanted: [string, string][] = [];
    try { wanted = (JSON.parse(raw as string) as { g?: [string, string][] }).g ?? []; } catch { /* `assemble` answers null */ }
    const parts = new Map(await Promise.all(wanted.map(async ([part, rev]) =>
      [part, own.get(rev) ?? readPart(await asked(store.get(partName(list, id, part))))] as const)));
    const found = assemble(raw, (part) => parts.get(part) ?? null);
    // One that does not read is not handed on as deleted: the copy this tab has stays.
    if (found) byId.set(id, found.record);
  }));
  const order = [...index.entries.keys()].filter((id) => byId.has(id));
  const records = [...order, ...[...byId.keys()].filter((id) => !index.entries.has(id))].map((id) => byId.get(id)!);
  return records.length === held.records.length && records.every((r, i) => r === held.records[i]) ? held : new HeldList(records);
}

// ── From the text, back to it, and beside an older build ─────────────────────

/** A 53-bit digest (cyrb53): the text a conversion took is compared with what an older build wrote
 *  since, by one browser against itself, so nobody chooses the input. */
export function digest(text: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return `${text.length.toString(36)}.${(4294967296 * (2097151 & b) + (a >>> 0)).toString(36)}`;
}

/** What the text said, the common version a later write of it is merged from. */
interface Converted { text: string; at: string; records: Record<string, string> }
const convertedFrom = (text: string, records: readonly Rec[]): Converted =>
  ({ text: digest(text), at: new Date().toISOString(), records: Object.fromEntries(records.map((r) => [r.id, digest(JSON.stringify(r))])) });

const EMPTY = new HeldList([]);

/** Copy records beside the text while it is still the truth: no index, so nothing reads them yet. */
export function copyRecords(store: IDBObjectStore, key: RecordKey, list: string, records: readonly unknown[], copied: RecordIndex): RecordIndex {
  const base = EMPTY, next = new HeldList(records);
  const after = putChanges(store, key, list, base, next, copied);
  store.delete(indexName(list));
  return after;
}
/** Forget the records and designs `index` does not name: what an earlier time by record left. What did not
 *  read stays aside. */
export async function dropOthers(store: IDBObjectStore, list: string, index: RecordIndex): Promise<void> {
  const named = new Set([...index.entries].flatMap(([id, { parts }]) => [recordName(list, id), ...[...parts.keys()].map((part) => partName(list, id, part))]));
  for (const name of await asked(store.getAllKeys(listRange(list)))) {
    if (!named.has(String(name)) && !String(name).startsWith(`${list}//`)) store.delete(name);
  }
}

/** The switch: what changed since the copies were made, the index, and what the text said. */
export async function finishConversion(store: IDBObjectStore, key: RecordKey, list: string, text: string, copied: HeldList, now: HeldList, index: RecordIndex): Promise<RecordIndex> {
  const after = putChanges(store, key, list, copied, now, index);
  await dropOthers(store, list, after);
  noteText(store, list, text, now.records);
  return after;
}

/** The text says `records` and they are in the store: a later write of it is merged from here. */
export function noteText(store: IDBObjectStore, list: string, text: string, records: readonly unknown[]): void {
  store.put(JSON.stringify(convertedFrom(text, records as Rec[])), fromName(list));
}

/** Remove the designs that no production names. The stored productions say so, not the index: a tab that
 *  closed as it saved may have left one that lacks what another tab had just added. No record is removed. */
export async function sweep(store: IDBObjectStore, list: string, known: RecordIndex): Promise<void> {
  const names = (await asked(store.getAllKeys(listRange(list)))).map(String).filter((name) => !name.startsWith(`${list}//`));
  const isPart = (name: string) => name.slice(list.length + 1).includes('/');
  const indexed = new Set([...known.entries].flatMap(([id, { parts }]) => [...parts.keys()].map((part) => partName(list, id, part))));
  const loose = names.filter((name) => isPart(name) && !indexed.has(name));
  if (!loose.length) return;
  const records = names.filter((name) => !isPart(name)), named = new Set<string>();
  for (const raw of await Promise.all(records.map((name) => asked(store.get(name))))) {
    const { v, g } = JSON.parse(raw as string) as { v: Rec; g?: [string, string][] };
    for (const [part] of g ?? []) named.add(partName(list, v.id, part));
  }
  for (const name of loose) if (!named.has(name)) store.delete(name);
}

/** Write a list back as one text. Its records stay (above), and what the text says is noted, so that they
 *  can be told apart later. */
export function writeBack(store: IDBObjectStore, list: string, held: HeldList): string {
  const text = JSON.stringify(held.records);
  store.put(text, list);
  noteText(store, list, text, held.records);
  store.delete(indexName(list));
  return text;
}

/** Whether nothing is stored under the list's own name. */
export const isGone = async (store: IDBObjectStore, list: string): Promise<boolean> => await asked(store.getKey(list)) === undefined;

/** Whether `text` is the one last taken in: nothing in it waits to be merged. */
export async function tookIn(store: IDBObjectStore, list: string, text: string): Promise<boolean> {
  const raw = await asked(store.get(fromName(list)));
  return typeof raw === 'string' && (JSON.parse(raw) as Converted).text === digest(text);
}

/**
 * A build from before this form wrote the text after the conversion. Merge what it changed, record by
 * record, with the version both started from. Answers null when the text is as converted.
 *
 *   in the text          in the store      kept
 *   as converted         anything          the store's
 *   edited or deleted    as converted      the text's
 *   edited               edited            the store's, and the text's as a "(conflicted copy)"
 *   deleted              edited            the edit
 *   edited               deleted           the edit
 *   missing              anything          the store's: a purge is not a delete
 */
export async function mergeOlderText(store: IDBObjectStore, list: string, text: string, held: HeldList, copyOf: (record: Record<string, unknown>) => unknown): Promise<{ next: HeldList; confirm: () => void } | null> {
  const raw = await asked(store.get(fromName(list)));
  const from: Converted = typeof raw === 'string' ? JSON.parse(raw) as Converted : { text: '', at: '', records: {} };
  if (from.text === digest(text)) return null;
  const parsed = JSON.parse(text) as unknown;
  if (!Array.isArray(parsed) || !storable(parsed)) return null;
  const written = convertedFrom(text, parsed);
  const out = [...held.records] as Rec[];
  for (const theirs of parsed) {
    if (written.records[theirs.id] === from.records[theirs.id]) continue;
    const at = out.findIndex((r) => r.id === theirs.id), ours = out[at];
    if (!ours) { if (!theirs.deleted) out.push(theirs); continue; }
    const mine = digest(JSON.stringify(ours));
    if (mine === written.records[theirs.id]) continue;
    if (mine === from.records[theirs.id] || (ours.deleted && !theirs.deleted)) out[at] = theirs;
    else if (!theirs.deleted) out.push(copyOf(theirs) as Rec);
  }
  return {
    next: shareList(out, [held]),
    confirm: () => { store.put(JSON.stringify({ ...written, at: from.at || written.at, records: { ...from.records, ...written.records } }), fromName(list)); },
  };
}

/** Store a whole list this way, whatever is there. */
export async function putWhole(store: IDBObjectStore, key: RecordKey, list: string, held: HeldList): Promise<RecordIndex> {
  const index = putChanges(store, key, list, EMPTY, held, NO_INDEX);
  await dropOthers(store, list, index);
  return index;
}
export const emptyIndex = NO_INDEX;
export const emptyList = EMPTY;
