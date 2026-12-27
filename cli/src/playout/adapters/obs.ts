// The OBS adapter as the Bridge runs it: ./obsLogic.ts over obs-websocket, reading a source's page from the
// file or the address OBS names.

import { openSync, readSync, closeSync } from 'node:fs';
import type { ObsTarget } from '../protocol.js';
import { ObsConnection } from '../obsSocket.js';
import { obsConfigDirs, readObsSettings, type ObsSettingsRead } from '../obsSettings.js';
import { isLoopbackHost } from '../loopback.js';
import { obsAdapterOver, PAGE_HEAD_BYTES, type ObsAdapter, type ObsTimings, type PageReader } from './obsLogic.js';

export * from './obsLogic.js';

export interface ObsAdapterOptions {
  /** `--obs-config`: a portable OBS's config folder. */
  configDir?: string;
  /** For tests: settings without a config folder. */
  readSettings?: () => ObsSettingsRead;
  readPage?: PageReader;
  now?: () => number;
  timings?: Partial<ObsTimings>;
}

/** At most 64 KB of a local file OBS names, or of a page on this computer; nothing else is read. */
export const readPageHead: PageReader = async (where, isLocalFile, timeoutMs) => {
  try {
    if (isLocalFile) {
      const fd = openSync(where, 'r');
      try {
        const buf = Buffer.alloc(PAGE_HEAD_BYTES);
        const n = readSync(fd, buf, 0, PAGE_HEAD_BYTES, 0);
        return buf.subarray(0, n).toString('utf8');
      } finally {
        closeSync(fd);
      }
    }
    const u = new URL(where);
    if (!(u.protocol === 'http:' || u.protocol === 'https:') || !isLoopbackHost(u.hostname)) return null;
    const r = await fetch(u, { signal: AbortSignal.timeout(timeoutMs), redirect: 'manual' });
    if (!r.ok || !r.body) return null;
    // Stop at 64 KB or at </head>: a self-contained export is megabytes of inlined fonts after it.
    const reader = r.body.getReader();
    const decoder = new TextDecoder();
    let text = '';
    while (text.length < PAGE_HEAD_BYTES && !/<\/head>/i.test(text)) {
      const { done, value } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
    }
    await reader.cancel().catch(() => {});
    return text.slice(0, PAGE_HEAD_BYTES);
  } catch {
    return null;
  }
};

export function createObsAdapter(options: ObsAdapterOptions = {}): ObsAdapter {
  const readSettings = options.readSettings ?? (() => readObsSettings(obsConfigDirs(options.configDir)));
  return obsAdapterOver({
    line: ({ port }: ObsTarget, t) => new ObsConnection({ readSettings, port, now: options.now, requestTimeoutMs: t.requestMs, reopenGapMs: t.reopenGapMs }),
    readPage: options.readPage ?? readPageHead,
    now: options.now,
    timings: options.timings,
  });
}
