// THE OGRAF VERBS: Take, Update, Next and Out of one cue, and All out's clears, each through NoaCG
// Bridge to the studio's OGraf server and folded into the page's state (./ografTally.ts). Beside
// ./serverVerbs.ts rather than through it: these answer with steps, with "cleared" and "loaded", and
// go to the server a cue was taken on. Nothing here is ever sent a second time by itself. The Bridge
// call, the settings, the clock and the draft come in through `io` (scripts/ograf-cues.test.mjs).

import type { PlayoutItem, ShowCue } from '../model/shows';
import type { PlayoutResult, PlayoutSettings } from './playoutLink';
import type { OgrafSlot, PlayoutAction, Slot } from './playoutProtocol';
import type { ServerVerb, ServerVerbOutcome } from './serverPlayout';
import type { ServerPlayoutStore } from './serverPlayoutStore';
import type { TypedSend } from '../model/ografTyped';
import { OGRAF_LOST, OGRAF_NO_PLACE, OGRAF_NOT_SET_UP, ografClears, ografCueIdentity, ografNextMoves, ografPlaceLabel, ografSlotOf, wholeOgrafSlot } from './ografCues.ts';
import { ografAnswered, ografLeft, ografPressed, type OgrafPress } from './ografTally.ts';
import { namedOnce } from './liveControls.ts';
import { notConfirmed } from './serverPlayout.ts';
import { slotAddress } from './playoutSlots.ts';

type Store = Pick<ServerPlayoutStore, 'ownership' | 'apply'>;

/** An action on an OGraf place. `expectedInstance`: the take it is meant for; a Bridge that holds
 *  another there answers not found, so one cue's press never reaches another's graphic. */
export type OgrafAction = Extract<PlayoutAction, { verb: 'take' | 'update' | 'out' | 'clear' } | { verb: 'next' | 'pause' | 'resume' }> & { verb: OgrafPress['verb']; slot: OgrafSlot; expectedInstance?: string };

export interface OgrafVerbIo {
  /** One action to `server`, once, unless `stopped` names a reason not to when it is about to go
   *  (control/playoutLink.ts `actOgraf`). */
  act: (settings: PlayoutSettings, server: string, action: OgrafAction, stopped: () => string | null) => Promise<PlayoutResult>;
  /** Whether the page that made the press is still there. */
  alive: () => boolean;
  loadSettings: () => PlayoutSettings;
  now: () => number;
  /** Read the places at once. */
  wake: () => void;
  /** Save the typed draft, after the verb is answered and never awaited by it. */
  flush: () => Promise<unknown>;
  /** The cue's typed values as saved now, validated whole (./ografCues.ts `ografDataOf`). */
  dataOf: (cue: ShowCue, item: PlayoutItem) => TypedSend;
}

export interface OgrafVerbIntent {
  showId: string;
  cue: ShowCue;
  item: PlayoutItem;
  verb: ServerVerb;
  label: string;
  /** A Take's refusal (./takeBlockers.ts), asked at the press. */
  blocked: string | null;
  /** Where an Out goes when the page knows nothing of the cue up: a Take that may still land. */
  at?: Slot;
}

/** All outs pressed on each page's state. A Take, an Update or a Next that has not gone yet when one is
 *  pressed never goes: each could put a graphic on air after it. */
const allOuts = new WeakMap<object, number>();
const allOutsOf = (store: Store) => allOuts.get(store) ?? 0;

/** The Takes not answered yet on each page's state, by place and press. */
const unanswered = new WeakMap<object, Map<string, Promise<unknown>>>();
const takeKey = (slot: OgrafSlot, press: number) => `${press} ${slotAddress(slot)}`;

const NEVER_LEFT = 'its Take was stopped before it was sent.';

