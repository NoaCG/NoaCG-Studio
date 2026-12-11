// WHAT PREVIEW SHOWS BESIDE ITS CUE (issue #3381): the other graphics that would be on air with it
// once it is taken, so PREVIEW is the picture the Take leaves, not one graphic alone.
//
// Two cases add any, and only these:
// - An OBS SCENE. A scene link draws the scene's graphics that are up, so a Take of one of them
//   joins the others there. Membership goes by pool graphic, as the scene link's own scope does
//   (model/obsScenes.ts): a cue of a scene graphic outside the folder still airs on that link.
// - An ALL-TOGETHER FOLDER, held or staged. Its Take puts every member up at once. A folder Take
//   that would be refused composes nothing extra: PREVIEW never shows a picture that cannot air.
// Everywhere else a cue's Take adds one graphic to the whole production's output, and PREVIEW shows
// that cue alone, folder or not.
//
// Pure, so scripts/preview-scene.test.mjs runs it in Node.

import type { FolderStep } from './folderStep.ts';

interface CueLike {
  id: string;
}

/** One graphic drawn beside the previewed cue: the cue that puts it there, and whether it is up
 *  already (drawn as aired) or goes up with the Take (drawn with the cue's values). */
export interface PreviewCompanion<C extends CueLike> {
  graphic: string;
  cue: C;
  live: boolean;
}

export interface PreviewSceneInput<C extends CueLike> {
  /** The cue PREVIEW shows, null for none. */
  cue: C | null;
  /** The folder PREVIEW stands for, held or staged; null when PREVIEW shows a cue on its own. */
  folder: { mode: 'manual' | 'through' | 'together'; members: readonly C[]; blocked: boolean; step: FolderStep | null } | null;
  /** A cue's pool graphic name, or null for a cue that is not a native graphic PREVIEW can draw
   *  (a server cue, a control cue, an imported package). */
  graphicOf: (cue: C) => string | null;
  /** The OBS scene a graphic is in, or null (control/sceneLayers.ts). */
  sceneOf: (graphic: string) => string | null;
  /** Each scene's graphics, by scene id. */
  sceneGraphics: (scene: string) => readonly string[];
  /** The cue each graphic up on air came from. */
  liveCue: Readonly<Record<string, string | undefined>>;
  cueById: (id: string) => C | undefined;
}

export function previewCompanions<C extends CueLike>(input: PreviewSceneInput<C>): PreviewCompanion<C>[] {
  const { cue, folder, graphicOf } = input;
  const main = cue ? graphicOf(cue) : null;
  const together = folder?.mode === 'together' && !folder.blocked;
  if (!main && !together) return [];
  const out: PreviewCompanion<C>[] = [];
  const has = new Set(main ? [main] : []);
  const add = (graphic: string, c: C, live: boolean) => {
    if (has.has(graphic)) return;
    has.add(graphic);
    out.push({ graphic, cue: c, live });
  };
  if (together) {
    for (const m of folder.members) {
      const g = graphicOf(m);
      if (g) add(g, m, false);
    }
  }
  // A One-by-one step takes these off before its cue goes up.
  const off = new Set(folder?.step?.kind === 'take' ? folder.step.off : []);
  // One picture is one output: the previewed cue's scene. A folder spread over several scenes airs
  // on several links, which no single picture shows.
  const scene = main ? input.sceneOf(main) : null;
  if (scene) {
    for (const g of input.sceneGraphics(scene)) {
      const id = input.liveCue[g];
      const c = id && !off.has(id) ? input.cueById(id) : undefined;
      if (c && graphicOf(c) === g) add(g, c, true);
    }
  }
  return out;
}
