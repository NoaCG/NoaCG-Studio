// THE PAGE'S PRESENCE BUDGET: every Presence call a page makes (a track or an untrack) passes this
// one gate, which lets through at most one call per PRESENCE_CALL_INTERVAL_MS.
//
// WHY. Supabase Realtime allows 5 Presence calls per client per 30 seconds on every plan, and
// closes a client that goes over with `{"message":"Client presence rate limit exceeded"}` and a
// phx_close (https://supabase.com/docs/guides/realtime/limits). Step 1 shipped the output
// re-announcing every 5 s - six calls in 30 s - and the measurement harness saw the live channel
// closed 25 to 27 s after every join on both preview branches: the output dropped out of the health
// line for 15 s of every 40. One call per 10 s is at most three in any 30 s, which leaves two for
// the join a rejoin costs and for whatever the server counts that this page cannot see.
//
// WHY PER PAGE AND NOT PER CHANNEL. The limit is per Realtime CLIENT, and a page has one
// (backend/supabase.ts `getSupabase`). The production page reopens its channel when the route moves
// to another production, and a gate per channel would reset the budget exactly when a burst is most
// likely. So the gate is a module singleton (`pagePresenceGate` in livePath.ts), and a channel only
// ever asks it.
//
// HOW. A request carries a KEY (one per channel) and a CALL. Requests coalesce: a later request
// for the same key replaces the earlier one, so a burst of state changes costs one call carrying
// the latest state. The call runs at once when the gate has been quiet for a whole interval - which
// is what makes the first announce on a join immediate - and otherwise when the interval is up. A
// call returns whether it actually spoke to the server; one that found nothing to send spends no
// budget. An untrack spends budget exactly like a track: none is sent today, and one added later
// must be requested here too.
//
// URGENT REQUESTS (#3364). The spacing alone made a scene link report an OBS cut up to 10 s late:
// on a plain cut OBS sends "visible" and then "active", the first went out at once and the second
// waited out the interval, so the dock read Preview, then Program 10 s later. A request marked
// urgent (where OBS has the source) skips the spacing and waits only while the page has made
// PRESENCE_WINDOW_CALLS calls in the last PRESENCE_WINDOW_MS, so the budget is the same three in any
// 30 s. A later ordinary request for the same key keeps it urgent: it carries the urgent state too.
//
// AN OUTPUT'S FIRST WORD WAITS FOR ITS GRAPHICS (#4419). An output joins about when its graphics
// finish loading, so its first call used to say "Preparing 0 of 2" and the page then waited out the
// interval to hear they were ready. `createFirstWord` keeps that first call back until they are, for
// FIRST_WORD_MS at most, so one call says both. An urgent call in its place would have used up the
// window, and a Take after it could wait longer than the page allows a confirmation.
//
// Plain TypeScript with no imports, so scripts/presence-gate.test.mjs runs it in Node.

/** At most one Presence call per this many milliseconds, per page: three in any 30 s. */
export const PRESENCE_CALL_INTERVAL_MS = 10_000;

/** …and never more than this many in any PRESENCE_WINDOW_MS, urgent requests included. */
export const PRESENCE_WINDOW_CALLS = 3;
export const PRESENCE_WINDOW_MS = 30_000;

/** How long an output's first call waits for its graphics (#4419). Most are ready well inside it. */
export const FIRST_WORD_MS = 2_500;

/** Whether a page's first call still waits. `spoke` ends the wait for good, so a rejoin never waits. */
export function createFirstWord(o: {
  ready: () => boolean;
  /** The wait is up: ask again. */
  release: () => void;
  setTimer: (run: () => void, ms: number) => unknown;
  clearTimer: (timer: unknown) => void;
}): { waits: () => boolean; spoke: () => void } {
  let over = false;
  let timer: unknown = null;
  const spoke = () => {
    over = true;
    if (timer !== null) o.clearTimer(timer);
    timer = null;
  };
  return {
    waits() {
      if (over || o.ready()) return false;
      if (timer === null) {
        timer = o.setTimer(() => {
          spoke();
          o.release();
        }, FIRST_WORD_MS);
      }
      return true;
    },
    spoke,
  };
}

export interface PresenceGate {
  /** Ask for a Presence call. The newest request per key wins; `call` returns true when it spoke
   *  to the server, which is what spends the budget. `urgent` skips the spacing, not the window. */
  request(key: string, call: () => boolean, urgent?: boolean): void;
  /** Forget a key's pending request (its channel closed). */
  cancel(key: string): void;
}

export function createPresenceGate(
  opts: {
    intervalMs?: number;
    now?: () => number;
    setTimer?: (run: () => void, ms: number) => unknown;
    clearTimer?: (timer: unknown) => void;
  } = {},
): PresenceGate {
  const interval = opts.intervalMs ?? PRESENCE_CALL_INTERVAL_MS;
  const now = opts.now ?? (() => Date.now());
  const setTimer = opts.setTimer ?? ((run: () => void, ms: number) => setTimeout(run, ms));
  const clearTimer = opts.clearTimer ?? ((timer: unknown) => clearTimeout(timer as ReturnType<typeof setTimeout>));
  // Insertion-ordered, so two channels on one page take turns rather than one starving the other.
  const pending = new Map<string, { call: () => boolean; urgent: boolean }>();
  /** When each call of the last window went out, oldest first. */
  let made: number[] = [];
  let lastCallAt = -Infinity;
  let timer: unknown = null;

  /** When a request may go: once the window has room, and for an ordinary one the interval is up. */
  const dueAt = (urgent: boolean): number => {
    const t = now();
    made = made.filter((at) => at > t - PRESENCE_WINDOW_MS);
    const room = made.length < PRESENCE_WINDOW_CALLS ? -Infinity : made[made.length - PRESENCE_WINDOW_CALLS] + PRESENCE_WINDOW_MS;
    return urgent ? room : Math.max(room, lastCallAt + interval);
  };
  const schedule = () => {
    if (timer !== null || pending.size === 0) return;
    const wait = Math.min(...[...pending.values()].map((p) => dueAt(p.urgent))) - now();
    if (wait <= 0) fire();
    else timer = setTimer(fire, wait);
  };
  const fire = () => {
    timer = null;
    // Take the requests that are due in turn until one actually calls; one with nothing to send is free.
    for (const [key, p] of pending) {
      if (dueAt(p.urgent) > now()) continue;
      pending.delete(key);
      if (p.call()) {
        lastCallAt = now();
        made.push(lastCallAt);
        break;
      }
    }
    schedule();
  };

  return {
    request(key, call, urgent = false) {
      pending.set(key, { call, urgent: urgent || !!pending.get(key)?.urgent });
      // An urgent request may be due before the timer set for an ordinary one.
      if (timer !== null) {
        clearTimer(timer);
        timer = null;
      }
      schedule();
    },
    cancel(key) {
      pending.delete(key);
      if (pending.size === 0 && timer !== null) {
        clearTimer(timer);
        timer = null;
      }
    },
  };
}
