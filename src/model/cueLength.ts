// HOW LONG A TIMED CUE MAY RUN, once: the cue editor and the countdown (control/cueAuto.ts), a
// spreadsheet's Duration column, and a cue delivered with its production (./productionDelivery.ts,
// api/_lib/me/packageShape.ts, packs/graphicsPack.ts).
//
// Imports nothing, so the server typechecks it alone.

/** The shortest and longest length a cue may be timed for, in seconds. */
export const AFTER_MIN_S = 0.5;
export const AFTER_MAX_S = 86_400;

/** A typed length as the record keeps it: seconds to one decimal, in range, or null when it is not
 *  a length at all. */
export function cleanAfter(seconds: number): number | null {
  if (!Number.isFinite(seconds)) return null;
  const tenth = Math.round(seconds * 10) / 10;
  if (tenth < AFTER_MIN_S || tenth > AFTER_MAX_S) return null;
  return tenth;
}

/** A delivered cue's `duration` (a rundown file, a package, the save door) as the length it is timed
 *  for: null when it is not a number of seconds in range. */
export function deliveredDuration(value: unknown): number | null {
  return typeof value === 'number' ? cleanAfter(value) : null;
}

export const DURATION_RULE = `\`duration\` must be a number of seconds from ${AFTER_MIN_S} to ${AFTER_MAX_S}.`;

/** The timed end a delivered length gives its cue (model/shows.ts `CueAuto`): Out when the time is up,
 *  as a spreadsheet's Duration gives a manual cue. It never takes the next cue. */
export function outAfter(duration: number): { after: number; then: 'out' } {
  return { after: duration, then: 'out' };
}
