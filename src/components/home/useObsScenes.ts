import { useCallback, useEffect, useState } from 'react';
import type { ShowCue } from '../../model/shows';
import { bridgePaired, readObsScenes, type PlayoutSettings } from '../../control/playoutLink';
import { obsSceneControlOf, type ObsScenesLook } from '../../control/obsSceneSend';

/** How long the page waits between two looks at OBS. */
const LOOK_EVERY_MS = 3000;

/** The scenes and transitions in OBS, asked again every three seconds while the page is visible
 *  (docs/work-specs/obs-scene-cues/spec.md D6), and `again` to ask at once. A rundown without OBS scene
 *  cues, or a browser with no paired Bridge, asks nothing. */
export function useObsScenes(cues: readonly ShowCue[], settings: Pick<PlayoutSettings, 'agentUrl' | 'agentToken'>): { look: ObsScenesLook; again: () => void } {
  const [look, setLook] = useState<ObsScenesLook>(null);
  const [asked, setAsked] = useState(0);
  const { agentUrl, agentToken } = settings;
  const asks = cues.some((c) => !!obsSceneControlOf(c)) && bridgePaired({ agentUrl, agentToken });
  useEffect(() => {
    if (!asks) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = async () => {
      clearTimeout(timer);
      if (document.visibilityState === 'hidden') return;
      const found = await readObsScenes({ agentUrl, agentToken });
      if (!live) return;
      setLook((before) => (JSON.stringify(before) === JSON.stringify(found) ? before : found));
      clearTimeout(timer);
      timer = setTimeout(() => void ask(), LOOK_EVERY_MS);
    };
    const back = () => {
      if (document.visibilityState === 'visible') void ask();
    };
    document.addEventListener('visibilitychange', back);
    void ask();
    return () => {
      live = false;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', back);
    };
  }, [asks, agentUrl, agentToken, asked]);
  return { look: asks ? look : null, again: useCallback(() => setAsked((n) => n + 1), []) };
}
