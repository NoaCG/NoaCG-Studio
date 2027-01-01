import { useCallback, useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { asSpaceMode, SPACE_FACES, spaceAction, type SpaceAction, type SpaceMode } from '../control/spaceMode';
import { loadPrefs, savePrefs } from '../model/prefs';
import { keyOwner, reserved, setKeyOwner, updatesBox, type KeyOwner, type KeyPress, type VerbKeys } from '../control/keyOwner';
import { cueShortcutBindings, pressIdentities, VERB_KEYS as OPERATOR_KEYS, type OperatorKey } from '../model/cueShortcuts';
import { keyCaps } from '../control/keyList';
import { verbWords } from '../control/panelFeedback';
import { keysOf, myKeys, type KeyAction } from '../model/myKeys';
import type { ShowCue } from '../model/shows';
import { holdFocus, isHolding, releaseFocus } from './fields/typingFocus';
import { releasePlaces } from './home/strayPress';
import { strayKey } from './spaceKey';

/**
 * THE VERB KEYS of the playout dashboard (docs/PLAYOUT_DASHBOARD.md §2), as one implementation.
 *
 * The dashboard ships three times - the in-app production page, the hosted control page and the
 * exported controller - and the contract says they must not diverge. The exported controller is
 * vanilla JS and carries its own copy by necessity (`control/productionControllerHtml.ts`); the
 * two React surfaces share THIS one, because a second keymap written by hand is exactly how the
 * hosted page ended up with no keys at all: an operator who learned the app could not walk the
 * rundown on the page a class actually operates from.
 */
export type PlayoutVerb =
  | 'take'
  | 'retake'
  | 'update'
  | 'next'
  | 'out'
  | 'select-prev'
  | 'select-next'
  // A server clip's Pause and Resume. Named verbs through the same dispatcher as the rest, so a
  // key, a button or a hardware panel reaches them one way (https://github.com/NoaCG/NoaCG-Studio/issues/809).
  // The hosted page has no server cues to pause, and its dispatcher ignores all three.
  | 'pause'
  | 'resume'
  // `P`: pause the server clip on air, or resume it (docs/CLIP_PLAYBACK_PLAN.md §16, phase 3).
  | 'pause-toggle'
  // `H`: hold the timed cue's countdown that fires soonest, or resume the one held last
  // (docs/RUNDOWN_AUTOMATION_PLAN.md §2.8). It acts on the countdown, never on the selected cue's
  // layer. A surface with no countdowns ignores it.
  | 'hold'
  // A rundown's folders (docs/CLIP_PLAYBACK_PLAN.md §16, phase 4), with no key yet: make a folder of
  // the selected cues, and collapse or open the folder the cursor is on. A folder's Take and Out are
  // `take` and `out` with a folder row selected. The hosted page has no folders and ignores both.
  | 'folder-new'
  | 'folder-toggle'
  // The panic control, with no key on purpose (docs/CLIP_PLAYBACK_PLAN.md §20.1): the header's ■ All
  // out as a named verb, so a hardware panel presses the same thing. The hosted page ignores it.
  | 'all-out'
  // A hardware panel's per-cue keys, with no key on the keyboard (docs/work-specs/
  // hardware-panel-control/spec.md D4): select a named cue, airing nothing, or take it, which airs
  // it whatever the SPACE mode and, pressed while it is on air, takes it off. The cue rides on
  // `VerbPress.cue`. A surface without them ignores both.
  | 'select-cue'
  | 'take-cue'
  | 'trigger-cue'
  // Editing the rundown (docs/CLIP_PLAYBACK_PLAN.md §20.2): copy, cut and paste the selection
  // (Ctrl or Cmd with C, X, V), Escape to drop it, Shift with Up or Down to extend it. Nothing here
  // airs. The hosted page has no rundown to edit and ignores them.
  | 'copy'
  | 'cut'
  | 'paste'
  | 'select-clear'
  | 'extend-prev'
  | 'extend-next'
  // `/` or Ctrl+K (Cmd+K): put the caret in the rundown's find box (docs/work-specs/
  // show-control-surfaces/spec.md AC-4). It airs nothing. A cue shortcut saved on either press
  // before they were taken keeps firing its cue (see `usePlayoutVerbKeys`).
  | 'find';

/** How a verb was pressed: `repeat` for a key's auto-repeat while it is held, which a surface may
 *  refuse for a verb that must happen once (a folder's Take fires several actions). */
export interface VerbPress {
  repeat: boolean;
  /** What a hardware panel's key named: the row `select-cue` and `take-cue` act on, or the clip
   *  `pause-toggle` pauses (its cue's id). Absent from a key or a button. */
  cue?: string;
  /** A click on the Take button (control/takeBounce.ts): absent from a key or a panel. */
  pointer?: boolean;
  /** When the operator pressed, on the event's own clock (control/takeTurned.ts): a click on the Take
   *  button or a key. */
  at?: number;
  /** A hardware panel's key. */
  panel?: true;
}

/**
 * True when the keystroke belongs to whatever the operator is typing into, not to the verbs.
 *
 * A checkbox, a radio or a button is an INPUT that nobody types into, and it keeps focus after
 * a click - so without this carve-out the SPACE after ticking any box on the surface (the
 * SPACE-mode checkbox, a toggle field in the cue editor) flipped the box back instead of
 * taking. The verb handler calls preventDefault, which is what stops the native toggle.
 */
export function typingInto(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || !el.tagName) return false;
  if (el.tagName === 'INPUT') {
    const type = (el as HTMLInputElement).type;
    return type !== 'checkbox' && type !== 'radio' && type !== 'button';
  }
  return el.isContentEditable || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT';
}

