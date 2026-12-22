// WHAT OPERATE SHOWS BESIDE THE PICTURES (components/home/Operate.tsx): the picked card's cues, each
// with its own Take and Out. A scene's are the cues the Live dock lists under it (model/obsScenes.ts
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

/** The scene `picked` names, else the first card's. `cards` is null while the production shows no
 *  multiview (no OBS scene yet): then every graphic cue of the rundown. */
export function sceneBeside(show: Show, cards: readonly Pick<MultiviewCard, 'id' | 'name' | 'obs'>[] | null, picked: string | null): SceneBeside | null {
  const all = overlayCues(show);
  if (!cards?.length) return { id: PROGRAM_CARD, name: 'Graphics', obs: null, cues: all };
  const card = cards.find((c) => c.id === picked) ?? cards[0];
  const scenes = sceneCueMap(show);
  if (card.id !== PROGRAM_CARD) return { id: card.id, name: card.name, obs: card.obs, cues: scenes.get(card.id) ?? [] };
  const inScene = new Set([...scenes.values()].flat().map((c) => c.sourceId));
  return { id: card.id, name: card.name, obs: null, cues: all.filter((c) => !inScene.has(c.sourceId)) };
}
