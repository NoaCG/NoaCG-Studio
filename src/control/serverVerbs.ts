// ONE VERB ON THE PLAYOUT SERVER AND ITS FOLD: what the production page does around
// ./serverPlayout.ts `runServerVerb` - the refusal said at the press, the settings read at the
// press, the draft saved after the verb (live-publishing W1), a Play-through folder's stray copies taken off first, each accepted
// action folded into the store, and the server read again at once (docs/BRIDGE.md §5,
// docs/CLIP_PLAYBACK_PLAN.md §6.6).
//
// Moved out of ProductionPage with its behaviour and its order unchanged (production-page
// refactor, phase 5). The Bridge's `act`, the settings, the clock and the state poll come in
// through `io`, with the draft's flush and `cueView` from control/cueDraft.ts. Runtime imports carry
// `.ts` so Node resolves them; everything else is a type.

import type { PlayoutItem, ShowCue } from '../model/shows';
import type { PlayoutResult, PlayoutSettings } from './playoutLink';
import type { PlayoutAction, SequenceEntry, Slot, VmixPlayer } from './playoutProtocol';
import type { ServerPlayoutStore } from './serverPlayoutStore';
import type { TakeContext } from './takeBlockers';
import type { ServerTakeOut } from './serverTakesOut';
import { endingAction, followerBlocker, folderRun, runServerVerb, sequenceAction, sequenceMembers, throughFolderOf, type SequenceMember, type ServerLive, type ServerVerb, type ServerVerbOutcome } from './serverPlayout.ts';
import { obsRefused } from './obsTally.ts';
import { answeredSince, applyAccepted, applyClearedSlot, applyEnding, applyGone, applyUnsureTake, namesItem, vmixCueIdentity, type VmixUnnamed } from './serverState.ts';
import { slotAddress } from './playoutSlots.ts';
import { inOrder } from '../model/onlyPressed.ts';
import type { Sent } from './answerOrder';
import { effectiveEnd, segmentSeconds, type PlaybackAbility } from './cuePlayback.ts';

export interface ServerVerbIo {
  act: (settings: PlayoutSettings, action: PlayoutAction, current?: () => boolean) => Promise<PlayoutResult>;
  /** The studio's settings as they stand now. */
  loadSettings: () => PlayoutSettings;
  /** The page's own clock (ms), for the folds. */
  now: () => number;
  /** Read the server at once. */
  wake: () => void;
  /** Save the typed draft (`cueDraft.flush`) and close the history group: started once the verb
   *  is answered, never awaited by it (W1). */
  flush: () => Promise<unknown>;
  /** The cue as typed, draft included (`cueDraft.view`). */
  cueView: (cue: ShowCue) => { values: Record<string, string> };
}

/** What was pressed, captured at the press with the render that handled it. */
export interface ServerVerbIntent {
  cue: ShowCue;
  item: PlayoutItem;
  verb: ServerVerb;
  label: string;
  /** `at`: where an Out goes when the page knows nothing of the cue up anywhere: a Take that may
   *  still air, sent to that slot (issue #2811). */
  options?: { cut?: boolean; takenAt?: number; direct?: boolean; at?: Slot; vmixCut?: VmixAllOutCut };
  /** A Take's refusal (./takeBlockers.ts), asked at the press: null when it may go. Read for a
   *  Take only, since no other verb is refused. Required, so no caller can leave it unasked. */
  blocked: string | null;
  /** The Bridge reads the server (control/playoutLink.ts `stateReadable`). */
  readable: boolean;
  rundown: Pick<TakeContext, 'cues' | 'items' | 'folders' | 'members' | 'places' | 'itemOf' | 'slots'>;
  /** A Take of this cue is not answered or not confirmed (./serverTakesOut.ts): it may be on. */
  mayBeOn?: () => boolean;
}

/** How old the page's last reading of a channel may be for an Out to trust that its cue is off. */
export const READ_LATELY_MS = 7_000;

/** What an Out reads to know what is on its slot. */
type OutStore = Partial<Pick<ServerPlayoutStore, 'readAt' | 'timing'>>;

/** Whether the page knows the clip an Out was pressed for has left its slot (fix-4863.md C10). */
function alreadyOff(store: Pick<ServerPlayoutStore, 'ownership'> & OutStore, now: () => number, intent: ServerVerbIntent, slot: Slot): boolean {
  const { item, verb, options = {}, readable } = intent;
  if (verb !== 'out' || slot.adapter !== 'casparcg' || options.cut || options.at || !readable || intent.mayBeOn?.()) return false;
  const read = store.readAt?.(slot.channel);
  if (read === undefined || now() - read > READ_LATELY_MS || !store.timing) return false;
  const at = slotAddress(slot);
  const { onAir } = store.ownership.get();
  if (onAir[item.id]) return false;
  if (Object.values(onAir).some((live) => slotAddress(live.slot) === at)) return true;
  // Nobody's by name: the Bridge restarted, or another computer took it. Judged by the file the server
  // shows; one it does not name may be the cue's.
  const on = store.timing.get()[at];
  return !on || (!!on.file && !namesItem(item.name, on.file));
}

