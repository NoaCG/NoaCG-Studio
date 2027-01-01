// OBS SCENES (docs/work-specs/obs-scenes/spec.md D1, OS1a R1 to R3): a rundown folder marked as an
// OBS scene is a scene, its id is the folder's, and its graphics are the ones its cues use. This is
// the one reading of that, shared by the publish (control/hostedControl.ts) and the production
// page. Pure: scripts/obs-scenes.test.mjs runs it in Node.

import type { Show } from './shows';
import { emptyFolderIds, folderIdOf, liveFolderIds, membersByFolder } from './showFolders.ts';
import { freeName, isOwnPictureGraphic } from './poolIdentity.ts';
import { readShowProfile, withGraphicArrange, withRenamedGraphics } from './profile.ts';
import { deterministicUuid } from './id.ts';
import { typedReadOnly } from './ografTyped.ts';
import { isGraphicCue } from './controlCue.ts';
import { contentHash } from './contentHash.ts';
import { onlyPressed } from './onlyPressed.ts';

/** One scene as a publish carries it: the graphics are pool graphic names (the wire key). The two
 *  optional fields are additive (obs-scene-operations "Compatibility"): a reader that predates them
 *  reads id, name and graphics and works as before, and a scene without them is written as before. */
export interface ObsScene {
  id: string;
  name: string;
  graphics: string[];
  /** A shared collection (AC-7, the folder's `obsShared`). */
  shared?: true;
  /** Its graphics whose role is on demand (AC-8), in its order; the others are base. */
  onDemand?: string[];
  /** Its graphics whose every cue here goes on air only when it is pressed (./onlyPressed.ts): nothing of
   *  the scene takes them by itself, and Ready leaves them as they are. */
  onlyPressed?: string[];
}

/** What a scene link holds, as one short word (#3541): its graphics as a set, so the order a scene
 *  lists them in and a name listed twice say nothing. A scene link reports it, and the operator's
 *  page reads it against the published scene's. */
export function sceneScopeDigest(graphics: Iterable<string>): string {
  return contentHash([...new Set(graphics)].sort().join('\n'));
}

/** Every published scene's scope as one word: what a Ready for Live check saw (#3541). */
export function scenesDigest(scenes: readonly { id: string; graphics: readonly string[] }[]): string {
  return contentHash(
    scenes
      .map((s) => `${s.id}\t${sceneScopeDigest(s.graphics)}`)
      .sort()
      .join('\n'),
  );
}

/** A scene graphic's role (AC-8, D4): on demand only when it says so; anything else is base. */
export function sceneRoleOf(graphic: { sceneRole?: unknown } | undefined): 'base' | 'on-demand' {
  return graphic?.sceneRole === 'on-demand' ? 'on-demand' : 'base';
}

/** What a scene id may look like on a link: a folder id, never anything a URL could smuggle. */
export const SCENE_ID = /^[A-Za-z0-9_-]{1,80}$/;

/**
 * The production's OBS scenes, in rundown order, while its switch is on; none while it is off.
 * A scene's graphics are the pool graphics its graphic and picture cues use, each once, in the
 * order its cues name them. A folder no cue is in is not a scene (a folder is never empty).
 */
export function obsScenesOf(show: Pick<Show, 'obsScenes' | 'folders' | 'cues' | 'graphics'>): ObsScene[] {
  const byId = new Map(show.graphics.map((g) => [g.id, g] as const));
  const folders = new Map((show.folders ?? []).map((f) => [f.id, f] as const));
  return sceneMembers(show).map(([id, cues]) => {
    const graphics = [...new Set(cues.map((c) => byId.get(c.sourceId)!.name))];
    const onDemand = [...new Set(cues.filter((c) => sceneRoleOf(byId.get(c.sourceId)) === 'on-demand').map((c) => byId.get(c.sourceId)!.name))];
    const goes = new Set(cues.filter((c) => !onlyPressed(c)).map((c) => byId.get(c.sourceId)!.name));
    const pressed = graphics.filter((g) => !goes.has(g));
    return {
      id,
      name: folders.get(id)?.name ?? '',
      graphics,
      ...(folders.get(id)?.obsShared ? { shared: true as const } : {}),
      ...(onDemand.length ? { onDemand } : {}),
      ...(pressed.length ? { onlyPressed: pressed } : {}),
    };
  });
}

/** Each scene's graphic and picture cues, by scene id, in rundown order: C1's reading, for the Live
 *  dock's Take and Out (OS6 K4). Empty while the switch is off. */
export function sceneCueMap(show: Pick<Show, 'obsScenes' | 'folders' | 'cues' | 'graphics'>): Map<string, NonNullable<Show['cues']>> {
  return new Map(sceneMembers(show));
}

