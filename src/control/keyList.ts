// EVERY KEY OF THE PRODUCTION PAGE, as rows: what the list of keys (components/home/KeysDialog.tsx) shows, and
// which row a press belongs to. The rows are made from the tables the page listens by (`VerbKeys`) and from the
// cues' own keys, and the keys keyOwner.ts knows by itself are named once here.
//
// Pure. Runtime imports carry `.ts`, so scripts/key-list.test.mjs runs it in Node.

import { cueShortcutBindings, cueShortcutHolders, cueShortcutIdentity, cueShortcutParts, normalizeCueShortcut, sameCueShortcut, type ShortcutAnswer } from '../model/cueShortcuts.ts';
import { BUILT_IN_KEYS, builtInOf, isKeyAction, isPlaced, keysOf, keyTable, MOST_KEYS, moveKeys, type KeyAction, type KeyTable, type MyKeys } from '../model/myKeys.ts';
import type { ShowCue } from '../model/shows';
import { reserved, type KeyOwner, type VerbKeys } from './keyOwner.ts';

export interface KeyRow {
  id: string;
  /** The page's own keys act in every production, a cue's in this one. */
  of: 'page' | 'show';
  does: string;
  /** Each way to press it, as its keycaps. */
  keys: string[][];
  cue?: string;
  /** Its keys can be changed: the first `own` of `keys`. */
  action?: KeyAction;
  own?: number;
  changed?: boolean;
  /** Why its key does nothing. */
  wrong?: string;
}

const CAPS: Record<string, string> = { ' ': 'Space', arrowup: '↑', arrowdown: '↓', arrowleft: '←', arrowright: '→', escape: 'Esc', delete: 'Delete', pageup: 'Page Up', pagedown: 'Page Down' };
const cap = (key: string) => CAPS[key.toLowerCase()] ?? (key.length === 1 ? key.toUpperCase() : key);
/** The keycaps of an action's key, built-in or set. */
export const keyCaps = (key: string): string[] => (key.includes('@') ? cueShortcutParts(key) : [key]).map(cap);

/** The page's rows. `command`: what Ctrl is called here. `pages`: whether there are pages to turn. */
export function pageRows<V extends string>(verbs: VerbKeys<V>, words: Readonly<Record<V, string>>, { command, pages, mine = {} }: { command: string; pages: boolean; mine?: MyKeys }): KeyRow[] {
  const rows = new Map<string, KeyRow>();
  const add = (id: string, does: string, keys: string[]) => {
    const row = rows.get(id);
    if (row) row.keys.push(keys);
    else rows.set(id, { id, of: 'page', does, keys: [keys] });
  };
  const verb = (v: V, keys: string[]) => add(`verb:${v}`, words[v], keys);
  // Take first: an object lists its digits before everything else.
  const plain = (Object.entries(verbs.plain) as [string, V][]).sort(([a], [b]) => Number(b === ' ') - Number(a === ' '));
  for (const [key, v] of plain) verb(v, [cap(key)]);
  for (const [key, v] of plain) if (verbs.shifted[v]) verb(verbs.shifted[v], ['Shift', cap(key)]);
  for (const [key, v] of Object.entries(verbs.ctrl) as [string, V][]) verb(v, [command, cap(key)]);
  // On a Mac the key called delete is the other one.
  add('edit:delete', 'Remove the selected cues', command === '⌘' ? ['Fn', 'Delete'] : ['Delete']);
  add('edit:undo', 'Undo', [command, 'Z']);
  add('edit:redo', 'Redo', [command, 'Shift', 'Z']);
  add('edit:redo', 'Redo', ['Ctrl', 'Y']);
  add('find', 'Find in the rundown', [cap(verbs.find.plain)]);
  add('find', 'Find in the rundown', [command, cap(verbs.find.ctrl)]);
  if (pages) {
    add('turn:-1', 'Previous page', ['Page Up']);
    add('turn:1', 'Next page', ['Page Down']);
  }
  add('box', 'Update, while typing on the graphic', [command, 'Enter']);
  add('enter', 'Press the button in focus', ['Enter']);
  add('tab', 'To the next button', ['Tab']);
  for (const row of rows.values()) {
    if (!isKeyAction(row.id)) continue;
    const own = mine[row.id], built = BUILT_IN_KEYS[row.id].length;
    // Ctrl+K stays beside whatever Find has.
    if (own) row.keys = [...own.map((key) => (key === 'delete' ? row.keys[0] : keyCaps(key))), ...row.keys.slice(built)];
    Object.assign(row, { action: row.id, own: own?.length ?? built, changed: !!own });
  }
  return [...rows.values()];
}

