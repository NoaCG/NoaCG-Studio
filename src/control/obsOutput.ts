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
// - And it needs the page to have loaded there, where that can be known (#4618): OBS on a Mac can hold a
//   source whose page it never opens. Until the output reports in from OBS the row says Loading…, then
//   Not loaded. It only changes what is said: nothing is sent, held back or taken off because of it.
// - A Bridge that is not running is no fault while nothing of ours is in OBS (#5170): the row says so
//   quietly. It is one from a press, or a reading that shows this output, until a good reading with
//   the source hidden or gone (`held`, which outlives the row, so a closed panel forgets nothing).
// - A refused press stays said until the next press. A press with no clear answer (`uncertain`)
//   is never sent again here, and it is said only until a reading taken after it shows OBS.

import { storePart, type StorePart } from './storePart';
import type { ObsOutputReply, PlayoutResult } from './playoutLink';
import { OUTPUT_FRESH_MS, LEFT_MARGIN_MS, type LiveEntry } from './livePath';
import { RESTART_OVERLAP_MS, type ReadyTone } from './readiness';
import type { ObsSlot } from './playoutProtocol';

/** How often the row reads its scene while it is shown. */
export const OBS_READ_MS = 3000;

/** How long a shown source may go without its page reporting in before the row says so. The production page
 *  reads the outputs' heartbeat every 30 s, so a page that has just started, and has only that, is heard first. */
export const OBS_LOAD_MS = 45_000;

/** What the production page holds about its outputs, for `obsOutputsSeen`. */
export interface OutputsHeard {
  /** This page is on the production's Presence channel. */
  joined: boolean;
  peers: readonly LiveEntry[];
  /** The destination the row's address names (`destination=`), if any. */
  destination?: string;
  /** The last web heartbeat of any output, and when the last listed output left the channel. */
  seenAt: string | null;
  leftAt: number | null;
}

/** Which outputs drawn by OBS are on the channel; `unsure` when one may be there that cannot be told, null
 *  when this page cannot know. */
export type ObsOutputsSeen = { ids: string[]; unsure: boolean } | null;

export function obsOutputsSeen(heard: OutputsHeard, now: number): ObsOutputsSeen {
  if (!heard.joined) return null;
  const outputs = heard.peers.filter(p => p.kind === 'output');
  // A scene link is another source with another page.
  const inObs = outputs.filter(p => p.engine.startsWith('OBS') && !p.scene);
  const { destination } = heard;
  const ids = inObs.filter(p => !destination || p.destinationId === destination).map(p => p.id);
  const seen = heard.seenAt ? Date.parse(heard.seenAt) : NaN;
  // An output whose live connection is down still beats over the web (livePath.ts `describeOutputHealth`).
  const beats = !outputs.length && now - seen < OUTPUT_FRESH_MS && (heard.leftAt === null || seen > heard.leftAt + LEFT_MARGIN_MS);
  // And the next of its beats may be this far behind the moment its connection went.
  const justLeft = !outputs.length && heard.leftAt !== null && now - heard.leftAt < RESTART_OVERLAP_MS;
  return { ids, unsure: beats || justLeft || inObs.some(p => !!destination && !p.destinationId) };
}

export interface ObsOutputTarget {
  /** Names this output's place in OBS, for `held`. */
  id: string;
  scene: string;
  source: string;
  /** The production's output URL; null before it is published. */
  url: string | null;
}

export interface ObsOutputIo {
  read: (scene: string, source: string) => Promise<ObsOutputReply>;
  /** The targets that may show their output in OBS now, by `id`. */
  held: Set<string>;
  /** What the production page hears from outputs in OBS now. */
  outputs: () => ObsOutputsSeen;
  now: () => number;
  act: (slot: ObsSlot, verb: 'take' | 'out', url: string) => Promise<PlayoutResult>;
  setTimeout: (run: () => void, ms: number) => unknown;
  clearTimeout: (timer: unknown) => void;
}

export interface ObsOutputState {
  read?: ObsOutputReply;
  /** The last press's answer; one that was not clear, only until a good reading after it. */
  sent?: PlayoutResult;
  /** Whether the shown page has loaded in OBS, as of the last reading; absent when that is not known. */
  page?: 'loaded' | 'loading' | 'not-loaded';
  /** This output may be shown in OBS, as last heard or since a press. */
  held?: boolean;
  busy: boolean;
}

