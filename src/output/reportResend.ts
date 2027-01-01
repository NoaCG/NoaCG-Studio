// A REPORT THAT WAS NOT STORED IS SENT AGAIN (#5338).
//
// The output says what each graphic did once, when it did it. A report the database refused for a
// moment (the production's command head held for over a second, 55P03) or that the network lost was
// gone: the production page kept the old line, and a restart read the old report.
//
// 1. Nothing old is sent. A resend asks the page to write the graphic's report anew, from what it
//    holds then, and only once the page has read the log to its end: an output back from a broken
//    connection has not run what it missed, and its state may not go over another output's.
// 2. Only the newest report of a graphic asks for one, and not when another output has reported the
//    graphic from as far in the log. A graphic leaves the list when a newer report of it is written.
// 3. One request at a time for the whole page, and longer waits while they fail, so a database that
//    is down is asked about twice a minute, however many graphics wait.
// 4. A report written while a resend of the same graphic is out may reach the database before it.
//    So that graphic is written once more after both are answered.
//
// Nothing here runs, holds or waits for a command: it only writes reports.
// Pure: the clock, the timers and the page come in through arguments (scripts/output-report-resend.test.mjs).

import type { ReportAnswer } from '../control/failedSends';

export const FIRST_WAIT_MS = 2_000;
export const LONGEST_WAIT_MS = 30_000;
/** Between two graphics once the database takes them: Takes need the same row. */
export const NEXT_WAIT_MS = 1_000;

interface Sent {
  /** How far in the log the graphic had run when it was written. */
  ran: number;
  answered: boolean;
  /** Another output reported the graphic from as far or further. */
  covered: boolean;
  /** Written again whatever its answer is (4). */
  again: boolean;
  /** When an answer was given up on: the log must have been read since. Null when the database answered. */
  lostAt: number | null;
}

export interface ReportResend {
  /** Every report that goes out, a resend too. */
  sent(graphic: string, ran: number, answer: Promise<ReportAnswer>): void;
  /** Another output's report of the graphic arrived on the log. */
  heard(graphic: string, ran: number): void;
  /** The graphic is gone. */
  forget(graphic: string): void;
  /** Another log began: nothing from before it is written into it. */
  reset(): void;
  /** A read of the log is asked. */
  reading(): void;
  /** It reached the end of the log. */
  level(): void;
}

export function createReportResend(page: {
  /** Write the graphic's report as it is now, through `sent`. False when it may not report now. */
  write: (graphic: string) => boolean;
  /** Whether the log's live channel is joined now. */
  joined: () => boolean;
  now?: () => number;
  later?: (run: () => void, ms: number) => void;
  random?: () => number;
}): ReportResend {
  const now = page.now ?? Date.now;
  const later = page.later ?? ((run, ms) => void setTimeout(run, ms));
  const random = page.random ?? Math.random;
  const newest = new Map<string, Sent>();
  const waiting = new Map<string, Sent>();
  /** The resend that is out. */
  let out: { graphic: string; report: Sent; overtaken: boolean } | null = null;
  let writing: string | null = null;
  let timed = false;
  let wait = FIRST_WAIT_MS;
  let asked = 0;
  /** When the last read was asked, if it reached the end of the log: null while one is out, and
   *  after one that did not get there. */
  let read: number | null = null;
  const upToDate = (lostAt: number | null) => page.joined() && read !== null && (lostAt === null || read > lostAt);

  const schedule = (ms: number) => {
    if (timed || out || waiting.size === 0) return;
    timed = true;
    // Spread, so that the outputs of a production do not ask together.
    later(next, ms * (0.75 + random() / 2));
  };
  const next = () => {
    timed = false;
    if (out) return;
    for (const [graphic, report] of waiting) {
      if (!upToDate(report.lostAt)) continue;
      writing = graphic;
      try {
        if (page.write(graphic)) return;
      } finally {
        writing = null;
      }
    }
    schedule(wait);
  };
  const park = (graphic: string, report: Sent, lostAt: number | null) => {
    if (newest.get(graphic) !== report || report.covered) return;
    report.lostAt = lostAt;
    waiting.set(graphic, report);
  };

  return {
    sent(graphic, ran, answer) {
      const report: Sent = { ran, answered: false, covered: false, again: false, lostAt: null };
      newest.set(graphic, report);
      waiting.delete(graphic);
      if (writing === graphic) out = { graphic, report, overtaken: false };
      else if (out && out.graphic === graphic) out.overtaken = true;
      const settle = (said: ReportAnswer) => {
        report.answered = true;
        const failed = said === 'busy' || said === 'unanswered';
        if (failed || report.again) park(graphic, report, said === 'unanswered' ? now() : null);
        if (!out || out.report !== report) {
          schedule(wait);
          return;
        }
        const last = newest.get(graphic);
        if (out.overtaken && last) {
          if (!last.answered) last.again = true;
          else if (!waiting.has(graphic)) park(graphic, last, said === 'unanswered' ? now() : null);
        }
        out = null;
        wait = failed ? Math.min(LONGEST_WAIT_MS, wait * 2) : FIRST_WAIT_MS;
        schedule(failed ? wait : NEXT_WAIT_MS);
      };
      answer.then(settle, () => settle('unanswered'));
    },
    heard(graphic, ran) {
      const report = newest.get(graphic);
      if (!report || ran < report.ran) return;
      report.covered = true;
      waiting.delete(graphic);
    },
    forget(graphic) {
      newest.delete(graphic);
      waiting.delete(graphic);
    },
    reset() {
      newest.clear();
      waiting.clear();
    },
    reading() {
      asked = now();
      read = null;
    },
    level() {
      read = asked;
    },
  };
}
