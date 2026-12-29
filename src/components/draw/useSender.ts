import { useCallback, useEffect, useRef, useState } from 'react';

const KEY = 'noacg-draw-page';
/** How long a page that loads waits for the page it replaces (its own reload) to let go. */
const LET_GO_MS = 1500;

/** ONE DRAWING PAGE OF A BROWSER SENDS (docs/work-specs/draw-on-picture/spec.md R16). A second one
 *  loads shut, and only a press of "Take over here" moves the sending. */
export function useSender(): { sender: 'asking' | 'yes' | 'no'; takeOver: () => void } {
  const [sender, setSender] = useState<'asking' | 'yes' | 'no'>('asking');
  const free = useRef<() => void>(() => undefined);

  const ask = useCallback((options: LockOptions) => {
    if (!navigator.locks) return setSender('yes');
    let left = false;
    let let_go: () => void = () => undefined;
    free.current = () => { left = true; let_go(); };
    navigator.locks
      .request(KEY, options, () => {
        if (left) return undefined;
        setSender('yes');
        return new Promise<void>((resolve) => { let_go = resolve; });
      })
      // Refused in time, or taken over by another page.
      .catch(() => { if (!left) setSender('no'); });
  }, []);

  useEffect(() => {
    const asked = new AbortController();
    const timer = setTimeout(() => asked.abort(), LET_GO_MS);
    ask({ signal: asked.signal });
    return () => {
      clearTimeout(timer);
      free.current();
      asked.abort();
    };
  }, [ask]);

  return { sender, takeOver: useCallback(() => ask({ steal: true }), [ask]) };
}
