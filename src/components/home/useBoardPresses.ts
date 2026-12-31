import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import { createButtonPresses, type ButtonFacts, type ButtonPressIo, type ButtonState } from '../../control/buttonPress';
import { createDockPresses, type DockMark } from '../../control/dockPress';

/** A click this soon after a finger, the mouse or a key is that one's own, and has been judged. */
const OWN_CLICK_MS = 500;
const TIMERS = { now: () => Date.now(), setTimeout: (run: () => void, ms: number) => window.setTimeout(run, ms), clearTimeout: (t: unknown) => window.clearTimeout(t as number) };

const buttonOf = (at: Element | null): string | null => at?.closest<HTMLElement>('[data-board-button]')?.dataset.boardButton ?? null;
const letGo = () => {
  const on = document.activeElement;
  if (on instanceof HTMLElement && buttonOf(on)) on.blur();
};

export interface BoardPresses {
  /** What the presses came to, by cue id. */
  marks: ReadonlyMap<string, DockMark>;
  /** This cue's Take that was not confirmed was ended by an Out (control/takesOut.ts). */
  over: (cueId: string) => void;
  /** The page of buttons turned, or Arrange opened: a finger that is down then sends nothing. */
  cancel: () => void;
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
export function useBoardPresses({ drawn, facts, ask, send, note, cueOf }: {
  /** The state of every cue that has a button on any page, as this render draws it. */
  drawn: ReadonlyMap<string, ButtonState>;
  /** The newest facts, not those of the drawing. */
  facts: (cueId: string) => ButtonFacts;
  ask: ButtonPressIo['ask'];
  send: ButtonPressIo['send'];
  note: (text: string) => void;
  /** The cue a button points at. */
  cueOf: (button: string) => string | null;
}): BoardPresses {
  const page = useRef({ facts, ask, send, note, cueOf });
  page.current = { facts, ask, send, note, cueOf };
  const [{ dock, presses }] = useState(() => {
    const dock = createDockPresses(TIMERS);
    const presses = createButtonPresses({
      now: () => performance.now(),
      dock,
      facts: (cueId) => page.current.facts(cueId),
      ask: (cueId, at) => page.current.ask(cueId, at),
      send: (cueId, action, answered) => page.current.send(cueId, action, answered),
      note: (text) => page.current.note(text),
    });
    return { dock, presses };
  });
  useEffect(() => () => dock.dispose(), [dock]);
  const marks = useSyncExternalStore(dock.subscribe, dock.get);
  // After every drawing, and as it is painted: the time that a turned button is judged by.
  useLayoutEffect(() => presses.drew([...drawn].map(([cueId, state]) => [cueId, state.offer] as const)));
  useEffect(() => {
    dock.reconcile((cueId) => {
      const f = page.current.facts(cueId);
      return f.graphic === null ? null : f.heardUp === cueId;
    });
  });

  /** When the last finger, mouse button or key of a press went down or up, and the fingers still down. */
  const last = useRef(-Infinity);
  const fingers = useRef(new Set<number>());
  /** Enter or Space, down on a button of the board. */
  const heldKey = useRef<string | null>(null);
  useEffect(() => {
    const up = (e: globalThis.PointerEvent) => {
      last.current = performance.now();
      if (!fingers.current.delete(e.pointerId)) return;
      presses.up(buttonOf(document.elementFromPoint(e.clientX, e.clientY)), e.pointerId);
      // Space is TAKE's again, also when it came up off the button and no click follows.
      window.setTimeout(letGo);
    };
    const lost = (e: globalThis.PointerEvent) => {
      last.current = performance.now();
      if (fingers.current.delete(e.pointerId)) presses.up(null, e.pointerId);
    };
    const key = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      last.current = performance.now();
      if (e.type !== 'keyup' || heldKey.current !== e.key) return;
      heldKey.current = null;
      // The browser's own click of Space comes as the key is up.
      e.preventDefault();
      presses.up(buttonOf(document.activeElement), e.key);
    };
    const away = () => {
      fingers.current.clear();
      heldKey.current = null;
      presses.cancel();
    };
    const hidden = () => document.visibilityState === 'hidden' && away();
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', lost, true);
    window.addEventListener('keydown', key, true);
    window.addEventListener('keyup', key, true);
    window.addEventListener('blur', away);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', lost, true);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('keyup', key, true);
      window.removeEventListener('blur', away);
      document.removeEventListener('visibilitychange', hidden);
      away();
    };
  }, [presses]);

  const press = (e: { target: EventTarget }, run: (button: string, cueId: string) => void) => {
    const button = buttonOf(e.target as Element);
    const cueId = button && page.current.cueOf(button);
    if (button && cueId) run(button, cueId);
  };
  return {
    marks,
    over: dock.over,
    cancel: () => {
      fingers.current.clear();
      presses.cancel();
    },
    onPointerDown(e) {
      if (e.button !== 0) return;
      press(e, (button, cueId) => {
        last.current = performance.now();
        fingers.current.add(e.pointerId);
        presses.down(button, cueId, e.timeStamp, e.pointerId);
      });
    },
    onKeyDown(e) {
      if ((e.key !== 'Enter' && e.key !== ' ') || e.ctrlKey || e.metaKey || e.altKey) return;
      press(e, (button, cueId) => {
        // Its click would come at once, before the key is up.
        e.preventDefault();
        if (e.repeat) return;
        heldKey.current = e.key;
        presses.down(button, cueId, e.timeStamp, e.key);
      });
    },
    onClick(e) {
      const own = fingers.current.size > 0 || performance.now() - last.current < OWN_CLICK_MS;
      if (own) return letGo();
      // No finger, mouse or key made it: a screen reader did.
      press(e, (button, cueId) => presses.click(button, cueId, e.timeStamp));
    },
  };
}
