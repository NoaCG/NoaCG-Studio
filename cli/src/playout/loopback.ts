// What counts as this computer, in one place: the Bridge's own Host and Origin checks
// (./server.ts) and the OBS adapter's page reads (./adapters/obs.ts) ask the same question.

import { isIP } from 'node:net';

const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost', '0:0:0:0:0:0:0:1']);

/** A host name or address on this computer. Brackets and an IPv6 zone are ignored. */
export function isLoopbackHost(host: string): boolean {
  const bare = host.replace(/^\[|\]$/g, '').split('%')[0];
  if (LOOPBACK.has(bare)) return true;
  // 127.0.0.0/8 is all loopback, and a machine may well use 127.0.0.2.
  return isIP(bare) === 4 && bare.startsWith('127.');
}

/** A request's Host header names this computer. A page on another site that points a name at
 *  127.0.0.1 still sends its own name here, which is how such a request is told apart. */
export function isLoopbackHostHeader(header: string | undefined): boolean {
  if (!header) return false;
  const host = header.startsWith('[') ? header.slice(0, header.indexOf(']') + 1) : header.split(':')[0];
  return isLoopbackHost(host);
}