/** The find box's key. By character, whatever Shift: `/` is Shift+7 on a Finnish or German keyboard. */
const FIND_KEY = '/';

/** key -> verb. `arrowup`/`arrowdown` walk the rundown; SPACE is the take TOGGLE. A key added here is
 *  added to model/cueShortcuts.ts OPERATOR_KEYS, or this does not compile. */
const VERB_BY_KEY: Record<Exclude<OperatorKey, typeof FIND_KEY>, PlayoutVerb> = {
  // There is no PREVIEW key, and no Preview button on the two React surfaces (2026-08-22).
  // Their PVW monitor is a local stage that already follows the selection, so the verb only
  // ever re-selected the cue that was on it - and it was sitting second-loudest on a live bar
  // saying almost nothing. Selecting a cue in the rundown IS previewing it; the arrow keys walk
  // that selection. The EXPORTED controller keeps its own → Preview, where the word means
  // something else: it puts the cue on a real second output stream.
  //
  // The 'preview-then-take' SPACE mode (2026-09-16, `spaceAction` below) does not bring the
  // key back: SPACE stays the one verb and the mode changes what its first press on a fresh
  // cue does. The map is the same in both modes by design - an operator switching modes
  // relearns one press, never the keyboard.
  ' ': 'take',
  // RE-TAKE is a key of its own, never the toggle wearing a second meaning. It replays a live
  // cue's entrance, which is a different intention from "put this on" and from "take it off",
  // and an operator with a finger on SPACE must never discover which of the three they got.
  r: 'retake',
  u: 'update',
  n: 'next',
  '0': 'out',
  // A TOGGLE, so a held key must not repeat it: an auto-repeating P would pause and resume the clip
  // on air ten times a second (see NO_REPEAT).
  p: 'pause-toggle',
  // A TOGGLE too: a held H would hold and resume the countdown over and over.
  h: 'hold',
  // Walking the rundown from the keyboard is what makes the whole surface operable without a
  // mouse - and, since a Stream Deck is a keyboard emulator, what makes these verbs reachable
  // from one. Form controls keep their own arrows (`typingInto` covers input, textarea, select
  // and contenteditable), so a layer number still steps normally.
  arrowup: 'select-prev',
  arrowdown: 'select-next',
  escape: 'select-clear',
};
const KEY_MAP: Record<string, PlayoutVerb> = VERB_BY_KEY;