export interface VmixAllOutCut {
  settings: PlayoutSettings;
  pairing: NonNullable<ReturnType<ServerPlayoutStore['vmixBinding']>>;
  /** Read as the cut is sent: a Re-take that was out at the press may have replaced the playback. */
  readonly instance: string;
  current: () => boolean;
  owns: () => boolean;
}

/** The same playback on the same player, though a fold may have written its record anew. */
const sameVmixPlayback = (now: ServerLive | undefined, held: ServerLive): boolean =>
  !!held.instance && now?.instance === held.instance && now.cueId === held.cueId && slotAddress(now.slot) === slotAddress(held.slot);

/** The playback a press was made on, as it stands now: a sequence keeps its instance while its files,
 *  and so its cue on air, change. None once another Take or an Out ended it. */
const vmixPlaybackNow = (store: ServerPlayoutStore, held: Pick<ServerLive, 'instance' | 'slot'>): ServerLive | undefined =>
  held.instance ? Object.values(store.ownership.get().onAir).find(live => live.instance === held.instance && slotAddress(live.slot) === slotAddress(held.slot)) : undefined;

/** A Take of this page on a vMix player, from its press until it is answered. */
interface OwnVmixTake {
  player: VmixPlayer;
  cueId: string;
  itemId: string;
  /** The playback it started: set once its answer was accepted, before the player's next turn. */
  instance?: string;
}
/** Each leaves as its turn on the player ends, whatever it came to. */
const ownVmixTakes = new WeakMap<ServerPlayoutStore, Set<OwnVmixTake>>();
/** The Takes out now, as records a press keeps: each names its playback once it is accepted. */
const vmixTakesOut = (store: ServerPlayoutStore): OwnVmixTake[] => [...(ownVmixTakes.get(store) ?? [])];
const takesOfCue = (takes: readonly OwnVmixTake[], cue: ShowCue, player: VmixPlayer) =>
  takes.filter(take => take.cueId === cue.id && take.itemId === cue.sourceId && take.player === player);

/** What a press may act on now (#4692): the playback on air at the press, or the one a Take of its own
 *  cue started that was still out then. Never what another cue, page or pairing put there. */
const vmixTargetNow = (store: ServerPlayoutStore, slot: Slot, held: ServerLive | undefined, takes: readonly OwnVmixTake[]): ServerLive | undefined => {
  for (const { instance } of [...(held ? [held] : []), ...takes]) {
    const now = vmixPlaybackNow(store, { instance, slot });
    if (now) return now;
  }
  return undefined;
};

/** Keep the accepted player instances and their pairing until the last cut settles, including
 *  after the production unmounts. An intervening pairing change revokes every remaining cut. */
