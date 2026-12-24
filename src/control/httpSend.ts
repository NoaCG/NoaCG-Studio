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
import type { OscSendDone } from './oscMarks.ts';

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

/** Why a 2xx answer still did nothing, or null. Bitfocus Companion answers 204 to a press where it
 *  has no button. Only its own address reads that way: from other devices 204 is plain success. */
export function httpNothingDone(request: Pick<HttpRequestWire, 'method' | 'url'>, status: number): string | null {
  if (status !== 204 || request.method !== 'POST') return null;
  const place = /^\/api\/location\/(\d+)\/(-?\d+)\/(-?\d+)\/(press|down|up|rotate-left|rotate-right|step|style)\/?$/i.exec(new URL(request.url).pathname);
  return place && `Companion has no button at page ${place[1]}, row ${place[2]}, column ${place[3]}. Nothing was pressed.`;
}

/** The rundown row's dim summary for an HTTP cue: `POST 192.168.1.50/api/go`. */
export function httpRowSummary(cue: Pick<ShowCue, 'source' | 'control'>): string {
  if (controlReadOnly(cue)) return 'Cue from a newer version';
  const control = httpControlOf(cue);
  if (!control) return 'HTTP cue';
  const url = control.url.trim().replace(/^https?:\/\//, '');
  return `${control.method} ${url || 'no URL'}`;
}

/** One press of an HTTP cue, carried out: the request built under a fresh send id, sent once
 *  through `io.send` (the page's `sendHttp`), and what came back as the row's mark reads it. An
 *  HTTP cue has no On Out request. `label` names the press (Take, Send test). */
export async function httpTake(
  cue: Pick<ShowCue, 'id' | 'label' | 'source' | 'control'>,
  label: string,
  which: 'take' | 'out',
  io: { sendId: (cueId: string) => string; send: (request: HttpRequestWire) => Promise<HttpSendResult> },
): Promise<OscSendDone> {
  if (which === 'out') return { ok: false, note: `${label} was not sent: ${cue.label} has no On Out request.` };
  const built = httpRequest(cue, io.sendId(cue.id));
  if (!built.ok) return { ok: false, note: `${label} was not sent: ${built.reason}` };
  const answer = await io.send(built.request);
  const nothing = answer.state === 'sent' ? httpNothingDone(built.request, answer.status) : null;
  const outcome: HttpSendResult = nothing ? { state: 'answered', detail: nothing } : answer;
  return {
    ok: outcome.state === 'sent',
    note: httpNote(cue.label, built.device, outcome),
    ...(outcome.state === 'sent' ? { receipt: `${built.device} answered ${outcome.status}.` } : {}),
    ...(outcome.state === 'uncertain' ? { uncertain: true as const } : {}),
    ...(outcome.state === 'answered' ? { failed: true as const } : {}),
  };
}
