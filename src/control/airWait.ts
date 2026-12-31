// HOW LONG THE PHONE PAGE AND THE LIVE DOCK WAIT TO HEAR WHAT IS ON AIR (#5261). While the page has not read
// it, the buttons that start something wait `AIR_READ_WAIT_MS`. After that they work again, and a press asks
// first (./phoneVerbs.ts): a read that never answers must not hold an operator.
//
// Plain functions, the timer through `io`: scripts/air-wait.test.mjs runs it in Node.

import { storePart, type StorePart } from './storePart.ts';

export const AIR_READ_WAIT_MS = 3_000;

export interface AirWait {
  /** Which stretch of not hearing air has gone on for that long; else null. A yes counts for one stretch. */
  late: StorePart<number | null>;
  /** Whether the page is waiting to hear it now. Said again while it still waits, it changes nothing. */
  waiting: (now: boolean) => void;
}

export function createAirWait(io: { setTimeout: (run: () => void, ms: number) => unknown; clearTimeout: (timer: unknown) => void }): AirWait {
  const late = storePart<number | null>(null);
  let stretch = 0;
  let timer: unknown;
  let waits = false;
  return {
    late,
    waiting(now) {
      if (now === waits) return;
      waits = now;
      if (timer !== undefined) io.clearTimeout(timer);
      timer = undefined;
      late.set(null);
      if (!now) return;
      stretch += 1;
      const mine = stretch;
      timer = io.setTimeout(() => {
        timer = undefined;
        late.set(mine);
      }, AIR_READ_WAIT_MS);
    },
  };
}
