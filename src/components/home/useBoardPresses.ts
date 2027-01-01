import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import { createButtonPresses, heardOn, type ButtonFacts, type ButtonPressIo, type ButtonState } from '../../control/buttonPress';
import { createDockPresses, type DockMark } from '../../control/dockPress';
import { HELD_EVENT } from './useAskHold';
import { pressesFocused } from '../../control/keyOwner';
import { createQuickPresses, type QuickPart, type QuickPresses } from '../../control/quickPress';

/** A click this soon after a finger, the mouse or a key is that one's own, and has been judged. */
const OWN_CLICK_MS = 500;
/** A finger that came up this near to where it went down did not slide off its button. */
const STAYED_PX = 12;
const TIMERS = { now: () => Date.now(), setTimeout: (run: () => void, ms: number) => window.setTimeout(run, ms), clearTimeout: (t: unknown) => window.clearTimeout(t as number) };

const buttonOf = (at: Element | null): string | null => at?.closest<HTMLElement>('[data-board-button]')?.dataset.boardButton ?? null;
const letGo = () => {
  const on = document.activeElement;
  if (on instanceof HTMLElement && buttonOf(on)) on.blur();
};

export interface BoardPresses {
  /** What the presses came to, by cue id. */
  marks: ReadonlyMap<string, DockMark>;
  /** The same for a graphic's own controls, which each button reads for itself. */
  quickMarks: QuickPresses['marks'];
  /** This cue's Take that was not confirmed was ended by an Out (control/takesOut.ts). */
  over: (cueId: string) => void;
  /** The page of buttons turned, or Arrange opened: a finger that is down then sends nothing. */
  cancel: () => void;
  /** A finger is down on a cue that goes to PREVIEW. */
  picking: () => boolean;
  onPointerDown: (e: PointerEvent) => void;
  onKeyDown: (e: KeyboardEvent) => void;
  onClick: (e: MouseEvent) => void;
}

/**
 * THE FINGERS OF THE BOARD (docs/work-specs/dashboard-pages/board-rules.md B4): what a press does is
 * control/buttonPress.ts, and this tells it what went down and up, where, and what was drawn when.
 *
 * The end of a press is heard on the window, not on the button: a button that is taken away under a
 * finger would never hear it, and every later press on the board would do nothing.
 */
