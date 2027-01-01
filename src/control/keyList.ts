// EVERY KEY OF THE PRODUCTION PAGE, as rows: what the list of keys (components/home/KeysDialog.tsx) shows, and
// which row a press belongs to. The rows are made from the tables the page listens by (`VerbKeys`) and from the
// cues' own keys, and the keys keyOwner.ts knows by itself are named once here.
//
// Pure. Runtime imports carry `.ts`, so scripts/key-list.test.mjs runs it in Node.

import { cueShortcutBindings, cueShortcutHolders, cueShortcutIdentity, cueShortcutParts, normalizeCueShortcut, sameCueShortcut, type ShortcutAnswer } from '../model/cueShortcuts.ts';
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
  /** Why its key does nothing. */
  wrong?: string;
}

const CAPS: Record<string, string> = { ' ': 'Space', arrowup: '↑', arrowdown: '↓', escape: 'Esc' };
const cap = (key: string) => CAPS[key] ?? key.toUpperCase();

/** The page's rows. `command`: what Ctrl is called here. `pages`: whether there are pages to turn. */
export function pageRows<V extends string>(verbs: VerbKeys<V>, words: Readonly<Record<V, string>>, { command, pages }: { command: string; pages: boolean }): KeyRow[] {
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
  return [...rows.values()];
}

/** The verb that has a cue's key, which an older page or another layout could give: by its character, as the page listens. */
function takerOf<V extends string>(key: string, verbs: VerbKeys<V>): V | undefined {
  if (!key.includes('@')) return reserved(key, verbs) ? verbs.plain[key.replace('shift+', '')] : undefined;
  const label = /^(?:shift\+@(?!Numpad|Digit)|@(?!Numpad))[^:]+:(.)$/u.exec(key)?.[1];
  return label ? verbs.plain[label.toLowerCase()] : undefined;
}

/** A row for each cue, those with a key first, in the rundown's order. */
export function cueRows<V extends string>(cues: readonly Pick<ShowCue, 'id' | 'label' | 'hotkey'>[], verbs: VerbKeys<V>, words: Readonly<Record<V, string>>): KeyRow[] {
  const { bindings } = cueShortcutBindings(cues);
  const rows = cues.map((cue): KeyRow => {
    const key = normalizeCueShortcut(cue.hotkey);
    const row: KeyRow = { id: `cue:${cue.id}`, of: 'show', does: cue.label, keys: key ? [cueShortcutParts(key)] : [], cue: cue.id };
    if (!key) return row;
    const taker = takerOf(key, verbs);
    if (taker) return { ...row, wrong: `${words[taker]} has this key` };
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
export function heard(p: { key: string; ctrl: boolean; meta: boolean; alt: boolean; shift: boolean }, owner: KeyOwner<string>, answer: ShortcutAnswer, rows: readonly KeyRow[], cues: readonly Pick<ShowCue, 'id' | 'hotkey'>[]): { rows: string[]; said: string; free?: true } | null {
  const at = (ids: string[]) => ({ rows: ids, said: ids.map((id) => rows.find((row) => row.id === id)!.does).join(', ') });
  if (p.key === 'Enter' && !p.alt && !p.shift) return at([p.ctrl || p.meta ? 'box' : 'enter']);
  const id = rowOf(owner);
  if (id && rows.some((row) => row.id === id)) return at([id]);
  if (!answer) return null;
  if ('refused' in answer) return { rows: [], said: answer.refused };
  const holders = cueShortcutHolders(cues, '', answer.value);
  return holders.length ? at(holders.map((cue) => `cue:${cue.id}`)) : { rows: [], said: `${cueShortcutParts(answer.value).join('+')} is free`, free: true };
}

/** Whether a row has every word of a search, in what it does or on its keys. */
export function rowMatches(row: KeyRow, search: string): boolean {
  const text = `${row.does} ${row.keys.map((keys) => keys.join('+')).join(' ')}`.toLowerCase();
  return search.toLowerCase().split(/\s+/).every((word) => text.includes(word));
}
