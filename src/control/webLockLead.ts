// THE RELOAD LOCK AMONG A BROWSER'S TABS (#2245, #2250): the Bridge watch's `io.lead`
// (control/bridgeWatch.ts) over Web Locks, so of the tabs armed for a production one alone reloads
// its CasparCG output. Without Web Locks (an insecure origin) every tab holds it, as before #2245.

import type { Lead } from './bridgeWatch';

/** A tab's line to the other tabs waiting for or holding the same lock (#3532), one per lead. */
export interface KnockLine {
  post: (message: string) => void;
  listen: (run: () => void) => void;
  close: () => void;
}

/** The browser's: a BroadcastChannel, whose messages arrive as ordinary tasks. The browser slows a
 *  background tab's timers (to about one wake-up a minute after five minutes), not the messages
 *  it is sent; and Chrome does not freeze a tab that holds a Web Lock. */
export function broadcastLine(name: string): KnockLine | null {
  if (typeof BroadcastChannel === 'undefined') return null;
  const channel = new BroadcastChannel(name);
  return {
    post: (message) => channel.postMessage(message),
    listen: (run) => {
      channel.onmessage = run;
    },
    close: () => channel.close(),
  };
}

/** How long a knock heard while waiting still counts at the grant: a hand-over down the queue
 *  takes milliseconds. */
const KNOCK_FRESH_MS = 5_000;

/** Ask for `key` and hold it until `release`. A grant that arrives after `release` (the browser
 *  granted it, then the watch let go before the grant ran) lets go at once: otherwise this tab
 *  would keep the lock until it closes, and no other tab could lead.
 *
 *  KNOCKS (#3532): a waiting tab in view `knock`s, and the holder's `onKnock` runs at once, without
 *  waiting for its next slowed reading. A tab still waiting when it hears a knock runs `onKnock`
 *  when it is granted, so a background tab that was queued ahead of the knocking one passes the
 *  lock on too. Only a tab in view knocks (the caller's rule), so two background tabs never pass
 *  the lock back and forth on knocks alone. */
export function webLockLead(locks: LockManager | undefined, key: string, granted?: () => void, line: (name: string) => KnockLine | null = broadcastLine): Lead {
  if (!locks) return { held: () => true, release: () => {}, waiting: async () => false };
  let held = false;
  let released = false;
  /** When this tab, still waiting, last heard a knock: acted on at the grant while fresh. */
  let knockedAt = -Infinity;
  let free = () => {};
  const onKnocks: (() => void)[] = [];
  const knocks = line(`noacg-lock-wait ${key}`);
  knocks?.listen(() => {
    if (released) return;
    if (!held) knockedAt = Date.now();
    else for (const run of onKnocks) run();
  });
  const asked = new AbortController();
  locks
    .request(key, { signal: asked.signal }, () => {
      if (released) return undefined;
      held = true;
      granted?.();
      // A knock from a tab that has since closed or been served is not acted on later.
      if (Date.now() - knockedAt < KNOCK_FRESH_MS) {
        knockedAt = -Infinity;
        for (const run of onKnocks) run();
      }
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
      knocks?.close();
      free();
    },
    // Another tab of this browser asked for it and waits (#2251).
    waiting: async () => ((await locks.query()).pending ?? []).some((l) => l.name === key),
    // After the lock manager answers a query, this tab's request is in it, so the holder's own
    // query, run on the knock, sees it waiting.
    knock: () => {
      if (!knocks || held || released) return;
      void locks.query().then(
        () => {
          if (!held && !released) knocks.post('waiting');
        },
        () => {},
      );
    },
    onKnock: (run) => {
      onKnocks.push(run);
    },
  };
}

/**
 * A LOCK THAT GOES TO A TAB IN VIEW (#3467): a lead asked for at once and held, which a tab out of
 * view lets go of when another tab of the browser waits for it, then asks again behind it. The
 * browser slows a background tab's timers, so a holder out of view would act late. `offer` is
 * called when the tab goes out of view and after each of its own readings, and runs on a knock
 * (#3532): a tab waiting in view knocks when it asks and at each of its readings, so the holder
 * offers at once rather than at its next slowed reading. Never while `busy` says this tab's send
 * is out, so two tabs never send at once; the reading's own offer follows. `ask` is handed the
 * grant's callback. The browser cannot say whether the waiting tab is in view, so two background
 * tabs may pass the lock back and forth at their readings; harmless, as one tab holds it at a
 * time, and never on knocks, as only a tab in view knocks.
 */
export function handOffLead(ask: (granted: () => void) => Lead, hidden: () => boolean, granted: () => void = () => {}, busy: () => boolean = () => false): { held: () => boolean; offer: () => void; release: () => void } {
  let lead: Lead | null = null;
  let offering = false;
  const want = () => {
    const next = ask(granted);
    lead = next;
    next.onKnock?.(() => {
      if (lead === next) offer();
    });
    if (!hidden()) next.knock?.();
  };
  const offer = () => {
    const held = lead;
    // Waiting in view (it came into view, or reads while another holds it): knock (#3532).
    if (held && !held.held() && !hidden()) held.knock?.();
    // Mid-send (`busy`), a knock waits for the reading's own offer, so two tabs never send at once.
    if (!held?.held() || !hidden() || offering || busy()) return;
    offering = true;
    void held.waiting().then(
      (others) => {
        offering = false;
        if (!others || lead !== held || !hidden() || busy()) return;
        held.release();
        want();
      },
      () => {
        offering = false;
      },
    );
  };
  want();
  return {
    held: () => !!lead?.held(),
    offer,
    release: () => {
      lead?.release();
      lead = null;
    },
  };
}
