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
// A cue goes one step further (`mergeCue`, #4125): two people in one cue who changed different
// fields both keep their edit, and a real conflict names the cue and the fields.
// A checked cue draft also has its own text baseline. When their cue still has that text, merge
// the remaining cue changes normally and apply the draft's text to that result.
//
// FOLDERS STAY WHOLE (docs/CLIP_PLAYBACK_PLAN.md §7). A folder's cues stand together in the flat cue
// list, and a merge can tear them apart - one teammate folders A and B while the other orders A, C,
// B, D - or leave a folder no cue names, or a cue naming a folder that is gone. So the merged record
// is settled at the end, whichever side each list came from, and a settle is reported as `gathered`:
// nothing of either side was replaced by it, so it is never one of the `lost` fields.
//
// DATA CONNECTIONS MERGE PER GRAPHIC AND FIELD (`mergeBindings`, #4219): two people who connect two
// graphics at once keep both, with the sources those connections follow.
//
// STOPPED SHEET READERS MERGE BY NAME (`ownReaderStops`, data-sources C6). Each name holds a graphic
// whose output may still run its own reader, so a stop either side added is kept, and one goes only
// when a side cleared it and the other still had it as in `base`. A binding the merge leaves on a
// stopped graphic goes, as on a prepared field: two writers would write it.
//
// DASHBOARD PAGES MERGE BUTTON BY BUTTON (`mergeDashboardPages`, model/dashboardPages.ts), so two people
// can arrange one page and a button moved by one of them is never there twice.
//
// A ROW CHOSEN FROM A TABLE STAYS WHOLE (./rowChoice.ts, #5372). The fields one row fills, in one cue or in
// several, all come from one side, so nobody's count for one district ends up under another one's name.
//
// Pure - no storage, no clock beyond the stamp it is given and the age of a row chosen on this page - so the one place it can be wrong is
// here, on a page of code. Its runtime imports are pure too; the `.ts` is what lets Node resolve them.

import type { Show, ShowCue } from './shows';
import { CUE_SETTINGS, cueFieldsKey, cueTakenWhole, cueTextKey, sameValue } from './rundownHistory.ts';
import { collectionFields, selectedFields, selectionReadOnly, sourceIdOf, sourceInUse, type ProductionBindings } from './productionData.ts';
import { typedReadOnly } from './ografTyped.ts';
import { settleOgrafCues } from './ografItem.ts';
import { settleFolders } from './showFolders.ts';
import { keepAlsoInScenes, pruneAlsoIn } from './obsScenes.ts';
import { freeName } from './poolIdentity.ts';
import { mergeProfiles, profileIsEmpty, withRenamedGraphics } from './profile.ts';
import { scrubAudienceCues } from './quizCues.ts';
import { mergeDashboardPages } from './dashboardPages.ts';
import { fieldKey, settleRows, withFields, type RowChoices, type RowField } from './rowChoice.ts';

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
  sources: 'the data sources',
  profile: 'the control panel layout',
  look: 'the look',
  brandId: 'the brand',
  lookApplied: 'the look being on',
  lookLogo: 'the look’s logo being on',
  ownReaderStops: 'the stopped Sheet readers',
  feedQuietMs: 'the quiet feed warning',
  dashboardPages: 'the dashboard pages',
  dashboard: 'the dashboard being on',
};

/** Fields the merge never decides: the stamp is written fresh, and `teamId` is the server's. */
const IGNORED = new Set(['updatedAt', 'version', 'teamId']);

export interface TeamShowMerge {
  doc: Show;
  /** Readable names of what this side changed and lost to the other side: one per field, and for the
   *  rundown the cues themselves (`lostCues`). */
  lost: string[];
  /** A folder the two sides had torn apart, emptied or orphaned was put back together. */
  gathered: boolean;
  /** Cues whose name and values went to the other side: a further merge of the same save keeps them
   *  so (`textLost` in), or text typed after it was sent would stand beside the teammate's. */
  textLost: string[];
  /** What this merge did with connections, for a further merge of the same save likewise. */
  connections: MergedConnections;
  /** The fields that a chosen row settled, for a further merge of the same save likewise. */
  rows: RowField[];
  appliedDrafts?: AppliedTeamCueDraft[];
}

export interface MergedConnections {
  /** The graphics whose connections went to the other side. */
  lost: string[];
  /** The sources whose settings went to the other side. */
  sources: string[];
  /** Our new graphics that took another name (`alignNames`), by id. */
  renamed: string[];
}

/** Before and after text of a native cue draft that passed the local write checks. */
export interface TeamCueDraftText {
  cueId: string;
  before: string;
  after: string;
}

/** Whether two versions hold the same. The database hands a record back with its keys in another
 *  order, which is no change: read as one, a teammate's untouched item would collide with our edit. */
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b) || sameValue(a, b);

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
  const refused: LostCue[] = [];
  doc.cues = doc.cues.map(cue => {
    if (!checkedIds.has(cue.id)) return cue;
    const baseline = fallbackById.get(cue.id);
    if (!baseline) return cue;
    const after = cueFieldsKey(cue);
    if (!drafts.some(proof => proof.cueId === cue.id && proof.after === after)
      || cueFieldsKey(baseline) === after
      || draftTextAllowed(cue, cue, baseline, doc.collections)) return cue;
    refused.push({ cue: baseline, parts: textDiffers(cue, baseline) });
    return baseline;
  });
  return lostCues(refused, doc.graphics);
}

/** A cue this side lost a change on: the cue as it stands, and which of its parts were replaced
 *  (`label`, `note`, `settings` or `value <field id>`). None when the cue was replaced or kept whole. */
interface LostCue {
  cue: Pick<ShowCue, 'label' | 'sourceId'>;
  parts: string[];
}

