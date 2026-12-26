// WHAT PREVIEW SHOWS BESIDE ITS CUE (issue #3381): the other graphics that would be on air with it
// once it is taken, so PREVIEW is the picture the Take leaves, not one graphic alone.
//
// - WHAT IS UP BEHIND IT (issue #3626 step 1, docs/work-specs/graphics-share-screen D1): every
//   graphic up on the output the previewed cue airs on, drawn as aired. For a scene graphic that is
//   its OBS scene's link, which draws only the scene's graphics; for any other cue the ordinary
//   output, which draws every graphic up, scene graphics included, as PROGRAM does. Membership goes
//   by pool graphic, as the scene link's own scope does (model/obsScenes.ts). A graphic
//   the Take replaces on its layer (#4554, `replaces`) is not drawn: it goes off with the press.
//   The cue's own graphic is never drawn twice, whichever cue put it up, and a One-by-one step's
//   `off` list is not drawn. With no cue PREVIEW can draw, nothing is drawn behind.
// - An ALL-TOGETHER FOLDER, held or staged. Its Take puts every member up at once. A folder Take
//   that would be refused composes nothing extra: PREVIEW never shows a picture that cannot air.
//
// `overlapNames` is the quiet warning under PREVIEW: which graphics drawn behind the cue would share
// pixels with it. Information only: overlap is allowed, and nothing about a Take depends on it.
//
// Pure, so scripts/preview-scene.test.mjs runs it in Node.

import type { FolderStep } from './folderStep.ts';
import { composeRect, type AppearanceFrame, type Rect } from './cueAdjust.ts';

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
  /** The graphics a Take of this one takes off its layer (./ografOutcome.ts `layerPeers`). */
  replaces: (graphic: string) => readonly string[];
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
  // Nor what the Take, or each member's, replaces on its layer.
  const replaced = new Set([...has].flatMap((g) => input.replaces(g)));
  // One picture is one output: the previewed cue's scene, else the ordinary output. A folder spread
  // over several scenes airs on several links, which no single picture shows.
  if (!main) return out;
  const scene = input.sceneOf(main);
  for (const g of scene ? input.sceneGraphics(scene) : Object.keys(input.liveCue)) {
    const id = input.liveCue[g];
    const c = id && !off.has(id) && !replaced.has(g) ? input.cueById(id) : undefined;
    if (c && graphicOf(c) === g) add(g, c, true);
  }
  return out;
}

/** Where one graphic draws: its measured paint box, in its own frame, and the look that places it. */
export interface DrawnBox {
  paint: Rect | null;
  frame?: AppearanceFrame | null;
}

/** The graphics drawn behind the previewed cue whose painted box shares pixels with the cue's, by
 *  name, each once. A graphic with no measurement adds nothing: the page never guesses an overlap. */
export function overlapNames(cue: DrawnBox | null, behind: readonly (DrawnBox & { graphic: string })[]): string[] {
  if (!cue?.paint) return [];
  const a = composeRect(cue.paint, cue.frame);
  const names: string[] = [];
  for (const b of behind) {
    if (!b.paint || names.includes(b.graphic)) continue;
    const r = composeRect(b.paint, b.frame);
    const w = Math.min(a.x + a.w, r.x + r.w) - Math.max(a.x, r.x);
    const h = Math.min(a.y + a.h, r.y + r.h) - Math.max(a.y, r.y);
    if (w > 0 && h > 0) names.push(b.graphic);
  }
  return names;
}
