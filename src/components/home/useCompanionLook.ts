import { useEffect, useMemo, useState } from 'react';
import type { ShowCue } from '../../model/shows';
import { bridgePaired, lookAtCompanion, type PlayoutSettings } from '../../control/playoutLink';
import { companionPlaces, type CompanionLooks } from '../../control/companionSend';

/** How long the page waits between two looks at Companion. */
const LOOK_EVERY_MS = 3000;
const NOTHING: CompanionLooks = {};

/** What Companion shows at the places this rundown's cues press, asked again every three seconds while
 *  the page is visible (docs/work-specs/companion-cues/spec.md D6). A rundown without Companion cues, or
 *  a browser with no paired Bridge, asks nothing. */
export function useCompanionLook(cues: readonly ShowCue[], settings: Pick<PlayoutSettings, 'agentUrl' | 'agentToken'>): CompanionLooks {
  const places = useMemo(() => JSON.stringify(companionPlaces(cues)), [cues]);
  const [looks, setLooks] = useState(NOTHING);
  const { agentUrl, agentToken } = settings;
  const asks = places !== '{}' && bridgePaired({ agentUrl, agentToken });
  useEffect(() => {
    if (!asks) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const wanted = Object.entries(JSON.parse(places) as ReturnType<typeof companionPlaces>);
    const look = async () => {
      clearTimeout(timer);
      if (document.visibilityState === 'hidden') return;
      const found = Object.fromEntries(await Promise.all(wanted.map(async ([address, asked]) => [address, { ...(await lookAtCompanion({ agentUrl, agentToken }, address, asked)), asked }] as const)));
      if (!live) return;
      setLooks((before) => (JSON.stringify(before) === JSON.stringify(found) ? before : found));
      clearTimeout(timer);
      timer = setTimeout(() => void look(), LOOK_EVERY_MS);
    };
    const back = () => {
      if (document.visibilityState === 'visible') void look();
    };
    document.addEventListener('visibilitychange', back);
    void look();
    return () => {
      live = false;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', back);
    };
  }, [asks, places, agentUrl, agentToken]);
  return asks ? looks : NOTHING;
}
