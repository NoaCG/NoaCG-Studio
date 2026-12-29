/**
 * WHEN A PUBLISHED PRODUCTION WAS LAST USED, AND WHETHER IT MAY STOP (#2304).
 *
 * A publication stays up until its owner takes it down (docs/CLOUD_PLAYOUT.md, "Publication
 * lifecycle"), so the productions list says when each one was last used and marks the ones nobody
 * has used for a month. Nothing here takes anything down: "Stop publishing" is a press, and it is
 * refused while an output may still be on air, or asked about once when nothing says one is (#4387).
 *
 * Pure, so the rules are proven in Node (scripts/published-use.test.mjs).
 */

import { readLiveCue } from './liveCue.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Unused this long, a published production gets its quiet mark. */
export const UNUSED_DAYS = 30;
/** With no report for this long and nothing on air, Stop publishing goes ahead without a question. */
export const ON_AIR_WINDOW_MS = DAY_MS;
/** With no report for this long, no output is reporting. An output beats every minute, and only every
 *  5 minutes once it has had no command for a day (output/checkin.ts): at five minutes flat a
 *  connected, waiting output would read as gone between two beats. The longest gap of a healthy one
 *  is 6 min 20 s, and this is livePath.ts OUTPUT_FRESH_MS. */
export const OUTPUT_SILENT_MS = 7.5 * 60_000;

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

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * The graphics on air as `control_show_resolve` answered, or null when that cannot be told.
 * `live_cue` holds the cue on each layer of the output; `graphics` holds the heads, whose `on` also
 * covers a graphic played with no cue. `live` holds the output's own reports: one for a graphic the
 * heads say nothing about can be a picture kept up across a republish, which starts the heads
 * empty, or only typed text, so it makes the answer null. So does any shape this cannot read.
 * What plays on a CasparCG, vMix, OBS or OGraf server is not on this record at all, and stopping
 * sends it nothing.
 */
export function onAirFrom(answer: unknown): string[] | null {
  if (!isObject(answer)) return null;
  const { live_cue: cue, graphics: heads, live } = answer;
  // An instance with no command sequence yet keeps no heads, and one with no cue taken sends null.
  if (!isObject(heads) || cue === undefined || (cue !== null && !isObject(cue))) return null;
  if (isObject(cue) && typeof cue.v === 'number' && cue.v >= 2 && !isObject(cue.layers)) return null;
  const said = (name: string): boolean | undefined => {
    const head = heads[name];
    return isObject(head) && typeof head.on === 'boolean' ? head.on : undefined;
  };
  const on = [...new Set([...Object.keys(readLiveCue(cue)), ...Object.keys(heads).filter((name) => said(name))])];
  if (on.length) return on;
  return isObject(live) && Object.keys(live).some((name) => said(name) === undefined) ? null : [];
}

/** What the server said at the press. */
export interface StopFacts {
  outputSeenAt: string | null | undefined;
  /** `onAirFrom`: the graphics on air, or null when that is not known. */
  onAir: string[] | null;
  /** The server's clock, or null when it did not answer. The heartbeat is the server's time, so a
   *  silence of minutes is never judged by this computer's clock, which may be wrong. */
  serverNow: number | null;
}

/** `ask`: the person decides, on what `message` says. */
export type StopVerdict = { kind: 'go' } | { kind: 'refused' | 'ask'; message: string };

/** "14:05", "yesterday at 14:05", or the date and time when it is further away. */
function clockText(at: number, now: number): string {
  const time = new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const start = (ms: number) => new Date(ms).setHours(0, 0, 0, 0);
  const days = Math.round((start(at) - start(now)) / DAY_MS);
  if (days === 0) return time;
  return `${days === 1 ? 'tomorrow' : days === -1 ? 'yesterday' : new Date(at).toLocaleDateString()} at ${time}`;
}

/** "Bug", or "Bug", "Logo" and 2 more. */
function namesText(names: string[]): string {
  const shown = names.slice(0, 3).map((n) => `"${n}"`);
  if (names.length > 3) return `${shown.join(', ')} and ${names.length - 3} more`;
  return shown.length > 1 ? `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}` : shown[0];
}

/** Whether Stop publishing goes ahead, is refused, or is asked about. Every refusal says when
 *  stopping becomes possible. `alwaysAsk` turns going ahead into a question. `localNow` decides the one-day rule only where the server gave no time. */
export function stopVerdict({ outputSeenAt, onAir, serverNow }: StopFacts, localNow: number, alwaysAsk = false): StopVerdict {
  const seen = time(outputSeenAt);
  const now = serverNow ?? localNow;
  const dayQuiet = seen !== null && now - seen >= ON_AIR_WINDOW_MS;
  if (dayQuiet && onAir?.length === 0 && !alwaysAsk) return { kind: 'go' };
  if (seen !== null && !dayQuiet) {
    const free = clockText(seen + ON_AIR_WINDOW_MS, now);
    if (serverNow === null) {
      return { kind: 'refused', message: `Could not check whether an output is still open. Try again. If that keeps failing, you can stop publishing from ${free}, a day after the last report.` };
    }
    if (now - seen < OUTPUT_SILENT_MS) {
      return { kind: 'refused', message: `Its output may be on air: last report ${clockText(seen, now)}. You can stop publishing once every output has been closed for ${Math.ceil(OUTPUT_SILENT_MS / 60_000)} minutes.` };
    }
    if (onAir?.length) {
      return { kind: 'refused', message: `NoaCG has ${namesText(onAir)} on air. Take every graphic off in the production, OBS scene graphics included, and then you can stop publishing. Otherwise you can from ${free}.` };
    }
  }
  const quiet = seen === null ? 'No output has reported since it was published' : `No output has reported since ${clockText(seen, now)}`;
  const known = !onAir
    ? 'but NoaCG cannot tell whether a graphic is on air.'
    : onAir.length ? `but NoaCG still has ${namesText(onAir)} on air.` : 'and NoaCG has no graphic on air.';
  return {
    kind: 'ask',
    message:
      `${quiet}, ${known} Playout servers such as CasparCG are not checked. ` +
      'An output that lost its connection can still show a graphic, and after this you cannot take it off from NoaCG.\n' +
      'The output, join and presenter links stop working until you publish again. ' +
      'Audience questions and votes and the live data are deleted, and the address for sending data changes.',
  };
}

/** Why deleting is refused, or null when it may go ahead (#4405): only while an output is open, by the
 *  same silence as `stopVerdict`. A production left published, or with a graphic left on long ago,
 *  is deleted all the same: nobody unpublishes first. `name` says which production, where the press
 *  deletes several. */
export function deleteRefusal({ outputSeenAt, serverNow }: Omit<StopFacts, 'onAir'>, localNow: number, name?: string): string | null {
  const seen = time(outputSeenAt);
  const now = serverNow ?? localNow;
  if (seen === null || now - seen >= ON_AIR_WINDOW_MS) return null;
  const its = name ? `the output of "${name}"` : 'its output';
  if (serverNow === null) {
    return `Could not check whether ${its} is still open. Try again. If that keeps failing, you can delete from ${clockText(seen + ON_AIR_WINDOW_MS, now)}, a day after the last report.`;
  }
  if (now - seen >= OUTPUT_SILENT_MS) return null;
  return `${its[0].toUpperCase()}${its.slice(1)} may still be open: last report ${clockText(seen, now)}. You can delete once every output has been closed for ${Math.ceil(OUTPUT_SILENT_MS / 60_000)} minutes.`;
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
