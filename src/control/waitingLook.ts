// WHICH GRAPHICS WAIT FOR A BROKEN CELL, for a page that reads no source: the phone page
// (docs/work-specs/type-on-graphic/spec.md Part 6, rules 13 and 16; #5086). It asks the server what the last
// reader said, one question at a time, and only while the page is on the screen and online.
//
// Plain functions and timers through `io`: scripts/waiting-look.test.mjs runs it in Node.

import { storePart, type StorePart } from './storePart.ts';
import type { WaitingGraphic } from './wholeGraphic.ts';

/** By source: its graphics that wait. */
export type WaitingBySource = Record<string, WaitingGraphic[]>;

export const LOOK_MS = 10_000;
const SLOWEST_MS = 60_000;

export interface WaitingLookIo {
  ask: (signal: AbortSignal) => Promise<WaitingBySource>;
  /** On the screen and online. */
  awake: () => boolean;
  now: () => number;
  setTimeout: (run: () => void, ms: number) => unknown;
  clearTimeout: (timer: unknown) => void;
  /** An answer came. */
  heard: () => void;
}

export interface WaitingLook {
  /** `old`: last heard, since the newest question has no answer. */
  state: StorePart<{ waiting: WaitingBySource; old: boolean }>;
  /** Ask now: as the page opens, comes back or has pressed. */
  look: () => void;
  /** The page is gone, or `look` starts it anew. */
  stop: () => void;
}

export function createWaitingLook(io: WaitingLookIo): WaitingLook {
  const state = storePart<{ waiting: WaitingBySource; old: boolean }>({ waiting: {}, old: false });
  let timer: unknown;
  let asking: AbortController | null = null;
  let again = false;
  let failed = 0;
  let heardAt = io.now();

  const show = (waiting: WaitingBySource, old: boolean) =>
    state.set((was) => (was.old === old && JSON.stringify(was.waiting) === JSON.stringify(waiting) ? was : { waiting, old }));
  const next = (ms: number) => {
    io.clearTimeout(timer);
    timer = io.setTimeout(look, ms);
  };

  function look(): void {
    io.clearTimeout(timer);
    if (!io.awake()) return;
    if (asking) {
      // The answer under way may be from before what this question is about.
      again = true;
      return;
    }
    if (io.now() - heardAt > 2 * LOOK_MS) show(state.get().waiting, true);
    const ask = (asking = new AbortController());
    const cut = io.setTimeout(() => ask.abort(), LOOK_MS);
    const over = (then: () => void) => {
      io.clearTimeout(cut);
      if (asking !== ask) return;
      asking = null;
      then();
      if (again) {
        again = false;
        look();
      }
    };
    io.ask(ask.signal).then(
      (waiting) => over(() => {
        failed = 0;
        heardAt = io.now();
        show(waiting, false);
        next(LOOK_MS);
        io.heard();
      }),
      () => over(() => {
        failed += 1;
        show(state.get().waiting, true);
        next(Math.min(SLOWEST_MS, LOOK_MS * 2 ** failed));
      }),
    );
  }

  return {
    state,
    look,
    stop() {
      io.clearTimeout(timer);
      asking?.abort();
      asking = null;
      again = false;
    },
  };
}
