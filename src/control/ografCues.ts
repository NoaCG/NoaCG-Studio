// OGRAF CUES (docs/work-specs/bridge-ograf-cues/spec.md): a graphic on the studio's OGraf server, cued
// in the rundown beside CasparCG, vMix or OBS. This file holds what is read at a press or a render:
// why a Take may not go, what a cue's state allows, what All out clears, and when the place or the
// server may change. ./ografTally.ts folds what a press and a reading say into the page's state, and
// ./ografVerbs.ts sends. Plain functions over plain data, run in Node (scripts/ograf-cues.test.mjs).

import type { PlayoutItem, ShowCue } from '../model/shows';
import type { PlayoutSettings } from './playoutLink';
import type { OgrafSlot } from './playoutProtocol';
import type { ServerLive } from './serverPlayout';
import type { ServerOwnership } from './serverState';
import { isServerCue } from '../model/controlCue.ts';
import { completePlace, isOgrafItem, ografDeclared, ografPlaceName, ografPlaceOf, ografStartValues, ografStepCount } from '../model/ografItem.ts';
import { typedForSend, type TypedSend } from '../model/ografTyped.ts';
import { typedLabel } from './ografForm.ts';
import { slotAddress } from './playoutSlots.ts';

export const OGRAF_NOT_SET_UP = 'Connect an OGraf server in Settings > Playout to take this cue.';
export const OGRAF_NO_PLACE = 'Choose where this plays.';
export const OGRAF_LOST = 'This graphic is no longer on the server.';

/**
 * How an OGraf cue is up, beside `ServerLive`'s own cue, slot and instance.
 *   air          the server accepted the Take and its graphic is still there
 *   taken        the same for a graphic with no steps, which leaves by itself and never says when
 *   loaded       loaded, may be on air: its play failed, or the Bridge has forgotten the take
 *   unconfirmed  a press had no clear answer, so it may or may not have happened
 */
export interface OgrafLive {
  state: 'air' | 'taken' | 'loaded' | 'unconfirmed';
  /** The server it went to, so Out goes there whatever the settings say now. */
  server: string;
  /** Its step, from 0. Absent when the server names none. */
  step?: number;
  /** The Bridge session that holds `instance`. */
  session?: string;
  /** Its graphic's id: the graphic is still known by it once the item has left the rundown. */
  graphic?: string;
  /** The instance a restarted Bridge no longer knows. An Out names it, so it never reaches a graphic
   *  another browser has taken there since. */
  lost?: string;
  /** Other cues of the same graphic that may be the one up: the one an unanswered Take was to
   *  replace, or every one when nothing says which. */
  also?: readonly string[];
}

/** What the page knows of one place on an OGraf server besides the cue up on it. */
export interface OgrafPlaceState {
  server: string;
  slot: OgrafSlot;
  /** Presses sent here since the page loaded, how many are still out, and the newest one answered:
   *  a reading asked for before the last of them says nothing, nor does a late older answer. */
  presses: number;
  out: number;
  answered: number;
  /** A Take or a clear had no clear answer, and until this time (ms) it may still happen here. */
  unsureUntil?: number;
  /** Graphics that left this place with no press, and may come back with its renderer until this time (ms). */
  lost?: { until: number; graphics: string[] };
  /** The newest Take, and the newest Out or clear, by their press. One pressed before them that has not
   *  gone yet never goes (./ografVerbs.ts). */
  lastTake?: number;
  lastOff?: number;
  /** The Take last pressed here, while it is unanswered: its press, its cue and its item. */
  taking?: { press: number; item: string; cue?: string };
  /** The newest Take that went to the Bridge, by its press: an Out pressed after it runs behind it. */
  leftTake?: number;
  /** The newest Take that changed something here, by its press: accepted, or it may have been. */
  wentTake?: number;
  /** The last reading found a graphic of this production here that no cue of the rundown can be named
   *  for: its graphic's id, or '' when the server names none. */
  holds?: string;
  /** Another production's take the last reading found here, or '' for none. */
  foreign?: string;
  /** A graphic taken off here that the server still lists as loaded, and its instance once a reading
   *  has named it. It is not back on air until it is taken again. */
  off?: { graphic: string; at?: string };
  /** Whether the last reading of this place could be made; absent before the first. */
  read?: boolean;
}

