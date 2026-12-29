// HOW LONG EACH GRAPHIC HAS BEEN ON AIR (#4925): the time of its Take, from the Take's own marker row in
// the command log. Read beside the ON AIR marker and never used to decide one.
//
// THE RULES
// 1. A Take is a `cue` row that names a cue and carries no `arm`: a timed cue writes rows of the same kind
//    when it airs, holds, resumes and ends (./cueArmWire.ts).
// 2. The newest row by the server's `created_at` counts, whichever road and order it came by: a late
//    answer to a read never replaces what was heard meanwhile.
// 3. The time stands only while its row names the cue the page draws on air, and while no Take or Out
//    known here still waits for its own row (./selfClear.ts `waits`).
// 4. A graphic that took itself off has none until its next Take, also when an output reports it up again.
// 5. Not known is not said: no row, no server clock yet, or a new log after a republish.
//
// The folds are pure, over the session's `air` part, run in Node by scripts/air-since.test.mjs. Only
// `.ts` runtime imports.

import type { ControlEventRow } from './hostedControl';
import type { AirPart } from './playoutSession';
import type { SelfClearSpecs } from './selfClear';

/** Per graphic, the cue its newest marker row named and when, by the server's clock in ms. Null: it took
 *  itself off, so nothing heard before now says since when it is up. */
export type AirSince = Readonly<Record<string, { cue: string | null; at: number } | null>>;

type MarkerRow = Pick<ControlEventRow, 'graphic' | 'msg' | 'created_at'>;

/** What a row says, or null for one that is neither a Take nor an Out. */
function markerOf({ graphic, msg, created_at }: MarkerRow): { cue: string | null; at: number } | null {
  if (!graphic || msg.t !== 'cue' || 'arm' in msg) return null;
  const at = created_at ? Date.parse(created_at) : NaN;
  return Number.isFinite(at) ? { cue: msg.cue, at } : null;
}

/** A row heard from the log. */
export function sinceHeard(air: AirPart, row: MarkerRow): AirPart {
  const said = markerOf(row);
  if (!said) return air;
  const known = air.since?.[row.graphic];
  if (known && (known.at > said.at || (known.at === said.at && known.cue === said.cue))) return air;
  return { ...air, since: { ...air.since, [row.graphic]: said } };
}

/** It took itself off. */
export const sinceCleared = (air: AirPart, graphic: string): AirPart => ({ ...air, since: { ...air.since, [graphic]: null } });

/** Rows read from the log's past, oldest first. They say nothing of a graphic that took itself off, here
 *  or by a report among them that has it off after its Take. */
export function sinceRead(air: AirPart, rows: readonly MarkerRow[], specs: SelfClearSpecs): AirPart {
  return rows.reduce((next, row) => {
    if (air.since?.[row.graphic] === null) return next;
    const spec = specs.get(row.graphic);
    const state = row.msg.t === 'live' ? (row.msg.state as { groups?: Record<string, unknown>; shown?: unknown } | null | undefined) : null;
    const left = state?.groups ? !!spec && state.groups[spec.group] === spec.off : state?.shown === false;
    if (left && next.since?.[row.graphic]?.cue) return sinceCleared(next, row.graphic);
    return sinceHeard(next, row);
  }, air);
}

/** The log these came from is gone, or the page stopped following it. */
export const sinceForgotten = (air: AirPart): AirPart => (air.since ? { ...air, since: undefined } : air);

/** The graphics on air that nothing says the time of. */
export const sinceUnknown = (air: AirPart): string[] => Object.keys(air.liveCue).filter((graphic) => air.liveCue[graphic] && air.since?.[graphic] === undefined);

/** When each graphic on air was taken, where that is known. */
export function takenAt(since: AirSince | undefined, liveCue: AirPart['liveCue'], waits: Readonly<Record<string, readonly string[]>> | undefined): ReadonlyMap<string, number> {
  const at = new Map<string, number>();
  for (const [graphic, said] of Object.entries(since ?? {})) {
    if (said?.cue && said.cue === liveCue[graphic] && !waits?.[graphic]?.length) at.set(graphic, said.at);
  }
  return at;
}

/** How far this computer's two clocks may move apart before what was measured is thrown away: its clock
 *  was set, or it slept. */
const DRIFT_MS = 1_000;
/** Rows that waited out a sleep arrive on waking and look new, so none is measured by for this long. */
const SETTLE_MS = 5_000;

/**
 * THE SERVER'S CLOCK, as this page can tell it from the rows it hears live: each is stamped by the server
 * and arrives a moment later. Counted on the monotonic clock, from the row that came quickest.
 */
export function createServerClock(monotonic: () => number = () => performance.now(), wall: () => number = Date.now) {
  let ahead: number | null = null;
  let apart: number | null = null;
  let settled = -Infinity;
  /** Forgets what was measured once the clocks have moved apart. */
  const check = () => {
    const now = wall() - monotonic();
    if (apart !== null && Math.abs(now - apart) > DRIFT_MS) {
      ahead = null;
      settled = monotonic() + SETTLE_MS;
    }
    apart = now;
  };
  return {
    /** A row stamped `at` arrived now. */
    heard(at: number): void {
      if (!Number.isFinite(at)) return;
      check();
      if (monotonic() < settled) return;
      const now = at - monotonic();
      ahead = ahead === null ? now : Math.max(ahead, now);
    },
    /** Null until a row was heard since the clocks last moved. */
    now(): number | null {
      check();
      return ahead === null ? null : ahead + monotonic();
    },
  };
}

/** The page's one: every production's log is stamped by the same server. */
export const serverClock = createServerClock();
