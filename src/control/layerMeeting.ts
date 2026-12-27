// WHAT A TAKE MEETS ON ITS LAYER (#4552): the graphics that are up now on the layer the selected
// graphic would go to. The rundown turns that one layer number amber and the page says it in a line by
// Take; a shared layer with nothing up on it is ordinary and says nothing. Pure:
// scripts/layer-meeting.test.mjs runs it in Node.

import { crossSceneLayerMates } from './sceneLayers.ts';

export interface LayerMeeting {
  /** What the Take takes off its layer. */
  replaces: string[];
  /** What stays up on the layer beside it: a graphic whose OBS scenes are not all the taken one's. */
  stays: string[];
  /** What the Take is refused for: a graphic of another OBS scene that it would take off. */
  refusedFor: string[];
}

/**
 * What a Take of `graphic` meets, or null for nothing. While it is up itself, only what the Take
 * takes off: the rest is already beside it. `peers` is what a Take of it replaces (./ografOutcome.ts
 * `layerPeers`), `isUp` is the page's shared live state, `scenesOf` a
 * graphic's OBS scenes, none for a graphic outside them. What stays is what PREVIEW draws behind the
 * cue (control/previewScene.ts): in a scene, that scene's graphics; outside, every graphic up.
 */
export function layerMeeting(
  graphics: readonly { name: string; layer: number; foreign: boolean }[],
  graphic: string,
  peers: readonly string[],
  isUp: (graphic: string) => boolean,
  scenesOf: (graphic: string) => readonly string[],
): LayerMeeting | null {
  const own = graphics.find((g) => g.name === graphic);
  if (!own) return null;
  const up = graphics.filter((g) => g.name !== graphic && g.layer === own.layer && isUp(g.name)).map((g) => g.name);
  const off = peers.filter((g) => up.includes(g));
  const refusedFor = crossSceneLayerMates(graphic, off, scenesOf);
  const mine = scenesOf(graphic);
  const drawnWith = (g: string) => mine.length === 0 || scenesOf(g).some((s) => mine.includes(s));
  const stays = isUp(graphic) ? [] : up.filter((g) => !off.includes(g) && drawnWith(g));
  return off.length || stays.length ? { replaces: off, stays, refusedFor } : null;
}

const short = (names: readonly string[]) => (names.length > 1 ? `${names[0]} and ${names.length - 1} more` : names[0]);
const all = (names: readonly string[]) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0]);
const are = (names: readonly string[]) => (names.length > 1 ? 'are' : 'is');

/** The line by Take, and the whole of it with every name, for its tooltip and the layer's setting. */
export function layerMeetingSays({ replaces, stays, refusedFor }: LayerMeeting): { text: string; title: string } {
  if (refusedFor.length) {
    const says = (names: string) => `Take is refused while ${names} ${are(refusedFor)} up`;
    return { text: says(short(refusedFor)), title: `${says(all(refusedFor))}: not in this OBS scene.` };
  }
  const up = (names: string) => `${names} ${are(stays)} up on the same layer`;
  const full = [
    ...(replaces.length ? [`The Take takes ${all(replaces)} off.`] : []),
    ...(stays.length ? [`${up(all(stays))} and ${stays.length > 1 ? 'stay' : 'stays'} up.`] : []),
  ].join(' ');
  return { text: replaces.length ? `Replaces ${short(replaces)}` : up(short(stays)), title: full };
}
