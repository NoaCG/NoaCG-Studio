// Re-applying a refused team save (docs/TEAMS_PLAN.md §3, "writes are compare-and-swap").
//
// `team_production_save` refuses a write whose token is stale and hands back what is really
// stored. The plan's answer is to re-apply the edit to that document instead of eating it. The
// studio's mutators edit a record in place rather than logging verbs, so the re-apply is done the
// other way round: a THREE-WAY MERGE of three documents this tab already has -
//   base   - the server document this tab last saw (what the local edit started from),
//   ours   - the local document, base plus whatever this operator changed,
//   theirs - the document a teammate saved in the meantime.
//
// THE RULE, per top-level field: whichever side left it as it was in `base` takes the other
// side's value. Both sides changing it to different things is a real conflict, and it is never
// silent - `lost` names it so the page can say whose version stood.
//
// THE LISTS ARE MERGED PER ITEM, because a rundown is the field two students edit at once: Anna
// adding a cue and Ben retyping another must both survive. `graphics`, `cues`, `datasets` and
// `playoutItems` are arrays of objects with an `id`, and each item gets the same three-way rule.
// Only the same ITEM changed differently on both sides is a conflict, and there theirs stands.
// A checked cue draft also has its own text baseline. When their cue still has that text, merge
// the remaining cue changes normally and apply the draft's text to that result.
//
// FOLDERS STAY WHOLE (docs/CLIP_PLAYBACK_PLAN.md §7). A folder's cues stand together in the flat cue
// list, and a merge can tear them apart - one teammate folders A and B while the other orders A, C,
// B, D - or leave a folder no cue names, or a cue naming a folder that is gone. So the merged record
// is settled at the end, whichever side each list came from, and a settle is reported as `gathered`:
// nothing of either side was replaced by it, so it is never one of the `lost` fields.
//
// STOPPED SHEET READERS MERGE BY NAME (`ownReaderStops`, data-sources C6). Each name holds a graphic
// whose output may still run its own reader, so a stop either side added is kept, and one goes only
// when a side cleared it and the other still had it as in `base`. A binding the merge leaves on a
// stopped graphic goes, as on a prepared field: two writers would write it.
//
// Pure - no storage, no clock beyond the stamp it is given - so the one place it can be wrong is
// here, on a page of code. Its one runtime import is the folder rules, which are pure too; the `.ts`
// is what lets Node resolve it.

import type { Show, ShowCue } from './shows';
import { cueFieldsKey, cueTextKey } from './rundownHistory.ts';
import { selectedFields, selectionReadOnly } from './productionData.ts';
import { typedReadOnly } from './ografTyped.ts';
import { settleOgrafCues } from './ografItem.ts';
import { settleFolders } from './showFolders.ts';
import { keepAlsoInScenes, pruneAlsoIn } from './obsScenes.ts';
import { freeName } from './poolIdentity.ts';
import { scrubAudienceCues } from './quizCues.ts';

/** A top-level field's readable name, for the "your change to … was replaced" line. */
const FIELD_LABEL: Record<string, string> = {
  name: 'the name',
  graphics: 'the graphics',
  cues: 'the rundown',
  folders: 'the folders',
  datasets: 'the data tables',
  playoutItems: 'the playout items',
  oscDestinations: 'the OSC destinations',
  data: 'the production data',
  bindings: 'the field bindings',
  sources: 'the data sources',
  profile: 'the control panel layout',
  look: 'the look',
  brandId: 'the brand',
  lookApplied: 'the look being on',
  ownReaderStops: 'the stopped Sheet readers',
};

/** Fields the merge never decides: the stamp is written fresh, and `teamId` is the server's. */
const IGNORED = new Set(['updatedAt', 'version', 'teamId']);

export interface TeamShowMerge {
  doc: Show;
  /** Readable names of what this side changed and lost to the other side, one per field. */
  lost: string[];
  /** A folder the two sides had torn apart, emptied or orphaned was put back together. */
  gathered: boolean;
  appliedDrafts?: AppliedTeamCueDraft[];
}

