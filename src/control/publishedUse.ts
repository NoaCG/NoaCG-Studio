/**
 * WHEN A PUBLISHED PRODUCTION WAS LAST USED, AND WHETHER IT MAY STOP (#2304).
 *
 * A publication stays up until its owner takes it down (docs/CLOUD_PLAYOUT.md, "Publication
 * lifecycle"), so the productions list says when each one was last used and marks the ones nobody
 * has used for a month. Nothing here takes anything down: "Stop publishing" is a press, and it is
 * refused while an output may still be on air.
 *
 * Pure, so the three rules are proven in Node (scripts/published-use.test.mjs).
 */

const DAY_MS = 24 * 60 * 60 * 1000;
/** Unused this long, a published production gets its quiet mark. */
export const UNUSED_DAYS = 30;
/** An output that reported this recently may be on air: Stop publishing is refused. */
export const ON_AIR_WINDOW_MS = DAY_MS;

/** What says a published production was used: the output's heartbeat (`output_seen_at`), the
 *  newest row of its command log, and its last publication. */
export interface UseSignals {
  outputSeenAt?: string | null;
  lastCommandAt?: string | null;
  publishedAt?: string | null;
}

const time = (iso: string | null | undefined): number | null => {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : null;
};

/** The latest of the signals, or null when none is known. A publish counts: it is somebody
 *  putting the production up, or changing it while it is up. */
export function lastUse(signals: UseSignals): string | null {
  let best: number | null = null;
  for (const iso of [signals.outputSeenAt, signals.lastCommandAt, signals.publishedAt]) {
    const t = time(iso);
    if (t !== null && (best === null || t > best)) best = t;
  }
  return best === null ? null : new Date(best).toISOString();
}

/** A published row this account can read: its id, the output's heartbeat, and when its current
 *  publication was written. */
export interface PublishedRow {
  id: string;
  outputSeenAt: string | null;
  publishedAt: string | null;
}

/** The row as the server answers `id, output_seen_at, ver:published_ver`. The publication's time is
 *  the stamp's `at` (payloadVersion.ts), which every publish that changes what outputs show writes,
 *  automatic ones included: the local record's `publishedAt` moves only on a full publish from this
 *  device, so a production live-published today would otherwise read as unused. */
export function publishedRowFrom(raw: { id: string; output_seen_at?: string | null; ver?: unknown }): PublishedRow {
  const at = raw.ver && typeof raw.ver === 'object' ? (raw.ver as { at?: unknown }).at : undefined;
  return { id: raw.id, outputSeenAt: raw.output_seen_at ?? null, publishedAt: typeof at === 'string' ? at : null };
}

/** Whole days since `iso`, or null when it is unknown. */
export function daysSince(iso: string | null | undefined, now: number): number | null {
  const t = time(iso);
  return t === null ? null : Math.max(0, Math.floor((now - t) / DAY_MS));
}

/** Unused for at least UNUSED_DAYS. An unknown last use is never marked: a mark must be earned. */
export function isUnused(last: string | null | undefined, now: number): boolean {
  const days = daysSince(last, now);
  return days !== null && days >= UNUSED_DAYS;
}

/** Why Stop publishing is refused, or null when it may go ahead. */
export function stopRefusal(outputSeenAt: string | null | undefined, now: number): string | null {
  const t = time(outputSeenAt);
  if (t === null || now - t >= ON_AIR_WINDOW_MS) return null;
  return 'Its output reported in the last day, so it may still be on air.';
}

/** Calendar days between `iso` and `now` in this browser's time zone: yesterday at 23:00 is
 *  "yesterday" at 08:00 today, though fewer than 24 hours have passed. */
function calendarDaysSince(iso: string, now: number): number {
  const startOf = (ms: number) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };
  return Math.max(0, Math.round((startOf(now) - startOf(Date.parse(iso))) / DAY_MS));
}

/** The list's words for a last use: "Last used today", "Last used 3 days ago", or the quiet mark's
 *  "Not used for 45 days" (elapsed days, as `isUnused` counts them). */
export function lastUseText(last: string | null | undefined, now: number): string | null {
  const elapsed = daysSince(last, now);
  if (elapsed === null || !last) return null;
  if (elapsed >= UNUSED_DAYS) return `Not used for ${elapsed} days`;
  const days = calendarDaysSince(last, now);
  if (days === 0) return 'Last used today';
  return days === 1 ? 'Last used yesterday' : `Last used ${days} days ago`;
}
