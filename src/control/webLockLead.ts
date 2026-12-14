// THE RELOAD LOCK AMONG A BROWSER'S TABS (#2245, #2250): the Bridge watch's `io.lead`
// (control/bridgeWatch.ts) over Web Locks, so of the tabs armed for a production one alone reloads
// its CasparCG output. Without Web Locks (an insecure origin) every tab holds it, as before #2245.

import type { Lead } from './bridgeWatch';

/** Ask for `key` and hold it until `release`. A grant that arrives after `release` (the browser
 *  granted it, then the watch let go before the grant ran) lets go at once: otherwise this tab
 *  would keep the lock until it closes, and no other tab could lead. */
export function webLockLead(locks: LockManager | undefined, key: string, granted?: () => void): Lead {
  if (!locks) return { held: () => true, release: () => {}, waiting: async () => false };
  let held = false;
  let released = false;
  let free = () => {};
  const asked = new AbortController();
  locks
    .request(key, { signal: asked.signal }, () => {
      if (released) return undefined;
      held = true;
      granted?.();
      return new Promise<void>((resolve) => {
        free = resolve;
      });
    })
    .catch(() => {}); // released before it was granted
  return {
    held: () => held,
    release: () => {
      released = true;
      asked.abort();
      held = false;
      free();
    },
    // Another tab of this browser asked for it and waits (#2251).
    waiting: async () => ((await locks.query()).pending ?? []).some((l) => l.name === key),
  };
}

/**
 * A LOCK THAT GOES TO A TAB IN VIEW (#3467): a lead asked for at once and held, which a tab out of
 * view lets go of when another tab of the browser waits for it, then asks again behind it. The
 * browser slows a background tab's timers, so a holder out of view would act late. `offer` is
 * called when the tab goes out of view and after each of its own readings (never before its send,
 * so two tabs out of view passing it back and forth each still send at their reading): a tab that
 * opens after this one went into the background is seen at the next reading. `ask` is handed the
 * grant's callback. The browser cannot say whether
 * the waiting tab is in view, so two background tabs may pass the lock back and forth; harmless,
 * as one tab holds it at a time.
 */
export function handOffLead(ask: (granted: () => void) => Lead, hidden: () => boolean, granted: () => void = () => {}): { held: () => boolean; offer: () => void; release: () => void } {
  let lead: Lead | null = ask(granted);
  let offering = false;
  return {
    held: () => !!lead?.held(),
    offer: () => {
      const held = lead;
      if (!held?.held() || !hidden() || offering) return;
      offering = true;
      void held.waiting().then(
        (others) => {
          offering = false;
          if (!others || lead !== held || !hidden()) return;
          held.release();
          lead = ask(granted);
        },
        () => {
          offering = false;
        },
      );
    },
    release: () => {
      lead?.release();
      lead = null;
    },
  };
}
