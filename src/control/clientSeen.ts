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
/** The first report waits this long, so it never competes with the page's own start; so does the
 *  report of a Bridge just heard, so a page closed soon after has still told. */
export const SOON_MS = 5_000;
/** Reports skipped after a server answered that it has no such function: an hour. */
export const ABSENT_SKIPS = 11;
/** How long a report may take before it is given up. */
export const GIVE_UP_MS = 10_000;

export type ClientRole = 'production' | 'multiview';
/** `absent` is a server without the function. */
export type ReportAnswer = 'ok' | 'absent' | 'failed';

/** The version each Bridge address last answered with. Told in every report, not once: a page goes
 *  on using a Bridge without asking its version again. */
const bridges = new Map<string, string>();
const heard = new Set<() => void>();

/** A Bridge at `address` answered `/health` with this version (./playoutLink.ts); an old one gives none. */
export function noteBridge(address: string, version: unknown): void {
  const said = typeof version === 'string' && version ? version : 'unknown';
  if (bridges.get(address) === said) return;
  bridges.set(address, said);
  heard.forEach((tell) => tell());
}

export interface ClientReportIo {
  /** Must settle: the next report is armed only then (`reportWithin`). */
  send: (bridges: string[]) => Promise<ReportAnswer>;
  setTimer: (ms: number, run: () => void) => () => void;
}

/** The whole send, given up after `ms`: signing in and loading the client can hang before any
 *  request the signal could cancel. */
export function reportWithin(ms: number, send: (signal: AbortSignal) => Promise<ReportAnswer>): Promise<ReportAnswer> {
  const giveUp = new AbortController();
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<ReportAnswer>((resolve) => {
    timer = setTimeout(() => {
      giveUp.abort();
      resolve('failed');
    }, ms);
  });
  return Promise.race([send(giveUp.signal), late]).finally(() => clearTimeout(timer));
}

/** Reports until the returned stop is called. Never throws. */
export function startClientReport(io: ClientReportIo): () => void {
  let stopped = false;
  let cancel: () => void = () => {};
  let skips = 0;
  let sending = false;
  /** A Bridge was heard while a report was out. */
  let owed = false;
  const arm = (ms: number) => {
    cancel();
    cancel = stopped ? () => {} : io.setTimer(ms, () => void report());
  };
  const report = async () => {
    if (skips > 0) skips -= 1;
    else {
      sending = true;
      owed = false;
      try {
        if ((await io.send([...new Set(bridges.values())])) === 'absent') skips = ABSENT_SKIPS;
      } catch {
        // a report missed; the next one says the same
      }
      sending = false;
    }
    arm(owed && skips === 0 ? SOON_MS : REPORT_EVERY_MS);
  };
  const tell = () => {
    if (sending) owed = true;
    else if (skips === 0) arm(SOON_MS);
  };
  heard.add(tell);
  arm(SOON_MS);
  return () => {
    stopped = true;
    heard.delete(tell);
    cancel();
  };
}
