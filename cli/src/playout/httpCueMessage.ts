// ONE HTTP REQUEST AND THE RULES FOR SENDING IT, apart from the connection (./httpCue.ts holds that, and
// says the order a send meets these rules in). Nothing here may import Node: a practice page runs this
// file too, over a connection that is not there (docs/BRIDGE.md, "The files a practice page runs").

import { destinationRefusal, isIPv4, OSC_DEADLINE_MS, SendBucket, SendGate, withDeadline } from './oscMessage.js';

export const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
export type HttpMethod = (typeof HTTP_METHODS)[number];
/** The longest URL and the largest body sent, in characters and UTF-8 bytes. */
export const HTTP_MAX_URL = 2048;
export const HTTP_MAX_BODY_BYTES = 8192;
/** How long a send may take from receipt to the device's answer. */
export const HTTP_ANSWER_MS = 3000;
/** How long finding the device's address may take, from receipt. */
export const HTTP_LOOKUP_MS = 1500;
/** Cloud metadata services (AWS, Azure, GCP, Alibaba, ECS tasks): never a studio device. */
const CLOUD_METADATA = new Set(['169.254.169.254', '169.254.169.123', '169.254.170.2', '100.100.100.200']);

export class HttpCueError extends Error {
  readonly code: 'usage' | 'refused' | 'unreachable' | 'uncertain';
  /** The device's own status line, when it received the request and answered other than 2xx. The
   *  request arrived, so the operator reads it as the device's answer, not "not sent". */
  readonly answered?: string;

  constructor(message: string, code: HttpCueError['code'], answered?: string) {
    super(message);
    this.code = code;
    this.answered = answered;
  }
}

export interface HttpCueRequest {
  sendId: string;
  method: HttpMethod;
  url: string;
  body?: string;
}

/** Why this request is not one the Bridge sends, or null. The page checks the same rules before a
 *  Take (src/model/controlCue.ts `httpControlProblem`). */
export function httpRequestProblem(method: string, url: string, body?: string): string | null {
  if (!(HTTP_METHODS as readonly string[]).includes(method)) return `${method || 'No method'} is not a method this Bridge sends. Use GET, POST, PUT, PATCH or DELETE.`;
  if (url.length > HTTP_MAX_URL) return `The URL is longer than ${HTTP_MAX_URL} characters.`;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return 'The URL is not a web address. It starts with http:// or https://.';
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return 'The URL starts with http:// or https://.';
  if (parsed.username || parsed.password) return 'The URL may not hold a user name or password.';
  if (!parsed.hostname) return 'The URL names no device.';
  if (parsed.hostname.startsWith('[')) return `${parsed.hostname} is an IPv6 address. This NoaCG Bridge sends HTTP cues over IPv4.`;
  if (body !== undefined) {
    if (method === 'GET') return 'A GET request has no body.';
    const bytes = new TextEncoder().encode(body).length;
    if (bytes > HTTP_MAX_BODY_BYTES) return `The body is ${bytes} bytes; at most ${HTTP_MAX_BODY_BYTES} are sent.`;
  }
  return null;
}

/** Read the body of `POST /http`. */
export function readHttpCueRequest(raw: Record<string, unknown>): HttpCueRequest {
  const sendId = typeof raw.sendId === 'string' ? raw.sendId.trim() : '';
  if (!sendId || sendId.length > 200) throw new HttpCueError('Every HTTP send needs a send id.', 'usage');
  if (typeof raw.method !== 'string') throw new HttpCueError('No method given.', 'usage');
  if (typeof raw.url !== 'string' || !raw.url.trim()) throw new HttpCueError('No URL given.', 'usage');
  if (raw.body !== undefined && typeof raw.body !== 'string') throw new HttpCueError('The body is text.', 'usage');
  const url = raw.url.trim();
  const problem = httpRequestProblem(raw.method, url, raw.body);
  if (problem) throw new HttpCueError(problem, 'usage');
  return { sendId, method: raw.method as HttpMethod, url, ...(raw.body !== undefined ? { body: raw.body } : {}) };
}

export interface HttpAnswer {
  status: number;
  statusText: string;
}

export interface HttpSent {
  /** The numeric address and port the request went to. */
  to: string;
  status: number;
}

export type HttpCueOutcome = { ok: true; value: HttpSent } | { ok: false; error: HttpCueError };

export interface HttpCueIo {
  now: () => number;
  resolve: (host: string) => Promise<string>;
  /** Send `request` to `ip` (the checked address) and wait at most `ms` for the answer's status. */
  send: (request: HttpCueRequest, url: URL, ip: string, ms: number) => Promise<HttpAnswer>;
}

