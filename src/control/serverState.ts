// THE SERVER'S TRUTH ON THE PAGE (docs/CLIP_PLAYBACK_PLAN.md §6.4 and §6.7, phase 2): what a
// `/state` reading and an accepted action do to the two parts of the store, and the clip clock read
// back out of them.
//
// PLAIN FUNCTIONS OVER PLAIN DATA, like ./serverPlayout.ts beside it and for the same reason: a
// Node test imports this file without a browser (scripts/server-playout.test.mjs), and a later
// bridge to a hardware panel (https://github.com/NoaCG/NoaCG-Studio/issues/809) reads the same answers the
// page draws. Nothing here keeps a timer and nothing here sends: a reading only ever changes what
// the page BELIEVES, never what airs.
//
// THE TWO PARTS (./serverPlayoutStore.ts):
//   OWNERSHIP  what the verbs read: which cue is up on which slot, and the facts that change only
//              on an action or a switch - the last accepted generation per slot, a cue whose slot
//              was taken over on the server, what stands on a rundown slot that no cue here put
//              there, and what waits to play next. A reading that changes none of it hands back the
//              SAME object, which is what keeps a reading from re-rendering the page.
//   TIMING     where each slot's clip is, from the last reading or the take's own estimate. Only
//              the clip clock and the rows' remaining times read it.

import type { PlayoutItem, ShowCue } from '../model/shows';
import { playedSeconds, type CasparSlot, type SequenceEntry, type Slot, type SlotState, type StateReply } from './playoutProtocol.ts';
import type { VmixPlayerSlot } from './playoutProtocol';
import type { AcceptedVerb, ServerLive, ServerOnAir } from './serverPlayout';
import type { OgrafPlaces } from './ografCues';
import { withoutItem, withTaken } from './serverPlayout.ts';
import { slotAddress } from './playoutSlots.ts';
import { isLate, type NewestAnswer, type OrderedAnswer } from './answerOrder.ts';
import { effectiveEnd, type ClipEnd } from './cuePlayback.ts';
import { isServerCue } from '../model/controlCue.ts';

/** Something on a rundown slot that no cue of this page can be matched to. */
export interface UnidentifiedItem {
  slot: CasparSlot;
  file?: string;
  producer: SlotState['producer'];
  /** A sequence this page saw running there stopped: the Bridge restarted and forgot it, so
   *  whatever the server had already queued plays by the server's own rule and nothing after it. */
  sequenceStopped?: boolean;
  /** With `sequenceStopped`: the cue that was on air when it stopped, so the line can name the
   *  folder it played in rather than guess one from the slot. */
  cueId?: string;
}

/** A slot's generation as of the last action this page saw accepted, and the Bridge session that
 *  counted it: a restarted Bridge counts from zero again, so the number compares only with
 *  readings from that same session. */
export interface AcceptedGeneration {
  generation: number;
  session?: string;
}

export interface ServerOwnership {
  onAir: ServerOnAir;
  /** The last accepted generation per slot, by slot address. */
  generations: Readonly<Record<string, AcceptedGeneration>>;
  /** The newest accepted Take, Out or Clear per slot, by slot address, which an older answer that comes
   *  after it must not undo (./answerOrder.ts). Absent before the first. */
  newest?: Readonly<Record<string, NewestAnswer>>;
  /** Cues that were up until the slot changed under them on the server, by item id. */
  replaced: Readonly<Record<string, { cueId: string; slot: Slot; file?: string }>>;
  unidentified: readonly UnidentifiedItem[];
  /** What waits to play next on a slot (`LOADBG`), by slot address. */
  queued: Readonly<Record<string, { file: string; auto: boolean }>>;
  /** A sequence this page's Bridge runs on a slot (Play next, a Play-through folder), by slot
   *  address. From the Take, then from each reading. It changes only on a switch, so it is
   *  ownership, not timing. */
  sequences: Readonly<Record<string, SequenceAhead>>;
  /** Cues OBS stopped showing, by slot address: the page behind the source still holds the graphic, so
   *  showing it again puts it back (./obsTally.ts). Absent when there are none. */
  obsHidden?: Readonly<Record<string, ObsHidden>>;
  /** What this production took on a vMix player and no cue names any more, by slot address: the cue
   *  left the rundown, and this page never had it up. Absent when there is none. */
  vmixUnnamed?: Readonly<Record<string, VmixUnnamed>>;
  /** Takes on a vMix player that did not come back as accepted and may play all the same, by slot
   *  address, until an accepted Take or Out there or a reading settles it. Absent when there is none. */
  vmixUnsure?: Readonly<Record<string, VmixUnsure>>;
  /** What the page knows of each place on an OGraf server it sent to or read (./ografTally.ts), by slot
   *  address. The cues up there are in `onAir`. Absent before the first. */
  ograf?: OgrafPlaces;
}

/** A playback on a vMix player whose cue has left the rundown. */
export interface VmixUnnamed {
  slot: VmixPlayerSlot;
  instance: string;
  file: string;
}

/** The cues whose Take may be playing on a player, each with what its Take said. */
export interface VmixUnsure {
  slot: VmixPlayerSlot;
  cues: Readonly<Record<string, string>>;
}

/** Keep a Take that may be playing beside any other on its player: a failed one settles nothing. */
export function applyUnsureTake(parts: ServerParts, slot: VmixPlayerSlot, cueId: string, note: string): ServerParts {
  const at = slotAddress(slot);
  const { ownership } = parts;
  const vmixUnsure = { ...ownership.vmixUnsure, [at]: { slot, cues: { ...ownership.vmixUnsure?.[at]?.cues, [cueId]: note } } };
  return { ...parts, ownership: settle(ownership, { ...ownership, vmixUnsure }) };
}

/** Whether a vMix Take of this cue came back unconfirmed and nothing has settled it yet. */
export const vmixCueUnsure = (own: ServerOwnership, cueId: string): boolean => Object.values(own.vmixUnsure ?? {}).some((u) => cueId in u.cues);

/** Every vMix playback of this production that no cue of the rundown names, so only All out can end it:
 *  what a reading found (`vmixUnnamed`), and a clip this page took whose cue has gone since, which
 *  the next reading would find. */
export function vmixWithoutCue(own: ServerOwnership, cues: readonly { id: string }[], items: readonly { id: string; name: string }[]): VmixUnnamed[] {
  const found: Record<string, VmixUnnamed> = { ...own.vmixUnnamed };
  for (const [itemId, live] of Object.entries(own.onAir)) {
    if (!('player' in live.slot) || !live.instance || cues.some((c) => c.id === live.cueId)) continue;
    found[slotAddress(live.slot)] = { slot: live.slot, instance: live.instance, file: items.find((i) => i.id === itemId)?.name ?? 'a removed clip' };
  }
  return Object.values(found);
}

/** A cue as it was up when OBS stopped showing its source. */
export interface ObsHidden {
  itemId: string;
  live: ServerLive;
  /** Its whole scene is gone, or OBS is closed: nothing can be sent to it. */
  gone?: true;
}

