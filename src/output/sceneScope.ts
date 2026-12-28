// A SCENE LINK'S SCOPE (docs/work-specs/obs-scenes/spec.md OS1a R4, R5): `/output?production=<slug>
// &scene=<id>` builds only the graphics the payload's scene `<id>` names. Everything else about the
// payload stays: the stage resolution (so a publish never asks a scene link to reload for another
// one), the version stamp (one production, one version), the cues of its graphics. An id the payload
// does not know builds nothing; it never falls back to the whole production.
//
// Pure and DOM-free: scripts/obs-scenes.test.mjs runs it in Node, and the output loads it in
// CasparCG 2.3's Chromium 71.

import type { OutputPayload } from '../control/hostedControl';
import { SCENE_ID } from '../model/obsScenes.ts';
import { isFontAsset } from '../assets/assetUtils.ts';
import { isLookFile } from '../control/cueAdjust.ts';
import { SCENE_SEEN_MAX } from '../control/livePath.ts';

/** The scene a link names: absent (null, the ordinary link), or the id as written. A malformed id
 *  is still a scene link (`known` is then false): it must never read as the whole production. */
export function sceneParam(search: string): string | null {
  const params = new URLSearchParams(search);
  return params.has('scene') ? (params.get('scene') ?? '') : null;
}

/**
 * The payload a scene link builds, whether the payload knows its scene, and the font files of the
 * graphics it leaves out (`faces`): a production holds an imported face once, with one graphic
 * (control/productionLook.ts `withLookFileIn`), and a style may name it for any graphic, so the
 * stage must still find it when that graphic is in another scene.
 */
export function scopePayload(
  payload: OutputPayload,
  scene: string,
): { payload: OutputPayload; keys: Set<string>; known: boolean; faces: Map<string, string> } {
  const found = SCENE_ID.test(scene) ? payload.scenes?.find((s) => s.id === scene) : undefined;
  const keys = new Set(found ? found.graphics : []);
  const faces = new Map<string, string>();
  for (const g of payload.graphics) {
    if (keys.has(g.key) || g.ograf) continue;
    for (const a of g.assets) if (isFontAsset(a.path) && !faces.has(a.path)) faces.set(a.path, a.data);
  }
  return {
    faces,
    payload: {
      ...payload,
      graphics: payload.graphics.filter((g) => keys.has(g.key)),
      cues: payload.cues.filter((c) => keys.has(c.graphic)),
    },
    keys,
    known: !!found,
  };
}

/** How many of the look's files an output remembers: a graphic on air may wear one that a later
 *  publish replaced. */
const LOOK_FILES_KEPT = 8;

/**
 * THE PRODUCTION LOOK'S FILES A PAYLOAD BRINGS, added to `held`. They ride with one graphic
 * (control/productionLook.ts `withLookFileIn`) and any graphic's style may name them, while the
 * graphic that carries them keeps its old frame for as long as it is on air, or is not in this
 * link's scene. So they are read off the payload itself, the whole one.
 */
export function keepLookFiles(held: Map<string, string>, payload: Pick<OutputPayload, 'graphics'>): void {
  for (const g of payload.graphics) {
    if (g.ograf) continue;
    for (const a of g.assets) {
      if (!isLookFile(a.path)) continue;
      held.delete(a.path);
      held.set(a.path, a.data);
    }
  }
  for (const path of Array.from(held.keys()).slice(0, Math.max(0, held.size - LOOK_FILES_KEPT))) held.delete(path);
}

/** Where OBS has the browser source, from its own events (docs/OBS_ON_A_REAL_HOST.md §3, §5):
 *  `obsSourceActiveChanged` says program, `obsSourceVisibleChanged` preview or program,
 *  `obsSceneChanged` names the program scene. Nothing is known before the first event. */
export interface ObsWhere {
  visible?: boolean;
  active?: boolean;
  /** The program scene OBS last named. */
  current?: string;
  /** The program scene this source was last on program in. */
  last?: string;
  /** When it last came onto program, while OBS has not named a scene since (ms). */
  arriving?: number;
  /** The scene OBS had named when the source came onto program: where it went on program if no
   *  name follows within OBS_SHARED_MS (it was shown inside the scene already on program). */
  arrivingIn?: string;
  /** A scene named while the source stayed on program, and when: a cut to another OBS scene that
   *  holds the same source (D9's shared source), unless the source leaves program soon after.
   *  `arrival`: the first name since the source came onto program, too late to be a cut's; `from` is
   *  the scene OBS had named before (#4761). */
  pending?: { name: string; at: number; arrival?: true; from?: string };
  /** Every OBS scene this source has been on program in (OS3 M5), in the order first seen. */
  seen?: string[];
}

