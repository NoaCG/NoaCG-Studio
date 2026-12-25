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
import { bodyType, HTTP_ANSWER_MS, HttpCueError, HttpCueSending, type HttpAnswer, type HttpCueIo, type HttpCueRequest } from './httpCueMessage.js';
import type { SendBucket } from './oscMessage.js';

export * from './httpCueMessage.js';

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

/** The IPv4 address of a device by its name, however long the computer takes to find it. */
export async function resolveHost(host: string): Promise<string> {
  if (isIP(host) === 4) return host;
  if (isIP(host.replace(/^\[|\]$/g, '')) === 6) throw new HttpCueError(`${host} is an IPv6 address. This NoaCG Bridge sends HTTP cues over IPv4.`, 'refused');
  return (await lookup(host, { family: 4 })).address;
}

const realIo: HttpCueIo = {
  now: () => Date.now(),
  resolve: resolveHost,
  send: realSend,
};

/** The sender over this computer's own network. A test hands in any part of `io`. */
export class HttpCueSender extends HttpCueSending {
  constructor(allowPublic: boolean, io: Partial<HttpCueIo> = {}, bucket?: SendBucket) {
    super(allowPublic, { ...realIo, ...io }, bucket);
  }
}
