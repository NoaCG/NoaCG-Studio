// ON AIR FOLLOWS OBS (docs/work-specs/bridge-obs-adapter/spec.md AC-5; issue #3194): what one reading
// of an OBS scene does to the rundown's OBS cues. The CasparCG and vMix folds are in ./serverState.ts;
// OBS needs its own because hiding a source clears nothing. The page behind it keeps the graphic the
// Take left there, so showing the source again puts the same graphic back on screen.
//
// THE RULES
// - A cue is up while OBS shows its source with the page it was taken on. Hidden, removed, on another
//   page, with its scene gone or OBS closed, it leaves ON AIR.
// - Shown again on that page, with no Take, Out or Clear on the source since, it is ON AIR again. The
//   Bridge forgets a take once it reads it hidden, so the page remembers it (`ServerOwnership.obsHidden`),
//   and All out still stops it there, or it would come back after the panic control.
// - A take this Bridge names for a cue of this rundown is that cue, as after a reload of the page.
// - A Take OBS never confirmed has no instance to match: it stands while its source is shown, until
//   the source's generation moves.
// - A Bridge started since has forgotten the take and counts from zero. The first reading from it is
//   where the count starts again, and an action it counts after that ends the take. The Bridge counts a
//   refused action too: this page's own starts the count again (`obsRefused`), and one refused in
//   another browser reads as the end of the take.
// - A reading from before the last action on a source says nothing about it, and neither does one that
//   failed for any other reason: the last known state stands.
// - A cue up in a scene that is not on program is `offProgram`: its row says so instead of ON AIR, and
//   Out still reaches it. OBS reports a scene nested in the program scene as not on program too.
//
// Plain functions over plain data; ./bridgeWatch.ts runs the poll.

import type { PlayoutItem, ShowCue } from '../model/shows';
import type { ObsSlot, ObsSlotState, ObsStateReply } from './playoutProtocol';
import type { ServerLive, ServerOnAir } from './serverPlayout';
import { withoutItem, withTaken } from './serverPlayout.ts';
import { settle, type AcceptedGeneration, type ObsHidden, type ServerOwnership, type ServerParts } from './serverState.ts';
import { slotAddress } from './playoutSlots.ts';
import { isServerCue } from '../model/controlCue.ts';

/** What the page asked a scene for: its reading, or that it is `gone`, with OBS closed or no scene
 *  by that name in it. */
export type ObsSceneAnswer = Pick<ObsStateReply, 'scene' | 'session' | 'slots' | 'onProgram'> | { scene: string; gone: true };

const liveAt = (onAir: ServerOnAir, address: string) =>
  Object.entries(onAir).find(([, l]) => l.slot.adapter === 'obs' && slotAddress(l.slot) === address);

const obsSlots = (own: Pick<ServerOwnership, 'onAir' | 'obsHidden'>): ObsSlot[] =>
  [...Object.values(own.onAir), ...Object.values(own.obsHidden ?? {}).map((h) => h.live)].map((l) => l.slot).filter((s): s is ObsSlot => s.adapter === 'obs');

/** The scenes worth reading: each OBS cue's, and wherever one is up or was hidden. */
export function obsScenes(cues: readonly ShowCue[], items: readonly PlayoutItem[], own: Pick<ServerOwnership, 'onAir' | 'obsHidden'>): string[] {
  const cued = new Set(cues.filter((c) => isServerCue(c)).map((c) => c.sourceId));
  const scenes = new Set<string>();
  for (const i of items) if (i.adapter === 'obs' && i.obs?.scene && cued.has(i.id)) scenes.add(i.obs.scene);
  for (const slot of obsSlots(own)) scenes.add(slot.scene);
  return [...scenes];
}

/** The hidden cues All out still has to stop: not one whose scene is gone, which nothing reaches. */
export function hiddenObsCues(own: Pick<ServerOwnership, 'obsHidden'>, cues: readonly ShowCue[]): ShowCue[] {
  const ids = new Set(Object.values(own.obsHidden ?? {}).filter((h) => !h.gone).map((h) => h.live.cueId));
  return cues.filter((c) => ids.has(c.id));
}

/** Whether a source OBS shows without naming a take of this rundown still shows this one. `accepted`
 *  is the source's generation as of that take, in the reading's own session. */
function stillShows(row: ObsSlotState, live: ServerLive, accepted: AcceptedGeneration | undefined): boolean {
  if (live.page !== undefined && live.page !== row.page) return false;
  // The same take, whose cue has left the rundown since.
  if (row.instance) return row.instance === live.instance;
  return row.generation === accepted?.generation;
}

