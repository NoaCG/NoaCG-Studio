// ONE CALL FOR A WHOLE PREPARATION (#5183).
//
// An output may make one Presence call per 10 s (../control/presenceGate.ts). A publish used to need
// three of them one after another: "preparing", "ready" and the answer to the command path check, so
// the production page read "checking" for 11 to 19 s after a change the output had taken in two.
//
// THE HOLD starts when a check or a request that starts a preparation arrives, and ends when nothing
// is being read or run any more, or after HOLD_MS. While it lasts the output says nothing about its
// readiness, the version it takes over or the check's answer; then one call says all of it. What a
// command did, a scene change and a join never ask here: they go out as they always did.
//
// It only ever leaves calls out, and never marks one urgent, so the page's budget is untouched.
// Plain TypeScript with no imports beyond a constant (scripts/prep-hold.test.mjs runs it in Node).
import { FIRST_WORD_MS } from '../control/presenceGate.ts';

/** The longest an output keeps its word back: as long as its first call waits for its graphics. */
export const HOLD_MS = FIRST_WORD_MS;

export interface PrepHold {
  /** A preparation is about to start. One already held goes on to its own end. */
  start(): void;
  /** Readiness, a version or an answer changed: said now, or with the rest when the hold ends. */
  say(): void;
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
  const end = () => {
    if (!held) return;
    held = false;
    o.clearTimer(timer);
    timer = null;
    o.touch();
  };
  return {
    start() {
      if (held) return;
      held = true;
      timer = o.setTimer(end, HOLD_MS);
    },
    say() {
      if (!held) o.touch();
    },
    settle() {
      if (!o.busy()) end();
    },
  };
}