/** One action, counted on its place from before it goes until its answer is folded in. */
async function send(store: Store, io: Pick<OgrafVerbIo, 'act' | 'now'>, settings: PlayoutSettings, server: string, action: OgrafAction, of: Pick<OgrafPress, 'cueId' | 'item'> = {}, stopped: () => string | null = () => null): Promise<PlayoutResult> {
  let press = 0;
  store.apply((parts) => {
    const pressed = ografPressed(parts, server, action.slot, action.verb, action.verb === 'take' && of.item ? { item: of.item.id, ...(of.cueId ? { cue: of.cueId } : {}) } : undefined);
    press = pressed.press;
    return pressed.parts;
  });
  // Each action asks the Bridge if it is there before it goes, so a later press can get there first. A
  // Take, an Update or a Next that went after a newer Take or Out would put the wrong graphic on air,
  // and an Out that went after a newer Take would take that one off. An Out that names its instance
  // always goes: the Bridge refuses it once another take is there, and the newer Take may never happen.
  const overtaken = () => {
    const place = store.ownership.get().ograf?.[slotAddress(action.slot)];
    const newest = Math.max(place?.lastTake ?? 0, action.verb === 'out' || action.verb === 'clear' ? 0 : place?.lastOff ?? 0);
    const names = action.verb === 'out' && 'expectedInstance' in action && !!action.expectedInstance;
    return action.verb !== 'clear' && !names && newest > press ? 'a newer press on this place replaced it.' : null;
  };
  let answered!: () => void;
  const waits = unanswered.get(store) ?? new Map<string, Promise<unknown>>();
  unanswered.set(store, waits);
  if (action.verb === 'take') waits.set(takeKey(action.slot, press), new Promise<void>((resolve) => { answered = resolve; }));
  let result: PlayoutResult;
  try {
    result = await io.act(settings, server, action, () => {
      const why = stopped() ?? overtaken();
      if (!why && action.verb === 'take') store.apply((parts) => ografLeft(parts, server, action.slot, press));
      return why;
    });
  } catch {
    result = { state: 'bridge', detail: 'NoaCG Bridge gave no clear answer.', uncertain: true };
  }
  store.apply((parts) => ografAnswered(parts, { verb: action.verb, server, slot: action.slot, press, now: io.now(), ...of }, result));
  if (action.verb === 'take') {
    waits.delete(takeKey(action.slot, press));
    answered();
  }
  return result;
}

/** ONE VERB OF AN OGRAF CUE. */
export async function runOgrafVerb(store: Store, io: OgrafVerbIo, intent: OgrafVerbIntent): Promise<ServerVerbOutcome> {
  const refused = (why: string): ServerVerbOutcome => ({ ok: false, note: `${intent.label} was not sent: ${why}`, accepted: [] });
  if (intent.verb === 'take' && intent.blocked) return refused(intent.blocked);
  try {
    return await sendVerb(store, io, intent, refused);
  } finally {
    void io.flush().catch(() => undefined);
    io.wake();
  }
}

