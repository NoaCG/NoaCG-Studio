// WHICH BUILD THIS OPERATOR PAGE RUNS, TOLD TO THE SERVER (migration 0170; live-safe-migrations L5).
//
// A database function may be removed only when nothing running still calls it, so a page open on a
// published production says every five minutes which build it is and which Bridge versions it has
// reached. Nobody waits for the answer and nothing on the page reads it: a report that fails,
// hangs or meets a server without the function costs only that report.
//
// Pure: the send and the timers come in through arguments (scripts/client-seen.test.mjs).

/** How often a page reports. */
export const REPORT_EVERY_MS = 5 * 60_000;
/** The first report waits this long, so it never competes with the page's own start. */
export const FIRST_REPORT_MS = 5_000;
/** Reports skipped after a server answered that it has no such function: an hour. */
export const ABSENT_SKIPS = 11;

export type ClientRole = 'production' | 'multiview';

/** The Bridge versions reached since they were last reported. */
const bridges = new Set<string>();

/** A Bridge answered `/health` with this version (./playoutLink.ts); an old one gives none. */
export function noteBridge(version: unknown): void {
  bridges.add(typeof version === 'string' && version ? version : 'unknown');
}

export interface ClientReportIo {
  /** Never needed by the caller: `absent` is a server without the function. */
  send: (bridges: string[]) => Promise<'ok' | 'absent' | 'failed'>;
  setTimer: (ms: number, run: () => void) => () => void;
}

/** Reports until the returned stop is called. Never throws. */
export function startClientReport(io: ClientReportIo): () => void {
  let stopped = false;
  let cancel: () => void = () => {};
  let skips = 0;
  const arm = (ms: number) => {
    if (!stopped) cancel = io.setTimer(ms, () => void report());
  };
  const report = async () => {
    if (skips > 0) skips -= 1;
    else {
      const sent = [...bridges];
      try {
        const answer = await io.send(sent);
        // Kept until a report lands, so a Bridge heard during an outage is still told.
        if (answer === 'ok') sent.forEach((version) => bridges.delete(version));
        else if (answer === 'absent') skips = ABSENT_SKIPS;
      } catch {
        // a report missed; the next one says the same
      }
    }
    arm(REPORT_EVERY_MS);
  };
  arm(FIRST_REPORT_MS);
  return () => {
    stopped = true;
    cancel();
  };
}