/** Before and after text of a native cue draft that passed the local write checks. */
export interface TeamCueDraftText {
  cueId: string;
  before: string;
  after: string;
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

export interface AppliedTeamCueDraft {
  cueId: string;
  input: string;
  after: string;
}

function overlayCueText(cue: ShowCue, text: ShowCue): ShowCue {
  const result = { ...cue, label: text.label, values: text.values };
  if (text.note === undefined) delete result.note;
  else result.note = text.note;
  return result;
}

function draftTextAllowed(cue: ShowCue, text: ShowCue, baseline: ShowCue, collections: Show['collections']): boolean {
  const connectedEdit = selectedFields(cue, collections).some(field =>
    text.values[field] !== undefined && text.values[field] !== baseline.values[field]);
  return !connectedEdit && !selectionReadOnly(cue, collections) && !typedReadOnly(cue);
}

/** A second merge may attach a recipe after a first pass applied the draft. Recheck the final cue. */
export function guardMergedCueDrafts(
  doc: Show, theirs: Show, drafts: readonly Pick<TeamCueDraftText, 'cueId' | 'after'>[],
): string[] {
  if (!drafts.length || !doc.cues) return [];
  const baselines = new Map(theirs.cues?.map(cue => [cue.id, cue]));
  const checkedIds = new Set(drafts.map(proof => proof.cueId));
  const fallback = { ...doc, cues: doc.cues.map(cue => {
    const baseline = baselines.get(cue.id);
    return checkedIds.has(cue.id) && baseline ? overlayCueText(cue, baseline) : { ...cue };
  }) };
  scrubAudienceCues(fallback);
  const fallbackById = new Map(fallback.cues.map(cue => [cue.id, cue]));
  let refused = false;
  doc.cues = doc.cues.map(cue => {
    if (!checkedIds.has(cue.id)) return cue;
    const baseline = fallbackById.get(cue.id);
    if (!baseline) return cue;
    const after = cueFieldsKey(cue);
    if (!drafts.some(proof => proof.cueId === cue.id && proof.after === after)
      || cueFieldsKey(baseline) === after
      || draftTextAllowed(cue, cue, baseline, doc.collections)) return cue;
    refused = true;
    return baseline;
  });
  return refused ? [FIELD_LABEL.cues] : [];
}

type Item = { id: string };

function isItemList(value: unknown): value is Item[] {
  return (
    Array.isArray(value) &&
    value.every((v) => v !== null && typeof v === 'object' && typeof (v as Item).id === 'string')
  );
}

/**
 * Merge one list item by item. Returns null when the three lists are not all id-keyed, and the
 * caller then treats the whole field as one value.
 */
function mergeItems(
  base: unknown,
  ours: unknown,
  theirs: unknown,
  mergeBoth?: (base: Item, ours: Item, theirs: Item) => { item: Item; conflict: boolean },
): { value: Item[]; conflict: boolean } | null {
  const b = base ?? [];
  const o = ours ?? [];
  const t = theirs ?? [];
  if (!isItemList(b) || !isItemList(o) || !isItemList(t)) return null;
  const byId = (list: Item[]) => new Map(list.map((item) => [item.id, item]));
  const bm = byId(b);
  const om = byId(o);
  const tm = byId(t);
  let conflict = false;

  // THEIR ORDER is the spine, since theirs is what is stored now.
  const result: Item[] = [];
  for (const theirItem of t) {
    const baseItem = bm.get(theirItem.id);
    const ourItem = om.get(theirItem.id);
    if (ourItem) {
      if (same(ourItem, baseItem)) result.push(theirItem);
      else if (same(theirItem, baseItem) || same(theirItem, ourItem)) result.push(ourItem);
      else if (mergeBoth && baseItem) {
        const merged = mergeBoth(baseItem, ourItem, theirItem);
        if (merged.conflict) conflict = true;
        result.push(merged.item);
      } else {
        conflict = true;
        result.push(theirItem);
      }
    } else if (baseItem) {
      // We removed it. If they changed it meanwhile, their edit is kept and the removal is the loss.
      if (!same(theirItem, baseItem)) {
        conflict = true;
        result.push(theirItem);
      }
    } else {
      result.push(theirItem); // They added it.
    }
  }

  // What WE added goes in after the item it followed on our side, or at the end.
  o.forEach((ourItem, index) => {
    if (tm.has(ourItem.id)) return;
    if (bm.has(ourItem.id)) {
      // They removed it. Our edit to it, if any, is the loss; an untouched item just goes.
      if (!same(ourItem, bm.get(ourItem.id))) conflict = true;
      return;
    }
    const before = o.slice(0, index).reverse().find((prev) => result.some((r) => r.id === prev.id));
    const at = before ? result.findIndex((r) => r.id === before.id) + 1 : result.length;
    result.splice(at, 0, ourItem);
  });

  // A REORDER on our side (cue moved up, layer stack shuffled) survives when they did not reorder.
  const common = (list: Item[]) => list.map((item) => item.id).filter((id) => bm.has(id) && om.has(id) && tm.has(id));
  const baseOrder = common(b);
  const ourOrder = common(o);
  const theirOrder = common(t);
  if (!same(ourOrder, baseOrder)) {
    if (same(theirOrder, baseOrder)) {
      const slots = result.map((item, i) => (ourOrder.includes(item.id) ? i : -1)).filter((i) => i >= 0);
      const reordered = ourOrder.map((id) => result.find((item) => item.id === id)!);
      slots.forEach((slot, i) => {
        result[slot] = reordered[i];
      });
    } else if (!same(ourOrder, theirOrder)) {
      conflict = true;
    }
  }
  return { value: result, conflict };
}

// THE LAYER RULE, as shows.ts states it (`graphicLayer`, `nextFreeLayer`, the PLAYOUT_LAYER
// constants). Mirrored rather than imported because this module stays pure: its test loads it
// alone, and shows.ts brings the durable store with it. Change one, change both.
const MIN_LAYER = 1;
const MAX_LAYER = 100;
const DEFAULT_LAYER = 20;

/** `graphicLayer`: the stored number, or the default for a missing or out-of-range one. */
function layerOf(item: Item): number {
  const n = Number((item as Item & { layer?: unknown }).layer);
  return Number.isFinite(n) && n >= MIN_LAYER && n <= MAX_LAYER ? Math.round(n) : DEFAULT_LAYER;
}

/** `nextFreeLayer`: the lowest layer nothing uses, from the default up, then below it. */
function lowestFreeLayer(used: ReadonlySet<number>): number | null {
  for (let n = DEFAULT_LAYER; n <= MAX_LAYER; n++) if (!used.has(n)) return n;
  for (let n = MIN_LAYER; n < DEFAULT_LAYER; n++) if (!used.has(n)) return n;
  return null;
}

/**
 * TWO NEW GRAPHICS, ONE LAYER. A graphic added to a production takes the lowest free layer, so two
 * members who each add one from the same base both pick the same number - and two graphics on one
 * layer replace each other on air. Nobody chose that; the merge made it (found by the three-member
 * walk, e2e/configured/teams.spec.ts). So a graphic WE added that lands on a layer a graphic THEY
 * added holds takes the layer its add would have picked had it seen theirs. Theirs keeps its
 * number: it is saved, and may already be on air. A clash involving any graphic from before is
 * somebody's own layer choice, which the production page warns about, and is left alone.
 */
function separateNewLayers(merged: Item[], base: unknown, theirs: unknown): Item[] {
  const ids = (list: unknown) => new Set(isItemList(list) ? list.map((item) => item.id) : []);
  const inBase = ids(base);
  const inTheirs = ids(theirs);
  const theirNewLayers = new Set(merged.filter((g) => inTheirs.has(g.id) && !inBase.has(g.id)).map(layerOf));
  const used = new Set(merged.map(layerOf));
  return merged.map((g) => {
    // In neither base nor theirs, a merged item can only be one WE added.
    const ourNew = !inBase.has(g.id) && !inTheirs.has(g.id);
    if (!ourNew || !theirNewLayers.has(layerOf(g))) return g;
    const free = lowestFreeLayer(used);
    if (free === null) return g; // Every layer is taken: the page's shared-layer warning says so.
    used.add(free);
    return { ...g, layer: free };
  });
}

/**
 * TWO NEW GRAPHICS, ONE NAME (issue #779). Two members who each add their own "Lower third" from
 * the same base both keep it, but the output, the live state and the bindings key a production's
 * graphics by name, so one name can stand for only one of them. As with layers, theirs keeps its
 * name and the one WE added takes the next free one ("Lower third 2"), the name its add would have
 * picked had it seen theirs (model/poolIdentity.ts `poolPlacement`). It is done to our document
 * BEFORE the merge, so the fields keyed by that name (the bindings) move with it and never land on
 * theirs.
 */
function renameOurNewGraphics(base: Show, ours: Show, theirs: Show): Show {
  const inBase = new Set(base.graphics.map((g) => g.id));
  const inTheirs = new Set(theirs.graphics.map((g) => g.id));
  const ourNew = (g: { id: string }) => !inBase.has(g.id) && !inTheirs.has(g.id);
  const used = new Set([...theirs.graphics, ...ours.graphics.filter((g) => !ourNew(g))].map((g) => g.name));
  const renamed = new Map<string, string>();
  const graphics = ours.graphics.map((g) => {
    if (!ourNew(g)) return g;
    const free = freeName(used, g.name);
    used.add(free);
    if (free === g.name) return g;
    renamed.set(g.name, free);
    return { ...g, name: free, ...(g.template ? { template: { ...g.template, name: free } } : {}) };
  });
  if (!renamed.size) return ours;
  // A name the base already bound belonged to a graphic before ours, so only a new one moves.
  const bindings = ours.bindings && Object.fromEntries(Object.entries(ours.bindings).map(([name, fields]) =>
    [renamed.has(name) && !base.bindings?.[name] ? renamed.get(name)! : name, fields]));
  return { ...ours, graphics, ...(bindings ? { bindings } : {}) };
}

/**
 * Merge a refused local document onto the one a teammate saved. `at` becomes the result's
 * `updatedAt`, so the merged record reads as the newest edit it is.
 */
export function mergeTeamShow(
  base: Show, mine: Show, theirs: Show, at: string,
  drafts: readonly TeamCueDraftText[] = [], inherited: readonly AppliedTeamCueDraft[] = [],
): TeamShowMerge {
  const draftIds = new Set(drafts.filter(({ cueId, before, after }) =>
    before !== after && cueTextKey(theirs, cueId) === before && cueTextKey(mine, cueId) === after
    && cueTextKey(base, cueId) !== null,
  ).map(draft => draft.cueId));
  const baselines = new Map(base.cues?.filter(cue => draftIds.has(cue.id)).map(cue => [cue.id, cue]));
  const draftCues = new Map(mine.cues?.filter(cue => draftIds.has(cue.id)).map(cue => [cue.id, cue]));
  const local = draftCues.size ? {
    ...mine,
    cues: mine.cues?.map(cue => {
      const baseline = baselines.get(cue.id);
      return baseline ? overlayCueText(cue, baseline) : cue;
    }),
  } : mine;
  const ours = renameOurNewGraphics(base, local, theirs);
  const doc: Record<string, unknown> = { ...theirs };
  const lost: string[] = [];
  const b = base as unknown as Record<string, unknown>;
  const o = ours as unknown as Record<string, unknown>;
  const t = theirs as unknown as Record<string, unknown>;
  const keys = new Set([...Object.keys(b), ...Object.keys(o), ...Object.keys(t)]);
  for (const key of keys) {
    if (IGNORED.has(key)) continue;
    if (same(o[key], b[key])) continue; // Our side did not touch it: theirs, already in `doc`.
    if (key === 'resultCues' || key === 'voteCues' || key === 'hostPicks') {
      // Question by question (interaction phase 3, S12): staging Q1 here and Q2 there keeps both.
      // Graphic by graphic for the host page's ticks, likewise.
      const merged = mergeKeyed(b[key], o[key], t[key]);
      if (Object.keys(merged).length > 0) doc[key] = merged;
      else delete doc[key];
      continue;
    }
    // The deleted Questions and answers' rounds merge the same way: each side's are kept.
    if (key === 'ownReaderStops' || key === 'pastQaRounds') {
      const stops = mergeStops(b[key], o[key], t[key]);
      if (stops.length > 0) doc[key] = stops;
      else delete doc[key];
      continue;
    }
    if (same(t[key], b[key]) || same(t[key], o[key])) {
      // Only we changed it (or we both made the same change).
      if (o[key] === undefined) delete doc[key];
      else doc[key] = o[key];
      continue;
    }
    const items = mergeItems(b[key], o[key], t[key], key === 'graphics' ? mergeGraphic : undefined);
    if (items) {
      doc[key] = key === 'graphics' ? separateNewLayers(items.value, b[key], t[key]) : items.value;
      if (items.conflict) lost.push(FIELD_LABEL[key] ?? key);
      continue;
    }
    lost.push(FIELD_LABEL[key] ?? key); // Theirs stands; `doc` already holds it.
  }
  keepCueExceptions(doc, b, o);
  // Whichever side the cues and the folders came from, and however they merged, each folder's cues
  // end up together where its first cue stands, and no folder is left named by nobody unless it was
  // made empty and still waits for its first cue.
  // A scene whose own cues both sides removed stays while another scene's cue is also in it
  // (obs-overlay-default AC-4), as a write keeps it.
  keepAlsoInScenes(doc as unknown as Pick<Show, 'folders' | 'cues'>);
  const settled = settleFolders((doc.cues ?? []) as NonNullable<Show['cues']>, doc.folders as Show['folders']);
  if (settled.changed) {
    if (doc.cues !== undefined) doc.cues = settled.cues;
    if (settled.folders.length) doc.folders = settled.folders;
    else delete doc.folders;
  }
  // D8 on the merged record: a further scene that is no longer a scene, or gone, ends here, as a
  // write ends it, so marking it again later brings nothing back.
  pruneAlsoIn(doc as unknown as Pick<Show, 'folders' | 'cues'>);
  const merged = doc as unknown as Show;
  const applied = new Map(inherited.filter(draft => cueTextKey(merged, draft.cueId) === draft.after)
    .map(draft => [draft.cueId, draft]));
  if (draftCues.size) {
    merged.cues = merged.cues?.map(cue => {
      const draft = draftCues.get(cue.id);
      if (!draft) return cue;
      draftCues.delete(cue.id);
      if (!draftTextAllowed(cue, draft, cue, merged.collections)) {
        if (!lost.includes(FIELD_LABEL.cues)) lost.push(FIELD_LABEL.cues);
        return cue;
      }
      const input = cueFieldsKey(draft);
      applied.set(cue.id, { cueId: cue.id, input, after: input });
      return overlayCueText(cue, draft);
    });
    if (draftCues.size && !lost.includes(FIELD_LABEL.cues)) lost.push(FIELD_LABEL.cues);
  }
  // W11 (interaction phase 6): a cue taken from one side cannot carry a word the merged question
  // list hides, whichever side hid it.
  // The three-way merge can reuse input cues. Keep the returned server baseline intact.
  if (merged.cues) merged.cues = merged.cues.map(cue => ({ ...cue }));
  scrubAudienceCues(merged);
  settleOgrafCues(merged, [...(ours.playoutItems ?? []), ...(theirs.playoutItems ?? [])]);
  const dropped = dropBindingsOnPreparedFields(doc as unknown as Show);
  if ((dropBindingsOnStoppedReaders(doc as unknown as Show) || dropped) && !lost.includes(FIELD_LABEL.bindings)) {
    lost.push(FIELD_LABEL.bindings);
  }
  doc.updatedAt = at;
  const appliedDrafts = [...applied.values()].flatMap(draft => {
    const after = cueTextKey(merged, draft.cueId);
    return after === null ? [] : [{ ...draft, after }];
  });
  return { doc: merged, lost, gathered: settled.changed, ...(appliedDrafts.length ? { appliedDrafts } : {}) };
}

/**
 * A POOL GRAPHIC BOTH SIDES CHANGED (live-publishing W2, designs/G1.md section 3): the three-way rule
 * runs twice, once over its design members (`template` without its own name, `savedAt`, `designAt`,
 * `graphicId`) and once over its placement (everything else, the template's name with the pool
 * name). So a design stamp or an Update on one side and a layer, adjustment, sound or name edit on
 * the other both stand; the same part changed differently on both sides is a conflict where theirs
 * stands. The template's name is always the merged pool name.
 */
function mergeGraphic(base: Item, ours: Item, theirs: Item): { item: Item; conflict: boolean } {
  type G = { template: { name?: string } & Record<string, unknown>; savedAt?: unknown; designAt?: unknown; graphicId?: unknown; name?: string } & Record<string, unknown>;
  const split = (item: Item) => {
    const { template, savedAt, designAt, graphicId, ...placement } = item as unknown as G;
    return {
      design: { template: { ...template, name: '' }, savedAt, designAt, graphicId },
      placement: { ...placement, templateName: template?.name },
    };
  };
  const [b, o, t] = [split(base), split(ours), split(theirs)];
  let conflict = false;
  const pick = <K extends 'design' | 'placement'>(part: K) => {
    if (same(o[part], b[part])) return t[part];
    if (same(t[part], b[part]) || same(t[part], o[part])) return o[part];
    conflict = true;
    return t[part];
  };
  const design = pick('design');
  const { templateName, ...placement } = pick('placement') as Record<string, unknown> & { templateName?: string };
  const name = typeof placement.name === 'string' ? placement.name : templateName;
  const item: Record<string, unknown> = { ...placement, template: { ...design.template, name } };
  for (const key of ['savedAt', 'designAt', 'graphicId'] as const) if (design[key] !== undefined) item[key] = design[key];
  return { item: item as unknown as Item, conflict };
}

/** A keyed map merged key by key: our change to a key stands where theirs left it as the base had
 *  it; where both changed one key differently, theirs stands (S12). */
function mergeKeyed(base: unknown, ours: unknown, theirs: unknown): Record<string, unknown> {
  const map = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
  const b = map(base);
  const o = map(ours);
  const out = { ...map(theirs) };
  for (const k of new Set([...Object.keys(b), ...Object.keys(o)])) {
    if (o[k] === b[k] || out[k] !== b[k]) continue;
    if (o[k] === undefined) delete out[k];
    else out[k] = o[k];
  }
  return out;
}

/**
 * A CUE'S PLACE AND SIZE EXCEPTION IS NEVER DELETED BY A MERGE (playout adjustments, "Promotion is
 * one saved operation"). A promotion writes the graphic's default and clears the cue's exception in
 * one write, but this merge is per whole item: a teammate's concurrent edit of the same pool entry
 * keeps their entry (the old default) while our cue (its exception cleared) goes in. Where our side
 * cleared a cue's exception and the default it moved onto did not survive, the exception comes back
 * as it was: left equal to the default at worst, counted on the page, and cleared by one press.
 */
function keepCueExceptions(doc: Record<string, unknown>, base: Record<string, unknown>, ours: Record<string, unknown>): void {
  type Entry = { id: string; sourceId?: string; adjust?: unknown };
  const list = (v: unknown): Entry[] => (Array.isArray(v) ? (v as Entry[]) : []);
  const cues = list(doc.cues);
  if (!cues.length) return;
  const baseCues = new Map(list(base.cues).map((c) => [c.id, c] as const));
  const ourCues = new Map(list(ours.cues).map((c) => [c.id, c] as const));
  const graphicIn = (v: unknown, id: string | undefined) => list(v).find((g) => g.id === id);
  let changed = false;
  const next = cues.map((cue) => {
    const was = baseCues.get(cue.id)?.adjust;
    const mine = ourCues.get(cue.id);
    if (cue.adjust !== undefined || was === undefined || !mine || mine.adjust !== undefined) return cue;
    const defaultBase = graphicIn(base.graphics, cue.sourceId)?.adjust;
    const defaultOurs = graphicIn(ours.graphics, cue.sourceId)?.adjust;
    const defaultKept = graphicIn(doc.graphics, cue.sourceId)?.adjust;
    if (same(defaultOurs, defaultBase) || same(defaultKept, defaultOurs)) return cue;
    changed = true;
    return { ...cue, adjust: structuredClone(was) };
  });
  if (changed) doc.cues = next;
}

/** Stopped readers by name: kept when either side has it, unless one side cleared it from `base`
 *  while the other left it as it was. */
function mergeStops(base: unknown, ours: unknown, theirs: unknown): string[] {
  const list = (v: unknown) => new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  const b = list(base);
  const o = list(ours);
  const t = list(theirs);
  return [...new Set([...t, ...o])].filter((name) => (o.has(name) && t.has(name)) || !b.has(name));
}

/** A binding on a graphic whose stopped reader may still run on the published output: dropped,
 *  whichever side made it (`ownReaderStops`, read only while published). True when one went. */
function dropBindingsOnStoppedReaders(doc: Show): boolean {
  const stops = doc.hostedSlug ? (doc.ownReaderStops ?? []) : [];
  if (!doc.bindings || !stops.some((name) => doc.bindings![name])) return false;
  const bindings = Object.fromEntries(Object.entries(doc.bindings).filter(([graphic]) => !stops.includes(graphic)));
  if (Object.keys(bindings).length > 0) doc.bindings = bindings;
  else delete doc.bindings;
  return true;
}

/**
 * A PREPARED CUE OWNS ITS VALUES (docs/work-specs/audience-flow/spec.md AC-6). Each side checked
 * the rule on its own copy (`preparedMessageField` in model/shows.ts), but one side's prepared cue
 * and the other's binding on the field it filled merge as two unrelated fields. The binding is the
 * one live route into the approved text, so it goes, whichever side made it. True when one went.
 */
function dropBindingsOnPreparedFields(doc: Show): boolean {
  if (!doc.bindings) return false;
  let dropped = false;
  const bindings: NonNullable<Show['bindings']> = {};
  for (const [graphic, fields] of Object.entries(doc.bindings)) {
    const ids = new Set(doc.graphics.filter((g) => g.name === graphic).map((g) => g.id));
    const prepared = new Set((doc.cues ?? []).filter((c) => ids.has(c.sourceId)).flatMap((c) => c.stagedFrom?.fields ?? []));
    const kept = Object.fromEntries(Object.entries(fields).filter(([field]) => !prepared.has(field)));
    if (Object.keys(kept).length !== Object.keys(fields).length) dropped = true;
    if (Object.keys(kept).length > 0) bindings[graphic] = kept;
  }
  if (!dropped) return false;
  if (Object.keys(bindings).length > 0) doc.bindings = bindings;
  else delete doc.bindings;
  return true;
}