export async function finishVmixAllOut(
  store: ServerPlayoutStore,
  settings: PlayoutSettings,
  watchPairing: (changed: () => void) => () => void,
  allOut: (cut: (cue: ShowCue) => Promise<ServerVerbOutcome | null>, report: (note: string) => void) => Promise<boolean>,
  cut: (cue: ShowCue, scope: VmixAllOutCut) => Promise<ServerVerbOutcome | null>,
  /** What no cue of the rundown names (./serverState.ts `vmixWithoutCue`), and how each is cut. */
  unnamed: { held: readonly VmixUnnamed[]; cut: (held: VmixUnnamed | ServerTakeOut, scope: Pick<VmixAllOutCut, 'settings' | 'pairing' | 'current'> & { before?: string }) => Promise<string | null> } = { held: [], cut: async () => null },
  report: (note: string) => void = () => {},
  /** The Takes that were out at the press (./serverTakesOut.ts), cut by `unnamed.cut` too, each by the
   *  playback its own answer names. */
  outNow: readonly ServerTakeOut[] = [],
): Promise<boolean> {
  const pairing = store.vmixBinding();
  const { onAir: original } = store.ownership.get();
  // Noted here for every cut: one Taken while an earlier cut is still out was pressed after All out.
  const takesOut = vmixTakesOut(store);
  let paired = true;
  const stop = watchPairing(() => { paired = false; });
  // Said together, so neither what the cues came to nor what has no cue covers the other.
  let ofCues = '';
  let ofUnnamed = '';
  const say = () => report([ofCues, ofUnnamed].filter(Boolean).join(' '));
  // At once, on its own: a graphic's clear below may wait for the network.
  const scope = { settings, pairing: pairing!, current: () => paired };
  /** What played at the press on the player a Take went to, its cue still in the rundown or not. */
  const before = ({ slot }: ServerTakeOut) => slot
    && [...Object.values(original), ...unnamed.held].find(held => slotAddress(held.slot) === slotAddress(slot))?.instance;
  const cuts = pairing ? [
    ...outNow.map(take => unnamed.cut(take, { ...scope, before: before(take) })),
    ...unnamed.held.map(held => unnamed.cut(held, scope)),
  ] : [];
  // All out does not wait for a cut whose player still opens a clip, and the pairing is watched to the last.
  const ofLayers: Promise<unknown>[] = [];
  const settled = Promise.all(cuts).then(notes => {
    ofUnnamed = notes.filter(Boolean).join(' ');
    if (ofUnnamed) say();
  });
  let cleared: boolean;
  try {
    cleared = await allOut(async cue => {
      const owner = original[cue.sourceId];
      if (!pairing || !owner?.instance || owner.cueId !== cue.id || owner.slot.adapter !== 'vmix' || !('player' in owner.slot)) return null;
      const { slot, instance } = owner;
      const takes = takesOfCue(takesOut, cue, owner.slot.player);
      const target = () => vmixTargetNow(store, slot, owner, takes);
      // Asked before the cut joins the player's queue too: a Take still out may yet need it. In the
      // cut's own turn every noted Take has ended, so there only a playback it may act on counts.
      const owns = () => !!target() || takes.some(take => ownVmixTakes.get(store)?.has(take));
      const sent = cut(cue, { settings, pairing, get instance() { return target()?.instance ?? instance; }, current: () => paired, owns });
      ofLayers.push(sent);
      const result = await sent;
      // A Take that was out replaced this clip or was refused over it, and its own cut speaks for the player.
      if (result?.unheld && outNow.some(take => take.slot && slotAddress(take.slot) === slotAddress(slot))) return null;
      return result ?? { ok: false, note: 'All out: The vMix connection or playback instance changed before the cut.', accepted: [] };
    }, note => { ofCues = note; say(); });
  } finally {
    await Promise.allSettled([settled, ...ofLayers]);
    stop();
  }
  return cleared && !ofUnnamed;
}

/** All out for a vMix playback this production took whose cue has left the rundown since
 *  (./serverState.ts `vmixWithoutCue`), so no cue can take it off: cut by its instance, in the player's
 *  own turn. The Bridge refuses it once anything else plays there. */
export function outVmixUnnamed(
  store: ServerPlayoutStore,
  io: Pick<ServerVerbIo, 'act' | 'loadSettings' | 'wake'>,
  held: VmixUnnamed,
  current: () => boolean,
): Promise<string | null> {
  const { slot, instance, file } = held;
  return cutVmixPlayer(store, io, slot, current, () =>
    // An earlier press or a Take ended it while this waited its turn.
    store.ownership.get().vmixUnnamed?.[slotAddress(slot)]?.instance !== instance && !vmixPlaybackNow(store, held) ? null : { instance, file });
}

/** All out for a Take that was out at its press (issue #4694): it joins the player's queue behind that
 *  Take and ahead of any later one, and cuts the playback the Take's own answer named. A Take that was
 *  refused or lost leaves the page not knowing the player, so what played there `before`, at the press,
 *  is cut instead: the Bridge refuses that once anything else plays there. */
export function outVmixTake(
  store: ServerPlayoutStore,
  io: Pick<ServerVerbIo, 'act' | 'loadSettings' | 'wake'>,
  take: ServerTakeOut,
  current: () => boolean,
  before?: string,
): Promise<string | null> {
  const { slot } = take;
  if (slot?.adapter !== 'vmix' || !('player' in slot)) return Promise.resolve(null);
  const unsure = `All out: ${take.item.name} may still be on ${slotAddress(slot)}: its Take was not confirmed. Check the output.`;
  const cut = cutVmixPlayer(store, io, slot, current, () => {
    const instance = take.instance ?? before;
    // Off already by an earlier All out, or known to the page, whose own cut of it follows this one.
    const known = Object.values(store.ownership.get().onAir).some(live => slotAddress(live.slot) === slotAddress(slot) && live.instance !== take.instance);
    return !instance || cutAlready(store).has(instance) || known ? null : { instance, file: take.item.name };
  }, (instance) => { cutAlready(store).add(instance); });
  return cut.then(failure => take.lost ? unsure : failure);
}

/** The vMix playbacks this page has taken off, so All out never cuts one again for a Take that was out. */
const cutPlaybacks = new WeakMap<ServerPlayoutStore, Set<string>>();
function cutAlready(store: ServerPlayoutStore): Set<string> {
  let cut = cutPlaybacks.get(store);
  if (!cut) cutPlaybacks.set(store, (cut = new Set()));
  return cut;
}

/** One cut of a vMix playback in its player's own turn. `find`, read in that turn: the playback, or
 *  what to say instead of a cut. */
