import { useEffect, useRef, useState } from 'react';
import { publishedMoved } from '../../control/multiview';
import type { HeldVersion } from '../../control/readiness';

/** How long after a failed read the page asks again. */
const RETRY_MS = 5_000;

/**
 * READ AGAIN WHAT ANOTHER PAGE PUBLISHED. A page knows the publication from its resolve and its own
 * publishes; a publish made elsewhere reaches it when the live topic names another version
 * (control/multiview.ts `publishedMoved`). `read` runs once for each version named, one at a time,
 * and answers whether it got the publication; a failed read is asked again a few seconds later.
 */
export function usePublishedMoved({ id, topic, held, active, read }: {
  /** The production on show. */
  id: string;
  /** The live topic as the page hears it. */
  topic: Parameters<typeof publishedMoved>[0];
  held: HeldVersion | null;
  active: boolean;
  read: () => Promise<boolean>;
}): void {
  const readFor = useRef(new Set<string>());
  const reading = useRef(false);
  const [turn, setTurn] = useState(0);
  const latest = useRef({ id, read });
  latest.current = { id, read };
  const unread = active ? publishedMoved(topic, held).filter((k) => !readFor.current.has(`${id} ${k}`)).join(' ') : '';
  useEffect(() => {
    if (!unread || reading.current) return;
    reading.current = true;
    void latest.current.read().catch(() => false).then((got) => {
      reading.current = false;
      if (!got && latest.current.id === id) {
        setTimeout(() => setTurn((n) => n + 1), RETRY_MS);
        return;
      }
      if (got) for (const k of unread.split(' ')) readFor.current.add(`${id} ${k}`);
      // A version named while this read was out is read for next.
      setTurn((n) => n + 1);
    });
  }, [unread, id, turn]);
}
