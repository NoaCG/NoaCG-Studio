// THE PAGE'S SERVER TAKES THAT ARE OUT (issue #4694): what All out must also take off, because a Take
// whose answer has not come is on air in nobody's map yet.
//
// CasparCG answers a PLAY only once it has opened the file, seconds for a big clip, and until then the
// page draws the cue off air. All out pressed in that time was made only of what the page drew, so the
// clip came on after it and stayed. Every CasparCG, OBS and vMix Take is therefore kept here from its
// press until the page has drawn its answer. A CasparCG Take that was not answered in time may still air
// for as long as the Bridge watches for it, so it stays that long, or until this page's next accepted
// Take or Out on its slot.
//
// `stop` is All out's first act: a Take that has not left the page never leaves it (`mayLeave`, asked
// right before each send), and those that have are handed back to be cut where they went. The cut goes
// at the press, never after the answer: the Bridge runs one slot's commands in the order they came, so
// it lands behind the Take and ahead of whatever is taken next. Plain and Node-tested
// (scripts/server-takes-out.test.mjs).

import type { ShowCue } from '../model/shows';
import type { PlayoutResult, PlayoutSettings } from './playoutLink';
import type { Slot } from './playoutProtocol';
import type { ServerPlayoutStore } from './serverPlayoutStore';
import { notConfirmed, playoutTrouble, type ServerVerbOutcome } from './serverPlayout.ts';
import { applyClearedSlot } from './serverState.ts';
import { slotAddress } from './playoutSlots.ts';
import { storePart, type StorePart } from './storePart.ts';
import type { TakeOut } from './takesOut.ts';
import { workerTimeout } from './workerTicker.ts';

/** How long the Bridge watches for a CasparCG Take that was not answered in time. */
export const UNCERTAIN_TAKE_MS = 30_000;

export interface ServerTakeOut {
  readonly cue: ShowCue;
  readonly item: { id: string; name: string };
  /** Where the Take itself went and with which settings, set as it leaves the page. */
  slot?: Slot;
  settings?: PlayoutSettings;
  /** The playback the server's own answer named, also when the page has been left since. */
  instance?: string;
  /** Sent, and its answer was lost: it may be on. */
  lost?: true;
  /** All out was pressed while it was out, or its own cue's Out before it was sent (`byOut`). */
  stopped?: true;
  byOut?: true;
  /** Never sent, because of that press. */
  held?: true;
  /** Known not to be on: refused, or something newer was accepted there. */
  off?: true;
  /** Its file was taken again after that All out: its late answer says nothing of the newer Take. */
  again?: true;
  /** Resolved once its outcome is in the page's map. */
  readonly settled: Promise<void>;
}

/** One Take that may be on, or still come on. */
export interface OpenTake {
  /** Where it was sent; nothing while it has not left the page. */
  slot: () => Slot | undefined;
  /** Its answer did not come in time. False: it is still waited for. */
  unconfirmed: boolean;
  settled: Promise<void>;
  /** An Out made for this Take would stop something newer, or has nothing to stop: since this was asked
   *  for the cue was taken again, All out was pressed, the server refused the Take, or it accepted
   *  something newer on the slot of one not confirmed. */
  over: () => boolean;
}

/** What an Out of one cue finds of its Takes (./serverCueOut.ts). */
export interface CueOut {
  /** One was held back, and none that did leave has yet to be answered. */
  onlyWaiting: boolean;
  /** An Out for OBS names nothing, so it waits for the Takes still out on its source: false when what is there
   *  then is not this cue's, because its own Take was refused, All out cut it, or a newer one, of any cue, took the place. */
  obs: Promise<boolean> | null;
  /** The server took an Out behind the ones that were sent, so none can stay on: the marks let them go, whatever
   *  `open` still keeps for an All out. */
  passed: () => void;
}

