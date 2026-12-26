// WHAT OBS HAS FOR THE RUNDOWN'S OBS SCENE CHANGES: the scenes and transitions, asked again every three
// seconds while the page is visible (docs/work-specs/obs-scene-cues/spec.md D6). It only reads.

import type { BridgeWatchIo } from './bridgeWatch';
import type { ObsScenesLook } from './obsSceneSend';
import type { StorePart } from './storePart';

/** How long the page waits between two looks at OBS. */
const LOOK_EVERY_MS = 3000;

export interface ObsSceneLookIo extends Pick<BridgeWatchIo, 'every' | 'onVisible' | 'hidden'> {
  /** The scenes in OBS, or why they could not be read (playoutLink.ts `readObsScenes`). */
  read: () => Promise<ObsScenesLook>;
}

/** Keep `look` at what OBS has until `stop`, which empties it. `again` asks at once. One question is
 *  out at a time. */
export function watchObsScenes(look: StorePart<ObsScenesLook>, io: ObsSceneLookIo): { again: () => void; stop: () => void } {
  let live = true;
  let asking = false;
  const again = () => void (async () => {
    if (!live || asking || io.hidden()) return;
    asking = true;
    const found = await io.read();
    asking = false;
    if (live) look.set((before) => (JSON.stringify(before) === JSON.stringify(found) ? before : found));
  })();
  const stops = [io.every(LOOK_EVERY_MS, again), io.onVisible(again)];
  again();
  return {
    again,
    stop: () => {
      live = false;
      for (const stop of stops) stop();
      look.set(null);
    },
  };
}
