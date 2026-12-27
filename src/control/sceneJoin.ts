// A GRAPHIC THAT JOINS AN OBS SCENE GOES ON AIR (#2489; docs/work-specs/obs-scenes/spec.md D2 and
// Behaviour "Scenes"): making a scene, or adding a graphic to one, takes it, with no extra click.
//
// The page that published does it once the publish has landed. Which graphics joined comes from
// the publish itself (control/hostedControl.ts `PublishedCapabilities.scenes`: the scenes of the
// row it replaced and the ones it wrote, model/obsScenes.ts `joinedScenes`), so a teammate's
// publish in between, or an edit made while the publish ran, cannot shift it. The Take is the
// operator's own, so the ordinary link airs it too, as a pressed Take of a scene graphic always
// has. A graphic already up on the page is taken again: it may be up in another link only (moved
// from another scene, or taken by hand outside any scene), and a scene link draws a re-Take settled
// (OS1a R9).
//
// The Take waits for the page's own sender to be the published one (a first publish lands
// before the page renders its slug). A scene link reads a command for a graphic of another scene
// past (OS1a R6) until it has read the publish that moved the graphic into its scene. So the Take
// also waits until every open link of those scenes reports that publish, or JOIN_WAIT_MS, after
// which it goes anyway: such a link has the Take in the log, and its next boot recovers it (R7),
// as does a link that was not open at all.
//
// AMENDED (docs/work-specs/obs-scene-operations/spec.md AC-8, D10): an on-demand graphic is never
// joined, and a join into a scene whose link reports Program at send time is held, not sent: the
// scene then reads Not ready and the operator presses Ready (./sceneReady.ts). The role and the
// position are read at send time, so a delayed or automatic publish follows the same rules. The
// spec's third amendment, "a graphic already on is left alone", is NOT made here: the re-Take above
// has a recorded reason (a graphic up in another link only), so that rule is reopened in the spec's
// Phase notes instead of changed. One cue in several scenes (obs-overlay-default AC-6) keeps that
// re-Take too: a further scene's link only draws a graphic a Take reaches (output/swap.ts builds a
// new graphic as a boot does), and a scene link draws it settled (OS1a R9). It is taken once, since
// the first Take moves its air mark, and held while any of its scenes reports Program.
// Plain, with the page through `io`: scripts/scene-join.test.mjs.

import { obsScenesOf, sceneCuesOf, sceneRoleOf, type SceneJoin } from '../model/obsScenes';
import type { Show } from '../model/shows';
import type { LiveEntry } from './livePath';
import type { AirPart } from './playoutSession';
import type { SelfClearPart } from './selfClear';

/** Longer than an output's spacing between two preparations (output/prepare.ts, 15 s). */
export const JOIN_WAIT_MS = 20_000;

type SceneRecord = Pick<Show, 'obsScenes' | 'folders' | 'cues' | 'graphics'>;
type SceneCue = NonNullable<Show['cues']>[number];
const POLL_MS = 250;

/** Every open link of these scenes has read publish `n` or newer. Its READY holds it (`v`), or a
 *  change prepares towards it (`chg`, whatever its state): either way the link scoped that publish's
 *  scenes when it read it (output/main.ts `scoped`), so its scene's graphics are in its scope.
 *  A link with no READY answer yet has not. */
export function sceneLinksHold(entries: readonly Pick<LiveEntry, 'kind' | 'scene' | 'ready'>[], scenes: ReadonlySet<string>, n: number): boolean {
  return entries.every((p) => {
    if (p.kind !== 'output' || !p.scene || !scenes.has(p.scene.id)) return true;
    const r = p.ready;
    return !!r && ((r.v?.n ?? -1) >= n || (r.chg?.v.n ?? -1) >= n);
  });
}

/** A link of this scene reports Program now (D10): its join is held. */
export function sceneOnProgram(entries: readonly Pick<LiveEntry, 'kind' | 'scene'>[], scene: string): boolean {
  return entries.some((p) => p.kind === 'output' && p.scene?.id === scene && p.scene.obs === 'program');
}

/** Why a held join did not go, on the note line. */
export const HELD_ON_PROGRAM = 'held: its OBS scene is on Program, press Ready there';
/** The same, when another scene that shows its cue is the one on Program (obs-overlay-default D7). */
export const HELD_ELSEWHERE = 'held: another OBS scene that shows it is on Program, press Ready in this scene';

/** What `airMark` reads of the air part. A caller that copies parts of it copies all three, or its
 *  marks do not meet the ones read off the part itself. */
export type MarkedAir = Pick<AirPart, 'liveCue' | 'tookAt'> & { selfClear?: Pick<SelfClearPart, 'cleared'> };

/** A mark of a graphic's air that moves with every Take or Out of it, by anyone: the cue on air,
 *  and the marker write of its last Take (./airState.ts `moveLiveCue`), so a re-Take of the same
 *  cue, or an Out and a Take back to it, moves it too. An update of its values does not, nor does
 *  the graphic taking itself off (./selfClear.ts): nobody pressed anything. */
