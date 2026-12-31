import { useEffect } from 'react';
import { FORMAT_LOCK } from '../../model/durableStore';

/** While a production is shown, no tab of this browser changes the form its library is stored in: every open tab
 *  then reads the moved list again, and a press here would wait for that. The page itself never waits for it. */
export function useProductionOpen(): void {
  useEffect(() => {
    if (!navigator.locks) return;
    let release = () => {};
    const hold = () => {
      const asked = new AbortController(), closed = new Promise<void>((resolve) => { asked.signal.addEventListener('abort', () => resolve()); });
      release = () => asked.abort();
      navigator.locks.request(FORMAT_LOCK, { mode: 'shared', signal: asked.signal }, () => closed).catch(() => undefined);
    };
    // A page the browser kept and shows again may have lost it.
    const shownAgain = (event: PageTransitionEvent) => { if (event.persisted) { release(); hold(); } };
    hold();
    window.addEventListener('pageshow', shownAgain);
    return () => { window.removeEventListener('pageshow', shownAgain); release(); };
  }, []);
}