export interface ObsOutputView {
  state: string;
  tone: ReadyTone;
  problem?: string;
  /** What to look at, when nothing was refused. */
  advice?: string;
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
  const refused = s.sent && s.sent.state !== 'ok' ? s.sent.detail : undefined;
  const quiet = !!current?.noBridge && !s.held && !refused;
  const state = !url ? 'Available after publishing'
    : !current ? '…'
      : quiet ? 'Bridge not running'
      : current.result.state !== 'ok' ? 'Not answering'
        : !slot || (ours && !slot.shown) ? 'Off'
          : !ours ? 'Another page'
            : !onAir ? 'Scene not on program'
              : s.page === 'loading' ? 'Loading…' : s.page === 'not-loaded' ? 'Not loaded' : 'On air';
  const problem = refused ?? (current && current.result.state !== 'ok' && !quiet ? current.result.detail : undefined);
  const tone: ReadyTone = problem ? 'bad' : onAir && s.page === 'loading' ? 'idle' : onAir && s.page !== 'not-loaded' ? 'ok' : shown || (slot && !ours) ? 'warn' : 'idle';
  const advice = !problem && onAir && s.page === 'not-loaded' ? 'Check the picture in OBS. If it is empty, restart OBS when you are not streaming or recording.' : undefined;
  return { state, tone, ...(problem ? { problem } : {}), ...(advice ? { advice } : {}), shown };
}

export interface ObsOutput {
  part: StorePart<ObsOutputState>;
  press: (verb: 'take' | 'out') => Promise<void>;
  stop: () => void;
}

/** Whether the source's page has loaded, followed from reading to reading (#4618). */
function followPage(target: ObsOutputTarget, io: Pick<ObsOutputIo, 'outputs' | 'now'>) {
  let loaded = false;
  let waiting: number | null = null;
  /** Outputs listed while the source could not have been theirs, and when: an entry outlives its page. */
  const left = new Map<string, number>();
  return {
    /** A press starts the wait again. */
    pressed: () => { waiting = null; },
    read({ result, reading }: ObsOutputReply): ObsOutputState['page'] {
      const seen = io.outputs();
      const now = io.now();
      const slot = reading?.slot;
      if (result.state !== 'ok' || !slot || slot.page !== target.url) {
        loaded = false;
        waiting = null;
        for (const id of seen?.ids ?? []) left.set(id, now);
        return undefined;
      }
      if (!slot.shown || !reading?.onProgram) {
        if (!slot.shown) loaded = false;
        waiting = null;
        return undefined;
      }
      const over = (id: string) => now - (left.get(id) ?? -Infinity) >= RESTART_OVERLAP_MS;
      if (seen?.ids.some(over)) loaded = true;
      if (loaded) return 'loaded';
      if (!seen || seen.unsure || seen.ids.length) {
        waiting = null;
        return seen ? 'loading' : undefined;
      }
      waiting ??= now;
      return now - waiting >= OBS_LOAD_MS ? 'not-loaded' : 'loading';
    },
  };
}

/** One row's lifetime: reads start at once and stop with `stop`. One per target; a new target is
 *  a new one, so nothing read for another scene, source or URL is ever shown. */
export function createObsOutput(target: ObsOutputTarget, io: ObsOutputIo): ObsOutput {
  const part = storePart<ObsOutputState>({ busy: false, held: io.held.has(target.id) });
  const hold = (held: boolean) => {
    if (held) io.held.add(target.id);
    else io.held.delete(target.id);
    return held;
  };
  let alive = true;
  let generation = 0;
  let timer: unknown;
  const page = followPage(target, io);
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
    const loadedNow = page.read(reply);
    const slot = reply.reading?.slot;
    const good = reply.result.state === 'ok';
    // A source shown with another page may still be this output, under the address it had before.
    const held = good ? hold(!!slot?.shown && (slot.page === target.url || io.held.has(target.id))) : io.held.has(target.id);
    part.set(prev => ({ ...prev, read: reply, page: loadedNow, held, sent: good && prev.sent?.uncertain ? undefined : prev.sent }));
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
      page.pressed();
      const held = hold(true);
      part.set(prev => ({ ...prev, busy: true, held }));
      let result: PlayoutResult;
      try {
        result = await io.act({ adapter: 'obs', scene: target.scene, source: target.source }, verb, url);
      } catch {
        result = { state: 'bridge', detail: 'NoaCG Bridge gave no clear answer. Look at OBS before trying again.', uncertain: true };
      }
      // Again: a row made while the press was out may have read OBS from before it.
      hold(true);
      if (!alive) return;
      part.set(prev => ({ ...prev, busy: false, sent: result }));
      void readOnce();
    },
    stop() {
      alive = false;
      io.clearTimeout(timer);
    },
  };
}
