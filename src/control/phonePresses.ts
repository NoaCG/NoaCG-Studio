// THE PHONE PAGE'S PRESSES (docs/work-specs/phone-page/spec.md D5, D7, D10): the lock, what a tap may
// start, and how long it may go on. It sends nothing itself: every press runs the page's own verb.
//
// Two kinds. What STARTS something (Play, a card's button, + and -) is over PHONE_PRESS_MS after the
// tap, and at once when the page locks. What STOPS something (Out, All out) goes on until it is
// answered, as on a computer, unless the phone stopped the page in between: an Out that leaves
// minutes later could take off what somebody else has put up since.
//
// The Live dock runs its cards' presses here too (docs/work-specs/obs-scene-operations/spec.md AC-11):
// never locked, and never taken for asleep (`DOCK_CARDS`).
//
// Plain functions and timers through `io`: scripts/phone-presses.test.mjs runs it in Node.

import { storePart } from './storePart.ts';

/** How long a press that starts something may still leave the phone. */
export const PHONE_PRESS_MS = 10_000;
/** A second tap on one card button within this is the same tap. */
export const PHONE_TAP_MS = 400;
/** How long a hold takes. */
export const HOLD_MS = 1_000;
/** Which of a card's buttons take a hold (D8): each its graphic declares destructive, and the built-in match
 *  clock's reset. That one is not declared so; shows saved long ago carry it that way, so it is told by its
 *  event. A Small quick button of a dashboard has an outline of its own for them. */
export const takesHold = (button: { event: string; destructive?: boolean }): boolean => !!button.destructive || button.event === 'clockReset';
/** The page looks at the clock this often while a press is out… */
const BEAT_MS = 1_000;
/** …and a gap this long means that the phone had stopped it. */
export const ASLEEP_MS = 5_000;

export interface PhonePress {
  /** `values`: "Show the new values" of a sheet, which `graphic` then names (`valuesOf`). */
  kind: 'play' | 'card' | 'values' | 'out' | 'all';
  /** Null for All out. */
  graphic: string | null;
  /** The cue a Play puts up. */
  cueId?: string;
  /** The graphics on a Play's layer, its own included: it replaces what is there. */
  layer?: readonly string[];
  /** The cue that an Out or All out takes off, by graphic. The page drops it from what is up as the
   *  press leaves, before anybody has answered. */
  up?: Readonly<Record<string, string>>;
  /** What the line names it by. */
  label: string;
}

/** One press, while it is out or was not confirmed. */
export interface PhoneMark extends PhonePress {
  state: 'sending' | 'unconfirmed';
}

/** The `graphic` of a press of `values`: no graphic's own name. */
export const valuesOf = (sourceId: string): string => `source ${sourceId}`;

/** What a press came to: `settled` when it landed or the page has said why not. */
export type PhoneResult = 'settled' | 'unknown';

export interface PhoneState {
  locked: boolean;
  /** In the order they were pressed. */
  marks: readonly PhoneMark[];
}

export interface PhonePresses {
  get: () => PhoneState;
  subscribe: (listener: () => void) => () => void;
  unlock: () => void;
  lock: () => void;
  /** Start something: false when the tap does nothing. `button` tells one card's buttons apart. */
  start: (press: PhonePress, button: string, run: (limit: AbortSignal) => Promise<PhoneResult>) => boolean;
  /** Take something off: false when the tap does nothing. `slept` says that the phone stopped the page
   *  since, so what the run came to says nothing about air. */
  stop: (press: PhonePress, run: (slept: () => boolean) => Promise<PhoneResult>) => boolean;
  /** Read the clock now, before an attempt leaves and as the page comes back. */
  check: () => void;
  /** What is on air, as heard: a press not confirmed is over once air shows what it did. */
  reconcile: (live: Readonly<Record<string, string | null | undefined>>) => void;
  /** What waits for a cell was heard anew: it says what a press of `values` came to. */
  valuesHeard: () => void;
  dispose: () => void;
}

export interface PhonePressIo {
  now: () => number;
  setTimeout: (run: () => void, ms: number) => unknown;
  clearTimeout: (timer: unknown) => void;
  /** End every press of this page, the Outs too (hostedControl.ts `stopSending`). */
  stopSending: () => void;
}

