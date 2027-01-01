// TAKE AND SPACE JUST AFTER A BUTTON OF THE DASHBOARD (docs/work-specs/dashboard-pages/preview-rules.md P8).
// They are a toggle, and the button may have put on PREVIEW what is on air already, or just sent the same cue:
// pressed at once after it, they would take off what the operator means to put on, or send it twice.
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
}

export function boardPressed(now: () => number): BoardPressed {
  const last = new Map<string, { at: number; sent: number }>();
  return {
    pressed: (target, sent) => {
      const at = now();
      last.set(target, { at, sent: sent ? at : (last.get(target)?.sent ?? -Infinity) });
    },
    held: (target, at, up) => {
      const was = last.get(target);
      return !!was && at < (up ? was.at : was.sent) + TURN_HOLD_MS;
    },
  };
}