/** More cues or graphics than this in one merge are counted, not listed. */
const NAMED = 3;

/** The lost cues as the notice names them: `“Title” in the cue “Anna”` (#4125). */
function lostCues(lost: readonly LostCue[], graphics: Show['graphics']): string[] {
  if (lost.length > NAMED) return [`${lost.length} cues in the rundown`];
  return lost.map(({ cue, parts }) => {
    const fields = graphics?.find((g) => g.id === cue.sourceId)?.template?.fields ?? [];
    const names = parts.map((part) => {
      if (!part.startsWith(VALUE)) return `the ${part === 'label' ? 'name' : part}`;
      const field = part.slice(VALUE.length);
      return `“${fields.find((f) => f.field === field)?.title || field}”`;
    });
    const listed = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0];
    return `${listed ? `${listed} in ` : ''}the cue “${cue.label}”`;
  });
}

/** Field ids are the template's own, so a value part is told apart from the cue's name and note. */
const VALUE = 'value ';

/** Which texts of a cue differ between two versions of it: `label`, `note`, or `value <field id>`. */
function textDiffers(a: ShowCue, b: ShowCue): string[] {
  const values = [...new Set([...Object.keys(a.values ?? {}), ...Object.keys(b.values ?? {})])]
    .filter((field) => a.values?.[field] !== b.values?.[field]).map((field) => VALUE + field);
  return [...(a.label !== b.label ? ['label'] : []), ...values, ...((a.note || '') !== (b.note || '') ? ['note'] : [])];
}

/** Which of two values both sides gave one field of a cue instead of `base` is the newer: the one a
 *  press moved the figure to last on air. Null when presses do not say. */
export type AiredFirst = (cueId: string, field: string, base: string, ours: string, theirs: string) => 'ours' | 'theirs' | null;

/** Which text stands where `theirs`, a saved value that replaced `base` in a cue's field, is a count that
 *  another page made and this page heard on air: ours where it was typed or chosen here after that (it can be
 *  the same as `base`), theirs where nobody edited the field here. Null when neither is known. */
export type CountHeard = (cueId: string, field: string, base: string, ours: string, theirs: string) => 'ours' | 'theirs' | null;

const FIGURE = /^-?\d+([.,]\d+)?$/;
interface FromAir { aired: AiredFirst; counted?: CountHeard }
const fromAir = new Map<string, FromAir>();

/** The open production page answers for its production while it follows air; the answer ends with
 *  what this returns. */
export function answerFromAir(showId: string, aired: AiredFirst, counted?: CountHeard): () => void {
  const answers: FromAir = { aired, counted };
  fromAir.set(showId, answers);
  return () => {
    if (fromAir.get(showId) === answers) fromAir.delete(showId);
  };
}

/**
 * ONE CUE BOTH SIDES CHANGED (#4125): two people in one cue who changed different things both keep
 * their edit. The three-way rule runs over its name and values, its note, and each row of settings.
 *
 * THE NAME AND VALUES ARE ONE SET when they collide. Both sides changing the same field differently
 * can be two people filling the cue with two different guests, and theirs with one of our fields in
 * it would name nobody. So one shared field means theirs stands for the name and all the values.
 *
 * A FIGURE PRESSED UP ON AIR IS NOT A COLLISION (#4187): two people who score for the same team at once both put
 * their figure on air before they save it, so the later figure stands, whoever saved first.
 *
 * NOR IS A COUNT THAT OUR EDIT WAS MADE OVER (#5305): this page heard it on air, then typed or chose something
 * else, and only then met its save. Our edit is the newer, where every text their side changed is such a count.
 *
 * NOR IS A FIGURE PRESSED UP ON AIR THAT THEY LEFT ALONE, where one name was put right on both sides: theirs
 * stands for the name, and the votes counted here under it are still this row's (#5512). Not from 0, where the other name can be the next guest.
 *
 * EVERYTHING ELSE ON A CUE IS WRITTEN TOGETHER WITH ITS VALUES: a prepared message and its receipt, a
 * live candidate and the name it gave, a typed OGraf value, what the cue drives. Where either side
 * changed one of those, or a member a later version added, their whole cue stands, as it did before.
 *
 * `oneText`: this cue's name and values never hold parts of both sides, even where no field collides.
 * True for a question's result cue, written whole each time its counts are staged, and for a cue whose
 * text an earlier merge of the same save already gave to the teammate.
 */
