import { useCallback, useEffect, useRef } from 'react';
import { useTemplateStore } from '../store/templateStore';
import { bareKeyHeld } from './home/strayPress';

// Who owns a keystroke, in ONE place: a typing field, a modal surface, or the editor's own
// shortcuts. Every surface asks the same question here and gets the same answer, so there is
// nothing to order between listeners and nothing to leak.

/** The activatable controls Space belongs to — Space is the button key, and taking it would
 *  make the editor unusable without a mouse. Enter is not a substitute: a keyboard user reaches
 *  for Space on a focused button, and silence there reads as a broken control. */
const ACTIVATABLE = 'button, [role="button"], a[href], summary';

/** Fields that eat every key while focused: Space types a space, Delete deletes a character. */
const TYPING = 'input, textarea, select, [contenteditable="true"], .monaco-editor';

const focusIn = (sel: string, el: Element | null = document.activeElement) =>
  el instanceof HTMLElement && !!el.closest(sel);

/** True while the caret is in a text field, a select, or the code editor. */
export const typingFocus = (target?: EventTarget | null) =>
  focusIn(TYPING, target instanceof HTMLElement ? target : document.activeElement);

/** True while a modal surface is mounted. */
export const modalOpen = () => useTemplateStore.getState().modalCount > 0;

/**
 * Does a global editor shortcut get to act at all? False while a modal is up (a keystroke aimed
 * at a dialog must never edit the document behind it) or while the user is typing.
 */
export function editorShortcutsLive(target?: EventTarget | null): boolean {
  return !modalOpen() && !typingFocus(target);
}

/** True while focus sits on something Space/Enter would activate. */
export const activatableFocus = () => focusIn(ACTIVATABLE);

/**
 * True for a quick Space meant for a button that its own press just took off the page (an Unpin,
 * home/strayPress.ts): the focus fell to the bare page, where Space is Take. A surface that acts on
 * Space there asks this on every keydown, auto-repeat included, and does nothing with a stray one.
 */
export const strayKey = (e: KeyboardEvent): boolean =>
  e.key === ' '
  && (!document.activeElement || document.activeElement === document.body)
  && bareKeyHeld(e.timeStamp);

/**
 * Every modal surface calls this. Counted rather than flagged so stacked modals close correctly,
 * and so unmounting can never leave the gate stuck open — which a hand-set flag eventually does.
 *
 * `open` is REQUIRED for a surface that stays mounted and returns null when closed (the wizard
 * and the sign-in dialog both do). Keying the gate on mount alone would hold it down for the
 * whole session and silently disable every editor shortcut in the app.
 */
export function useModalGate(open = true): void {
  const push = useTemplateStore((s) => s.pushModal);
  const pop = useTemplateStore((s) => s.popModal);
  useEffect(() => {
    if (!open) return;
    push();
    return pop;
  }, [open, push, pop]);
}

/** The surfaces that close on Escape, in the order they opened. */
const escapeOwners: object[] = [];

/**
 * Escape belongs to the surface opened LAST. Settings opened from the wizard's header and the
 * wizard both listen on `window`, so each asks this before acting and only the top one does: one
 * press closes Settings and leaves the wizard on its step. Pass `open` for a surface that stays
 * mounted while closed, as with `useModalGate`.
 */
export function useEscapeTurn(open = true): () => boolean {
  const token = useRef({}).current;
  useEffect(() => {
    if (!open) return;
    escapeOwners.push(token);
    return () => {
      const i = escapeOwners.lastIndexOf(token);
      if (i >= 0) escapeOwners.splice(i, 1);
    };
  }, [open, token]);
  return useCallback(() => escapeOwners[escapeOwners.length - 1] === token, [token]);
}
