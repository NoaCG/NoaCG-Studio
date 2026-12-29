// A DOUBLE-CLICK ON THE TAKE BUTTON IS ONE TAKE. The button is a toggle (./verbDispatch.ts): once
// its first click puts the cue on air it wears TAKE OFF, so the second click of a double-click sent
// a stop about 60 ms after the play and the graphic flashed on air for a tenth of a second (on air
// 2026-11-30). This remembers what this page last took and when; the dispatcher ignores a CLICK
// that would take that same cue or folder off within TAKE_BOUNCE_MS. Keys and panels never bounce.
// A button that something ELSE turned is ./takeTurned.ts.
// The exported controller carries its source (`TAKE_BOUNCE_PAGE_JS`), so it reads nothing outside itself.
// Runs in Node (scripts/verb-dispatch.test.mjs).

/** Longer than any double-click (60-70 ms on air, the OS default tops out near 500 ms but a
 *  deliberate Take off within this is not an operator's intent), short enough that a stop "a
 *  moment later" goes. */
export const TAKE_BOUNCE_MS = 400;

export interface TakeBounce {
  /** A Take of this cue or folder left this page now. */
  took: (target: string) => void;
  /** True while a Take off of `target` would be the second click of its Take. */
  justTook: (target: string) => boolean;
}

export function takeBounce(now: () => number, windowMs = TAKE_BOUNCE_MS): TakeBounce {
  let last: { target: string; at: number } | null = null;
  return {
    took: (target) => { last = { target, at: now() }; },
    justTook: (target) => last !== null && last.target === target && now() - last.at < windowMs,
  };
}

/** `takeBounce` as a page's script declares it: the exported controller's copy. */
export const TAKE_BOUNCE_PAGE_JS = `var takeBounce = (${String(takeBounce)});`;