type Words = Readonly<Record<string, string>>;
const EXTRA: Words = { find: 'Find', 'edit:delete': 'Remove the selected cues', 'turn:-1': 'Previous page', 'turn:1': 'Next page' };
/** What a row is called in a sentence. */
export const nameOf = (id: string, words: Words): string => EXTRA[id] ?? words[id.replace('verb:', '')]?.split(',')[0] ?? id;

/** What a press would do for an action in the key window. `keys`: the record with it. `from`: the action that loses it. */
export type KeyAsked = { refused: string } | { value: string; keys: MyKeys; from?: { action: KeyAction; last: boolean } } | null;

/**
 * Gives `action` the pressed key in place of its `slot`th one, or as one more. Who has a key is what the press does on
 * the page now without the show's cues (`owner`, keyOwner.ts). `answer` is `actionKeyFromPress`.
 */
export function askKey(mine: MyKeys, action: KeyAction, slot: number, p: { code: string; key: string; ctrl: boolean; alt: boolean; shift: boolean }, owner: KeyOwner<string>, answer: ShortcutAnswer, words: Words): KeyAsked {
  if (!answer || 'refused' in answer) return answer;
  const own = keysOf(mine, action), char = p.key.toLowerCase(), table = keyTable(mine);
  const bare = !p.ctrl && !p.alt && !/^Numpad/.test(p.code);
  const set = table.set[cueShortcutIdentity(answer.value)], has = rowOf(owner);
  // Of a built-in key a keypad digit takes its own place only.
  const built = !set && bare && has && has !== action && isKeyAction(has) ? has : undefined;
  const from = set ?? built;
  if (!set && has && !/^Numpad/.test(p.code)) {
    if (!isKeyAction(has)) return { refused: `${keyCaps(answer.value).join('+')} stays: ${nameOf(has, words)}.` };
    if (p.shift && has !== 'find') return { refused: `${keyCaps(answer.value).join('+')} is ${nameOf(has, words)} too.` };
  }
  const value = bare && (!p.shift || /^[\d/]$/.test(char)) && (BUILT_IN_KEYS[action] as readonly string[]).includes(char) ? char : answer.value;
  const next = own.slice(0, MOST_KEYS);
  const same = own.findIndex((key) => key === value || (set === action && cueShortcutIdentity(key) === cueShortcutIdentity(value)));
  if (same >= 0 && same !== slot) return { refused: `${keyCaps(value).join('+')} is here already.` };
  if (slot < next.length) next[slot] = value;
  else if (next.length < MOST_KEYS) next.push(value);
  if (!from || from === action) return { value, keys: moveKeys(mine, action, next) };
  const lost = keysOf(mine, from).find((key) => (set ? cueShortcutIdentity(key) === cueShortcutIdentity(answer.value) : key === char))!;
  return { value, keys: moveKeys(mine, action, next, { from, key: lost }), from: { action: from, last: keysOf(mine, from).length === 1 } };
}

/** An action's built-in keys again, taken back from whoever has them. */
export function defaultKeys(mine: MyKeys, action: KeyAction): { keys: MyKeys; from: KeyAction[] } {
  const built: readonly string[] = BUILT_IN_KEYS[action], from: KeyAction[] = [];
  let keys = moveKeys(mine, action, built);
  for (const [other, own] of Object.entries(mine) as [KeyAction, readonly string[]][]) {
    const left = own.filter((key) => !built.includes(builtInOf(key) ?? ''));
    if (other === action || left.length === own.length) continue;
    from.push(other);
    keys = moveKeys(keys, other, left);
  }
  return { keys, from };
}

/** What comes back to a cue of this show when the record changes from `before` to `after`, in one line. */
export function backToCues(before: KeyTable, after: KeyTable, cues: readonly Pick<ShowCue, 'id' | 'label' | 'hotkey'>[], verbs: VerbKeys<string>, mine: MyKeys): string | null {
  const { bindings } = cueShortcutBindings(cues);
  const back = cues.filter((cue) => {
    const key = normalizeCueShortcut(cue.hotkey);
    return !!key && bindings[cueShortcutIdentity(key)] === cue.id && !takerOf(key, verbs, mine) && Object.keys(before.set).some((id) => !after.set[id] && sameCueShortcut(`${id}:${cueShortcutParts(key).slice(-1)[0]}`, key));
  });
  return back.length ? back.map((cue) => `${cueShortcutParts(normalizeCueShortcut(cue.hotkey)!).join('+')} plays ${cue.label} again in this show.`).join(' ') : null;
}

