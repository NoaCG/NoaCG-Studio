import { useCallback, useEffect, useRef } from 'react';
import type { ShowCue } from '../../model/shows';
import { bridgePaired, readObsScenes, type PlayoutSettings } from '../../control/playoutLink';
import type { PlayoutSession } from '../../control/playoutSession';
import { watchObsScenes, type ObsSceneLookIo } from '../../control/obsSceneLook';
import { obsSceneControlOf, type ObsScenesLook } from '../../control/obsSceneSend';
import { useStorePart } from './useStorePart';

/** The scenes and transitions in OBS (control/obsSceneLook.ts), and `again` to ask at once. A rundown
 *  without OBS scene changes, or a browser with no paired Bridge, asks nothing. */
export function useObsScenes(session: PlayoutSession, cues: readonly ShowCue[], settings: Pick<PlayoutSettings, 'agentUrl' | 'agentToken'>, io: Omit<ObsSceneLookIo, 'read'>): { look: ObsScenesLook; again: () => void } {
  const look = useStorePart(session.obsLook);
  const watch = useRef<ReturnType<typeof watchObsScenes> | null>(null);
  const { agentUrl, agentToken } = settings;
  const asks = cues.some((c) => !!obsSceneControlOf(c)) && bridgePaired({ agentUrl, agentToken });
  useEffect(() => {
    if (!asks) return;
    const started = watchObsScenes(session.obsLook, { ...io, read: () => readObsScenes({ agentUrl, agentToken }) });
    watch.current = started;
    return () => {
      started.stop();
      watch.current = null;
    };
  }, [session, asks, agentUrl, agentToken, io]);
  return { look, again: useCallback(() => watch.current?.again(), []) };
}
