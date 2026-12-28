// ONE ACTION ON ONE SLOT: `/act` from the action read (./action.ts) to the answer (`actOn`). What it does to the
// slot's memory is said in ./slots.ts. Nothing here may import Node: a practice page acts by this same file
// (docs/BRIDGE.md, "The files a practice page runs").

import type { ActContext, ActResult, PlayoutAdapter } from './adapters/casparcgLogic.js';
import type { VmixAdapter } from './adapters/vmixLogic.js';
import { PLAYOUT_V, type AgentError, type BridgeWireReply, type CasparSlot, type PlayoutAction, type Target } from './protocol.js';
import type { SlotMemoryBank, SlotReading } from './slots.js';
import { UsageError } from '../usageError.js';

export interface ActOn {
  memory: SlotMemoryBank;
  adapter: PlayoutAdapter;
  target: Target;
  /** How the target is named in the log. */
  at: string;
  log: (line: string) => void;
}

type ActAsked = Pick<ActContext, 'vmixBridgePort' | 'receivedAt'>;

export async function actOn(on: ActOn, action: PlayoutAction, context: ActAsked = {}): Promise<BridgeWireReply> {
  const { slot } = action;
  const { adapter, target, memory } = on;
  if ((target.adapter === 'obs') !== (slot.adapter === 'obs')) throw new UsageError('An OBS target takes an OBS slot, and an OBS slot an OBS target.');
  if (!(target.adapter === 'vmix' && slot.adapter === 'vmix' && 'player' in slot)) return actOnSlot(on, action, context);
  // The port turn includes fresh identity, ending permission, state and generations.
  const result = await (adapter as VmixAdapter).act(target, action, { ...context, session: memory.session });
  return result.ok
    ? { ok: true, v: PLAYOUT_V, raw: result.raw, session: memory.session, generation: result.generation, ...(result.instance ? { instance: result.instance } : {}) }
    : { ok: false, v: PLAYOUT_V, error: result.error };
}

/** How long an Out waits for a reading of what is on its layer, and how long none is asked for after
 *  one that took longer than `OUT_READING_SLOW_MS` (2 ms is usual), so a folder's Out of many clips
 *  waits for a slow server once. */
export const OUT_READING_MS = 250;
const OUT_READING_SLOW_MS = 60;
/** The same beside an unanswered Take of another cue, when no reading means the Out is not sent. */
export const OUT_READING_BESIDE_TAKE_MS = 1_200;
export const OUT_READING_PAUSE_MS = 5_000;

async function quickReading(memory: SlotMemoryBank, adapter: PlayoutAdapter, target: Target, { channel, layer }: CasparSlot, wait: number): Promise<SlotReading | null> {
  if (!adapter.state) return null;
  const from = performance.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), wait);
  });
  const read = adapter.state(target, channel).then((r) => (r.ok && r.value.find((l) => l.layer === layer)) || null, () => null);
  try {
    return await Promise.race([read, late]);
  } finally {
    clearTimeout(timer);
    if (performance.now() - from > OUT_READING_SLOW_MS) memory.readSlowly(target, OUT_READING_PAUSE_MS);
  }
}

