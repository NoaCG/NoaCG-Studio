import { useEffect, useState } from 'react';
import { hiddenShy, markShy, readShy, writeShy, type ShyCues } from '../../model/shyCues';

/** How long after a finger is lifted a row may go: a second tap in the same place meets the same row. */
const SETTLE_MS = 500;

/** This browser's shy cues of a production (docs/work-specs/dashboard-pages/new-button-rules.md S), and which of them have
 *  no row now. A row that comes back does so at once; none goes while a finger or the mouse is down on the list. */
export function useShyCues(showId: string, cues: readonly { id: string }[], needed: (cueId: string) => boolean) {
  const [{ of, shy }, setKept] = useState(() => ({ of: showId, shy: readShy(showId) }));
  if (of !== showId) setKept({ of: showId, shy: readShy(showId) });
  /** The rows that were hidden when the finger went down: no other one goes. */
  const [held, setHeld] = useState<ReadonlySet<string> | null>(null);
  const now = hiddenShy(shy, cues, needed);
  const hidden: ReadonlySet<string> = held ? new Set([...now].filter((id) => held.has(id))) : now;
  const change = (next: ShyCues) => {
    writeShy(showId, next);
    setKept({ of: showId, shy: next });
    setHeld(null);
  };
  const holding = held !== null;
  useEffect(() => {
    if (!holding) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const lifted = () => { clearTimeout(timer); timer = setTimeout(() => setHeld(null), SETTLE_MS); };
    // A second press before the first one has settled holds again. The browser ends the pointer where a drag begins;
    // the drag then holds.
    const hold = () => clearTimeout(timer);
    const ends = ['pointerup', 'pointercancel', 'dragend', 'drop', 'blur'] as const;
    for (const end of ends) window.addEventListener(end, lifted, true);
    const holds = ['pointerdown', 'dragstart', 'dragover'] as const;
    for (const on of holds) window.addEventListener(on, hold, true);
    return () => {
      clearTimeout(timer);
      for (const end of ends) window.removeEventListener(end, lifted, true);
      for (const on of holds) window.removeEventListener(on, hold, true);
    };
  }, [holding]);
  return {
    hidden,
    hide: shy.hide,
    /** The shy cues that the show still has. */
    count: shy.ids.length ? cues.filter((c) => shy.ids.includes(c.id)).length : 0,
    is: (cueId: string) => shy.ids.includes(cueId),
    mark: (cueIds: readonly string[], on: boolean) => change(markShy(shy, cueIds, on)),
    toggle: () => change({ ...shy, hide: !shy.hide }),
    pressed: () => { if (shy.hide && shy.ids.length) setHeld(hidden); },
  };
}
