/**
 * IN SYNC (READY's guarantee 6, R8) for the numbered road (main.ts `followSeqLog`): whether this
 * output says it is still catching up with the log.
 *
 * The follower is busy while it holds rows behind a gap or reads the tail. That is normal for a
 * moment after every reorder; busy for longer than `graceMs` means this output is not showing
 * what the log says yet. Not busy is in sync only when no tail read has been left short since the
 * last one that reached the end of the log (`level`): a read that failed, or stopped at the page
 * ceiling, ends the walk too, and then the rows after the cursor were never read (#3170, as #1698
 * did for the production page). Such a not-busy keeps the grace running, so an output that stays
 * unread past `graceMs` reports catching up until a read reaches the end. That includes a poll read
 * that failed with nothing known to wait: the output cannot vouch for the log then, and the next
 * poll (or any read that reaches the end) clears it.
 */
/** Busy for this long is no longer a reorder: the output is behind the log. */
export const CATCH_UP_GRACE_MS = 5_000;

export interface CatchUp {
  /** The follower's `onBusy`. */
  busy(now: boolean): void;
  /** A tail read was asked (main.ts calls it before each read). */
  reading(): void;
  /** The follower's `onLevel`: a tail read reached the end of the log. */
  level(): void;
  readonly catchingUp: boolean;
}

export function createCatchUp(graceMs: number, changed: () => void): CatchUp {
  let catchingUp = false;
  let unread = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const clearTimer = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  return {
    busy(now) {
      if (now) {
        timer ??= setTimeout(() => {
          timer = null;
          if (catchingUp) return;
          catchingUp = true;
          changed();
        }, graceMs);
        return;
      }
      if (unread) return;
      clearTimer();
      if (!catchingUp) return;
      catchingUp = false;
      changed();
    },
    reading() {
      unread = true;
    },
    level() {
      unread = false;
    },
    get catchingUp() {
      return catchingUp;
    },
  };
}
