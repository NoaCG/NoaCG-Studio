// THE PRODUCTION OUTPUT IN OBS, its behaviour (docs/work-specs/bridge-obs-adapter, Setup step 4).
//
// The Playout panel's OBS row draws what this module holds: one browser source in the scene
// Playout settings names, read every few seconds while the row is shown, with Put on air (a take of
// the production's output URL: the source is made or reused and shown) and Take off (an out: it is
// hidden). The Bridge, the clock and the timers come in through `io`, so it runs in Node
// (scripts/obs-output.test.mjs) and the component keeps only the render.
//
// THE RULES IT KEEPS
// - Reading pauses while a press is on the wire, and a reading that was already on its way when
//   the press went is dropped: it describes OBS from before the press.
// - "On air" needs the source shown, showing this production's output, in the scene on program.
// - A refused press stays said until the next press. A press with no clear answer (`uncertain`)
//   is never sent again here, and it is said only until a reading taken after it shows OBS.

import { storePart, type StorePart } from './storePart';
import type { ObsSceneReading, PlayoutResult } from './playoutLink';
import type { ReadyTone } from './readiness';
import type { ObsSlot } from './playoutProtocol';

/** How often the row reads its scene while it is shown. */
export const OBS_READ_MS = 3000;

export interface ObsOutputTarget {
  scene: string;
  source: string;
  /** The production's output URL; null before it is published. */
  url: string | null;
}

export interface ObsOutputIo {
  read: (scene: string, source: string) => Promise<{ result: PlayoutResult; reading?: ObsSceneReading }>;
  act: (slot: ObsSlot, verb: 'take' | 'out', url: string) => Promise<PlayoutResult>;
  setTimeout: (run: () => void, ms: number) => unknown;
  clearTimeout: (timer: unknown) => void;
}

/** `at` orders what the row heard: a reading and a press answer, counted as they arrive. */
export interface ObsOutputState {
  read?: { at: number; result: PlayoutResult; reading?: ObsSceneReading };
  sent?: { at: number; result: PlayoutResult };
  busy: boolean;
}

export interface ObsOutputView {
  state: string;
  tone: ReadyTone;
  problem?: string;
  /** This production's output is shown in the source: the press is Take off. */
  shown: boolean;
}

/** What the row says, from what the module holds. */
export function obsOutputView(s: ObsOutputState, url: string | null): ObsOutputView {
  const current = s.read;
  const slot = current?.reading?.slot;
  const ours = !!slot && !!url && slot.page === url;
  const shown = ours && slot.shown;
  const onAir = shown && !!current?.reading?.onProgram;
  const state = !url ? 'Available after publishing'
    : !current ? '…'
      : current.result.state !== 'ok' ? 'Not answering'
        : !slot || (ours && !slot.shown) ? 'Off'
          : !ours ? 'Another page'
            : onAir ? 'On air' : 'Scene not on program';
  const unanswered = !!s.sent?.result.uncertain && current?.result.state === 'ok' && current.at > s.sent.at;
  const problem = (s.sent && s.sent.result.state !== 'ok' && !unanswered ? s.sent.result.detail : undefined) ??
    (current && current.result.state !== 'ok' ? current.result.detail : undefined);
  const tone: ReadyTone = problem ? 'bad' : onAir ? 'ok' : shown || (slot && !ours) ? 'warn' : 'idle';
  return { state, tone, ...(problem ? { problem } : {}), shown };
}

export interface ObsOutput {
  part: StorePart<ObsOutputState>;
  press: (verb: 'take' | 'out') => Promise<void>;
  stop: () => void;
}

/** One row's lifetime: reads start at once and stop with `stop`. One per target; a new target is
 *  a new one, so nothing read for another scene, source or URL is ever shown. */
export function createObsOutput(target: ObsOutputTarget, io: ObsOutputIo): ObsOutput {
  const part = storePart<ObsOutputState>({ busy: false });
  let alive = true;
  let generation = 0;
  let timer: unknown;
  let heard = 0;
  const schedule = () => {
    if (alive) timer = io.setTimeout(() => void readOnce(), OBS_READ_MS);
  };
  const readOnce = async () => {
    if (!alive || part.get().busy) return;
    const asked = generation;
    let reply: Awaited<ReturnType<ObsOutputIo['read']>>;
    try {
      reply = await io.read(target.scene, target.source);
    } catch (e) {
      reply = { result: { state: 'bridge', detail: `NoaCG Bridge could not be read: ${e instanceof Error ? e.message : String(e)}` } };
    }
    if (!alive || asked !== generation) return;
    part.set(prev => ({ ...prev, read: { at: ++heard, ...reply } }));
    schedule();
  };
  void readOnce();
  return {
    part,
    async press(verb) {
      const { url } = target;
      if (!alive || !url || part.get().busy) return;
      generation += 1;
      io.clearTimeout(timer);
      part.set(prev => ({ ...prev, busy: true }));
      let result: PlayoutResult;
      try {
        result = await io.act({ adapter: 'obs', scene: target.scene, source: target.source }, verb, url);
      } catch {
        result = { state: 'bridge', detail: 'NoaCG Bridge gave no clear answer. Look at OBS before trying again.', uncertain: true };
      }
      if (!alive) return;
      part.set(prev => ({ ...prev, busy: false, sent: { at: ++heard, result } }));
      void readOnce();
    },
    stop() {
      alive = false;
      io.clearTimeout(timer);
    },
  };
}
