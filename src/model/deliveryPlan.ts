// WHAT A DELIVERY WOULD DO, SAID BEFORE IT IS DONE (docs/AGENT_SAVE.md §13): the summary behind
// `noacg save a b --production <name> --plan`. It names the production, whether it is new, where the
// cues go, each graphic's layer, and which of the graphics are in that production already from an
// earlier delivery - so nobody finds a second copy after the fact.
//
// It is the delivery's own code asked without writing: an existing production is planned with
// `addedToProduction`, a new one with `deliveredProduction` (./productionDelivery.ts), so the plan
// and the save cannot disagree about a layer, a name or a refusal.
//
// A GRAPHIC THAT IS THERE ALREADY is one whose library record an earlier delivery wrote and this
// production pools: the same item identity (the same design), or the same name with another design (a
// changed one). What then happens is the person's choice, `repeat`:
//   - 'update': the same design stays as it is, a changed one replaces the design in place (every
//     cue keeps its values, layer and place), and a graphic that is not there is added;
//   - 'add': every graphic is added as new, as the first time;
//   - not said: the plan answers `ask` and the save does nothing until it is.
// A design somebody edited in the studio since the delivery is never replaced by 'update': it is
// theirs now, and the plan names it (`blocked`).
//
// PURE: no storage, no clock, no ids of its own that anyone keeps.

import type { SpxTemplate, TemplateType } from './types';
import type { HandoverFolder, HandoverPin } from './productionHandover.js';
import { hasDeliveredData } from './deliveredData.js';
import { titleText } from './htmlText.js';
import { addedToProduction, deliveredProduction, refusedOnExisting, showRows, type DeliveredCueRow, type ExistingProduction, type ProductionRequest } from './productionDelivery.js';

export type Repeat = 'update' | 'add';

/** A graphic about to be delivered: no code, only what the plan reads. */
export interface PlannedGraphic {
  name: string;
  type: TemplateType;
  /** Its fields' ids, when shared data follows them. */
  fields?: string[];
  /** Its item identity (graphicDoc.ts `GraphicOrigin.item`). */
  item?: string;
}

/** A library record a pool entry of the production links to, as much of it as the plan reads. */
export interface PooledRecord {
  id: string;
  name: string;
  type: string;
  /** Null for a record made in the studio itself: never a delivery's. */
  origin: { tool: string; item?: string } | null;
  /** Its design was changed in the studio since the delivery that wrote it. */
  edited: boolean;
  /** The caller's other productions that hold it, which a new version reaches too, and whether its
   *  design was changed in each. */
  elsewhere?: Array<{ name: string; edited: boolean }>;
}

/** What would happen to one graphic. */
export interface PlannedAction {
  name: string;
  /** `add`: new in this production. `update`: the design of `graphicId` is replaced in place.
   *  `keep`: the same design is there already, nothing to do. `ask`: it is there already and
   *  `repeat` was not given. `blocked`: an update that may not be made, `reason` says why. */
  action: 'add' | 'update' | 'keep' | 'ask' | 'blocked';
  /** The library graphic that is there already. */
  graphicId?: string;
  /** That graphic was delivered with this same design. */
  same?: boolean;
  /** Its design was changed in the studio since it was delivered. */
  edited?: true;
  /** Its name in the production, and its layer. */
  poolName: string;
  layer?: number;
  /** The layer asked for, when the graphic is there already on another one, which it keeps. */
  askedLayer?: number;
  /** The caller's other productions an update changes as well: they hold the same graphic. */
  alsoIn?: string[];
  reason?: string;
}

export interface DeliveryPlan {
  graphics: PlannedAction[];
  /** Cues the save would put in, in order. `duration`: seconds on air until it goes out by itself. */
  /** `needs`, on a row that is no graphic: a person's test or approval, or a file they choose. */
  cues: Array<{ graphic?: string; label: string; duration?: number; needs?: 'approval' | 'file' }>;
  /** Rundown rows left out because their graphic is there already and keeps its own cues. */
  cuesLeftOut: number;
  /** Where the new cues go in an existing production: next to which cue (null: it has none). */
  position?: { place: 'last' | 'first'; beside: string | null };
  /** The folders and pins asked for, as the save would make them. */
  folders: HandoverFolder[];
  pins: HandoverPin[];
  /** How many fields will follow the shared data, and how many graphics they are on. */
  bound?: { fields: number; graphics: number };
  /** What was asked for that only a new production can take, so the save is refused with it: the
   *  person makes these in the studio, or the save is sent without them. */
  onlyForNew?: Array<'folders' | 'pins' | 'data' | 'cues'>;
  /** Why the save would be refused. Nothing would be written. */
  refused?: string;
}

