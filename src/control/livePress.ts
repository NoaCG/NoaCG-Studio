// THE LIVE-PRESS RULE, written once (docs/work-specs/pinned-live-controls/spec.md "What a press
// does", #1727): what a live press acts on, the order presses on one graphic run in, and the figure
// a moved field counts from.
//
// - THE INSTANCE (`instance`): a press names the cue on its graphic's layer at the press and is
//   asked again after every wait; another cue there by then and it sends nothing.
// - THE ORDER (`after`): presses on one graphic run one after another, each after the one before
//   it and the waits its page names, released after `waitMs` if those never end.
//   A page's own Takes, Updates and Outs count as sends out there (`behind`, `outs`); they never
//   wait themselves, so a graphic can always be taken off air. A press that waited is asked for its
//   cue at its turn (`claim`): an Out, or a Take of another cue, pressed meanwhile ends it.
// - THE BASE (`book`, `settle`, `hear`, `base`): per graphic, in press order, this page's own sends
//   that carry figures, each pending until its answer, then landed or gone. A moved field counts
//   from the newest such send that carries it while it is out, or once landed until air's record
//   took it past; else from what air was last sent. A send that did not reach the output leaves at
//   once. A row heard back is this page's own by the id its command was sent with (`mine`), never
//   by its figure, so another screen's row of the same figure is still another screen's.
//
// Two pages use it: the production page (graphicVerbs.ts) imports it, and the exported controller
// (productionControllerHtml.ts), which ships as one self-contained file, carries its source
// (`LIVE_PRESS_PAGE_JS`). So `createLivePress` IS ITS OWN WHOLE SCOPE: it reads nothing outside its
// body, and its body uses no syntax the build lowers into a shared helper (no object spread or rest,
// no `?.`, no `??`), so its `toString()` runs anywhere as it is. scripts/live-press.test.mjs runs the
// rules on the module, on that source, and on the module as the production build emits it.

/** Air's record for one graphic as the page holds it: the figures last sent there and the cue it airs. */
export type AirNow = { aired: Record<string, string>; cue: string | null };

export type LivePressIo = {
  /** Air's record for this graphic now. */
  air: (graphic: string) => AirNow;
  /** The cue a live press may act on now: the cue on the layer, null for none, false while this
   *  page's own presses out there and the record disagree. */
  holding: (graphic: string) => string | null | false;
  setTimeout: (run: () => void, ms: number) => unknown;
  clearTimeout: (timer: unknown) => void;
  /** How long a press waits for the one before it before going anyway. */
  waitMs: number;
  /** A page whose commands carry no id (the exported controller, whose relay rows are pinned as
   *  sent): a row heard back is its own when its figures are those of its oldest send still due
   *  (`sameFigures`). Another screen's row of the same figures then reads as its own, which only
   *  ends that send's hold early: the base is air's figure, which is the same figure. */
  byValue?: boolean;
};

/** One send's figures on one graphic in the ledger. */
export type LedgerEntry = { stamp: number; figures: Record<string, string>; landed: boolean; past: Set<string>; /** The cue it was sent for, where the page says. */ cue?: string | null; /** Its row came back (`byValue`). */ heard?: boolean };

/** A command heard back from the log, as the ledger reads it. */
export type HeardItem = { graphic: string; msg: { t: string; oid?: unknown; data?: unknown; payload?: unknown; /** The cue its figures were sent for, where the row names one. */ cue?: unknown } };

