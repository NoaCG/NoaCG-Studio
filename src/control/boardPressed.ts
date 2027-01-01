// TAKE AND SPACE JUST AFTER A BUTTON OF THE DASHBOARD (docs/work-specs/dashboard-pages/preview-rules.md P8).
// They are a toggle, and the button may have put on PREVIEW what is on air already, or just sent the same cue:
// pressed at once after it, they would take off what the operator means to put on, or send it twice.
//
// And the Take after a press that was to put something on PREVIEW and did not (V5): what was there before is still
// there, and would air in its place. With no time limit, since an operator prepares a cue and then waits.
//
// Every button for itself: between the cue's own button and TAKE another one may have been pressed.
//
// Runtime imports carry `.ts`, so scripts/board-pressed.test.mjs runs this in Node.

import { TURN_HOLD_MS } from './takeTurned.ts';

export interface BoardPressed {
  /** A cue's or a folder's button was pressed here. `sent`: it went straight to air, or took it off. */
  pressed: (target: string, sent: boolean) => void;
  /** Whether a TAKE of `target` pressed at `at` would undo that press. `up`: TAKE would take it off now. */
  held: (target: string, at: number, up: boolean) => boolean;
  /** A press that was to go to PREVIEW did nothing. `on`: what is there still. */
  missed: (on: string | null) => void;
  /** Whether a Take of `target` pressed at `at` is the first since such a press, with nothing put on PREVIEW between. */
  afterMiss: (target: string, at: number) => boolean;
}

export function boardPressed(now: () => number): BoardPressed {
  const last = new Map<string, { at: number; sent: number }>();
  let miss: { on: string | null; until: number } | null = null;
  return {
    pressed: (target, sent) => {
      const at = now();
      if (!sent) miss = null;
      last.set(target, { at, sent: sent ? at : (last.get(target)?.sent ?? -Infinity) });
    },
    held: (target, at, up) => {
      const was = last.get(target);
      return !!was && at < (up ? was.at : was.sent) + TURN_HOLD_MS;
    },
    missed: (on) => { miss = { on, until: Infinity }; },
    afterMiss: (target, at) => {
      if (miss && (miss.on !== target || at >= miss.until)) miss = null;
      // The second of a double tap is stopped with the first.
      if (miss) miss.until = Math.min(miss.until, now() + TURN_HOLD_MS);
      return !!miss;
    },
  };
}