function mergeCue(baseItem: Item, ourItem: Item, theirItem: Item, oneText: boolean, air?: FromAir): Merged {
  const aired = air?.aired;
  const [b, o, t] = [baseItem, ourItem, theirItem] as unknown as [ShowCue, ShowCue, ShowCue];
  type Members = Record<string, unknown>;
  const [bm, om, tm] = [b, o, t] as unknown as [Members, Members, Members];
  const changedOf = (side: Members, key: string) => !sameValue(side[key], bm[key]);
  if (cueTakenWhole(b, o) || cueTakenWhole(b, t)) {
    return { item: theirItem, conflict: true };
  }
  const merged: Members = { ...tm };
  const take = (key: string, value: unknown) => {
    if (value === undefined) delete merged[key];
    else merged[key] = value;
  };
  let settingsLost = false;
  for (const row of CUE_SETTINGS) {
    if (!row.some((key) => changedOf(om, key)) || row.every((key) => sameValue(om[key], tm[key]))) continue;
    if (row.some((key) => changedOf(tm, key))) settingsLost = true;
    else for (const key of row) take(key, om[key]);
  }
  const ourText = textDiffers(o, b), theirText = new Set(textDiffers(t, b)), apart = new Set(textDiffers(o, t));
  const parts: string[] = [];
  if (ourText.includes('note') && apart.has('note')) {
    if (theirText.has('note')) parts.push('note');
    else take('note', o.note);
  }
  const ours = ourText.filter((part) => {
    if (part === 'note' || !apart.has(part)) return false;
    if (oneText || !aired || !part.startsWith(VALUE) || !theirText.has(part)) return true;
    const field = part.slice(VALUE.length);
    const newer = aired(t.id, field, b.values?.[field] ?? '', o.values?.[field] ?? '', t.values?.[field] ?? '');
    if (newer === 'ours') theirText.delete(part);
    return newer !== 'theirs';
  });
  // Counted away from a figure and back to it: theirs is a figure from between.
  if (aired && !oneText) for (const part of theirText) {
    if (!part.startsWith(VALUE) || ourText.includes(part) || !apart.has(part)) continue;
    const field = part.slice(VALUE.length), own = b.values?.[field] ?? '';
    if (aired(t.id, field, own, own, t.values?.[field] ?? '') !== 'ours') continue;
    theirText.delete(part);
    ours.push(part);
  }
  const counted = oneText ? undefined : air?.counted;
  if (counted) {
    // Their changes that air has not settled above, and what stands for each.
    const open = [...theirText].filter((part) => part !== 'note' && apart.has(part) && (ours.includes(part) || !ourText.includes(part)));
    const stands = open.map((part) => {
      const field = part.slice(VALUE.length);
      return part.startsWith(VALUE) ? counted(t.id, field, b.values?.[field] ?? '', o.values?.[field] ?? '', t.values?.[field] ?? '') : null;
    });
    if (stands.every((side) => side !== null)) open.forEach((part, i) => {
      if (stands[i] !== 'ours') return;
      theirText.delete(part);
      if (!ours.includes(part)) ours.push(part);
    });
  }
  if (ours.some((part) => theirText.has(part)) || (oneText && ours.length > 0 && [...theirText].some((part) => part !== 'note'))) {
    const text = (side: ShowCue, part: string) => String(side.values?.[part.slice(VALUE.length)] ?? '');
    const names = [...theirText].filter((part) => part.startsWith(VALUE) && !( FIGURE.test(text(t, part).trim())));
    const kept = oneText || !aired || names.length !== 1 || !ours.includes(names[0]) ? [] : ours.filter((part) =>
      part.startsWith(VALUE) && parseFloat(text(b, part) || '0') !== 0
      && aired(t.id, part.slice(VALUE.length), text(b, part), text(o, part), text(t, part)) === 'ours');
    if (kept.length > 0) merged.values = { ...t.values, ...Object.fromEntries(kept.map((part) => [part.slice(VALUE.length), text(o, part)])) };
    parts.unshift(...ours.filter((part) => !kept.includes(part)));
  } else {
    const values = { ...t.values };
    for (const part of ours) {
      if (part === 'label') merged.label = o.label;
      else {
        const field = part.slice(VALUE.length);
        if (o.values?.[field] === undefined) delete values[field];
        else values[field] = o.values[field];
      }
    }
    merged.values = values;
  }
  if (settingsLost) parts.push('settings');
  return { item: merged as unknown as Item, conflict: parts.length > 0, parts };
}

type Item = { id: string };
/** One item both sides changed, merged. `parts`: which of its texts were lost (cues only). */
type Merged = { item: Item; conflict: boolean; parts?: string[] };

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
  mergeBoth?: (base: Item, ours: Item, theirs: Item) => Merged,
): { value: Item[]; lost: { item: Item; parts: string[] }[]; reordered: boolean } | null {
  const b = base ?? [];
  const o = ours ?? [];
  const t = theirs ?? [];
  if (!isItemList(b) || !isItemList(o) || !isItemList(t)) return null;
  const byId = (list: Item[]) => new Map(list.map((item) => [item.id, item]));
  const bm = byId(b);
  const om = byId(o);
  const tm = byId(t);
  /** The items our side lost a change on, and whether our new order lost to theirs. */
  const lost: { item: Item; parts: string[] }[] = [];
  let reordered = false;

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
        if (merged.conflict) lost.push({ item: merged.item, parts: merged.parts ?? [] });
        result.push(merged.item);
      } else {
        lost.push({ item: theirItem, parts: [] });
        result.push(theirItem);
      }
    } else if (baseItem) {
      // We removed it. If they changed it meanwhile, their edit is kept and the removal is the loss.
      if (!same(theirItem, baseItem)) {
        lost.push({ item: theirItem, parts: [] });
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
      if (!same(ourItem, bm.get(ourItem.id))) lost.push({ item: ourItem, parts: [] });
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
      reordered = true;
    }
  }
  return { value: result, lost, reordered };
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
 * BEFORE the merge, so the fields keyed by that name (the bindings and a live candidate recipe) move
 * with it and never land on theirs.
 *
 * ONE GRAPHIC, TWO NAMES. A graphic keeps its id through a new name: the first merge renamed ours
 * (`given`, when an edit made while that save was out still has the old one), or one side added a
 * library graphic and the production's own picture graphic moved aside (`renamePoolGraphic`, #4223).
 * Each side's connections are read under the name the merged graphic has, so neither side's go to
 * another graphic. A page from before #4223 moved the name alone: those stay under the old one.
 * Where the name one side gave it is a new graphic's on theirs, it takes the next free one.
 */