export type LivePress = {
  /** The press number the next send takes. */
  nextStamp: () => number;
  /** Take a press number now. */
  stamp: () => number;
  /** Book one send's figures on a graphic, pending. */
  book: (graphic: string, stamp: number, figures: Record<string, string>) => LedgerEntry;
  /** The send's answer: landed, or gone (it gives nothing back). */
  settle: (graphic: string, entry: LedgerEntry, reached: boolean) => void;
  /** An Out pressed at `stamp` reached the output: nothing pressed before it is a base. */
  stopped: (graphic: string, stamp: number) => void;
  /** A command this page sent with `oid` at press `stamp`. */
  mine: (oid: string, graphic: string, stamp: number) => void;
  /** Commands heard back, before the page applies them: `claimed` says one was already applied
   *  here. Returns what to call once they are applied. */
  hear: (items: readonly HeardItem[], claimed?: (msg: unknown) => boolean) => () => void;
  /** A cue row heard: the layer's cue moved with a row, not with none. */
  heardCue: (graphic: string, cue: string | null) => void;
  /** This page's own move of air's record: it takes no entry past. */
  own: (graphics: readonly string[], apply: () => void) => void;
  /** Settle what air's record did since last read. */
  account: (graphic: string) => void;
  /** What a moved field counts from (`fallback` when neither the ledger nor air holds it). With
   *  `cue`, only this page's sends for that cue count, then `fallback`, what the page knows was last
   *  sent for it, before air's, which may hold a figure sent for another cue. */
  base: (graphic: string, key: string, fallback: string | undefined, cue?: string) => string | undefined;
  /** Air's figure is this page's own older send, logged after its newer one of that field: no later
   *  row has moved the field since (`byValue`). */
  overtaken: (graphic: string, key: string) => boolean;
  /** The figures no send pressed after `stamp` replaced: what a late answer may still write. With
   *  `cue`, a send for another cue replaces none of them. */
  unreplaced: (graphic: string, figures: Record<string, string>, stamp: number, cue?: string) => Record<string, string>;
  /** Capture the cue a live press acts on; `still()` asks again after a wait and calls `refused`
   *  once when the answer is no. `drawn` is the cue the press's selection drew, `named` the one its
   *  key named. */
  instance: (graphic: string, drawn: string | undefined, named: string | undefined, refused: () => void) => () => boolean;
  /** Run `press` after the press before it on this graphic and `waits`, and after `gate`. */
  after: <T>(graphic: string, waits: readonly Promise<unknown>[], gate: Promise<unknown>, press: () => Promise<T>) => Promise<T>;
  /** This page's own send on these graphics, out until `run` ends either way. */
  behind: <T>(graphics: readonly string[], run: Promise<T>) => Promise<T>;
  /** What the next live press on this graphic waits for besides the press before it: this page's
   *  own sends still out there. */
  outs: (graphic: string) => Promise<unknown>[];
  /** This page pressed a Take (its cue) or an Out (null): out until its row is heard back
   *  (`cueBack`) or the returned call drops it. */
  cueSent: (graphic: string, cue: string | null) => () => void;
  /** A cue row heard: this page's oldest one out with that cue, and every older one, is back. */
  cueBack: (graphic: string, cue: string | null) => void;
  /** The cue of this page's newest Take or Out still out there, undefined for none. */
  cueDue: (graphic: string) => string | null | undefined;
  /** Ends once none of this page's Takes and Outs is out there. */
  cuesBack: (graphic: string) => Promise<void>;
  /** A press waiting its turn, made for `cue`. The answer, asked once
   *  at its turn, is no when this page has since pressed an Out or a Take of another cue there, even
   *  if the cue is back by then. `false` for a press that any Take or Out ends. */
  claim: (graphic: string, cue: string | false) => () => boolean;
  /** A press's moved figures, carried by its cue's values while its send is out. `was` is what the
   *  cue's draft held at the press. Returns what ends it. */
  ride: (cue: string, press: RidingPress) => () => void;
  /** The figures riding on a cue, newest last, that `untyped` says no typing replaced and no newer
   *  accepted send did, and what the draft held for each at its press. */
  riding: (cue: string, untyped: (was: Record<string, unknown>, key: string) => boolean) => { figures: Record<string, string>; was: Record<string, unknown> };
};

/** A live press still out, as its cue's values carry it. */
export type RidingPress = { graphic: string; moved: Record<string, string>; was: Record<string, unknown>; stamp: number };

