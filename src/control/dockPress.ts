// A DOCK PRESS IS BOUND TO ITS CUE AND ITS ACTION (docs/work-specs/obs-scene-operations/spec.md
// AC-2). The dock used to run a Companion key's `take-cue`, a toggle that chose Take or Out from the
// cue's state at dispatch. A press now carries the cue and the action its button showed, and runs
// only that action (./graphicVerbs.ts `press`); when the cue's state no longer matches, the press is
// refused and says so. So two Take presses, from any mix of the dock, the playout page and a
// Companion key (whose press carries what its key showed, ./panelFeedback.ts `judgePress`), never
// make an Out.
//
// What a row shows, one of four (AC-2 "States"):
//   sending      from the input until the answer, painted at once (D1);
//   the new state, once the server logged the command: the cue's own air state, as the page's air
//                part has it (a published press moves the air marker on its answer), so nothing
//                here claims what an output did (AC-2 "Output confirmation");
//   refused      with the reason, for a while, the cue's own action offered again;
//   not confirmed when no answer came. No new action is offered then. The page reconciles by the
//                command's id: the air marker moves for this press only when the log is heard
//                carrying its id (./markerSender.ts `heardOwn`), so a cue whose air comes to match
//                the press is confirmed. Stop sending stays where the page has it.
//
// The session's `air` part stays the one owner of live state; this holds only what each press came
// to. Plain functions and timers through `io`: scripts/dock-press.test.mjs runs it in Node.

import { storePart } from './storePart.ts';

export type DockAction = 'take' | 'out';

/** What one press came to (./graphicVerbs.ts `press`). */
export interface DockOutcome {
  ok: boolean;
  note: string;
  /** No answer came: it may still commit. */
  uncertain?: true;
  /** The same, where the cue's own state goes on saying it: the mark reads as not sent. */
  unheard?: true;
  /** Late, with the server out of reach: not sent on (#4830). */
  dropped?: true;
  /** Nothing to say: a later press took its place (#4878). */
  replaced?: true;
  /** An Out not sent, and no failure: the id of the other cue that is up there (#4864). */
  leftOn?: string;
}

/** One cue's press, while it says something its air state does not. */
export interface DockMark {
  phase: 'sending' | 'landed' | 'refused' | 'unconfirmed';
  action: DockAction;
  /** The refusal's or the failure's sentence. */
  note: string | null;
  /** When the phase began. */
  at: number;
  /** An Out not sent, and no failure: the id of the other cue that is up there (#4864). */
  leftOn?: string;
}

/** How long a refusal stays on its row: long enough to read, then the row is the cue's again. */
export const REFUSED_SHOW_MS = 6000;
/** How long a press that landed may wait for the page to draw the air it left before the row reads
 *  air again whatever it says (a later press of another screen can stand over it). */
export const LANDED_DRAW_MS = 2000;
/**
 * How long a press with no answer stays "not confirmed", offering no new action, while the log may
 * still carry its command. A copy still in flight is cut at the signed-in statement timeout (8 s,
 * ./failedSends.ts `HELD_ATTEMPT_MS`) and the database cancels a statement past it, so a command not
 * heard in 30 s is not expected to commit. Past it the row says so in words and offers the cue's
 * action again, from the air state the page holds: a row that offered nothing for ever would leave
 * the cue to the rundown alone.
 */
export const UNCONFIRMED_MS = 30_000;

/** The facts a press is judged on, at the press. */
export interface DockPressView {
  /** The cue is on air now, from the air part as the page's render holds it. */
  onAir: boolean;
  /** Why the cue's own Take would be refused (./takeBlockers.ts), or null. */
  takeRefusal: string | null;
  /** The caller has decided that this action is what its button offers (./buttonPress.ts): an earlier press
   *  with no answer does not block it, and what is on air is not asked again. */
  offered?: true;
}

export type DockJudgement = { run: true } | { refused: string } | { ignored: true };

