// ONE CALL FOR A WHOLE PREPARATION (#5183).
//
// An output may make one Presence call per 10 s (../control/presenceGate.ts). A publish used to need
// three of them one after another: "preparing", "ready" and the answer to the command path check, so
// the production page read "checking" for 11 to 19 s after a change the output had taken in two.
//
// THE HOLD starts when a check or a request that starts a preparation arrives, and ends when nothing
// is being read or run any more, or after HOLD_MS. While it lasts the output says nothing about its
// readiness, the version it takes over or the check's answer; then one call says all of it.
//
// A preparation can also start before the check of the same publish is here: by the page's Presence
// entry, or by the output's own look every 30 s. It then waits for that check too, HOLD_MS at most, or
// the answer would wait out the 10 s behind "ready".
//
// What a command did, a scene change and a join never ask here: they go out as they always did.
//
// A ROW THAT ONLY PAGES READ (a marker, typing, a page's own notes) changes nothing here but the
// position this output has read to. The page writes one with every publish, a moment before the
// check, and it took the call "ready" then waited 10 s for. It is said with the next call, or after
// HOLD_MS when there is none.
//
// It only ever leaves calls out, and never marks one urgent, so the page's budget is untouched.
// Plain TypeScript with no imports beyond a constant (scripts/prep-hold.test.mjs runs it in Node).
import { FIRST_WORD_MS } from '../control/presenceGate.ts';

/** The longest an output keeps its word back: as long as its first call waits for its graphics. */
export const HOLD_MS = FIRST_WORD_MS;

export interface PrepHold {
  /** A preparation is about to start. One already held goes on to its own end. `unasked`: the check
   *  that belongs to it has not come yet. */
  start(unasked?: boolean): void;
  /** A check was answered: nothing is left to wait for but what is being read or run. */
  answered(): void;
  /** Readiness, a version or an answer changed: said now, or with the rest when the hold ends. */
  say(): void;
  /** The position moved and nothing else: said with whatever comes next, HOLD_MS from now at most. */
  soon(): void;
  /** Something finished: the hold ends if nothing is left to wait for. */
  settle(): void;
}

export function createPrepHold(o: {
  /** Is a version being read or a preparation run? */
  busy: () => boolean;
  /** Ask for the Presence call. */
  touch: () => void;
  setTimer: (run: () => void, ms: number) => unknown;
  clearTimer: (timer: unknown) => void;
}): PrepHold {
  let timer: unknown = null;
  let held = false;
  let later = false;
  /** The check of the publish being prepared is still to come. */
  let unasked = false;
  const end = () => {
    if (!held) return;
    held = false;
    unasked = false;
    o.clearTimer(timer);
    timer = null;
    o.touch();
  };
  const say = () => {
    if (!held) o.touch();
  };
  const settle = () => {
    if (!unasked && !o.busy()) end();
  };
  return {
    say,
    soon() {
      if (held || later) return;
      later = true;
      o.setTimer(() => {
        later = false;
        say();
      }, HOLD_MS);
    },
    start(alone = false) {
      unasked = alone;
      if (held) return;
      held = true;
      timer = o.setTimer(end, HOLD_MS);
    },
    settle,
    answered() {
      unasked = false;
      say();
      settle();
    },
  };
}
