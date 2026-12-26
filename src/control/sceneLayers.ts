// NO TAKE OUTS A GRAPHIC OF ANOTHER OBS SCENE (docs/work-specs/obs-scene-operations/spec.md AC-2,
// "No cross-scene Out"). A Take sends Outs to what else is up on its layer. For two NoaCG graphics
// that list keeps to what one scene's link shows (./ografOutcome.ts `layerPeers`); with an imported
// OGraf package it is built over the whole production. On a scene graphic it could take off a graphic of another scene, or of no
// scene, which no button there said. So such a Take is refused, naming the graphic and the layer;
// a replacement inside one scene is unchanged. Every Take goes through the one sender
// (./graphicVerbs.ts `takeSent`), so the rundown, a folder, a Companion key, the dock and a scene's
// join all meet this rule. Pure: scripts/scene-layers.test.mjs runs it in Node.

/** Each scene graphic's first scene, by graphic name, from the scenes as a publish carries them
 *  (model/obsScenes.ts `obsScenesOf`). One cue can be in several scenes (obs-overlay-default AC-4):
 *  a rule about all of them reads `scenesOfGraphics`. */
export function sceneOfGraphics(scenes: readonly { id: string; graphics: readonly string[] }[]): Map<string, string> {
  const of = new Map<string, string>();
  for (const s of scenes) for (const g of s.graphics) if (!of.has(g)) of.set(g, s.id);
  return of;
}

/** Each scene graphic's scenes, by graphic name, in rundown order: one cue can be in several
 *  (obs-overlay-default AC-6, D7). */
export function scenesOfGraphics(scenes: readonly { id: string; graphics: readonly string[] }[]): Map<string, string[]> {
  const of = new Map<string, string[]>();
  for (const s of scenes) {
    for (const g of new Set(s.graphics)) {
      const list = of.get(g);
      if (list) list.push(s.id);
      else of.set(g, [s.id]);
    }
  }
  return of;
}

/**
 * Which of `mates` (graphics sharing `graphic`'s layer) are not in the scene `graphic` is in: a Take
 * of it that would send them an Out is refused. None when `graphic` is in no scene. The sender asks
 * of the peers up now; the rundown's shared-layer badge of all of them, before air. A graphic in
 * several scenes (`sceneOf` answering a list, D7) may take off only a mate whose every scene is one
 * of its own: anywhere else that Out would show where no button of the Take was.
 */
export function crossSceneLayerMates(graphic: string, mates: readonly string[], sceneOf: (graphic: string) => string | readonly string[] | null): string[] {
  const list = (g: string): readonly string[] => {
    const at = sceneOf(g);
    return at === null ? [] : typeof at === 'string' ? [at] : at;
  };
  const mine = list(graphic);
  if (mine.length === 0) return [];
  return mates.filter((m) => {
    if (m === graphic) return false;
    const theirs = list(m);
    return theirs.length === 0 || theirs.some((s) => !mine.includes(s));
  });
}

/** The refusal's words: the graphic it would take off, and the layer they share. */
export function crossSceneRefusal(cueLabel: string, peer: string, layer: number | null): string {
  const where = layer === null ? 'its layer' : `layer ${layer}`;
  return `${cueLabel} was not taken: it would take ${peer} off ${where}, and ${peer} is not in this OBS scene. Give one of them its own layer.`;
}