/** On a cut OBS names the scene a source arrives in right after activating it, in the same burst. A
 *  long transition activates the source as it starts and names the scene only as it ends (2.1 s for a
 *  1.87 s stinger, #4761). OBS says that a source left right after the name too, so this is also how
 *  long a late name waits to tell an arrival (it stays) from a cut away (it leaves). */
export const OBS_ARRIVAL_MS = 1000;

/** A scene named while the source is on program counts as a cut between two OBS scenes that both
 *  hold it once the source has stayed on program this long (OS3 M5). Long, because a fade or a
 *  stinger may take its time to end and take the source off program. */
export const OBS_SHARED_MS = 5000;

/** The OBS scenes a source reports at most, the first ones seen (OS3 M5). */
export const OBS_SEEN_MAX = SCENE_SEEN_MAX;

/** How long a pending name waits for the source to leave program. */
const pendingMs = (pending: NonNullable<ObsWhere['pending']>): number => (pending.arrival ? OBS_ARRIVAL_MS : OBS_SHARED_MS);

function onProgramIn(next: ObsWhere, name: string): void {
  next.last = name;
  const seen = next.seen ?? [];
  if (!seen.includes(name) && seen.length < OBS_SEEN_MAX) next.seen = [...seen, name];
}

/** An arrival whose window has passed is settled whatever comes next: the source was on program in
 *  the scene OBS had named, even if the tick that would have said so has not run yet. */
function settleArrival(next: ObsWhere, now: number, window: number): void {
  if (next.arriving === undefined || now - next.arriving <= window) return;
  if (next.active && next.arrivingIn !== undefined) onProgramIn(next, next.arrivingIn);
  delete next.arriving;
  delete next.arrivingIn;
}

/**
 * One OBS event folded in. OBS's own order (docs/OBS_ON_A_REAL_HOST.md §5): coming onto program the
 * source hears visible, active, then the new scene's name; leaving it hears the new scene's name
 * first, then visible and active false. So the name that follows an activation is the scene the
 * source went on program in. A stinger or a long fade names it only when it ends: a first name after
 * OBS_ARRIVAL_MS counts once the source has stayed on program for OBS_ARRIVAL_MS more; if it leaves
 * before that, the name was a cut away from the scene OBS had named before. (A shared source shown
 * less than OBS_SHARED_MS before a cut to another scene that holds it looks the same as a stinger: only
 * the second scene is ticked. A missing tick misleads less than a wrong one.) Activated with no name
 * following within OBS_SHARED_MS (shown inside the scene already on program), the scene OBS last
 * named is the one; `last` takes it at once, as before, and `seen` once the window has passed (a
 * `tick`), so the scene a cut or a transition of up to OBS_SHARED_MS leaves is never ticked.
 * A name heard while the source is already on program is either a cut away (the source leaves
 * program right after) or a cut to another OBS scene holding the same source (it stays): it counts
 * once the source has stayed on program for OBS_SHARED_MS, or when OBS names yet another scene while
 * it still is. `tick` is the clock: the page sends one after each event's window, and any later
 * event settles an arrival whose window has passed.
 */
export function obsEvent(
  where: ObsWhere,
  event: { type: 'visible'; on: boolean } | { type: 'active'; on: boolean } | { type: 'scene'; name: string } | { type: 'tick' },
  now: number,
): ObsWhere {
  const next: ObsWhere = { ...where };
  // Off program with no name heard: most likely shown and hidden inside one scene.
  settleArrival(next, now, event.type === 'active' && !event.on ? OBS_ARRIVAL_MS : OBS_SHARED_MS);
  if (event.type === 'visible') next.visible = event.on;
  else if (event.type === 'active') {
    if (!event.on && next.pending?.arrival) {
      const stayed = now - next.pending.at > OBS_ARRIVAL_MS;
      const scene = stayed ? next.pending.name : next.pending.from;
      if (scene !== undefined) onProgramIn(next, scene);
    }
    next.active = event.on;
    delete next.pending;
    delete next.arrivingIn;
    if (event.on) {
      next.arriving = now;
      if (next.current !== undefined) {
        next.last = next.current;
        next.arrivingIn = next.current;
      }
    } else delete next.arriving;
  } else if (event.type === 'scene') {
    next.current = event.name.slice(0, 80);
    if (next.active && next.arriving !== undefined) {
      if (now - next.arriving <= OBS_ARRIVAL_MS) onProgramIn(next, next.current);
      else next.pending = { name: next.current, at: now, arrival: true, ...(next.arrivingIn !== undefined ? { from: next.arrivingIn } : {}) };
    } else if (next.active) {
      // A scene named while one is still pending: the source stayed on program through a cut to
      // another OBS scene, so the pending one held it too.
      if (next.pending) onProgramIn(next, next.pending.name);
      next.pending = { name: next.current, at: now };
    }
    delete next.arriving;
    delete next.arrivingIn;
  } else {
    if (next.pending && now - next.pending.at >= pendingMs(next.pending)) {
      if (next.active) onProgramIn(next, next.pending.name);
      delete next.pending;
    }
  }
  return next;
}