function cutVmixPlayer(
  store: ServerPlayoutStore,
  io: Pick<ServerVerbIo, 'act' | 'loadSettings' | 'wake'>,
  slot: VmixUnnamed['slot'],
  current: () => boolean,
  find: () => { instance: string; file: string } | string | null,
  done: (instance: string) => void = () => {},
): Promise<string | null> {
  const binding = store.vmixBinding();
  const failed = (why: string) => `All out: ${slotAddress(slot)} did not clear: ${why}`;
  return store.runVmix(slot.player, async (accept) => {
    const found = find();
    if (found === null || typeof found === 'string') return found;
    const { instance, file } = found;
    const result = await io.act(io.loadSettings(), { verb: 'out', slot, item: { kind: 'media', name: file }, expectedPlayerInstance: instance }, current);
    if (store.vmixBinding() !== binding) return failed('the vMix connection changed.');
    if (result.state !== 'ok') return failed(result.detail);
    done(instance);
    if (!result.session || result.generation === undefined || !accept(result.session, result.generation)) return failed('its state changed before the reply.');
    const { generation, session } = result;
    store.apply(parts => applyClearedSlot(parts, { slot, generation, session }));
    return null;
  }).finally(() => io.wake());
}

/** Keep local commands ordered and check that the accepted cue at the press still owns the player. */
export function runVmixAndRecord(
  store: ServerPlayoutStore,
  io: ServerVerbIo,
  intent: ServerVerbIntent,
  current: () => boolean,
  showId = '',
): Promise<ServerVerbOutcome> {
  const { item, cue, verb, label } = intent;
  const settings = io.loadSettings();
  const binding = store.vmixBinding();
  const configured = intent.rundown.slots.itemSlot(settings, item);
  const held = store.ownership.get().onAir[item.id];
  // All out's cut names the playback it was pressed on, which may since play its sequence's next file.
  const cut = intent.options?.vmixCut;
  const pressed = cut && held?.instance !== cut.instance ? vmixPlaybackNow(store, { instance: cut.instance, slot: configured }) : held;
  const slot = verb !== 'take' && pressed ? pressed.slot : configured;
  const refused = (reason: string): ServerVerbOutcome => ({ ok: false, note: `${label} was not sent: ${reason}`, accepted: [] });
  if (slot.adapter !== 'vmix' || !('player' in slot)) return Promise.resolve(refused('This cue has no vMix player.'));
  if (verb === 'update' || verb === 'next') return Promise.resolve(refused('This control is unavailable for vMix media.'));
  const cueId = showId ? vmixCueIdentity(showId, cue.id, item.id) : cue.id;
  /** A sequence's entries, each naming its cue as a Take of it alone would; null when one cannot. */
  const identified = (entries: readonly SequenceEntry[]): SequenceEntry[] | null => {
    const named = entries.map(entry => {
      const own = intent.rundown.cues.find(c => c.id === entry.cueId);
      return { ...entry, cueId: showId && own ? vmixCueIdentity(showId, own.id, own.sourceId) : entry.cueId };
    });
    return named.every(entry => entry.cueId) ? named : null;
  };
  const moved = () => {
    const live = store.ownership.get().onAir[item.id];
    return verb === 'take' && live && slotAddress(live.slot) !== slotAddress(slot);
  };
  const takes = cut ? [] : takesOfCue(vmixTakesOut(store), cue, slot.player);
  const target = () => cut
    ? vmixPlaybackNow(store, { instance: cut.instance, slot })
    : vmixTargetNow(store, slot, held?.cueId === cue.id ? held : undefined, takes);
  const owns = () => verb === 'take' || !!target();
  const own: OwnVmixTake | null = verb === 'take' ? { player: slot.player, cueId: cue.id, itemId: item.id } : null;
  if (own) ownVmixTakes.set(store, (ownVmixTakes.get(store) ?? new Set()).add(own));
  let wake = false;
  /** The Take's request left the page, and vMix may have acted on it whatever came back. */
  let reached = false;
  const send = async (...[accept, sessionUnchanged]: Parameters<Parameters<ServerPlayoutStore['runVmix']>[1]>): Promise<ServerVerbOutcome> => {
    if (!current()) return refused('The vMix connection changed. Check the selected cue.');
    if (verb === 'take' && !cueId) return refused('This cue has no recoverable vMix identity.');
    if (!owns()) return { ...refused('This cue is no longer on its vMix player.'), unheld: true };
    if (moved()) return refused('Take the cue off its previous vMix player first.');
    const retirePlayer = () => {
      if (!sessionUnchanged() || store.vmixBinding() !== binding) return;
      store.apply(parts => applyClearedSlot(parts, { slot }));
      wake = true;
    };
    const outcome = await runAndRecord(store, {
      ...io,
      wake: () => { wake = true; },
      loadSettings: () => settings,
      act: async (sendSettings, action) => {
        if (!current() || !owns() || slotAddress(action.slot) !== slotAddress(slot)) {
          return { state: 'config', detail: 'This vMix action was cancelled.' };
        }
        const entries = action.verb === 'sequence' ? identified(action.entries) : undefined;
        if (entries === null) return { state: 'config', detail: 'A clip it plays next has no recoverable vMix identity.' };
        const request = action.verb === 'take' ? { ...action, cueId }
          : entries && action.verb === 'sequence' ? { ...action, entries }
          : action.verb === 'out' || action.verb === 'pause' || action.verb === 'resume'
            ? { ...action, expectedPlayerInstance: target()?.instance } : action;
        const result = await io.act(sendSettings, request, () => current() && owns());
        if (verb === 'take' && (result.playerUncertain || result.state === 'ok')) reached = true;
        if (result.playerUncertain) retirePlayer();
        if (result.state === 'ok' && request.verb === 'out' && !request.fadeOut && request.expectedPlayerInstance) cutAlready(store).add(request.expectedPlayerInstance);
        return result;
      },
    }, intent, accepted => {
      if (!current()) {
        if (accepted.length) retirePlayer();
        return 'The vMix connection changed. Check the selected cue.';
      }
      const action = accepted[0];
      if (action && (!action.session || action.generation === undefined || !accept(action.session, action.generation))) {
        return 'vMix player state changed before the action reply.';
      }
    });
    if (reached && !outcome.ok) store.apply(parts => applyUnsureTake(parts, slot, cue.id, outcome.note));
    // Inside the turn, so a press waiting for the next one finds the playback this Take started.
    if (own && outcome.ok && outcome.accepted.length) own.instance = store.ownership.get().onAir[item.id]?.instance;
    return outcome;
  };
  return store.runVmix(slot.player, (accept, sessionUnchanged) => send(accept, sessionUnchanged).finally(() => {
    if (own) ownVmixTakes.get(store)?.delete(own);
  })).finally(() => {
    if (wake) io.wake();
  });
}