function alignNames(base: Show, ours: Show, theirs: Show, given: readonly string[]): { base: Show; ours: Show; theirs: Show; renamed: string[] } {
  const byId = (show: Show) => new Map(show.graphics.map((g) => [g.id, g]));
  const [inBase, inOurs, inTheirs] = [byId(base), byId(ours), byId(theirs)];
  const [ofBase, ofOurs, ofTheirs] = [new Map<string, string>(), new Map<string, string>(), new Map<string, string>()];
  /** The merged name of a graphic that has two, by id. */
  const settled = new Map<string, string>();
  for (const [id, was] of inBase) {
    const [our, their] = [inOurs.get(id), inTheirs.get(id)];
    if (!our || !their || (our.name === was.name && their.name === was.name)) continue;
    /** The name a side keeps this graphic's connections under. */
    const keptAs = (side: Show, name: string, sure = false) =>
      name !== was.name && (sure || side.bindings?.[name] || !side.bindings?.[was.name] || !base.bindings?.[was.name]) ? name : was.name;
    const [mine, stored] = [keptAs(ours, our.name), keptAs(theirs, their.name, given.includes(id))];
    let name = (mergeGraphic(was, our, their).item as unknown as { name: string }).name;
    let now = name === their.name ? stored : name === our.name ? mine : was.name;
    if (name !== their.name && theirs.graphics.some((g) => g.name === name)) {
      const free = freeName([...ours.graphics, ...theirs.graphics].map((g) => g.name), was.name);
      if (now === name) now = free;
      name = free;
    }
    settled.set(id, name);
    ofBase.set(was.name, now);
    ofOurs.set(mine, now);
    ofTheirs.set(stored, now);
  }
  const ourNew = (g: { id: string }) => !inBase.has(g.id) && !inTheirs.has(g.id);
  const used = new Set([...theirs.graphics, ...ours.graphics.filter((g) => !ourNew(g))].map((g) => settled.get(g.id) ?? g.name));
  const added = new Map<string, string>();
  const renamed: string[] = [];
  const graphics = ours.graphics.map((g) => {
    const isNew = ourNew(g);
    // One of before that keeps a name: only a name of ours that theirs could not take changes here.
    if (!isNew && (!settled.has(g.id) || [g.name, inTheirs.get(g.id)?.name].includes(settled.get(g.id)))) return g;
    const free = isNew ? freeName(used, g.name) : settled.get(g.id)!;
    used.add(free);
    if (free === g.name) return g;
    if (isNew) added.set(g.name, free);
    renamed.push(g.id);
    return { ...g, name: free, ...(g.template ? { template: { ...g.template, name: free } } : {}) };
  });
  if (!added.size && !ofBase.size) return { base, ours, theirs, renamed };
  const read = (side: Show, names: Map<string, string>, nameOf = (name: string) => names.get(name) ?? name, recipeOf: (name: string, id: unknown) => string = nameOf, panelOf = nameOf): Show => {
    const given = new Set(names.values());
    /** What a removed graphic left under a name that is given again goes, as in `renamePoolGraphic`. */
    const left = (name: string) => given.has(name) && !names.has(name) && !side.graphics.some((g) => g.name === name);
    return {
      ...side,
      ...(side.bindings ? { bindings: Object.fromEntries(Object.entries(side.bindings)
        .filter(([name]) => !left(name)).map(([name, fields]) => [nameOf(name), fields])) } : {}),
      ...(side.profile ? { profile: withRenamedGraphics(side.profile, (name) => (left(name) ? null : panelOf(name))) } : {}),
      ...(side.collections ? { collections: side.collections.map((recipe) => {
        const name = recipe.graphic as string, next = recipeOf(name, recipe.id);
        return next === name ? recipe : { ...recipe, graphic: next };
      }) } : {}),
    };
  };
  // What the base already held by a name belongs to a graphic before ours, unless that one moved aside.
  const ourName = (name: string, held: boolean) => ofOurs.get(name) ?? (held && !ofBase.has(name) ? name : added.get(name) ?? name);
  const recipes = new Set<unknown>((base.collections ?? []).map((recipe) => recipe.id));
  return {
    base: read(base, ofBase),
    ours: { ...read(ours, new Map([...added, ...ofOurs]), (name) => ourName(name, !!base.bindings?.[name]), (name, id) => ourName(name, recipes.has(id)),
      (name) => ourName(name, base.graphics.some((g) => g.name === name))), graphics },
    theirs: read(theirs, ofTheirs),
    renamed,
  };
}

/** Fields the publish path writes as bookkeeping: both sides publishing, or one page taking up what
 *  another published, is no edit lost. */
const PUBLISH_BOOKKEEPING = new Set(['publishedAt', 'publishedRecord', 'outputOpenedAt', 'hostedSlug', 'outputSlug', 'joinSlug', 'presenterSlug']);

/** Members of a production, and of a graphic, that are written along with another one and are nobody's
 *  edit by themselves. */
const SHOW_STAMPS = new Set([...IGNORED, ...PUBLISH_BOOKKEEPING, 'feedQuietSince']);
const GRAPHIC_STAMPS = new Set(['savedAt', 'designAt', 'updatedAt']);

/** Whether `result` holds a change of our side, made since `base`, that `theirs` does not have. A side
 *  without the member counts as empty, as the merge reads it. `stamps`: members that never count. */
function tookOurs(base: unknown, ours: unknown, theirs: unknown, result: unknown, stamps?: ReadonlySet<string>): boolean {
  if (same(ours, base) || same(result, theirs)) return false;
  if (result === undefined) return ours === undefined;
  if (ours === undefined && (result === null || typeof result !== 'object')) return false;
  const sides = [base, ours, theirs, result];
  const held = sides.filter((side) => side !== undefined);
  if (held.every(isItemList)) {
    const lists = sides.map((side) => (side ?? []) as Item[]);
    const [b, o, t, r] = lists.map((list) => new Map(list.map((item) => [item.id, item])));
    return [...new Set([...b.keys(), ...o.keys()])].some((id) => tookItem(b.get(id), o.get(id), t.get(id), r.get(id), stamps)) || tookOrder(lists);
  }
  if (held.every((side) => side !== null && typeof side === 'object' && !Array.isArray(side))) {
    const [b, o, t, r] = sides.map((side) => (side ?? {}) as Record<string, unknown>);
    return [...new Set([...Object.keys(b), ...Object.keys(o)])].some((key) => !stamps?.has(key) && tookOurs(b[key], o[key], t[key], r[key], stamps));
  }
  if (same(result, ours)) return true;
  // One list of both sides' entries (`mergeStops`): one we added, or one we took out.
  const has = (side: unknown, entry: unknown) => Array.isArray(side) && side.some((one) => same(one, entry));
  const only = (from: unknown, kept: unknown, others: unknown[]) =>
    Array.isArray(from) && from.some((entry) => has(kept, entry) && !others.some((side) => has(side, entry)));
  return only(ours, result, [base, theirs]) || only(base, theirs, [ours, result]);
}

