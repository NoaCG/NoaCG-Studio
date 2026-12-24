// A GRAPHIC THAT TAKES ITSELF OFF, on the page's ON AIR marker (#4163; docs/CLOUD_PLAYOUT.md).
//
// A match event card, an event notification, a chat highlight and a transition leave the screen by
// their own timer, or by a Continue that ends them. No Out is pressed, so nothing on the log says
// so, and the marker used to stand: the next Take was read as an Out.
//
// THE RULES
// 1. Nothing is sent. Each page works this out from the outputs' own reports, so no page can take
//    another operator's card off, and no timed cue or Out changes.
// 2. Only a graphic whose main group has a drawn arrow, by timer or by press, to its exit counts
//    (./controlModel.ts `selfClearing`). Every other marker is moved by Takes and Outs alone.
// 3. A report counts only if its output had run the newest Take or Out of that graphic
//    (`ranFor` at or past its row). One that does not say what it has run counts for nothing.
// 4. The marker clears when a report that counts says off and none that counts says on. An output
//    that left the production's live topic no longer counts.
// 5. While a Take or an Out is known here and its row is not (`waits`), the marker is left alone.
// 6. A report that counts and says on puts back a marker cleared here: another output still shows
//    it, or one that restarted shows it again.
// 7. No reports (a lost network, an old output, nothing open) leave the marker as it is. Where no
//    output can report at all, the page's own PROGRAM monitor is what is watched (`monitorSaid`).
//
// Pure folds over the session's `air` part (./airState.ts), run in Node by scripts/self-clear.test.mjs.
// Only `.ts` runtime imports.

import type { ControlEventRow, LiveReportMap } from './hostedControl';
import type { ReplayItem } from './outputRecovery';
import type { AirPart } from './playoutSession';
import { oidOf } from './commandRoads.ts';
import { withLiveCue } from './liveCue.ts';
import { epochTag, ranFor, readRun } from './runReport.ts';

/** Per graphic that can take itself off: its main group, and the state that group rests in off air. */
export type SelfClearSpecs = ReadonlyMap<string, { group: string; off: string }>;

type Said = { off: boolean; at: number };
type PerGraphic<T> = Readonly<Record<string, T>>;

/** What the marker is judged by. */
export interface SelfClearPart {
  /** The log the positions below are in; null until one is known. */
  epoch: string | null;
  /** The log a republish ended: a late report from it is about positions that are gone. */
  retired?: string;
  /** The row of each graphic's newest Take or Out. */
  newest: PerGraphic<number>;
  /** What each output last said of each graphic, and the last row of it that output had run. */
  said: PerGraphic<PerGraphic<Said>>;
  /** The Takes and Outs known here whose rows are not, by id, oldest first. */
  waits: PerGraphic<readonly string[]>;
  /** The cue each marker cleared here named. */
  cleared: PerGraphic<string>;
  /** The outputs last seen on the live topic. */
  outputs: readonly string[];
  /** Whether the PROGRAM monitor last said each graphic is up. */
  monitor: PerGraphic<boolean>;
}

export const NO_SELF_CLEAR: SelfClearPart = { epoch: null, newest: {}, said: {}, waits: {}, cleared: {}, outputs: [], monitor: {} };

/** Bounded, as every remembered id is: a row that never came must not grow the list. */
const MAX_WAITS = 32;

const partOf = (air: AirPart): SelfClearPart => air.selfClear ?? NO_SELF_CLEAR;
const withPart = (air: AirPart, part: Partial<SelfClearPart>): AirPart => ({ ...air, selfClear: { ...partOf(air), ...part } });

function without<T>(map: PerGraphic<T>, key: string): PerGraphic<T> {
  if (!(key in map)) return map;
  const { [key]: _gone, ...rest } = map;
  return rest;
}

/** Clear, or put back, the marker of each graphic as its reports say (rules 3 to 6). Not a move
 *  (`AirPart.moves`): the resolve's seed is skipped for presses, never for this. */
