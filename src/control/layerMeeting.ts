// WHAT A TAKE MEETS ON ITS LAYER (#4552): the graphics that are up now on the layer the selected
// graphic would go to. The rundown turns that one layer number amber and the page says it in a line by
// Take; a shared layer with nothing up on it is ordinary and says nothing. Pure:
// scripts/layer-meeting.test.mjs runs it in Node.

import { packageLayerPeers } from './ografOutcome.ts';
import { crossSceneLayerMates } from './sceneLayers.ts';

export interface LayerMeeting {
  /** What the Take takes off its layer: only where an imported OGraf package is one of the pair. */
  replaces: string[];
  /** What stays up on the layer beside it. */
  stays: string[];
  /** What the Take is refused for: a graphic of another OBS scene that it would take off. */
  refusedFor: string[];
}

/**
 * What a Take of `graphic` meets, or null for nothing. None while it is up itself: its next Take
 * changes nothing on the layer. `isUp` is the page's shared live state, `scenesOf` a graphic's OBS
 * scenes, none for a graphic outside them: two NoaCG graphics with no scene in common are drawn in
 * different links and never meet.
 */
export function layerMeeting(
  graphics: readonly { name: string; layer: number; foreign: boolean }[],
  graphic: string,
  isUp: (graphic: string) => boolean,
  scenesOf: (graphic: string) => readonly string[],
): LayerMeeting | null {
  const own = graphics.find((g) => g.name === graphic);
  if (!own || isUp(graphic)) return null;
  const up = graphics.filter((g) => g.name !== graphic && g.layer === own.layer && isUp(g.name)).map((g) => g.name);
  const off = packageLayerPeers(graphics, graphic).filter((g) => up.includes(g));
  const refusedFor = crossSceneLayerMates(graphic, off, scenesOf);
  const mine = scenesOf(graphic);
  const meets = (g: string) => {
    const theirs = scenesOf(g);
    return mine.length + theirs.length === 0 || theirs.some((s) => mine.includes(s));
  };
  const stays = up.filter((g) => !off.includes(g) && meets(g));
  return off.length || stays.length ? { replaces: off, stays, refusedFor } : null;
}

const short = (names: readonly string[]) => (names.length > 1 ? `${names[0]} and ${names.length - 1} more` : names[0]);
const all = (names: readonly string[]) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0]);
const are = (names: readonly string[]) => (names.length > 1 ? 'are' : 'is');

/** The line by Take, and its tooltip with every name. */
export function layerMeetingSays({ replaces, stays, refusedFor }: LayerMeeting): { text: string; title: string } {
  if (refusedFor.length) {
    const says = (names: string) => `Take is refused while ${names} ${are(refusedFor)} up`;
    return { text: says(short(refusedFor)), title: `${says(all(refusedFor))}: not in this OBS scene.` };
  }
  const up = (names: string) => `${names} ${are(stays)} up on the same layer`;
  const full = [
    ...(replaces.length ? [`The Take takes ${all(replaces)} off air.`] : []),
    ...(stays.length ? [`${up(all(stays))} and ${stays.length > 1 ? 'stay' : 'stays'} up.`] : []),
  ].join(' ');
  return { text: replaces.length ? `Replaces ${short(replaces)}` : up(short(stays)), title: full };
}