/** The same of one item of a list. One we took out is ours only where it is gone: kept, it is their edit,
 *  whatever the merge tidied on it. */
function tookItem(base: unknown, ours: unknown, theirs: unknown, result: unknown, stamps?: ReadonlySet<string>): boolean {
  return ours === undefined ? theirs !== undefined && result === undefined : tookOurs(base, ours, theirs, result, stamps);
}

/** Whether the merged list stands in an order our side gave it. */
function tookOrder([b, o, t, r]: Item[][]): boolean {
  const all = [b, o, t, r].map((list) => new Set(list.map((item) => item.id)));
  const order = (list: Item[]) => list.map((item) => item.id).filter((id) => all.every((ids) => ids.has(id)));
  return !same(order(o), order(b)) && !same(order(r), order(t)) && same(order(r), order(o));
}

/**
 * What of our side's edit the merged record `result` holds over `theirs`, named as `lost` is (#4591).
 * What the merge tidied by itself is not our edit, so it is not named.
 */
export function putOver(base: Show, ours: Show, theirs: Show, result: Show): string[] {
  const [b, o, t, r] = [base, ours, theirs, result] as unknown as Record<string, unknown>[];
  const lists = [base, ours, theirs, result].map((show) => (show.cues ?? []) as unknown as Item[]);
  const [was, mine, stored, merged] = lists.map((list) => new Map(list.map((item) => [item.id, item as unknown as ShowCue])));
  const cues: LostCue[] = [];
  for (const id of new Set([...was.keys(), ...mine.keys()])) {
    const [bc, oc, tc, rc] = [was.get(id), mine.get(id), stored.get(id), merged.get(id)];
    if (!tookItem(bc, oc, tc, rc)) continue;
    if (!bc || !oc || !tc || !rc) {
      cues.push({ cue: (oc ?? bc)!, parts: [] });
      continue;
    }
    const [edited, over, kept] = [textDiffers(oc, bc), textDiffers(rc, tc), textDiffers(rc, oc)];
    const parts = edited.filter((part) => over.includes(part) && !kept.includes(part));
    const without = ({ label: _label, note: _note, values: _values, ...rest }: ShowCue) => rest;
    if (tookOurs(without(bc), without(oc), without(tc), without(rc))) parts.push('settings');
    cues.push({ cue: rc, parts });
  }
  const names = lostCues(cues, result.graphics);
  if (tookOrder(lists)) names.push('the order of the rundown');
  for (const key of new Set([...Object.keys(b), ...Object.keys(o)])) {
    if (key === 'cues' || SHOW_STAMPS.has(key)) continue;
    if (key === 'dashboardPages') {
      // A button's place is any page, so a list-by-list look misses our change on one they moved. What the
      // merge holds beyond theirs is ours.
      if (!same(o[key], b[key]) && !same(r[key] ?? [], t[key] ?? [])) names.push(FIELD_LABEL[key]);
      continue;
    }
    if (tookOurs(b[key], o[key], t[key], r[key], key === 'graphics' ? GRAPHIC_STAMPS : undefined)) names.push(FIELD_LABEL[key] ?? 'the production');
  }
  return [...new Set(names)];
}

/** What a merge has to know to keep a chosen row whole (./rowChoice.ts). */
export interface RowsKnown {
  /** Our last save got no answer, and `head` is somebody else's version, which may have answered it. */
  inDoubt?: boolean;
  /** For a further merge of the same save: what the first one started from and met, and what it settled. */
  first?: { base: Show; theirs: Show; rows: readonly RowField[] };
}

/**
 * Merge a refused local document onto the one a teammate saved. `at` becomes the result's
 * `updatedAt`, so the merged record reads as the newest edit it is.
 */
export function mergeTeamShow(
  start: Show, mine: Show, head: Show, at: string,
  drafts: readonly TeamCueDraftText[] = [], inherited: readonly AppliedTeamCueDraft[] = [],
  textLost: readonly string[] = [], given: MergedConnections = { lost: [], sources: [], renamed: [] },
  known: RowsKnown = {},
): TeamShowMerge {
  const back = new Set<string>();
  for (;;) {
    const settled = settleRows({ base: known.first?.base ?? start, ours: mine, theirs: known.first?.theirs ?? head }, { back, inDoubt: known.inDoubt });
    const { merge, broken } = mergeSettled(start, mine, head, at, drafts, inherited, textLost, given, known.first, settled);
    // Something else put one cue of our choice back: then all of it goes back (M4b). Each turn takes one more.
    if (!broken) return merge;
    back.add(broken);
  }
}