async function sendVerb(store: Store, io: OgrafVerbIo, intent: OgrafVerbIntent, refused: (why: string) => ServerVerbOutcome): Promise<ServerVerbOutcome> {
  const { cue, item, verb, label } = intent;
  const pressedAt = allOutsOf(store);
  const stopped = () => (!io.alive() ? 'this page has closed.' : verb !== 'out' && allOutsOf(store) !== pressedAt ? 'All out was pressed after it.' : null);
  const settings = io.loadSettings();
  const live = store.ownership.get().onAir[item.id];
  const up = live?.ograf && live.slot.adapter === 'ograf' ? { ...live, slot: live.slot, ograf: live.ograf } : undefined;
  const at = intent.at?.adapter === 'ograf' ? intent.at : null;
  const slot = verb === 'take' ? ografSlotOf(item) : up?.slot ?? at ?? ografSlotOf(item);
  const server = verb === 'take' ? settings.ograf?.baseUrl : up?.ograf.server ?? settings.ograf?.baseUrl;
  if (!slot || !wholeOgrafSlot(slot)) return refused(OGRAF_NO_PLACE);
  if (!server) return refused(OGRAF_NOT_SET_UP);
  const itemRef = { kind: 'template', name: item.name } as const;
  const of = { cueId: cue.id, item };
  const known = up?.instance ?? up?.ograf.lost;
  const expected = known ? { expectedInstance: known } : {};

  let action: OgrafAction;
  if (verb === 'take' || verb === 'update') {
    if (verb === 'update' && !up?.instance) return refused(up?.ograf.state === 'unconfirmed' ? 'the last press was not confirmed. Take it again.' : OGRAF_LOST);
    const data = io.dataOf(cue, item);
    if (data.status === 'refused') return refused(data.reason);
    const values = data.status === 'ok' ? { ...data.typed.values } : {};
    if (verb === 'update') action = { verb, slot, data: values, ...expected };
    else {
      // The cue is up somewhere else, which a change in another tab can do: that copy goes first.
      if (up && (slotAddress(up.slot) !== slotAddress(slot) || up.ograf.server !== server)) {
        const off = await send(store, io, settings, up.ograf.server, { verb: 'out', slot: up.slot, item: itemRef, ...expected }, of, stopped);
        if (off.state !== 'ok') return { ok: false, note: notConfirmed(label, off, off.detail), accepted: [] };
      }
      const cueId = ografCueIdentity(intent.showId, cue.id, item.id);
      action = { verb, slot, item: itemRef, data: values, ...(cueId ? { cueId } : {}) };
    }
  } else if (verb === 'next') {
    if (!ografNextMoves(up, item)) return refused(up?.instance ? 'this graphic has no next step.' : OGRAF_LOST);
    action = { verb, slot, item: itemRef, ...expected };
  } else if (verb === 'out') {
    // A Take of this cue still on its way brings an instance no one can name yet, and the Bridge runs
    // this Out after it. An Out of anything else, another cue of the graphic too, must not stop what
    // that Take puts up.
    const place = store.ownership.get().ograf?.[slotAddress(slot)];
    const taking = place?.taking;
    const own = taking?.item === item.id && (taking.cue ?? cue.id) === cue.id;
    if (taking && !own && (!known || up?.cueId !== cue.id)) return refused('another graphic is on its way to this place.');
    // One that has not gone yet never goes, since this Out is newer: what is up is all there is to take
    // off, and nothing is when that is another cue's.
    const waits = own && (place?.leftTake ?? 0) < taking.press;
    if (waits && up?.cueId !== cue.id) {
      await send(store, io, settings, server, { verb, slot, item: itemRef }, of, () => NEVER_LEFT);
      return { ok: true, note: `✓ ${label}: ${NEVER_LEFT}`, accepted: [] };
    }
    // Sent, over another cue that is up: this Out could name neither, and behind a refused Take it would take
    // that one off. It waits for the answer, then takes off what that Take put up. A Take pressed here
    // meanwhile is newer than this Out: once it went on it stays, and only behind a refused one does this go.
    const other = Object.values(store.ownership.get().onAir).some((l) => slotAddress(l.slot) === slotAddress(slot) && l.cueId !== cue.id);
    if (own && !waits && other) {
      const here = () => store.ownership.get().ograf?.[slotAddress(slot)];
      for (let press = taking.press, last = 0; press > last; last = press, press = Math.max(press, here()?.lastTake ?? 0)) {
        await unanswered.get(store)?.get(takeKey(slot, press));
      }
      if ((here()?.wentTake ?? 0) > taking.press) return { ok: true, note: `✓ ${label}: a newer Take took its place.`, accepted: [] };
      return store.ownership.get().onAir[item.id]?.cueId === cue.id ? sendVerb(store, io, intent, refused) : { ok: true, note: `✓ ${label}: its Take did not go on.`, accepted: [] };
    }
    action = { verb, slot, item: itemRef, ...(own && !waits ? {} : expected) };
  } else {
    return refused('this control is for clips.');
  }

  const result = await send(store, io, settings, server, action, of, stopped);
  const name = namedOnce(label, cue.label);
  if (result.state === 'ok') {
    const where = ografPlaceLabel(item);
    return { ok: true, note: result.warning ? `${name} is on ${where}, but ${result.warning}` : `✓ ${name} on ${where}`, accepted: [] };
  }
  if ((verb === 'update' || verb === 'next') && result.ograf?.notFound) return { ok: false, note: `${label} was not sent: ${OGRAF_LOST}`, accepted: [] };
  if (result.ograf?.loaded) return { ok: false, note: `${name} is loaded and may be on air: ${result.detail}`, accepted: [], uncertain: true, sentTo: slot };
  return { ok: false, note: notConfirmed(label, result, result.detail), accepted: [], ...(result.uncertain ? { uncertain: true as const, sentTo: slot } : {}) };
}

/**
 * ALL OUT ON THE OGRAF SERVER: every place `ografClears` names, all at once, since one clear may take
 * 7 s and nothing else may wait for it. Answers each place that did not clear, in words.
 */
export async function clearOgraf(store: Store, io: Pick<OgrafVerbIo, 'act' | 'loadSettings' | 'now' | 'wake'>, items: readonly PlayoutItem[]): Promise<string[]> {
  allOuts.set(store, allOutsOf(store) + 1);
  const settings = io.loadSettings();
  const clears = ografClears(store.ownership.get(), items, settings.ograf?.baseUrl, io.now());
  if (!clears.length) return [];
  const failed = await Promise.all(clears.map(async ({ server, slot }) => {
    const item = items.find((i) => {
      const own = ografSlotOf(i);
      return !!own && slotAddress(own) === slotAddress(slot);
    });
    const result = await send(store, io, settings, server, { verb: 'clear', slot });
    return result.state === 'ok' ? null : `${item ? ografPlaceLabel(item) : slotAddress(slot)} did not clear: ${result.detail}`;
  }));
  io.wake();
  return failed.filter((note): note is string => !!note);
}
