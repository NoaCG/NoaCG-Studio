// WHAT THE BRIDGE ANSWERS TO ONE DEVICE MESSAGE: the body read, the message sent once and the reply, for
// `/osc`, `/http` and `/midi`. A body that is wrong is a UsageError, which the Bridge answers with 400. Nothing
// here may import Node: a practice page answers by this same file (docs/BRIDGE.md, "The files a practice page
// runs").

import { HttpCueError, readHttpCueRequest, type HttpCueSending } from './httpCueMessage.js';
import { MidiError, readMidiRequest } from './midiMessage.js';
import type { MidiSending } from './midiSending.js';
import { OscError, readOscRequest, type OscSending } from './oscMessage.js';
import { PLAYOUT_V, type AgentError, type BridgeWireReply } from './protocol.js';
import { UsageError } from '../usageError.js';

type Body = Record<string, unknown>;
type Log = (line: string) => void;

export async function answerOsc(body: Body, sender: OscSending, log: Log, receivedAt?: number): Promise<BridgeWireReply> {
  let request;
  try {
    request = readOscRequest(body);
  } catch (e) {
    if (e instanceof OscError) throw new UsageError(e.message);
    throw e;
  }
  const r = await sender.send(request, receivedAt);
  log(`osc ${request.host}:${request.port} ${request.address} -> ${r.ok ? `sent ${r.value.bytes} bytes to ${r.value.to}` : `${r.error.code}: ${r.error.message}`}${r.repeat ? ' (repeat, not sent again)' : ''}`);
  if (!r.ok && r.error.code === 'usage') throw new UsageError(r.error.message);
  return r.ok
    ? { ok: true, v: PLAYOUT_V, sent: r.value, ...(r.repeat ? { repeat: true } : {}) }
    : { ok: false, v: PLAYOUT_V, error: { hop: r.error.code === 'unreachable' ? 'target' : 'agent', code: r.error.code, detail: r.error.message } satisfies AgentError, ...(r.repeat ? { repeat: true } : {}) };
}

export async function answerHttp(body: Body, sender: HttpCueSending, log: Log, receivedAt?: number): Promise<BridgeWireReply> {
  let request;
  try {
    request = readHttpCueRequest(body);
  } catch (e) {
    if (e instanceof HttpCueError) throw new UsageError(e.message);
    throw e;
  }
  const r = await sender.send(request, receivedAt);
  const where = new URL(request.url);
  log(`http ${request.method} ${where.host}${where.pathname} -> ${r.ok ? `${r.value.status} from ${r.value.to}` : `${r.error.code}: ${r.error.message}`}${r.repeat ? ' (repeat, not sent again)' : ''}`);
  if (!r.ok && r.error.code === 'usage') throw new UsageError(r.error.message);
  return r.ok
    ? { ok: true, v: PLAYOUT_V, sent: r.value, ...(r.repeat ? { repeat: true } : {}) }
    : { ok: false, v: PLAYOUT_V, error: { hop: r.error.answered || r.error.code === 'unreachable' ? 'target' : 'agent', code: r.error.code, detail: r.error.message, ...(r.error.answered ? { raw: r.error.answered } : {}) } satisfies AgentError, ...(r.repeat ? { repeat: true } : {}) };
}

export async function answerMidi(body: Body, sender: MidiSending, log: Log): Promise<BridgeWireReply> {
  let request;
  try {
    request = readMidiRequest(body);
  } catch (e) {
    if (e instanceof MidiError) throw new UsageError(e.message);
    throw e;
  }
  const r = await sender.send(request);
  log(`midi ${request.message.type} to ${request.port} -> ${r.ok ? `sent ${r.value.bytes} bytes` : `${r.error.code}: ${r.error.message}`}${r.repeat ? ' (repeat, not sent again)' : ''}`);
  return r.ok
    ? { ok: true, v: PLAYOUT_V, sent: r.value, ...(r.repeat ? { repeat: true } : {}) }
    : { ok: false, v: PLAYOUT_V, error: { hop: 'agent', code: r.error.code, detail: r.error.message } satisfies AgentError, ...(r.repeat ? { repeat: true } : {}) };
}
