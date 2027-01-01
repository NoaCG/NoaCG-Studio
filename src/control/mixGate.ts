// THE PRESS THAT WAITS FOR AN ANSWER ABOUT TWO ROWS (#5387; docs/work-specs/dashboard-pages/list-rules.md L10):
// when it is held, what ends its question, and what a yes sends. ./mixedRows.ts says what a mix is. The page hands
// in the facts and its senders, and draws the question. Pure: scripts/mixed-rows.test.mjs runs it in Node.

import type { FirstAsks, FirstIo, FirstTarget } from './askFirst.ts';
import { createMixAsks } from './mixedRows.ts';
import { sampleStands, type SampleAnswer, type SampleAsk, type SampleGateIo, type SampleTarget } from './sampleName.ts';

/** The question that stands, with the press it holds. */
export interface MixAsk extends SampleAsk {
  /** Its cue was on air. */
  up: boolean;
  /** The key of a cue that asks first, when it was answered before this question came. */
  first: string | null;
  /** The held Update, when it is not the one of the cue being edited. */
  again?: () => void;
}

/** What is so on the page now. */
export interface MixFacts {
  show: string;
  named: SampleGateIo['named'];
  /** Whether a cue is on air, or null for one that is gone. */
  up: (cueId: string) => boolean | null;
  folder: (folderId: string) => boolean;
  /** The cue that the page's Update would send, or null. */
  edited: string | null;
  /** Another question is up, or the page takes no press. */
  quiet: boolean;
}

export interface MixGateIo extends MixFacts {
  standing: MixAsk | null;
  set: (ask: MixAsk | null) => void;
  alone: () => void;
  /** The key of the press that runs now, if its cue asked first. */
  passed: () => string | null;
}

export function createMixGate() {
  const { press, answer, ...asks } = createMixAsks();
  /** Every question keeps what it holds: the press that asks now, or the one that a changed question is still about. */
  const keeping = (io: MixGateIo, held: () => Pick<MixAsk, 'up' | 'first' | 'again'>): SampleGateIo => ({ ...io, set: (ask) => io.set(ask && { ...ask, ...held() }) });
  const gate = {
    ...asks,
    /** The question while it still holds. It ends with its cue or its rows, once its cue went on air or off, and once
     *  the page's Update would send another cue. */
    stands: (ask: MixAsk | null, now: MixFacts): MixAsk | null => {
      if (!ask || ask.show !== now.show || now.quiet) return null;
      if (ask.kind === 'folder' || ask.kind === 'step') {
        if (!now.folder(ask.id)) return null;
      } else if (now.up(ask.id) !== ask.up || (ask.kind === 'update' && !ask.again && now.edited !== ask.id)) return null;
      return sampleStands(ask, now.named(ask.cueIds)).length > 0 ? ask : null;
    },
    press: (io: MixGateIo, target: SampleTarget, at?: number, again?: () => void) =>
      press(keeping(io, () => ({ up: io.up(target.id) === true, first: io.passed(), again })), target, at),
    /** The page's own Update. */
    update: (io: MixGateIo, at?: number) => (io.edited === null ? 'go' : gate.press(io, { kind: 'update', id: io.edited, cueIds: [io.edited] }, at)),
    answer: (io: MixGateIo, now: SampleAnswer) => {
      const { up = false, first = null, again } = io.standing ?? {};
      return answer(keeping(io, () => ({ up, first, again })), now);
    },
  };
  return gate;
}

/** A held press as it would go now. */
export interface HeldPress extends Omit<SampleAnswer, 'refused'> {
  kind: SampleTarget['kind'];
  refused: () => string | null;
  target: FirstTarget;
  run: () => void;
}

/** Yes to a question that held a press, this one or our sample name. `press`: null when what it would send is gone.
 *  `first`: the key it had passed, so that a cue that asks first does not ask twice. */
export function answerHeld(press: HeldPress | null, answer: (now: SampleAnswer) => { send: boolean; note: string | null }, firstAsks: Pick<FirstAsks, 'resume'>, firstIo: FirstIo, first: string | null): void {
  if (!press) return;
  // One that is up is judged by its own press.
  const up = press.kind === 'retake' || press.kind === 'update';
  const { send, note } = answer({ what: press.what, takes: press.takes, refused: up ? null : press.refused() });
  if (note) firstIo.note(note);
  if (!send) return;
  if (press.kind === 'update') press.run();
  else firstAsks.resume(firstIo, first, press.target, press.run);
}