export function createLivePress(io: LivePressIo): LivePress {
  const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
  const copy = (o: Record<string, string> | undefined): Record<string, string> => {
    const out: Record<string, string> = {};
    if (o) for (const k in o) if (has(o, k)) out[k] = o[k];
    return out;
  };
  const figuresOf = (msg: HeardItem['msg']): Record<string, string> | undefined =>
    (msg.t === 'update' ? msg.data : msg.t === 'event' ? msg.payload : undefined) as Record<string, string> | undefined;
  const oidOf = (msg: HeardItem['msg']) => (typeof msg.oid === 'string' && msg.oid.length > 0 ? msg.oid : null);

  // ── THE SENT-FIGURE LEDGER ──
  const ledger = new Map<string, LedgerEntry[]>();
  let sendSeq = 0;
  /** This page's commands that move air's record, by the id they were sent with. */
  const ownFigures = new Map<string, { graphic: string; stamp: number }>();
  /** Air's record and the cue as the ledger last accounted for them. A field that differs when next
   *  read moved with no row heard (a reseed): it stands over every entry, as another screen's row
   *  does; a cue that moved so stands over every field. */
  const seen = new Map<string, AirNow>();
  const entries = (graphic: string) => ledger.get(graphic) || [];
  /** Whether a row's figures can move an entry's: a row sent for one cue leaves what was sent for
   *  another as it is (#4267). One side naming none says nothing. */
  const sameCue = (entry: LedgerEntry, cue: unknown) => !cue || !entry.cue || entry.cue === cue;
  const passed = (graphic: string, keys: readonly string[] | null, upTo: number, cue?: unknown) => {
    for (const entry of entries(graphic)) if (entry.stamp <= upTo && sameCue(entry, cue)) for (const key of keys || Object.keys(entry.figures)) entry.past.add(key);
  };
  const airNow = (graphic: string): AirNow => {
    const now = io.air(graphic);
    return { aired: copy(now.aired), cue: now.cue };
  };
  const account = (graphic: string) => {
    const now = airNow(graphic);
    const was = seen.get(graphic);
    if (was && was.cue !== now.cue) passed(graphic, null, Infinity);
    else if (was) {
      const keys = Object.keys(was.aired).concat(Object.keys(now.aired)).filter((key, i, all) => all.indexOf(key) === i);
      passed(graphic, keys.filter((key) => was.aired[key] !== now.aired[key]), Infinity);
    }
    seen.set(graphic, now);
  };
  const own = (graphics: readonly string[], apply: () => void) => {
    for (const graphic of graphics) account(graphic);
    apply();
    for (const graphic of graphics) seen.set(graphic, airNow(graphic));
  };
  /** The entries still able to decide something: every pending one, and every landed one with a
   *  field that air's record has not taken past and no newer landed entry carries, or with a pending
   *  entry older than it (which a late answer is judged against, `unreplaced`). The rest go. */
  const live = (list: readonly LedgerEntry[]) =>
    list.filter(
      (e, i) =>
        !e.landed ||
        list.slice(0, i).some((o) => !o.landed) ||
        Object.keys(e.figures).some((key) => !e.past.has(key) && !list.slice(i + 1).some((n) => n.landed && has(n.figures, key))),
    );
  const book = (graphic: string, stamp: number, figures: Record<string, string>) => {
    account(graphic);
    const entry: LedgerEntry = { stamp, figures, landed: false, past: new Set() };
    ledger.set(graphic, live(entries(graphic)).concat([entry]));
    return entry;
  };
  const settle = (graphic: string, entry: LedgerEntry, reached: boolean) => {
    if (reached) entry.landed = true;
    else ledger.set(graphic, entries(graphic).filter((e) => e !== entry));
  };
  const mine = (oid: string, graphic: string, stamp: number) => {
    ownFigures.set(oid, { graphic, stamp });
    for (const old of ownFigures.keys()) if (ownFigures.size > 1024) ownFigures.delete(old);
  };
  /** The press a row of these figures answers, when rows carry no id: own rows come back in press
   *  order, so it is the oldest send still due for these fields when that send's figures are these;
   *  when they are not, the row answers an older send the ledger already let go, and takes nothing
   *  still due past. With none due, it is another screen's. */
  const sameFigures = (graphic: string, fields: Record<string, string>, cue: unknown) => {
    const keys = Object.keys(fields);
    for (const e of entries(graphic)) {
      if (!sameCue(e, cue) || !keys.every((k) => has(e.figures, k)) || keys.every((k) => e.past.has(k))) continue;
      return keys.every((k) => e.figures[k] === String(fields[k])) ? e.stamp : e.stamp - 1;
    }
    return null;
  };
  /** Per graphic, the fields whose figure on air is an own older send that a newer one overtook. */
  const overtook = new Map<string, Set<string>>();
  const hearOwn = (graphic: string, fields: Record<string, string> | undefined, cue: unknown) => {
    const late = overtook.get(graphic) || new Set<string>();
    overtook.set(graphic, late);
    if (!fields) return late.clear();
    const keys = Object.keys(fields);
    keys.forEach((key) => late.delete(key));
    const at = entries(graphic).filter((e) => !e.heard && sameCue(e, cue) && keys.length > 0 && keys.every((k) => has(e.figures, k) && e.figures[k] === String(fields[k])))[0];
    if (!at) return;
    at.heard = true;
    const aired = io.air(graphic).aired;
    for (const key of keys)
      if (entries(graphic).some((n) => n.heard && n.stamp > at.stamp && has(n.figures, key) && n.figures[key] === aired[key] && aired[key] !== at.figures[key])) late.add(key);
  };
  const hear = (items: readonly HeardItem[], claimed?: (msg: unknown) => boolean) => {
    // Before any of them: the page applies them all after this returns, so what they will leave on
    // air's record is booked as accounted only once they are applied (the returned commit).
    items.map((item) => item.graphic).filter((g, i, all) => all.indexOf(g) === i).forEach(account);
    const taken: { graphic: string; fields: Record<string, string> | undefined }[] = [];
    for (const item of items) {
      // A command air's record is about to take. It takes its fields past every send pressed no
      // later than it: this page's own row past its own send and older ones, another screen's row
      // (or one with no id this page knows) past all. One this page already applied here moves
      // nothing, and says only that it committed: older own sends are past it. A stop clears the
      // record, every field.
      const fields = figuresOf(item.msg);
      if (io.byValue && (fields || item.msg.t === 'stop')) hearOwn(item.graphic, fields, item.msg.cue);
      const id = oidOf(item.msg);
      const known = id === null ? undefined : ownFigures.get(id);
      const ownStamp = known && known.graphic === item.graphic ? known.stamp : id === null && io.byValue && fields ? sameFigures(item.graphic, fields, item.msg.cue) : null;
      const applied = !!claimed && !!claimed(item.msg);
      if ((!fields && item.msg.t !== 'stop') || (applied && ownStamp === null)) continue;
      passed(item.graphic, fields ? Object.keys(fields) : null, ownStamp === null ? Infinity : applied ? ownStamp - 1 : ownStamp, fields ? item.msg.cue : undefined);
      if (!applied) taken.push({ graphic: item.graphic, fields });
    }
    return () => {
      for (const t of taken) {
        const was = seen.get(t.graphic) as AirNow;
        const aired = t.fields ? copy(was.aired) : {};
        if (t.fields) for (const k in t.fields) if (has(t.fields, k)) aired[k] = String(t.fields[k]);
        seen.set(t.graphic, { aired, cue: was.cue });
      }
    };
  };
  const heardCue = (graphic: string, cue: string | null) => {
    const was = seen.get(graphic) || airNow(graphic);
    seen.set(graphic, { aired: was.aired, cue });
  };
  const base = (graphic: string, key: string, fallback: string | undefined, cue?: string) => {
    account(graphic);
    const carrying = entries(graphic).filter((e) => has(e.figures, key) && (cue === undefined || e.cue === cue));
    const last = carrying[carrying.length - 1];
    if (last && !(last.landed && last.past.has(key))) return last.figures[key];
    if (cue !== undefined && fallback !== undefined) return fallback;
    const aired = io.air(graphic).aired;
    return aired && has(aired, key) && aired[key] !== undefined ? aired[key] : fallback;
  };
  const unreplaced = (graphic: string, figures: Record<string, string>, stamp: number, cue?: string) => {
    const newer = entries(graphic).filter((e) => e.landed && e.stamp > stamp && sameCue(e, cue));
    const out: Record<string, string> = {};
    for (const key in figures) if (has(figures, key) && !newer.some((e) => has(e.figures, key))) out[key] = figures[key];
    return out;
  };

  // ── THE INSTANCE A LIVE PRESS ACTS ON ──
  const instance = (graphic: string, drawn: string | undefined, named: string | undefined, refused: () => void) => {
    const at = io.holding(graphic);
    // Held to both: a press whose selection drew one cue and whose key named another would read one
    // cue's values and act on the other's layer, so it goes nowhere.
    const want = drawn !== undefined ? drawn : named;
    const disagree = drawn !== undefined && named !== undefined && drawn !== named;
    const captured = at === false || disagree || (want !== undefined && want !== at) ? false : at;
    return () => {
      if (captured !== false && io.holding(graphic) === captured) return true;
      refused();
      return false;
    };
  };

  // ── ONE PRESS AFTER ANOTHER, per graphic ──
  /** Each graphic's last press, which the next one waits for. */
  const presses = new Map<string, Promise<void>>();
  /** Each graphic's last press's gate, which the next one's fallback counts from. */
  const pressGates = new Map<string, Promise<unknown>>();
  const quiet = (p: Promise<unknown>) =>
    p.then(
      () => undefined,
      () => undefined,
    );
  const after = <T>(graphic: string, waits: readonly Promise<unknown>[], gate: Promise<unknown>, press: () => Promise<T>): Promise<T> => {
    const before = presses.get(graphic);
    const all = (before ? [before as Promise<unknown>] : []).concat(waits);
    // The press before this one may still be in its gate: its send's window counts from its end.
    const gateBefore = pressGates.get(graphic) || Promise.resolve();
    let timer: unknown;
    let started = false;
    const waited =
      all.length > 0
        ? Promise.race([
            Promise.all(all),
            gateBefore.then(
              () =>
                new Promise<void>((resolve) => {
                  if (!started) timer = io.setTimeout(resolve, io.waitMs);
                }),
            ),
          ])
        : Promise.resolve();
    const ran = Promise.all([waited, gate]).then(() => {
      started = true;
      io.clearTimeout(timer);
      return press();
    });
    pressGates.set(graphic, gate);
    void quiet(gate).then(() => {
      if (pressGates.get(graphic) === gate) pressGates.delete(graphic);
    });
    // The next press waits for this one whether or not it failed.
    const done = quiet(ran);
    presses.set(graphic, done);
    void done.then(() => {
      if (presses.get(graphic) === done) presses.delete(graphic);
    });
    return ran;
  };
  /** Each graphic's own sends of this page still out, all of them. */
  const ownSends = new Map<string, Promise<void>>();
  const behind = <T>(graphics: readonly string[], run: Promise<T>): Promise<T> => {
    const done = quiet(run);
    for (const graphic of graphics) {
      const before = ownSends.get(graphic);
      const settled = before ? Promise.all([before, done]).then(() => {}) : done;
      ownSends.set(graphic, settled);
      void settled.then(() => {
        if (ownSends.get(graphic) === settled) ownSends.delete(graphic);
      });
    }
    return run;
  };
  const outs = (graphic: string): Promise<unknown>[] => {
    const own = ownSends.get(graphic);
    return own ? [own] : [];
  };

  // ── THIS PAGE'S OWN TAKES AND OUTS, from the press until the log shows them ──
  type CueRow = { cue: string | null };
  const ownCues = new Map<string, CueRow[]>();
  const cueWaiters = new Map<string, (() => void)[]>();
  /** The presses waiting their turn, per graphic (`claim`). */
  const claims = new Map<string, Set<{ cue: string | false; gone: boolean }>>();
  const keepCues = (graphic: string, rows: CueRow[]) => {
    if (rows.length) return void ownCues.set(graphic, rows);
    ownCues.delete(graphic);
    const waiting = cueWaiters.get(graphic) || [];
    cueWaiters.delete(graphic);
    waiting.forEach((run) => run());
  };
  const cueSent = (graphic: string, cue: string | null) => {
    const row: CueRow = { cue };
    ownCues.set(graphic, (ownCues.get(graphic) || []).concat([row]));
    (claims.get(graphic) || new Set()).forEach((c) => {
      if (c.cue !== cue) c.gone = true;
    });
    return () => keepCues(graphic, (ownCues.get(graphic) || []).filter((r) => r !== row));
  };
  const cueBack = (graphic: string, cue: string | null) => {
    // Back in send order: the row is the oldest of this page's own still due with that cue.
    const rows = ownCues.get(graphic) || [];
    const at = rows.map((r) => r.cue).indexOf(cue);
    if (at !== -1) keepCues(graphic, rows.slice(at + 1));
  };
  const cueDue = (graphic: string) => {
    const rows = ownCues.get(graphic);
    return rows ? rows[rows.length - 1].cue : undefined;
  };
  const cuesBack = (graphic: string) =>
    new Promise<void>((resolve) => {
      if (!ownCues.has(graphic)) return resolve();
      cueWaiters.set(graphic, (cueWaiters.get(graphic) || []).concat([resolve]));
    });
  const claim = (graphic: string, cue: string | false) => {
    const mine = { cue, gone: false };
    const all = claims.get(graphic) || new Set();
    claims.set(graphic, all.add(mine));
    return () => {
      all.delete(mine);
      return !mine.gone;
    };
  };

  // ── THE FIGURES OF PRESSES STILL OUT, on their cue's values ──
  const rides = new Map<string, RidingPress[]>();
  const ride = (cue: string, press: RidingPress) => {
    rides.set(cue, (rides.get(cue) || []).concat([press]));
    return () => {
      const left = (rides.get(cue) || []).filter((p) => p !== press);
      if (left.length) rides.set(cue, left);
      else rides.delete(cue);
    };
  };
  const riding = (cue: string, untyped: (was: Record<string, unknown>, key: string) => boolean) => {
    const figures: Record<string, string> = {};
    const was: Record<string, unknown> = {};
    for (const p of rides.get(cue) || []) {
      const kept = unreplaced(p.graphic, p.moved, p.stamp, cue);
      for (const key in kept) {
        if (!has(kept, key) || !untyped(p.was, key)) continue;
        figures[key] = kept[key];
        was[key] = p.was[key];
      }
    }
    return { figures, was };
  };

  return {
    nextStamp: () => sendSeq + 1,
    stamp: () => (sendSeq += 1),
    book,
    settle,
    stopped: (graphic, stamp) => passed(graphic, null, stamp - 1),
    mine,
    hear,
    heardCue,
    own,
    account,
    base,
    overtaken: (graphic, key) => (overtook.get(graphic) || new Set()).has(key),
    unreplaced,
    instance,
    after,
    behind,
    outs,
    cueSent,
    cueBack,
    cueDue,
    cuesBack,
    claim,
    ride,
    riding,
  };
}

/** `createLivePress` as a page's script declares it: the exported controller's copy. */
export const LIVE_PRESS_PAGE_JS = `var createLivePress = (${String(createLivePress)});`;
