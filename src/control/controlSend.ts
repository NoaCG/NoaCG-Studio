// WHICH RULES A CONTROL CUE FOLLOWS: OSC (./oscSend.ts) or HTTP (./httpSend.ts), picked by the
// cue's kind in one place, so the page's callers stay one line each. A cue this build cannot read
// falls to the OSC rules, which name it read-only.

import type { OscDestination } from '../model/controlCue.ts';
import type { ShowCue } from '../model/shows';
import { httpBlocker, httpControlOf, httpRowSummary } from './httpSend.ts';
import { oscBlocker, oscRowSummary } from './oscSend.ts';

/** Why a control cue of either kind cannot be taken now, or null. */
export function controlBlocker(cue: Pick<ShowCue, 'label' | 'source' | 'control'>, destinations: readonly OscDestination[] | undefined, paired: boolean): string | null {
  return httpControlOf(cue) ? httpBlocker(cue, paired) : oscBlocker(cue, destinations, paired);
}

/** The rundown row's dim summary for a control cue of either kind. */
export function controlRowSummary(cue: Pick<ShowCue, 'source' | 'control'>, destinations: readonly OscDestination[] | undefined): string {
  return httpControlOf(cue) ? httpRowSummary(cue) : oscRowSummary(cue, destinations);
}
