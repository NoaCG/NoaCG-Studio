// THE FINGERS ON A GRAPHIC'S OWN CONTROLS (docs/work-specs/dashboard-pages/quick-rules.md Q3 and Q4): what a
// press of one is, and what it came to. Not ./buttonPress.ts, whose buttons turn from Take to Out: a control
// that counts must hear every finger and every press.
//
// It sends nothing itself: `run` is the page's verb (./graphicVerbs.ts), and one press runs it once.
//
// Runtime imports carry `.ts`, so scripts/quick-press.test.mjs runs it in Node.

import type { PressDone } from './panelActions';
import { UNCONFIRMED_MS } from './dockPress.ts';
import { storePart, type StorePart } from './storePart.ts';
import { TAKE_BOUNCE_MS } from './takeBounce.ts';

/** How long a button says why its press came to nothing. */
export const SAID_MS = 6000;
/** How long a question stands: a second press within it is the answer (list-rules.md L4). */
export const ASK_MS = 10_000;

export const STILL_DOWN = 'Another button was still down, so nothing was sent.';

/** One pressable part of a button, as it is at this moment. */
export interface QuickPart {
  /** Its graphic, control and option: two buttons of one control share their marks. */
  key: string;
  name: string;
  /** What a press of it moves: a place in the shared data, or the cue on air there. Another one by the up sends nothing. */
  about: string | null;
  /** What the button is set to besides its control: its step, or what a list has waiting. Another one by the up sends nothing. */
  set?: number | string;
  /** Every press of it counts, however quick. */
  counts: boolean;
  /** A verb: a press of it about something else is another press, and no second half of a double click. */
  verb?: true;
  /** What it would send: a second press so soon after the first still goes where this is another by then. */
  sends?: string;
  /** Why a press would do nothing, or null. */
  refused: string | null;
  /** It puts a cue on PREVIEW, and Take is about what is there: a Take while a finger is still on one of these sends nothing. */
  picks?: true;
  takes?: true;
  /** `at`: when the finger went down. */
  run: (at: number) => Promise<PressDone>;
}

export interface QuickMark {
  state: 'sending' | 'unknown' | 'said';
  /** What was live on the graphic at the press (`about`): the mark goes with it. */
  about: string | null;
  note?: string;
  /** It asks for the same press again. */
  asks?: true;
}

export interface QuickPressIo {
  now: () => number;
  setTimeout: (run: () => void, ms: number) => unknown;
  clearTimeout: (timer: unknown) => void;
  /** A part by its place on the board, read now and not from the drawing; null when it is gone. */
  part: (id: string) => QuickPart | null;
  /** The status line. */
  note: (text: string) => void;
  /** A press that was to put something on PREVIEW did nothing: what was there before still is. */
  missed?: () => void;
}

export interface QuickPresses {
  marks: StorePart<Readonly<Record<string, QuickMark>>>;
  /** `at`: the event's own time. `by`: the finger or the key. Each is held by itself. */
  down: (id: string, at: number, by?: number | string) => void;
  /** `stayed`: the finger is where it went down, so a button that is not under it any more has gone or moved. */
  up: (id: string | null, by?: number | string, stayed?: boolean) => void;
  cancel: () => void;
  /** A finger is down on a cue that goes to PREVIEW: a Take now would be about the one before. */
  picking: () => boolean;
  /** A click with no down, as a screen reader makes it. */
  click: (id: string, at: number) => void;
  /** The board is there: also again after `dispose`, as React's development build mounts it twice. */
  start: () => void;
  dispose: () => void;
}

