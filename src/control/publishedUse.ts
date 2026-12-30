/**
 * WHEN A PUBLISHED PRODUCTION WAS LAST USED, AND WHETHER IT MAY STOP (#2304).
 *
 * A publication stays up until its owner takes it down (docs/CLOUD_PLAYOUT.md, "Publication
 * lifecycle"), so the productions list says when each one was last used and marks the ones nobody
 * has used for a month. Nothing here takes anything down: "Stop publishing" is a press that always
 * asks, and what is on air makes the question stronger, never a refusal (#5041).
 *
 * Pure, so the rules are proven in Node (scripts/published-use.test.mjs).
 */

import { readLiveCue } from './liveCue.ts';
import { epochTag, ranFor, readRun } from './runReport.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Unused this long, a published production gets its quiet mark. */
export const UNUSED_DAYS = 30;
/** With no report for this long, a delete goes ahead without the server's clock. */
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

/** What `control_show_resolve` says is on air. */
export interface Air {
  /** A cue on the graphic's layer, or a head that says on. */
  on: string[];
  /** Reported by an output while the heads say nothing about it: a picture kept up across a
   *  republish, which starts the heads empty, or only typed text. */
  maybe: string[];
  /** Of `on`, those an output last reported off: a card that clears itself, or a Take not run yet. */
  reportedOff: string[];
}

/** An output's report of a graphic that stands where it starts, off air. */
const reportsOff = (report: unknown): boolean => {
  const state = isObject(report) && isObject(report.state) ? report.state : null;
  // A hand-written graphic with no state machine says only whether it is shown (./selfClear.ts rule 2).
  return !!state && (isObject(state.groups) ? state.groups.main === 'off' : state.shown === false);
};

/**
 * The graphics on air, or null for an answer this cannot read. `live_cue` holds the cue on each
 * layer of the output, `graphics` the heads, whose `on` also covers a graphic played with no cue,
 * and `live` the output's own reports. What plays on a CasparCG, vMix, OBS or OGraf server is not on
 * this record at all.
 */
export function airFrom(answer: unknown): Air | null {
  if (!isObject(answer)) return null;
  const { live_cue: cue, graphics: heads, live } = answer;
  // An instance with no command sequence yet keeps no heads, and one with no cue taken sends null.
  if (!isObject(heads) || cue === undefined || (cue !== null && !isObject(cue))) return null;
  if (isObject(cue) && typeof cue.v === 'number' && cue.v >= 2 && !isObject(cue.layers)) return null;
  const said = (name: string): boolean | undefined => {
    const head = heads[name];
    return isObject(head) && typeof head.on === 'boolean' ? head.on : undefined;
  };
  const on = [...new Set([...Object.keys(readLiveCue(cue)), ...Object.keys(heads).filter((name) => said(name))])].sort();
  const reports = isObject(live) ? live : {};
  const maybe = Object.keys(reports).filter((name) => said(name) === undefined && !on.includes(name) && !reportsOff(reports[name])).sort();
  return { on, maybe, reportedOff: on.filter((name) => reportsOff(reports[name])) };
}

/** What the server said at the press. */
export interface StopFacts {
  outputSeenAt: string | null | undefined;
  /** `airFrom`, or null when that is not known. */
  air: Air | null;
  /** The server's clock, or null when it did not answer. The heartbeat is the server's time, so a
   *  silence of minutes is never judged by this computer's clock, which may be wrong. */
  serverNow: number | null;
}

/** What a yes covers: the graphics that the question named, and whether it could tell. */
export interface Agreed {
  names: string[];
  known: boolean;
  /** "Stop without taking it off": the picture may stay. */
  force?: boolean;
}

/** The question. `strong`: a graphic is on air, and keeping it published is the easy choice. */
export interface StopQuestion {
  message: string;
  yes: string;
  strong: boolean;
  agree: Agreed;
}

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

/** Whether an output is open now: `null` when the server gave no time to judge its last report by. */
export function outputOpen({ outputSeenAt, serverNow }: Pick<StopFacts, 'outputSeenAt' | 'serverNow'>): boolean | null {
  const seen = time(outputSeenAt);
  if (seen === null) return false;
  return serverNow === null ? null : serverNow - seen < OUTPUT_SILENT_MS;
}

const LINKS =
  'The output, join and presenter links stop working until you publish again. ' +
  'Audience questions and votes and the live data are deleted, and the address for sending data changes.';

/** The question Stop publishing puts, always (#5041): what is on air, what a viewer sees, what goes.
 *  `localNow` words the last report where the server gave no time. */