export function airMark(air: MarkedAir, graphic: string): string {
  return `${air.liveCue[graphic] ?? air.selfClear?.cleared[graphic] ?? ''}@${air.tookAt?.[graphic] ?? 0}`;
}

/** A join a scene on Program held (D10): its scene, its graphic, and the graphic's `airMark` then.
 *  The scene's Ready takes it again until anyone takes or puts out that graphic (./sceneReady.ts). */
export interface HeldJoin {
  scene: string;
  graphic: string;
  mark: string;
  /** The other graphics of its layer, with their marks then: once one of them is taken, that Take is
   *  the newer word on the layer (#4554), and Ready no longer puts this one over it. */
  mates?: readonly { graphic: string; mark: string }[];
}

/** The held joins with `next` in place of any held before for the same scene and graphic, and
 *  without those whose graphic's air has moved since (`airOf`): nothing is left to take again. */
export function holdJoin(held: readonly HeldJoin[], next: HeldJoin, airOf: (graphic: string) => string): HeldJoin[] {
  return [...held.filter((h) => !(h.scene === next.scene && h.graphic === next.graphic) && airOf(h.graphic) === h.mark), next];
}

export interface SceneJoinIo {
  /** The page's sender writes to the published log now. A first publish lands before the page
   *  renders its slug, and a Take sent before that would reach this page's PROGRAM only. */
  published: () => boolean;
  /** The production's Presence entries as they stand now. */
  entries: () => readonly Pick<LiveEntry, 'kind' | 'scene' | 'ready'>[];
  /** The production record as it is now: each join takes its scene's cue there, read again
   *  before each Take. */
  record: () => SceneRecord | undefined;
  /** The graphic's `airMark` now. */
  airOf: (graphic: string) => string;
  /** The operator's Take of a cue: why it did not go, or null when it went. */
  take: (cue: SceneCue) => Promise<string | null>;
  /** The joins that did not go, each with why, said once on the note line. */
  failed: (failures: { join: SceneJoin; error: unknown }[]) => void;
  /** A join a scene on Program held: its Ready offers it (`HeldJoin`). */
  hold: (held: HeldJoin) => void;
  /** False once the page has gone. */
  live: () => boolean;
  now?: () => number;
  wait?: (ms: number) => Promise<void>;
}

/** Take each joined graphic once its scene's open links have read publish `n`: never an on-demand one,
 *  and one whose scene reports Program at that moment is held (see above). */
export async function takeJoined(io: SceneJoinIo, joins: readonly SceneJoin[], n: number): Promise<void> {
  // Nothing joined (most publishes): not even a read of the record.
  if (joins.length === 0) return;
  const now = io.now ?? Date.now;
  const wait = io.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const scenes = new Set(joins.map((j) => j.scene));
  // What each graphic's air was as the publish landed: a Take or Out of it by anyone after that is
  // the operator's word on it, and its join is not sent over it.
  const atPublish = new Map(joins.map((j) => [j.graphic, io.airOf(j.graphic)] as const));
  const start = now();
  const due = () => io.published() && sceneLinksHold(io.entries(), scenes, n);
  while (io.live() && !due() && now() - start < JOIN_WAIT_MS) await wait(POLL_MS);
  if (!io.live()) return;
  // Never sent as an unpublished Take: it would air on this page alone and never reach the log.
  if (!io.published()) {
    io.failed(joins.map((join) => ({ join, error: new Error('the page did not take the publish in time') })));
    return;
  }
  const failures: { join: SceneJoin; error: unknown }[] = [];
  for (const j of joins) {
    if (!io.live()) return;
    if (io.airOf(j.graphic) !== atPublish.get(j.graphic)) continue;
    // Read again before each Take: a scene left, or the switch turned off, while an earlier Take
    // was being sent takes this one out of the scene, and then it is not taken.
    const record = io.record();
    const cue = record ? sceneCuesOf(record, [j])[0] : null;
    if (!cue) continue;
    // On demand is never joined; a scene on Program holds its join (AC-8, D10).
    if (sceneRoleOf(record!.graphics.find((g) => g.id === cue.sourceId)) === 'on-demand') continue;
    // One cue in several scenes (obs-overlay-default D7): its Take shows in every scene that holds
    // its graphic, so a join is held when any of them reports Program, not only the joining one.
    const entries = io.entries();
    const here = sceneOnProgram(entries, j.scene);
    if (here || obsScenesOf(record!).some((s) => s.id !== j.scene && s.graphics.includes(j.graphic) && sceneOnProgram(entries, s.id))) {
      io.hold({ scene: j.scene, graphic: j.graphic, mark: io.airOf(j.graphic) });
      failures.push({ join: j, error: new Error(here ? HELD_ON_PROGRAM : HELD_ELSEWHERE) });
      continue;
    }
    try {
      const refused = await io.take(cue);
      if (refused !== null) failures.push({ join: j, error: new Error(refused) });
    } catch (e) {
      failures.push({ join: j, error: e });
    }
  }
  if (failures.length > 0) io.failed(failures);
}