export function createQuickPresses(io: QuickPressIo): QuickPresses {
  const marks = storePart<Readonly<Record<string, QuickMark>>>({});
  const held = new Map<number | string, { id: string; at: number; key: string; name: string; about: string | null; set?: number | string; picks?: true; refused: boolean } | null>();
  /** When a press that does not count was last sent. */
  const sentAt = new Map<string, number>();
  /** Presses of a control still out, and the newest of them that got no answer, until a later one does. */
  const out = new Map<string, number>();
  const doubt = new Map<string, number>();
  const sure = new Map<string, number>();
  const bounceKey = (part: QuickPart) => (part.verb ? `${part.key} ${part.about} ${part.sends ?? ''}` : part.key);
  let count = 0;
  const timers = new Map<string, unknown>();
  let ended = false;

  const mark = (key: string, next: QuickMark | null, ms?: number) => {
    if (ended) return;
    io.clearTimeout(timers.get(key));
    timers.delete(key);
    marks.set(({ [key]: _was, ...others }) => (next ? { ...others, [key]: next } : others));
    if (ms !== undefined) timers.set(key, io.setTimeout(() => over(key, next), ms));
  };
  /** A mark's time is over: a refusal gives way to the question that stood before it. */
  const over = (key: string, was: QuickMark | null) => {
    if (was?.state === 'said' && doubt.has(key)) return mark(key, { state: 'unknown', about: was.about }, UNCONFIRMED_MS);
    doubt.delete(key);
    mark(key, null);
  };
  const say = (part: Pick<QuickPart, 'key' | 'about'>, note: string) => {
    // A refusal takes no "sending" away from a press that is still out.
    if (!out.get(part.key)) mark(part.key, { state: 'said', about: part.about, note }, SAID_MS);
    io.note(note);
  };

  const run = async (part: QuickPart, at: number) => {
    const { key, about } = part;
    const n = (count += 1);
    if (!part.counts) sentAt.set(bounceKey(part), io.now());
    out.set(key, (out.get(key) ?? 0) + 1);
    mark(key, { state: 'sending', about });
    let done: PressDone;
    try {
      done = await part.run(at);
    } catch (error) {
      done = { outcome: 'failed', note: error instanceof Error ? error.message : String(error) };
    }
    const left = (out.get(key) ?? 1) - 1;
    out.set(key, left);
    const { outcome, note } = done;
    if (outcome === 'accepted') sure.set(key, Math.max(n, sure.get(key) ?? 0));
    if (outcome === 'unknown') doubt.set(key, Math.max(n, doubt.get(key) ?? 0));
    if ((doubt.get(key) ?? 0) < (sure.get(key) ?? 0)) doubt.delete(key);
    if (note) io.note(note);
    // A press that was refused is said even when a later one of the control went.
    if (outcome === 'refused' || outcome === 'failed') {
      return mark(key, { state: 'said', about, note: note || 'Not sent', ...(done.asks ? { asks: true } : {}) }, done.asks ? ASK_MS : SAID_MS);
    }
    if (left > 0 || marks.get()[key]?.state === 'said') return;
    if (doubt.has(key)) mark(key, { state: 'unknown', about }, UNCONFIRMED_MS);
    else mark(key, null);
  };

  const picking = () => [...held.values()].some((h) => h?.picks);
  const down: QuickPresses['down'] = (id, at, by = 0) => {
    const part = io.part(id);
    held.set(by, part && { id, at, key: part.key, name: part.name, about: part.about, set: part.set, picks: part.picks, refused: !!part.refused });
  };
  const up: QuickPresses['up'] = (id, by = 0, stayed = false) => {
    const h = held.get(by);
    held.delete(by);
    if (!h) return;
    if (h.id !== id) {
      if (!h.picks || (!stayed && io.part(h.id))) return;
      io.missed?.();
      return say(h, `${h.name} changed while you pressed, so nothing was sent.`);
    }
    const part = io.part(id);
    if (h.picks && (!part || part.key !== h.key || part.about !== h.about || part.set !== h.set || part.refused)) io.missed?.();
    if (!part || part.key !== h.key || part.about !== h.about || part.set !== h.set) return say(h, `${h.name} changed while you pressed, so nothing was sent.`);
    if (part.takes && picking()) return say(part, STILL_DOWN);
    if (part.refused) return say(part, part.refused);
    // Grey as the finger went down: it was no Take that was pressed.
    if (part.takes && h.refused) return say(part, `${h.name} changed while you pressed, so nothing was sent.`);
    if (!part.counts && h.at - (sentAt.get(bounceKey(part)) ?? -Infinity) < TAKE_BOUNCE_MS) return;
    void run(part, h.at);
  };
  return {
    marks,
    down,
    up,
    cancel: () => {
      if (picking()) io.missed?.();
      held.clear();
    },
    picking,
    click(id, at) {
      down(id, at, 'click');
      up(id, 'click');
    },
    start: () => { ended = false; },
    dispose() {
      ended = true;
      held.clear();
      for (const timer of timers.values()) io.clearTimeout(timer);
      timers.clear();
    },
  };
}