/** Whether a cue is one a scene, or the overlay, draws: a graphic cue over a graphic the pool holds. */
function drawnCue(pool: ReadonlySet<string>) {
  return (c: NonNullable<Show['cues']>[number]) => isGraphicCue(c) && pool.has(c.sourceId);
}

/**
 * THE OVERLAY'S CUES (docs/work-specs/obs-overlay-default/spec.md AC-8): without a scene, the whole
 * production's link is the one source, so the Live dock shows every graphic cue of the rundown in
 * rundown order as one block, whatever folder it is in. Server and control cues are not drawn by
 * that link and stay on the production page.
 */
export function overlayCues(show: Pick<Show, 'cues' | 'graphics'>): NonNullable<Show['cues']> {
  return (show.cues ?? []).filter(drawnCue(new Set(show.graphics.map((g) => g.id))));
}

/** A payload's scenes off the wire, or null when it carries none: each kept only when it is one. */
export function readObsScenes(value: unknown): ObsScene[] | null {
  if (!Array.isArray(value)) return null;
  const scenes = value.filter(
    (s): s is ObsScene =>
      !!s && typeof s === 'object' && typeof s.id === 'string' && SCENE_ID.test(s.id) && typeof s.name === 'string' &&
      Array.isArray(s.graphics) && s.graphics.every((g: unknown) => typeof g === 'string'),
  );
  // The optional fields (obs-scene-operations "Compatibility") are kept only when they are well formed:
  // such a name must be one of the scene's graphics.
  return scenes.length
    ? scenes.map((s) => {
        const its = (names: unknown): string[] => (Array.isArray(names) ? names.filter((g: unknown) => typeof g === 'string' && s.graphics.includes(g)) : []);
        const onDemand = its(s.onDemand);
        const pressed = its(s.onlyPressed);
        return { id: s.id, name: s.name, graphics: [...s.graphics], ...(s.shared === true ? { shared: true as const } : {}), ...(onDemand.length ? { onDemand } : {}), ...(pressed.length ? { onlyPressed: pressed } : {}) };
      })
    : null;
}

/** A scene's own output link: the production's output link with `&scene=<id>` (OS1a R5). */
export function sceneLink(outputUrl: string, sceneId: string): string {
  const url = new URL(outputUrl);
  url.searchParams.set('scene', sceneId);
  return url.toString();
}

// ── One graphic, one scene (OS1b C1 to C6) ─────────────────────────────────────────────────────

type SceneRecord = Pick<Show, 'obsScenes' | 'folders' | 'cues' | 'graphics' | 'bindings' | 'collections' | 'profile' | 'hostPicks' | 'messageTarget'>;

/** C1, the one reading of it: each scene's graphic and picture cues, by folder id, in rundown
 *  order (the first cue of a folder places it). A server cue, or one over a graphic the pool does
 *  not hold, is not one. None while the switch is off. */
function sceneMembers(show: Pick<Show, 'obsScenes' | 'folders' | 'cues' | 'graphics'>, further = true): [string, NonNullable<Show['cues']>][] {
  if (!show.obsScenes) return [];
  const cues = show.cues ?? [];
  const drawn = drawnCue(new Set(show.graphics.map((g) => g.id)));
  const flagged = sceneFlaggedIds(show.folders);
  const out = new Map<string, NonNullable<Show['cues']>>();
  for (const [id] of membersByFolder(cues, show.folders)) if (flagged.has(id)) out.set(id, []);
  // A scene made empty (#3382) is a scene with nothing in it yet, after every other, so its OBS
  // source can be set up before its graphics exist.
  for (const id of emptyFolderIds(cues, show.folders)) if (flagged.has(id)) out.set(id, []);
  const live = liveFolderIds(cues, show.folders);
  for (const c of cues) {
    if (!drawn(c)) continue;
    const home = folderIdOf(c, live);
    if (!home || !out.has(home)) continue;
    out.get(home)!.push(c);
    // ONE CUE IN SEVERAL SCENES (obs-overlay-default AC-4, D4, D8): a cue whose home is a scene is
    // in each further scene it names that is a scene now, in rundown order there. Its home's mark
    // ends them. The separation reads home membership only (`further` false): no copy is made.
    if (!further) continue;
    for (const id of new Set(alsoInOf(c))) if (id !== home && out.has(id)) out.get(id)!.push(c);
  }
  return [...out];
}

/** The folders marked as OBS scenes, whatever the switch says. */
function sceneFlaggedIds(folders: Show['folders']): Set<string> {
  return new Set((folders ?? []).filter((f) => f.obsScene && SCENE_ID.test(f.id)).map((f) => f.id));
}