/** Where the presses run. */
export interface PressPlace {
  /** The page opens locked. */
  locked: boolean;
  /** A long gap between two looks at the clock means that the page was stopped, and ends every press. */
  sleeps: boolean;
}
export const ON_PHONE: PressPlace = { locked: true, sleeps: true };
/** OBS slows a dock's timers while it is hidden, and a computer does not suspend it: a late look ends
 *  only what is over its own time, and never the dock's Takes and Outs. */
export const DOCK_CARDS: PressPlace = { locked: false, sleeps: false };

interface Out {
  mark: PhoneMark;
  at: number;
  /** Null for what stops something. */
  limit: AbortController | null;
  /** The phone stopped the page while it was out, and its sending was ended with every other. */
  slept?: boolean;
}

/** A press without the graphics that `keep` lets go, or null when it has none left to take off. */
function narrowed(mark: PhoneMark, keep: (graphic: string, cueId: string) => boolean): PhoneMark | null {
  const all = Object.entries(mark.up ?? {});
  const left = all.filter(([graphic, cueId]) => keep(graphic, cueId));
  return left.length === 0 ? null : left.length === all.length ? mark : { ...mark, up: Object.fromEntries(left) };
}

export function createPhonePresses(io: PhonePressIo, place: PressPlace = ON_PHONE): PhonePresses {
  const part = storePart<PhoneState>({ locked: place.locked, marks: [] });
  /** Presses whose answer is not back, and those that ended without one. */
  let out: Out[] = [];
  let unsure: PhoneMark[] = [];
  const tapped = new Map<string, number>();
  let beat: unknown;
  let lastBeat = 0;

  const say = () => part.set((was) => ({ ...was, marks: [...unsure, ...out.map((o) => o.mark)] }));

  /** Over without an answer: nothing more of it is sent from here, and the page says that it does not know. */
  const giveUp = (which: (o: Out) => boolean) => {
    const over = out.filter(which);
    if (over.length === 0) return;
    out = out.filter((o) => !over.includes(o));
    for (const o of over) o.mark = { ...o.mark, state: 'unconfirmed' };
    unsure = [...unsure, ...over.map((o) => o.mark)];
    for (const o of over) o.limit?.abort();
    say();
  };

  const check = () => {
    const now = io.now();
    const asleep = place.sleeps && out.length > 0 && now - lastBeat > ASLEEP_MS;
    lastBeat = now;
    if (asleep) {
      for (const o of out) o.slept = true;
      giveUp(() => true);
      io.stopSending();
      return;
    }
    giveUp((o) => !!o.limit && now - o.at >= PHONE_PRESS_MS);
  };

  const beats = () => {
    if (beat !== undefined) return;
    beat = io.setTimeout(() => {
      beat = undefined;
      check();
      if (out.length > 0) beats();
    }, BEAT_MS);
  };

  const press = (o: Out, run: () => Promise<PhoneResult>) => {
    // A new press on the graphic replaces what an older one left unsaid; one on All out replaces all.
    unsure = o.mark.kind === 'all' ? unsure.filter((m) => m.kind === 'values') : unsure.flatMap((m) => (m.graphic === o.mark.graphic ? [] : m.kind === 'all' ? (narrowed(m, (g) => g !== o.mark.graphic) ?? []) : m));
    if (out.length === 0) lastBeat = io.now();
    out = [...out, o];
    say();
    beats();
    const over = (result: PhoneResult) => {
      if (out.includes(o)) {
        if (result === 'unknown') return giveUp((x) => x === o);
        out = out.filter((x) => x !== o);
      } else if (result === 'settled' && !o.slept) {
        // Its answer came after all.
        unsure = unsure.filter((m) => m !== o.mark);
      }
      say();
    };
    void run().then(over, () => over('unknown'));
  };

  return {
    get: part.get,
    subscribe: part.subscribe,
    unlock: () => part.set((was) => ({ ...was, locked: false })),
    lock() {
      part.set((was) => ({ ...was, locked: true }));
      giveUp((o) => !!o.limit);
    },
    start(mark, button, run) {
      check();
      if (part.get().locked) return false;
      const key = `${mark.graphic}:${button}`;
      const now = io.now();
      if (mark.kind === 'play') {
        // Each Play waits for its own answer.
        if (out.some((o) => o.mark.kind === 'play' && o.mark.graphic === mark.graphic)) return false;
        // The sender drops an Out that a Play replaces, and the Play is over in ten seconds: with both gone
        // the graphic would stay up. So the Out is answered first.
        if (phoneStopOf(out.map((o) => o.mark), mark.layer ?? [mark.graphic!])) return false;
      } else if (mark.kind === 'values') {
        if (out.some((o) => o.mark.graphic === mark.graphic)) return false;
      } else {
        const last = tapped.get(key);
        if (last !== undefined && now - last < PHONE_TAP_MS) return false;
        tapped.set(key, now);
      }
      const limit = new AbortController();
      press({ mark: { ...mark, state: 'sending' }, at: now, limit }, () => run(limit.signal));
      return true;
    },
    stop(mark, run) {
      check();
      if (part.get().locked) return false;
      if (mark.kind === 'out' && out.some((o) => o.mark.kind === 'out' && o.mark.graphic === mark.graphic)) return false;
      // The presses this one replaces have nothing more to say: the sender drops them (graphicVerbs.ts).
      const replaced = out.filter((o) => o.limit && o.mark.kind !== 'values' && (mark.kind === 'all' || o.mark.graphic === mark.graphic));
      out = out.filter((o) => !replaced.includes(o));
      for (const o of replaced) o.limit!.abort();
      const o: Out = { mark: { ...mark, state: 'sending' }, at: io.now(), limit: null };
      press(o, () => run(() => !!o.slept));
      return true;
    },
    check,
    reconcile(live) {
      const left = unsure.flatMap((m) => {
        if (m.kind === 'all' || m.kind === 'out') return narrowed(m, (graphic, cueId) => live[graphic] === cueId) ?? [];
        if (m.kind === 'values') return m;
        // A card's press is over with its graphic.
        return (m.kind === 'play' ? live[m.graphic!] !== m.cueId : !!live[m.graphic!]) ? m : [];
      });
      if (left.length === unsure.length && left.every((m, i) => m === unsure[i])) return;
      unsure = left;
      say();
    },
    valuesHeard() {
      if (!unsure.some((m) => m.kind === 'values')) return;
      unsure = unsure.filter((m) => m.kind !== 'values');
      say();
    },
    dispose() {
      if (beat !== undefined) io.clearTimeout(beat);
      beat = undefined;
      for (const o of out) o.limit?.abort();
      out = [];
      unsure = [];
      say();
    },
  };
}

