// Save a SET of templates as one production — the shared ending of every multi-graphic door.
//
// The wizard's kit, a NoaCG Pro package and a downloadable graphics pack all finish the same
// way: every graphic saved to the library, all of them pooled into one production, nothing
// opened in the editor. This lives in the model layer so the wizard and the pack importer run
// literally the same claimed-write path — two copies would be two chances for one of them to
// forget the durable-write claim (`components/surface-reports-save-only-once-storage`).

import { captureDurableWrites } from './durableStore';
import { heldReader } from './heldRecords.ts';
import { keptWrite } from './keptWrite';
import { buryGraphic, createGraphic, freeGraphicName, loadGraphics, type GraphicDoc } from './library';
import type { GraphicOrigin } from './graphicDoc';
import { captureLookFromTemplate } from './packets';
import {
  addGraphicToShow,
  buryShow,
  createShowNamedChecked,
  loadShows,
  setShowLook,
  type Show,
} from './shows';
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
 * Graphics are written straight through `createGraphic` rather than the store's save path,
 * because that path saves THE OPEN PROJECT and there is exactly one of those. Every write is
 * CLAIMED (`keptWrite`): the durable store accepts a write and confirms it a moment later, so
 * the production waits until every graphic in it has landed.
 *
 * A failure takes back what this call made (`takeBack`), so trying again makes no second copy.
 * The production is built in ONE synchronous go, `finish` included: nobody can edit it before
 * its last write here, so any later edit time is somebody's own change.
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
  const made = new Map<string, string>();
  const docs: Array<Pick<GraphicDoc, 'id' | 'template'>> = [];
  for (const [i, template] of templates.entries()) {
    const kept = opts.reuse?.[i];
    if (kept) {
      // Pooled under the name this set gives it: its rundown addresses the graphic by that name.
      docs.push({ id: kept.id, template: { ...kept.template, name: template.name } });
      continue;
    }
    // A free name in the library, so saving the same kit or pack twice never makes same-named
    // twins (issue #779). Pooled under the name this set gives it, as a reused record is.
    const name = freeGraphicName(template.name) || template.name;
    const { doc, kept: stored } = keptWrite(() => createGraphic({ ...template, name }, { name, packageId: null, fromPack: fromPacks?.[i], origin: opts.origins?.[i] }), ['spx-gfx-graphics']);
    made.set(doc.id, doc.updatedAt);
    const failure = await stored;
    if (failure) throw new Error(await takeBack(failure, made));
    docs.push({ id: doc.id, template: { ...doc.template, name: template.name } });
  }

  // A set usually IS a new production, and that stays the default — but the caller can aim it
  // AT one (a production page's "+ New graphic"), and building a second production beside the
  // one the user started from is not what they asked for. An existing pick that has since been
  // deleted (another tab) falls back to a new one rather than dropping the work on the floor.
  const target = dest.kind === 'existing' ? loadShows().find((s) => s.id === dest.id) : undefined;
  let show = target;
  const { result: { kept }, receipts } = captureDurableWrites('spx-gfx-shows', () => keptWrite((): { error: string | null } => {
    try {
      if (!show) {
        const created = createShowNamedChecked(dest.kind === 'new' ? dest.name : fallbackName);
        show = created.show;
        if (created.error) return created;
      }
      // Pool each copy with its library back-link — the same construction the production page's
      // own add uses, cue auto-seeding included. Pool order follows the set's own order, which is
      // also the layer paint order (index 0 furthest back). One default cue each: a pack writes its
      // own cues over it, so a reused record's saved entries stay offered in + Add instead.
      for (const doc of docs) {
        const added = addGraphicToShow(show.id, doc.template, { graphicId: doc.id, defaultCue: true });
        if (added.error) return added;
      }
      // The set's look becomes the production's look, so a graphic later made FOR this production
      // inherits it — but never overwrite a look the production already has, which is the rule the
      // single-graphic door follows for the same reason.
      if (!show.look && docs[0]) setShowLook(show.id, captureLookFromTemplate(docs[0].template));
      opts.finish?.(show.id);
      return { error: null };
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  }));
  const id = show!.id, shown = loadShows().find((s) => s.id === id)?.updatedAt ?? show!.updatedAt;
  const failure = await kept;
  if (failure) {
    // Behind a refused write, a later one may be stored with a later time than it showed (`editTime`):
    // a millisecond each at most. Anything later is another tab's edit that one of them was stored on.
    const read = heldReader('spx-gfx-shows'), most = new Date(Date.parse(shown) + receipts.length).toISOString();
    const times = receipts.map((r) => r.committedValue?.()).map((value) => (value ? read.find<Show>(value, (s) => s.id === id)?.updatedAt : undefined) ?? shown);
    const until = times.reduce((last, at) => (at > last && at <= most ? at : last), shown);
    throw new Error(await takeBack(failure, made, { id, until: target ? null : until }));
  }
  return show!;
}

/**
 * After a failure: remove the production this call made (`until`, its last write here; null for one
 * that was there before), then the graphics it made that no production uses. Answers `failure`, with
 * a sentence on whatever is left. A production that stays keeps its graphics.
 */
async function takeBack(failure: string, made: ReadonlyMap<string, string>, show?: { id: string; until: string | null }): Promise<string> {
  if (show?.until) {
    const own = new Map([[show.id, show.until]]);
    await keptWrite(() => takeBackNew<Show>('spx-gfx-shows', own, buryShow)).kept;
  }
  const shows = loadShows();
  const used = new Set(shows.flatMap((s) => s.graphics.map((g) => g.graphicId)));
  const loose = new Map([...made].filter(([id]) => !used.has(id)));
  if (loose.size) await keptWrite(() => takeBackNew<GraphicDoc>('spx-gfx-graphics', loose, buryGraphic), ['spx-gfx-graphics']).kept;

  const left = shows.find((s) => s.id === show?.id);
  const pooled = left?.graphics.filter((g) => g.graphicId && made.has(g.graphicId)).length ?? 0;
  const stray = loadGraphics().filter((g) => loose.has(g.id)).length;
  return [
    failure,
    left && show?.until ? `The unfinished production “${left.name}” is still on Home.` : '',
    left && !show?.until && pooled ? `“${left.name}” already has ${pooled} of the new graphics.` : '',
    stray ? `New graphics still in the library: ${stray}.` : '',
  ].filter(Boolean).join(' ');
}
