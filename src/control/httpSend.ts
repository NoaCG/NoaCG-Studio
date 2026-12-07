// ONE HTTP CUE'S SEND, AS PLAIN DATA (issue #3151; the OSC cue's rules in ./oscSend.ts).
//
// What a Take of an HTTP cue sends, why it would not, and the sentence the operator reads after.
// The page carries it out through the paired NoaCG Bridge (control/playoutLink.ts `sendHttp`); this
// module decides and words, and runs in Node (scripts/http-send.test.mjs). Nothing here retries.

import type { HttpControlV1 } from '../model/controlCue.ts';
import { controlReadOnly, httpBody, httpControlProblem, readControl } from '../model/controlCue.ts';
import type { ShowCue } from '../model/shows';
import type { HttpSendResult } from './playoutLink';
import type { HttpRequestWire } from './playoutProtocol';

type Cue = Pick<ShowCue, 'label' | 'source' | 'control'>;

/** The cue's HTTP request, or null when it is not an HTTP cue this build reads. */
export function httpControlOf(cue: Pick<ShowCue, 'source' | 'control'>): HttpControlV1 | null {
  if (controlReadOnly(cue)) return null;
  const control = readControl(cue.control);
  return control?.kind === 'http' ? control : null;
}

/** Why this HTTP cue cannot be taken now, or null. `paired`: this browser holds a Bridge pairing. */
export function httpBlocker(cue: Cue, paired: boolean): string | null {
  if (controlReadOnly(cue)) return `${cue.label} was saved by a newer version of NoaCG, so it cannot be sent here.`;
  const control = httpControlOf(cue);
  if (!control) return `${cue.label} has no HTTP request.`;
  const problem = httpControlProblem(control);
  if (problem) return `${cue.label}: ${problem}`;
  if (!paired) return 'Connect NoaCG Bridge in Playout settings to send HTTP cues.';
  return null;
}

/** The request one press sends, or why it cannot. `sendId` is the press's own identity. */
export function httpRequest(cue: Pick<ShowCue, 'id' | 'label' | 'source' | 'control'>, sendId: string): { ok: true; request: HttpRequestWire; device: string } | { ok: false; reason: string } {
  const blocked = httpBlocker(cue, true);
  if (blocked) return { ok: false, reason: blocked };
  const control = httpControlOf(cue)!;
  const url = control.url.trim();
  const body = httpBody(control);
  return { ok: true, device: new URL(url).host, request: { sendId, method: control.method, url, ...(body !== undefined ? { body } : {}) } };
}

/** The note line after a send: the device's own status when it answered. */
export function httpNote(label: string, device: string, outcome: HttpSendResult): string {
  if (outcome.state === 'sent') return `✓ ${label}: ${device} answered ${outcome.status}`;
  if (outcome.state === 'answered' || outcome.state === 'uncertain') return `${label}: ${outcome.detail}`;
  return `${label} was not sent: ${outcome.detail}`;
}

/** The rundown row's dim summary for an HTTP cue: `POST 192.168.1.50/api/go`. */
export function httpRowSummary(cue: Pick<ShowCue, 'source' | 'control'>): string {
  if (controlReadOnly(cue)) return 'Cue from a newer version';
  const control = httpControlOf(cue);
  if (!control) return 'HTTP cue';
  const url = control.url.trim().replace(/^https?:\/\//, '');
  return `${control.method} ${url || 'no URL'}`;
}
