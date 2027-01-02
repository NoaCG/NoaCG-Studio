// A CUE THAT ASKS FIRST, AT THE PRESS (docs/work-specs/dashboard-pages/new-button-rules.md A2 and A3). Every
// Take and Re-take that a person starts passes `press` before it is sent, whatever way it came. A cue that
// asks goes when its button or key was held for a second, or when somebody pressed Take in the page's
// line. A press that is neither only puts that line there, so a way that knows nothing of holding is safe.
//
// What was held or asked about is known by its key: the cues, whether each is up, and what each holds. A
// Take goes only while its key is still the one it was. Runtime imports carry `.ts`, so
// scripts/ask-first.test.mjs runs this in Node.

import { asksFirst } from '../model/askFirst.ts';
import { canonical } from '../model/publishedRecord.ts';
import type { ShowCue } from '../model/shows';

/** What a Take would put on air. `retake`: a cue that is up, from its start again. `test`: a device
 *  cue's Send test. The others are ./sampleName.ts's. */
export interface FirstTarget {
  kind: 'take' | 'play' | 'retake' | 'test' | 'folder' | 'step';
  /** The cue, or the folder. */
  id: string;
  cueIds: readonly string[];
}

/** The line that stands. `short`: a press that was not held for its second. */
export interface FirstAsk extends FirstTarget {
  show: string;
  key: string;
  short: boolean;
}

export interface FirstIo {
  show: string;
  cue: (id: string) => ShowCue | undefined;
  up: (cue: ShowCue) => boolean;
  /** What a Take of it would send as the operator sees it: typing that is not saved yet, and the clip or address it names. */
  seen: (cue: ShowCue) => unknown;
  /** A key that is down now starts to count: `full` runs once it was held for a second, `short` when it was not.
   *  False when no key is down. */
  hold: (key: string, full: () => void, short: () => void) => boolean;
  set: (ask: FirstAsk | null) => void;
  /** Another question of the page gives way: one stands at a time. */
  alone: () => void;
  note: (text: string) => void;
}

/** How a press came. `again`: runs it once more, for a key that is held. */
export interface FirstPress {
  panel?: boolean;
  again?: () => void;
}

/** What a panel's key is told, and an agent. */
export const PANEL_ASKS = 'Asks first: answer on the page';
export const AGENT_ASKS = 'A person takes this cue.';
/** The same where its list would show two rows (./mixedRows.ts). It names no row: an agent's answers are recorded. */
export const AGENT_MIX = 'It would show another row than the other graphics of its list. A person takes this cue.';
/** The same where the cue's row and the one on air would be mixed (./graphicVerbs.ts `rowStands`). */
export const AGENT_HALF_ROW = 'Another row is on air than this cue has. A person sends this cue.';
export const CHANGED_HELD = 'Nothing was sent: it changed while you held.';
export const CHANGED_ASKED = 'Nothing was sent: it changed since the question. Press again to take it.';

/** The key of what a press would take (above). Null once a cue of it is gone. */
export function firstKey(target: Pick<FirstTarget, 'id' | 'cueIds'>, io: Pick<FirstIo, 'cue' | 'up' | 'seen'>): string | null {
  const parts: unknown[] = [target.id];
  for (const id of target.cueIds) {
    const cue = io.cue(id);
    if (!cue) return null;
    parts.push(id, io.up(cue), io.seen(cue));
  }
  // In one order, so that saving what was typed is no change.
  return canonical(parts);
}

export const firstNames = (target: Pick<FirstTarget, 'cueIds'>, cue: FirstIo['cue']): string[] =>
  target.cueIds.flatMap((id) => { const c = cue(id); return c && asksFirst(c) ? [c.label] : []; });

const quoted = (names: readonly string[]) => names.map((n) => `“${n}”`).join(', ');
/** The line's words. `folder`: the name of the folder it is about, or null. */
export function firstQuestion(ask: Pick<FirstAsk, 'short' | 'kind'>, names: readonly string[], folder: string | null): string {
  if (folder !== null) return `${quoted(names)} ${names.length === 1 ? 'asks' : 'ask'} first. Take “${folder}”?`;
  return ask.short ? `Hold for one second to ${ask.kind === 'test' ? 'send' : 'take'} ${quoted(names)}.` : `Take ${quoted(names)}?`;
}

export type FirstAsks = ReturnType<typeof createFirstAsks>;
export function createFirstAsks() {
  /** The key of the press let through, while that press runs. */
  let through: string | null = null;
  let changed = CHANGED_HELD;
  const asks = {
    /** Runs a press that was held, or answered: what it takes must still have this key. */
    let: (key: string, run: () => void, why = CHANGED_HELD) => {
      through = key;
      changed = why;
      try { run(); } finally { through = null; }
    },
    /** THE GATE. `null`: the press takes nothing. `held`: nothing may be sent. */
    press: (io: FirstIo, target: FirstTarget | null, by: FirstPress = {}): 'go' | 'held' => {
      const key = target && firstKey(target, io);
      if (through !== null) {
        if (key === through) return 'go';
        io.note(changed);
        return 'held';
      }
      if (!target || key === null || firstNames(target, io.cue).length === 0) return 'go';
      const whole = target.kind === 'folder' || target.kind === 'step';
      const ask = () => {
        io.alone();
        io.set({ kind: target.kind, id: target.id, cueIds: [...target.cueIds], show: io.show, key, short: !by.panel && !whole });
      };
      const { again } = by;
      if (by.panel || whole || !again || !io.hold(key, () => asks.let(key, again), ask)) ask();
      return 'held';
    },
    /** The key of the press that runs now, for a question that comes after this one. */
    passed: () => through,
    /** Goes on with a press that passed here before another question. `key` null: it had nothing to ask then. */
    resume: (io: FirstIo, key: string | null, now: FirstTarget | null, run: () => void) => {
      if (key === null) {
        if (asks.press(io, now) === 'go') run();
        return;
      }
      if (!now || firstKey(now, io) !== key) return io.note(CHANGED_ASKED);
      asks.let(key, run, CHANGED_ASKED);
    },
    /** *Take* in the line. `now`: what the same press would take as things stand, null when nothing. */
    answer: (io: FirstIo, ask: FirstAsk, now: FirstTarget | null, run: () => void) => {
      io.set(null);
      asks.resume(io, ask.key, now, run);
    },
  };
  return asks;
}
