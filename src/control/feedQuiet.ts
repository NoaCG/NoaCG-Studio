// HAS THE DATA FEED GONE QUIET (#974)? The feed is Another system: what writes with the production's
// data key (docs/DATA_API.md). Graphics keep their last values when it stops, so stale figures look
// exactly like right ones; this says so to the operator and does nothing else. It is a status:
// nothing here sends, holds or changes a graphic.
//
// The server keeps when it last ACCEPTED a write (`data_received_at`, migration 0100): one that
// changed nothing and one held by Pause count, an operator's edit does not. The age is measured on
// the server's clock, and only up to the last read that answered: a page that cannot read says "Not
// checked" and calls no feed quiet that was not already, and a computer with a wrong clock is not
// warned.
//
// A feed that has never written is quiet from the moment the warning was chosen: the key may be wrong
// or the other system never started, and that is when the operator most needs telling.
//
// A connector's agent (migration 0104) moves the same time when its values change, but not when
// it reads and finds nothing new. With one in the production a long silence can be healthy, so no
// warning is given.

import { noacgReads, type Show } from '../model/shows.ts';
import { isApiPath, receivedWords } from './anotherSystem.ts';

/** The choices on the Another system card, in ms. */
export const QUIET_CHOICES: readonly number[] = [30_000, 60_000, 120_000, 300_000, 900_000, 3_600_000];

/** How often a page with the warning on reads the time. */
export const FEED_CHECK_MS = 10_000;

/** What the page knows. `readAt` and `receivedAt` are the server's clock, in ms. */
export interface FeedReading {
  paused: boolean;
  receivedAt: number | null;
  /** When the server was last asked and answered; null when its clock is not known. */
  readAt: number | null;
  /** Turns in a row without an answer since. */
  failed: number;
  /** The server's clock less this computer's, in ms. */
  offset: number;
}

/** A reading from the row's answer. `localNow` is when the row was asked for, on this computer's
 *  clock: the time an answer took is not silence. `offset` is null while the server's clock is not known. */
export function feedReading(row: { paused: boolean; receivedAt: string | null }, offset: number | null, localNow: number): FeedReading {
  const at = row.receivedAt === null ? NaN : Date.parse(row.receivedAt);
  return { paused: row.paused, receivedAt: Number.isFinite(at) ? at : null, readAt: offset === null ? null : localNow + offset, failed: 0, offset: offset ?? 0 };
}

export type FeedTone = 'ok' | 'paused' | 'warn';

/** One lost read says nothing; the second in a row does. */
export const feedUnchecked = (r: FeedReading): boolean => r.failed >= 2 || r.readAt === null;

/** A connector whose agent writes with the feed's own stamp. */
export const sharesFeedTime = (show: Pick<Show, 'sources'>): boolean => (show.sources ?? []).some((s) => s.kind === 'external' && !noacgReads(s));

/** The warning as chosen: how long, in ms, and since when on the server's clock. A choice saved before
 *  the time was kept counts as long ago. */
export interface QuietLimit {
  ms: number;
  since: number;
}

/** The quiet time that applies, or null: off, or a time that a connector shares. */
export const quietLimit = (show: Pick<Show, 'sources' | 'feedQuietMs' | 'feedQuietSince'>): QuietLimit | null =>
  show.feedQuietMs && !sharesFeedTime(show) ? { ms: show.feedQuietMs, since: show.feedQuietSince ?? 0 } : null;

/** Whether the production uses Another system at all, so its line has something to say. */
export const usesFeed = (show: Pick<Show, 'bindings' | 'feedQuietMs'>, reading: FeedReading | null): boolean =>
  !!reading && (reading.receivedAt !== null || !!show.feedQuietMs || Object.values(show.bindings ?? {}).some((fields) => Object.values(fields).some(isApiPath)));

export function feedTone(reading: FeedReading, limit: QuietLimit | null): FeedTone {
  if (reading.paused) return 'paused';
  if (limit === null || reading.readAt === null) return 'ok';
  return reading.readAt - (reading.receivedAt ?? limit.since) >= limit.ms ? 'warn' : 'ok';
}

/** "30 s", "2 min", "1 h". */
export const quietWords = (ms: number): string => (ms < 60_000 ? `${Math.floor(ms / 1000)} s` : ms < 3_600_000 ? `${Math.floor(ms / 60_000)} min` : `${Math.floor(ms / 3_600_000)} h`);

/** The line's words after "Another system · ". `localNow` is this computer's clock. */
export function feedWords(reading: FeedReading, limit: QuietLimit | null, localNow: number): string {
  const now = localNow + reading.offset;
  const { receivedAt } = reading;
  const said = receivedWords(receivedAt === null ? null : new Date(receivedAt).toISOString(), now);
  if (feedUnchecked(reading)) return receivedAt === null ? 'Not checked' : `Not checked · ${said}`;
  if (feedTone(reading, limit) === 'warn') return receivedAt === null ? 'Nothing has arrived yet' : `No data for ${quietWords(now - receivedAt)}`;
  return reading.paused ? `Paused · ${said}` : said;
}