export function judgeSelfClear(air: AirPart, graphics: readonly string[] = Object.keys(partOf(air).said)): AirPart {
  let next = air;
  for (const graphic of graphics) {
    const part = partOf(next);
    if (part.waits[graphic]?.length) continue;
    const counting = Object.values(part.said[graphic] ?? {}).filter((s) => s.at >= (part.newest[graphic] ?? 0));
    if (counting.length === 0) continue;
    next = counting.every((s) => s.off) ? clear(next, graphic) : putBack(next, graphic);
  }
  return next;
}

function clear(air: AirPart, graphic: string): AirPart {
  const cue = air.liveCue[graphic];
  if (!cue) return air;
  return withPart({ ...air, liveCue: withLiveCue(air.liveCue, graphic, null) }, { cleared: { ...partOf(air).cleared, [graphic]: cue } });
}

function putBack(air: AirPart, graphic: string): AirPart {
  const cue = partOf(air).cleared[graphic];
  if (!cue) return air;
  const back = air.liveCue[graphic] ? air : { ...air, liveCue: withLiveCue(air.liveCue, graphic, cue) };
  return withPart(back, { cleared: without(partOf(air).cleared, graphic) });
}

/** A Take or an Out of this graphic is known here before its row: it decides the marker now. */
export function markerKnown(air: AirPart, graphic: string, oid: string | null): AirPart {
  const part = partOf(air);
  const waits = part.waits[graphic] ?? [];
  return withPart(air, {
    cleared: without(part.cleared, graphic),
    ...(oid && !waits.includes(oid) ? { waits: { ...part.waits, [graphic]: [...waits, oid].slice(-MAX_WAITS) } } : {}),
  });
}

/** These presses never reached the log (refused, or lost), so no row of theirs is waited for. */
export function markersFailed(air: AirPart, failed: readonly { graphic: string; oid: string }[]): AirPart {
  if (failed.length === 0) return air;
  let waits = partOf(air).waits;
  for (const { graphic, oid } of failed) waits = { ...waits, [graphic]: (waits[graphic] ?? []).filter((id) => id !== oid) };
  return judgeSelfClear(withPart(air, { waits }), failed.map((f) => f.graphic));
}

/** A row of the log. Handed over before the page hears it and again after, because the
 *  page's own door may name its press as known (`markerKnown`) in between. */
export function rowSeen(air: AirPart, row: Pick<ControlEventRow, 'graphic' | 'msg'> & { seq?: number }, specs: SelfClearSpecs): AirPart {
  const { graphic, msg, seq } = row;
  if (!graphic) return air;
  if (msg.t === 'live') return reportSeen(air, graphic, msg.state, specs);
  if (msg.t !== 'play' && msg.t !== 'snap' && msg.t !== 'cue') return air;
  const part = partOf(air);
  let next = typeof seq === 'number' ? withPart(air, { newest: { ...part.newest, [graphic]: Math.max(part.newest[graphic] ?? 0, seq) } }) : air;
  if (msg.t !== 'cue') return next;
  // Its row is in the log's order, and so is every press known before it.
  const oid = oidOf(msg);
  const at = oid ? (part.waits[graphic] ?? []).indexOf(oid) : -1;
  if (at >= 0) next = withPart(next, { waits: { ...part.waits, [graphic]: part.waits[graphic].slice(at + 1) } });
  // A Take heard before its row and cleared by a report older than it: it stands until a newer one.
  if (msg.cue && part.cleared[graphic] === msg.cue) next = putBack(next, graphic);
  return judgeSelfClear(next, [graphic]);
}

/** What one output says of one graphic, or null when it does not count (rules 2 and 3). */
function readSaid(part: SelfClearPart, graphic: string, state: unknown, specs: SelfClearSpecs): { output: string; epoch: string; said: Said } | null {
  const spec = specs.get(graphic);
  const at = (state as { groups?: Record<string, unknown> } | null | undefined)?.groups?.[spec?.group ?? ''];
  const run = readRun((state as { run?: unknown } | null | undefined)?.run);
  if (!spec || typeof at !== 'string' || !run || !run.e || run.e === part.retired) return null;
  if (part.epoch !== null && run.e !== part.epoch) return null;
  return { output: run.o, epoch: run.e, said: { off: at === spec.off, at: ranFor(run, graphic) } };
}