/** Ctrl (Cmd on a Mac) with a key: the rundown's clipboard. */
const MOD_MAP: Record<string, PlayoutVerb> = { c: 'copy', x: 'cut', v: 'paste' };

/** Text is selected on the page: Ctrl+C then copies that text, as it always did. */
function textSelected(): boolean {
  const sel = window.getSelection();
  return !!sel && !sel.isCollapsed && sel.toString().trim() !== '';
}

/** Verbs a held key fires once, not once per auto-repeat: each press means the opposite of the last. */
const NO_REPEAT = new Set<PlayoutVerb>(['take', 'retake', 'update', 'next', 'out', 'trigger-cue', 'pause-toggle', 'hold']);

export const VERB_KEYS: VerbKeys<PlayoutVerb> = {
  plain: KEY_MAP,
  ctrl: MOD_MAP,
  find: { plain: FIND_KEY, ctrl: 'k' },
  // Shift with Up or Down extends the selection; the cursor stays where it is.
  shifted: { 'select-prev': 'extend-prev', 'select-next': 'extend-next' },
  underMenu: new Set(['select-clear']),
  moves: new Set(['select-prev', 'select-next']),
  once: NO_REPEAT,
};

/** What each key does, for the list of keys. */
export const KEY_WORDS: Record<PlayoutVerb, string> = {
  take: 'Take, or take off', retake: verbWords('retake'), update: verbWords('update'), next: verbWords('next'), out: verbWords('out'),
  'select-prev': verbWords('select-prev'), 'select-next': verbWords('select-next'),
  pause: verbWords('pause'), resume: verbWords('resume'), 'pause-toggle': 'Pause or resume the clip', hold: 'Hold or resume a countdown',
  'folder-new': 'New folder', 'folder-toggle': 'Open or close the folder', 'all-out': verbWords('all-out'),
  'select-cue': verbWords('select-cue'), 'take-cue': verbWords('take-cue'), 'trigger-cue': verbWords('trigger-cue'),
  copy: 'Copy', cut: 'Cut', paste: 'Paste', 'select-clear': 'Clear the selection',
  'extend-prev': 'Select the cue above too', 'extend-next': 'Select the cue below too', find: 'Find in the rundown',
};

export const useMyKeys = () => useSyncExternalStore(myKeys.subscribe, myKeys.get);
/** The first key of an action as the page's buttons print it, or null without one. */
export function useKeyCap(action: KeyAction): string | null {
  const key = keysOf(useMyKeys().keys, action)[0];
  return key ? keyCaps(key).join('+').replace(/^Space$/, 'SPACE') : null;
}
/** The built-in keys that a cue can't have here: those that still act, and Find's and Delete's always, since a cue
 *  that had one would play elsewhere in place of them. */
export const keysOffCues = (free: ReadonlySet<string>): ReadonlySet<string> => new Set([...OPERATOR_KEYS].filter((key) => key === FIND_KEY || !free.has(key)));
/** A sentence about SPACE, with the key that Take has instead. */
export const inKeys = (text: string, take: string | null): string => text.replace(/\bSPACE\b/g, take ?? 'Take');

/** What a press means on the page itself, for the list of keys (home/KeysDialog.tsx), whose own window holds them. */
export function meaningOf(e: KeyboardEvent, shortcuts: Record<string, string>): KeyOwner<PlayoutVerb> {
  return keyOwner({ ...pressOf(e), handled: false, repeat: false }, { typing: false, dialog: false, menu: false, textSelected: false, stray: false, cues: shortcuts, mine: myKeys.get().table }, VERB_KEYS);
}

export function cueShortcutReserved(key: string): boolean {
  return reserved(key, VERB_KEYS);
}

