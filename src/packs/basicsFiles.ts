// THE FILES OF THE BASIC GRAPHICS (docs/work-specs/basics/picker-rules.md P3): one each, fetched once the page
// is idle and kept while it is open, so a press needs no connection from then on.
import { parsePack } from './graphicsPack';
import { STARTER_TILES, type BasicsTile } from '../model/basics';
import { keptWrite } from '../model/keptWrite';
import { addBasics, addBuiltShow, buildShow, type Show } from '../model/shows';
import type { SpxTemplate } from '../model/types';
import { validateProductionTemplate } from '../validation/productionGate';

/** What a quiet fetch waits at most, and what a press does: all of them on a slow line. */
const QUIET_WAIT_MS = 8000;
const WAIT_MS = 60_000;

/** What a press says when a file did not come. */
export const NO_GRAPHICS = 'Could not get the graphics. Check the connection and try again.';

const kept = new Map<string, SpxTemplate>();

/** The graphic, when it is here already. */
export const basicsTemplate = (id: string): SpxTemplate | null => kept.get(id) ?? null;

async function load(id: string, priority: 'high' | 'low', wait: number): Promise<SpxTemplate> {
  const response = await fetch(`/packs/basics/${id}.noacgpack.json`, { signal: AbortSignal.timeout(wait), priority });
  if (!response.ok) throw new Error(`Basics ${id}: ${response.status}`);
  const { pack, error } = parsePack(await response.text());
  const template = pack?.graphics[0]?.template;
  if (!template) throw new Error(error ?? `Basics ${id}: no graphic`);
  // The gate every graphic passes on its way into a production (control/productionAdmission.ts).
  const gate = validateProductionTemplate(template);
  if (!gate.ok) throw new Error(gate.errors.map((e) => e.message).join(' '));
  kept.set(id, template);
  return template;
}

/** The graphics of these, in the order asked; fetched if they have to be. `onCount` hears how many are here.
 *  Rejects when one could not be had; what did come is kept, so the next try has less to fetch. */
export async function fetchBasics<T extends Pick<BasicsTile, 'id'>>(tiles: readonly T[], onCount: (here: number) => void = () => {}): Promise<{ tile: T; template: SpxTemplate }[]> {
  let here = 0;
  // Settled, not the first refusal: the others are still counting, and are kept for the next try.
  const all = await Promise.allSettled(tiles.map(async (tile) => {
    const template = kept.get(tile.id) ?? await load(tile.id, 'high', WAIT_MS);
    onCount(++here);
    return { tile, template };
  }));
  return all.map((one) => {
    if (one.status === 'rejected') throw one.reason;
    return one.value;
  });
}

/** Every graphic of the starter show, in its running order. */
export const fetchStarter = (onCount?: (here: number) => void) => fetchBasics(STARTER_TILES, onCount);

/** The starter show as a new production, stored in one write. Throws why it was not. */
export async function storeStarter(name: string, starter: Awaited<ReturnType<typeof fetchStarter>>): Promise<Show> {
  const show = buildShow(name, (id) => {
    const { error } = addBasics(id, starter, { empty: true });
    if (error) throw new Error(error);
  });
  const error = await keptWrite(() => addBuiltShow(show)).kept;
  if (error) throw new Error(error);
  return show;
}

/** Fetch them all when the browser has nothing better to do. Returns what calls it off. */
export function keepBasics(): () => void {
  let off = false;
  const run = async () => {
    // One after the other, and quietly: a press asks again and says so if it fails.
    for (const { id } of STARTER_TILES) if (!off && !kept.has(id)) await load(id, 'low', QUIET_WAIT_MS).catch(() => {});
  };
  if (typeof requestIdleCallback === 'function') {
    const idle = requestIdleCallback(() => void run(), { timeout: 10_000 });
    return () => { off = true; cancelIdleCallback(idle); };
  }
  const timer = setTimeout(() => void run(), 3000);
  return () => { off = true; clearTimeout(timer); };
}
