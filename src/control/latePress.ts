// A PRESS THAT IS DROPPED ONCE IT IS LATE AND THE SERVER CANNOT BE REACHED (#4830,
// docs/work-specs/live-publishing/evidence/fix-4830.md L2 to L6). A press sent until it lands
// (./failedSends.ts) rides out a slow server; pressed without a connection it would air whenever the
// connection returned. This watches one press: from `lateAfterMs` after it, the server is asked for
// every few seconds and before every copy, and the first no ends the press.
//
// Plain logic over an `io`, importing nothing, so scripts/late-press.test.mjs runs it in Node.

/** How often a late press asks again while it is out. */
export const LATE_CHECK_EVERY_MS = 4000;
/** How long the server has to answer one check. */
export const LATE_CHECK_ANSWER_MS = 3000;
/** A yes this fresh also covers the copy about to leave. */
export const LATE_YES_FRESH_MS = 1000;
/** Longer than this since the page took the press to send it, or last checked: it slept, and the press is dropped. */
export const LATE_ASLEEP_MS = 8000;

export interface LatePressIo {
  now: () => number;
  /** Calls `run` after `ms` unless the returned cancel is called first. */
  timer: (ms: number, run: () => void) => () => void;
  /** Any response from the server within `ms`. */
  reachable: (ms: number) => Promise<boolean>;
  /** The browser says it has no network. */
  offline: () => boolean;
  /** Calls `run` when the browser loses its network; returns what stops listening. */
  onOffline: (run: () => void) => () => void;
}

export interface LatePress {
  /** Before a copy leaves: at once while the press is not late, else after a check. A no has ended
   *  the press (`drop`) by the time this resolves. */
  ready: () => Promise<void>;
  /** The press ended: nothing more is asked. */
  done: () => void;
}

export function watchLatePress(
  opts: { pressedAt: number; lateAfterMs: number; /** The press is over: late, and not reachable. */ drop: () => void; /** The check at `lateAfterMs` said yes: a copy that only waits may leave now. */ goNow: () => void },
  io: LatePressIo,
): LatePress {
  const lateAt = opts.pressedAt + opts.lateAfterMs;
  let over = false;
  let seenAt = io.now();
  let yesAt = -Infinity;
  let asking: Promise<boolean> | null = null;
  let cancel = () => {};
  const done = () => {
    if (over) return;
    over = true;
    cancel();
    unlisten();
  };
  const no = () => {
    if (over) return false;
    done();
    opts.drop();
    return false;
  };
  const slept = () => io.now() - seenAt > LATE_ASLEEP_MS;
  const check = async (): Promise<boolean> => {
    if (over) return false;
    if (slept() || io.offline()) return no();
    if (io.now() - yesAt < LATE_YES_FRESH_MS) return true;
    asking ??= io.reachable(LATE_CHECK_ANSWER_MS).finally(() => (asking = null));
    const yes = await asking;
    if (over) return false;
    if (!yes || slept() || io.offline()) return no();
    seenAt = yesAt = io.now();
    return true;
  };
  const tick = (first: boolean) => {
    void check().then((yes) => {
      if (!yes || over) return;
      if (first) opts.goNow();
      cancel = io.timer(LATE_CHECK_EVERY_MS, () => tick(false));
    });
  };
  const unlisten = io.onOffline(() => {
    if (io.now() >= lateAt) no();
  });
  cancel = io.timer(Math.max(0, lateAt - io.now()), () => tick(true));
  return {
    ready: async () => {
      if (io.now() >= lateAt) await check();
    },
    done,
  };
}
