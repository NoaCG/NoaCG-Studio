// AN OPEN PAGE FOLLOWS ITS PRODUCTION ON THE SERVER (#3377). The Live dock runs in OBS's own browser,
// which shares no storage with the operator's, so it learns of an edit saved elsewhere only from the
// server. It reads the record's stored identity (savedRevision.ts `followShowRecord` wires the
// reads) and brings the record up when the server moved. The rule and the loop take the browser
// through `io`, so both run in Node.

/** How often the page asks: the team poll's interval (teamProductions.ts `POLL_MS`). */
export const FOLLOW_EVERY_MS = 15_000;
/** A read or a catch-up that has not answered by then counts as failed, so a stalled request never
 *  stops the follow. */
const ANSWER_MS = 20_000;
/** After a catch-up that did not bring the record up, ticks skipped before the next try: doubling,
 *  up to two minutes at the default interval. */
const MAX_SKIP = 8;

/**
 * Whether a read of the server's identity asks this page to catch up: the server moved since the last
 * read that brought it up (`seen`, undefined before the first), and this page does not hold that
 * version (`mine`). Acting only on a move keeps a page whose own edit is stuck (a refused save, a
 * retry in backoff) from running a pass on every read. No client clocks are compared: a dock on
 * another machine may run ahead. A team token is compared as an instant, since the server may
 * spell it otherwise; null while this page owes a team edit, whose save brings the record up.
 */
export function catchUpDue(seen: string | null | undefined, stored: string | null, mine: string | null, team: boolean): boolean {
  if (stored === null || stored === seen) return false;
  if (mine === null) return !team;
  return team ? Date.parse(stored) !== Date.parse(mine) : stored !== mine;
}

export interface FollowRecordIo<S> {
  /** The record as this page holds it now, or null. */
  read: () => S | null;
  /** The server's identity for it, or null when it cannot be read. */
  stored: (show: S) => Promise<string | null>;
  /** This page's identity for it: `updatedAt`, or a team record's confirmed token. */
  mine: (show: S) => string | null;
  team: (show: S) => boolean;
  /** Bring the record up: a sync pass, or the team read. */
  catchUp: (show: S) => Promise<unknown>;
  every: (run: () => void, ms: number) => () => void;
  /** Coming back online: ask at once. Returns the stop. */
  online: (run: () => void) => () => void;
}

/** Follow the record: ask at once, every `everyMs`, and on coming online. Returns the stop. */
export function followRecord<S>(io: FollowRecordIo<S>, everyMs = FOLLOW_EVERY_MS): () => void {
  let seen: string | null | undefined;
  let busy = false;
  let stopped = false;
  let skip = 0;
  let backoff = 1;
  const answered = <T>(work: Promise<T>): Promise<T> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<T>((_, reject) => (timer = setTimeout(() => reject(new Error('no answer')), ANSWER_MS)));
    return Promise.race([work, late]).finally(() => clearTimeout(timer));
  };
  const look = async () => {
    if (busy || stopped) return;
    if (skip > 0) {
      skip--;
      return;
    }
    const show = io.read();
    if (!show) return;
    busy = true;
    try {
      const stored = await answered(io.stored(show));
      const now = io.read();
      if (stopped || stored === null || !now) return;
      if (!catchUpDue(seen, stored, io.mine(now), io.team(now))) {
        seen = stored;
        backoff = 1;
        return;
      }
      const held = io.mine(now);
      await answered(io.catchUp(now));
      const after = io.read();
      // Seen only once the record moved here (to that version, or a merge past it): a catch-up that
      // did not bring it up is tried again, less often.
      if (stopped || !after || io.mine(after) === held) throw new Error('not brought up');
      seen = stored;
      backoff = 1;
    } catch {
      skip = backoff;
      backoff = Math.min(backoff * 2, MAX_SKIP);
    } finally {
      busy = false;
    }
  };
  const stopTimer = io.every(() => void look(), everyMs);
  const stopOnline = io.online(() => {
    skip = 0;
    void look();
  });
  void look();
  return () => {
    stopped = true;
    stopTimer();
    stopOnline();
  };
}