/** A cue's further OBS scenes as stored (AC-4): the well-formed ids only; none when absent. */
export function alsoInOf(cue: { alsoIn?: unknown }): string[] {
  return Array.isArray(cue.alsoIn) ? cue.alsoIn.filter((id): id is string => typeof id === 'string' && SCENE_ID.test(id)) : [];
}

/** D8 after every write: a cue's further scenes are kept only while it lives in a scene folder,
 *  and only those that are scene folders still present, other than its home. Read by folder marks,
 *  not by the switch, so turning the switch off keeps them for later. So a cue moved out of its
 *  scene, or a scene unmarked, never brings a membership back by itself later. */
export function pruneAlsoIn(show: Pick<Show, 'folders' | 'cues'>): void {
  if (!show.cues?.some((c) => c.alsoIn !== undefined)) return;
  const live = liveFolderIds(show.cues, show.folders);
  const scenes = new Set([...sceneFlaggedIds(show.folders)].filter((id) => live.has(id)));
  let changed = false;
  const cues = show.cues.map((c) => {
    if (c.alsoIn === undefined) return c;
    const home = folderIdOf(c, live);
    const kept = home && scenes.has(home) ? [...new Set(alsoInOf(c))].filter((id) => id !== home && scenes.has(id)) : [];
    if (kept.length === c.alsoIn.length && kept.every((id, i) => id === c.alsoIn![i])) return c;
    changed = true;
    const { alsoIn: _was, ...rest } = c;
    return kept.length ? { ...rest, alsoIn: kept } : rest;
  });
  if (changed) show.cues = cues;
}

/** The scene folders a write would leave with no cue living in them while another scene's cue is
 *  still also in them (AC-4): they stay, as scenes made empty (#3382), so a scene and its OBS
 *  source never go because their last own cue moved. Marked here, before folders are pruned. */
export function keepAlsoInScenes(show: Pick<Show, 'folders' | 'cues'>): void {
  if (!show.folders || !show.cues?.some((c) => c.alsoIn !== undefined)) return;
  const homes = new Set(show.cues.map((c) => c.folderId).filter((id): id is string => !!id));
  const named = new Set(show.cues.filter((c) => c.folderId && homes.has(c.folderId)).flatMap((c) => alsoInOf(c)));
  if (!show.folders.some((f) => f.obsScene && !homes.has(f.id) && f.empty !== true && named.has(f.id))) return;
  show.folders = show.folders.map((f) => (f.obsScene && !homes.has(f.id) && f.empty !== true && named.has(f.id) ? { ...f, empty: true } : f));
}

/** What a write's separation reads of the record as it was before the write: which scene held
 *  each pool graphic (the first in rundown order that used it, C2's "the scene that used it
 *  before"), and each scene cue's scene and graphic, so a cue the write did not touch is known. */
export interface SceneSnapshot {
  owners: ReadonlyMap<string, string>;
  cues: ReadonlyMap<string, string>;
}

export function sceneSnapshot(show: SceneRecord): SceneSnapshot {
  const owners = new Map<string, string>();
  const cues = new Map<string, string>();
  for (const [scene, members] of sceneMembers(show, false)) {
    for (const c of members) {
      if (!owners.has(c.sourceId)) owners.set(c.sourceId, scene);
      cues.set(c.id, `${scene}|${c.sourceId}`);
    }
  }
  return { owners, cues };
}

/** The folders that are OBS scenes while the switch is on: All out leaves their runs and steps. */
export function sceneFolderIds(show: SceneRecord): Set<string> {
  return new Set(obsScenesOf(show).map((s) => s.id));
}

/** The pool graphic names that are some scene's graphics: what All out leaves as they are (C9). */
export function sceneGraphicNames(show: SceneRecord): Set<string> {
  return new Set(obsScenesOf(show).flatMap((s) => s.graphics));
}

/** A graphic a publish brought into a scene: its scene's id and its pool graphic name. */
export interface SceneJoin {
  scene: string;
  graphic: string;
}

/**
 * #2489, the spec's "making a scene, or adding a graphic to one, takes it": each graphic a scene
 * names in `after` (a publish's scenes) and did not name in `before` (the scenes of the row that
 * publish replaced), in the order `after` lists them. Nothing when the switch is off (`after` empty).
 */
export function joinedScenes(before: readonly ObsScene[], after: readonly ObsScene[]): SceneJoin[] {
  const had = new Set(before.flatMap((s) => s.graphics.map((g) => `${s.id}|${g}`)));
  return after.flatMap((s) => s.graphics.filter((g) => !had.has(`${s.id}|${g}`)).map((graphic) => ({ scene: s.id, graphic })));
}