/** The Presence word for it: unknown (undefined) until OBS has said anything. */
export function obsState(where: ObsWhere): 'program' | 'preview' | 'hidden' | undefined {
  if (where.active === undefined && where.visible === undefined) return undefined;
  if (where.active) return 'program';
  return where.visible ? 'preview' : 'hidden';
}

/** How long a scene link waits after `visible` alone before it reports it (#3364): on a plain cut
 *  OBS sends `active` right after it, and the two are then one report, Program, not a Preview that a
 *  Program follows. A `visible` with no `active` after it (Studio Mode preview) goes after this. */
export const OBS_BURST_MS = 150;

/**
 * When a change OBS's event made to a scene link's report goes out (#3364). Where OBS has the source
 * is the dock's and the panel's Program and Preview: `now` for an `active` change, which ends OBS's
 * burst (docs/OBS_ON_A_REAL_HOST.md §3: visible then active, coming or going), `burst` for a
 * `visible` change (`OBS_BURST_MS`), both past the Presence gate's spacing. A change to what else it
 * says (the scenes it was seen in) waits its ordinary turn: `later`. Null when nothing changed.
 */
export function obsReportTiming(before: ObsWhere, after: ObsWhere, event: Parameters<typeof obsEvent>[1]): 'now' | 'burst' | 'later' | null {
  if (obsState(before) !== obsState(after)) return event.type === 'visible' ? 'burst' : 'now';
  const rest = (w: ObsWhere) => JSON.stringify([w.last, w.seen]);
  return rest(before) !== rest(after) ? 'later' : null;
}

/**
 * A scene link's OBS events, folded and reported (R8, OS3 M5, #3364): `heard` takes each event as the
 * page hears it, keeps the walk-through's clock (a tick per window still open) and asks for a
 * touch as `obsReportTiming` says, urgent for where OBS has the source. The page passes its clock, its
 * timers and its touch (urgent: ./obsRoad.ts, else Presence), so scripts/obs-scenes.test.mjs runs it as the page does.
 */
export function createObsReport(io: {
  now: () => number;
  touch: (urgent: boolean) => void;
  setTimer: (run: () => void, ms: number) => unknown;
  clearTimer: (timer: unknown) => void;
  onHeard?: (where: ObsWhere) => void;
}): { heard: (event: Parameters<typeof obsEvent>[1]) => void; where: () => ObsWhere; changes: () => number } {
  let where: ObsWhere = {};
  /** How many times where OBS has the source has changed (`SceneReport.n`). */
  let changes = 0;
  let arrivalTick: unknown;
  let sharedTick: unknown;
  /** A `visible` waiting for the `active` OBS sends right after it on a plain cut. */
  let burst: unknown;
  const heard = (event: Parameters<typeof obsEvent>[1]) => {
    const before = where;
    where = obsEvent(where, event, io.now());
    if (obsState(before) !== obsState(where)) changes += 1;
    io.onHeard?.(where);
    const timing = obsReportTiming(before, where, event);
    if (timing === 'now') {
      io.clearTimer(burst);
      io.touch(true);
    } else if (timing === 'burst') {
      io.clearTimer(burst);
      burst = io.setTimer(() => io.touch(true), OBS_BURST_MS);
    } else if (timing === 'later') io.touch(false);
    if (event.type === 'tick') return;
    if (where.arriving !== undefined) {
      io.clearTimer(arrivalTick);
      arrivalTick = io.setTimer(() => heard({ type: 'tick' }), OBS_SHARED_MS + 50);
    }
    if (where.pending) {
      io.clearTimer(sharedTick);
      sharedTick = io.setTimer(() => heard({ type: 'tick' }), pendingMs(where.pending) + 50);
    }
  };
  return { heard, where: () => where, changes: () => changes };
}
