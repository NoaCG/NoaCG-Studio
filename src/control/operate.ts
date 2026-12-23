// WHAT OPERATE SHOWS BESIDE THE PICTURES (components/home/Operate.tsx): the rundown's graphic cues,
// each with its own Take and Out, and which of them the picked card holds. A scene's are the cues the Live dock lists under it (model/obsScenes.ts
// `sceneCuesOf`); the Program card's are the graphic cues of no scene. Pure: scripts/operate.test.mjs.

import { overlayCues, sceneCueMap } from '../model/obsScenes.ts';
import type { Show, ShowCue } from '../model/shows';
import { PROGRAM_CARD, type MultiviewCard } from './multiview.ts';
import type { ObsPosition } from './obsSceneRows';

export interface SceneBeside {
  id: string;
  name: string;
  obs: ObsPosition | null;
  cues: readonly ShowCue[];
}

export interface RundownRun {
  /** The folder's name, or null for cues in no folder. */
  folder: string | null;
  cues: ShowCue[];
}

/** Every graphic cue in rundown order, cut where the folder changes. */
export function rundownRuns(show: Show): RundownRun[] {
  const names = new Map((show.folders ?? []).map((f) => [f.id, f.name] as const));
  const runs: (RundownRun & { id: string | null })[] = [];
  for (const cue of overlayCues(show)) {
    const id = cue.folderId && names.has(cue.folderId) ? cue.folderId : null;
    const last = runs[runs.length - 1];
    if (last && last.id === id) last.cues.push(cue);
    else runs.push({ id, folder: id && (names.get(id) ?? null), cues: [cue] });
  }
  return runs.map(({ folder, cues }) => ({ folder, cues }));
}

/** The scene `picked` names, else the one `cueId` (the cue on PREVIEW) is in, else the first card's. `cards` is null while the production shows no
 *  multiview (no OBS scene yet): then every graphic cue of the rundown. */
export function sceneBeside(show: Show, cards: readonly Pick<MultiviewCard, 'id' | 'name' | 'obs'>[] | null, picked: string | null, cueId: string | null = null): SceneBeside | null {
  const all = overlayCues(show);
  if (!cards?.length) return { id: PROGRAM_CARD, name: 'Graphics', obs: null, cues: all };
  const scenes = sceneCueMap(show);
  const cuesOn = (id: string) => (id === PROGRAM_CARD ? free : (scenes.get(id) ?? []));
  const inScene = new Set([...scenes.values()].flat().map((c) => c.sourceId));
  const free = all.filter((c) => !inScene.has(c.sourceId));
  const card = cards.find((c) => c.id === picked) ?? cards.find((c) => cueId && cuesOn(c.id).some((x) => x.id === cueId)) ?? cards[0];
  return { id: card.id, name: card.name, obs: card.id === PROGRAM_CARD ? null : card.obs, cues: cuesOn(card.id) };
}
