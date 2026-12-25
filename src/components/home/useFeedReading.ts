// When Another system last wrote, for the header's Data button and the Data tab's card
// (control/feedQuiet.ts, #974). One read as the page opens says whether the production uses it;
// after that it is read only while the warning is on or the panel is open, and never by a hidden page.

import { useEffect, useState } from 'react';
import type { Show } from '../../model/shows';
import { controlCueArmsFor } from '../../control/cueArmRpc';
import { FEED_CHECK_MS, feedReading, quietLimit, usesFeed, type FeedReading } from '../../control/feedQuiet';
import { noteServerOffset } from '../../model/serverTime';
import { readAnotherSystem } from '../../control/productionDataApi';

/** The server's clock less this computer's, or null when it did not answer. */
export async function serverOffset(slug: string): Promise<number | null> {
  const asked = Date.now();
  const answer = await controlCueArmsFor(slug).catch(() => null);
  // The server read its clock somewhere in the round trip: the middle is the closest guess.
  if (!answer?.ok) return null;
  const ms = answer.at - (asked + Date.now()) / 2;
  noteServerOffset(ms);
  return ms;
}

export function useFeedReading(show: Show, open: boolean): FeedReading | null {
  const [held, setHeld] = useState<{ id: string; reading: FeedReading } | null>(null);
  const { id, bindings, feedQuietMs } = show;
  const slug = show.hostedSlug ?? null;
  const watching = open || quietLimit(show) !== null;
  useEffect(() => {
    if (!slug) return;
    let gone = false;
    let reading = false;
    let offset: number | null = null;
    /** A turn with no answer: the read failed, or the one before is still out. */
    const missed = () => setHeld((h) => (h?.id === id ? { id, reading: { ...h.reading, failed: h.reading.failed + 1 } } : h));
    const read = async () => {
      if (document.visibilityState === 'hidden') return;
      if (reading) return missed();
      reading = true;
      try {
        const asked = Date.now();
        const row = await readAnotherSystem(id).catch(() => null);
        if (gone) return;
        if (!row) return missed();
        if (offset === null && usesFeed({ bindings, feedQuietMs }, feedReading(row, null, 0))) offset = await serverOffset(slug);
        if (!gone) setHeld({ id, reading: feedReading(row, offset, asked) });
      } finally {
        reading = false;
      }
    };
    void read();
    if (!watching) return () => { gone = true; };
    const poll = setInterval(() => void read(), FEED_CHECK_MS);
    // Back in view: the computer may have slept, or its clock been set.
    const seen = () => {
      if (document.visibilityState === 'hidden') return;
      offset = null;
      void read();
    };
    document.addEventListener('visibilitychange', seen);
    return () => {
      gone = true;
      clearInterval(poll);
      document.removeEventListener('visibilitychange', seen);
    };
  }, [id, slug, watching, bindings, feedQuietMs]);
  return slug && held?.id === id ? held.reading : null;
}
