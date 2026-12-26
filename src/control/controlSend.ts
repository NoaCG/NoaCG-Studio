// WHICH RULES A CONTROL CUE FOLLOWS: OSC (./oscSend.ts), HTTP (./httpSend.ts), MIDI
// (./midiSend.ts), Companion (./companionSend.ts) or an OBS scene (./obsSceneSend.ts), picked by the cue's kind in one place, so the
// page's callers stay one line each. A cue this build cannot read falls to the OSC rules, which name it
// read-only.

import type { ControlRecord, OscDestination, OscMessage } from '../model/controlCue.ts';
import { readLocked, readWanted } from '../model/controlCue.ts';
import { noFileYet, openedCue, stillLocked } from '../model/heldCue.ts';
import type { ShowCue } from '../model/shows';
import { companionBlocker, companionControlOf, companionRowSummary } from './companionSend.ts';
import { httpBlocker, httpControlOf, httpRowSummary } from './httpSend.ts';
import { midiBlocker, midiControlOf, midiDetails, midiRowSummary } from './midiSend.ts';
import { obsSceneBlocker, obsSceneControlOf, obsSceneRowSummary } from './obsSceneSend.ts';
import { oscBlocker, oscRowSummary } from './oscSend.ts';

/** Why nothing may send this cue, whatever its message: it is locked, or it waits for its file. Null for
 *  a cue that may be sent. Judged on the cue as stored, here and once more at the send. */
export function neverSent(cue: Pick<ShowCue, 'label' | 'control'>): string | null {
  if (readLocked(cue.control)) return stillLocked(cue.label);
  return readWanted(cue.control) ? noFileYet(cue.label) : null;
}

/** Why a control cue of any kind cannot be taken now, or null. */
export function controlBlocker(cue: Pick<ShowCue, 'label' | 'source' | 'control'>, destinations: readonly OscDestination[] | undefined, paired: boolean): string | null {
  const never = neverSent(cue);
  if (never) return never;
  if (obsSceneControlOf(cue)) return obsSceneBlocker(cue, paired);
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
  if (obsSceneControlOf(cue)) return obsSceneRowSummary(cue);
  if (companionControlOf(cue)) return companionRowSummary(cue);
  if (midiControlOf(cue)) return midiRowSummary(cue);
  return httpControlOf(cue) ? httpRowSummary(cue) : oscRowSummary(cue, destinations);
}

/** What a control cue is called on its rundown row. */
export function controlKindName(row: Pick<ShowCue, 'source' | 'control'>): string {
  const wanted = readWanted(row.control);
  if (wanted) return wanted.file === 'sound' ? 'Audio, no file yet' : 'Video, no file yet';
  const cue = openedCue(row);
  if (obsSceneControlOf(cue)) return 'OBS scene change';
  if (companionControlOf(cue)) return 'Companion cue';
  if (midiControlOf(cue)) return 'MIDI cue';
  return httpControlOf(cue) ? 'HTTP cue' : 'OSC cue';
}

/** `text` with every character a reader would not see, or that would change the order they read in,
 *  written out as its code: a message that is read before it is allowed must look like what is sent. */
const seen = (text: string, keep = ''): string =>
  [...text].map((c) => (c !== keep && /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(c) ? `\\u{${c.codePointAt(0)!.toString(16)}}` : c)).join('');

/** The address a request really goes to, as the browser reads what was typed. */
const urlRead = (url: string): string => {
  try { return new URL(url.trim()).href; } catch { return url; }
};

/** Everything a control message sends, in words, for a person who decides whether it may be sent: what
 *  sends it, where it goes and what goes there. Nothing sent is left out or shortened. */
export function controlDetails(message: ControlRecord, destinations: readonly OscDestination[] | undefined): { when: 'Take' | 'On Out'; to: string; what: string }[] {
  if (message.kind === 'http') return [{ when: 'Take', to: seen(urlRead(message.url)) || 'no URL', what: [message.method, message.method !== 'GET' && message.body && seen(message.body, '\n')].filter(Boolean).join('\n') }];
  if (message.kind === 'midi') return [{ when: 'Take', to: seen(message.port) || 'no output', what: seen(midiDetails(message)) }];
  if (message.kind === 'companion') {
    const button = message.page ? `button ${message.page}/${message.row}/${message.column}` : 'no button';
    return [{ when: 'Take', to: seen(`Companion ${message.address}`), what: seen([message.name && `"${message.name}"`, message.pageName && `on ${message.pageName}`, button, message.anyName && 'whatever its text'].filter(Boolean).join(', ')) }];
  }
  if (message.kind === 'obs-scene') return [{ when: 'Take', to: 'OBS on this computer', what: seen(`scene "${message.scene}"${message.transition && `, with "${message.transition}"`}`) }];
  const device = destinations?.find((d) => d.id === message.destinationId);
  const to = device ? seen([device.name, device.host && `${device.host}:${device.port}`].filter(Boolean).join(' ')) : 'no destination';
  // The type matters to a device: a text is in quotes, and a decimal says so.
  const said = (m: OscMessage) => seen([m.address.trim() || 'no address', ...m.args.map((a) => (a.type === 's' ? `"${a.value}"` : a.type === 'f' ? `${a.value} (decimal)` : a.value))].join(' '));
  return [{ when: 'Take', to, what: said(message) }, ...(message.out?.address.trim() ? [{ when: 'On Out' as const, to, what: said(message.out) }] : [])];
}
