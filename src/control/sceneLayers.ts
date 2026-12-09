// NO TAKE OUTS A GRAPHIC OF ANOTHER OBS SCENE (docs/work-specs/obs-scene-operations/spec.md AC-2,
// "No cross-scene Out"). A Take sends Outs to what else is up on its layer only when one of the pair
// is an imported OGraf package (./ografOutcome.ts `packageLayerPeers`), and that list is built over
// the whole production. On a scene graphic it could take off a graphic of another scene, or of no
// scene, which no button there said. So such a Take is refused, naming the graphic and the layer;
// a replacement inside one scene is unchanged. Every Take goes through the one sender
// (./graphicVerbs.ts `takeSent`), so the rundown, a folder, a Companion key, the dock and a scene's
// join all meet this rule. Pure: scripts/scene-layers.test.mjs runs it in Node.

/** Each scene graphic's scene, by graphic name, from the scenes as a publish carries them
 *  (model/obsScenes.ts `obsScenesOf`: one graphic is in one scene, OS1b C2). */
export function sceneOfGraphics(scenes: readonly { id: string; graphics: readonly string[] }[]): Map<string, string> {
  const of = new Map<string, string>();
  for (const s of scenes) for (const g of s.graphics) if (!of.has(g)) of.set(g, s.id);
  return of;
}

/**
 * The first of `peers` (the graphics a Take of `graphic` would take off its layer now) that is not
 * in the scene `graphic` is in. Null when `graphic` is in no scene, or every peer is in its scene.
 */
export function crossScenePeer(graphic: string, peers: readonly string[], sceneOf: (graphic: string) => string | null): string | null {
  const scene = sceneOf(graphic);
  if (scene === null) return null;
  return peers.find((p) => p !== graphic && sceneOf(p) !== scene) ?? null;
}

/** The refusal's words: the graphic it would take off, and the layer they share. */
export function crossSceneRefusal(cueLabel: string, peer: string, layer: number | null): string {
  const where = layer === null ? 'its layer' : `layer ${layer}`;
  return `${cueLabel} was not taken: it would take ${peer} off ${where}, and ${peer} is not in this OBS scene. Give one of them its own layer.`;
}

/** For the rundown's shared-layer badge: which of the graphics sharing a layer with `graphic` a Take
 *  of it would be refused over, while they are up (same rule, before air). */
export function crossSceneLayerMates(graphic: string, mates: readonly string[], sceneOf: (graphic: string) => string | null): string[] {
  const scene = sceneOf(graphic);
  if (scene === null) return [];
  return mates.filter((m) => m !== graphic && sceneOf(m) !== scene);
}
