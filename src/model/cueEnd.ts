// HOW A TIMED CUE ENDS, read once (docs/RUNDOWN_AUTOMATION_PLAN.md §2.0): the ending on its record, what
// it does, and the cue it takes. The countdowns (control/cueAuto.ts) and the graphics pack
// (packs/graphicsPack.ts) both read it here.

import type { CueAuto, CueEnd, ShowCue } from './shows';
import { isGraphicCue } from './controlCue.ts';
import { cleanAfter } from './cueLength.ts';
import { onlyPressed } from './onlyPressed.ts';
import { preparedCue } from './productionData.ts';

/** A cue's timed end as the engine counts it, or null for a manual cue (or a record an older or
 *  newer build wrote that this build cannot read as one). */
export function readAuto(cue: Pick<ShowCue, 'auto' | 'source'>): CueAuto | null {
  const a = cue.auto;
  if (!a || !isGraphicCue(cue)) return null;
  const after = typeof a.after === 'number' ? cleanAfter(a.after) : null;
  if (after === null || (a.then !== 'out' && a.then !== 'next' && a.then !== 'out-next')) return null;
  return { after, then: a.then };
}

/** Whether an end action takes the next cue. */
export function takesNext(then: CueEnd): boolean {
  return then !== 'out';
}

/** Whether an end action plays the timed cue's own layer off. */
export function playsOut(then: CueEnd): boolean {
  return then !== 'next';
}

/**
 * THE CUE `Next cue` WILL TAKE (§2.0): the first GRAPHIC cue after this one in the rundown's order,
 * looking past server cues the way a clip's Play next looks past graphics. Null when there is none,
 * which is also the last cue's case. Resolved when the cue is armed, so reordering after the Take
 * does not change it. A next cue showing a live candidate is null too: a timed end takes it with
 * no candidate check, here or on the server, so it is never taken that way (E7.1). Nor is one carrying
 * typed data (E1.1), which would air as its native strings. A cue that goes only when pressed is
 * looked past, and takes no next cue itself: it is outside the order (./onlyPressed.ts).
 */
export function nextGraphicCue(cues: readonly Pick<ShowCue, 'id' | 'source' | 'selection' | 'typed' | 'onlyPressed'>[], cueId: string): string | null {
  const at = cues.findIndex((c) => c.id === cueId);
  if (at < 0 || onlyPressed(cues[at])) return null;
  const next = cues.slice(at + 1).find((c) => isGraphicCue(c) && !onlyPressed(c));
  return next && preparedCue(next) ? next.id : null;
}
