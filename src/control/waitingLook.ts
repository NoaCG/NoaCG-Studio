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
/** Longer than the server waits for its locks (migration 0208). */
const DOUBT_MS = 5_000;

export interface WaitingLookIo {
  ask: (signal: AbortSignal) => Promise<WaitingBySource>;
  /** On the screen and online. */
  awake: () => boolean;
  now: () => number;
  setTimeout: (run: () => void, ms: number) => unknown;
  clearTimeout: (timer: unknown) => void;
  /** An answer came. `sure`: it also says what an earlier press came to. */
  heard: (sure: boolean) => void;
}

export interface WaitingLook {
  /** `old`: last heard, since the newest question has no answer. */
  state: StorePart<{ waiting: WaitingBySource; old: boolean }>;
  /** The page opens: ask, and keep asking. */
  start: () => void;
  /** Ask now: as the page comes back or has pressed. Nothing after `stop`. */
  look: () => void;
  /** The page is gone. */
  stop: () => void;
  /** A press ended without an answer. The server may still be at it, so for a moment no answer tells. */
  doubt: () => void;
}

/** The database answered with its own code, and so wrote nothing. The rest may have landed, but for a function
 *  that is not there or a sign-in that has run out (PGRST). */
export function newValuesRefused(error: unknown): { sure: boolean; note?: string } {
  const { code = '', message = '' } = error as { code?: string; message?: string };
  if (/^(23514|55P03|40P01|57014)$/.test(code)) return { sure: true, note: 'The new values were not shown. Hold again.' };
  if (/^PGRST/.test(code) || (/^[0-9A-Z]{5}$/.test(code) && !/^(08|57)/.test(code))) return { sure: true, note: `The new values were not shown: ${message}` };
  return { sure: false };
}

export function createWaitingLook(io: WaitingLookIo): WaitingLook {
  const state = storePart<{ waiting: WaitingBySource; old: boolean }>({ waiting: {}, old: false });
  let timer: unknown;
  let asking: AbortController | null = null;
  let again = false;
  let failed = 0;
  let doubtUntil = 0;
  let stopped = false;
  let heardAt = io.now();

  const show = (waiting: WaitingBySource, old: boolean) =>
    state.set((was) => (was.old === old && JSON.stringify(was.waiting) === JSON.stringify(waiting) ? was : { waiting, old }));
  const next = (ms: number) => {
    io.clearTimeout(timer);
    timer = io.setTimeout(look, ms);
  };

  function look(): void {
    io.clearTimeout(timer);
    if (stopped || !io.awake()) return;
    if (asking) {
      // The answer under way may be from before what this question is about.
      again = true;
      return;
    }
    if (io.now() - heardAt > 2 * LOOK_MS) show(state.get().waiting, true);
    const askedAt = io.now();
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
        io.heard(askedAt >= doubtUntil);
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
    start() {
      stopped = false;
      look();
    },
    look,
    doubt: () => { doubtUntil = io.now() + DOUBT_MS; },
    stop() {
      stopped = true;
      io.clearTimeout(timer);
      asking?.abort();
      asking = null;
      again = false;
    },
  };
}
