// BASICS: THE GRAPHICS EVERY SHOW NEEDS, listed in + Add (docs/work-specs/basics/spec.md). A graphic
// added from the list carries `basics`, its id in the set, and that is what the next press finds it by:
// never its name, which may be a user's own graphic's (add-rules.md A1, A3).
//
// Pure, no value imports beyond the pool's own helpers, so Node tests load it.

import type { SavedGraphic } from './packets';
import { graphicLayer, MAX_PLAYOUT_LAYER, nextFreeLayer } from './poolGraphic.ts';

/** The version written on a graphic, for a later one to tell what it came from. */
export const BASICS_VERSION = 1;

export interface BasicsTile {
  /** Its id in the set, and its file: public/packs/basics/<id>.noacgpack.json. */
  id: string;
  name: string;
  /** Its place in the set's order, back to front, all above a user's own first layers. */
  layer: number;
}

/** The graphics there are. */
export const BASICS: readonly BasicsTile[] = [
  { id: 'name', name: 'Name', layer: 50 },
  { id: 'title', name: 'Title', layer: 52 },
  { id: 'countdown', name: 'Countdown', layer: 54 },
  { id: 'timer', name: 'Timer', layer: 56 },
  { id: 'text', name: 'Text', layer: 42 },
  { id: 'ticker', name: 'Ticker', layer: 40 },
  { id: 'score', name: 'Score', layer: 58 },
  { id: 'corner', name: 'Corner logo', layer: 60 },
  { id: 'start', name: 'Starting soon', layer: 72 },
  { id: 'names', name: 'Two names', layer: 48 },
  { id: 'topic', name: 'Topic', layer: 46 },
  { id: 'list', name: 'List', layer: 44 },
  { id: 'end', name: 'Thank you', layer: 70 },
];

/** The running order of the list, of what is added from it and of the starter show (start-rules.md S1). */
const STARTER = ['start', 'corner', 'title', 'name', 'names', 'topic', 'text', 'list', 'score', 'timer', 'countdown', 'ticker', 'end'];
export const STARTER_TILES: readonly BasicsTile[] = STARTER.flatMap((id) => BASICS.find((tile) => tile.id === id) ?? []);

type Pool = readonly Pick<SavedGraphic, 'id' | 'layer' | 'basics' | 'sceneCopyOf'>[];

/** The show's own graphic of a tile: the first, and never an OBS scene's copy, which stays its scene's. */
export function basicsInPool<G extends Pool[number]>(pool: readonly G[], id: string): G | undefined {
  return pool.find((g) => g.basics?.id === id && !g.sceneCopyOf);
}

/** The ids of the set that have a cue in the show, an OBS scene's copy included. */
export function basicsWithCue(show: { graphics: Pool; cues?: readonly { sourceId: string }[] }): ReadonlySet<string> {
  const cued = new Set(show.cues?.map((cue) => cue.sourceId));
  return new Set(show.graphics.flatMap((g) => (g.basics && cued.has(g.id) ? [g.basics.id] : [])));
}

/** The tile's place in the order of layers, or the next free one above it. */
export function basicsLayer(pool: Pool, layer: number): number {
  const used = new Set(pool.map(graphicLayer));
  for (let n = layer; n <= MAX_PLAYOUT_LAYER; n++) if (!used.has(n)) return n;
  return nextFreeLayer([...pool]);
}