/** The rundown's cue shortcuts, live: an assignment works the moment it is saved, here and on the
 *  hosted page (playout-workflow-simplification AC-11). The focus, modal, menu and view guards in
 *  `usePlayoutVerbKeys` are what keep a key from firing by accident, not a second press. */
export function useCueShortcutSet(cues: readonly Pick<ShowCue, 'id' | 'hotkey'>[]) {
  return useMemo(() => cueShortcutBindings(cues), [cues]);
}

/** An open popover that holds the rundown's keys as a menu does: a menu, or a small editor marked
 *  `data-holds-keys` (the legend chip's colour, #2302), so Delete and Ctrl+Z there never edit the
 *  rundown behind it. */
const HOLDS_KEYS = '[role="menu"], [data-holds-keys]';
const dialogOpen = (): boolean => !!document.querySelector('[aria-modal="true"]');

const pressOf = (e: KeyboardEvent): KeyPress => ({
  code: e.code, key: e.key, ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey, meta: e.metaKey, repeat: e.repeat, composing: e.isComposing,
  altGraph: e.getModifierState('AltGraph'), numLock: e.getModifierState('NumLock'), handled: e.defaultPrevented,
});

/** Who hears this press on the playout view (control/keyOwner.ts). Every listener of the view asks it. */
export function ownerOf(e: KeyboardEvent, shortcuts: Record<string, string>): KeyOwner<PlayoutVerb> {
  const typing = typingInto(e.target);
  // The page is looked through only for a press that nobody has yet.
  if (e.defaultPrevented || e.isComposing || typing) return null;
  return keyOwner(pressOf(e), { typing, dialog: dialogOpen(), menu: !!document.querySelector(HOLDS_KEYS), textSelected: (e.ctrlKey || e.metaKey) && textSelected(), stray: strayKey(e), cues: shortcuts, mine: myKeys.get().table }, VERB_KEYS);
}

/** What the surface on screen does with a press. The same for a key that the page heard and for a set one. */
type Hearer = (k: NonNullable<KeyOwner<PlayoutVerb>>, e: KeyboardEvent) => void;
const hearers = new Set<Hearer>();
/** Listens as long as `hear` is the surface's: to the page's keys on the window, and to the set ones from `hearFirst`. */
export function hearKeys(hear: Hearer, shortcuts: () => Record<string, string>): () => void {
  const onKeyDown = (e: KeyboardEvent) => {
    const k = ownerOf(e, shortcuts());
    if (k) hear(k, e);
  };
  hearers.add(hear);
  window.addEventListener('keydown', onKeyDown);
  return () => {
    hearers.delete(hear);
    window.removeEventListener('keydown', onKeyDown);
  };
}

/** A box that closed under its typing keeps the key (`holdKeysOfClosedBox`), while it guards. */
let closedBoxKeeps: ((e: KeyboardEvent) => boolean) | null = null;
/** The last thing done was a press of the pointer, not a Tab: what has the focus got it from a click. Focus that the
 *  page moves changes nothing, and `:focus-visible` would after any other key (home/useOperatorHere.ts). */
let pointed = true;
/** The set keys that are down. */
const taken = new Set<string>();

/**
 * THE KEYS THAT WERE SET (model/myKeys.ts), heard before anything on the page: no button in focus, board or hold of a
 * cue that asks gets one. The guard for a closed box comes first, so the two are one listener. It is there as long as
 * the window, from before every other, and reads at the press what is on screen.
 */
