// THE GRAPHICS BEHIND THE BASICS TILES (docs/work-specs/basics/add-rules.md A4): one file each, fetched once
// the page is idle and kept while it is open, so a press needs no connection from then on.
import { parsePack } from '../packs/graphicsPack';
import { BASICS } from '../model/basics';
import type { SpxTemplate } from '../model/types';
import { validateProductionTemplate } from '../validation/productionGate';

/** What a press waits at most. */
const WAIT_MS = 8000;

const kept = new Map<string, SpxTemplate>();
const coming = new Map<string, Promise<SpxTemplate>>();

/** The graphic, when it is here already. */
export const basicsTemplate = (id: string): SpxTemplate | null => kept.get(id) ?? null;

/** The graphic, fetched if it has to be. Rejects when it could not be had, and the next call tries again. */
export function fetchBasics(id: string, priority: 'high' | 'low' = 'high'): Promise<SpxTemplate> {
  const here = kept.get(id);
  if (here) return Promise.resolve(here);
  const running = coming.get(id);
  if (running) return running;
  const load = (async () => {
    const response = await fetch(`/packs/basics/${id}.noacgpack.json`, { signal: AbortSignal.timeout(WAIT_MS), priority });
    if (!response.ok) throw new Error(`Basics ${id}: ${response.status}`);
    const { pack, error } = parsePack(await response.text());
    const template = pack?.graphics[0]?.template;
    if (!template) throw new Error(error ?? `Basics ${id}: no graphic`);
    // The gate every graphic passes on its way into a production (./productionAdmission.ts).
    const gate = validateProductionTemplate(template);
    if (!gate.ok) throw new Error(gate.errors.map((e) => e.message).join(' '));
    kept.set(id, template);
    return template;
  })().finally(() => coming.delete(id));
  coming.set(id, load);
  return load;
}

/** Fetch them all when the browser has nothing better to do. Returns what calls it off. */
export function keepBasics(): () => void {
  let off = false;
  const run = async () => {
    // One after the other, and quietly: a press asks again and says so if it fails.
    for (const { id } of BASICS) if (!off) await fetchBasics(id, 'low').catch(() => {});
  };
  if (typeof requestIdleCallback === 'function') {
    const idle = requestIdleCallback(() => void run(), { timeout: 10_000 });
    return () => { off = true; cancelIdleCallback(idle); };
  }
  const timer = setTimeout(() => void run(), 3000);
  return () => { off = true; clearTimeout(timer); };
}
