// WHICH RULES A CONTROL CUE FOLLOWS: OSC (./oscSend.ts), HTTP (./httpSend.ts), MIDI
// (./midiSend.ts) or Companion (./companionSend.ts), picked by the cue's kind in one place, so the
// page's callers stay one line each. A cue this build cannot read falls to the OSC rules, which name it
// read-only.

import type { OscDestination } from '../model/controlCue.ts';
import type { ShowCue } from '../model/shows';
import { companionBlocker, companionControlOf, companionRowSummary } from './companionSend.ts';
import { httpBlocker, httpControlOf, httpRowSummary } from './httpSend.ts';
import { midiBlocker, midiControlOf, midiRowSummary } from './midiSend.ts';
import { oscBlocker, oscRowSummary } from './oscSend.ts';

/** Why a control cue of any kind cannot be taken now, or null. */
export function controlBlocker(cue: Pick<ShowCue, 'label' | 'source' | 'control'>, destinations: readonly OscDestination[] | undefined, paired: boolean): string | null {
  if (companionControlOf(cue)) return companionBlocker(cue, paired);
  if (midiControlOf(cue)) return midiBlocker(cue, paired);
  return httpControlOf(cue) ? httpBlocker(cue, paired) : oscBlocker(cue, destinations, paired);
}

/** The rundown row's dim summary for a control cue of any kind. */
export function controlRowSummary(cue: Pick<ShowCue, 'label' | 'source' | 'control'>, destinations: readonly OscDestination[] | undefined): string {
  if (companionControlOf(cue)) return companionRowSummary(cue);
  if (midiControlOf(cue)) return midiRowSummary(cue);
  return httpControlOf(cue) ? httpRowSummary(cue) : oscRowSummary(cue, destinations);
}

/** What a control cue is called on its rundown row. */
export function controlKindName(cue: Pick<ShowCue, 'source' | 'control'>): string {
  if (companionControlOf(cue)) return 'Companion cue';
  if (midiControlOf(cue)) return 'MIDI cue';
  return httpControlOf(cue) ? 'HTTP cue' : 'OSC cue';
}