/** The action that a key was set for, also where a cue would name the key by its character. */
export const actionOnKey = (key: string, mine: MyKeys): KeyAction | undefined =>
  (Object.entries(mine) as [KeyAction, readonly string[]][]).find(([, keys]) => keys.some((k) => isPlaced(k) && sameCueShortcut(k, key)))?.[0];

/** The verb that has a cue's key, which an older page or another layout could give: by its character, as the page listens. */
function takerOf<V extends string>(key: string, verbs: VerbKeys<V>, mine: MyKeys): V | KeyAction | undefined {
  const { free } = keyTable(mine);
  const own = actionOnKey(key, mine);
  if (own) return own;
  if (!key.includes('@')) return reserved(key, verbs) ? verbs.plain[key.replace('shift+', '')] : undefined;
  const label = /^(?:shift\+@(?!Numpad|Digit)|@(?!Numpad))[^:]+:(.+)$/u.exec(key)?.[1];
  return label && !free.has(label.toLowerCase()) ? verbs.plain[label.toLowerCase()] : undefined;
}

/** A row for each cue, those with a key first, in the rundown's order. */
export function cueRows<V extends string>(cues: readonly Pick<ShowCue, 'id' | 'label' | 'hotkey'>[], verbs: VerbKeys<V>, words: Readonly<Record<V, string>>, mine: MyKeys = {}): KeyRow[] {
  const { bindings } = cueShortcutBindings(cues);
  const rows = cues.map((cue): KeyRow => {
    const key = normalizeCueShortcut(cue.hotkey);
    const row: KeyRow = { id: `cue:${cue.id}`, of: 'show', does: cue.label, keys: key ? [cueShortcutParts(key)] : [], cue: cue.id };
    if (!key) return row;
    const taker = takerOf(key, verbs, mine);
    if (taker) return { ...row, wrong: `${nameOf(taker, words)} has this key` };
    if (bindings[cueShortcutIdentity(key)] === cue.id) return row;
    const other = cues.find((c) => c.id !== cue.id && !!normalizeCueShortcut(c.hotkey) && sameCueShortcut(normalizeCueShortcut(c.hotkey)!, key));
    return { ...row, wrong: `Also on ${other?.label ?? 'another cue'}, so neither plays` };
  });
  const rank = (row: KeyRow) => (row.wrong ? 0 : row.keys.length ? 1 : 2);
  return rows.sort((a, b) => rank(a) - rank(b));
}

/** The row a press belongs to. */
export function rowOf(owner: KeyOwner<string>): string | null {
  switch (owner?.owner) {
    case 'verb': return `verb:${owner.verb}`;
    case 'cue': return `cue:${owner.cue}`;
    case 'edit': return `edit:${owner.edit}`;
    case 'turn': return `turn:${owner.step}`;
    case 'find': return 'find';
    default: return null;
  }
}

/**
 * What a press in the open list is: the rows it belongs to, more than one where cues share a key that then plays none,
 * or what to say. Null: nothing, such as a modifier alone. `answer` is the key window's (`shortcutFromPress`).
 */
export function heard(p: { key: string; ctrl: boolean; meta: boolean; alt: boolean; shift: boolean }, owner: KeyOwner<string>, answer: ShortcutAnswer, rows: readonly KeyRow[], cues: readonly Pick<ShowCue, 'id' | 'hotkey'>[], unused: ReadonlySet<string> = new Set()): { rows: string[]; said: string; free?: true } | null {
  const at = (ids: string[]) => ({ rows: ids, said: ids.map((id) => rows.find((row) => row.id === id)!.does).join(', ') });
  // The keypad's Enter may be a set key.
  const id = rowOf(owner);
  if (id && rows.some((row) => row.id === id)) return at([id]);
  if (p.key === 'Enter' && !p.alt && !p.shift) return at([p.ctrl || p.meta ? 'box' : 'enter']);
  if (!answer) return null;
  if ('refused' in answer) {
    // A built-in key that was moved away is free, also where no cue may have it.
    if (unused.has(p.key.toLowerCase()) && !p.ctrl && !p.alt && !p.meta && (!owner || owner.owner === 'free')) return { rows: [], said: `${cap(p.key)} is free`, free: true };
    return { rows: [], said: answer.refused };
  }
  const holders = cueShortcutHolders(cues, '', answer.value);
  return holders.length ? at(holders.map((cue) => `cue:${cue.id}`)) : { rows: [], said: `${cueShortcutParts(answer.value).join('+')} is free`, free: true };
}

/** Whether a row has every word of a search, in what it does or on its keys. */
export function rowMatches(row: KeyRow, search: string): boolean {
  const text = `${row.does} ${row.keys.map((keys) => keys.join('+')).join(' ')}`.toLowerCase();
  return search.toLowerCase().split(/\s+/).every((word) => text.includes(word));
}
