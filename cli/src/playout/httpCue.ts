// HTTP OUT: ONE REQUEST PER PRESS (issue #3151, the HTTP half; the OSC cue's rules in ./osc.ts).
//
// The page names a method, a URL and an optional body; the Bridge checks them and sends the
// request once. Nothing here retries and no redirect is followed.
//
// Safety, in the order a send meets it, the same as an OSC send:
//   1. the send id is reserved before anything slow, so a repeat of one press answers the first
//      outcome and never sends twice;
//   2. a rate bucket refuses a flood at once;
//   3. the method, URL and body are validated (http or https, no user name or password in the URL,
//      sizes, no body on GET);
//   4. the host is resolved ONCE to an IPv4 address within the OSC deadline, and that number is
//      checked with the OSC destination rule and is the one connected to: a second DNS answer can
//      never point the request somewhere else. https keeps the host name for the certificate check;
//   5. the device has HTTP_ANSWER_MS from receipt to answer. Once a connection is open the device
//      may already have acted, so an answer that never comes is "uncertain", never "not sent".

import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { destinationRefusal, OSC_DEADLINE_MS, OSC_SEND_ID_TTL_MS, SendBucket } from './osc.js';

export const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
export type HttpMethod = (typeof HTTP_METHODS)[number];
/** The longest URL and the largest body sent, in characters and UTF-8 bytes. */
export const HTTP_MAX_URL = 2048;
export const HTTP_MAX_BODY_BYTES = 8192;
/** How long a send may take from receipt to the device's answer. */
export const HTTP_ANSWER_MS = 3000;
const HTTP_SEND_ID_MAX = 2048;
/** How long finding the device's address may take, from receipt. */
export const HTTP_LOOKUP_MS = 1500;
/** Cloud metadata services (AWS, Azure, GCP, Alibaba, ECS tasks): never a studio device. */
const CLOUD_METADATA = new Set(['169.254.169.254', '169.254.169.123', '169.254.170.2', '100.100.100.200']);

export class HttpCueError extends Error {
  /** `answered`: the device's own status line, when it received the request and answered other
   *  than 2xx. The request arrived, so the operator reads it as the device's answer, not "not sent". */
  constructor(message: string, readonly code: 'usage' | 'refused' | 'unreachable' | 'uncertain', readonly answered?: string) {
    super(message);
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
    const bytes = Buffer.byteLength(body, 'utf8');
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

function realSend(request: HttpCueRequest, url: URL, ip: string, ms: number): Promise<HttpAnswer> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string | number> = { 'User-Agent': 'NoaCG-Bridge' };
    if (request.body !== undefined) {
      headers['Content-Type'] = bodyType(request.body);
      headers['Content-Length'] = Buffer.byteLength(request.body, 'utf8');
    }
    const https = url.protocol === 'https:';
    let connected = false;
    let settled = false;
    const settle = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };
    const to = `${ip}:${url.port || (https ? 443 : 80)}`;
    const req = (https ? httpsRequest : httpRequest)({
      protocol: url.protocol,
      // The checked number is the only address used, so a second DNS answer cannot move the
      // request; the device still sees its own name in Host, and https checks the certificate
      // against that name. No shared agent: a kept-alive socket could fail after the write.
      host: ip,
      port: url.port || undefined,
      path: `${url.pathname}${url.search}`,
      method: request.method,
      headers: { ...headers, Host: url.host },
      agent: false,
      ...(https && isIP(url.hostname) === 0 ? { servername: url.hostname } : {}),
    }, (res: IncomingMessage) => {
      // The status line is the whole answer: the body is never read, and a device that keeps
      // streaming one (an event stream, a long poll) cannot hold a socket open in the Bridge.
      settle(() => resolve({ status: res.statusCode ?? 0, statusText: res.statusMessage ?? '' }));
      res.destroy();
    });
    req.on('socket', (socket) => socket.once(https ? 'secureConnect' : 'connect', () => (connected = true)));
    req.on('error', (e: NodeJS.ErrnoException) =>
      settle(() => {
        if (connected) reject(new HttpCueError(`The connection to ${to} broke before it answered (${e.code ?? e.message}). The device may have acted. Check it.`, 'uncertain'));
        else if (e.code === 'ECONNREFUSED') reject(new HttpCueError(`Nothing is listening at ${to}. Check the device and the port.`, 'unreachable'));
        else if (/^ERR_(TLS|SSL)_|CERT|^EPROTO$/.test(e.code ?? '')) reject(new HttpCueError(`A secure connection to ${url.host} could not be made (${e.code ?? e.message}). A device with its own certificate needs http:// or a certificate this computer trusts. Nothing was sent.`, 'refused'));
        else reject(new HttpCueError(`${to} could not be reached (${e.code ?? e.message}).`, 'unreachable'));
      }),
    );
    const timer = setTimeout(() => {
      settle(() =>
        reject(connected
          ? new HttpCueError(`${to} did not answer within ${Math.round(HTTP_ANSWER_MS / 1000)} s. The device may have acted. Check it.`, 'uncertain')
          : new HttpCueError(`${to} could not be reached in time. Nothing was sent.`, 'unreachable')),
      );
      req.destroy();
    }, Math.max(0, ms));
    req.end(request.body);
  });
}

