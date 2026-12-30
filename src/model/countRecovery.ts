// A COUNTDOWN'S COUNT THROUGH A REBUILD (#4174). A graphic's pose (`noacgMachineState`) says that
// it is up, not how far its countdown has come, and `noacgSnap` runs the state's own calls again,
// `startClock` among them. So a rebuilt graphic counted its full length again. The count is
// answered and reported beside the pose, and put back after the snap.
//
// It reads and writes the shared clock runtime's own globals (templates/shared/clock.ts), which a
// published graphic carries as it was when it was saved: every name is asked for first, and a
// graphic without that runtime answers null and takes nothing. A leaf module: Node tests load it.

/** A countdown under way, as its runtime holds it. */
export interface CountState {
  /** Counting, held by Pause, or run out and holding 0:00. */
  s: 'run' | 'held' | 'out';
  /** The instant a running count ends (ms): the same while it counts, so it is reported once. */
  d: number;
  /** The seconds a held count has left. */
  l: number;
  /** The seconds +1 min / -1 min moved it by. */
  a: number;
  /** Ran out while held: +1 min brings it back held. */
  h: boolean;
  /** The field text it was derived from, so the data written after it moves it only if it differs. */
  f: string | null;
  /** The minute presses whose length has not come yet, in seconds; left out when there are none. */
  o?: number[];
}

/** A count as a graphic answered it or a report banked it, or null for anything else. */
export function countState(value: unknown): CountState | null {
  if (typeof value !== 'object' || value === null) return null;
  const { s, d, l, a, h, f, o } = value as Record<string, unknown>;
  if (s !== 'run' && s !== 'held' && s !== 'out') return null;
  if (!Number.isFinite(d) || !Number.isFinite(l)) return null;
  const owed = Array.isArray(o) ? o.filter((seconds): seconds is number => Number.isFinite(seconds)) : [];
  return { s, d: d as number, l: l as number, a: Number.isFinite(a) ? (a as number) : 0, h: h === true, f: typeof f === 'string' ? f : null, ...(owed.length > 0 ? { o: owed } : {}) };
}

/** The same two halves inside a graphic's document (ES5, the engine CasparCG 2.3 embeds): what the
 *  count is now, null when none is under way, and a count put back in one task, so nothing paints
 *  the full length in between. For the inside of a script's own function. */
export const COUNT_RECOVERY_JS = `function noacgCountNow() {
    if (typeof clockDeadline !== 'number' || typeof clockSecondsLeft !== 'number' || typeof clockTimer === 'undefined') return null;
    var s = clockTimer ? 'run'
      : typeof clockPaused !== 'undefined' && clockPaused ? 'held'
      : typeof clockFinished !== 'undefined' && clockFinished ? 'out' : null;
    if (!s) return null;
    var count = {
      s: s, d: s === 'run' ? clockDeadline : 0, l: s === 'held' ? clockSecondsLeft : 0,
      a: typeof clockAdded === 'number' ? clockAdded : 0,
      h: typeof clockHeldOut !== 'undefined' && clockHeldOut === true,
      f: typeof clockArmedFrom === 'string' ? clockArmedFrom : null
    };
    if (typeof clockOwed !== 'undefined' && clockOwed.length) count.o = clockOwed.slice();
    return count;
  }
  function noacgCountBack(c) {
    if (!c || typeof c.d !== 'number' || typeof c.l !== 'number' || !noacgHasCount()) return;
    // A runtime that cannot say it has finished would paint the full length over 0:00 on the next
    // data write, and stand still there: it starts again, as it always did.
    if (typeof clockFinished === 'undefined' && c.s === 'run' && c.d <= Date.now()) return;
    if (c.s === 'run' || c.s === 'held') {
      if (!clockTimer && !clockPaused) startClock();
      // Its start time or deadline has passed, and +1 min or Pause kept the count going past it:
      // the runtime's own way back from zero, which takes the time-up look off too.
      if (typeof clockFinished !== 'undefined' && clockFinished && typeof addClockTime === 'function') {
        clockHeldOut = c.s === 'held';
        addClockTime(1);
      }
      if (c.s === 'run') {
        // resumeClock() starts nothing at zero, and a runtime without addClockTime() is still there.
        if (!clockTimer) { clockSecondsLeft = 1; resumeClock(); }
        clockDeadline = c.d;
      } else {
        pauseClock();
        clockPaused = true;
        clockSecondsLeft = c.l;
      }
    } else if (c.s === 'out') {
      clockDeadline = Date.now();
      noacgCountEnded();
      if (typeof clockHeldOut !== 'undefined') clockHeldOut = c.h === true;
    } else return;
    if (typeof clockAdded !== 'undefined' && c.s !== 'out') clockAdded = typeof c.a === 'number' ? c.a : 0;
    if (typeof clockArmedFrom !== 'undefined' && typeof c.f === 'string') clockArmedFrom = c.f;
    if (typeof clockOwed !== 'undefined') clockOwed = c.o ? c.o.slice() : [];
    // The time it ran on while nothing painted it is counted here, a count that has ended included.
    if (c.s !== 'run') renderClock();
    else if (c.d <= Date.now()) noacgCountEnded();
    else tickClock();
  }
  // Its deadline is behind it: the runtime finishes it, with no time-up sound for a moment long gone
  // (assets/productionSoundHooks.ts plays it on the tick that takes a count to zero).
  function noacgCountEnded() {
    clockSecondsLeft = 0;
    tickClock();
  }
  function noacgHasCount() {
    return typeof clockDeadline === 'number' && typeof clockTimer !== 'undefined' && typeof clockPaused !== 'undefined' &&
      typeof startClock === 'function' && typeof pauseClock === 'function' && typeof resumeClock === 'function' && typeof tickClock === 'function' && typeof renderClock === 'function';
  }`;