/** The Out or All out that is taking one of these graphics off, while it has no answer or was not confirmed. */
export function phoneStopOf(marks: readonly PhoneMark[], graphics: readonly string[]): PhoneMark | undefined {
  return marks.find((m) => graphics.some((graphic) => m.up?.[graphic] !== undefined));
}

/** What the page's one line says about its presses, or null. The newest one not confirmed is named.
 *  `waits`: a Play of the graphic is held, because the one before may still land (takesOut.ts). */
export function phonePressLine(marks: readonly PhoneMark[], waits: (graphic: string) => boolean = () => false): string | null {
  const unsure = marks.filter((m) => m.state === 'unconfirmed');
  const last = unsure[unsure.length - 1];
  if (!last) return null;
  const what = last.kind === 'all' ? 'All out' : last.kind === 'out' ? `Out, ${last.label}` : last.label;
  const held = last.kind === 'play' && waits(last.graphic!) ? ' Play is back within 30 seconds.' : '';
  return `Not confirmed: ${what}. Look at the output.${held}`;
}

export interface Hold {
  down: () => void;
  /** The finger left the button, moved off it, or the page locked. */
  up: () => void;
}

/** One press and hold. `done` runs once, after HOLD_MS with the finger still down. */
export function createHold(io: Pick<PhonePressIo, 'now' | 'setTimeout' | 'clearTimeout'>, done: () => void): Hold {
  let timer: unknown;
  const up = () => {
    if (timer !== undefined) io.clearTimeout(timer);
    timer = undefined;
  };
  return {
    up,
    down() {
      up();
      const from = io.now();
      timer = io.setTimeout(() => {
        timer = undefined;
        // A timer that runs late woke up with the page: nobody has held anything meanwhile.
        if (io.now() - from < HOLD_MS + BEAT_MS) done();
      }, HOLD_MS);
    },
  };
}