export interface ServerTakesOut {
  /** Whether All out has a Take to stop. */
  part: StorePart<boolean>;
  begin: (cue: ShowCue, item: { id: string; name: string }) => ServerTakeOut;
  /** The Takes with no answer, by cue: what a button and a pin say (./buttonPress.ts, ./pinChips.ts). */
  marks: StorePart<ReadonlyMap<string, TakeOut>>;
  /** Out of one cue is pressed: its Takes that have not left the page never leave it. `held`: the address it is on
   *  air at, or null. */
  outOf: (cueId: string, held: string | null) => CueOut;
  /** Asked right before the Take is sent: false once All out was pressed. */
  mayLeave: (take: ServerTakeOut, slot: Slot, settings: PlayoutSettings) => boolean;
  /** The server's own answer to the Take; null when it was cancelled before it was sent. */
  answered: (take: ServerTakeOut, result: PlayoutResult | null) => void;
  /** What the Take came to; null when it ended with nothing said. */
  end: (take: ServerTakeOut, outcome: Pick<ServerVerbOutcome, 'ok' | 'uncertain'> | null) => void;
  /** The page has drawn its on-air map as it stands, so its own All out reaches what was answered. */
  drawn: () => void;
  /** The server accepted something newer on this slot: a Take not confirmed there cannot be what plays.
   *  `cueId`: only that cue's, for the Out of a template, which leaves a clip there alone. */
  replaced: (slot: Slot, cueId?: string) => void;
  /** A Take of this cue that is not answered, or not confirmed, so it may be on or still land. */
  mayBeOn: (cueId: string) => boolean;
  /** The Takes of this cue that a folder's Out must reach (fix-4919.md M1): not answered yet, or not
   *  confirmed. Not those All out has cut, nor one sent to another player than CasparCG. */
  open: (cueId: string) => OpenTake[];
  /** All out was pressed: every Take here, those that never left the page included. */
  stop: () => ServerTakeOut[];
}