/** By slot address. */
export type OgrafPlaces = Readonly<Record<string, OgrafPlaceState>>;

/** A paired Bridge and an OGraf server's address. */
export function ografSetUp(settings: Pick<PlayoutSettings, 'agentUrl' | 'agentToken' | 'ograf'>): boolean {
  return Boolean(settings.agentUrl.trim() && settings.agentToken.trim()) && !!settings.ograf?.baseUrl;
}

/** Where the item plays, or null while no whole place is chosen. */
export function ografSlotOf(item: PlayoutItem | null | undefined): OgrafSlot | null {
  const place = ografPlaceOf(item);
  return place && { adapter: 'ograf', ...place };
}

/** Never sent without one: the standard reads an empty target as everything on the renderer. */
export const wholeOgrafSlot = (slot: OgrafSlot): boolean => completePlace(slot);

/** Why an OGraf cue cannot be taken as the studio and the production stand, or null. */
export function ografOffRefusal(item: PlayoutItem | null | undefined, setUp: boolean): string | null {
  if (!isOgrafItem(item)) return 'This graphic was removed. Add it again.';
  if (!setUp) return OGRAF_NOT_SET_UP;
  return ografPlaceOf(item) ? null : OGRAF_NO_PLACE;
}

/** The typed values a Take or an Update carries, validated whole against the graphic's manifest. A cue
 *  with none of its own carries the manifest's defaults. */
