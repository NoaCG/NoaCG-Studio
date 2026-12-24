// THE PRODUCTION OUTPUT IN OBS, its behaviour (docs/work-specs/bridge-obs-adapter, Setup step 4).
//
// The Playout panel's OBS row draws what this module holds: one browser source in the scene
// Playout settings names, read every few seconds while the row is shown, with Put on air (a take of
// the production's output URL: the source is made or reused and shown) and Take off (an out: it is
// hidden). The Bridge, the clock and the timers come in through `io`, so it runs in Node
// (scripts/obs-output.test.mjs) and the component keeps only the render.
//
// "On air" needs the source shown, showing this production's output, in the scene on program. The
// rules of reading and pressing are ./polledSwitch.ts's.

import type { StorePart } from './storePart';
import { createPolledSwitch, polledProblem, type PolledState } from './polledSwitch.ts';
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

export type ObsOutputState = PolledState<ObsSceneReading, { verb: 'take' | 'out'; url: string }>;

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
  const problem = polledProblem(s);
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
  const { scene, source, url } = target;
  const row = createPolledSwitch<ObsSceneReading, { verb: 'take' | 'out'; url: string }>({
    read: () => io.read(scene, source),
    send: (press) => io.act({ adapter: 'obs', scene, source }, press.verb, press.url),
    setTimeout: io.setTimeout,
    clearTimeout: io.clearTimeout,
  }, OBS_READ_MS, 'OBS');
  return { ...row, press: async (verb) => { if (url) await row.press({ verb, url }); } };
}