/** `isDrawn`: whether the page has drawn its on-air map as it stands. */
export function serverTakesOut(isDrawn: () => boolean, after: (ms: number, fn: () => void) => () => void = workerTimeout): ServerTakesOut {
  const out = new Set<ServerTakeOut>();
  const unconfirmed = new Set<ServerTakeOut>();
  /** Answered, and kept until the page has drawn that. */
  const undrawn = new Set<ServerTakeOut>();
  const settle = new Map<ServerTakeOut, () => void>();
  /** The newest Take of each cue. */
  const newest = new Map<string, ServerTakeOut>();
  const part = storePart(false);
  const marks = storePart<ReadonlyMap<string, TakeOut>>(new Map());
  /** OBS Takes with no answer: nothing here waits for them but the marks. */
  const lost = new Set<ServerTakeOut>();
  const outed = new WeakSet<ServerTakeOut>();
  /** The order the Takes were pressed in, and the last that may have gone on by OBS source. */
  const nth = new WeakMap<ServerTakeOut, number>();
  let presses = 0;
  const wentOn = new Map<string, number>();
  const mark = () => {
    const next = new Map<string, TakeOut>();
    for (const take of [...lost, ...unconfirmed]) if (!take.stopped && !outed.has(take)) next.set(take.cue.id, 'unanswered');
    // One that All out was pressed after may show until its cut, which goes behind it.
    for (const take of out) if ((!take.stopped || (take.slot && !take.byOut)) && !unconfirmed.has(take) && !undrawn.has(take)) next.set(take.cue.id, 'sending');
    marks.set((was) => (was.size === next.size && [...next].every(([id, state]) => was.get(id) === state) ? was : next));
  };
  const drop = (take: ServerTakeOut) => {
    out.delete(take);
    unconfirmed.delete(take);
    undrawn.delete(take);
    part.set(out.size > 0);
    mark();
  };
  return {
    part,
    marks,
    outOf: (cueId, held) => {
      const all = [...out, ...lost].filter((take) => take.cue.id === cueId && !take.stopped);
      const sent = all.filter((take) => take.slot);
      const waiting = all.filter((take) => !take.slot);
      for (const take of waiting) take.stopped = take.byOut = true;
      mark();
      const mine = sent.filter((take) => take.slot!.adapter === 'obs');
      // Only Takes that All out stopped: its cut is already behind them, and what is there after it is newer.
      const cut = held === null && !mine.length && [...out].some((take) => take.cue.id === cueId && take.stopped && settle.has(take) && take.slot?.adapter === 'obs');
      const source = mine.length ? slotAddress(mine[0].slot!) : held;
      const since = mine.length ? Math.max(...mine.map((take) => nth.get(take)!)) : (source !== null && wentOn.get(source)) || 0;
      const newer = () => [...out].find((take) => settle.has(take) && take.slot?.adapter === 'obs' && slotAddress(take.slot) === source && nth.get(take)! > since);
      /** Whether what is on the source is still this cue's, once nothing sent there is unanswered. */
      const stillMine = async () => {
        await Promise.all(mine.map((take) => take.settled));
        if (held === null && mine.length && mine.every((take) => take.off)) return false;
        for (let next = newer(); next; next = newer()) await next.settled;
        return ((source !== null && wentOn.get(source)) || 0) <= since;
      };
      return {
        onlyWaiting: waiting.length > 0 && !marks.get().has(cueId),
        obs: cut ? Promise.resolve(false) : newer() || (held === null && mine.some((take) => settle.has(take))) ? stillMine() : null,
        passed: () => {
          for (const take of sent) outed.add(take);
          mark();
        },
      };
    },
    begin: (cue, item) => {
      for (const older of out) if (older.stopped && older.item.id === item.id) older.again = true;
      let done!: () => void;
      const take: ServerTakeOut = { cue, item, settled: new Promise((resolve) => { done = resolve; }) };
      settle.set(take, done);
      nth.set(take, ++presses);
      out.add(take);
      newest.set(cue.id, take);
      for (const older of lost) if (older.cue.id === cue.id) lost.delete(older);
      part.set(true);
      mark();
      return take;
    },
    mayLeave: (take, slot, settings) => {
      if (take.stopped) return false;
      take.slot = slot;
      take.settings = settings;
      return true;
    },
    answered: (take, result) => {
      if (!result) {
        if (take.stopped) take.held = true;
      } else if (result.state === 'ok') take.instance = result.instance;
      else if (result.uncertain || result.unknownAction) take.lost = true;
    },
    end: (take, outcome) => {
      if (outcome && !outcome.ok && !outcome.uncertain && !take.lost) take.off = true;
      if (take.slot?.adapter === 'obs' && (outcome?.ok || outcome?.uncertain || take.lost)) wentOn.set(slotAddress(take.slot), Math.max(nth.get(take)!, wentOn.get(slotAddress(take.slot)) ?? 0));
      settle.get(take)?.();
      settle.delete(take);
      if (outcome?.uncertain && take.slot?.adapter === 'casparcg') {
        unconfirmed.add(take);
        after(UNCERTAIN_TAKE_MS, () => drop(take));
        mark();
      } else if (take.off) {
        drop(take);
      } else {
        if ((outcome?.ok || outcome?.uncertain) && !isDrawn()) undrawn.add(take);
        else drop(take);
        if (outcome?.uncertain && take.slot?.adapter === 'obs') {
          lost.add(take);
          after(UNCERTAIN_TAKE_MS, () => { lost.delete(take); mark(); });
        }
        mark();
      }
    },
    drawn: () => {
      for (const take of [...undrawn]) drop(take);
    },
    replaced: (slot, cueId) => {
      for (const take of [...unconfirmed]) if (take.slot && slotAddress(take.slot) === slotAddress(slot) && (cueId === undefined || take.cue.id === cueId)) {
        take.off = true;
        drop(take);
      }
      for (const take of lost) if (take.slot && slotAddress(take.slot) === slotAddress(slot)) lost.delete(take);
      mark();
    },
    mayBeOn: (cueId) => [...out].some((take) => take.cue.id === cueId),
    open: (cueId) => {
      const last = newest.get(cueId);
      return [...out].filter((take) => take.cue.id === cueId && !take.stopped && !undrawn.has(take) && (!take.slot || take.slot.adapter === 'casparcg'))
        .map((take) => ({ slot: () => take.slot, unconfirmed: unconfirmed.has(take), settled: take.settled, over: () => !!take.stopped || !!take.off || newest.get(cueId) !== last }));
    },
    stop: () => {
      const all = [...out];
      for (const take of all) take.stopped = true;
      lost.clear();
      mark();
      return all;
    },
  };
}