/**
 * ONE VERB ON THE PLAYOUT SERVER, reporting nothing: ./serverPlayout.ts decides what it sends and
 * how the on-air map moves, through NoaCG Bridge with the settings as they stand now. The outcome
 * carries the note line's sentence; the page says it, and a folder's Take says all of its cues' at
 * once.
 *
 * A clip of a Play-through folder is taken by the folder's rules (docs/CLIP_PLAYBACK_PLAN.md §6.6):
 * from itself to the folder's end - round again with Loop the folder - on the folder's slot.
 */
export async function runAndRecord(
  store: Pick<ServerPlayoutStore, 'ownership' | 'apply'> & OutStore,
  io: ServerVerbIo,
  intent: ServerVerbIntent,
  verifyReply?: (accepted: ServerVerbOutcome['accepted']) => string | undefined,
): Promise<ServerVerbOutcome> {
  // A Take never goes the old way with a setting dropped (docs/CLIP_PLAYBACK_PLAN.md §6.9). SPACE,
  // the button and Re-take all come through here, so the check is made once, where it cannot be
  // stepped round; taking a cue OFF and staging it on PREVIEW are never held up by it. Refused, it
  // touches nothing, the draft included.
  if (intent.verb === 'take' && intent.blocked) return { ok: false, note: `${intent.label} was not sent: ${intent.blocked}`, accepted: [] };
  try {
    return await runVerb(store, io, intent, verifyReply);
  } finally {
    // A save that fails reports itself through the save state; it never holds or aborts the verb.
    void io.flush().catch(() => undefined);
  }
}

