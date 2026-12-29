// WHEN A MOTION DEMO TAKES THE GRAPHIC OFF AND BRINGS IT BACK, read from the graphic's own
// animation data. Shared by the wizard's preview and the trial a motion card shows
// (MotionTrialFrame.tsx), so both run a motion at the same rhythm.
import { parseAnimData } from '../blocks/animData';

/** How long the demo holds the settled graphic before taking it off, and how long it stays off
 *  before coming back. Viewing rhythm rather than motion, so these stay fixed: the MOTION is
 *  what the speed knob has to change, and a hold that scaled with it would cancel that out. */
export const DEMO_HOLD_MS = 900;
const DEMO_GAP_MS = 350;
/** The longest a still preview plays before it goes still whatever is still moving: a bound for a
 *  motion that never reaches an end, long enough for a credit roll to pass. */
export const STILL_PLAY_BOUND_MS = 60_000;

/** When the lifecycle demo should stop and replay, from the template's own animation data.
 *  Falls back to the fixed pair this used to hard-code for a template whose region does not
 *  parse (a legacy or hand-rewritten one), which is the honest answer when the clock is
 *  unreadable. */
export function demoCycle(js: string): { stopAt: number; replayAt: number } {
  const data = parseAnimData(js);
  const steps = data?.steps ?? [];
  if (!data || steps.length < 2) return { stopAt: 1700, replayAt: 2800 };
  const speed = data.speed || 1;
  const inMs = ((steps[0].duration || 0) / speed) * 1000;
  const outMs = ((steps[steps.length - 1].duration || 0) / speed) * 1000;
  const stopAt = Math.round(inMs + DEMO_HOLD_MS);
  return { stopAt, replayAt: Math.round(stopAt + outMs + DEMO_GAP_MS) };
}