const realIo: HttpCueIo = {
  now: () => Date.now(),
  resolve: async (host) => {
    if (isIP(host) === 4) return host;
    if (isIP(host.replace(/^\[|\]$/g, '')) === 6) throw new HttpCueError(`${host} is an IPv6 address. This NoaCG Bridge sends HTTP cues over IPv4.`, 'refused');
    return (await lookup(host, { family: 4 })).address;
  },
  send: realSend,
};

export class HttpCueSender {
  private readonly io: HttpCueIo;
  private readonly seen = new Map<string, { at: number; outcome: Promise<HttpCueOutcome> }>();
  private readonly bucket: SendBucket;

  /** `bucket` is the OSC sender's, so the two kinds share one flood limit. */
  constructor(private readonly allowPublic: boolean, io: Partial<HttpCueIo> = {}, bucket?: SendBucket) {
    this.io = { ...realIo, ...io };
    this.bucket = bucket ?? new SendBucket(this.io.now);
  }

  /** Send one request, or answer the outcome of the first request that carried this send id.
   *  `repeat` says the answer is that earlier outcome and nothing was sent now. */
  send(request: HttpCueRequest, receivedAt?: number): Promise<HttpCueOutcome & { repeat?: true }> {
    const now = this.io.now();
    this.forget(now);
    const earlier = this.seen.get(request.sendId);
    if (earlier) return earlier.outcome.then((o) => ({ ...o, repeat: true as const }));
    if (!this.bucket.take()) return Promise.resolve({ ok: false, error: new HttpCueError('Too many HTTP sends at once. Nothing was sent.', 'refused') });
    const outcome = this.run(request, Math.min(now, receivedAt ?? now));
    this.seen.set(request.sendId, { at: now, outcome });
    return outcome;
  }

  private async run(request: HttpCueRequest, startedAt: number): Promise<HttpCueOutcome> {
    try {
      const problem = httpRequestProblem(request.method, request.url, request.body);
      if (problem) throw new HttpCueError(problem, 'usage');
      const url = new URL(request.url);
      const host = url.hostname;
      const left = () => OSC_DEADLINE_MS - (this.io.now() - startedAt);
      // A device name (often `.local`, by mDNS) may take longer to find than OSC's half second.
      const lookupLeft = () => HTTP_LOOKUP_MS - (this.io.now() - startedAt);
      if (left() < 0) throw new HttpCueError('The request took too long to arrive, so nothing was sent.', 'unreachable');
      let ip: string;
      try {
        ip = await deadline(this.io.resolve(host), lookupLeft());
      } catch (e) {
        throw e instanceof HttpCueError ? e : new HttpCueError(`${host} could not be found on the network.`, 'unreachable');
      }
      if (isIP(ip) !== 4) throw new HttpCueError(`${host} has no IPv4 address. This NoaCG Bridge sends HTTP cues over IPv4.`, 'refused');
      // A cloud machine's metadata service hands out its keys to any HTTP request; no studio
      // device lives on those addresses.
      const refused = CLOUD_METADATA.has(ip) ? `${ip} is a cloud metadata service, not a studio device.` : destinationRefusal(ip, this.allowPublic, 'HTTP');
      if (refused) throw new HttpCueError(refused, 'refused');
      if (lookupLeft() < 0) throw new HttpCueError(`Finding ${host} took too long, so nothing was sent.`, 'unreachable');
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

  private forget(now: number): void {
    for (const [id, entry] of this.seen) {
      if (now - entry.at <= OSC_SEND_ID_TTL_MS && this.seen.size <= HTTP_SEND_ID_MAX) break;
      this.seen.delete(id);
    }
  }
}

function deadline<T>(work: Promise<T>, ms: number): Promise<T> {
  if (ms <= 0) return Promise.reject(new HttpCueError('Finding the device took too long, so nothing was sent.', 'unreachable'));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new HttpCueError('Finding the device took too long, so nothing was sent.', 'unreachable')), ms);
    work.then((v) => { clearTimeout(timer); resolve(v); }, (e) => { clearTimeout(timer); reject(e); });
  });
}