async function runVerb(
  store: Pick<ServerPlayoutStore, 'ownership' | 'apply'> & OutStore,
  io: ServerVerbIo,
  intent: ServerVerbIntent,
  verifyReply?: (accepted: ServerVerbOutcome['accepted']) => string | undefined,
): Promise<ServerVerbOutcome> {
  const { cue, item, verb, label, options = {}, readable } = intent;
  const { cues, items: playoutItems, folders, places } = intent.rundown;
  // A NATIVE CUE NEVER WAITS ON THE PAGE'S OWN WORK (playout-workflow-simplification AC-14,
  // live-publishing W1). Its values come from this page's own draft (`cueView`), so the save starts
  // once the verb is answered (`runAndRecord`), on any network.
  const settings = io.loadSettings();
  const through = !options.direct && verb === 'take' && item.kind === 'media' ? places.get(cue.id)?.folder : undefined;
  const run = through ? folderRun(through, cues, playoutItems, cue.id) : null;
  if (run && !run.ok) return { ok: false, note: `${label} was not sent: ${run.reason}`, accepted: [] };
  const first: SequenceMember = run?.ok ? run.run.members[0] : { cue, item };
  // Play next: the clips a Take plays one after another, found in the rundown as it stands NOW
  // (docs/CLIP_PLAYBACK_PLAN.md §6.6). The Take is off with the reason when they cannot be found.
  const chain =
    !options.direct && !run && verb === 'take' && item.kind === 'media' && effectiveEnd(cue, item) === 'next'
      ? sequenceMembers(cues, playoutItems, cue.id, (i) => slotAddress(intent.rundown.slots.itemSlot(settings, i)), folders)
      : null;
  const members = run?.ok ? (run.run.members.length > 1 ? run.run.members : undefined) : chain?.ok && chain.members.length > 1 ? chain.members : undefined;
  const loop = !!run?.ok && run.run.loop;
  const slotNow = verb !== 'take' && options.at ? options.at : through ? intent.rundown.slots.folderSlot(settings, through, intent.rundown) : intent.rundown.slots.itemSlot(settings, item);
  if (through) {
    // The folder was moved to another slot while it played: its run there goes first, whichever of
    // its clips is up, so a move is a move and never a second run.
    const own = store.ownership.get().onAir;
    for (const member of inOrder(intent.rundown.members.get(through.id) ?? [])) {
      const m = intent.rundown.itemOf(member);
      const live = m ? own[m.id] : undefined;
      if (!m || !live || live.cueId !== member.id || slotAddress(live.slot) === slotAddress(slotNow)) continue;
      const off = await runServerVerb({ verb: 'out', cue: member, item: m, label, live, slotNow: live.slot, values: () => ({}), act: (action) => io.act(settings, action), cut: true });
      for (const a of off.accepted) store.apply((parts) => applyAccepted(parts, { ...a, itemId: m.id, cueId: member.id, now: io.now(), readable }));
      if (off.gone) store.apply((parts) => applyGone(parts, m.id, live));
      else if (!off.ok) return off;
    }
  }
  // Read from the store as it stands now, not from the press: a reading may have moved it
  // while the verb was waiting its turn.
  const marked = store.ownership.get().onAir[item.id];
  // An Out of a Take goes where that went, by its own cue: not to where the item is marked, nor by the
  // name of another cue of the same item (fix-4919.md M1).
  const others = verb === 'out' && !!options.at && !!marked && (marked.cueId !== cue.id || slotAddress(marked.slot) !== slotAddress(options.at));
  const before = others ? undefined : marked;
  if (alreadyOff(store, io.now, intent, slotNow)) return { ok: false, note: `${label} was not sent: ${item.name} is no longer on ${slotAddress(slotNow)}.`, accepted: [], unheld: true, gone: true };
  let left: Sent | undefined;
  const outcome = await runServerVerb({
    verb,
    cue: first.cue,
    item,
    label,
    live: before,
    slotNow,
    values: () => io.cueView(cue).values,
    act: async (action) => {
      const result = await io.act(settings, action);
      left = result.sent;
      return result;
    },
    sequence: members,
    loop,
    ...(options.cut ? { cut: true, whatever: true } : {}),
  });
  // Authority can change between the action reply and this synchronous acceptance fold.
  const rejected = verifyReply?.(outcome.accepted);
  if (rejected) return { ok: false, note: `${label}: ${rejected}`, accepted: [] };
  if (outcome.gone && before) store.apply((parts) => applyGone(parts, item.id, before));
  for (const a of outcome.accepted) {
    if (answeredSince(store.ownership.get(), a.slot, a)) a.late = true;
    store.apply((parts) =>
      applyAccepted(parts, {
        ...a,
        itemId: item.id,
        cueId: cue.id,
        // The take's own count until the server's first reading: the part of the file it plays.
        length: item.adapter === 'vmix' ? undefined : segmentSeconds(first.cue, item),
        loop: effectiveEnd(first.cue, item) === 'loop',
        // What this take sent for its end, which the clock says until the next Take.
        end: effectiveEnd(first.cue, item),
        now: io.now(),
        readable,
        ...(options.takenAt !== undefined && a.verb === 'take' ? { takenAt: options.takenAt } : {}),
        ...(a.verb === 'take' && members ? { sequence: { next: sequenceAction(members, a.slot, loop).entries.slice(1), ...(loop ? { loop: true } : {}) } } : {}),
      }),
    );
  }
  if (!outcome.ok) {
    for (const at of [before?.slot, slotNow]) if (at?.adapter === 'obs' && !answeredSince(store.ownership.get(), at, { sent: left })) store.apply((parts) => obsRefused(parts, at));
  }
  // Read the server at once rather than at the next half second: the clock and the rows then
  // show the server's own word for the clip that was just taken.
  if (outcome.accepted.length || outcome.gone) io.wake();
  return outcome;
}