/** What a Take that All out, or its own Out, stopped came to, for its note and whatever would follow an accepted one;
 *  null when its own answer says it. `passed`: accepted, and left out of the page's map (`again`). */
export function stoppedOutcome(take: ServerTakeOut, outcome: ServerVerbOutcome, label: string, passed = false): ServerVerbOutcome | null {
  if (!take.stopped) return null;
  if (take.held || !take.slot) return { ...outcome, ok: false, note: `${label} was not sent: ${take.byOut ? 'Out' : 'All out'} was pressed after it.` };
  return outcome.ok || passed ? { ...outcome, ok: false, note: `${label}: All out was pressed after it.` } : null;
}

/** What All out sent at its press for the server Takes still out then (issue #4694). */
export interface TakesCut {
  /** The slots, by address, that got their one cut. */
  slots: ReadonlySet<string>;
  /** `cut`: the cue plays on such a slot, so it gets no second one. `beside`: its own cut waits for a
   *  Take on its vMix player, so nothing waits for it. */
  of: (cue: ShowCue) => 'cut' | 'beside' | undefined;
  /** What could not be cut. */
  failed: Promise<string[]>;
}

/**
 * One cut, sent in this press itself, to each CasparCG layer and OBS source a stopped Take went to, with
 * that Take's own settings: it runs behind the Take and ahead of any later one. A vMix Take is cut in its
 * player's queue instead (./serverVerbs.ts `outVmixTake`), by the playback its answer names.
 */
export function cutTakes(
  store: Pick<ServerPlayoutStore, 'ownership' | 'apply'>,
  taken: readonly ServerTakeOut[],
  io: {
    /** Off at once, whatever is on the slot. Sent before it returns. */
    cut: (slot: Slot, settings: PlayoutSettings) => Promise<PlayoutResult>;
    cleared: (slot: Slot) => void;
    wake: () => void;
  },
): TakesCut {
  const sent = new Map<string, { slot: Slot; settings: PlayoutSettings; takes: ServerTakeOut[] }>();
  const players = new Set<string>();
  for (const take of taken) {
    if (!take.slot || !take.settings) continue;
    const address = slotAddress(take.slot);
    if (take.slot.adapter === 'vmix') players.add(address);
    else sent.set(address, { slot: take.slot, settings: take.settings, takes: [...(sent.get(address)?.takes ?? []), take] });
  }
  const cuts = [...sent].map(async ([address, { slot, settings, takes }]) => {
    const result = await io.cut(slot, settings);
    // The Takes' own answers go into the map first: the server ran them before the cut.
    await Promise.all(takes.map((take) => take.settled));
    io.wake();
    if (result.state !== 'ok') return `All out: ${notConfirmed(`the cut on ${address}`, result, playoutTrouble(result, slot))}`;
    const { generation, session } = result;
    const now = store.ownership.get().generations[address];
    // Something taken there since has answered already: it stays.
    if (now && generation !== undefined && now.session === session && now.generation > generation) return null;
    store.apply((parts) => applyClearedSlot(parts, { slot, generation, session }));
    io.cleared(slot);
    return null;
  });
  const { onAir, obsHidden } = store.ownership.get();
  const up = [...Object.values(onAir), ...Object.values(obsHidden ?? {}).map((hidden) => hidden.live)];
  const where = new Map(up.map((live) => [live.cueId, slotAddress(live.slot)]));
  return {
    slots: new Set(sent.keys()),
    of: (cue) => {
      const address = where.get(cue.id);
      return address === undefined ? undefined : sent.has(address) ? 'cut' : players.has(address) ? 'beside' : undefined;
    },
    failed: Promise.all(cuts).then((notes) => notes.filter((note): note is string => !!note)),
  };
}
