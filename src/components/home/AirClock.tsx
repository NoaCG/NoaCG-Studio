import { useCallback } from 'react';
import { serverClock } from '../../control/airSince';
import { hms } from '../../control/playoutStatus';
import { clockText } from '../../control/serverState';
import { useNow } from './ClipClock';

/** How long a graphic has been on air, on its row (control/airSince.ts). Only this redraws as it counts.
 *  Empty until the server's clock is known. */
export function OnAirFor({ since }: { since: number }) {
  const seconds = useNow(true, 250, useCallback(() => {
    const now = serverClock.now();
    return now === null ? -1 : Math.max(0, Math.floor((now - since) / 1000));
  }, [since]));
  if (seconds < 0) return null;
  return <span className="pd-cue-len pd-cue-air" title="Time on air" data-testid="cue-air-time">{clockText(seconds)}</span>;
}

const second = () => Math.floor(Date.now() / 1000);
/** The time of day, by this computer, as the browser's language writes it. */
export function TimeOfDay() {
  const now = useNow(true, 250, second);
  return <time className="pd-time" title="Time on this computer" data-testid="time-of-day">{hms(now * 1000)}</time>;
}