/**
 * Judge a press of `action` on a cue: run it, refuse it in words, or ignore it while an earlier
 * press of the cue is still sending or not confirmed (its button offers no action then, so only a
 * press already on its way when the row changed arrives here).
 */
export function judgeDockPress(action: DockAction, view: DockPressView, mark: DockMark | undefined): DockJudgement {
  if (!view.offered) {
    if (mark && (mark.phase === 'sending' || mark.phase === 'unconfirmed')) return { ignored: true };
    if (action === 'take' && view.onAir) return { refused: 'Take was not sent: it is already on air.' };
    if (action === 'out' && !view.onAir) return { refused: 'Out was not sent: it is already off air.' };
  }
  if (action === 'take' && view.takeRefusal) return { refused: `Take was not sent: ${view.takeRefusal}` };
  return { run: true };
}

/** What a row draws for a cue. `action` is what its button offers, null for none. */
export interface DockRow {
  state: 'idle' | 'sending' | 'refused' | 'unconfirmed';
  action: DockAction | null;
  note: string | null;
}

/** The action's word, as its button says it. */
const word = (action: DockAction) => (action === 'take' ? 'Take' : 'Out');
/** The air the page draws is what the press did. */
const settled = (mark: DockMark, onAir: boolean) => onAir === (mark.action === 'take');
const SENDING: DockRow = { state: 'sending', action: null, note: null };

/** The row for a cue from its mark and its air state, read at `now`. */
export function dockRow(mark: DockMark | undefined, onAir: boolean, now: number): DockRow {
  const plain = (state: DockRow['state'] = 'idle', note: string | null = null): DockRow => ({ state, action: onAir ? 'out' : 'take', note });
  if (!mark) return plain();
  switch (mark.phase) {
    case 'sending':
      return SENDING;
    case 'landed':
      // Landed: the row is the air state as soon as the page has drawn it.
      return settled(mark, onAir) || now - mark.at >= LANDED_DRAW_MS ? plain() : SENDING;
    case 'unconfirmed':
      if (settled(mark, onAir)) return plain();
      if (now - mark.at >= UNCONFIRMED_MS) return plain('refused', notConfirmedWords(mark.action));
      return { state: 'unconfirmed', action: null, note: mark.note };
    case 'refused':
      return now - mark.at < REFUSED_SHOW_MS ? plain('refused', mark.note) : plain();
  }
}

const notConfirmedWords = (action: DockAction) =>
  `${word(action)} was not confirmed and its command was not heard in the log. Check the output before you press again.`;

/** How long each phase lasts before the row reads otherwise by time alone. */
const PHASE_MS: Partial<Record<DockMark['phase'], number>> = { refused: REFUSED_SHOW_MS, landed: LANDED_DRAW_MS, unconfirmed: UNCONFIRMED_MS };

export interface DockPressIo {
  now: () => number;
  setTimeout: (run: () => void, ms: number) => unknown;
  clearTimeout: (timer: unknown) => void;
}

export interface DockPresses {
  /** The marks as they stand, by cue id: a new map after every change. */
  get: () => ReadonlyMap<string, DockMark>;
  subscribe: (listener: () => void) => () => void;
  /**
   * Press `action` on a cue. Judged first (`judgeDockPress`); a press that runs is marked sending
   * before `run` is called, so the row paints it before anything is sent. Resolves when the press
   * has come to something.
   */
  press: (cueId: string, action: DockAction, view: DockPressView, run: () => Promise<DockOutcome>) => Promise<DockJudgement>;
  /** Show a sentence on the cue's row as a refusal is shown. What the earlier press comes to is still marked. */
  say: (cueId: string, action: DockAction, note: string) => void;
  /** The cue's Take that was not confirmed is over (./takesOut.ts `ended`): nothing more is said of it. */
  over: (cueId: string) => void;
  /** The air state as the page now draws it: a landed or not-confirmed press whose air has come to
   *  match it is done. */
  reconcile: (onAir: (cueId: string) => boolean | null) => void;
  dispose: () => void;
}

