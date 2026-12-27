/**
 * WHICH ROWS OF THE LOG ARE LATE (#4619). A page whose connection was gone while it was hidden, or
 * that only polled, reads old commands once it is shown again, and each would play its entrance or
 * exit on air, minutes late. A row read from the log is late when it was sent before the page was
 * shown again; the stage then runs it at the time it was sent (stage.ts `lateRows`).
 *
 * Late until ONE read that began after the return has reached the log's end: the first read often
 * fails, and the retry, the rejoin or the poll brings the rows. A row from the live channel is never
 * late, and a page that was never hidden has no late rows. While the page is still hidden every row
 * read from the log runs at the time it was sent.
 *
 * WHEN A ROW WAS SENT, on this computer's clock: the server's time of it, corrected by the smallest
 * delay the last live rows showed, and never before the log was last known to be read to its end.
 * With no live row seen yet there is nothing to correct with, and only that bound holds. If every
 * live row seen was itself held up (a computer that slept), an old row looks newer until the next.
 */
export interface Lateness {
  /** The page is hidden, or shown again. */
  visible: (shown: boolean) => void;
  /** A read of the log begins; `level` when one has reached its end and its rows are applied. */
  reading: () => void;
  level: () => void;
  /** A row the live channel delivered: it shows how far the clocks are apart. */
  live: (createdAt: string | undefined) => void;
  /** When a row read from the log was sent, or null when it is not late. */
  sentAt: (createdAt: string | undefined) => number | null;
}

/** How many live rows the clock difference is read from: a computer's clock can be corrected. */
const DELAYS = 20;

export function createLateness(shown: boolean, now: () => number = Date.now): Lateness {
  let hidden = !shown;
  /** When the page was shown again, until a read since then has reached the log's end. */
  let returnedAt: number | null = null;
  let readFrom = now();
  let levelAt = readFrom;
  const delays: number[] = [];
  const time = (createdAt: string | undefined) => (createdAt === undefined ? NaN : Date.parse(createdAt));
  return {
    visible: (on) => {
      if (on && hidden) returnedAt = now();
      hidden = !on;
    },
    reading: () => {
      readFrom = now();
    },
    level: () => {
      levelAt = readFrom;
      if (returnedAt !== null && readFrom >= returnedAt) returnedAt = null;
    },
    live: (createdAt) => {
      const delay = now() - time(createdAt);
      if (!Number.isFinite(delay)) return;
      delays.push(delay);
      if (delays.length > DELAYS) delays.shift();
    },
    sentAt: (createdAt) => {
      if (!hidden && returnedAt === null) return null;
      const sent = time(createdAt);
      if (!Number.isFinite(sent)) return null;
      const at = Math.min(now(), Math.max(levelAt, sent + (delays.length ? Math.min(...delays) : 0)));
      return hidden || at < returnedAt! ? at : null;
    },
  };
}
