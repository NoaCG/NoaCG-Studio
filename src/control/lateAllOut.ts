// A LATE ALL OUT LEAVES UP WHAT WAS PUT ON AIR AFTER IT (#5092). An All out pressed while the
// connection is away is sent when it returns, which can be minutes later. By then another page may
// have taken a graphic: that one stays, and the page says so. A graphic that was up at the press goes
// off, whatever was changed on it since. The head's revision cannot tell the two apart (an Update
// raises it as a Take does), so the rows of the numbered log are read, from the last one the page had
// heard at the press. Rules: docs/work-specs/live-publishing/evidence/fix-5092.md.
//
// Plain functions, so scripts/late-all-out.test.mjs runs them in Node. The reading and the sending are
// hostedControl.ts's.

/** Where the log and the clock stood as All out was pressed. */
export interface LogMark {
  epoch: string | null;
  /** The last row this page had heard; null when it follows no numbered log. */
  seq: number | null;
  /** This page's clock at the press. */
  at: number;
  /** The smallest delay seen on a live row: the row's time plus this is this page's clock, a little
   *  late. Null before any live row: the clocks are then taken to agree. */
  offset: number | null;
  /** Per graphic, whether it was on, as this page had heard. */
  on: ReadonlyMap<string, boolean>;
}

/** How long after the press another page's Take still counts as up at the press: it covers the delay
 *  in `offset`, on the side of taking off. */
export const PRESS_MARGIN_MS = 2_000;

export interface LateAllOut {
  mark: LogMark;
  /** An attempt has been late: every one after it reads the log too. */
  late: boolean;
  /** The log has just been read for the next attempt. */
  fresh: boolean;
  /** The last read got no answer: before this, a batch's first copy leaves without a read. */
  readAgain: number;
  /** Put on air after the press: left out of the rest of this All out. */
  left: Set<string>;
  /** Those of them another page put up and that were still on when last read. */
  named: Set<string>;
}

export const lateAllOut = (mark: LogMark): LateAllOut => ({ mark, late: false, fresh: false, readAgain: 0, left: new Set(), named: new Set() });

/** The part of a log row this reads. */
export interface PutOnRow {
  graphic: string;
  t: string;
  /** When the server wrote it. */
  written?: string;
  /** On a row of this page's own: when it was pressed, by this page's clock. */
  own?: number;
}

/**
 * Judge the rows after the mark. A Take of this page's own pressed before the All out goes off with the
 * rest. `on`: what the log's end says is on, or null.
 */
export function judgeRows(all: LateAllOut, rows: readonly PutOnRow[], on: ((graphic: string) => boolean) | null): void {
  const { mark } = all;
  const up = new Map(mark.on);
  /** The last page that put each newer graphic up: another one, or this one. */
  const by = new Map<string, 'other' | 'me'>();
  for (const { graphic, t, written, own } of rows) {
    if (t === 'stop') up.set(graphic, false);
    // A Snap moves a graphic that is up, and puts one up that is not.
    if (t !== 'play' && !(t === 'snap' && !up.get(graphic))) continue;
    up.set(graphic, true);
    if (own !== undefined) {
      if (own > mark.at) by.set(graphic, 'me');
      continue;
    }
    const wrote = written === undefined ? NaN : Date.parse(written);
    if (!Number.isFinite(wrote) || wrote + (mark.offset ?? 0) > mark.at + PRESS_MARGIN_MS) by.set(graphic, 'other');
  }
  for (const [graphic, who] of by) {
    all.left.add(graphic);
    if (who === 'other' && (on ? on(graphic) : up.get(graphic))) all.named.add(graphic);
    else all.named.delete(graphic);
  }
}

/** What All out says of the graphics it left to another page. */
export const newerNote = (names: string): string => `All out did not take ${names} off: another page put it on air meanwhile.`;
