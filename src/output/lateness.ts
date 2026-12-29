/**
 * WHICH ROWS OF THE LOG ARE LATE (#4619). A page whose connection was gone while it was hidden, or
 * that only polled, reads old commands once it is shown again, and each would play its entrance or
 * exit on air, minutes late. A row read from the log is late when it was sent before the page was
 * shown again; the stage then runs it at the time it was sent (stage.ts `lateRows`).
 *
 * Late until ONE read that began after the return has reached the log's end: the first read often
 * fails, and the retry, the rejoin or the poll brings the rows. By this rule a row from the live channel is
 * never late, and a page that was never hidden has no late rows. While the page is still hidden every row
 * read from the log runs at the time it was sent.
 *
 * WHEN A ROW WAS SENT, on this computer's clock: the server's time of it, corrected by the smallest
 * delay the last live rows showed, and never before the log was last known to be read to its end.
 * A read row from the future corrects a clock that is behind. With no live row seen yet, one that is
 * ahead has nothing to correct it, and only that bound holds. If every
 * live row seen was itself held up (a computer that slept), an old row looks newer until the next.
 *
 * A PAGE THAT STAYED VISIBLE and lost its connection (#5017) reads old commands too. A missed Take,
 * step or Out animates there: it brings the picture to what is on air now. An EVENT, a goal, is over:
 * `catchUpTimes` says which rows run at the time they were sent because of one.
 */
import { ENTRANCE_MS } from './hold.ts';
import type { SeqRowLike } from '../control/seqFollow.ts';

export interface Lateness {
  /** The page is hidden, or shown again. */
  visible: (shown: boolean) => void;
  /** A read of the log begins; `level` when one has reached its end and its rows are applied. */
  reading: () => void;
  level: () => void;
  /** A row the live channel delivered: it shows how far the clocks are apart. */
  live: (createdAt: string | undefined) => void;
  /** A row a read brought: one from the future shows that this computer's clock is behind. */
  read: (createdAt: string | undefined) => void;
  /** When a row read from the log was sent, or null when it is not late. */
  sentAt: (createdAt: string | undefined) => number | null;
  /** When a row was sent as far as this page can tell, whether or not it was ever hidden, or null
   *  when it cannot tell. A `live` row is judged only against one that came lately. */
  sent: (createdAt: string | undefined, live: boolean) => number | null;
}

/** How many live rows the clock difference is read from: a computer's clock can be corrected. */
const DELAYS = 20;
/** `sent` judges a live row by those this recent: over longer, clocks drift apart unseen. */
const RECENT_MS = 600_000;
/** This computer's clock moved against its steady one by this much: it was set, or it slept. */
const JUMP_MS = 1_000;