export function ografDataOf(cue: Pick<ShowCue, 'typed'>, item: PlayoutItem): TypedSend {
  const declared = ografDeclared(item);
  const send = typedForSend(cue.typed === undefined ? { typed: ografStartValues(item) ?? undefined } : cue, declared);
  if (send.status !== 'refused' || declared.status !== 'ok') return send;
  // The field as its form names it: a manifest's key is not on screen.
  const named = declared.fields?.properties?.find((p) => p.node.title && /^[.[:]/.test(send.reason.slice(p.key.length)) && send.reason.startsWith(p.key));
  return named ? { ...send, reason: typedLabel(named.node, named.key) + send.reason.slice(named.key.length) } : send;
}

/** Why the cue's data does not fit its graphic, or null. */
export function ografDataRefusal(cue: Pick<ShowCue, 'typed'>, item: PlayoutItem | null | undefined): string | null {
  if (!isOgrafItem(item)) return null;
  const data = ografDataOf(cue, item);
  return data.status === 'refused' ? data.reason : null;
}

const IDENTITY = 'ograf:';

/** What the Bridge keeps with a Take: this production, the cue and its item, so a reading names the
 *  cue again after a reload and never another production's. Absent when it would be too long. */
export function ografCueIdentity(showId: string, cueId: string, itemId: string): string | undefined {
  const id = IDENTITY + JSON.stringify([showId, cueId, itemId]);
  return id.length <= 200 ? id : undefined;
}

export function readOgrafIdentity(cueId: string | undefined, showId: string): { cueId: string; itemId: string } | null {
  if (!cueId?.startsWith(IDENTITY)) return null;
  try {
    const [show, cue, item] = JSON.parse(cueId.slice(IDENTITY.length)) as unknown[];
    return show === showId && typeof cue === 'string' && typeof item === 'string' ? { cueId: cue, itemId: item } : null;
  } catch {
    return null;
  }
}

/** The item's place as an operator reads it. */
export const ografPlaceLabel = (item: PlayoutItem): string => ografPlaceName(item) || 'its place';

/** Whether Next can move this cue: up on an instance the Bridge holds, with a step after this one. */
export function ografNextMoves(live: ServerLive | undefined, item: PlayoutItem | null | undefined): boolean {
  const count = ografStepCount(item);
  return !!live?.instance && live.ograf?.state === 'air' && count !== 0 && count !== 1;
}

/** Whether a graphic of `count` steps has ended after a Next from step `from` that answered `step`.
 *  With no step in the answer, only a Next pressed on its last step can have ended it. */
export function ografEnded(count: number, from: number | undefined, answer: { step?: number; ended?: boolean }): boolean {
  if (answer.ended) return true;
  if (count < 1) return false;
  return answer.step !== undefined ? answer.step >= count : from === count - 1;
}

/** An OGraf cue's state in a row's words, or null when it is not up. */
export function ografAirWords(live: ServerLive | undefined, item: PlayoutItem | null | undefined): string | null {
  if (!live?.ograf) return null;
  const { state, step } = live.ograf;
  if (state === 'unconfirmed') return 'Not confirmed';
  if (state === 'loaded') return 'Loaded, may be on air';
  if (state === 'taken') return 'Taken';
  const count = ografStepCount(item);
  if (count === 1) return 'ON AIR';
  if (step === undefined) return 'ON AIR, step unknown';
  return count > 1 ? `Step ${step + 1} of ${count}` : `Step ${step + 1}`;
}

/** Whether an OGraf cue that is up is known to be on air, and not only loaded or not confirmed. */
export const ografSure = (live: ServerLive | undefined): boolean => live?.ograf?.state !== 'loaded' && live?.ograf?.state !== 'unconfirmed';

/** Where a cue that is up was taken, by name: the item's own place, unless it was moved since. */
export function ografUpAt(live: ServerLive, item: PlayoutItem): string {
  const slot = ografSlotOf(item);
  if (slot && slotAddress(slot) === slotAddress(live.slot)) return ografPlaceName(item);
  return live.slot.adapter === 'ograf' ? [live.slot.rendererId, ...Object.values(live.slot.renderTarget).map(String)].join(' · ') : slotAddress(live.slot);
}

const nameOf = (cues: readonly ShowCue[], live: ServerLive) => cues.find((c) => c.id === live.cueId)?.label ?? 'the graphic';

/** A press here is unanswered, or had no clear answer and may still happen. */
const settling = (p: OgrafPlaceState, now: number) => p.out > 0 || (p.unsureUntil ?? 0) > now;
const OGRAF_SETTLING = 'Wait until the last press is settled, or press All out.';

/** Why this item's place may not change now, or null: a cue of it is up, or may be, and Out would then
 *  look for it somewhere else. Without a time, as in a render, a press with no clear answer counts until
 *  a reading settles it. */
export function ografMoveRefusal(own: Pick<ServerOwnership, 'onAir' | 'ograf'>, item: PlayoutItem, cues: readonly ShowCue[], now = 0): string | null {
  const live = own.onAir[item.id];
  if (live) return `Take ${nameOf(cues, live)} off first.`;
  const slot = ografSlotOf(item);
  const place = slot ? own.ograf?.[slotAddress(slot)] : undefined;
  return place && settling(place, now) ? OGRAF_SETTLING : null;
}

/** Why the studio's OGraf server may not change or be removed now, or null. */
export function ografServerRefusal(own: Pick<ServerOwnership, 'onAir' | 'ograf'>, cues: readonly ShowCue[], now = 0): string | null {
  const live = Object.values(own.onAir).find((l) => l.ograf);
  if (live) return `Take ${nameOf(cues, live)} off first.`;
  if (Object.values(own.ograf ?? {}).some((p) => settling(p, now))) return OGRAF_SETTLING;
  return Object.values(own.ograf ?? {}).some((p) => p.holds !== undefined) ? 'Press All out first: a graphic of this production is still on the server.' : null;
}

/** One place All out clears. */
export interface OgrafClear {
  server: string;
  slot: OgrafSlot;
}

const mayHold = (p: OgrafPlaceState, now: number) => settling(p, now) || p.holds !== undefined;

/** Something of this production is, or may be, on an OGraf server: what lights All out. Without a time,
 *  as in a render, an unanswered press counts until a reading settles it. */
export function ografMayBeUp(own: Pick<ServerOwnership, 'onAir' | 'ograf'>, now = 0): boolean {
  return Object.values(own.onAir).some((l) => l.ograf) || Object.values(own.ograf ?? {}).some((p) => mayHold(p, now));
}

/** A graphic may come back on air by itself, so the places are read as often as while one is up. */
export const ografMayReturn = (own: Pick<ServerOwnership, 'ograf'>, now: number): boolean =>
  Object.values(own.ograf ?? {}).some((p) => (p.lost?.until ?? 0) > now);

/** Whether All out is offered: something may be up, or a place of this rundown could not be read, which
 *  All out then clears. */
export function ografAllOutOffered(own: Pick<ServerOwnership, 'onAir' | 'ograf'>, items: readonly PlayoutItem[]): boolean {
  return ografMayBeUp(own) || items.some((item) => {
    const slot = ografSlotOf(item);
    return !!slot && own.ograf?.[slotAddress(slot)]?.read === false;
  });
}

/**
 * THE PLACES ALL OUT CLEARS, each once: where this rundown has a cue up or not confirmed, where a
 * press is still out, and where a reading found one of its graphics. A place of the rundown that could
 * not be read counts too, since nothing says it is empty. No other place on the server is named.
 */
export function ografClears(own: Pick<ServerOwnership, 'onAir' | 'ograf'>, items: readonly PlayoutItem[], server: string | undefined, now: number): OgrafClear[] {
  const found = new Map<string, OgrafClear>();
  const add = (at: string, slot: OgrafSlot) => {
    if (wholeOgrafSlot(slot)) found.set(JSON.stringify([at, slotAddress(slot)]), { server: at, slot });
  };
  for (const live of Object.values(own.onAir)) if (live.ograf && live.slot.adapter === 'ograf') add(live.ograf.server, live.slot);
  for (const place of Object.values(own.ograf ?? {})) if (mayHold(place, now)) add(place.server, place.slot);
  if (server) {
    for (const item of items) {
      const slot = ografSlotOf(item);
      const place = slot ? own.ograf?.[slotAddress(slot)] : undefined;
      if (slot && !(place?.read && place.server === server)) add(server, slot);
    }
  }
  return [...found.values()];
}

/** The places one round of readings asks about: every item's, and every other this page tracks. A press
 *  with no clear answer, and a lost graphic, keep their place here past their time, because only a reading
 *  takes them away. */
export function ografPlacesToRead(own: Pick<ServerOwnership, 'onAir' | 'ograf'>, items: readonly PlayoutItem[], server: string | undefined): OgrafClear[] {
  const found = new Map<string, OgrafClear>();
  const add = (at: string, slot: OgrafSlot) => found.set(JSON.stringify([at, slotAddress(slot)]), { server: at, slot });
  for (const item of items) {
    const slot = ografSlotOf(item);
    if (slot && server) add(server, slot);
  }
  for (const live of Object.values(own.onAir)) if (live.ograf && live.slot.adapter === 'ograf') add(live.ograf.server, live.slot);
  for (const place of Object.values(own.ograf ?? {})) if (mayHold(place, 0) || place.lost) add(place.server, place.slot);
  return [...found.values()];
}

const ownAnswer = (item: Pick<PlayoutItem, 'adapter'> | null | undefined) => item?.adapter === 'obs' || item?.adapter === 'ograf';

/** A server cue on OBS or an OGraf server: its own send says whether it can go, and the CasparCG or
 *  vMix server's status does not hold it. */
export function answersForItself(cue: ShowCue, itemOf: (cue: ShowCue) => Pick<PlayoutItem, 'adapter'> | null | undefined): boolean {
  return isServerCue(cue) && ownAnswer(itemOf(cue));
}

/** Every server cue of a selection answers for itself, and there is one. */
export function allAnswerForThemselves(cues: readonly ShowCue[], itemOf: (cue: ShowCue) => Pick<PlayoutItem, 'adapter'> | null | undefined): boolean {
  const server = cues.filter((c) => isServerCue(c));
  return server.length > 0 && server.every((c) => answersForItself(c, itemOf));
}