/** What the page knows of the ending change it is asked to send: the cue with its NEW ending. */
export interface EndingIntent {
  cue: ShowCue;
  item: PlayoutItem;
  label: string;
  rundown: Pick<TakeContext, 'cues' | 'items' | 'folders' | 'slots'>;
  /** What the Bridge and its server can do: the files Play next queues are held to a Take's checks. */
  ability: PlaybackAbility | null;
}

/** The Bridge changes this clip's ending as it plays (issue #763): a CasparCG Bridge with the
 *  `ending` feature, or a vMix one that times clips and checks the playback it changes. */
export function changesEndingOnAir(ability: PlaybackAbility | null, item: PlayoutItem): boolean {
  if (item.kind !== 'media' || ability?.state !== 'ok') return false;
  if (item.adapter === 'vmix') return item.mediaKind !== 'still' && !!ability.features?.includes('vmix-player-timed') && !!ability.capabilities?.includes('end');
  return !!ability.features?.includes('ending');
}

/**
 * AN ENDING CHANGED WHILE THE CLIP PLAYS (issue #763): the clip on air goes on and ends the way its
 * cue now says - Play next queues the files after it, Hold, Clear and Loop change how this pass ends.
 * Null when there is nothing to tell the Bridge, and the change then applies at the next Take as it
 * always did: the Bridge cannot change it (`changesEndingOnAir`), the cue is not the one this page
 * has up, it plays in a Play-through folder (the folder sets its ending), its ending on air is the
 * one asked for, or the cue has no clip after it to play. A clip that has already ended is said, not
 * sent: Play next would play the next at once. Sent to the slot the clip IS on, which for a clip a
 * Play next run reached is the run's slot, not its own. A slot takes one change at a time.
 */
export function changeEnding(
  store: Pick<ServerPlayoutStore, 'ownership' | 'timing' | 'apply'>,
  io: Pick<ServerVerbIo, 'act' | 'loadSettings' | 'now' | 'wake'>,
  intent: EndingIntent,
): Promise<ServerVerbOutcome | null> {
  // One ending change out per slot at a time (issue #3032): a second click made before the Bridge
  // answers the first waits for that answer, then is judged against what is on air after it. Judged
  // at the click, Loop after a Hold still out read the clip as looping and sent nothing.
  const live = store.ownership.get().onAir[intent.item.id];
  if (!live) return sendEnding(store, io, intent);
  let turns = endingTurns.get(store.ownership);
  if (!turns) endingTurns.set(store.ownership, (turns = new Map()));
  const at = slotAddress(live.slot);
  const prev = turns.get(at);
  // After an answer that never came, what is on air is not known and that change may still land
  // after this one: said, not sent, until the slot's turns run out.
  const run = prev
    ? prev.then((unknown) => unknown
      ? { ok: false, note: `${intent.label}: this ending was not sent, because the one before it was not confirmed. Check the output.`, accepted: [] }
      : sendEnding(store, io, intent))
    : sendEnding(store, io, intent);
  const tail = Promise.all([prev, run]).then(([unknown, outcome]) => !!unknown || !!outcome?.uncertain, () => true);
  turns.set(at, tail);
  void tail.then(() => { if (turns.get(at) === tail) turns.delete(at); });
  return run;
}

/** `changeEnding` on a vMix player: in the player's own turn, on the exact playback on air at the
 *  press. A clip replaced, or a Bridge paired anew, while it waits gets nothing. */
export function changeVmixEnding(
  store: ServerPlayoutStore,
  io: Pick<ServerVerbIo, 'act' | 'loadSettings' | 'now' | 'wake'>,
  intent: EndingIntent,
  current: () => boolean,
): Promise<ServerVerbOutcome | null> {
  const { cue, item, label } = intent;
  const held = store.ownership.get().onAir[item.id];
  if (!held?.instance || held.cueId !== cue.id || held.slot.adapter !== 'vmix' || !('player' in held.slot)) return Promise.resolve(null);
  const { slot } = held;
  const binding = store.vmixBinding();
  const settings = io.loadSettings();
  const owns = () => current() && store.vmixBinding() === binding && sameVmixPlayback(store.ownership.get().onAir[item.id], held);
  const lost: ServerVerbOutcome = { ok: false, note: `${label}: the clip or the vMix connection changed, so the new ending applies at the next Take.`, accepted: [] };
  let wake = false;
  return store.runVmix(held.slot.player, async (accept, sessionUnchanged) => {
    if (!owns()) return lost;
    return sendEnding(store, {
      ...io,
      loadSettings: () => settings,
      wake: () => { wake = true; },
      act: async (sendSettings, action) => {
        const result = await io.act(sendSettings, { ...action, expectedPlayerInstance: held.instance } as PlayoutAction, owns);
        const admitted = result.state !== 'ok' || (owns() && !!result.session && result.generation !== undefined && accept(result.session, result.generation));
        if ((result.playerUncertain || !admitted) && sessionUnchanged() && store.vmixBinding() === binding) {
          store.apply(parts => applyClearedSlot(parts, { slot }));
          wake = true;
        }
        return admitted ? result : { state: 'bridge', detail: 'vMix player state changed before the reply.', unknownAction: true };
      },
    }, intent);
  }).finally(() => { if (wake) io.wake(); });
}