export function stopQuestion({ outputSeenAt, air, serverNow }: StopFacts, localNow: number): StopQuestion {
  const seen = time(outputSeenAt);
  const open = outputOpen({ outputSeenAt, serverNow });
  const at = seen === null ? '' : clockText(seen, serverNow ?? localNow);
  const on = air?.on ?? [];
  const maybe = air?.maybe ?? [];
  const it = (names: string[], one: string, more: string) => (names.length === 1 ? one : more);
  const outputs = open ? `An output is open: last report ${at}.` : seen === null ? 'No output has reported since it was published.' : `The last report of an output was ${at.includes('at ') ? at : `at ${at}`}.`;
  const say: string[] = [];
  const cleared = air?.reportedOff ?? [];
  if (on.length) say.push(`NoaCG has ${namesText(on)} on air${cleared.length ? `, though an output reported ${on.length === cleared.length ? it(on, 'it', 'them') : namesText(cleared)} off` : ''}. If you stop, ${it(on, 'it leaves', 'they leave')} the air and the output should stay empty.`);
  if (maybe.length) say.push(`An output may still show ${namesText(maybe)}. If you stop, ${it(maybe, 'it is', 'they are')} taken off too.`);
  if (!air) say.push('NoaCG cannot tell whether a graphic is on air.');
  else if (!on.length && !maybe.length) say.push('NoaCG has no graphic on air.');
  say.push(outputs);
  // One that is offline never hears the Out, and nothing here can know what it shows.
  if (!open && seen !== null) say.push('One without a connection keeps its picture: to clear it, publish again and press All out.');
  const off = on.length + maybe.length > 0;
  return {
    message: `${say.join(' ')}\nPlayout servers such as CasparCG, and packages made for them, keep playing.\n${LINKS}`,
    yes: off ? 'Take off air and stop' : 'Stop publishing',
    strong: off || !air,
    agree: { names: [...on, ...maybe], known: !!air },
  };
}

/** Whether the yes covers what the server says now: a graphic the question did not name is a new question. */
export function covers(agreed: Agreed, air: Air | null): boolean {
  return air ? [...air.on, ...air.maybe].every((name) => agreed.names.includes(name)) : !agreed.known || !!agreed.force;
}

/** The question when the graphics cannot be taken off: `back`, they came on again after the Out. */
export function stuckQuestion(names: string[], agreed: Agreed, back: boolean): StopQuestion {
  const them = names.length === 1 ? 'it' : 'them';
  return {
    message: `${back ? `${namesText(names)} came back on air after the Out.` : `Could not take ${namesText(names)} off air.`} It is still published.\n` +
      `Keep it published and try again, or stop without taking ${them} off: an output may then keep the picture until it is loaded again.`,
    yes: `Stop without taking ${them} off`,
    strong: true,
    agree: { names: [...new Set([...agreed.names, ...names])], known: true, force: true },
  };
}

/** Said after a stop whose Outs no output confirmed in time. */
export const unconfirmedNote = (names: string[]): string =>
  `Not published any more. No output confirmed that ${namesText(names)} went off air: look at the output. To clear it, publish again and press All out.`;

/**
 * WHETHER AN OUTPUT HAS RUN THE OUTS, from rows of the numbered log: `outs` holds each graphic's Out by
 * its number, and each `live` row says how far that output has come (runReport.ts). Takes away the
 * graphics that `rows` confirm. A report on another log (`epoch`), from before a republish, counts its
 * numbers there and says nothing here.
 */
export function confirmOuts(outs: Map<string, number>, rows: readonly { seq: number; graphic: string; msg: unknown }[], epoch: string | null): void {
  for (const { seq, graphic, msg } of rows) {
    if (!isObject(msg) || msg.t !== 'live') continue;
    const run = readRun(isObject(msg.state) ? msg.state.run : null);
    if (run && epoch && run.e !== epochTag(epoch)) continue;
    for (const [name, out] of outs) {
      // An output from before run reports says it by reporting the graphic at all.
      if (run ? ranFor(run, name) >= out : name === graphic && seq > out) outs.delete(name);
    }
  }
}

/** Why deleting is refused, or null when it may go ahead (#4405): only while an output is open, by the
 *  same `OUTPUT_SILENT_MS`. A production left published, or with a graphic left on long ago,
 *  is deleted all the same: nobody unpublishes first. `name` says which production, where the press
 *  deletes several. */
export function deleteRefusal({ outputSeenAt, serverNow }: Omit<StopFacts, 'air'>, localNow: number, name?: string): string | null {
  const seen = time(outputSeenAt);
  const now = serverNow ?? localNow;
  if (seen === null || now - seen >= ON_AIR_WINDOW_MS) return null;
  const its = name ? `the output of "${name}"` : 'its output';
  if (serverNow === null) {
    return `Could not check whether ${its} is still open. Try again. If that keeps failing, you can delete from ${clockText(seen + ON_AIR_WINDOW_MS, now)}, a day after the last report.`;
  }
  if (now - seen >= OUTPUT_SILENT_MS) return null;
  return `${its[0].toUpperCase()}${its.slice(1)} may still be open: last report ${clockText(seen, now)}. You can delete once every output has been closed for ${Math.ceil(OUTPUT_SILENT_MS / 60_000)} minutes, or stop publishing first.`;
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
