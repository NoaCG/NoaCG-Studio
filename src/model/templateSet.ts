// Save a SET of templates as one production — the shared ending of every multi-graphic door.
//
// The wizard's kit, a NoaCG Pro package and a downloadable graphics pack all finish the same
// way: every graphic saved to the library, all of them pooled into one production, nothing
// opened in the editor. This lives in the model layer so the wizard and the pack importer run
// literally the same claimed-write path — two copies would be two chances for one of them to
// forget the durable-write claim (`components/surface-reports-save-only-once-storage`).

import { keptWrite } from './keptWrite';
import { buryGraphic, createGraphics, loadGraphics, type GraphicDoc } from './library';
import type { GraphicOrigin } from './graphicDoc';
import { captureLookFromTemplate } from './packets';
import {
  addBuiltShow,
  addGraphicToShow,
  buildShow,
  loadShows,
  setShowLook,
  type Show,
} from './shows';
import { freeName } from './poolIdentity.ts';
import { takeBackNew } from './takeBack';
import type { SpxTemplate } from './types';

/** Where a saved set lands: an existing production, or a new one with the given name. */
export type ProductionDest = { kind: 'existing'; id: string } | { kind: 'new'; name: string };

/**
 * How each member of a set the wizard saves enters a production's pool, before anything is
 * written: under the name the set gives it, linked to a library record not made yet. That id does
 * not exist before the save, and a fresh id places exactly like any id the pool does not hold
 * (`poolPlacement`), so each member gets one unique to this call. A door asks Update's
 * dropped-field question with these (control/addAgainDrops.ts, #3137).
 */
export function setPoolItems(templates: readonly SpxTemplate[]): Array<{ template: SpxTemplate; graphicId: string }> {
  return templates.map((template, i) => ({ template, graphicId: `set-member-not-saved-${i}` }));
}

/**
 * Save every template to the library, then pool all of them into one production.
 * Returns the production; THROWS with a user-readable message when any write fails.
 *
 * It deliberately does NOT touch the editor — no applyTemplate, no working project. A set's
 * outcome is a production of several graphics, and silently opening one of them would pick
 * for the user and leave the other N−1 looking like they had not been made.
 *
 * Graphics are written straight through `createGraphics` rather than the store's save path,
 * because that path saves THE OPEN PROJECT and there is exactly one of those. Every write is
 * CLAIMED (`keptWrite`): the durable store accepts a write and confirms it a moment later, so
 * the production waits until every graphic in it has landed.
 *
 * TWO WRITES, HOWEVER MANY GRAPHICS (#5006). A library stored as text is written whole by every edit,
 * so the graphics go in together, and a new production is finished apart from the library, `finish`
 * included, and stored once. Edits of an existing production, which somebody may be working in, wait
 * for each other instead. A failure takes back the graphics this call made (`takeBack`), so trying
 * again makes no second copy.
 */