function withoutUnnamed(own: ServerOwnership, address: string): ServerOwnership['vmixUnnamed'] {
  const { [address]: _gone, ...rest } = own.vmixUnnamed ?? {};
  return rest;
}

/** The record replaced whole: an answer that does not say its order leaves none. */
function withNewest(own: ServerOwnership, address: string, a: OrderedAnswer, off: boolean): ServerOwnership['newest'] {
  const { [address]: _was, ...rest } = own.newest ?? {};
  if (!a.sent) return rest;
  return { ...rest, [address]: {
    sent: a.sent,
    ...(a.generation === undefined ? {} : { generation: a.generation }),
    ...(a.session ? { session: a.session } : {}),
    ...(off ? { off: true as const } : {}),
  } };
}

/** Whether the page already has a newer answer for this slot. */
export const answeredSince = (own: ServerOwnership, slot: Slot, a: OrderedAnswer): boolean => isLate(a, own.newest?.[slotAddress(slot)]);

function withoutUnsure(own: ServerOwnership, address: string): ServerOwnership['vmixUnsure'] {
  const { [address]: _gone, ...rest } = own.vmixUnsure ?? {};
  return rest;
}

function withoutHidden(own: ServerOwnership, address: string): ServerOwnership['obsHidden'] {
  const { [address]: _gone, ...rest } = own.obsHidden ?? {};
  return rest;
}

/** What a sequence still has to play after the entry on air, and whether it starts over after its
 *  last (Loop the folder) - as the Bridge reports it on the slot. Never the server's own LOOP on one
 *  file, which is `SlotTiming.loop`. */
export interface SequenceAhead {
  next: readonly SequenceEntry[];
  loop?: boolean;
}

export const NO_OWNERSHIP: ServerOwnership = { onAir: {}, generations: {}, replaced: {}, unidentified: [], queued: {}, sequences: {} };

/** Where one slot's clip stands, and when that was true on THIS page's clock. */
export interface SlotTiming {
  /** What the server says plays there; absent on the page's own estimate. A still is `still`. */
  producer?: SlotState['producer'];
  file?: string;
  segment?: { start: number; length: number };
  /** Seconds into the segment at `at`. */
  position?: number;
  paused: boolean;
  loop: boolean;
  /** `performance.now()` on this page when the position was true. */
  at: number;
  /** vMix has completed the selected playback, even if Loop is still enabled. */
  completed?: true;
  /** When a holding clip reached its end, on this page's clock: HOLDING counts up from here. */
  endedAt?: number;
  /** `server`: the Bridge read it off the server. `estimate`: this page counted from its own Take,
   *  because the Bridge cannot read the server or has not answered since. */
  source: 'server' | 'estimate';
  /** An estimate a reading is expected to replace at once: not called `estimated` until it is
   *  older than a reading may be. */
  provisional?: boolean;
  /** Time the server position last advanced. A responding server can still have a stuck clock. */
  progressedAt?: number;
}

/** TIMING, keyed by slot address (`2-10`). */
export type ServerTiming = Readonly<Record<string, SlotTiming>>;

/** A reading older than this is no longer the server's word: the clock says `estimated`. */
export const STALE_MS = 3000;

export interface ServerParts {
  ownership: ServerOwnership;
  timing: ServerTiming;
}

