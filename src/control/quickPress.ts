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

/** One pressable part of a button, as it is at this moment. */
export interface QuickPart {
  /** Its graphic, control and option: two buttons of one control share their marks. */
  key: string;
  name: string;
  /** What a press of it moves: a place in the shared data, or the cue on air there. Another one by the up sends nothing. */
  about: string | null;
  /** Every press of it counts, however quick. */
  counts: boolean;
  /** Why a press would do nothing, or null. */
  refused: string | null;
  run: () => Promise<PressDone>;
}

export interface QuickMark {
  state: 'sending' | 'unknown' | 'said';
  /** What was live on the graphic at the press (`about`): the mark goes with it. */
  about: string | null;
  note?: string;
}

export interface QuickPressIo {
  now: () => number;
  setTimeout: (run: () => void, ms: number) => unknown;
  clearTimeout: (timer: unknown) => void;
  /** A part by its place on the board, read now and not from the drawing; null when it is gone. */
  part: (id: string) => QuickPart | null;
  /** The status line. */
  note: (text: string) => void;
}

export interface QuickPresses {
  marks: StorePart<Readonly<Record<string, QuickMark>>>;
  /** `at`: the event's own time. `by`: the finger or the key. Each is held by itself. */
  down: (id: string, at: number, by?: number | string) => void;
  up: (id: string | null, by?: number | string) => void;
  cancel: () => void;
  /** A click with no down, as a screen reader makes it. */
  click: (id: string, at: number) => void;
  dispose: () => void;
}

export function createQuickPresses(io: QuickPressIo): QuickPresses {
  const marks = storePart<Readonly<Record<string, QuickMark>>>({});
  const held = new Map<number | string, { id: string; at: number; key: string; name: string; about: string | null } | null>();
  /** When a press of a control that is no step was last sent. */
  const sentAt = new Map<string, number>();
  /** Presses of a control still out, and whether one of those since the last quiet moment got no answer. */
  const out = new Map<string, number>();
  const doubt = new Set<string>();
  const timers = new Map<string, unknown>();
  let ended = false;

  const mark = (key: string, next: QuickMark | null, ms?: number) => {
    if (ended) return;
    io.clearTimeout(timers.get(key));
    timers.delete(key);
    marks.set(({ [key]: _was, ...others }) => (next ? { ...others, [key]: next } : others));
    if (ms !== undefined) timers.set(key, io.setTimeout(() => mark(key, null), ms));
  };
  const say = (part: Pick<QuickPart, 'key' | 'about'>, note: string) => {
    // A refusal takes no "sending" away from a press that is still out.
    if (!out.get(part.key)) mark(part.key, { state: 'said', about: part.about, note }, SAID_MS);
    io.note(note);
  };

  const run = async (part: QuickPart) => {
    const { key, about } = part;
    if (!part.counts) sentAt.set(key, io.now());
    out.set(key, (out.get(key) ?? 0) + 1);
    mark(key, { state: 'sending', about });
    let done: PressDone;
    try {
      done = await part.run();
    } catch (error) {
      done = { outcome: 'failed', note: error instanceof Error ? error.message : String(error) };
    }
    const left = (out.get(key) ?? 1) - 1;
    out.set(key, left);
    const { outcome, note } = done;
    if (outcome === 'unknown') doubt.add(key);
    // A press that was refused is said even when a later one of the control went.
    if (outcome === 'refused' || outcome === 'failed') {
      if (note) io.note(note);
      return mark(key, { state: 'said', about, note: note || 'Not sent' }, SAID_MS);
    }
    if (left > 0) return;
    // Nothing of a press lands later than this: what the page then reads is the figure.
    if (doubt.delete(key)) mark(key, { state: 'unknown', about }, UNCONFIRMED_MS);
    else if (marks.get()[key]?.state !== 'said') mark(key, null);
  };

  const down: QuickPresses['down'] = (id, at, by = 0) => {
    const part = io.part(id);
    held.set(by, part && { id, at, key: part.key, name: part.name, about: part.about });
  };
  const up: QuickPresses['up'] = (id, by = 0) => {
    const h = held.get(by);
    held.delete(by);
    if (!h || h.id !== id) return;
    const part = io.part(id);
    if (!part || part.key !== h.key || part.about !== h.about) return say(h, `${h.name} changed while you pressed, so nothing was sent.`);
    if (part.refused) return say(part, part.refused);
    if (!part.counts && h.at - (sentAt.get(part.key) ?? -Infinity) < TAKE_BOUNCE_MS) return;
    void run(part);
  };
  return {
    marks,
    down,
    up,
    cancel: () => held.clear(),
    click(id, at) {
      down(id, at, 'click');
      up(id, 'click');
    },
    dispose() {
      ended = true;
      held.clear();
      for (const timer of timers.values()) io.clearTimeout(timer);
      timers.clear();
    },
  };
}
