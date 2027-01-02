import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { pressesFocused } from '../../control/keyOwner';
import { createHold, HOLD_MS } from '../../control/phonePresses';
import { createOwnClick } from './ownClick';
import './useAskHold.css';

const IO = { now: () => Date.now(), setTimeout: (run: () => void, ms: number) => window.setTimeout(run, ms), clearTimeout: (timer: unknown) => window.clearTimeout(timer as number) };

/** Sent to a button that was held for its second. One that handles it (`preventDefault`) is not clicked. */
export const HELD_EVENT = 'noacg-held';

interface Held {
  /** The finger, or the key. */
  by: number | string;
  key: string;
  el: HTMLElement | null;
  full: () => void;
  short: (() => void) | null;
}

const takesOf = (at: EventTarget | null) => (at instanceof Element ? at.closest<HTMLElement>('[data-takes]') : null);
const usable = (el: HTMLElement) => el.isConnected && !(el as HTMLButtonElement).disabled && !el.closest('[inert]') && el.checkVisibility();
const onBoard = (el: HTMLElement) => el.dataset.boardButton !== undefined;

/** The cues that ask, and the key of a Take of one as things stand: undefined for one that does not ask. */
export interface Asking {
  ids: readonly string[];
  key: (cueId: string) => string | undefined;
}

/**
 * THE HOLD OF A CUE THAT ASKS FIRST (docs/work-specs/dashboard-pages/new-button-rules.md A2), for the whole page.
 * A button whose press takes a cue carries `data-takes` with the cue's id. Down for a second on such a
 * button of a cue that asks, the button is pressed, and the release after it does nothing. A shorter press
 * is the button's own click, which the gate (control/askFirst.ts) answers with its line. A key starts its
 * hold from the gate.
 *
 * `run`: does a press that was held. `changed`: it changed meanwhile, so nothing is sent.
 */
export function useAskHold(asking: RefObject<Asking>, run: (key: string, press: () => void) => void, changed: () => void) {
  const now = useRef({ asking: asking.current, run, changed });
  const style = useRef<HTMLStyleElement | null>(null);
  useLayoutEffect(() => {
    const css = asking.current.ids.map((id) => {
      const at = `[data-takes="${CSS.escape(id)}"]`;
      return `${at}:not([data-board-button])::before,${at}[data-board-button]>span:first-child::before{content:'Hold: '}${at}{touch-action:none;-webkit-touch-callout:none;user-select:none;-webkit-user-select:none}`;
    }).join('');
    now.current = { asking: asking.current, run, changed };
    if (!css && !style.current) return;
    style.current ??= document.head.appendChild(document.createElement('style'));
    if (style.current.textContent !== css) style.current.textContent = css;
  });
  useLayoutEffect(() => () => { style.current?.remove(); style.current = null; }, []);

  const [page] = useState(() => {
    let held: Held | null = null;
    /** The release after a full hold is still to come, and its click is not a press. */
    let spent = false;
    const release = createOwnClick(() => { spent = false; });
    const mark = (on: boolean) => {
      if (!held) return;
      const all = held.el ? [held.el] : [...document.querySelectorAll<HTMLElement>('[data-takes]')].filter((el) => now.current.asking.key(el.dataset.takes!) === held!.key);
      for (const el of all) el.toggleAttribute('data-holding', on);
      if (!on) for (const el of document.querySelectorAll('[data-holding]')) el.removeAttribute('data-holding');
    };
    const timer = createHold(IO, () => {
      const was = held;
      end();
      if (was) was.full();
    });
    const end = () => {
      timer.up();
      mark(false);
      held = null;
    };
    const start = (next: Held) => {
      end();
      held = next;
      mark(true);
      timer.down();
    };
    const button = (el: HTMLElement, by: number | string) => {
      const id = el.dataset.takes!;
      const key = now.current.asking.key(id);
      if (key === undefined || !usable(el)) return false;
      start({
        by, key, el, short: null,
        full: () => {
          if (typeof by === 'number') spent = true;
          // The button turned or went meanwhile: as any press of a button that changed, it sends nothing.
          if (!usable(el) || el.dataset.takes !== id || now.current.asking.key(id) !== key) return now.current.changed();
          now.current.run(key, () => { if (el.dispatchEvent(new CustomEvent(HELD_EVENT, { bubbles: true, cancelable: true, detail: by }))) el.click(); });
        },
      });
      return true;
    };
    return { start, end, button, held: () => held, spent: () => spent, released: release.heard, clear: () => { release.over(); spent = false; } };
  });

  useEffect(() => {
    const down = (e: PointerEvent) => {
      page.clear();
      if (!e.isPrimary || e.button !== 0) return;
      const el = takesOf(e.target);
      if (el) page.button(el, e.pointerId);
    };
    const move = (e: PointerEvent) => {
      const held = page.held();
      if (held?.el && held.by === e.pointerId && takesOf(document.elementFromPoint(e.clientX, e.clientY)) !== held.el) page.end();
    };
    const up = (e: PointerEvent) => {
      if (page.held()?.by === e.pointerId) page.end();
      // A release off the button brings no click, and must not cost the next one.
      if (page.spent()) page.released();
    };
    const click = (e: MouseEvent) => {
      // `detail` 0: a key's click, or a screen reader's.
      if (!e.isTrusted || !page.spent() || e.detail === 0) return;
      page.clear();
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    const keyDown = (e: KeyboardEvent) => {
      const el = takesOf(e.target);
      if (!el || !pressesFocused(e, onBoard(el))) return;
      // The board hears its own keys (useBoardPresses.ts).
      if (e.repeat) { if (page.held()?.el === el && !onBoard(el)) e.preventDefault(); return; }
      if (page.button(el, e.code) && !onBoard(el)) e.preventDefault();
    };
    const keyUp = (e: KeyboardEvent) => {
      const held = page.held();
      if (held?.by !== e.code) return;
      page.end();
      if (held.short) held.short();
      else if (held.el && !onBoard(held.el) && usable(held.el)) held.el.click();
    };
    const away = () => page.end();
    const hidden = () => { if (document.visibilityState === 'hidden') page.end(); };
    const menu = (e: Event) => { if (page.held() || page.spent()) e.preventDefault(); };
    const on: [EventTarget, string, EventListener][] = [
      [window, 'pointerdown', down as EventListener], [window, 'pointermove', move as EventListener], [window, 'pointerup', up as EventListener], [window, 'pointercancel', up as EventListener],
      [window, 'click', click as EventListener], [window, 'keydown', keyDown as EventListener], [window, 'keyup', keyUp as EventListener],
      [window, 'blur', away], [window, 'contextmenu', menu], [document, 'visibilitychange', hidden],
    ];
    document.documentElement.style.setProperty('--ask-hold-ms', `${HOLD_MS}ms`);
    for (const [at, type, listen] of on) at.addEventListener(type, listen, true);
    return () => {
      for (const [at, type, listen] of on) at.removeEventListener(type, listen, true);
      page.end();
    };
  }, [page]);

  return {
    /** The key of the event being handled starts to count. */
    key: (key: string, full: () => void, short: () => void): boolean => {
      const e = window.event;
      if (!(e instanceof KeyboardEvent) || e.type !== 'keydown') return false;
      page.start({ by: e.code, key, el: null, full, short });
      return true;
    },
    /** A page turn, Arrange, or an Out: nothing of a hold goes on. */
    end: page.end,
  };
}