/** An action of this page's on an OBS source that was refused or never confirmed: whatever was there
 *  stands, and the next reading says which generation it now has. */
export function obsRefused(parts: ServerParts, slot: ObsSlot): ServerParts {
  const { [slotAddress(slot)]: _was, ...generations } = parts.ownership.generations;
  return { ...parts, ownership: settle(parts.ownership, { ...parts.ownership, generations }) };
}

/** One scene's answer, folded in. `asked` is what was up when the reading went out: a source whose cue
 *  has changed since is left for the next reading. */
export function applyObsScene(
  parts: ServerParts,
  answer: ObsSceneAnswer,
  ctx: { cues: readonly ShowCue[]; items: readonly PlayoutItem[]; now: number; asked: ServerOnAir },
): ServerParts {
  const { ownership } = parts;
  const { scene } = answer;
  let onAir: ServerOnAir = ownership.onAir;
  const generations: Record<string, AcceptedGeneration> = { ...ownership.generations };
  const hidden: Record<string, ObsHidden> = { ...ownership.obsHidden };
  const timing = { ...parts.timing };
  const session = 'gone' in answer ? undefined : answer.session;
  const rows = new Map('gone' in answer ? [] : answer.slots.map((s) => [s.source, s] as const));
  const sources = new Set([...rows.keys(), ...obsSlots(ownership).filter((s) => s.scene === scene).map((s) => s.source)]);

  for (const source of sources) {
    const slot: ObsSlot = { adapter: 'obs', scene, source };
    const address = slotAddress(slot);
    const mine = liveAt(ownership.onAir, address);
    if (mine?.[1] !== liveAt(ctx.asked, address)?.[1]) continue;
    const row = rows.get(source);
    let accepted: AcceptedGeneration | undefined = generations[address];
    if (row && accepted?.session === session && row.generation < accepted.generation) continue;
    const was: ObsHidden | undefined = mine ? { itemId: mine[0], live: mine[1] } : hidden[address];
    if (row && was && session !== undefined && accepted?.session !== session) {
      accepted = { generation: row.generation, session };
      generations[address] = accepted;
    }
    const drop = () => {
      if (mine) onAir = withoutItem(onAir, mine[0]);
      delete timing[address];
    };

    if (!row?.shown || session === undefined) {
      if (!was) continue;
      const { gone: _gone, ...rest } = was;
      hidden[address] = session === undefined ? { ...rest, gone: true } : rest;
      drop();
      continue;
    }

    // The first reading after a Take OBS never confirmed says which generation that Take is.
    const sent = !!mine && !mine[1].instance;
    if (sent && mine[1].page === undefined) {
      onAir = { ...onAir, [mine[0]]: { ...mine[1], page: row.page } };
      generations[address] = { generation: row.generation, session };
      continue;
    }
    if (sent && row.page === mine[1].page && accepted?.session === session && row.generation === accepted.generation) continue;

    delete hidden[address];
    const cue = row.instance?.startsWith(`${session}.`) && row.cueId ? ctx.cues.find((c) => c.id === row.cueId) : undefined;
    const item = isServerCue(cue) ? ctx.items.find((i) => i.id === cue.sourceId && i.adapter === 'obs') : undefined;
    if (cue && item) {
      const known = mine?.[1].instance === row.instance && mine?.[1].cueId === cue.id;
      if (!known || mine![1].page !== row.page) {
        onAir = withTaken(onAir, item.id, cue.id, slot, { instance: row.instance, takenAt: ctx.now, ...(known ? mine![1] : {}), page: row.page });
      }
      generations[address] = { generation: row.generation, session };
    } else if (was && stillShows(row, was.live, accepted)) {
      // Back on screen, unless its cue has left the rundown: nothing on the page could take it off.
      const cued = mine || ctx.cues.some((c) => c.id === was.live.cueId && c.sourceId === was.itemId);
      if (cued && (!mine || was.live.page === undefined)) onAir = { ...onAir, [was.itemId]: { ...was.live, page: row.page } };
    } else drop();
  }
  if (!('gone' in answer)) {
    for (const [id, { offProgram, ...live }] of Object.entries(onAir)) {
      if (live.slot.adapter !== 'obs' || live.slot.scene !== scene || !offProgram === answer.onProgram) continue;
      onAir = { ...onAir, [id]: answer.onProgram ? live : { ...live, offProgram: true } };
    }
  }
  return { ownership: settle(ownership, { ...ownership, onAir, generations, obsHidden: hidden }), timing };
}