function reportSeen(air: AirPart, graphic: string, state: unknown, specs: SelfClearSpecs): AirPart {
  const part = partOf(air);
  const read = readSaid(part, graphic, state, specs);
  if (!read) return air;
  const said = { ...part.said, [graphic]: { ...part.said[graphic], [read.output]: read.said } };
  return judgeSelfClear(withPart(air, { epoch: read.epoch, said }), [graphic]);
}

/**
 * A page that opens, or resolves again: the last report of each graphic, unless a Take came after it
 * (`sinceReports`, the rows after the reports). Then, and for a graphic nobody has reported, only a
 * report from the resolve's own place in the log on counts.
 */
export function seedSelfClear(
  air: AirPart,
  resolved: { liveCue: PerGraphic<string>; live: LiveReportMap; seq?: { epoch: string | null; from: number } },
  sinceReports: readonly ReplayItem[],
  specs: SelfClearSpecs,
): AirPart {
  if (!resolved.seq) return air;
  const { from } = resolved.seq;
  const epoch = epochTag(resolved.seq.epoch) || null;
  const taken = new Set(sinceReports.filter(({ msg }) => msg.t === 'play' || msg.t === 'snap').map(({ graphic }) => graphic));
  const part: SelfClearPart = { ...partOf(air), epoch };
  const newest: Record<string, number> = {};
  const said: Record<string, PerGraphic<Said>> = {};
  for (const graphic of new Set([...Object.keys(resolved.live), ...Object.keys(resolved.liveCue)])) {
    const read = taken.has(graphic) ? null : readSaid(part, graphic, resolved.live[graphic]?.state, specs);
    newest[graphic] = read ? Math.min(read.said.at, from) : from;
    if (read) said[graphic] = { [read.output]: read.said };
  }
  return judgeSelfClear(withPart(air, { epoch, newest, said }));
}

/** The production was published again: positions start over in a new log. */
export function selfClearEpochReset(air: AirPart): AirPart {
  const { epoch } = partOf(air);
  return withPart(air, { epoch: null, newest: {}, said: {}, ...(epoch ? { retired: epoch } : {}) });
}

/** The page stopped following the log: nothing said on it counts any more. */
export function selfClearStopped(air: AirPart): AirPart {
  return air.selfClear ? withPart(air, { epoch: null, newest: {}, said: {}, waits: {}, outputs: [] }) : air;
}

/** The outputs on the live topic now: one that left it no longer counts (rule 4). An output that
 *  was never seen there still does, since its reports are all this page has of it. */
export function outputsPresent(air: AirPart, outputs: readonly string[]): AirPart {
  const part = partOf(air);
  if (part.outputs.length === outputs.length && part.outputs.every((id) => outputs.includes(id))) return air;
  const left = part.outputs.filter((id) => !outputs.includes(id));
  let said = part.said;
  for (const [graphic, by] of Object.entries(said)) {
    const kept = left.reduce(without, by);
    if (kept !== by) said = { ...said, [graphic]: kept };
  }
  return judgeSelfClear(withPart(air, { outputs, said }));
}

/** THE PROGRAM MONITOR SAID where a graphic stands. `counts`: no output can report (the production
 *  is not published, or no output is open), so the monitor's own move off clears the marker, and
 *  its move on again puts it back. Only a move: a stage that has not shown the graphic says off too. */
export function monitorSaid(air: AirPart, graphic: string, state: { groups?: Record<string, string> } | null, specs: SelfClearSpecs, counts: boolean): AirPart {
  const spec = specs.get(graphic);
  const at = spec ? state?.groups?.[spec.group] : undefined;
  if (!spec || at === undefined) return air;
  const up = at !== spec.off;
  const was = partOf(air).monitor[graphic];
  if (was === up) return air;
  const next = withPart(air, { monitor: { ...partOf(air).monitor, [graphic]: up } });
  if (!counts || partOf(air).waits[graphic]?.length) return next;
  if (up) return putBack(next, graphic);
  return was ? clear(next, graphic) : next;
}

/** PROGRAM's stage is a new one: what the last one said is not where this one stands. */
export function monitorFresh(air: AirPart): AirPart {
  return air.selfClear ? withPart(air, { monitor: {} }) : air;
}