/** The Content-Type a body goes with: JSON when it reads as a JSON object or list, else text. */
export function bodyType(body: string): string {
  const text = body.trim();
  if (text.startsWith('{') || text.startsWith('[')) {
    try {
      JSON.parse(text);
      return 'application/json';
    } catch {
      // Not JSON after all: sent as text.
    }
  }
  return 'text/plain; charset=utf-8';
}

export class HttpCueSending {
  private readonly io: HttpCueIo;
  private readonly gate: SendGate<HttpCueOutcome>;
  private readonly allowPublic: boolean;

  /** `bucket` is the OSC sender's, so the two kinds share one flood limit. */
  constructor(allowPublic: boolean, io: HttpCueIo, bucket?: SendBucket) {
    this.allowPublic = allowPublic;
    this.io = io;
    this.gate = new SendGate(this.io.now, bucket ?? new SendBucket(this.io.now));
  }

  /** Send one request, or answer the outcome of the first request that carried this send id.
   *  `repeat` says the answer is that earlier outcome and nothing was sent now. */
  send(request: HttpCueRequest, receivedAt?: number): Promise<HttpCueOutcome & { repeat?: true }> {
    const now = this.io.now();
    return this.gate.send(
      request.sendId,
      () => this.once(request, undefined, Math.min(now, receivedAt ?? now)),
      () => ({ ok: false, error: new HttpCueError('Too many HTTP sends at once. Nothing was sent.', 'refused') }),
    );
  }

  /** The checked IPv4 address of a device, found within the lookup time from `startedAt`, or a
   *  refusal by the destination rule. */
  async address(host: string, startedAt = this.io.now()): Promise<string> {
    // A device name (often `.local`, by mDNS) may take longer to find than OSC's half second.
    const lookupLeft = () => HTTP_LOOKUP_MS - (this.io.now() - startedAt);
    const lookupLate = () => new HttpCueError(`Finding ${host} took too long, so nothing was sent.`, 'unreachable');
    let ip: string;
    try {
      ip = await withDeadline(this.io.resolve(host), lookupLeft(), lookupLate, lookupLate);
    } catch (e) {
      throw e instanceof HttpCueError ? e : new HttpCueError(`${host} could not be found on the network.`, 'unreachable');
    }
    if (!isIPv4(ip)) throw new HttpCueError(`${host} has no IPv4 address. This NoaCG Bridge sends HTTP cues over IPv4.`, 'refused');
    // A cloud machine's metadata service hands out its keys to any HTTP request; no studio
    // device lives on those addresses.
    const refused = CLOUD_METADATA.has(ip) ? `${ip} is a cloud metadata service, not a studio device.` : destinationRefusal(ip, this.allowPublic, 'HTTP');
    if (refused) throw new HttpCueError(refused, 'refused');
    if (lookupLeft() < 0) throw lookupLate();
    return ip;
  }

  /** Send one request now, under no send id of its own: for a caller that has already reserved the
   *  press and its place in the rate limit (./companion.ts), and found `checkedIp` with `address`. Every other
   *  caller uses `send`. */
  async once(request: HttpCueRequest, checkedIp?: string, startedAt = this.io.now()): Promise<HttpCueOutcome> {
    try {
      const problem = httpRequestProblem(request.method, request.url, request.body);
      if (problem) throw new HttpCueError(problem, 'usage');
      const url = new URL(request.url);
      if (this.io.now() - startedAt > OSC_DEADLINE_MS) throw new HttpCueError('The request took too long to arrive, so nothing was sent.', 'unreachable');
      const ip = checkedIp ?? (await this.address(url.hostname, startedAt));
      const to = `${ip}:${url.port || (url.protocol === 'https:' ? 443 : 80)}`;
      const answer = await this.io.send(request, url, ip, HTTP_ANSWER_MS - (this.io.now() - startedAt));
      const line = `${answer.status}${answer.statusText ? ` ${answer.statusText}` : ''}`;
      // No redirect is followed: a 3xx is the device's answer like any other non-2xx.
      if (answer.status < 200 || answer.status > 299) throw new HttpCueError(`${to} answered ${line}.`, 'refused', line);
      return { ok: true, value: { to, status: answer.status } };
    } catch (e) {
      return { ok: false, error: e instanceof HttpCueError ? e : new HttpCueError(String(e), 'uncertain') };
    }
  }
}