export async function saveTemplateSetToProduction(
  templates: SpxTemplate[],
  fallbackName: string,
  dest: ProductionDest,
  /** Each template's community pack stamp, by position (a community pack's install, D7). */
  fromPacks?: ReadonlyArray<GraphicDoc['fromPack']>,
  /** By position: `reuse` - a library record that already IS this graphic (an agent package whose
   *  graphic a save delivered), pooled instead of saved again; `origins` - the provenance a new
   *  record carries, its delivered item identity included. `finish` - what a pack writes into the
   *  production once its graphics are in; it throws a sentence when something is refused. */
  opts: { reuse?: ReadonlyArray<GraphicDoc | null | undefined>; origins?: ReadonlyArray<GraphicOrigin | undefined>; finish?: (showId: string) => void } = {},
): Promise<Show> {
  if (!templates.length) throw new Error('There are no graphics to save.');

  // Library records first, so the production is only created once every graphic in it saved.
  // A free name in the library, so saving the same kit or pack twice never makes same-named twins
  // (issue #779). Pooled under the name this set gives it, as a reused record is: its rundown addresses
  // the graphic by that name.
  const names = loadGraphics().map((g) => g.name);
  const fresh = templates.flatMap((template, i) => {
    if (opts.reuse?.[i]) return [];
    const wanted = template.name.trim(), name = wanted ? freeName(names, wanted) : template.name;
    names.push(name);
    return [{ template: { ...template, name }, name, packageId: null, fromPack: fromPacks?.[i], origin: opts.origins?.[i] }];
  });
  const { docs: saved, kept: stored } = fresh.length
    ? keptWrite(() => createGraphics(fresh), ['spx-gfx-graphics'])
    : { docs: [], kept: null };
  const made = new Map(saved.map((doc) => [doc.id, doc.updatedAt]));
  const unsaved = await stored;
  if (unsaved) throw new Error(await takeBack(unsaved, made));
  const next = saved.values();
  const docs = templates.map((template, i) => {
    const doc = opts.reuse?.[i] ?? next.next().value!;
    return { id: doc.id, template: { ...doc.template, name: template.name } };
  });

  // Pool each copy with its library back-link — the same construction the production page's
  // own add uses, cue auto-seeding included. Pool order follows the set's own order, which is
  // also the layer paint order (index 0 furthest back). One default cue each: a pack writes its
  // own cues over it, so a reused record's saved entries stay offered in + Add instead.
  const add = (showId: string, doc: (typeof docs)[number]) => addGraphicToShow(showId, doc.template, { graphicId: doc.id, defaultCue: true });

  // A set usually IS a new production, and that stays the default — but the caller can aim it
  // AT one (a production page's "+ New graphic"), and building a second production beside the
  // one the user started from is not what they asked for. An existing pick that has since been
  // deleted (another tab) falls back to a new one rather than dropping the work on the floor.
  const target = dest.kind === 'existing' ? loadShows().find((s) => s.id === dest.id) : undefined;
  let failure: string, built: Show | undefined;
  try {
    const look = captureLookFromTemplate(docs[0].template);
    if (!target) {
      const show = built = buildShow(dest.kind === 'new' ? dest.name : fallbackName, (id) => {
        for (const doc of docs) {
          const { error } = add(id, doc);
          if (error) throw new Error(error);
        }
        // The set's look becomes the production's look, so a graphic later made FOR this production
        // inherits it.
        setShowLook(id, look);
        opts.finish?.(id);
      });
      await landed(() => addBuiltShow(show));
      return show;
    }
    const { id } = target;
    for (const doc of docs) await landed(() => add(id, doc));
    // Never over a look the production already has, which is the rule the single-graphic door follows.
    if (!loadShows().find((s) => s.id === id)?.look) await landed(() => { setShowLook(id, look); return { error: null }; });
    if (opts.finish) await landed(() => {
      // What it wrote before it threw is waited for as well.
      try { opts.finish!(id); return { error: null }; }
      catch (error) { return { error: error instanceof Error ? error.message : String(error) }; }
    });
    // Another tab may have deleted it meanwhile.
    if (!loadShows().some((s) => s.id === id)) throw new Error('That show no longer exists.');
    return target;
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
  }
  throw new Error(await takeBack(failure, made, { into: target?.id, refused: built?.id }));
}

/** Wait until the storage has taken `write`; throws its refusal. */
async function landed(write: () => { error: string | null }): Promise<void> {
  const failure = await keptWrite(write).kept;
  if (failure) throw new Error(failure);
}

/**
 * After a failure: remove the graphics this call made that no production uses. A new production
 * (`refused`) is not stored, but the page can still show it while another edit made behind it waits
 * for the database, so it does not count. One that was there before (`into`) keeps those it already
 * took. Answers `failure`, with a sentence on whatever is left.
 */
async function takeBack(failure: string, made: ReadonlyMap<string, string>, { into, refused }: { into?: string; refused?: string } = {}): Promise<string> {
  const shows = loadShows().filter((s) => s.id !== refused);
  const used = new Set(shows.flatMap((s) => s.graphics.map((g) => g.graphicId)));
  const loose = new Map([...made].filter(([id]) => !used.has(id)));
  if (loose.size) await keptWrite(() => takeBackNew<GraphicDoc>('spx-gfx-graphics', loose, buryGraphic), ['spx-gfx-graphics']).kept;

  const target = shows.find((s) => s.id === into);
  const pooled = target?.graphics.filter((g) => g.graphicId && made.has(g.graphicId)).length ?? 0;
  const stray = loadGraphics().filter((g) => loose.has(g.id)).length;
  return [
    failure,
    target && pooled ? `“${target.name}” already has ${pooled} of the new graphics.` : '',
    stray ? `New graphics still in the library: ${stray}.` : '',
  ].filter(Boolean).join(' ');
}
