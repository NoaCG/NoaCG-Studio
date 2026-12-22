// ON AIR FOLLOWS OBS (docs/work-specs/bridge-obs-adapter/spec.md AC-5; issue #3194): what one reading
// of an OBS scene does to the rundown's OBS cues. The CasparCG and vMix folds are in ./serverState.ts;
// OBS needs its own because hiding a source clears nothing. The page behind it keeps the graphic the
// Take left there, so showing the source again puts the same graphic back on screen.
//
// THE RULES
// - A cue is up while OBS shows its source with the page it was taken on. Hidden, removed, on another
//   page, or with OBS closed, it leaves ON AIR.
// - Shown again on that page, with no Take, Out or Clear on the source since, it is ON AIR again. The
//   Bridge forgets a take once it reads it hidden, so what was hidden is remembered here (`ObsHidden`).
// - A take this Bridge names for a cue of this rundown is that cue, as after a reload of the page.
// - A Take OBS never confirmed has no instance to match: it stands while its source is shown.
// - A reading from before the last action on a source says nothing about it, and neither does one that
//   failed for any reason but OBS not running: the last known state stands.
//
// Whether the scene is on program is not judged here: a cue taken in a scene OBS has off program reads
// ON AIR, and Out still reaches it.
//
// Plain functions over plain data; ./bridgeWatch.ts runs the poll and keeps the memory.

import type { PlayoutItem, ShowCue } from '../model/shows';
import type { ObsSlot, ObsSlotState, ObsStateReply } from './playoutProtocol';
import type { ServerLive, ServerOnAir } from './serverPlayout';
import { withoutItem, withTaken } from './serverPlayout.ts';
import { settle, type AcceptedGeneration, type ServerParts } from './serverState.ts';
import { slotAddress } from './playoutSlots.ts';
import { isServerCue } from '../model/controlCue.ts';

/** What the page asked a scene for: its reading, or that OBS is not running. */
export type ObsSceneAnswer = Pick<ObsStateReply, 'scene' | 'session' | 'slots'> | { scene: string; closed: true };

/** A cue OBS stopped showing, and the source's generation then: another number since means somebody
 *  acted on the source. */
interface Hidden {
  itemId: string;
  live: ServerLive;
  generation?: number;
}

/** The cues OBS stopped showing, by slot address. */
export type ObsHidden = Map<string, Hidden>;

type Taken = Pick<Hidden, 'live' | 'generation'>;

const liveAt = (onAir: ServerOnAir, address: string) =>
  Object.entries(onAir).find(([, l]) => l.slot.adapter === 'obs' && slotAddress(l.slot) === address);

/** The scenes worth reading: each OBS cue's, and wherever one is up or was hidden. */
export function obsScenes(cues: readonly ShowCue[], items: readonly PlayoutItem[], onAir: ServerOnAir, hidden: ObsHidden): string[] {
  const cued = new Set(cues.filter((c) => isServerCue(c)).map((c) => c.sourceId));
  const scenes = new Set<string>();
  for (const i of items) if (i.adapter === 'obs' && i.obs?.scene && cued.has(i.id)) scenes.add(i.obs.scene);
  for (const live of [...Object.values(onAir), ...[...hidden.values()].map((h) => h.live)]) if (live.slot.adapter === 'obs') scenes.add(live.slot.scene);
  return [...scenes];
}

/** Whether a source OBS shows without naming a take of this rundown still shows this one. */
function stillShows(row: ObsSlotState, was: Taken, session: string): boolean {
  if (was.live.page !== undefined && was.live.page !== row.page) return false;
  // A Take OBS never confirmed: what the Bridge says of the source is from before it.
  if (!was.live.instance) return true;
  // The same take, whose cue has left the rundown since.
  if (row.instance) return row.instance === was.live.instance;
  // A Bridge started since the take counts from zero and has forgotten it: only an action through it
  // says the source was given up.
  if (!was.live.instance.startsWith(`${session}.`)) return row.generation === 0;
  return was.generation === undefined || row.generation === was.generation;
}

/** One scene's answer, folded in. `asked` is what was up when the reading went out: a source whose cue
 *  has changed since is left for the next reading. `hidden` is updated in place. */
export function applyObsScene(
  parts: ServerParts,
  answer: ObsSceneAnswer,
  ctx: { cues: readonly ShowCue[]; items: readonly PlayoutItem[]; now: number; asked: ServerOnAir; hidden: ObsHidden },
): ServerParts {
  const { ownership } = parts;
  const { hidden } = ctx;
  const { scene } = answer;
  let onAir: ServerOnAir = ownership.onAir;
  const generations: Record<string, AcceptedGeneration> = { ...ownership.generations };
  const timing = { ...parts.timing };
  const rows = new Map('closed' in answer ? [] : answer.slots.map((s) => [s.source, s] as const));
  const sources = new Set(rows.keys());
  for (const live of [...Object.values(onAir), ...[...hidden.values()].map((h) => h.live)]) {
    if (live.slot.adapter === 'obs' && live.slot.scene === scene) sources.add(live.slot.source);
  }

  for (const source of sources) {
    const slot: ObsSlot = { adapter: 'obs', scene, source };
    const address = slotAddress(slot);
    const mine = liveAt(ownership.onAir, address);
    if (mine?.[1] !== liveAt(ctx.asked, address)?.[1]) continue;
    const row = rows.get(source);
    const session = 'closed' in answer ? undefined : answer.session;
    const accepted = generations[address];
    if (row && accepted?.session === session && row.generation < accepted.generation) continue;

    if (!row?.shown || session === undefined) {
      if (!mine) continue;
      const generation = accepted?.generation ?? row?.generation;
      hidden.set(address, { itemId: mine[0], live: mine[1], ...(generation === undefined ? {} : { generation }) });
      onAir = withoutItem(onAir, mine[0]);
      delete timing[address];
      continue;
    }

    const cue = row.instance?.startsWith(`${session}.`) && row.cueId ? ctx.cues.find((c) => c.id === row.cueId) : undefined;
    const item = isServerCue(cue) ? ctx.items.find((i) => i.id === cue.sourceId && i.adapter === 'obs') : undefined;
    if (cue && item && !(mine && !mine[1].instance)) {
      const known = mine?.[1].instance === row.instance && mine?.[1].cueId === cue.id;
      if (!known || mine![1].page !== row.page) {
        onAir = withTaken(onAir, item.id, cue.id, slot, { instance: row.instance, takenAt: ctx.now, ...(known ? mine![1] : {}), page: row.page });
      }
      generations[address] = { generation: row.generation, session };
      hidden.delete(address);
      continue;
    }

    const was: (Taken & { itemId: string }) | undefined = mine ? { itemId: mine[0], live: mine[1], generation: accepted?.generation } : hidden.get(address);
    hidden.delete(address);
    if (was && stillShows(row, was, session)) {
      if (!mine || was.live.page === undefined) onAir = { ...onAir, [was.itemId]: { ...was.live, page: row.page } };
    } else if (mine) {
      onAir = withoutItem(onAir, mine[0]);
      delete timing[address];
    }
  }
  return { ownership: settle(ownership, { ...ownership, onAir, generations }), timing };
}
