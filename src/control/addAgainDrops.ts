import { isGraphicCue } from '../model/controlCue';
import { poolPlacement } from '../model/poolIdentity';
import type { SavedGraphic } from '../model/packets';
import { droppedFields, loadShows, type Show } from '../model/shows';
import type { SpxTemplate } from '../model/types';

/**
 * THE DROPPED-FIELD QUESTION (live-publishing G1 section 2, issue #2412): what Update says before
 * it takes a design that drops a field a cue of this graphic holds a value for or a binding names,
 * or null when it drops nothing such. Update and every add-again door ask with this sentence.
 */
export function dropsSentence(show: Pick<Show, 'cues' | 'bindings'>, graphic: SavedGraphic, next: SpxTemplate): string | null {
  const dropped = droppedFields(show, graphic, next);
  if (!dropped.length) return null;
  const cuesUsing = (show.cues ?? []).filter((c) => isGraphicCue(c) && c.sourceId === graphic.id).length;
  return `Update drops ${dropped.join(', ')} from ${cuesUsing} cue${cuesUsing === 1 ? '' : 's'}.`;
}

/**
 * Adding again a graphic the production already holds is an Update by another door
 * (`addGraphicToShow` replaces by the pool placement), so it asks the same question. Each item is
 * placed in list order, as a bulk add pools them, so a later item meets the pool the earlier ones
 * leave. With several items each sentence names its graphic. Null when nothing is dropped.
 */
export function addAgainDrops(
  show: Pick<Show, 'cues' | 'bindings' | 'graphics'>,
  items: readonly { template: SpxTemplate; graphicId?: string | null }[],
): string | null {
  const pool = show.graphics.map((g) => ({ name: g.name, type: g.type, graphicId: g.graphicId, sceneCopyOf: g.sceneCopyOf }));
  const said: string[] = [];
  for (const item of items) {
    const place = poolPlacement(pool, { name: item.template.name, type: item.template.type, graphicId: item.graphicId });
    if (place.rename) pool[place.rename.index] = { ...pool[place.rename.index], name: place.rename.name };
    const incoming = { name: place.name, type: item.template.type, graphicId: item.graphicId ?? undefined, sceneCopyOf: undefined };
    // A new graphic, or one an earlier item of this list put in: nothing a cue holds is dropped.
    if (place.replace < 0 || place.replace >= show.graphics.length) {
      if (place.replace < 0) pool.push(incoming); else pool[place.replace] = incoming;
      continue;
    }
    const sentence = dropsSentence(show, show.graphics[place.replace], item.template);
    if (sentence) said.push(items.length > 1 ? `${show.graphics[place.replace].name}: ${sentence}` : sentence);
    pool[place.replace] = incoming;
  }
  return said.length ? said.join(' ') : null;
}

/** `addAgainDrops` against the stored production, for a door that holds only its id. */
export function dropsOnAdd(showId: string, items: readonly { template: SpxTemplate; graphicId?: string | null }[]): string | null {
  const show = loadShows().find((s) => s.id === showId);
  return show ? addAgainDrops(show, items) : null;
}