/** The same name, also when it was saved before titles were decoded: "Tea &amp; cake". */
const sameName = (saved: unknown, name: string): boolean => typeof saved === 'string' && (saved === name || titleText(saved) === name);

/** Whether this pooled record is an earlier delivery of `g`: the same design, or its name. */
export const deliveredBefore = (record: Pick<PooledRecord, 'name' | 'origin'>, g: PlannedGraphic): boolean =>
  record.origin !== null && ((!!g.item && record.origin.item === g.item) || sameName(record.name, g.name));

/** The pool as the plan reads it: names, layers and the library link. */
type PlannedShow = ExistingProduction & { graphics?: ReadonlyArray<{ name?: unknown; layer?: unknown; graphicId?: unknown }> };

/** The library ids a production's pool links to: the records the caller looks up for the plan. */
export function pooledGraphicIds(show: PlannedShow): string[] {
  const pool = Array.isArray(show.graphics) ? show.graphics : [];
  return [...new Set(pool.flatMap((g) => (typeof g?.graphicId === 'string' ? [g.graphicId] : [])))];
}

const list = (names: string[]) => names.map((n) => `"${n}"`).join(', ');

/**
 * Plan a delivery of `graphics` into `show`, or into a new production when it is null. `records` are
 * the caller's own live library records the pool links to, all of them. `team` is a team production, whose copies
 * a new version does not reach (the studio offers its own Update there).
 */