export function createDockPresses(io: DockPressIo): DockPresses {
  const marks = storePart<ReadonlyMap<string, DockMark>>(new Map());
  const timers = new Map<string, unknown>();
  /** Each cue's newest press, so an older press's answer never writes over a newer one. */
  const newest = new Map<string, number>();
  let presses = 0;

  const stopTimer = (cueId: string) => {
    const old = timers.get(cueId);
    if (old !== undefined) io.clearTimeout(old);
    timers.delete(cueId);
  };
  const set = (cueId: string, mark: DockMark | null) => {
    stopTimer(cueId);
    marks.set((was) => {
      const next = new Map(was);
      if (mark) next.set(cueId, mark);
      else next.delete(cueId);
      return next;
    });
    // Wake the row when its words are due to change by time alone.
    const wait = mark ? PHASE_MS[mark.phase] : undefined;
    if (mark && wait !== undefined) {
      timers.set(
        cueId,
        io.setTimeout(() => {
          timers.delete(cueId);
          if (marks.get().get(cueId) !== mark) return;
          // A refusal or a landing has said what it had to; a press never confirmed says so as a
          // refusal does, with the cue's action offered again.
          set(cueId, mark.phase === 'unconfirmed' ? { phase: 'refused', action: mark.action, note: notConfirmedWords(mark.action), at: io.now() } : null);
        }, wait),
      );
    }
  };

  return {
    get: marks.get,
    subscribe: marks.subscribe,
    async press(cueId, action, view, run) {
      const judged = judgeDockPress(action, view, marks.get().get(cueId));
      if ('ignored' in judged) return judged;
      if ('refused' in judged) {
        set(cueId, { phase: 'refused', action, note: judged.refused, at: io.now() });
        return judged;
      }
      const n = (presses += 1);
      newest.set(cueId, n);
      set(cueId, { phase: 'sending', action, note: null, at: io.now() });
      let outcome: DockOutcome;
      try {
        outcome = await run();
      } catch (e) {
        outcome = { ok: false, note: `${word(action)} failed: ${(e as Error)?.message ?? 'unknown error'}` };
      }
      if (newest.get(cueId) !== n) return judged;
      if (outcome.ok) set(cueId, { phase: 'landed', action, note: null, at: io.now() });
      else if (outcome.replaced || (!outcome.uncertain && !outcome.note)) set(cueId, null);
      else if (outcome.uncertain) set(cueId, { phase: 'unconfirmed', action, note: outcome.note, at: io.now() });
      else set(cueId, { phase: 'refused', action, note: outcome.note, at: io.now(), ...(outcome.leftOn ? { leftOn: outcome.leftOn } : {}) });
      return judged;
    },
    say: (cueId, action, note) => set(cueId, { phase: 'refused', action, note, at: io.now() }),
    over(cueId) {
      const mark = marks.get().get(cueId);
      if (mark?.phase === 'unconfirmed' && mark.action === 'take') set(cueId, null);
    },
    reconcile(onAir) {
      // A cue gone from the rundown has nothing left to show.
      const done = [...marks.get()].filter(([cueId, mark]) => {
        if (mark.phase !== 'landed' && mark.phase !== 'unconfirmed') return false;
        const air = onAir(cueId);
        return air === null || settled(mark, air);
      });
      if (done.length === 0) return;
      for (const [cueId] of done) stopTimer(cueId);
      marks.set((was) => {
        const next = new Map(was);
        for (const [cueId] of done) next.delete(cueId);
        return next;
      });
    },
    // Forgets every mark and every press still out, whose answer then writes nothing. It leaves
    // the tracker usable: React's development double-run of effects calls it on a page that stays.
    dispose() {
      for (const t of timers.values()) io.clearTimeout(t);
      timers.clear();
      newest.clear();
      marks.set(new Map());
    },
  };
}