function hearFirst(e: KeyboardEvent): void {
  if (e.key === 'Tab') pointed = false;
  if (closedBoxKeeps?.(e)) return e.stopImmediatePropagation();
  const { table } = myKeys.get();
  if (!hearers.size || (!Object.keys(table.set).length && !table.free.has(' '))) return;
  const typing = typingInto(e.target);
  if (typing || e.defaultPrevented || e.isComposing) return;
  const p = pressOf(e), menu = () => !!document.querySelector(HOLDS_KEYS);
  const set = table.set[pressIdentities(p)[0]] ? setKeyOwner(p, { typing, dialog: dialogOpen(), menu: menu(), textSelected: false, stray: false, cues: {}, mine: table }, VERB_KEYS) : null;
  // A Space that means nothing presses only what was reached with Tab.
  const idle = !set && e.key === ' ' && table.free.has(' ') && !p.ctrl && !p.alt && !p.meta && (pointed || !document.activeElement || document.activeElement === document.body) && !dialogOpen() && !menu();
  if (!set && !idle) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  taken.add(e.code);
  if (set) for (const hear of [...hearers]) hear(set, e);
}
if (typeof window !== 'undefined') {
  window.addEventListener('keydown', hearFirst, true);
  // A browser may click at the release. Everybody still hears it: a hold ends by it.
  window.addEventListener('keyup', (e) => { if (taken.delete(e.code)) e.preventDefault(); }, true);
  window.addEventListener('blur', () => taken.clear());
  window.addEventListener('pointerdown', () => { pointed = true; }, true);
}

/** The box seen at a pressed point inside an area closed to edits. The browser passes such a press on to
 *  what is behind the area, so the areas are open for the moment of the question. */
function closedBoxAt(x: number, y: number): Element | null {
  const closed = [...document.querySelectorAll<HTMLElement>('[inert]')];
  for (const area of closed) area.inert = false;
  const at = closed.length ? document.elementFromPoint(x, y) : null;
  for (const area of closed) area.inert = true;
  return at?.closest('[inert]') && typingInto(at) ? at : null;
}

/** A box somebody writes in, or gives a key to: no list, slider, colour or file. */
const writtenIn = (el: Element): boolean =>
  el.matches('[role="textbox"]') || (typingInto(el) && !el.matches('select, [type="range"], [type="color"], [type="file"]'));
/** A box that goes away this soon after Enter, or a list after a choice in it, went because of it. */
const TAKES_AWAY_MS = 300;

/**
 * Who types in a box that closes to edits (`inert`: the account's session ran out, the cue became
 * read-only) or goes away (another page connected its field, removed its folder or its cue) is still
 * typing, and the browser takes the focus from the box. The next Space would take a graphic off or on air
 * (https://github.com/NoaCG/NoaCG-Studio/issues/4532, #4572, #4574), so the keys are held until its
 * person leaves: Escape, a press elsewhere, or another control.
 */