export function planDelivery(input: {
  show: PlannedShow | null;
  team?: boolean;
  request: ProductionRequest;
  graphics: PlannedGraphic[];
  records: PooledRecord[];
  repeat?: Repeat;
}): DeliveryPlan {
  const { show, request, graphics, repeat } = input;
  const pool = Array.isArray(show?.graphics) ? show!.graphics : [];
  const actions: PlannedAction[] = graphics.map((g, i) => {
    if (!show || repeat === 'add') return { name: g.name, action: 'add', poolName: g.name };
    const there = pool.flatMap((entry) => {
      const record = input.records.find((r) => r.id === entry?.graphicId && deliveredBefore(r, g));
      return record ? [{ entry, record }] : [];
    });
    if (!there.length) {
      // A copy whose library record is not the caller's to read (deleted since, or a teammate's) may
      // be an earlier delivery: asked about by its name, and never updated.
      const copy = pool.find((entry) => sameName(entry?.name, g.name) && typeof entry.graphicId === 'string' && !input.records.some((r) => r.id === entry.graphicId));
      if (!copy) return { name: g.name, action: 'add', poolName: g.name };
      const found = { name: g.name, same: false, poolName: g.name, ...(typeof copy.layer === 'number' ? { layer: copy.layer } : {}) };
      return repeat === undefined ? { ...found, action: 'ask' } : { ...found, action: 'blocked', reason: `The "${g.name}" in this production is not in your library, so it cannot be updated from here.` };
    }
    const match = there.find(({ record }) => !!g.item && record.origin?.item === g.item) ?? there[0];
    const same = !!g.item && match.record.origin?.item === g.item;
    const { edited } = match.record;
    const wanted = request.layers?.[i];
    const layer = typeof match.entry.layer === 'number' ? match.entry.layer : undefined;
    const found = {
      name: g.name,
      graphicId: match.record.id,
      same,
      ...(edited ? { edited } : {}),
      poolName: typeof match.entry.name === 'string' ? match.entry.name : match.record.name,
      ...(layer !== undefined ? { layer } : {}),
      ...(wanted !== undefined && layer !== undefined && wanted !== layer ? { askedLayer: wanted } : {}),
    };
    if (repeat === undefined) return { ...found, action: 'ask' };
    if (same) return { ...found, action: 'keep' };
    const others = new Set(there.map(({ record }) => record.id));
    const reason = others.size > 1
      ? `${others.size} graphics named "${g.name}" are in this production from earlier deliveries, so it is not clear which one to update.`
      : input.team
        ? 'This is a team production: open it in the studio and use its Update there.'
        : edited
          ? `"${match.record.name}" was edited in the studio since it was delivered, and updating it would lose that work.`
          : match.record.type !== g.type
            ? `"${match.record.name}" is another type of graphic (${match.record.type}).`
            : null;
    const { elsewhere } = match.record;
    const changed = elsewhere?.find((p) => p.edited);
    const why = reason ?? (changed ? `"${match.record.name}" is in "${changed.name}" too, where it was edited, and updating it would lose that work.` : null);
    return why
      ? { ...found, action: 'blocked', reason: why }
      : { ...found, action: 'update', ...(elsewhere?.length ? { alsoIn: elsewhere.map((p) => p.name) } : {}) };
  });

  // Only what is new goes through the add rules: the rest is there, with its own layer and cues. While
  // a choice is still open, the plan shows the graphics nothing has to be asked about.
  const isNew = actions.map((a) => a.action === 'add');
  const adding = graphics.filter((_, i) => isNew[i]);
  const names = new Set(adding.map((g) => g.name));
  const cues = (request.cues ?? []).filter((c) => c.graphic === undefined || names.has(c.graphic));
  const plan: DeliveryPlan = {
    graphics: actions,
    cues: [],
    cuesLeftOut: (request.cues ?? []).length - cues.length,
    folders: request.folders ?? [],
    pins: request.pins ?? [],
  };
  const followed = Object.values(request.bindings ?? {}).map((fields) => Object.keys(fields).length);
  if (followed.length) plan.bound = { fields: followed.reduce((a, b) => a + b, 0), graphics: followed.length };
  if (show) {
    const onlyForNew = [...(request.folders?.length ? ['folders' as const] : []), ...(request.pins?.length ? ['pins' as const] : []), ...(hasDeliveredData(request) ? ['data' as const] : []), ...(showRows(request).length || request.devices?.length ? ['cues' as const] : [])];
    if (onlyForNew.length) plan.onlyForNew = onlyForNew;
  }
  const asked = actions.filter((a) => a.action === 'ask');
  const blocked = actions.filter((a) => a.action === 'blocked');
  if (asked.length) {
    plan.refused = `${list(asked.map((a) => a.name))} ${asked.length === 1 ? 'is' : 'are'} in this production already${asked.every((a) => a.graphicId) ? ' from an earlier delivery' : ''}${asked.every((a) => a.same && !a.edited) ? ', with the same design' : ''}. Say whether to update what is there or to add ${asked.length === 1 ? 'it' : 'them'} again as new.`;
  } else if (blocked.length) {
    plan.refused = blocked.map((a) => a.reason).join(' ');
  }
  if (!adding.length) {
    const onlyNew = show ? refusedOnExisting(request) : null;
    if (onlyNew) plan.refused = [plan.refused, onlyNew].filter(Boolean).join(' ');
    return plan;
  }

  // Ids nobody keeps: the save mints its own.
  let n = 0;
  const mintId = () => `plan-${++n}`;
  const at = '1970-01-01T00:00:00.000Z';
  const delivering = adding.map((g) => ({
    id: g.name,
    name: g.name,
    template: { name: g.name, type: g.type, fields: [] } as unknown as SpxTemplate,
  }));
  const layers = request.layers?.filter((_, i) => isNew[i]);
  const { cues: _cues, layers: _layers, ...rest } = request;
  const partial: ProductionRequest = { ...rest, ...(layers?.length ? { layers } : {}), ...(cues.length ? { cues } : {}) };
  const labelsOf = (entries: Array<{ id: string; graphicId: string }>, rows: DeliveredCueRow[]) =>
    rows.map((c) => c.control ? { label: c.label, needs: c.control.kind === 'wanted' ? 'file' as const : 'approval' as const } : ({ graphic: entries.find((e) => e.id === c.sourceId)!.graphicId, label: c.label, ...(c.auto ? { duration: c.auto.after } : {}) }));

  if (!show) {
    const made = deliveredProduction({ id: 'plan', at, request: partial, graphics: delivering, mintId });
    plan.cues = labelsOf(made.graphics, made.cues);
    place(actions, made.graphics);
    return plan;
  }
  const added = addedToProduction({ show, at, request: partial, graphics: delivering, mintId });
  if (!added.ok) {
    plan.refused = [plan.refused, added.reason].filter(Boolean).join(' ');
    return plan;
  }
  plan.cues = labelsOf(added.graphics, added.cues);
  place(actions, added.graphics);
  const rows = Array.isArray(show.cues) ? show.cues : [];
  const beside = added.first ? rows[0] : rows[rows.length - 1];
  plan.position = { place: added.first ? 'first' : 'last', beside: beside ? (typeof beside.label === 'string' ? beside.label : '') : null };
  return plan;
}

/** The name and layer each added graphic takes in the production (`graphicId` is its own name). */
function place(actions: PlannedAction[], entries: Array<{ graphicId: string; name: string; layer: number }>): void {
  for (const a of actions) {
    const entry = a.action === 'add' ? entries.find((e) => e.graphicId === a.name) : undefined;
    if (entry) Object.assign(a, { poolName: entry.name, layer: entry.layer });
  }
}