export function useBoardPresses({ drawn, facts, ask, send, note, cueOf, quickOf, heldBack, missed }: {
  /** The state of every cue that has a button on any page, as this render draws it. */
  drawn: ReadonlyMap<string, ButtonState>;
  /** The newest facts, not those of the drawing. */
  facts: (cueId: string) => ButtonFacts;
  ask: ButtonPressIo['ask'];
  send: ButtonPressIo['send'];
  note: (text: string) => void;
  /** The cue a button points at. */
  cueOf: (button: string) => string | null;
  /** A part that is a graphic's own control, a list, a verb, or a cue that goes to PREVIEW; or null. */
  quickOf: (button: string) => QuickPart | null;
  /** Why a press of a cue made then does nothing: what a press does here just changed on another screen. */
  heldBack: (button: string, at: number) => string | null;
  /** A press that was, or may have been, to put something on PREVIEW did nothing. */
  missed: () => void;
}): BoardPresses {
  const page = useRef({ facts, ask, send, note, cueOf, quickOf, heldBack, missed });
  page.current = { facts, ask, send, note, cueOf, quickOf, heldBack, missed };
  const [{ dock, presses, quick }] = useState(() => {
    const dock = createDockPresses(TIMERS);
    const presses = createButtonPresses({
      now: () => performance.now(),
      dock,
      facts: (cueId) => page.current.facts(cueId),
      ask: (cueId, at) => page.current.ask(cueId, at),
      send: (cueId, action, answered) => page.current.send(cueId, action, answered),
      note: (text) => page.current.note(text),
    });
    // Not for a finger that is on a cue: the two kinds hold their presses apart (quick-rules.md Q3).
    const quick = createQuickPresses({ ...TIMERS, now: () => performance.now(), part: (id) => page.current.quickOf(id), note: (text) => page.current.note(text), missed: () => page.current.missed() });
    return { dock, presses, quick };
  });
  useEffect(() => {
    quick.start();
    return () => { dock.dispose(); quick.dispose(); };
  }, [dock, quick]);
  const marks = useSyncExternalStore(dock.subscribe, dock.get);
  // After every drawing, and as it is painted: the time that a turned button is judged by.
  useLayoutEffect(() => presses.drew([...drawn].map(([cueId, state]) => [cueId, state.offer] as const)));
  useEffect(() => {
    dock.reconcile((cueId) => heardOn(page.current.facts(cueId)));
  });

  /** When the last finger, mouse button or key of a press went down or up, and the fingers still down. */
  const last = useRef(-Infinity);
  const fingers = useRef(new Map<number, { x: number; y: number }>());
  /** Enter and Space, while down on a button of the board. */
  const heldKeys = useRef(new Set<string>());
  useEffect(() => {
    const up = (e: globalThis.PointerEvent) => {
      last.current = performance.now();
      const from = fingers.current.get(e.pointerId);
      if (!from) return;
      fingers.current.delete(e.pointerId);
      const at = buttonOf(document.elementFromPoint(e.clientX, e.clientY));
      presses.up(at, e.pointerId);
      quick.up(at, e.pointerId, Math.hypot(e.clientX - from.x, e.clientY - from.y) < STAYED_PX);
      // Space is TAKE's again, also when it came up off the button and no click follows.
      window.setTimeout(letGo);
    };
    const lost = (e: globalThis.PointerEvent) => {
      if (e.type !== 'pointermove') last.current = performance.now();
      if (fingers.current.delete(e.pointerId)) { presses.up(null, e.pointerId); quick.up(null, e.pointerId); }
    };
    /** A mouse whose up was never heard, as after the menu of a right click: it is up. */
    const moved = (e: globalThis.PointerEvent) => { if (e.pointerType === 'mouse' && e.buttons === 0) lost(e); };
    const key = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      last.current = performance.now();
      if (e.type !== 'keyup' || !heldKeys.current.delete(e.key)) return;
      // The browser's own click of Space comes as the key is up.
      e.preventDefault();
      presses.up(buttonOf(document.activeElement), e.key);
      quick.up(buttonOf(document.activeElement), e.key, true);
    };
    const away = () => {
      fingers.current.clear();
      heldKeys.current.clear();
      presses.cancel();
      quick.cancel();
    };
    const hidden = () => document.visibilityState === 'hidden' && away();
    /** A cue that asks first was held for its second (./useAskHold.ts): the press ends here, still down. */
    const full = (e: Event) => {
      const at = buttonOf(e.target as Element);
      const by = (e as CustomEvent<number | string>).detail;
      if (!at) return;
      e.preventDefault();
      last.current = performance.now();
      const key = by === 'Space' ? ' ' : 'Enter';
      if (!(typeof by === 'number' ? fingers.current.delete(by) : heldKeys.current.delete(key))) return;
      presses.up(at, typeof by === 'number' ? by : key);
      quick.up(at, typeof by === 'number' ? by : key);
    };
    window.addEventListener(HELD_EVENT, full);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', lost, true);
    window.addEventListener('pointermove', moved, true);
    window.addEventListener('keydown', key, true);
    window.addEventListener('keyup', key, true);
    window.addEventListener('blur', away);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener(HELD_EVENT, full);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', lost, true);
      window.removeEventListener('pointermove', moved, true);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('keyup', key, true);
      window.removeEventListener('blur', away);
      document.removeEventListener('visibilitychange', hidden);
      away();
    };
  }, [presses, quick]);

  /** `cueId` null: the part is a graphic's own control. */
  const press = (e: { target: EventTarget; timeStamp: number }, run: (button: string, cueId: string | null) => void) => {
    const button = buttonOf(e.target as Element);
    if (!button) return;
    const why = page.current.heldBack(button, e.timeStamp);
    if (why) {
      if (page.current.cueOf(button) || page.current.quickOf(button)?.picks) page.current.missed();
      return page.current.note(why);
    }
    const cueId = page.current.cueOf(button);
    if (cueId || page.current.quickOf(button)) run(button, cueId);
  };
  const down = (button: string, cueId: string | null, at: number, by: number | string) => (cueId ? presses.down(button, cueId, at, by) : quick.down(button, at, by));
  return {
    marks,
    quickMarks: quick.marks,
    over: dock.over,
    cancel: () => {
      fingers.current.clear();
      presses.cancel();
      quick.cancel();
    },
    picking: quick.picking,
    onPointerDown(e) {
      if (e.button !== 0) return;
      press(e, (button, cueId) => {
        last.current = performance.now();
        fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        down(button, cueId, e.timeStamp, e.pointerId);
      });
    },
    onKeyDown(e) {
      if (!pressesFocused(e, true)) return;
      press(e, (button, cueId) => {
        // Its click would come at once, before the key is up.
        e.preventDefault();
        if (e.repeat) return;
        heldKeys.current.add(e.key);
        down(button, cueId, e.timeStamp, e.key);
      });
    },
    onClick(e) {
      const own = fingers.current.size > 0 || performance.now() - last.current < OWN_CLICK_MS;
      if (own) return letGo();
      // No finger, mouse or key made it: a screen reader did.
      press(e, (button, cueId) => (cueId ? presses.click(button, cueId, e.timeStamp) : quick.click(button, e.timeStamp)));
    },
  };
}
