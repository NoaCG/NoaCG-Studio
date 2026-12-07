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
