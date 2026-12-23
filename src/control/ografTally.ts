// ON AIR FOLLOWS THE OGRAF SERVER (docs/work-specs/bridge-ograf-cues/spec.md, "What is on air"): what
// a press and a reading do to the rundown's OGraf cues.
//
// THE RULES
// - A press counts on its place when it goes out and when it is answered. A reading asked for before
//   the last of those says nothing about that place, and neither does an answer older than another
//   that has already come.
// - A refused press changes nothing, unless the Bridge says it had already cleared the place.
// - A press with no clear answer leaves both what it was to put up and what it was to replace as
//   "Not confirmed". The next reading settles it.
// - What the Bridge says it took for a cue of this production is that cue, as after a reload. When the
//   Bridge has forgotten, the graphic's own id on the place says it is loaded and may be on air.
// - An empty place, or one with another controller's graphic, has nothing of this production on it.
// - A place that could not be read keeps the state the page knew.
// Nothing here sends, and nothing is ever sent because of a reading.
//
// Plain functions over plain data (scripts/ograf-cues.test.mjs).

import type { PlayoutItem, ShowCue } from '../model/shows';
import type { PlayoutResult } from './playoutLink';
import type { OgrafSlot } from './playoutProtocol';
import type { ServerLive } from './serverPlayout';
import type { ServerOwnership, ServerParts } from './serverState';
import { ografEnded, ografSlotOf, readOgrafIdentity, type OgrafLive, type OgrafPlaceState } from './ografCues.ts';
import { ografStepCount, sourceMatches } from '../model/ografItem.ts';
import { settle } from './serverState.ts';
import { slotAddress } from './playoutSlots.ts';

/** A press with no clear answer may still land this long after it: the Bridge gives each of a Take's
 *  requests to the server up to 7 s, and a Take is three of them after its first look. */
export const OGRAF_UNSURE_MS = 30_000;

/** One place as `POST /state` answers for an OGraf server. */
export interface OgrafPlaceRow {
  slot: OgrafSlot;
  /** False when this place could not be read. */
  read: boolean;
  /** Every graphic the server says is loaded here; the server may leave the graphic's id out. */
  graphics?: { graphic?: string; graphicInstanceId?: string }[];
  /** The Bridge's own take, while its graphic is still here, and the cue it was for. */
  instance?: string;
  cueId?: string;
  step?: number;
  ended?: boolean;
  stopped?: boolean;
  /** Its play failed, or a press on it had no clear answer. */
  unconfirmed?: boolean;
}

/** One reading: null rows when the Bridge or the server did not answer. */
export interface OgrafReading {
  server: string;
  slots: readonly OgrafSlot[];
  session?: string;
  places: readonly OgrafPlaceRow[] | null;
}

type Places = Record<string, OgrafPlaceState>;
type OnAir = Record<string, ServerLive>;

const placeOf = (own: ServerOwnership, server: string, slot: OgrafSlot): OgrafPlaceState => {
  const known = own.ograf?.[slotAddress(slot)];
  return known?.server === server ? known : { server, slot, presses: 0, out: 0, answered: 0 };
};

const isUpAt = (live: ServerLive, server: string, address: string) => live.ograf?.server === server && slotAddress(live.slot) === address;

const land = (parts: ServerParts, onAir: ServerOwnership['onAir'], ograf: Places): ServerParts => ({
  ...parts,
  ownership: settle(parts.ownership, { ...parts.ownership, onAir, ograf }),
});

/** A press on its way: its number on this place, handed back with its answer. */
export function ografPressed(parts: ServerParts, server: string, slot: OgrafSlot): { parts: ServerParts; press: number } {
  const own = parts.ownership;
  const place = placeOf(own, server, slot);
  const press = place.presses + 1;
  return { press, parts: land(parts, own.onAir, { ...own.ograf, [slotAddress(slot)]: { ...place, presses: press, out: place.out + 1 } }) };
}

export interface OgrafPress {
  verb: 'take' | 'update' | 'next' | 'out' | 'clear';
  server: string;
  slot: OgrafSlot;
  press: number;
  /** The cue pressed. Absent for a clear, which names a place. */
  cueId?: string;
  item?: PlayoutItem;
  now: number;
}

/** The Bridge says the graphic is not there: for Out and a clear, that is off. */
const isOff = (r: PlayoutResult) => r.state === 'ok' || !!r.ograf?.notFound;

