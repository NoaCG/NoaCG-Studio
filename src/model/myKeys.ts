// MY KEYS: which keys a person gave to the production page's general actions, in this browser and for every production.
// A record of its own, holding only the actions that were changed, so a built-in key added later still arrives.
//
// An action is named as its row in the list of keys (control/keyList.ts). Each of its keys is a built-in one, by the
// character it types, or a set one, by its place in the form a cue's key has (./cueShortcuts.ts, `@NumpadEnter:Enter`).
// Who hears a key is control/keyOwner.ts.
//
// Runs in Node (scripts/my-keys.test.mjs).

import { cueShortcutIdentity, normalizeCueShortcut } from './cueShortcuts.ts';

/** The actions that can have other keys, with their built-in ones. Ctrl+K stays Find and Shift with an arrow stays
 *  extending, whatever is set. */
export const BUILT_IN_KEYS = {
  'verb:take': [' '],
  'verb:out': ['0'],
  'verb:retake': ['r'],
  'verb:update': ['u'],
  'verb:next': ['n'],
  'verb:pause-toggle': ['p'],
  'verb:hold': ['h'],
  'verb:select-prev': ['arrowup'],
  'verb:select-next': ['arrowdown'],
  find: ['/'],
  'edit:delete': ['delete'],
  'turn:-1': ['pageup'],
  'turn:1': ['pagedown'],
} as const satisfies Record<string, readonly string[]>;
export type KeyAction = keyof typeof BUILT_IN_KEYS;
export const isKeyAction = (id: string): id is KeyAction => Object.prototype.hasOwnProperty.call(BUILT_IN_KEYS, id);

/** The actions that were changed, each with all its keys: none, one or two. */
export type MyKeys = Readonly<Partial<Record<KeyAction, readonly string[]>>>;
export const MOST_KEYS = 2;
const STORE = 'spx-gfx-keys';
const VERSION = 1;

export const isPlaced = (key: string): boolean => key.includes('@');
/** The keys of an action as things stand. */
export const keysOf = (keys: MyKeys, action: KeyAction): readonly string[] => keys[action] ?? BUILT_IN_KEYS[action];

/** What the listener asks: the action on each set key, by its identity, and the built-in characters that are free. */
export interface KeyTable {
  set: Readonly<Record<string, KeyAction>>;
  free: ReadonlySet<string>;
}
export const NO_TABLE: KeyTable = { set: {}, free: new Set() };
export function keyTable(keys: MyKeys): KeyTable {
  const set: Record<string, KeyAction> = {}, free = new Set<string>();
  for (const [action, own] of Object.entries(keys) as [KeyAction, readonly string[]][]) {
    for (const key of own) if (isPlaced(key)) set[cueShortcutIdentity(key)] = action;
    for (const key of BUILT_IN_KEYS[action]) if (!own.includes(key)) free.add(key);
  }
  return { set, free };
}

/** The built-in character that a set key has where it was set, if it has one alone: `@KeyR:R` is `r`. A sign or a
 *  digit may need Shift on some keyboards, and is then taken for it on all. */
export function builtInOf(key: string): string | null {
  const label = /^(?:@(?!Numpad)[^:]+:(.+)|shift\+@(?!Numpad)[^:]+:([\d/]))$/u.exec(key)?.slice(1).find(Boolean)?.toLowerCase();
  return label === undefined ? null : label === 'space' ? ' ' : label;
}

/** The action whose built-in key a character is. */
export const builtInAction = (char: string | null): KeyAction | undefined =>
  (Object.keys(BUILT_IN_KEYS) as KeyAction[]).find((action) => (BUILT_IN_KEYS[action] as readonly string[]).includes(char ?? ''));

/** `action` with `own` as all its keys, one of them taken from another. */
export function moveKeys(keys: MyKeys, action: KeyAction, own: readonly string[], lost?: { from: KeyAction; key: string }): MyKeys {
  const next = lost ? withKeys(keys, lost.from, keysOf(keys, lost.from).filter((key) => key !== lost.key)) : keys;
  return withKeys(next, action, own);
}

/** `newer`: a later version's, left alone. `damaged`: only a full reset writes over it. */
export type KeysRead = { state: 'ok' | 'newer' | 'damaged'; keys: MyKeys };

