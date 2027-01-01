// THE GRAPHICS BEHIND THE BASICS TILES (docs/work-specs/basics/add-rules.md A4): one file each, fetched once
// the page is idle and kept while it is open, so a press needs no connection from then on.
import { parsePack } from './graphicsPack';
import { BASICS, STARTER_TILES, type BasicsTile } from '../model/basics';
import { keptWrite } from '../model/keptWrite';
import { addBuiltShow, addStarterCues, buildShow, type Show } from '../model/shows';
import type { SpxTemplate } from '../model/types';
import { validateProductionTemplate } from '../validation/productionGate';

/** What a press waits at most, and what the starter show does: all of them on a slow line. */
const WAIT_MS = 8000;
const ALL_WAIT_MS = 60_000;

const kept = new Map<string, SpxTemplate>();
const coming = new Map<string, Promise<SpxTemplate>>();

/** The graphic, when it is here already. */
export const basicsTemplate = (id: string): SpxTemplate | null => kept.get(id) ?? null;

async function load(id: string, priority: 'high' | 'low', wait = WAIT_MS): Promise<SpxTemplate> {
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

/** The graphic for a press, fetched if it has to be, once for two presses. It never waits on the quiet
 *  fetch below, which may be nearly out of time. Rejects when it could not be had; the next call tries again. */
export function fetchBasics(id: string): Promise<SpxTemplate> {
  const here = kept.get(id);
  if (here) return Promise.resolve(here);
  const running = coming.get(id);
  if (running) return running;
  const asked = load(id, 'high').finally(() => coming.delete(id));
  coming.set(id, asked);
  return asked;
}

/** Every graphic of the starter show, in its running order. `onCount` hears how many are here. Rejects when
 *  one could not be had; what did come is kept, so the next try has less to fetch. */
export async function fetchStarter(onCount: (here: number) => void = () => {}): Promise<{ tile: BasicsTile; template: SpxTemplate }[]> {
  let here = 0;
  // Settled, not the first refusal: the others are still counting, and are kept for the next try.
  const all = await Promise.allSettled(STARTER_TILES.map(async (tile) => {
    const template = kept.get(tile.id) ?? await load(tile.id, 'high', ALL_WAIT_MS);
    onCount(++here);
    return { tile, template };
  }));
  return all.map((one) => {
    if (one.status === 'rejected') throw one.reason;
    return one.value;
  });
}

/** The starter show as a new production, stored in one write. Throws why it was not. */
export async function storeStarter(name: string, starter: Awaited<ReturnType<typeof fetchStarter>>): Promise<Show> {
  const show = buildShow(name, (id) => {
    const { error } = addStarterCues(id, starter);
    if (error) throw new Error(error);
  });
  const error = await keptWrite(() => addBuiltShow(show)).kept;
  if (error) throw new Error(error);
  return show;
}

/** Fetch the menu's own tiles, or those behind "More basics...", when the browser has nothing better to do.
 *  Returns what calls it off. */
export function keepBasics(more = false): () => void {
  let off = false;
  const run = async () => {
    // One after the other, and quietly: a press asks again and says so if it fails.
    for (const { id, ...tile } of BASICS) if (!off && !!tile.more === more && !kept.has(id)) await load(id, 'low').catch(() => {});
  };
  if (typeof requestIdleCallback === 'function') {
    const idle = requestIdleCallback(() => void run(), { timeout: 10_000 });
    return () => { off = true; cancelIdleCallback(idle); };
  }
  const timer = setTimeout(() => void run(), 3000);
  return () => { off = true; clearTimeout(timer); };
}