export function createLateness(shown: boolean, now: () => number = Date.now, steady: () => number = () => performance.now()): Lateness {
  let hidden = !shown;
  /** When the page was shown again, until a read since then has reached the log's end. */
  let returnedAt: number | null = null;
  let readFrom = now();
  let levelAt = readFrom;
  /** A read has reached the log's end. Until one has, `levelAt` is only when this page opened. */
  let reached = false;
  const delays: number[] = [];
  /** What `sent` goes by: delays that no change of this computer's clock, nor an old row that a
   *  stalled connection let go, has spoiled. */
  let seen: { delay: number; at: number; clock: number }[] = [];
  const see = (delay: number) => {
    seen.push({ delay, at: now(), clock: now() - steady() });
    if (seen.length > DELAYS) seen.shift();
  };
  /** The smallest delay to go by: the recent ones first, any other for a row that was read. */
  const usual = (live: boolean): number | null => {
    seen = seen.filter((s) => Math.abs(now() - steady() - s.clock) < JUMP_MS);
    const recent = seen.filter((s) => now() - s.at < RECENT_MS);
    const by = recent.length || live ? recent : seen;
    return by.length ? Math.min(...by.map((s) => s.delay)) : null;
  };
  const time = (createdAt: string | undefined) => (createdAt === undefined ? NaN : Date.parse(createdAt));
  const sample = (delay: number) => {
    delays.push(delay);
    if (delays.length > DELAYS) delays.shift();
  };
  const sentLately = (createdAt: string | undefined, live: boolean) => {
    const sent = time(createdAt);
    const delay = usual(live);
    if (!Number.isFinite(sent) || (live && delay === null)) return null;
    return Math.min(now(), Math.max(reached ? levelAt : -Infinity, sent + (delay ?? 0)));
  };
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
      reached = true;
      if (returnedAt !== null && readFrom >= returnedAt) returnedAt = null;
    },
    live: (createdAt) => {
      const delay = now() - time(createdAt);
      if (!Number.isFinite(delay)) return;
      const sent = sentLately(createdAt, true);
      if (sent === null || now() - sent <= ENTRANCE_MS) see(delay);
      sample(delay);
    },
    read: (createdAt) => {
      const delay = now() - time(createdAt);
      if (delay < Math.min(0, ...delays)) sample(delay);
      if (delay < Math.min(0, usual(false) ?? 0)) see(delay);
    },
    sentAt: (createdAt) => {
      if (!hidden && returnedAt === null) return null;
      const sent = time(createdAt);
      if (!Number.isFinite(sent)) return null;
      const at = Math.min(now(), Math.max(levelAt, sent + (delays.length ? Math.min(...delays) : 0)));
      return hidden || at < returnedAt! ? at : null;
    },
    sent: sentLately,
  };
}

/** `catchUpTimes`' word for a row that runs now, in one task with the old ones before it. A number
 *  the page clamps to its own now, so a row that waits for a font or a measurement loses nothing. */
export const NOW = Infinity;

const COMMANDS = new Set(['update', 'play', 'stop', 'next', 'step', 'event', 'snap']);

/**
 * WHEN EACH ROW OF ONE BATCH RUNS (#4619, #5017): at a time, or null for as it always did.
 *
 * `lateness.sentAt` answers first. Then, for a graphic with an event that is OVER (sent more than
 * ENTRANCE_MS ago), all its rows go together, so nothing between them is drawn: up to its last such
 * event, with the values that directly follow it (a goal's score), at the time they were sent; what
 * comes after, now, with its animation. A graphic that was off air and is off air again at the end
 * is not drawn at all, so its last Out keeps its time too. A package's clock cannot be moved, so its
 * rows are left as they were; one this output has not read yet is not known as one, and lands.
 */
export function catchUpTimes(
  rows: readonly (SeqRowLike & { created_at?: string })[],
  live: boolean,
  lateness: Pick<Lateness, 'sentAt' | 'sent'>,
  graphics: { onAir: (graphic: string) => boolean; isPackage: (graphic: string) => boolean },
  now: () => number = Date.now,
): (number | null)[] {
  const times = rows.map((row) => (live ? null : lateness.sentAt(row.created_at)));
  const sent = (i: number) => lateness.sent(rows[i].created_at, live);
  const isOver = (i: number) => {
    const at = rows[i].msg.t === 'event' && times[i] === null ? sent(i) : null;
    return at !== null && now() - at > ENTRANCE_MS;
  };
  const byGraphic = new Map<string, number[]>();
  rows.forEach((row, i) => {
    if (!COMMANDS.has(row.msg.t) || graphics.isPackage(row.graphic)) return;
    const own = byGraphic.get(row.graphic);
    if (own) own.push(i);
    else byGraphic.set(row.graphic, [i]);
  });
  for (const [graphic, own] of byGraphic) {
    let past = own.length;
    while (past > 0 && !isOver(own[past - 1])) past -= 1;
    if (past === 0) continue;
    while (past < own.length && rows[own[past]].msg.t === 'update') past += 1;
    const last = own.map((i) => rows[i].msg.t).filter((t) => t === 'play' || t === 'snap' || t === 'stop').pop();
    const unseen = last === 'stop' && !graphics.onAir(graphic);
    own.forEach((i, n) => (times[i] ??= n < past || unseen ? sent(i) ?? NOW : NOW));
  }
  return times;
}