/** One merge, with each field that a chosen row fills taken from the side `settled` names. */
function mergeSettled(
  from: Show, mineAll: Show, headNow: Show, at: string,
  drafts: readonly TeamCueDraftText[], inherited: readonly AppliedTeamCueDraft[],
  textLost: readonly string[], given: MergedConnections, first: RowsKnown['first'], settled: RowChoices,
): { merge: TeamShowMerge; broken: string | null } {
  const textIn = (show: Show | undefined, { cueId, field }: RowField) => show?.cues?.find((c) => c.id === cueId)?.values?.[field];
  const isSettled = new Set(settled.fields.map(fieldKey));
  // What the first merge settled and nobody's choice settles now, as after a quick Undo: merged from where it started.
  const again = (first?.rows ?? []).filter((f) => !isSettled.has(fieldKey(f)));
  const winner = (f: RowField) => textIn(f.from === 'ours' ? mineAll : first?.theirs ?? headNow, f);
  const held = new Map(settled.fields.map((f) => [fieldKey(f), winner(f)]));
  /** With the settled fields alike on every side, the rest merges as if they were not there. */
  const alike = (show: Show, was?: Show) => withFields(was ? withFields(show, again, (f) => textIn(was, f)) : show, settled.fields, (f) => held.get(fieldKey(f)));
  const [start, head] = [alike(from, first?.base), alike(headNow, first?.theirs)];
  const mine = alike(mineAll);
  const draftIds = new Set(drafts.filter(({ cueId, before, after }) =>
    before !== after && cueTextKey(headNow, cueId) === before && cueTextKey(mineAll, cueId) === after
    && cueTextKey(from, cueId) !== null,
  ).map(draft => draft.cueId));
  const baselines = new Map(start.cues?.filter(cue => draftIds.has(cue.id)).map(cue => [cue.id, cue]));
  const draftCues = new Map(mine.cues?.filter(cue => draftIds.has(cue.id)).map(cue => [cue.id, cue]));
  const local = draftCues.size ? {
    ...mine,
    cues: mine.cues?.map(cue => {
      const baseline = baselines.get(cue.id);
      return baseline ? overlayCueText(cue, baseline) : cue;
    }),
  } : mine;
  const { base, ours, theirs, renamed } = alignNames(start, local, head, given.renamed);
  const doc: Record<string, unknown> = { ...theirs };
  const lost: string[] = [];
  /** Cues this side lost a change on, by id, named once the whole record is merged. */
  const cueLosses = new Map<string, LostCue>();
  /** What our side changed in a row that the saved version decides. */
  const rowLosses = new Map<string, string[]>();
  for (const f of settled.fields) {
    const [was, is] = [textIn(first?.base ?? from, f) ?? '', textIn(mineAll, f) ?? ''];
    if (f.from === 'saved' && is !== was && is !== (held.get(fieldKey(f)) ?? '')) rowLosses.set(f.cueId, [...(rowLosses.get(f.cueId) ?? []), VALUE + f.field]);
  }
  /** Sources this side lost a change on, by id. */
  const sourceLosses = new Set<string>();
  const b = base as unknown as Record<string, unknown>;
  const o = ours as unknown as Record<string, unknown>;
  const t = theirs as unknown as Record<string, unknown>;
  const oneText = new Set([...textLost, ...[base, ours, theirs].flatMap((side) => Object.values(side.resultCues ?? {}))]);
  const mergeOneCue = (was: Item, our: Item, their: Item) => mergeCue(was, our, their, oneText.has(their.id), fromAir.get(theirs.id));
  const keys = new Set([...Object.keys(b), ...Object.keys(o), ...Object.keys(t)]);
  for (const key of keys) {
    if (IGNORED.has(key) || key === 'bindings') continue; // The connections need the merged sources.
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
    // When the feed's silence counts from: the later, whichever side's choice stands.
    if (key === 'feedQuietSince') {
      const since = Math.max(Number(o[key] ?? 0), Number(t[key] ?? 0));
      if (since > 0) doc[key] = since;
      continue;
    }
    if (same(t[key], b[key]) || same(t[key], o[key])) {
      // Only we changed it (or we both made the same change).
      if (o[key] === undefined) delete doc[key];
      else doc[key] = o[key];
      continue;
    }
    // Pins, and the buttons arranged graphic by graphic: two people pinning at once keep both pins.
    const profiles = key === 'profile' ? mergeProfiles(b[key], o[key], t[key]) : null;
    if (profiles) {
      if (profileIsEmpty(profiles.profile)) delete doc[key];
      else doc[key] = profiles.profile;
      if (profiles.lost) lost.push(FIELD_LABEL[key]);
      continue;
    }
    // Pages, groups and buttons one by one, so two people can arrange one page (dashboard-pages D8).
    const dashboard = key === 'dashboardPages' ? mergeDashboardPages(b[key], o[key], t[key]) : null;
    if (dashboard) {
      if (dashboard.pages.length > 0) doc[key] = dashboard.pages;
      else delete doc[key];
      if (dashboard.lost) lost.push(FIELD_LABEL[key]);
      continue;
    }
    const items = mergeItems(b[key], o[key], t[key], key === 'graphics' ? mergeGraphic : key === 'cues' ? mergeOneCue : undefined);
    if (items) {
      doc[key] = key === 'graphics' ? separateNewLayers(items.value, b[key], t[key]) : items.value;
      if (key === 'cues') {
        for (const { item, parts } of items.lost) cueLosses.set(item.id, { cue: item as unknown as ShowCue, parts });
        if (items.reordered) lost.push('the order of the rundown');
      } else if (key === 'sources') for (const { item } of items.lost) sourceLosses.add(item.id);
      else if (items.lost.length > 0 || items.reordered) lost.push(FIELD_LABEL[key] ?? key);
      continue;
    }
    if (!PUBLISH_BOOKKEEPING.has(key)) lost.push(FIELD_LABEL[key] ?? key); // Theirs stands; `doc` already holds it.
  }
  keepCueExceptions(doc, b, o);
  // Whichever side the cues and the folders came from, and however they merged, each folder's cues
  // end up together where its first cue stands, and no folder is left named by nobody unless it was
  // made empty and still waits for its first cue.
  // A scene whose own cues both sides removed stays while another scene's cue is also in it
  // (obs-overlay-default AC-4), as a write keeps it.
  keepAlsoInScenes(doc as unknown as Pick<Show, 'folders' | 'cues'>);
  const folders = settleFolders((doc.cues ?? []) as NonNullable<Show['cues']>, doc.folders as Show['folders']);
  if (folders.changed) {
    if (doc.cues !== undefined) doc.cues = folders.cues;
    if (folders.folders.length) doc.folders = folders.folders;
    else delete doc.folders;
  }
  // D8 on the merged record: a further scene that is no longer a scene, or gone, ends here, as a
  // write ends it, so marking it again later brings nothing back.
  pruneAlsoIn(doc as unknown as Pick<Show, 'folders' | 'cues'>);
  const merged = doc as unknown as Show;
  guardMergedCueText(merged, base, ours, theirs, cueLosses);
  const applied = new Map(inherited.filter(draft => cueTextKey(merged, draft.cueId) === draft.after)
    .map(draft => [draft.cueId, draft]));
  if (draftCues.size) {
    merged.cues = merged.cues?.map(cue => {
      const draft = draftCues.get(cue.id);
      if (!draft) return cue;
      draftCues.delete(cue.id);
      if (!draftTextAllowed(cue, draft, cue, merged.collections)) {
        cueLosses.set(cue.id, { cue, parts: textDiffers(draft, cue) });
        return cue;
      }
      const typed = mineAll.cues?.find((c) => c.id === cue.id) ?? draft;
      const input = cueFieldsKey(typed);
      applied.set(cue.id, { cueId: cue.id, input, after: input });
      return overlayCueText(cue, draft);
    });
    for (const [id, cue] of draftCues) cueLosses.set(id, { cue, parts: [] });
  }
  for (const [id, parts] of rowLosses) {
    const cue = merged.cues?.find((c) => c.id === id);
    const also = cueLosses.get(id);
    // One without parts was lost whole, which says it all.
    if (cue && (!also || also.parts.length > 0)) cueLosses.set(id, { cue, parts: [...new Set([...(also?.parts ?? []), ...parts])] });
  }
  // A row that the saved version decides is never mixed either, whatever was laid over it above.
  merged.cues = withFields(merged, settled.fields.filter((f) => f.from === 'saved'), (f) => held.get(fieldKey(f))).cues;
  const holds = (f: RowField) => !merged.cues?.some((c) => c.id === f.cueId) || textIn(merged, f) === held.get(fieldKey(f));
  const broken = settled.stands.find(({ fields }) => !fields.every(holds))?.key ?? null;
  lost.unshift(...lostCues([...cueLosses.values()], merged.graphics));
  // W11 (interaction phase 6): a cue taken from one side cannot carry a word the merged question
  // list hides, whichever side hid it.
  // The three-way merge can reuse input cues. Keep the returned server baseline intact.
  if (merged.cues) merged.cues = merged.cues.map(cue => ({ ...cue }));
  scrubAudienceCues(merged);
  settleOgrafCues(merged, [...(ours.playoutItems ?? []), ...(theirs.playoutItems ?? [])]);
  const connections = { ...mergeBindings(merged, base, ours, theirs, given), renamed };
  const unconnected = new Set([...connections.lost, ...dropBindingsOnOwnedFields(merged), ...dropBindingsOnStoppedReaders(merged)]);
  settleSources(merged, base, ours, theirs, sourceLosses);
  if (sourceLosses.size) lost.push(FIELD_LABEL.sources);
  lost.push(...lostConnections([...unconnected]));
  doc.updatedAt = at;
  const appliedDrafts = [...applied.values()].flatMap(draft => {
    const after = cueTextKey(merged, draft.cueId);
    return after === null ? [] : [{ ...draft, after }];
  });
  const textGone = [...cueLosses].filter(([, { parts }]) => parts.some((part) => part === 'label' || part.startsWith(VALUE)));
  return {
    merge: { doc: merged, lost, gathered: folders.changed, textLost: textGone.map(([id]) => id), connections, rows: settled.fields, ...(appliedDrafts.length ? { appliedDrafts } : {}) },
    broken,
  };
}

