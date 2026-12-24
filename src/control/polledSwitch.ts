// ONE THING READ EVERY FEW SECONDS AND SWITCHED BY A PRESS: the lifetime the Playout panel's OBS row
// (./obsOutput.ts) and ATEM row (./atemKey.ts) share. What is read and what is sent come in through
// `io` with the clock, so it runs in Node (scripts/obs-output.test.mjs, scripts/atem-key.test.mjs).
//
// THE RULES IT KEEPS
// - Reading pauses while a press is on the wire, and a reading that was already on its way when the
//   press went is dropped: it describes the target from before the press.
// - Only a press sends anything, once. A press with no clear answer (`uncertain`) is never sent
//   again here, and it is said only until a reading taken after it shows the target.

import { storePart, type StorePart } from './storePart';
import type { PlayoutResult } from './playoutLink';

export interface PolledIo<Reading, Press> {
  read: () => Promise<{ result: PlayoutResult; reading?: Reading }>;
  send: (press: Press) => Promise<PlayoutResult>;
  setTimeout: (run: () => void, ms: number) => unknown;
  clearTimeout: (timer: unknown) => void;
}

/** `at` orders what the row heard: a reading and a press answer, counted as they arrive. */
export interface PolledState<Reading, Press = unknown> {
  read?: { at: number; result: PlayoutResult; reading?: Reading };
  sent?: { at: number; result: PlayoutResult; press: Press };
  busy: boolean;
}

export interface PolledSwitch<Reading, Press> {
  part: StorePart<PolledState<Reading, Press>>;
  press: (press: Press) => Promise<void>;
  stop: () => void;
}

/** What to say went wrong: a refused press until the next press, an unclear one until a reading taken
 *  after it, then a reading that failed. */
export function polledProblem(s: PolledState<unknown>): string | undefined {
  const { read, sent } = s;
  const settled = !!sent?.result.uncertain && read?.result.state === 'ok' && read.at > sent.at;
  if (sent && sent.result.state !== 'ok' && !settled) return sent.result.detail;
  return read && read.result.state !== 'ok' ? read.result.detail : undefined;
}

/** One target's lifetime: reads start at once and stop with `stop`. A new target is a new one, so
 *  nothing read for another is ever shown. `look` is where the operator checks after an unclear press. */
export function createPolledSwitch<Reading, Press>(io: PolledIo<Reading, Press>, everyMs: number, look: string): PolledSwitch<Reading, Press> {
  const part = storePart<PolledState<Reading, Press>>({ busy: false });
  let alive = true;
  let generation = 0;
  let timer: unknown;
  let heard = 0;
  const readOnce = async () => {
    if (!alive || part.get().busy) return;
    const asked = generation;
    let reply: Awaited<ReturnType<typeof io.read>>;
    try {
      reply = await io.read();
    } catch (e) {
      reply = { result: { state: 'bridge', detail: `NoaCG Bridge could not be read: ${e instanceof Error ? e.message : String(e)}` } };
    }
    if (!alive || asked !== generation) return;
    part.set(prev => ({ ...prev, read: { at: ++heard, ...reply } }));
    timer = io.setTimeout(() => void readOnce(), everyMs);
  };
  void readOnce();
  return {
    part,
    async press(press) {
      if (!alive || part.get().busy) return;
      generation += 1;
      io.clearTimeout(timer);
      part.set(prev => ({ ...prev, busy: true }));
      let result: PlayoutResult;
      try {
        result = await io.send(press);
      } catch {
        result = { state: 'bridge', detail: `NoaCG Bridge gave no clear answer. Look at ${look} before trying again.`, uncertain: true };
      }
      if (!alive) return;
      part.set(prev => ({ ...prev, busy: false, sent: { at: ++heard, result, press } }));
      void readOnce();
    },
    stop() {
      alive = false;
      io.clearTimeout(timer);
    },
  };
}