/** Each join's cue in `show`: the scene's first cue of the graphic that is not only for a press, the
 *  cue its link joins with (OS1a R11); null when the scene no longer holds one. */
export function sceneCuesOf(show: Pick<Show, 'obsScenes' | 'folders' | 'cues' | 'graphics'>, joins: readonly SceneJoin[]): (NonNullable<Show['cues']>[number] | null)[] {
  const names = new Map(show.graphics.map((g) => [g.id, g.name] as const));
  const scenes = new Map(sceneMembers(show));
  return joins.map((j) => (scenes.get(j.scene) ?? [])
    .find((c) => names.get(c.sourceId) === j.graphic && !onlyPressed(c)) ?? null);
}

/** What a write may not do to a cue (C10, C11): a sentence when the cue must not move to a copy. */
export type SceneCopyGuard = (cue: NonNullable<Show['cues']>[number]) => string | null;

/** C10, C11: why a cue may not move to an OBS scene's copy, in the operator's words. `onAir` says
 *  whether a page has it on air. A live candidate's selection names a recipe made for its graphic,
 *  so the copy could not take it; typed data a newer version wrote cannot be rewritten here. */
export function sceneCopyRefusal(cue: NonNullable<Show['cues']>[number], onAir: boolean): string | null {
  if (onAir) return `Take "${cue.label}" off air before you put its graphic in a second OBS scene.`;
  if (cue.selection !== undefined) return `"${cue.label}" shows a live candidate chosen for its graphic, so it cannot be put in a second OBS scene.`;
  if (cue.typed !== undefined && typedReadOnly(cue)) return `"${cue.label}" was saved by a newer version, so its graphic cannot be put in a second OBS scene here.`;
  return null;
}

/** C3: the pool id of a scene's `n`th copy of a graphic, the same on every pass and every device
 *  that makes it, so the rebased pass and a team merge meet one copy. */
export function sceneCopyId(sourceId: string, sceneId: string, n: number): string {
  return deterministicUuid(`obs-scene-copy|${sourceId}|${sceneId}|${n}`);
}

/**
 * C2 to C5 and C10, C11 on a record a write just changed, in place: each pool graphic ends used by
 * one scene at most, except the production's own picture graphic, which is never copied. `before`
 * is `sceneSnapshot` of the record before the write. Every other scene's cues of a graphic move to
 * that scene's copy of it, made here when it has none. Answers whether anything changed, or the
 * guard's sentence for a cue that may not move, and then changes nothing. Never runs with the
 * switch off, and never touches a cue outside a scene.
 */
export function separateSceneGraphics(
  show: SceneRecord,
  before: SceneSnapshot,
  deps: { freeLayer: (graphics: Show['graphics']) => number; guard?: SceneCopyGuard; leaveHeld?: boolean },
): boolean | string {
  const members = sceneMembers(show, false);
  const own = new Set(show.graphics.filter((g) => isOwnPictureGraphic(g)).map((g) => g.id));
  const users = new Map<string, string[]>();
  for (const [scene, cues] of members) {
    for (const c of cues) {
      const list = users.get(c.sourceId);
      if (!list) users.set(c.sourceId, [scene]);
      else if (!list.includes(scene)) list.push(scene);
    }
  }
  const owner = new Map<string, string>();
  for (const [id, scenes] of users) {
    const was = before.owners.get(id);
    owner.set(id, was !== undefined && scenes.includes(was) ? was : scenes[0]);
  }
  const candidates = members.flatMap(([scene, cues]) => cues.filter((c) => owner.get(c.sourceId) !== scene && !own.has(c.sourceId)).map((c) => [scene, c] as const));
  // A cue the guard holds (C10, C11) refuses the write when the write put it where it is; one the
  // write did not touch (a record that came shared, from a sync or an older build) stays as it is,
  // and so does every held cue of a merge (`leaveHeld`), which nobody is there to refuse.
  const moving: (typeof candidates)[number][] = [];
  for (const [scene, c] of candidates) {
    const refused = deps.guard?.(c);
    if (!refused) moving.push([scene, c]);
    else if (!deps.leaveHeld && before.cues.get(c.id) !== `${scene}|${c.sourceId}`) return refused;
  }
  if (moving.length === 0) return false;
  const used = new Set((show.cues ?? []).map((c) => c.sourceId));

  const names = new Map((show.folders ?? []).map((f) => [f.id, f.name] as const));
  // The scene's copy: the first of its stable ids that is free, or held by a copy of this graphic
  // that this scene uses or no cue at all does (one left behind under C6 is taken up again; one a
  // cue outside the scenes uses stays that cue's, C5).
  const copyFor = (sourceId: string, scene: string): string => {
    for (let n = 0; ; n += 1) {
      const id = sceneCopyId(sourceId, scene, n);
      const held = show.graphics.find((g) => g.id === id);
      if (!held) {
        addSceneCopy(show, sourceId, id, names.get(scene) ?? scene, deps);
        return id;
      }
      if (held.sceneCopyOf === sourceId && (owner.get(id) === scene || !used.has(id))) return id;
    }
  };
  const repoint = new Map<string, string>();
  const chosen = new Map<string, string>();
  for (const [scene, c] of moving) {
    const key = `${c.sourceId}|${scene}`;
    const copy = chosen.get(key) ?? copyFor(c.sourceId, scene);
    chosen.set(key, copy);
    repoint.set(c.id, copy);
  }
  show.cues = (show.cues ?? []).map((c) => (repoint.has(c.id) ? { ...c, sourceId: repoint.get(c.id)! } : c));
  return true;
}