/** A cue whose text now holds both sides' edits answers to the merged record, as a checked draft does:
 *  a field their recipe now fills, or a cue only a later version can write, keeps their text. */
function guardMergedCueText(merged: Show, base: Show, ours: Show, theirs: Show, losses: Map<string, LostCue>): void {
  const byId = (show: Show) => new Map(show.cues?.map((cue) => [cue.id, cue]));
  const [was, mine, stored] = [byId(base), byId(ours), byId(theirs)];
  if (merged.cues) merged.cues = merged.cues.map((cue) => {
    const [b, o, t] = [was.get(cue.id), mine.get(cue.id), stored.get(cue.id)];
    if (!b || !o || !t || same(o, b) || same(t, b)) return cue;
    const parts = textDiffers(cue, t);
    if (!parts.length || draftTextAllowed(cue, cue, t, merged.collections)) return cue;
    losses.set(cue.id, { cue: t, parts });
    return overlayCueText(cue, t);
  });
}

/**
 * A POOL GRAPHIC BOTH SIDES CHANGED (live-publishing W2, designs/G1.md section 3): the three-way rule
 * runs twice, once over its design members (`template` without its own name, `savedAt`, `designAt`,
 * `graphicId`) and once over its placement (everything else, the template's name with the pool
 * name). So a design stamp or an Update on one side and a layer, adjustment, sound or name edit on
 * the other both stand; the same part changed differently on both sides is a conflict where theirs
 * stands. The template's name is always the merged pool name.
 */
