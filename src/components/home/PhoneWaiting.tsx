import { useEffect, useMemo, useRef } from 'react';
import type { LiveCueMap } from '../../control/liveCue';
import type { PhoneVerbs } from '../../control/phoneVerbs';
import { fetchWaiting, letWaitingGo } from '../../control/productionDataApi';
import { createWaitingLook, newValuesRefused, type WaitingLook } from '../../control/waitingLook';
import { waitingWords } from '../../control/wholeGraphic';
import type { JsonObject } from '../../model/productionData';
import HoldButton from './HoldButton';
import { useStorePart } from './useStorePart';

/** Said until nothing waits any more. */
export const WAIT_CHANGED = 'What waits has changed. Read the line and hold again.';

/**
 * THE GRAPHICS THAT KEEP THEIR OLD VALUES, on the phone page (docs/work-specs/type-on-graphic/spec.md Part 6,
 * rules 13 to 16): what the last reader said, asked from the server, and the hold that shows the new values.
 */
export default function PhoneWaiting({ slug, live, off, sending, verbs, onTree, onHeard }: {
  slug: string;
  /** What is on air as heard now; empty while it is not. */
  live: LiveCueMap;
  off: boolean;
  /** The sources with a press that has no answer yet. */
  sending: (sourceId: string) => boolean;
  verbs: Pick<PhoneVerbs, 'values'>;
  onTree: (slug: string, tree: JsonObject) => void;
  /** What waits was heard. `sure`: that also says what a press came to; `none`: nothing waits. */
  onHeard: (sure: boolean, none: boolean) => void;
}) {
  const heard = useRef(onHeard);
  heard.current = onHeard;
  const look = useMemo<WaitingLook>(() => createWaitingLook({
    ask: (signal) => fetchWaiting(slug, signal),
    awake: () => document.visibilityState === 'visible' && navigator.onLine,
    now: Date.now,
    setTimeout: (run, ms) => window.setTimeout(run, ms),
    clearTimeout: (timer) => window.clearTimeout(timer as number),
    heard: (sure) => heard.current(sure, Object.keys(look.state.get().waiting).length === 0),
  }), [slug]);
  useEffect(() => {
    look.start();
    document.addEventListener('visibilitychange', look.look);
    window.addEventListener('online', look.look);
    return () => {
      document.removeEventListener('visibilitychange', look.look);
      window.removeEventListener('online', look.look);
      look.stop();
    };
  }, [look]);
  const { waiting, old } = useStorePart(look.state);
  const all = Object.entries(waiting).filter(([, graphics]) => graphics.length > 0);
  const [sourceId, graphics] = all.find(([, g]) => g.some((w) => live[w.graphic])) ?? all[0] ?? [];
  if (!sourceId || !graphics) return null;
  const words = waitingWords({ graphics }, (graphic) => !!live[graphic]).map((w) => `${w}.`).join(' ');
  return (
    <div className="phone-waiting" data-testid="old-values-note" role="status">
      <strong>{old && 'Last heard: '}{words}{all.length > 1 && ` +${all.length - 1} more`}</strong>
      {/* Another sentence is another button: what it says cannot change under the finger. */}
      <HoldButton
        key={`${sourceId} ${words}`}
        label="show the new values"
        prefix="Hold to "
        disabled={off || sending(sourceId)}
        onHold={() => verbs.values(sourceId, async (limit) => {
          try {
            const came = await letWaitingGo(slug, sourceId, graphics, limit);
            if (came.data) onTree(slug, came.data as JsonObject);
            return { sure: true, ...(came.changed ? { note: WAIT_CHANGED } : {}) };
          } catch (error) {
            const came = newValuesRefused(error);
            if (!came.sure) look.doubt();
            return came;
          } finally {
            look.look();
          }
        })}
        testId="show-new-values"
      />
    </div>
  );
}