function holdKeysOfClosedBox(): () => void {
  /** The box typed in, until its person leaves it, and what it stands in. */
  let box: Element | null = null;
  let around: Element[] = [];
  /** The last thing they did takes the box away, if it goes: Escape, a press outside it, and for a moment
   *  Enter, or a choice in a list. */
  let leaving = false;
  let entered = 0;
  const enter = (into: Element | null) => {
    box = into;
    leaving = false;
    clearTimeout(entered);
    around = [];
    for (let el = into; el; el = el.parentElement) around.push(el);
  };
  /** Leaving, if the box goes within a moment. */
  const leaveForNow = () => {
    leaving = true;
    clearTimeout(entered);
    entered = window.setTimeout(() => (gone() ? enter(null) : (leaving = false)), TAKES_AWAY_MS);
  };
  /** Its area is closed to edits. The same change may have taken the box out of it. */
  const closed = () => !!around.find((el) => el.isConnected)?.closest('[inert]');
  const gone = () => !!box && !(box.isConnected && box.checkVisibility() && !box.matches(':disabled'));
  const lost = () => !!box && document.activeElement === document.body
    && (closed() || !gone() || !leaving);
  const on = <K extends keyof WindowEventMap>(type: K, listen: (e: WindowEventMap[K]) => void) => {
    window.addEventListener(type, listen, true);
    return () => window.removeEventListener(type, listen, true);
  };
  const off = [
    on('focusin', (e) => {
      if (isHolding(e.target)) return;
      enter(e.target instanceof Element && (typingInto(e.target) || writtenIn(e.target)) ? e.target : null);
    }),
    on('focusout', (e) => {
      // Another window in front, or the holding place itself: nobody left the box.
      const left = box;
      if (!left || e.target !== left || !document.hasFocus()) return;
      // Asked when the page has finished its change.
      queueMicrotask(() => {
        if (box !== left || document.activeElement === left) return;
        if ((closed() || gone()) && lost()) holdFocus();
        else enter(null);
      });
    }),
    on('pointerdown', (e) => {
      // A press may leave the focus in the box, as a Shift-click on a row does: it can still be typed in.
      enter(closedBoxAt(e.clientX, e.clientY) ?? (document.activeElement === box ? box : null));
      if (!box) releaseFocus();
      else leaving = !e.composedPath().includes(box);
    }),
    on('change', (e) => {
      if (box && e.target === box && !writtenIn(box)) leaveForNow();
    }),
  ];
  const keeps = closedBoxKeeps = (e: KeyboardEvent) => {
    if (box && e.target === box) {
      clearTimeout(entered);
      // A key that belongs to a composed word is typing. Safari gives the last one away only by its code.
      leaving = !e.isComposing && e.keyCode !== 229 && (e.key === 'Escape' || (e.key === 'Enter' && box instanceof HTMLInputElement));
      // Enter sends a dialog, which may close when the answer comes.
      if (leaving && e.key === 'Enter' && !box.matches('[role="dialog"] input')) leaveForNow();
      // A slider may take its arrows without a change event.
      if (box.matches('[type="range"]') && e.key.startsWith('Arrow')) leaveForNow();
    }
    if (e.key === 'Tab' || !(isHolding(e.target) || lost())) return false;
    if (e.key === 'Escape') {
      enter(null);
      releaseFocus();
    } else if (lost()) holdFocus();
    return true;
  };
  return () => {
    if (closedBoxKeeps === keeps) closedBoxKeeps = null;
    off.forEach((stop) => stop());
    enter(null);
    releaseFocus();
  };
}

/**
 * Bind the verb keys while the playout surface is the one ON SCREEN. Never while typing - the
 * cue title and the fields live on these same surfaces, and SPACE inside a name must stay a
 * space.
 *
 * `enabled` exists because "mounted" was the wrong condition, and the difference put a graphic
 * on air by accident. The production page's SHELL renders on the Data and Audience workspaces
 * too, with the playout column hidden behind them rather than unmounted (which is right - see
 * ProductionPage, unmounting restarts every live graphic). So the keys stayed bound on a screen
 * with no monitors on it: standing on the Data tab with focus anywhere but an input, SPACE ran
 * Take and a cue went to air with nothing visible saying so. Measured 2026-08-21 - three rows
 * on the wire and the chip reading "on air" - and it is the concrete hazard behind the owner's
 * read of these workspaces the same day: "the buttons that we have and the side pages we have
 * feel a bit dangerous to swap between."
 *
 * A verb acts on what the operator can SEE. When they cannot see PROGRAM, the keys are not
 * theirs to press.
 */
export function usePlayoutVerbKeys(onKey: (verb: PlayoutVerb, press: VerbPress) => void, enabled = true, shortcuts: Record<string, string> = {}): void {
  useEffect(() => (enabled ? holdKeysOfClosedBox() : undefined), [enabled]);
  // A moment held after an Unpin ends with the surface: it never reaches the next one.
  useEffect(() => (enabled ? releasePlaces : undefined), [enabled]);
  // With the page's own redraw, never after it: a key between the two would act on the row drawn before (#5014).
  useLayoutEffect(() => {
    if (!enabled) return;
    return hearKeys((k, e) => {
      if (k.owner === 'edit' || k.owner === 'turn') return;
      // A free Space that came this far is the button's that Tab reached.
      if (k.owner === 'free' && e.key === ' ') return;
      e.preventDefault();
      if (k.owner === 'free') return;
      if (k.owner === 'swallow' || !k.act) return;
      if (k.owner === 'verb') onKey(k.verb, { repeat: e.repeat, at: e.timeStamp });
      else if (k.owner === 'cue') onKey('trigger-cue', { repeat: false, cue: k.cue, at: e.timeStamp });
      else onKey('find', { repeat: false });
    }, () => shortcuts);
  }, [onKey, enabled, shortcuts]);
}

