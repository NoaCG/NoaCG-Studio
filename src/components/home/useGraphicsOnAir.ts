import { useEffect, useMemo, useRef, useState } from 'react';
import { pageName } from '../../model/practicePage';

interface Said {
  page: string;
  /** What that page has on air; absent when it only asks. */
  graphics?: string[];
}

/** The graphics on air in this production, on any page of this browser that has it open. The Data tab is
 *  a page of its own, and before a production is published only the page that took a graphic knows it is
 *  on air: each page says its own when that changes and when another opens. */
export function useGraphicsOnAir(showId: string, own: ReadonlySet<string>): ReadonlySet<string> {
  const [others, setOthers] = useState<Record<string, string[]>>({});
  const ownRef = useRef(own);
  ownRef.current = own;
  const say = useRef<(graphics: string[]) => void>(() => {});
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const page = Math.random().toString(36).slice(2);
    const channel = new BroadcastChannel(pageName(`noacg-on-air-${showId}`));
    const send = (said: Omit<Said, 'page'>) => channel.postMessage({ page, ...said } satisfies Said);
    channel.onmessage = ({ data }: MessageEvent<Said>) => {
      const { graphics } = data;
      if (graphics) setOthers((all) => ({ ...all, [data.page]: graphics }));
      else send({ graphics: [...ownRef.current] });
    };
    say.current = (graphics) => send({ graphics });
    send({});
    const leave = () => send({ graphics: [] });
    // A page the browser kept and shows again says and asks again.
    const back = () => {
      send({ graphics: [...ownRef.current] });
      send({});
    };
    window.addEventListener('pagehide', leave);
    window.addEventListener('pageshow', back);
    return () => {
      window.removeEventListener('pagehide', leave);
      window.removeEventListener('pageshow', back);
      leave();
      say.current = () => {};
      channel.close();
      setOthers({});
    };
  }, [showId]);
  useEffect(() => say.current([...own]), [own, showId]);
  return useMemo(() => new Set([...own, ...Object.values(others).flat()]), [own, others]);
}