/** WHAT A PRESS CAME TO, folded in. */
export function ografAnswered(parts: ServerParts, p: OgrafPress, r: PlayoutResult): ServerParts {
  const own = parts.ownership;
  const address = slotAddress(p.slot);
  const was = placeOf(own, p.server, p.slot);
  const late = p.press < was.answered;
  const place: OgrafPlaceState = { ...was, out: Math.max(0, was.out - 1), answered: Math.max(was.answered, p.press) };
  const onAir: OnAir = { ...own.onAir };
  const mine = p.item ? onAir[p.item.id] : undefined;
  const mineHere = mine && isUpAt(mine, p.server, address) ? mine : undefined;
  const clearPlace = () => {
    for (const [id, live] of Object.entries(onAir)) if (isUpAt(live, p.server, address)) delete onAir[id];
    delete place.holds;
  };
  const doubt = () => {
    for (const [id, live] of Object.entries(onAir)) {
      if (isUpAt(live, p.server, address)) onAir[id] = { ...live, ograf: { ...live.ograf!, state: 'unconfirmed' } };
    }
  };
  const unsure = () => { place.unsureUntil = p.now + OGRAF_UNSURE_MS; };
  const up = (ograf: Omit<OgrafLive, 'server' | 'session'>) => {
    onAir[p.item!.id] = {
      cueId: p.cueId!, slot: p.slot, takenAt: p.now, ...(r.instance ? { instance: r.instance } : {}),
      ograf: { ...ograf, server: p.server, ...(r.session ? { session: r.session } : {}) },
    };
  };
  const answer = r.ograf ?? {};

  if (!late) {
    if (r.state === 'ok') delete place.unsureUntil;
    if (p.verb === 'take' && p.item && p.cueId) {
      if (r.state === 'ok' || answer.cleared) clearPlace();
      if (r.state === 'ok') {
        const count = ografStepCount(p.item);
        // A graphic with no steps ends by itself, so its Take is said as taken, never as ended.
        if (count === 0) up({ state: 'taken' });
        else if (!answer.ended) up({ state: 'air', ...(answer.step !== undefined ? { step: answer.step } : {}) });
      } else if (answer.loaded) {
        up({ state: 'loaded' });
      } else if (r.uncertain) {
        const also = !answer.cleared && mineHere ? [mineHere.cueId, ...(mineHere.ograf?.also ?? [])].filter((id) => id !== p.cueId) : [];
        doubt();
        up({ state: 'unconfirmed', ...(also.length ? { also: [...new Set(also)] } : {}) });
        unsure();
      }
    } else if (p.verb === 'next' && p.item && mineHere) {
      const count = ografStepCount(p.item);
      const { step: from, ...rest } = mineHere.ograf!;
      if (r.state === 'ok') {
        if (ografEnded(count, from, answer)) delete onAir[p.item.id];
        else onAir[p.item.id] = { ...mineHere, ograf: { ...rest, state: 'air', ...(answer.step !== undefined ? { step: answer.step } : {}) } };
      } else if (r.uncertain) {
        onAir[p.item.id] = { ...mineHere, ograf: { ...rest, state: 'unconfirmed' } };
      }
    } else if (p.verb === 'out' && p.item) {
      if (isOff(r)) {
        if (mineHere) delete onAir[p.item.id];
      } else if (r.uncertain && mineHere) {
        onAir[p.item.id] = { ...mineHere, ograf: { ...mineHere.ograf!, state: 'unconfirmed' } };
      }
    } else if (p.verb === 'clear') {
      if (isOff(r)) clearPlace();
      else if (r.uncertain) {
        doubt();
        unsure();
      }
    }
  }
  return land(parts, onAir, { ...own.ograf, [address]: place });
}

export interface OgrafReadingContext {
  showId: string;
  cues: readonly ShowCue[];
  items: readonly PlayoutItem[];
  now: number;
  /** Each place as it stood when the reading was asked for. */
  asked: ServerOwnership['ograf'];
}