export function readKeys(raw: string | null): KeysRead {
  if (raw === null) return { state: 'ok', keys: {} };
  const bad = (state: 'newer' | 'damaged'): KeysRead => ({ state, keys: {} });
  try {
    const record = JSON.parse(raw) as { v?: unknown; keys?: unknown };
    if (typeof record?.v === 'number' && record.v > VERSION) return bad('newer');
    if (record?.v !== VERSION || !record.keys || typeof record.keys !== 'object' || Array.isArray(record.keys)) return bad('damaged');
    const places = new Set<string>();
    for (const [action, own] of Object.entries(record.keys)) {
      if (!isKeyAction(action) || !Array.isArray(own) || own.length > MOST_KEYS || new Set(own).size !== own.length) return bad('damaged');
      for (const key of own) {
        if ((BUILT_IN_KEYS[action] as readonly string[]).includes(key as string)) continue;
        if (typeof key !== 'string' || !isPlaced(key) || normalizeCueShortcut(key) !== key) return bad('damaged');
        const place = cueShortcutIdentity(key);
        if (places.has(place)) return bad('damaged');
        places.add(place);
      }
    }
    return { state: 'ok', keys: record.keys as MyKeys };
  } catch {
    return bad('damaged');
  }
}

/** An action with these keys instead, and the record without what equals the built-in keys. */
export function withKeys(keys: MyKeys, action: KeyAction, own: readonly string[]): MyKeys {
  const { [action]: _was, ...rest } = keys;
  const built: readonly string[] = BUILT_IN_KEYS[action];
  return own.length === built.length && own.every((key, i) => key === built[i]) ? rest : { ...rest, [action]: own };
}

const NOT_SAVED = 'This browser did not save the key.';
const UNREAD = 'Your keys could not be read. The built-in ones act.';
export interface KeysNow extends KeysRead {
  table: KeyTable;
  /** Why the record is not used, in words. */
  wrong: string | null;
}

/** The record of this browser, as this window holds it. `storage`: null where the browser gives none. */
export function createMyKeys(storage: () => Storage | null) {
  const stored = (): string | null => { try { return storage()?.getItem(STORE) ?? null; } catch { return null; } };
  const nowOf = (read: KeysRead): KeysNow => ({ ...read, table: Object.keys(read.keys).length ? keyTable(read.keys) : NO_TABLE, wrong: read.state === 'ok' ? null : UNREAD });
  let raw = stored(), now = nowOf(readKeys(raw));
  const heard = new Set<() => void>();
  const tell = () => { for (const one of heard) one(); };
  const store = {
    get: () => now,
    /** The record as it is stored now. One that cannot be read leaves the keys this window had. */
    refresh: (): void => {
      const next = stored();
      if (next === raw) return;
      raw = next;
      const read = readKeys(next);
      now = read.state === 'ok' ? nowOf(read) : { ...now, state: read.state, wrong: UNREAD };
      tell();
    },
    /** Changes the record as it is stored at this moment. What went wrong, or null. */
    change: (edit: (keys: MyKeys) => MyKeys | { refused: string }): string | null => {
      store.refresh();
      if (now.state !== 'ok') return UNREAD;
      const next = edit(now.keys);
      return 'refused' in next ? next.refused as string : write(next as MyKeys);
    },
    /** Every built-in key again, also over a damaged record. */
    reset: (): string | null => {
      store.refresh();
      return now.state === 'newer' ? UNREAD : write({});
    },
    subscribe: (one: () => void) => { heard.add(one); return () => { heard.delete(one); }; },
  };
  const write = (keys: MyKeys): string | null => {
    const text = Object.keys(keys).length ? JSON.stringify({ v: VERSION, keys }) : null;
    try {
      const at = storage();
      if (!at) return NOT_SAVED;
      if (text === null) at.removeItem(STORE);
      else at.setItem(STORE, text);
      if (at.getItem(STORE) !== text) return NOT_SAVED;
    } catch {
      return NOT_SAVED;
    }
    raw = text;
    now = nowOf({ state: 'ok', keys });
    tell();
    return null;
  };
  return store;
}

export const myKeys = createMyKeys(() => (typeof localStorage === 'undefined' ? null : localStorage));
if (typeof window !== 'undefined') {
  // Another window changed them. A cleared store names no key.
  window.addEventListener('storage', (e) => { if (e.key === STORE || e.key === null) myKeys.refresh(); });
  window.addEventListener('focus', () => myKeys.refresh());
}