/** The last ending change sent or waiting on each slot, per store's ownership part: true when an
 *  answer in its turns never came. */
const endingTurns = new WeakMap<object, Map<string, Promise<boolean>>>();

async function sendEnding(
  store: Pick<ServerPlayoutStore, 'ownership' | 'timing' | 'apply'>,
  io: Pick<ServerVerbIo, 'act' | 'loadSettings' | 'now' | 'wake'>,
  intent: EndingIntent,
): Promise<ServerVerbOutcome | null> {
  const { cue, item, label, ability } = intent;
  const { items, folders, slots } = intent.rundown;
  const ownership = store.ownership.get();
  const live = ownership.onAir[item.id];
  if (!live || live.cueId !== cue.id || !changesEndingOnAir(ability, item)) return null;
  // The rundown as it will be once the new ending is saved: Play next walks it from this cue.
  const cues = intent.rundown.cues.map((c) => (c.id === cue.id ? cue : c));
  if (throughFolderOf(cue, cues, items, folders)) return null;
  const at = slotAddress(live.slot);
  const timing = store.timing.get()[at];
  if (timing?.completed || timing?.endedAt !== undefined) return { ok: false, note: `${label} has ended, so its new ending applies at the next Take.`, accepted: [] };
  const refused = (why: string): ServerVerbOutcome => ({ ok: false, note: `${label}: the ending on air was not changed, it applies at the next Take: ${why}`, accepted: [] });
  const end = effectiveEnd(cue, item);
  // A clip a Play next run reached reads as Hold, though the run's next file still follows it.
  // A vMix clip is told again: its fade out may be new, or another page may have changed its ending.
  if (live.slot.adapter !== 'vmix' && live.end === end && end !== 'next' && !ownership.sequences[at]?.next.length) return null;
  const settings = io.loadSettings();
  let members: SequenceMember[] | undefined;
  if (end === 'next') {
    const chain = sequenceMembers(cues, items, cue.id, (i) => slotAddress(slots.itemSlot(settings, i)), folders);
    if (!chain.ok) return refused(`${chain.reason}.`);
    if (live.slot.adapter === 'vmix') {
      // vMix has no file waiting behind the clip on air, so a run starts with a Take (cli/src/playout/
      // vmixPlayers.ts refuses the change). One already playing these same clips is left as it is.
      const running = ownership.sequences[at]?.next ?? [];
      const asked = chain.members.slice(1);
      return running.length === asked.length && running.every((entry, i) => entry.cueId === asked[i].cue.id) ? null : refused('vMix starts Play next with a Take.');
    }
    const blocked = followerBlocker(chain.members, ability);
    if (blocked) return refused(blocked);
    members = chain.members;
  }
  const action = endingAction(cue, item, live.slot, members);
  if (!action) return null;
  const result = await io.act(settings, action);
  if (result.uncertain || result.unknownAction) return { ok: false, note: `${label}: the new ending was sent but not confirmed: ${result.detail}`, accepted: [], uncertain: true, sentTo: live.slot };
  if (result.state !== 'ok') {
    // The Bridge ends a vMix run on any ending it is sent, one it then refuses too (cli/src/playout/
    // adapters/vmix.ts). `config`: this page sent nothing.
    if (live.slot.adapter === 'vmix' && result.state !== 'config' && ownership.sequences[at]?.next.length) {
      io.wake();
      return { ok: false, note: `${label}: the ending on air was not changed, and Play next may have stopped: ${result.detail}`, accepted: [] };
    }
    return refused(result.detail);
  }
  // A warning means a line after the first did not go. Loop's first line turns the loop on, so the
  // clip loops; every other ending's last line turns it off, so the clip still loops.
  const kept = !result.warning || end === 'loop';
  store.apply((parts) =>
    applyEnding(parts, {
      itemId: item.id,
      slot: live.slot,
      end,
      ...(action.then ? { then: action.then } : {}),
      kept,
      ...(result.generation !== undefined ? { generation: result.generation } : {}),
      ...(result.session ? { session: result.session } : {}),
      ...(result.sent ? { sent: result.sent } : {}),
      now: io.now(),
    }),
  );
  io.wake();
  if (result.warning) return { ok: true, note: `${label}: ${result.warning}`, accepted: [] };
  const words = end === 'next' ? `then plays ${members![1].cue.label || members![1].item.name}` : end === 'loop' ? 'loops until Out' : end === 'clear' ? 'clears at its end' : 'holds its last frame at its end';
  return { ok: true, note: `✓ ${label} ${words}`, accepted: [] };
}
