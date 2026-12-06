// WHEN A CHOICE'S ON-AIR MARK CAN BE TRUSTED (#2849).
//
// A choice's buttons all stay pressable, and the graphic's machine-state answer names the ones its
// field shows (`showing`, controlModel `isShowing`). A marked button sends nothing when pressed
// again. That answer lags whatever this page sends, so a mark read between a send and the answer
// after it can name an option that is no longer on air, and swallowing a press on it would leave
// the operator without the press back. So a graphic this page has sent anything (a press, an
// Update, a Take, new data) is WAITING: none of its options is marked, and every press goes,
// until the send has left and the graphic has answered since. A graphic answers only when its
// state changes, so a send that changes nothing gets no answer: the wait also ends `waitMs` after
// the last send left. Only this page's own sends start a wait, never data arriving from
// elsewhere, which would keep a graphic whose clock ticks unmarked for good.
//
// Plain and Node-testable: the timers are injected, the waiting graphics are a store part.

import { storePart, type StorePart } from './storePart.ts';

export interface MarkWaitIo {
  setTimeout: (run: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
}

export interface MarkWaits {
  /** The graphics whose marks wait for an answer. */
  part: StorePart<ReadonlySet<string>>;
  /** Whether a graphic's last answer can be trusted for its marks. */
  fresh: (graphic: string) => boolean;
  /** This page is sending these graphics something. */
  sent: (graphics: readonly string[]) => void;
  /** A send left (-1) or started (+1): the wait outlasts every send still on its way. */
  sending: (delta: 1 | -1) => void;
  /** The graphic answered. */
  answered: (graphic: string) => void;
  dispose: () => void;
}

export const MARK_WAIT_MS = 1500;

export function createMarkWaits(io: MarkWaitIo, waitMs = MARK_WAIT_MS): MarkWaits {
  const part = storePart<ReadonlySet<string>>(new Set());
  const timers = new Map<string, unknown>();
  let inFlight = 0;
  const end = (graphic: string) => {
    if (inFlight > 0) return;
    io.clearTimeout(timers.get(graphic));
    timers.delete(graphic);
    part.set((s) => {
      if (!s.has(graphic)) return s;
      const next = new Set(s);
      next.delete(graphic);
      return next;
    });
  };
  const arm = (graphic: string) => {
    io.clearTimeout(timers.get(graphic));
    timers.set(graphic, io.setTimeout(() => end(graphic), waitMs));
  };
  return {
    part,
    fresh: (graphic) => !part.get().has(graphic),
    sent: (graphics) => {
      if (graphics.length === 0) return;
      part.set((s) => (graphics.every((g) => s.has(g)) ? s : new Set([...s, ...graphics])));
      for (const graphic of graphics) arm(graphic);
    },
    sending: (delta) => {
      inFlight = Math.max(0, inFlight + delta);
      // The last send left: each waiting graphic's answer or timeout counts from now.
      if (inFlight === 0) for (const graphic of part.get()) arm(graphic);
    },
    answered: end,
    dispose: () => {
      for (const handle of timers.values()) io.clearTimeout(handle);
      timers.clear();
    },
  };
}