/** The Update press of a box being typed in (control/keyOwner.ts `updatesBox`). */
export const updatesFromBox = (e: KeyboardEvent): boolean => updatesBox(pressOf(e), { dialog: dialogOpen() });

export type RundownEditKey = 'delete' | 'undo' | 'redo';
/** Local authoring keys, separate from live verbs and hardware/exported controllers. */
export function useRundownEditKeys(onKey: (key: RundownEditKey) => boolean, enabled: boolean, shortcuts: Record<string, string> = {}): void {
  useEffect(() => {
    if (!enabled) return;
    return hearKeys((k, e) => { if (k.owner === 'edit' && onKey(k.edit)) e.preventDefault(); }, () => shortcuts);
  }, [onKey, enabled, shortcuts]);
}

/**
 * Walk a rundown by one step and reveal the row. Shared for the same reason the map is: the two
 * React surfaces disagreed about what Up does from nothing selected, which is the one case an
 * operator meets first.
 */
export function stepSelection<T extends { id: string }>(
  cues: T[],
  selectedId: string | null,
  step: 1 | -1,
): T | null {
  if (!cues.length) return null;
  const at = cues.findIndex((c) => c.id === (selectedId ?? ''));
  // From nothing selected, Down lands on the first cue and Up on the last.
  const next = at < 0 ? (step > 0 ? 0 : cues.length - 1) : Math.min(cues.length - 1, Math.max(0, at + step));
  return cues[next] ?? null;
}

/** Scroll a rundown row into view after the keys moved the selection there. */
export function revealCue(testId: string): void {
  document.querySelector(`[data-testid="${testId}"]`)?.scrollIntoView({ block: 'nearest' });
}

// ── THE TWO SPACE MODES (docs/PLAYOUT_DASHBOARD.md §2f; owner, 2026-09-10). ──
//
// The decision and the words live one layer down, in `control/spaceMode.ts`, because the
// exported controller is generated there and serialises the same faces into its vanilla JS.
// This module is where the two React surfaces reach them, beside the keymap they belong to.

export { spaceAction, type SpaceAction, type SpaceMode };

/** The TAKE button's face for an action: the shared words, plus this stylesheet's class. */
export function takeFace(action: SpaceAction): { text: string; title: string; className: string } {
  const cls =
    action === 'take-off' ? 'pd-verb pd-verb-take pd-verb-live'
    : action === 'preview' ? 'pd-verb pd-verb-take pd-verb-preview'
    : 'pd-verb pd-verb-take';
  return { ...SPACE_FACES[action], className: cls };
}

/**
 * The operator's mode: a device-level preference (`model/prefs.ts`), read when the page opens
 * and written back on change. Deliberately NOT followed live across tabs: a mode arriving from
 * another tab would move the PREVIEW under an operator mid-show without any press of theirs,
 * and the only safe moment to re-seed what is on PREVIEW is the click on this page's own box.
 * Another open tab picks the new habit up when it next loads.
 */
export function useSpaceMode(): [SpaceMode, (mode: SpaceMode) => void] {
  const [mode, setModeState] = useState<SpaceMode>(() => asSpaceMode(loadPrefs().spaceMode));
  const setMode = useCallback((next: SpaceMode) => {
    savePrefs({ spaceMode: next });
    setModeState(next);
  }, []);
  return [mode, setMode];
}