function mergeGraphic(base: Item, ours: Item, theirs: Item): Merged {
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

/** The graphics whose connections went to the other side, as the notice names them. */
function lostConnections(graphics: readonly string[]): string[] {
  if (graphics.length > NAMED) return [`the data connections of ${graphics.length} graphics`];
  return graphics.map((name) => `the data connection of “${name}”`);
}

function setBindings(doc: Show, bindings: ProductionBindings): void {
  if (Object.keys(bindings).length > 0) doc.bindings = bindings;
  else delete doc.bindings;
}

/**
 * THE CONNECTIONS, FIELD BY FIELD (#4219): each field one side connected, moved or disconnected takes
 * that side's path. Both sides changing one field differently is a collision, and then theirs stands
 * for the whole graphic: it was connected as one set, and a graphic filled from two systems nobody
 * paired would show a wrong mix on air. A connection of ours to a source whose settings went to
 * theirs goes with those settings, which may not hold what it reads. `given` is what an earlier
 * merge of the same save already gave to theirs: more of the same goes there too.
 */
function mergeBindings(doc: Show, base: Show, ours: Show, theirs: Show, given: MergedConnections): Omit<MergedConnections, 'renamed'> {
  const [b, o, t] = [base, ours, theirs].map((side) => side.bindings ?? {});
  const configIn = (side: Show, id: string) => side.sources?.find((source) => source.id === id)?.config;
  const settingsLost = (ours.sources ?? []).filter(({ id, config }) => {
    const kept = configIn(doc, id);
    return kept !== undefined && !same(config, kept) && (given.sources.includes(id) || !same(config, configIn(base, id)));
  }).map((source) => source.id);
  let out = t;
  const lost: string[] = [];
  for (const graphic of new Set([...Object.keys(b), ...Object.keys(o)])) {
    const [was, mine, stored] = [b[graphic] ?? {}, o[graphic] ?? {}, t[graphic] ?? {}];
    const changed = [...new Set([...Object.keys(was), ...Object.keys(mine)])]
      .filter((field) => mine[field] !== was[field] && mine[field] !== stored[field]);
    if (!changed.length) continue;
    if (given.lost.includes(graphic)
      || changed.some((field) => stored[field] !== was[field] || settingsLost.includes(sourceIdOf(mine[field]) ?? ''))) {
      lost.push(graphic);
      continue;
    }
    const fields = { ...stored };
    for (const field of changed) {
      if (mine[field] === undefined) delete fields[field];
      else fields[field] = mine[field];
    }
    out = { ...out, [graphic]: fields };
    if (!Object.keys(fields).length) delete out[graphic];
  }
  if (out !== t) setBindings(doc, out);
  return { lost, sources: settingsLost };
}

/**
 * A source goes with its last connection (shows.ts `pruneSources`), and each side judged that on its
 * own copy. One side dropping a source the other just connected another graphic to gets it back; one
 * the merge left without any connection goes. `losses` ends as the sources our change did not stand on.
 */
function settleSources(doc: Show, base: Show, ours: Show, theirs: Show, losses: Set<string>): void {
  const find = (side: Show, id: string) => side.sources?.find((source) => source.id === id);
  const all = doc.sources ?? [];
  const sources = all.filter((source) => sourceInUse(doc, source)
    || [ours, theirs].some((side) => { const held = find(side, source.id); return !!held && !sourceInUse(side, held); }));
  for (const id of new Set(Object.values(doc.bindings ?? {}).flatMap((fields) => Object.values(fields)).map(sourceIdOf))) {
    if (id === null || sources.some((source) => source.id === id)) continue;
    const mine = find(ours, id), source = find(theirs, id) ?? mine;
    if (!source) continue;
    sources.push(source);
    if (source === mine) losses.delete(id); // They dropped it, and our change to it stands after all.
    else if (source.kind === 'external' && source.registered && find(base, id)) losses.add(id); // We removed it by hand.
  }
  if (sources.length === all.length && sources.every((source, i) => source === all[i])) return;
  if (sources.length > 0) doc.sources = sources;
  else delete doc.sources;
}

/** A binding on a graphic whose stopped reader may still run on the published output: dropped,
 *  whichever side made it (`ownReaderStops`, read only while published). Returns those graphics. */
function dropBindingsOnStoppedReaders(doc: Show): string[] {
  const stops = doc.hostedSlug ? (doc.ownReaderStops ?? []) : [];
  const dropped = stops.filter((name) => doc.bindings?.[name]);
  if (dropped.length) setBindings(doc, Object.fromEntries(Object.entries(doc.bindings!).filter(([graphic]) => !stops.includes(graphic))));
  return dropped;
}

/**
 * A PREPARED CUE OWNS ITS VALUES (docs/work-specs/audience-flow/spec.md AC-6), and so does a cue that
 * shows a live candidate. Each side checked the rule on its own copy (`applyBindings` in
 * model/shows.ts), but one side's cue or recipe and the other's binding on the field it fills merge
 * as two unrelated fields. The binding is the one live route into that text, so it goes, whichever
 * side made it. Returns the graphics that lost one.
 */
function dropBindingsOnOwnedFields(doc: Show): string[] {
  const dropped: string[] = [];
  const bindings: ProductionBindings = {};
  for (const [graphic, fields] of Object.entries(doc.bindings ?? {})) {
    const ids = new Set(doc.graphics.filter((g) => g.name === graphic).map((g) => g.id));
    const owned = collectionFields(doc.collections, graphic);
    for (const cue of doc.cues ?? []) if (ids.has(cue.sourceId)) cue.stagedFrom?.fields?.forEach((field) => owned.add(field));
    const kept = Object.fromEntries(Object.entries(fields).filter(([field]) => !owned.has(field)));
    if (Object.keys(kept).length !== Object.keys(fields).length) dropped.push(graphic);
    if (Object.keys(kept).length > 0) bindings[graphic] = kept;
  }
  if (dropped.length) setBindings(doc, bindings);
  return dropped;
}