/** C4: a scene's own copy of a pool graphic, placed after it in the pool. */
function addSceneCopy(
  show: SceneRecord,
  sourceId: string,
  id: string,
  sceneName: string,
  deps: { freeLayer: (graphics: Show['graphics']) => number },
): void {
  const source = show.graphics.find((g) => g.id === sourceId)!;
  addPoolCopy(show, sourceId, { id, base: `${source.name} · ${sceneName}`, layer: deps.freeLayer(show.graphics) });
}

/**
 * A copy of a pool graphic, placed after it in the pool under a free name built from `base`: its
 * own id, name and layer, everything else (design, library link, adjustments, sounds, binding,
 * arrangement, the host page's tick) as the source has it. `sceneCopyOf` marks it as not the original, so re-adding the
 * library graphic still replaces the original (poolIdentity.ts `poolPlacement`). Used by the OBS
 * scene separation and by a cue given its own layer (shows.ts `setCueLayer`).
 */
export function addPoolCopy(show: SceneRecord, sourceId: string, { id, base, layer }: { id: string; base: string; layer: number }): void {
  const at = show.graphics.findIndex((g) => g.id === sourceId);
  const source = show.graphics[at];
  const name = freeName(show.graphics.map((g) => g.name), base);
  const copy = structuredClone(source);
  copy.id = id;
  copy.name = name;
  copy.template = { ...copy.template, name };
  copy.layer = layer;
  copy.sceneCopyOf = source.id;
  show.graphics = [...show.graphics.slice(0, at + 1), copy, ...show.graphics.slice(at + 1)];
  const bound = show.bindings && Object.prototype.hasOwnProperty.call(show.bindings, source.name) ? show.bindings[source.name] : undefined;
  if (bound) show.bindings = Object.fromEntries([...Object.entries(show.bindings!), [name, { ...bound }]]);
  // The message graphic is ticked without a stored pick, and its copy is not the message graphic.
  const picked = show.hostPicks?.[source.id] ?? (source.id === show.messageTarget ? true : undefined);
  if (picked !== undefined) show.hostPicks = { ...show.hostPicks, [id]: picked };
  // Only a profile this build reads: one a newer build wrote stays byte for byte.
  const profile = readShowProfile(show.profile);
  const arranged = profile.status === 'ok' && Object.prototype.hasOwnProperty.call(profile.profile.arrange, source.name) ? profile.profile.arrange[source.name] : undefined;
  if (arranged) show.profile = withGraphicArrange(profile.status === 'ok' ? profile.profile : undefined, name, arranged);
}

/**
 * A pool graphic takes another name in place, and what the production keeps by that name goes with it
 * (#4223): its data connections, a live candidate recipe, its arranged controls and its pin. Left
 * behind, they would belong to the next graphic of the old name.
 */
export function renamePoolGraphic(show: SceneRecord, index: number, name: string): void {
  const moved = show.graphics[index];
  const from = moved.name;
  show.graphics[index] = { ...moved, name, template: { ...moved.template, name } };
  if (show.bindings) {
    show.bindings = Object.fromEntries(Object.entries(show.bindings).filter(([key]) => key !== name).map(([key, fields]) => [key === from ? name : key, fields]));
  }
  if (show.collections?.some((recipe) => recipe.graphic === from)) {
    show.collections = show.collections.map((recipe) => (recipe.graphic === from ? { ...recipe, graphic: name } : recipe));
  }
  if (show.profile) show.profile = withRenamedGraphics(show.profile, (key) => (key === from ? name : key === name ? null : key));
}