function same(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

/** The ownership part, re-using every piece that did not change, and the whole object when none did. */
export function settle(prev: ServerOwnership, next: ServerOwnership): ServerOwnership {
  const merged: ServerOwnership = {
    onAir: same(prev.onAir, next.onAir) ? prev.onAir : next.onAir,
    generations: same(prev.generations, next.generations) ? prev.generations : next.generations,
    replaced: same(prev.replaced, next.replaced) ? prev.replaced : next.replaced,
    unidentified: same(prev.unidentified, next.unidentified) ? prev.unidentified : next.unidentified,
    queued: same(prev.queued, next.queued) ? prev.queued : next.queued,
    sequences: same(prev.sequences, next.sequences) ? prev.sequences : next.sequences,
  };
  const hidden = next.obsHidden && Object.keys(next.obsHidden).length ? next.obsHidden : undefined;
  if (hidden) merged.obsHidden = same(prev.obsHidden, hidden) ? prev.obsHidden : hidden;
  const unnamed = next.vmixUnnamed && Object.keys(next.vmixUnnamed).length ? next.vmixUnnamed : undefined;
  if (unnamed) merged.vmixUnnamed = same(prev.vmixUnnamed, unnamed) ? prev.vmixUnnamed : unnamed;
  const unsure = next.vmixUnsure && Object.keys(next.vmixUnsure).length ? next.vmixUnsure : undefined;
  if (unsure) merged.vmixUnsure = same(prev.vmixUnsure, unsure) ? prev.vmixUnsure : unsure;
  const newest = next.newest && Object.keys(next.newest).length ? next.newest : undefined;
  if (newest) merged.newest = same(prev.newest, newest) ? prev.newest : newest;
  const ograf = next.ograf && Object.keys(next.ograf).length ? next.ograf : undefined;
  if (ograf) merged.ograf = same(prev.ograf, ograf) ? prev.ograf : ograf;
  return ([...Object.keys(merged), 'obsHidden', 'vmixUnnamed', 'vmixUnsure', 'newest', 'ograf'] as (keyof ServerOwnership)[]).every((k) => merged[k] === prev[k]) ? prev : merged;
}

/**
 * Whether a file the server reports is the item of this name. A clip reads back the way PLAY named
 * it, with its extension on 2.3 and without on 2.5, and a still by its path (`media\giorno.jpg`),
 * so case, the slashes' direction and the extension do not count. The Bridge's `playsItem`
 * (cli/src/playout/slots.ts) compares the same way.
 */
export function namesItem(itemName: string, reported: string): boolean {
  const norm = (s: string) => s.replace(/\\/g, '/').replace(/\.[a-z0-9]+$/i, '').toLowerCase();
  const want = norm(itemName);
  const got = norm(reported);
  return got === want || got.endsWith(`/${want}`);
}

/** Nothing plays in a slot that is gone, stopped (`empty`) or holds the transparent colour. */
function holdsSomething(s: SlotState | undefined): s is SlotState {
  return !!s && s.producer !== 'empty' && s.producer !== 'colour';
}

/** The timing a reading gives a slot, carrying a hold's start across readings. */
function timingOf(s: SlotState, prev: SlotTiming | undefined, now: number, completed = false): SlotTiming {
  const sameClip = !!prev && prev.file === s.file && (!s.segment || same(prev.segment, s.segment));
  const valid = !!s.segment && Number.isFinite(s.segment.length) && s.segment.length > 0 && Number.isFinite(s.position) && s.position! >= 0;
  const frozen = !completed && valid && sameClip && !s.paused && !s.loop && s.position === prev?.position && s.position! < s.segment!.length - 0.001;
  const progressedAt = frozen ? prev?.progressedAt ?? prev?.at ?? now : now;
  if (!completed && !prev?.completed && (!valid || (frozen && now - progressedAt > STALE_MS)) && sameClip && prev?.segment && prev.position !== undefined) {
    // Retain the last usable anchor, explicitly estimated. No inferred timing changes ownership.
    return { ...prev, producer: s.producer, paused: s.paused, loop: s.loop, source: 'estimate', provisional: false, progressedAt };
  }
  const t: SlotTiming = {
    producer: s.producer,
    ...(s.file ? { file: s.file } : {}),
    ...(valid ? { segment: s.segment, position: s.position } : {}),
    paused: s.paused,
    loop: s.loop,
    ...(completed ? { completed: true as const } : {}),
    at: now,
    source: 'server',
    progressedAt,
  };
  if (completed) {
    t.endedAt = prev?.completed ? prev.endedAt ?? now : now;
  } else if (valid && s.segment && !s.loop && s.position! >= s.segment.length - 0.001) {
    const sameClip = !!prev && !prev.completed && prev.file === t.file && same(prev.segment, t.segment);
    t.endedAt =
      sameClip && prev.endedAt !== undefined
        ? prev.endedAt
        : // It ended between two readings: when the one before said it would.
          sameClip && prev.segment && prev.position !== undefined && !prev.paused
          ? Math.min(now, prev.at + (prev.segment.length - prev.position) * 1000)
          : now;
  }
  return t;
}

export interface ReadingContext {
  /** The channel the reading is of. */
  channel: number;
  /** When it landed, on this page's clock. */
  now: number;
  cues: readonly ShowCue[];
  items: readonly PlayoutItem[];
  /** Where each rundown item plays now: the slots whose content this page reports on. */
  slotOf: (item: PlayoutItem) => Slot;
  /** Slots the rundown plays on besides its items' own: each Play-through folder's. */
  alsoSlots?: readonly CasparSlot[];
}

/**
 * ONE `/state` READING, folded into both parts.
 *
 * - A slot whose reading is OLDER than the last action this page saw accepted there is ignored
 *   whole (plan §18, case 14): an answer that was on its way before a Take never overrules it.
 * - A slot this page has up stays up while it holds the instance the Bridge gave the Take. Empty or
 *   stopped, the clip went off air on the server (somebody's STOP or CLEAR): the cue leaves ON AIR,
 *   so Out and All out stop offering it. Holding another instance, or none from the same Bridge, it
 *   was REPLACED on the server, and its row says so. An instance from a Bridge that has since
 *   restarted cannot be told from somebody else's, so that slot becomes unidentified.
 * - An instance this Bridge started for a cue of this rundown names that cue EXACTLY, wherever the
 *   rundown now says its item plays: after a reload, after another tab of this production took it,
 *   or when this page's own Take shows up in a reading before the Take's answer does. Anything else
 *   on a rundown slot is UNIDENTIFIED, never guessed from its file name.
 * - In a SEQUENCE the instance stays and the cue it names moves on as the server switches files by
 *   itself: ON AIR follows the entry the reading names, and the entries still to play come with it.
 */
export function applyReading(parts: ServerParts, reply: StateReply, ctx: ReadingContext): ServerParts {
  const { channel, now } = ctx;
  const { ownership, timing } = parts;
  const onChannel = (address: string) => address.startsWith(`${channel}-`);
  const byLayer = new Map(reply.slots.map((s) => [s.layer, s] as const));
  const addr = (layer: number) => `${channel}-${layer}`;
  const fresh = (layer: number) => {
    const accepted = ownership.generations[addr(layer)];
    // Counted by another Bridge process (it restarted since): the numbers say nothing about order.
    if (!accepted || (accepted.session && accepted.session !== reply.session)) return true;
    return (byLayer.get(layer)?.generation ?? 0) >= accepted.generation;
  };
  const ownSession = (instance?: string) => !!instance && instance.startsWith(`${reply.session}.`);
  /** The cue of this rundown, and its item, that this Bridge says it started in a slot. */
  const ownCue = (s: SlotState) => {
    const cue = ownSession(s.instance) && s.cueId ? ctx.cues.find((c) => c.id === s.cueId) : undefined;
    const item = cue ? ctx.items.find((i) => i.id === cue.sourceId) : undefined;
    return cue && item ? { cue, item } : undefined;
  };

  const onAir: Record<string, ServerLive> = { ...ownership.onAir };
  const replaced: Record<string, { cueId: string; slot: Slot; file?: string }> = { ...ownership.replaced };
  const unidentified: UnidentifiedItem[] = ownership.unidentified.filter((u) => u.slot.channel !== channel);
  const queued: Record<string, { file: string; auto: boolean }> = Object.fromEntries(Object.entries(ownership.queued).filter(([a]) => !onChannel(a)));
  const sequences: Record<string, SequenceAhead> = Object.fromEntries(Object.entries(ownership.sequences).filter(([a]) => !onChannel(a)));
  const nextTiming: Record<string, SlotTiming> = Object.fromEntries(Object.entries(timing).filter(([a]) => !onChannel(a)));

  // The layers this page speaks for on this channel: each rundown item's slot, and wherever
  // something of its own is up.
  const layers = new Set<number>();
  for (const item of ctx.items) {
    const s = ctx.slotOf(item);
    if (s.adapter === 'casparcg' && s.channel === channel) layers.add(s.layer);
  }
  for (const s of ctx.alsoSlots ?? []) if (s.channel === channel) layers.add(s.layer);
  for (const live of Object.values(ownership.onAir)) {
    if (live.slot.adapter === 'casparcg' && live.slot.channel === channel) layers.add(live.slot.layer);
  }
  // And wherever this Bridge says a cue of this rundown plays: a cue moved to another layer while
  // it was up is still up on the old one, and after a reload nothing else remembers that layer.
  for (const s of reply.slots) if (ownCue(s)) layers.add(s.layer);

  for (const layer of layers) {
    const a = addr(layer);
    const slot: CasparSlot = { adapter: 'casparcg', channel, layer };
    if (!fresh(layer)) {
      // From before the last action here: everything the page knew about this slot stands.
      if (timing[a]) nextTiming[a] = timing[a];
      if (ownership.queued[a]) queued[a] = ownership.queued[a];
      if (ownership.sequences[a]) sequences[a] = ownership.sequences[a];
      unidentified.push(...ownership.unidentified.filter((u) => slotAddress(u.slot) === a));
      continue;
    }
    const s = byLayer.get(layer);
    if (s?.queued) queued[a] = s.queued;
    const mine = Object.entries(onAir).find(([, l]) => slotAddress(l.slot) === a);
    if (mine?.[1].instance && s?.instance === mine[1].instance && (s.arriving || !holdsSomething(s))) {
      // Just taken, and not on the layer yet: the server answers PLAY before the clip is there,
      // and meanwhile the layer shows what it held before. The Bridge still vouches for the take,
      // so it stays up and the take's own count stands until the clip's first real reading.
      if (timing[a]) nextTiming[a] = timing[a];
      if (ownership.sequences[a]) sequences[a] = ownership.sequences[a];
      continue;
    }
    // The entries still to play, while this Bridge runs a sequence here.
    if (s?.sequence && ownSession(s.instance) && s.sequence.next.length) sequences[a] = { next: s.sequence.next, ...(s.sequence.loop ? { loop: true } : {}) };
    if (!holdsSomething(s)) {
      // Off air on the server: whatever was up leaves ON AIR, and a note that the slot was replaced
      // has nothing left to say.
      if (mine) delete onAir[mine[0]];
      for (const [id, r] of Object.entries(replaced)) if (slotAddress(r.slot) === a) delete replaced[id];
      continue;
    }
    nextTiming[a] = timingOf(s, timing[a], now);
    const withFile = s.file ? { file: s.file } : {};
    // The take this page knows, and a sequence of it has moved on to its next entry: ON AIR follows
    // the entry the server now plays, on the same slot, still counted from the one Take.
    if (mine && mine[1].instance && s.instance === mine[1].instance && s.cueId && s.cueId !== mine[1].cueId) {
      const own = ownCue(s);
      if (own) {
        delete onAir[mine[0]];
        // Its ending is what the Take sent for it, in the entries the page already had (an entry
        // that says none holds); not among them, the clock reads its cue.
        const sent = ownership.sequences[a]?.next.find((e) => e.cueId === own.cue.id);
        onAir[own.item.id] = {
          cueId: own.cue.id,
          slot: mine[1].slot,
          instance: s.instance,
          ...(mine[1].takenAt !== undefined ? { takenAt: mine[1].takenAt } : {}),
          ...(sent ? { end: sent.playback?.end ?? 'hold' } : {}),
        };
        continue;
      }
    }
    // Still the take this page knows (or one from a Bridge that gives no instances): nothing moves.
    if (mine && (!mine[1].instance || s.instance === mine[1].instance)) continue;
    if (mine) delete onAir[mine[0]];
    const own = ownCue(s);
    if (own) {
      // What it does at its end is unknown from here, except the server's own LOOP: a one-clip folder or
      // a looping clip taken before a reload loops whatever its cue says now.
      onAir[own.item.id] = { cueId: own.cue.id, slot, instance: s.instance, takenAt: now, ...(s.loop ? { end: 'loop' as const } : {}) };
      for (const [id, r] of Object.entries(replaced)) if (id === own.item.id || slotAddress(r.slot) === a) delete replaced[id];
      continue;
    }
    if (mine) {
      const [itemId, live] = mine;
      if (ownSession(live.instance)) replaced[itemId] = { cueId: live.cueId, slot: live.slot, ...withFile };
      else unidentified.push({ slot, producer: s.producer, ...withFile, ...(ownership.sequences[a] ? { sequenceStopped: true, cueId: live.cueId } : {}) });
      continue;
    }
    // Its row already says the slot was replaced; a second line would say it twice.
    if (Object.values(replaced).some((r) => slotAddress(r.slot) === a)) continue;
    // A restart's cause survives later polls and the server's already queued file switch.
    // A new Bridge-owned instance is a different take; it must not inherit that warning.
    const stopped = !s.instance && ownership.unidentified.find(u => slotAddress(u.slot) === a && u.sequenceStopped);
    unidentified.push({ slot, producer: s.producer, ...withFile, ...(stopped ? { sequenceStopped: true, ...(stopped.cueId ? { cueId: stopped.cueId } : {}) } : {}) });
  }

  unidentified.sort((x, y) => x.slot.channel - y.slot.channel || x.slot.layer - y.slot.layer);
  return {
    ownership: settle(ownership, { ...ownership, onAir, replaced, unidentified, queued, sequences }),
    timing: nextTiming,
  };
}

/** The vMix wire cue field is opaque to Bridge, and its reader caps it at 200 characters. */
export function vmixCueIdentity(showId: string, cueId: string, itemId: string): string | undefined {
  const identity = 'vmix:' + JSON.stringify([showId, cueId, itemId]);
  return showId && cueId && itemId && identity.length <= 200 ? identity : undefined;
}

/** Whether a vMix wire cue is one of this production's, in its rundown or not. */
const ofShow = (showId: string, identity: string | undefined): boolean =>
  !!identity?.startsWith('vmix:' + JSON.stringify([showId]).slice(0, -1) + ',');

export function vmixCueItem(cue: ShowCue | undefined, items: readonly PlayoutItem[]): PlayoutItem | undefined {
  return isServerCue(cue) ? items.find(item => item.id === cue.sourceId && item.adapter === 'vmix' && item.kind === 'media') : undefined;
}

/** One admitted player observation. The fold never sends, and keeps the live object when only its
 * clock moves so a queued cut still recognizes the instance captured at the press. A player seen empty,
 * or on a cue the page knows, settles a Take that may have been playing there. */
export function applyVmixReading(
  parts: ServerParts, reading: SlotState, session: string,
  ctx: Pick<ReadingContext, 'cues' | 'items' | 'slotOf' | 'now'> & { showId: string },
): ServerParts {
  const next = foldVmixReading(parts, reading, session, ctx);
  if (!reading.player || !next.ownership.vmixUnsure) return next;
  const at = slotAddress({ adapter: 'vmix', player: reading.player });
  if (holdsSomething(reading) && !Object.values(next.ownership.onAir).some((live) => slotAddress(live.slot) === at)) return next;
  return { ...next, ownership: settle(parts.ownership, { ...next.ownership, vmixUnsure: withoutUnsure(next.ownership, at) }) };
}

function foldVmixReading(
  parts: ServerParts, reading: SlotState, session: string,
  ctx: Parameters<typeof applyVmixReading>[3],
): ServerParts {
  if (!reading.player) return parts;
  const slot: VmixPlayerSlot = { adapter: 'vmix', player: reading.player };
  const address = slotAddress(slot);
  const { ownership, timing } = parts;
  const mine = Object.entries(ownership.onAir).find(([, live]) => slotAddress(live.slot) === address);
  // An Out's fade is off air here as on CasparCG. Given up, the next reading shows the cue again.
  if (!holdsSomething(reading) || reading.playerLeaving) return applyClearedSlot(parts, { slot });

  const cueNamed = (identity: string | undefined) =>
    identity ? ctx.cues.find(c => vmixCueIdentity(ctx.showId, c.id, c.sourceId) === identity) : undefined;
  const cue = reading.instance ? cueNamed(reading.cueId) : undefined;
  const item = vmixCueItem(cue, ctx.items);
  const sameOwner = mine && reading.instance === mine[1].instance && cue?.id === mine[1].cueId && item?.id === mine[0];
  const attested = item && item.name === reading.playerSource;
  const nextTiming = (sameInstance: boolean) => ({
    ...timing,
    [address]: timingOf(reading, sameInstance ? timing[address] : undefined, ctx.now, reading.playerCompleted === true),
  });
  // What the Bridge still plays after the file on air, each entry naming this rundown's cue again.
  const { [address]: _before, ...elsewhere } = ownership.sequences;
  const sequences: ServerOwnership['sequences'] = !reading.sequence ? elsewhere : {
    ...elsewhere,
    [address]: {
      next: reading.sequence.next.map(({ cueId, ...entry }) => {
        const named = cueNamed(cueId);
        return named ? { ...entry, cueId: named.id } : entry;
      }),
      ...(reading.sequence.loop ? { loop: true } : {}),
    },
  };
  if (sameOwner && (attested || (reading.playerSource === undefined && item?.name === reading.file))) {
    return { ownership: settle(ownership, { ...ownership, sequences }), timing: nextTiming(true) };
  }
  // A staged Bridge's existing instance can update this page's clock on an exact path.
  // Without lexical attestation it cannot recover a cue or disprove that its alias still plays.
  if (sameOwner && reading.playerSource === undefined) return parts;

  const recovered = cue && item && attested && slotAddress(ctx.slotOf(item)) === address;
  // One Take, whose sequence moved on to its next file: ON AIR follows it. A file whose cue has left
  // the rundown keeps the last cue on air, so Out still reaches the player, while that cue is there.
  if (mine && (recovered || ctx.cues.some(c => c.id === mine[1].cueId)) && reading.instance && reading.instance === mine[1].instance
    && reading.cueId !== vmixCueIdentity(ctx.showId, mine[1].cueId, mine[0])) {
    const { [mine[0]]: held, ...others } = ownership.onAir;
    const sent = recovered ? ownership.sequences[address]?.next.find(entry => entry.cueId === cue.id) : undefined;
    const onAir = recovered ? {
      ...others,
      [item.id]: {
        cueId: cue.id, slot, instance: reading.instance,
        ...(held.takenAt !== undefined ? { takenAt: held.takenAt } : {}),
        // The ending the Take sent for it, when the page still knows; an entry that names none holds.
        ...(sent ? { end: sent.playback?.end ?? 'hold' } : {}),
      },
    } : ownership.onAir;
    return { ownership: settle(ownership, { ...ownership, onAir, sequences }), timing: nextTiming(!recovered) };
  }

  const cleared = applyClearedSlot(parts, { slot });
  if (recovered) {
    const onAir = withTaken(cleared.ownership.onAir, item.id, cue.id, slot, {
      instance: reading.instance,
      takenAt: ctx.now,
      ...(reading.loop ? { end: 'loop' as const } : {}),
    });
    return { ownership: settle(ownership, { ...cleared.ownership, onAir, sequences }), timing: nextTiming(false) };
  }

  const replaced = mine && mine[1].instance?.startsWith(session + '.')
    ? { ...cleared.ownership.replaced, [mine[0]]: { cueId: mine[1].cueId, slot, ...(reading.file ? { file: reading.file } : {}) } }
    : { ...cleared.ownership.replaced, ...Object.fromEntries(Object.entries(ownership.replaced).filter(([, old]) => slotAddress(old.slot) === address)) };
  const vmixUnnamed = reading.instance && reading.file && !cue && ofShow(ctx.showId, reading.cueId)
    ? { ...cleared.ownership.vmixUnnamed, [address]: { slot, instance: reading.instance, file: reading.file } } : cleared.ownership.vmixUnnamed;
  return { ownership: settle(ownership, { ...cleared.ownership, replaced, vmixUnnamed }), timing: cleared.timing };
}

/** Discard both players' observations and action counters when their shared Bridge changes. */
export function clearVmixState(parts: ServerParts): ServerParts {
  let next = parts;
  const generations = { ...parts.ownership.generations };
  for (const player of ['clips', 'audio'] as const) {
    const slot = { adapter: 'vmix', player } as const;
    next = applyClearedSlot(next, { slot });
    delete generations[slotAddress(slot)];
  }
  return { ...next, ownership: settle(parts.ownership, { ...next.ownership, generations }) };
}

/**
 * One action the Bridge accepted (./serverPlayout.ts `runServerVerb`), folded into both parts: a
 * take starts the clip's own count at once - from its length in the server's list - so the clock
 * is there before the first reading lands, and an Out ends it.
 */
export function applyAccepted(
  parts: ServerParts,
  a: AcceptedVerb & {
    itemId: string;
    cueId: string;
    /** The item's length in seconds, from the server's list; unknown for a template or a still. */
    length?: number;
    loop?: boolean;
    now: number;
    /** The Bridge reads the server: the take's estimate stands only until its first reading. */
    readable: boolean;
    /** A take that started a sequence: the entries after the first, which the clock counts ahead,
     *  and whether it starts over after the last. */
    sequence?: SequenceAhead;
    /** What the take sent for the clip's end. */
    end?: ClipEnd;
    /** When the page counts the take as taken, for which clip the clock follows; `now` when not
     *  given. An All-together Take stamps each file by its rank, so the clock follows the longest. */
    takenAt?: number;
  },
): ServerParts {
  const { ownership, timing } = parts;
  const at = slotAddress(a.slot);
  if (answeredSince(ownership, a.slot, a)) {
    // Its slot was emptied since, so a late Out may still take its own mark off.
    const mark = ownership.onAir[a.itemId];
    if (a.verb !== 'out' || !ownership.newest?.[at]?.off || !mark || slotAddress(mark.slot) !== at) return parts;
    return { ...parts, ownership: settle(ownership, { ...ownership, onAir: withoutItem(ownership.onAir, a.itemId) }) };
  }
  const newest = a.verb === 'take' || a.verb === 'out' ? withNewest(ownership, at, a, a.verb === 'out') : ownership.newest;
  const generations =
    a.generation === undefined
      ? ownership.generations
      : { ...ownership.generations, [at]: { generation: a.generation, ...(a.session ? { session: a.session } : {}) } };
  let onAir: ServerOnAir = ownership.onAir;
  const replaced = { ...ownership.replaced };
  let unidentified = ownership.unidentified;
  let sequences = ownership.sequences;
  const nextTiming: Record<string, SlotTiming> = { ...timing };
  if (a.verb === 'take' || a.verb === 'out') {
    // A Take replaces whatever sequence ran on the slot, and Out ends it.
    const { [at]: _gone, ...rest } = sequences;
    sequences = a.verb === 'take' && a.sequence?.next.length ? { ...rest, [at]: a.sequence } : rest;
  }
  if (a.verb === 'take') {
    onAir = withTaken(onAir, a.itemId, a.cueId, a.slot, { ...(a.instance ? { instance: a.instance } : {}), takenAt: a.takenAt ?? a.now, ...(a.end ? { end: a.end } : {}) });
    delete replaced[a.itemId];
    for (const [id, r] of Object.entries(replaced)) if (slotAddress(r.slot) === at) delete replaced[id];
    unidentified = unidentified.filter((u) => slotAddress(u.slot) !== at);
    nextTiming[at] = {
      ...(a.length && a.length > 0 ? { segment: { start: 0, length: a.length }, position: 0 } : {}),
      paused: false,
      loop: !!a.loop,
      at: a.now,
      source: 'estimate',
      ...(a.readable ? { provisional: true } : {}),
    };
  } else if (a.verb === 'out') {
    if (onAir[a.itemId] && slotAddress(onAir[a.itemId].slot) === at) onAir = withoutItem(onAir, a.itemId);
    // An Out empties the whole vMix player, whichever file of a sequence it had reached by then.
    if (a.slot.adapter === 'vmix') onAir = Object.fromEntries(Object.entries(onAir).filter(([, live]) => slotAddress(live.slot) !== at));
    delete nextTiming[at];
  } else if ((a.verb === 'pause' || a.verb === 'resume') && nextTiming[at]) {
    const t = nextTiming[at];
    const { completed, ...previous } = t;
    if (completed) delete previous.endedAt;
    if (completed && a.verb === 'resume') {
      // The next player reading supplies the actual position after restarting playback.
      delete previous.segment;
      delete previous.position;
      nextTiming[at] = { ...previous, source: 'estimate', paused: false, at: a.now };
    } else {
      const position = positionAt(t, a.now);
      nextTiming[at] = { ...previous, ...(position === undefined ? {} : { position }), paused: a.verb === 'pause', at: a.now };
    }
  }
  return {
    ownership: settle(ownership, {
      ...ownership, onAir, generations, newest, replaced, unidentified, sequences,
      ...(a.verb === 'take' || a.verb === 'out' ? { obsHidden: withoutHidden(ownership, at), vmixUnnamed: withoutUnnamed(ownership, at), vmixUnsure: withoutUnsure(ownership, at) } : {}),
    }),
    timing: nextTiming,
  };
}

/**
 * AN ENDING CHANGED WHILE THE CLIP PLAYS, ACCEPTED (issue #763, the `ending` verb): the clip goes on
 * where it is, and the page now counts it to its new end. Its `end` is what the clock says, the
 * server's own LOOP follows it, and what plays after it is `then`, or nothing: Hold, Clear and Loop
 * take away what was queued behind it, as the Bridge does. `kept` is false when the clip still loops
 * as before: accepted with a warning, the queued file went and the line turning the loop off did not.
 * The Bridge then runs no sequence, so none is folded and the next reading says what the server does.
 */
export function applyEnding(
  parts: ServerParts,
  a: { itemId: string; slot: Slot; end: ClipEnd; then?: readonly SequenceEntry[]; kept: boolean; now: number } & OrderedAnswer,
): ServerParts {
  const { ownership, timing } = parts;
  const at = slotAddress(a.slot);
  const live = ownership.onAir[a.itemId];
  // The clip it was sent for has been taken again or replaced since.
  if (!live || answeredSince(ownership, a.slot, a)) return parts;
  const generations =
    a.generation === undefined
      ? ownership.generations
      : { ...ownership.generations, [at]: { generation: a.generation, ...(a.session ? { session: a.session } : {}) } };
  const onAir = a.kept ? { ...ownership.onAir, [a.itemId]: { ...live, end: a.end } } : ownership.onAir;
  const { [at]: _was, ...rest } = ownership.sequences;
  const sequences = a.kept && a.then?.length ? { ...rest, [at]: { next: a.then } } : rest;
  const nextTiming: Record<string, SlotTiming> = { ...timing };
  const t = timing[at];
  if (t && a.kept) {
    // Re-anchored where the clip is now, so a loop turned off counts down the pass it is in.
    const position = positionAt(t, a.now);
    const { provisional: _p, ...previous } = t;
    nextTiming[at] = { ...previous, ...(position === undefined ? {} : { position }), loop: a.end === 'loop', at: a.now };
  }
  return {
    ownership: settle(ownership, { ...ownership, onAir, generations, sequences }),
    timing: nextTiming,
  };
}

/** The Bridge says something else plays where the page had this item: its own mark goes, and the next
 *  reading says what is there. A mark that moved since stands. */
export function applyGone(parts: ServerParts, itemId: string, was: ServerLive): ServerParts {
  if (parts.ownership.onAir[itemId]?.instance !== was.instance) return parts;
  return { ...parts, ownership: settle(parts.ownership, { ...parts.ownership, onAir: withoutItem(parts.ownership.onAir, itemId) }) };
}

/** A file on a slot where no cue is marked: an unidentified item, or what replaced a cue's clip. */
export interface UnmarkedFile {
  at: string;
  file: string;
  /** The cue whose run a Bridge restart stopped there. */
  stoppedCue?: string;
}

/** `lately`: whether the page has read the slot recently enough to say so. */
export function unmarkedFiles(own: ServerOwnership, lately: (slot: Slot) => boolean): UnmarkedFile[] {
  const marked = new Set(Object.values(own.onAir).map((live) => slotAddress(live.slot)));
  return [...own.unidentified, ...Object.values(own.replaced)]
    .flatMap((u) => {
      const at = slotAddress(u.slot);
      if (!u.file || marked.has(at) || !lately(u.slot)) return [];
      return [{ at, file: u.file, ...('sequenceStopped' in u && u.sequenceStopped && u.cueId ? { stoppedCue: u.cueId } : {}) }];
    });
}

/** An explicit CLEAR acknowledges the entire slot, even when no cue owns its producer. */
export function applyClearedSlot(parts: ServerParts, action: { slot: Slot } & OrderedAnswer): ServerParts {
  const at = slotAddress(action.slot);
  if (answeredSince(parts.ownership, action.slot, action)) {
    // Late, and what came since emptied the slot too: only the marks it leaves may still go.
    return parts.ownership.newest?.[at]?.off ? applyClearedSlot(parts, { slot: action.slot }) : parts;
  }
  const exceptSlot = <T>(values: Readonly<Record<string, T>>) => Object.fromEntries(Object.entries(values).filter(([address]) => address !== at));
  const ownership = parts.ownership;
  return {
    ownership: settle(ownership, {
      ...ownership,
      onAir: Object.fromEntries(Object.entries(ownership.onAir).filter(([, live]) => slotAddress(live.slot) !== at)),
      replaced: Object.fromEntries(Object.entries(ownership.replaced).filter(([, live]) => slotAddress(live.slot) !== at)),
      unidentified: ownership.unidentified.filter(u => slotAddress(u.slot) !== at),
      obsHidden: withoutHidden(ownership, at), vmixUnnamed: withoutUnnamed(ownership, at),
      // Only an accepted action settles a Take that may be playing: the page also lets go of a player it lost track of.
      ...(action.sent ? { newest: withNewest(ownership, at, action, true) } : {}),
      ...(action.generation === undefined ? {} : { vmixUnsure: withoutUnsure(ownership, at) }),
      queued: exceptSlot(ownership.queued), sequences: exceptSlot(ownership.sequences),
      generations: action.generation === undefined ? ownership.generations : { ...ownership.generations, [at]: { generation: action.generation, ...(action.session ? { session: action.session } : {}) } },
    }),
    timing: exceptSlot(parts.timing),
  };
}

/**
 * What still runs on a slot, from OWNERSHIP alone: how many files the Bridge has after the one on
 * air, and whether the run never ends by itself - a folder that loops, a last file that loops, or a
 * clip taken to loop. What a hardware button lights for a folder, never from the timing part.
 */
export function slotRun(ownership: ServerOwnership, live: ServerLive, fallbackEnd: ClipEnd): { following: number; loops: boolean } {
  const ahead = ownership.sequences[slotAddress(live.slot)];
  const following = ahead?.next.length ?? 0;
  const last = ahead?.next[following - 1];
  const loops = !!ahead?.loop || (last ? last.playback?.end === 'loop' : (live.end ?? fallbackEnd) === 'loop');
  return { following, loops };
}

/**
 * WHY A TAKE WOULD PUT ONE FILE ON TWO SLOTS, or null (docs/CLIP_PLAYBACK_PLAN.md §6.6). This page
 * keeps one place per file (`ServerOnAir` is by item), and a Play-through folder plays its files on
 * its own slot, not on theirs - so a Take of a file that is up, or still to play, in a folder's run or
 * a sequence on another slot is refused, naming it, until that is taken off. A folder's own run moved
 * to another slot is not a clash: its re-take takes it off first. Nor is a plain re-take of a file
 * moved to another layer, which phase 3 already takes off first. Reads ownership only.
 */
export function airClash(
  plan: { slot: string; cueIds: readonly string[]; folderId?: string },
  ownership: Pick<ServerOwnership, 'onAir' | 'sequences'>,
  cues: readonly ShowCue[],
  throughFolderIdOf: (cueId: string) => string | undefined,
): string | null {
  const byId = new Map(cues.map((c) => [c.id, c] as const));
  const label = (id: string | undefined) => (id ? byId.get(id)?.label : undefined) ?? 'A clip';
  const items = new Set(plan.cueIds.map((id) => byId.get(id)?.sourceId).filter((id): id is string => !!id));
  const ownRun = (cueId: string) => !!plan.folderId && throughFolderIdOf(cueId) === plan.folderId;
  for (const itemId of items) {
    const live = ownership.onAir[itemId];
    if (!live || slotAddress(live.slot) === plan.slot || ownRun(live.cueId)) continue;
    if (!plan.folderId && !throughFolderIdOf(live.cueId)) continue;
    return `${label(live.cueId)} is up on ${slotAddress(live.slot)}. Take it off there first.`;
  }
  for (const [addr, ahead] of Object.entries(ownership.sequences)) {
    if (addr === plan.slot) continue;
    const up = Object.values(ownership.onAir).find((l) => slotAddress(l.slot) === addr);
    if (up && ownRun(up.cueId)) continue;
    const waiting = ahead.next.find((e) => e.cueId && items.has(byId.get(e.cueId)?.sourceId ?? ''));
    if (waiting) return `${label(waiting.cueId)} is still to play on ${addr}. Take that off first.`;
  }
  return null;
}

/** Seconds into the segment at `now`, counted on from the reading. */
export function positionAt(t: SlotTiming, now: number): number | undefined {
  if (!t.segment || t.position === undefined) return undefined;
  if (t.completed) return t.position;
  const p = t.position + (t.paused ? 0 : Math.max(0, now - t.at) / 1000);
  if (t.loop) return t.segment.length > 0 ? p % t.segment.length : p;
  return p;
}

/** Seconds left in the segment at `now` (never below 0), or null when its length is unknown. */
export function remainingAt(t: SlotTiming | undefined, now: number): number | null {
  const p = t ? positionAt(t, now) : undefined;
  if (!t?.segment || p === undefined) return null;
  return t.completed ? 0 : Math.max(0, t.segment.length - p);
}

/** Whether the time shown for a slot is the page's own count rather than the server's word. */
export function isEstimated(t: SlotTiming | undefined, now: number): boolean {
  if (!t || !t.segment) return true;
  if (t.source === 'estimate' && !t.provisional) return true;
  return now - t.at > STALE_MS;
}

/** The last ten seconds, and the last five (plan §6.4). */
export const WARN_S = 10;
export const FINAL_S = 5;

/** THE CLIP CLOCK'S ANSWER (plan §6.4), as data: what the clock draws, and what a hardware button
 *  would light. */
export interface ClipClock {
  slot: string;
  itemId: string;
  cueId: string;
  label: string;
  file: string;
  /** What happens when the clip on air ends: it holds its last frame, loops, clears the layer, or
   *  the next clip of a sequence plays. */
  end: 'hold' | 'loop' | 'clear' | 'next';
  /** How the sequence ends, when a clip follows: its last clip's own ending. */
  finally?: 'hold' | 'loop' | 'clear';
  /** Counted on the clip's own time, or on TO STUDIO when a clip follows (plan §6.4: the warning is
   *  on TO STUDIO only). */
  phase: 'counting' | 'warning' | 'final' | 'holding' | 'paused' | 'looping';
  /** Seconds left in the segment; null when neither the server nor the list gave a length. */
  remaining: number | null;
  /** Seconds since a holding clip reached its end. */
  over: number;
  /** While a clip follows: seconds until the sequence ends on air - every remaining segment less
   *  every transition's overlap - or null when a member's length is unknown (`TO STUDIO ?`). Absent
   *  when nothing follows, or when the sequence ends in a loop and there is no studio time. */
  toStudio?: number | null;
  /** The clip that plays next, when one does: its name and how long it plays. */
  next?: { label: string; length: number | null };
  estimated: boolean;
}

/** One sequence entry's cue, when it is a cue of this rundown. */
function entryCue(e: SequenceEntry, cues: readonly ShowCue[]): ShowCue | undefined {
  return e.cueId ? cues.find((c) => c.id === e.cueId) : undefined;
}

/** How long an entry plays, from what the Bridge was told: its trim within its file's length. */
function entrySeconds(e: SequenceEntry): number | null {
  const whole = e.media?.seconds;
  return whole > 0 ? (playedSeconds(whole, e.playback?.trim?.in, e.playback?.trim?.out) ?? null) : null;
}

/**
 * TO STUDIO (plan §6.4): the clip's remaining time, then each entry still to play less the MIX it
 * comes in on, since that many frames of it overlap the clip before - three 10-second clips joined
 * by two 1-second fades end after 28 seconds, not 30. A vMix player shows one file at a time, so
 * there a fade in starts after the clip before it and nothing `overlaps`. Null when any length is
 * unknown.
 */
export function toStudioSeconds(remaining: number | null, next: readonly SequenceEntry[], overlaps = true): number | null {
  if (remaining === null) return null;
  let total = remaining;
  for (const e of next) {
    const length = entrySeconds(e);
    if (length === null) return null;
    total += length - (overlaps ? Math.min(length, e.playback?.fadeIn ?? 0) : 0);
  }
  return Math.max(0, total);
}

type Followed = { itemId: string; live: ServerLive; item: PlayoutItem };

/** The media item taken LAST among the ones still up that `pick` accepts. */
function latest(ownership: ServerOwnership, items: readonly PlayoutItem[], pick: (item: PlayoutItem, live: ServerLive) => boolean): Followed | null {
  let best: Followed | null = null;
  for (const [itemId, live] of Object.entries(ownership.onAir)) {
    const item = items.find((i) => i.id === itemId);
    if (!item || item.kind !== 'media' || !pick(item, live)) continue;
    if (!best || (live.takenAt ?? 0) >= (best.live.takenAt ?? 0)) best = { itemId, live, item };
  }
  return best;
}

/**
 * The server picture PROGRAM shows under the graphics: the clip, audio file or still the operator
 * took LAST among the ones still up. Ownership alone decides it, so PROGRAM does not read the
 * timing part.
 */
export function followedClip(ownership: ServerOwnership, items: readonly PlayoutItem[]): Followed | null {
  return latest(ownership, items, () => true);
}

/**
 * Whether an item on air gets the clip clock: a clip or an audio file, never a still, which has no
 * end to count to (plan §4, §6.4). The server's own reading says which; before one lands, a length
 * in the server's list does - a still lists no length, or a single frame.
 */
export function hasClock(item: PlayoutItem, t: SlotTiming | undefined): boolean {
  if (item.kind !== 'media') return false;
  if (t?.producer) return t.producer === 'video';
  if (item.adapter === 'vmix') return false;
  return !!item.frames && !!item.fps && item.frames > 1 && item.fps > 0;
}

/** The one clip the clock follows: the clip or audio file taken LAST among the ones still up
 *  ("one clock, one clip"). Null when none is. */
export function clockedClip(ownership: ServerOwnership, timing: ServerTiming, items: readonly PlayoutItem[]): Followed | null {
  return latest(ownership, items, (item, live) => hasClock(item, timing[slotAddress(live.slot)]));
}

/** What the clip clock shows for the followed clip at `now`; null when no server clip is up. */
export function clipClock(
  ownership: ServerOwnership,
  timing: ServerTiming,
  items: readonly PlayoutItem[],
  cues: readonly ShowCue[],
  now: number,
): ClipClock | null {
  const best = clockedClip(ownership, timing, items);
  if (!best) return null;
  const slot = slotAddress(best.live.slot);
  const t = timing[slot];
  const cueOnAir = cues.find((c) => c.id === best.live.cueId);
  // What the Take sent for its end; after a reload, what its cue says now.
  const cueEnd: ClipEnd = best.live.end ?? (cueOnAir ? effectiveEnd(cueOnAir, best.item) : best.item.loop ? 'loop' : 'hold');
  const loop = t ? t.loop && !t.completed : cueEnd === 'loop';
  const remaining = remainingAt(t, now);
  const ahead = ownership.sequences[slot];
  const following = ahead?.next ?? [];
  const last = following[following.length - 1];
  // A folder that loops never ends; otherwise the sequence ends as its last entry says.
  const sequenceEnd: ClipClock['finally'] = ahead?.loop ? 'loop' : last ? (last.playback?.end ?? 'hold') : undefined;
  const p = t ? positionAt(t, now) : undefined;
  const over =
    !loop && t?.segment && p !== undefined
      ? t.endedAt !== undefined
        ? Math.max(0, (now - t.endedAt) / 1000)
        : Math.max(0, p - t.segment.length)
      : 0;
  // A clip follows: the warning is on TO STUDIO, and there is none when the sequence ends looping.
  const toStudio = following.length && sequenceEnd !== 'loop' ? toStudioSeconds(remaining, following, best.live.slot.adapter !== 'vmix') : undefined;
  const counted = following.length ? toStudio : remaining;
  // PAUSED first: a paused loop has to say so as plainly as a paused clip does.
  const phase: ClipClock['phase'] = t?.paused
    ? 'paused'
    : loop || sequenceEnd === 'loop'
      ? 'looping'
      : counted == null
        ? 'counting'
        : counted <= 0
          ? 'holding'
          : counted <= FINAL_S
            ? 'final'
            : counted <= WARN_S
              ? 'warning'
              : 'counting';
  const cueId = best.live.cueId;
  const onAirEnd: ClipClock['end'] = following.length
    ? 'next'
    : loop
      ? 'loop'
      : cueEnd === 'clear'
        ? 'clear'
        : 'hold';
  const upNext = following[0];
  return {
    slot,
    itemId: best.itemId,
    cueId,
    label: cueOnAir?.label ?? best.item.name,
    file: best.item.name,
    end: onAirEnd,
    ...(sequenceEnd ? { finally: sequenceEnd } : {}),
    phase,
    remaining,
    over,
    ...(following.length ? { toStudio } : {}),
    ...(upNext ? { next: { label: entryCue(upNext, cues)?.label ?? upNext.item.name, length: entrySeconds(upNext) } } : {}),
    estimated: isEstimated(t, now),
  };
}

/**
 * What the P key pauses or resumes (plan §16, phase 3): the selected cue's clip when it is the one
 * up, else the clip the clock follows - one press, on the clip the operator is looking at. Plain
 * data, so a hardware button lights the same answer. Null when no clip is up.
 */
export function pauseTarget(
  ownership: ServerOwnership,
  timing: ServerTiming,
  items: readonly PlayoutItem[],
  selectedCueId: string | null,
): { itemId: string; cueId: string; paused: boolean } | null {
  const selected = Object.entries(ownership.onAir).find(([, l]) => l.cueId === selectedCueId);
  const media = (itemId: string) => items.find((i) => i.id === itemId)?.kind === 'media';
  const pick = selected && media(selected[0]) ? { itemId: selected[0], live: selected[1] } : null;
  const followed = pick ?? (() => {
    const c = clockedClip(ownership, timing, items);
    return c ? { itemId: c.itemId, live: c.live } : null;
  })();
  if (!followed) return null;
  return { itemId: followed.itemId, cueId: followed.live.cueId, paused: !!timing[slotAddress(followed.live.slot)]?.paused };
}

/** `m:ss`, or `h:mm:ss` from an hour. A countdown shows the second it is IN, so it reaches 0:00
 *  exactly at the end: 9.2 s left reads 0:10. `down` rounds the other way, for a count up. */
export function clockText(seconds: number, round: 'up' | 'down' = 'up'): string {
  const s = Math.max(0, round === 'up' ? Math.ceil(seconds - 1e-6) : Math.floor(seconds + 1e-6));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}