async function actOnSlot({ memory, adapter, target, at, log }: ActOn, action: PlayoutAction, context: ActAsked): Promise<BridgeWireReply> {
  const { slot } = action;
  // An ending is changed only on the clip this Bridge put on air there: on somebody else's,
  // or after this Bridge restarted, nothing is sent and nothing it runs moves. Asked of a
  // fresh reading before the generation moves - the server may have switched the clip, or
  // another client taken the layer, since the last one - and again in the slot's queue,
  // behind whatever was sent first.
  if (action.verb === 'ending' && slot.adapter === 'casparcg' && adapter.state) {
    const fresh = await adapter.state(target, slot.channel);
    if (!fresh.ok) return { ok: false, v: PLAYOUT_V, error: fresh.error };
    memory.annotate(target, slot.channel, fresh.value);
  }
  const notOurs = (): AgentError | undefined =>
    action.verb === 'ending' && !memory.plays(target, slot, action.item)
      ? { hop: 'agent', code: 'refused', detail: `${action.item.name} is not the clip this NoaCG Bridge has on air there, so its ending was not changed. Take the cue again.` }
      : undefined;
  // Judged in the slot's queue, so a take from another browser that came first counts.
  const another = (): AgentError | undefined =>
    slot.adapter === 'ograf' && memory.ografMeansAnother(target, action)
      ? { hop: 'target', code: 'not-found', detail: 'This graphic is no longer on the server. Another Take replaced it, so nothing was sent.' }
      : undefined;
  // An Out that names its playback is held back only when something else is known to play there.
  const named = action.verb === 'out' && slot.adapter === 'casparcg' && (!!action.expectedInstance || !!action.expectedCue);
  const replaced = async (): Promise<AgentError | undefined> => {
    if (!named || slot.adapter !== 'casparcg') return undefined;
    let judged = memory.outMeansAnother(target, slot, action);
    let read: SlotReading | null | undefined;
    if (judged === 'read') {
      read = await quickReading(memory, adapter, target, slot, memory.takeUnanswered(target, slot) ? OUT_READING_BESIDE_TAKE_MS : OUT_READING_MS);
      judged = memory.outMeansAnother(target, slot, action, read);
    }
    if (judged !== true) return undefined;
    const where = `${slot.channel}-${slot.layer}`;
    return { hop: 'agent', code: 'replaced', detail: memory.takeUnanswered(target, slot) && !read?.file ? `Another Take on ${where} has no answer yet.` : `Another clip is on ${where} now.` };
  };
  const early = notOurs();
  if (early) {
    log(`${at} ${action.verb} -> refused: not the clip this Bridge has on air`);
    return { ok: false, v: PLAYOUT_V, error: early };
  }
  // Every action that changes what the clock shows - a Take, Out, Clear, Pause, Resume, a
  // new sequence or a changed ending - moves the slot's generation BEFORE it is sent, so a
  // reading that was already on its way reports the older number and the page can set it
  // aside, and anything the runner planned before it is dropped unsent. Pause and Resume
  // keep a running sequence, and so does a changed ending until the server accepts it, and an Out that
  // names its playback until it is sent. On an
  // OGraf place Next moves it too: its reading carries the step.
  const moves = action.verb !== 'update' && (action.verb !== 'next' || slot.adapter === 'ograf');
  if (moves) memory.advance(target, slot, action.verb === 'pause' || action.verb === 'resume' || action.verb === 'ending' || named);
  let r: ActResult;
  let instance: string | undefined;
  try {
    // One at a time per slot, behind whatever the runner is sending there. What waits behind
    // the clip is read when the action's turn comes, not when it arrived, and what the
    // answer leaves on the slot is recorded before the next command's turn.
    r = await memory.serial(target, slot, async () => {
      const refused = notOurs() ?? another() ?? (await replaced());
      if (named && !refused) memory.sequenceEnded(target, slot);
      const done: ActResult = refused ? { ok: false, error: refused } : await adapter.act(target, action, {
        follower: memory.follower(target, slot),
        ...(slot.adapter === 'ograf' ? { ograf: memory.ografHeld(target, slot) } : {}),
        ...context,
      });
      instance = memory.acted(target, slot, action, done);
      return done;
    });
  } finally {
    // Answered or not, the action is no longer in flight: readings count it from here.
    if (moves) memory.settled(target, slot);
  }
  log(`${at} ${action.verb} -> ${r.ok ? r.raw : `${r.error.code} ${r.error.raw ?? ''}`.trim()}${r.ok && r.value.warning ? ` (${r.value.warning})` : ''}`);
  const generation = memory.generation(target, slot);
  const held = slot.adapter === 'ograf' ? (r.ok ? r.value.ograf : r.ograf) : undefined;
  return r.ok
    ? {
        ok: true,
        v: PLAYOUT_V,
        raw: r.raw,
        generation,
        session: memory.session,
        ...(instance ? { instance } : {}),
        ...(r.value.warning ? { warning: r.value.warning } : {}),
        ...(held?.step !== undefined ? { step: held.step } : {}),
        ...(held?.ended ? { ended: true as const } : {}),
      }
    : {
        ok: false,
        v: PLAYOUT_V,
        error: r.error,
        // What a failed press left on an OGraf place is told, so the page can say it at once.
        ...(slot.adapter === 'ograf' ? { generation, session: memory.session, ...(instance ? { instance } : {}) } : {}),
      };
}
