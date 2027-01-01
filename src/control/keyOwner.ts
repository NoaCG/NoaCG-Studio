// WHO HEARS A KEY on the playout view: the operator's verbs,
// a cue's own key, the rundown's editing keys, the dashboard's page turn, or nobody here, which leaves the
// press to the browser and to what has the focus. One answer for one press, so two listeners never act on it.
//
// The listeners (components/playoutKeys.ts, home/Dashboard.tsx) say what is pressed and what the page is
// like, ask here, and act only on an answer that is theirs.
//
// Pure. Runtime imports carry `.ts`, so scripts/key-owner.test.mjs runs it in Node.

import { keypadHidesShift, normalizeCueShortcut, pressIdentities, type ShortcutPress } from '../model/cueShortcuts.ts';

export interface KeyPress extends ShortcutPress {
  meta: boolean;
  altGraph: boolean;
  numLock: boolean;
  repeat: boolean;
  /** Part of a composed letter. */
  composing: boolean;
  /** Something on the page had it first (`defaultPrevented`). */
  handled: boolean;
}

export interface KeyPage {
  /** A box that takes letters has the focus. */
  typing: boolean;
  dialog: boolean;
  /** An open menu, or a small editor that holds the keys as one does. */
  menu: boolean;
  textSelected: boolean;
  /** The Space of a button that its own press took off the page (home/strayPress.ts). */
  stray: boolean;
  /** The cue on each key, by `pressIdentities`. */
  cues: Readonly<Record<string, string>>;
}

/** The keys of the verbs, by character. */
export interface VerbKeys<V extends string> {
  plain: Readonly<Record<string, V>>;
  /** With Ctrl, or Cmd on a Mac. */
  ctrl: Readonly<Record<string, V>>;
  /** The find box's: a character whatever Shift, and a letter with Ctrl or Cmd. Looked up after the cues' keys,
   *  as the page turn is, so a cue that had one before keeps firing. */
  find: { plain: string; ctrl: string };
  /** With Shift, a verb that becomes another. */
  shifted: Readonly<Partial<Record<V, V>>>;
  /** Left to an open menu: Escape. */
  underMenu: ReadonlySet<V>;
  /** The keypad key that types an arrow without Num Lock yields these to a cue that has it. */
  moves: ReadonlySet<V>;
  /** A held key fires these once. */
  once: ReadonlySet<V>;
}

/** `act` false: the key is theirs, and this press of it does nothing (a held key's repeat). */
export type KeyOwner<V extends string> =
  | { owner: 'verb'; verb: V; act: boolean }
  | { owner: 'cue'; cue: string; act: boolean }
  | { owner: 'find'; act: boolean }
  | { owner: 'edit'; edit: 'delete' | 'undo' | 'redo' }
  | { owner: 'turn'; step: -1 | 1; act: boolean }
  | { owner: 'swallow' }
  | null;

export function keyOwner<V extends string>(p: KeyPress, page: KeyPage, verbs: VerbKeys<V>): KeyOwner<V> {
  if (p.handled || p.composing || page.dialog || page.typing) return null;
  const key = p.key.toLowerCase();
  const ids = p.meta ? [] : pressIdentities(p);
  const turn = p.key === 'PageUp' ? -1 : p.key === 'PageDown' ? 1 : null;
  if (turn && !p.ctrl && !p.meta && !p.alt && !p.shift && !page.menu && !ids.some((id) => page.cues[id])) return { owner: 'turn', step: turn, act: !p.repeat };
  // AltGr writes signs.
  if (p.altGraph) return null;
  if (page.stray) return { owner: 'swallow' };
  const ctrl = p.ctrl || p.meta;
  if (ctrl && !p.alt && !p.shift && verbs.ctrl[key]) return page.textSelected ? null : { owner: 'verb', verb: verbs.ctrl[key], act: !p.repeat };

  const verb = ctrl || p.alt ? undefined : verbs.plain[key];
  const yields = !!verb && verbs.moves.has(verb) && /^Numpad/.test(p.code) && !!page.cues[ids[0]] && !keypadHidesShift(p);
  if (verb && !yields) {
    if (page.menu && verbs.underMenu.has(verb)) return null;
    const does = (p.shift && verbs.shifted[verb]) || verb;
    return { owner: 'verb', verb: does, act: !(p.repeat && verbs.once.has(does)) };
  }
  if (page.menu) return null;
  const cue = ids.filter((id) => id.includes('@') || !reserved(id, verbs)).map((id) => page.cues[id]).find(Boolean);
  if (cue) return { owner: 'cue', cue, act: !p.repeat };
  // By the letter the layout prints, or by position where that is not a Latin letter.
  const letter = key === verbs.find.ctrl || (p.code === `Key${verbs.find.ctrl.toUpperCase()}` && !/^[a-z]$/i.test(p.key));
  if (!p.alt && (ctrl ? letter && !p.shift : p.key === verbs.find.plain)) return { owner: 'find', act: !p.repeat };
  if (p.alt || p.repeat) return null;
  if (!ctrl) return key === 'delete' && !p.shift ? { owner: 'edit', edit: 'delete' } : null;
  if (key === 'z') return { owner: 'edit', edit: p.shift ? 'redo' : 'undo' };
  return key === 'y' && p.ctrl && !p.shift ? { owner: 'edit', edit: 'redo' } : null;
}

/** A shortcut saved as a character that is a verb's own. */
export const reserved = (key: string, verbs: Pick<VerbKeys<string>, 'plain'>): boolean => !normalizeCueShortcut(key) || !!verbs.plain[key.replace('shift+', '')];

/** The one verb of a box being typed in: Ctrl+Enter (Cmd on a Mac) is the Update press, where the box's
 *  surface asks for it (home/PictureEditor.tsx). */
export const updatesBox = (p: KeyPress, page: Pick<KeyPage, 'dialog'>): boolean =>
  p.key === 'Enter' && (p.ctrl || p.meta) && !p.alt && !p.shift && !p.repeat && !p.handled && !p.composing && !p.altGraph && !page.dialog;

/** Enter, and on the dashboard Space, press the button that has the focus (home/useBoardPresses.ts, home/useAskHold.ts). */
export const pressesFocused = (p: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean }, board: boolean): boolean =>
  (p.key === 'Enter' || (board && p.key === ' ')) && !p.ctrlKey && !p.metaKey && !p.altKey;
