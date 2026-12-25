// AMCP, precisely: the wire CasparCG speaks on port 5250 (docs/BRIDGE.md "AMCP, precisely").
//
// A CRLF line protocol with numeric status codes. The response shapes that matter:
//   201 <cmd> OK\r\n<one data line>\r\n
//   200 <cmd> OK\r\n<line>\r\n<line>\r\n\r\n      (a blank line ends it)
//   202 <cmd> OK\r\n                              (done, no data)
//   400 ERROR\r\n<the offending command>\r\n      (and 4xx/5xx generally: status only)
// There is NO greeting banner, so the command goes out as soon as the socket is up - waiting
// for one would hang every call. Every shape here came back off real servers: 2.3.2
// (`4de6d18f Dev`) and 2.5.0 (`69e8ad5 Stable`) on 2026-09-10, and again on 2.5.0 on 2026-09-22
// with TLS, CLS, CINF, THUMBNAIL, CG and a clip named `Jääkiekko` (the reason the wire is UTF-8
// here and no longer latin1: the name went out and came back intact).
//
// One connection per command. AMCP is stateless per command and a held-open socket is one more
// thing to recover; the Bridge keeps no connection state between requests.

import { connect, type Socket } from 'node:net';
import { StringDecoder } from 'node:string_decoder';
import { UsageError } from '../usageError.js';
import { AmcpTimeout, DEFAULT_TIMEOUT_MS, MAX_REPLY_BYTES, parseAmcp, type AmcpReply, type AmcpTarget } from './amcpText.js';

export * from './amcpText.js';

/** Open AMCP, send one line, read one response, close. */
export function amcpSend(target: AmcpTarget, command: string): Promise<AmcpReply> {
  if (/[\r\n]/.test(command)) {
    return Promise.reject(new UsageError('An AMCP command is one line - it may not contain CR or LF.'));
  }
  const timeoutMs = target.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  return new Promise<AmcpReply>((resolve, reject) => {
    let socket: Socket;
    let buffer = '';
    let bytes = 0;
    let settled = false;
    let written = false;
    let grace: NodeJS.Timeout | undefined;
    // UTF-8 can split across chunks; the decoder holds the partial character until the rest
    // arrives, where a per-chunk toString would have emitted a replacement character.
    const decoder = new StringDecoder('utf8');
    const done = (err: Error | null, reply?: AmcpReply) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (grace) clearTimeout(grace);
      socket?.destroy();
      if (err) reject(err);
      else resolve(reply!);
    };
    const timer = setTimeout(() => done(new AmcpTimeout(target, timeoutMs, written)), timeoutMs);
    try {
      socket = connect({ host: target.host, port: target.port });
    } catch (e) {
      done(e instanceof Error ? e : new Error(String(e)));
      return;
    }
    socket.setNoDelay(true);
    socket.on('connect', () => {
      socket.write(`${command}\r\n`, 'utf8');
      written = true;
    });
    socket.on('data', (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > MAX_REPLY_BYTES) {
        done(new Error(`${target.host}:${target.port} sent more than ${MAX_REPLY_BYTES} bytes in one reply.`));
        return;
      }
      buffer += decoder.write(chunk);
      const reply = parseAmcp(buffer);
      if (reply) done(null, reply);
      else if (!grace && buffer.includes('\r\n') && !buffer.startsWith('2')) {
        // A 4xx or 5xx status line arrived but the shape says an echo should follow. Give it a
        // moment, then answer with the status alone rather than hanging on a build that sends
        // nothing more. A 2xx never takes this road: a long TLS or CLS list arrives in several
        // chunks, and answering early would hand back an empty library as a success.
        grace = setTimeout(() => {
          const end = buffer.indexOf('\r\n');
          const status = buffer.slice(0, end);
          const code = Number.parseInt(status.trim().split(/\s+/)[0] ?? '', 10);
          done(null, { code: Number.isFinite(code) ? code : 0, status, lines: [] });
        }, 300);
      }
    });
    socket.on('error', (e) => done(e));
    socket.on('close', () => {
      if (settled) return;
      buffer += decoder.end();
      const reply = parseAmcp(buffer);
      if (reply) done(null, reply);
      else done(new Error(`${target.host}:${target.port} closed the connection without answering.`));
    });
  });
}
