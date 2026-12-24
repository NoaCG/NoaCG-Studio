// WHICH RULES A CONTROL CUE FOLLOWS: OSC (./oscSend.ts), HTTP (./httpSend.ts), MIDI
// (./midiSend.ts) or Companion (./companionSend.ts), picked by the cue's kind in one place, so the
// page's callers stay one line each. A cue this build cannot read falls to the OSC rules, which name it
// read-only.

import type { ControlRecord, OscDestination, OscMessage } from '../model/controlCue.ts';
import { readLocked, readWanted } from '../model/controlCue.ts';
import { noFileYet, openedCue, stillLocked } from '../model/heldCue.ts';
import type { ShowCue } from '../model/shows';
import { companionBlocker, companionControlOf, companionRowSummary } from './companionSend.ts';
import { httpBlocker, httpControlOf, httpRowSummary } from './httpSend.ts';
import { midiBlocker, midiControlOf, midiDetails, midiRowSummary } from './midiSend.ts';
import { oscBlocker, oscRowSummary } from './oscSend.ts';

/** Why a control cue of any kind cannot be taken now, or null. */
export function controlBlocker(cue: Pick<ShowCue, 'label' | 'source' | 'control'>, destinations: readonly OscDestination[] | undefined, paired: boolean): string | null {
  if (readLocked(cue.control)) return stillLocked(cue.label);
  if (readWanted(cue.control)) return noFileYet(cue.label);
  if (companionControlOf(cue)) return companionBlocker(cue, paired);
  if (midiControlOf(cue)) return midiBlocker(cue, paired);
  return httpControlOf(cue) ? httpBlocker(cue, paired) : oscBlocker(cue, destinations, paired);
}

/** Why a locked cue's Send test cannot be sent now, or null: what would block the cue once unlocked. */
export const testBlocker = (cue: Pick<ShowCue, 'label' | 'source' | 'control'>, destinations: readonly OscDestination[] | undefined, paired: boolean): string | null =>
  controlBlocker(openedCue(cue), destinations, paired);

/** The rundown row's dim summary for a control cue of any kind. */
export function controlRowSummary(row: Pick<ShowCue, 'label' | 'source' | 'control'>, destinations: readonly OscDestination[] | undefined): string {
  const wanted = readWanted(row.control);
  if (wanted) return wanted.name;
  const cue = openedCue(row);
  if (companionControlOf(cue)) return companionRowSummary(cue);
  if (midiControlOf(cue)) return midiRowSummary(cue);
  return httpControlOf(cue) ? httpRowSummary(cue) : oscRowSummary(cue, destinations);
}

/** What a control cue is called on its rundown row. */
export function controlKindName(row: Pick<ShowCue, 'source' | 'control'>): string {
  const wanted = readWanted(row.control);
  if (wanted) return wanted.file === 'sound' ? 'Audio, no file yet' : 'Video, no file yet';
  const cue = openedCue(row);
  if (companionControlOf(cue)) return 'Companion cue';
  if (midiControlOf(cue)) return 'MIDI cue';
  return httpControlOf(cue) ? 'HTTP cue' : 'OSC cue';
}

/** Everything a control message holds, in words, for a person who decides whether it may be sent: what
 *  sends it, where it goes and what goes there. Nothing is left out or shortened. */
export function controlDetails(message: ControlRecord, destinations: readonly OscDestination[] | undefined): { when: 'Take' | 'On Out'; to: string; what: string }[] {
  if (message.kind === 'http') return [{ when: 'Take', to: message.url || 'no URL', what: [message.method, message.method !== 'GET' && message.body].filter(Boolean).join('\n') }];
  if (message.kind === 'midi') return [{ when: 'Take', to: message.port || 'no output', what: midiDetails(message) }];
  if (message.kind === 'companion') {
    const button = message.page ? `button ${message.page}/${message.row}/${message.column}` : 'no button';
    return [{ when: 'Take', to: `Companion ${message.address}`, what: [message.name && `"${message.name}"`, message.pageName && `on ${message.pageName}`, button, message.anyName && 'whatever its text'].filter(Boolean).join(', ') }];
  }
  const device = destinations?.find((d) => d.id === message.destinationId);
  const to = device ? [device.name, device.host && `${device.host}:${device.port}`].filter(Boolean).join(' ') : 'no destination';
  const said = (m: OscMessage) => [m.address.trim() || 'no address', ...m.args.map((a) => (a.type === 's' ? JSON.stringify(a.value) : a.value))].join(' ');
  return [{ when: 'Take', to, what: said(message) }, ...(message.out?.address.trim() ? [{ when: 'On Out' as const, to, what: said(message.out) }] : [])];
}