/** ONE READING, folded in place by place. */
export function applyOgrafReading(parts: ServerParts, reading: OgrafReading, ctx: OgrafReadingContext): ServerParts {
  const own = parts.ownership;
  const onAir: OnAir = { ...own.onAir };
  const places: Places = { ...own.ograf };
  const rows = new Map((reading.places ?? []).map((row) => [slotAddress(row.slot), row] as const));
  for (const slot of reading.slots) {
    const address = slotAddress(slot);
    const place = placeOf(own, reading.server, slot);
    const before = ctx.asked?.[address];
    // A press went out or came back since this was asked, or is out still: it is newer.
    if (place.out > 0 || (before?.server === reading.server ? before.presses !== place.presses || before.out > 0 : place.presses > 0)) continue;
    const row = rows.get(address);
    if (!row?.read) {
      places[address] = { ...place, read: false };
      continue;
    }
    places[address] = readPlace(onAir, { ...place, read: true }, address, row, reading, ctx);
  }
  return land(parts, onAir, places);
}

function readPlace(onAir: OnAir, place: OgrafPlaceState, address: string, row: OgrafPlaceRow, reading: OgrafReading, ctx: OgrafReadingContext): OgrafPlaceState {
  const { server, session } = reading;
  const next: OgrafPlaceState = { ...place };
  delete next.holds;
  if ((next.unsureUntil ?? 0) <= ctx.now) delete next.unsureUntil;
  const here = Object.entries(onAir).filter(([, live]) => isUpAt(live, server, address));
  const leave = (keep?: string) => {
    for (const [id] of here) if (id !== keep) delete onAir[id];
  };
  /** The item is up on this place, unless the page has it up on another. */
  const put = (item: PlayoutItem, live: Omit<ServerLive, 'slot' | 'takenAt'>) => {
    const was = onAir[item.id];
    if (was && !isUpAt(was, server, address)) {
      next.holds = true;
      return;
    }
    const same = !!was && was.cueId === live.cueId && was.instance === live.instance;
    onAir[item.id] = { ...live, slot: place.slot, takenAt: same ? was.takenAt : ctx.now };
  };

  if (row.instance) {
    const named = row.stopped || row.ended ? null : readOgrafIdentity(row.cueId, ctx.showId);
    if (!named) {
      leave();
      return next;
    }
    const item = ctx.items.find((i) => i.id === named.itemId);
    const cue = ctx.cues.find((c) => c.id === named.cueId);
    if (!item || !cue || cue.sourceId !== item.id || !sourceMatches(cue, item)) {
      // This production's, and its cue has left the rundown: only All out can end it.
      leave();
      next.holds = true;
      return next;
    }
    leave(item.id);
    const state = row.unconfirmed ? 'loaded' : ografStepCount(item) === 0 ? 'taken' : 'air';
    put(item, {
      cueId: cue.id, instance: row.instance,
      ograf: { state, server, ...(session ? { session } : {}), ...(state === 'air' && row.step !== undefined ? { step: row.step } : {}) },
    });
    return next;
  }

  // The Bridge holds no take here: what is loaded says only which graphic it is.
  const graphics = row.graphics ?? [];
  const ids = new Set(graphics.map((g) => g.graphic));
  const kept = here.filter(([id, live]) => {
    const item = ctx.items.find((i) => i.id === id);
    if (item && ids.has(item.name)) return true;
    // A server that names no graphic, asked by a Bridge that has restarted: it may still be this one.
    return ids.has(undefined) && (!session || live.ograf?.session !== session);
  });
  for (const [id, live] of here) {
    if (!kept.some(([k]) => k === id)) delete onAir[id];
    else {
      const { also } = live.ograf!;
      onAir[id] = { cueId: live.cueId, slot: live.slot, ...(live.takenAt !== undefined ? { takenAt: live.takenAt } : {}), ograf: { state: 'loaded', server, ...(also ? { also } : {}) } };
    }
  }
  if (kept.length) return next;
  // The page never had it up (a reload after the Bridge restarted): the item's cue, or any of them.
  for (const item of ctx.items) {
    if (!ids.has(item.name)) continue;
    const slot = ografSlotOf(item);
    if (!slot || slotAddress(slot) !== address) continue;
    const cues = ctx.cues.filter((c) => c.sourceId === item.id && sourceMatches(c, item)).map((c) => c.id);
    if (!cues.length) next.holds = true;
    else put(item, { cueId: cues[0], ograf: { state: 'loaded', server, ...(cues.length > 1 ? { also: cues.slice(1) } : {}) } });
  }
  return next;
}
