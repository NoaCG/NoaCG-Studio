// FOLDERS AND PINS HANDED OVER WITH A RUNDOWN (docs/work-specs/show-control-surfaces/spec.md AC-6):
// what an agent that builds a show gives the operator beside its cues, so the second operator does
// not rebuild them by hand. Two additive optional fields, on a graphics pack (`noacg pack`) and on a
// delivered production (`noacg save --production`):
//
//   folders: [{ name, cues: [cue labels], mode? }]    mode 'manual' (One by one, the default) or
//                                                     'together' (All together)
//   pins:    [{ cue: label } | { folder: name }]      in pin order, as the strip shows them
//   dashboards: [{ name, groups: [{ name?, tiles }] }]   operator dashboards
//                                                     (docs/work-specs/operator-dashboards/spec.md); a
//                                                     tile is a pin, { live: graphic name } or
//                                                     { choice: [cue labels] }
//
// A label names a cue of the production as it is BUILT (`handoverRows`): the rundown's rows, each by
// the label it is stored under, then the default row of each graphic the rundown never names. A
// label or folder name that matches nothing, or more than one, is refused naming it (and every
// match), so a handover never lands half right (`handoverProblem`). Every door reads through this one file: the studio's
// pack install (packs/graphicsPack.ts), the server's delivered production (./productionDelivery.ts,
// api/_lib/me/packageShape.ts) - and the CLI's copy (cli/src/handover.ts), which
// scripts/production-handover.test.mjs holds to the same answers.
//
// Folders keep no `collapsed`: whether a folder is open is per browser (./folderCollapse.ts).
//
// PURE and IMPORTS NOTHING, so the server typechecks it alone.

/** How a handed-over folder plays. Play through is not offered: it takes clips and audio, and a
 *  handover's cues are graphics. */
export type HandoverMode = 'manual' | 'together';

export interface HandoverFolder {
  name: string;
  cues: string[];
  mode?: HandoverMode;
}

export type HandoverPin = { cue: string } | { folder: string };

/** One tile of a handed-over dashboard: a cue or a folder, a graphic's live controls (by the graphic's
 *  name), or one choice for the cues that pick from the same list. */
export type HandoverTile = HandoverPin | { live: string } | { choice: string[] };

export interface HandoverDashboard {
  name: string;
  groups: Array<{ name: string; tiles: HandoverTile[] }>;
}

export interface Handover {
  folders?: HandoverFolder[];
  pins?: HandoverPin[];
  dashboards?: HandoverDashboard[];
}

/** One cue of the production as built: the label it is stored under and its graphic's name. */
export interface HandoverRow {
  label: string;
  graphic: string;
}

/** A handover resolved to the built rows: each folder's rows (in rundown order) and each pin. */
export interface ResolvedHandover {
  folders: Array<{ name: string; mode: HandoverMode; rows: number[] }>;
  pins: Array<{ kind: 'cue'; row: number } | { kind: 'folder'; folder: number }>;
  dashboards: Array<{ name: string; groups: Array<{ name: string; tiles: ResolvedTile[] }> }>;
}

export type ResolvedTile = { kind: 'cue'; row: number } | { kind: 'folder'; folder: number } | { kind: 'live'; graphic: string } | { kind: 'choice'; rows: number[] };

/** The most folders and pins one handover carries (a pack carries at most 400 cues). */
export const HANDOVER_LIMITS = { folders: 100, pins: 100, dashboards: 20, tiles: 200, name: 120 };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const quoted = (s: string): string => `"${s}"`;

/**
 * Check the two fields' shape and give them back normalized: names and labels trimmed, a label a
 * folder names twice kept once, a pin given twice kept once (the profile keeps one of each), and a
 * field with nothing in it left out. Or the reason, as a sentence naming what is wrong.
 */
export function readHandover(raw: { folders?: unknown; pins?: unknown; dashboards?: unknown }): Handover | string {
  const out: Handover = {};
  if (raw.folders !== undefined) {
    const bad = '`folders` must be a list of { name, cues: [cue labels], mode? }.';
    if (!Array.isArray(raw.folders)) return bad;
    if (raw.folders.length > HANDOVER_LIMITS.folders) return `At most ${HANDOVER_LIMITS.folders} folders.`;
    const folders: HandoverFolder[] = [];
    for (const [i, f] of raw.folders.entries()) {
      if (!isRecord(f)) return bad;
      const name = text(f.name);
      if (!name || name.length > HANDOVER_LIMITS.name) return `Folder ${i + 1} needs a name of 1-${HANDOVER_LIMITS.name} characters.`;
      if (!Array.isArray(f.cues) || f.cues.some((c) => typeof c !== 'string' || !c.trim())) return `Folder ${quoted(name)} needs \`cues\`: a list of cue labels.`;
      const cues = [...new Set((f.cues as string[]).map((c) => c.trim()))];
      if (!cues.length) return `Folder ${quoted(name)} names no cues.`;
      if (f.mode !== undefined && f.mode !== 'manual' && f.mode !== 'together') {
        return f.mode === 'through'
          ? `Folder ${quoted(name)}: Play through ("through") takes clips and audio, and these cues are graphics. Use "manual" (One by one) or "together" (All together).`
          : `Folder ${quoted(name)}: \`mode\` is "manual" (One by one) or "together" (All together).`;
      }
      folders.push({ name, cues, ...(f.mode === 'together' ? { mode: 'together' as const } : {}) });
    }
    if (folders.length) out.folders = folders;
  }
  if (raw.pins !== undefined) {
    const bad = '`pins` must be a list of { cue: "<label>" } or { folder: "<name>" }.';
    if (!Array.isArray(raw.pins)) return bad;
    if (raw.pins.length > HANDOVER_LIMITS.pins) return `At most ${HANDOVER_LIMITS.pins} pins.`;
    const pins: HandoverPin[] = [];
    const seen = new Set<string>();
    for (const p of raw.pins) {
      if (!isRecord(p) || ('cue' in p) === ('folder' in p)) return bad;
      const pin: HandoverPin = 'cue' in p ? { cue: text(p.cue) } : { folder: text(p.folder) };
      const target = 'cue' in pin ? pin.cue : pin.folder;
      if (!target) return bad;
      const key = `${'cue' in pin ? 'cue' : 'folder'}:${target}`;
      if (seen.has(key)) continue;
      seen.add(key);
      pins.push(pin);
    }
    if (pins.length) out.pins = pins;
  }
  if (raw.dashboards !== undefined) {
    const dashboards = readDashboards(raw.dashboards);
    if (typeof dashboards === 'string') return dashboards;
    if (dashboards.length) out.dashboards = dashboards;
  }
  return out;
}

const TILE_SHAPE = 'a tile is { cue: "<label>" }, { folder: "<name>" }, { live: "<graphic>" } or { choice: ["<cue label>"] }.';

function readDashboards(raw: unknown): HandoverDashboard[] | string {
  const bad = '`dashboards` must be a list of { name, groups: [{ name?, tiles }] }.';
  if (!Array.isArray(raw)) return bad;
  if (raw.length > HANDOVER_LIMITS.dashboards) return `At most ${HANDOVER_LIMITS.dashboards} dashboards.`;
  const out: HandoverDashboard[] = [];
  for (const [i, d] of raw.entries()) {
    if (!isRecord(d)) return bad;
    const name = text(d.name);
    if (!name || name.length > HANDOVER_LIMITS.name) return `Dashboard ${i + 1} needs a name of 1-${HANDOVER_LIMITS.name} characters.`;
    const by = `Dashboard ${quoted(name)}`;
    if (!Array.isArray(d.groups) || !d.groups.length) return `${by} needs \`groups\`: a list of { name?, tiles }.`;
    const groups: HandoverDashboard['groups'] = [];
    let count = 0;
    for (const g of d.groups) {
      if (!isRecord(g) || !Array.isArray(g.tiles)) return `${by} needs \`groups\`: a list of { name?, tiles }.`;
      const label = text(g.name);
      if (label.length > HANDOVER_LIMITS.name) return `${by}: a group name has at most ${HANDOVER_LIMITS.name} characters.`;
      const tiles: HandoverTile[] = [];
      const seen = new Set<string>();
      for (const t of g.tiles) {
        const tile = readTile(t);
        if (!tile) return `${by}: ${TILE_SHAPE}`;
        const key = JSON.stringify(tile);
        if (seen.has(key)) continue;
        seen.add(key);
        tiles.push(tile);
      }
      count += tiles.length;
      groups.push({ name: label, tiles });
    }
    if (!count) return `${by} has no tiles.`;
    if (count > HANDOVER_LIMITS.tiles) return `${by} has more than ${HANDOVER_LIMITS.tiles} tiles.`;
    out.push({ name, groups });
  }
  return out;
}

/** One tile, trimmed, or null when it is not exactly one of the four kinds. */
function readTile(t: unknown): HandoverTile | null {
  if (!isRecord(t) || Object.keys(t).length !== 1) return null;
  if (Array.isArray(t.choice)) {
    const choice = [...new Set(t.choice.map(text))];
    return choice.length && !choice.includes('') ? { choice } : null;
  }
  const cue = text(t.cue);
  const folder = text(t.folder);
  const live = text(t.live);
  return cue ? { cue } : folder ? { folder } : live ? { live } : null;
}

/** Whether a handover carries anything. */
export function hasHandover(h: Handover | undefined): boolean {
  return Boolean(h?.folders?.length || h?.pins?.length || h?.dashboards?.length);
}

/**
 * The cues a production is built with, as a handover names them: the rundown's rows in order, each
 * by its trimmed label or, blank, its graphic's name (as the rundown is stored), then one row per
 * graphic the rundown never names, labelled with that graphic's name.
 */
export function handoverRows(rundown: ReadonlyArray<{ graphic: string; label?: string }>, graphics: readonly string[]): HandoverRow[] {
  const rows = rundown.map((c) => ({ label: (c.label ?? '').trim() || c.graphic, graphic: c.graphic }));
  const covered = new Set(rundown.map((c) => c.graphic));
  for (const g of graphics) if (!covered.has(g)) rows.push({ label: g, graphic: g });
  return rows;
}

/**
 * Resolve a handover to the built rows, or the refusal naming what matched nothing or more than one.
 * Labels and names match exactly (case and all), after trimming.
 */
export function resolveHandover(rows: readonly HandoverRow[], h: Handover): ResolvedHandover | string {
  const rowOf = (label: string, by: string): number | string => {
    const hits = rows.flatMap((r, i) => (r.label === label ? [i] : []));
    if (hits.length === 1) return hits[0];
    if (!hits.length) return `${by} names the cue ${quoted(label)}, and no cue is labelled that.`;
    const named = hits.map((i) => `row ${i + 1} (${rows[i].graphic})`);
    return `${by} names the cue ${quoted(label)}, which ${hits.length} cues share: ${named.slice(0, -1).join(', ')} and ${named[named.length - 1]}. Give each its own label.`;
  };
  const folders: ResolvedHandover['folders'] = [];
  const folderOfRow = new Map<number, string>();
  for (const f of h.folders ?? []) {
    const twin = folders.find((o) => o.name === f.name);
    if (twin) return `Two folders are both named ${quoted(f.name)}. Give each its own name.`;
    const picked: number[] = [];
    for (const label of f.cues) {
      const row = rowOf(label, `Folder ${quoted(f.name)}`);
      if (typeof row === 'string') return row;
      const other = folderOfRow.get(row);
      if (other !== undefined) return `The cue ${quoted(label)} is in two folders: ${quoted(other)} and ${quoted(f.name)}. A cue is in one folder.`;
      folderOfRow.set(row, f.name);
      picked.push(row);
    }
    folders.push({ name: f.name, mode: f.mode ?? 'manual', rows: picked.sort((a, b) => a - b) });
  }
  const targetOf = (p: HandoverPin, by: string): ResolvedHandover['pins'][number] | string => {
    if ('cue' in p) {
      const row = rowOf(p.cue, by);
      return typeof row === 'string' ? row : { kind: 'cue', row };
    }
    const folder = folders.findIndex((f) => f.name === p.folder);
    return folder < 0 ? `${by} names the folder ${quoted(p.folder)}, and no folder is named that.` : { kind: 'folder', folder };
  };
  const pins: ResolvedHandover['pins'] = [];
  for (const p of h.pins ?? []) {
    const pin = targetOf(p, 'A pin');
    if (typeof pin === 'string') return pin;
    pins.push(pin);
  }
  const dashboards: ResolvedHandover['dashboards'] = [];
  for (const d of h.dashboards ?? []) {
    if (dashboards.some((o) => o.name === d.name)) return `Two dashboards are both named ${quoted(d.name)}. Give each its own name.`;
    const by = `Dashboard ${quoted(d.name)}`;
    const groups: ResolvedHandover['dashboards'][number]['groups'] = [];
    for (const g of d.groups) {
      const tiles: ResolvedTile[] = [];
      for (const t of g.tiles) {
        if ('live' in t) {
          if (!rows.some((r) => r.graphic === t.live)) return `${by} names the graphic ${quoted(t.live)}, and no graphic is named that.`;
          tiles.push({ kind: 'live', graphic: t.live });
        } else if ('choice' in t) {
          const picked: number[] = [];
          for (const label of t.choice) {
            const row = rowOf(label, by);
            if (typeof row === 'string') return row;
            picked.push(row);
          }
          tiles.push({ kind: 'choice', rows: picked });
        } else {
          const tile = targetOf(t, by);
          if (typeof tile === 'string') return tile;
          tiles.push(tile);
        }
      }
      groups.push({ name: g.name, tiles });
    }
    dashboards.push({ name: d.name, groups });
  }
  return { folders, pins, dashboards };
}

/** Why a handover beside this rundown cannot be made, or null: its shape, that it has the rundown
 *  it names, then every label and folder name against the cues the production is built with. The
 *  one check every door runs (the CLI's copy included) before it writes anything. */
export function handoverProblem(
  raw: { folders?: unknown; pins?: unknown; dashboards?: unknown },
  rundown: ReadonlyArray<{ graphic: string; label?: string }> | undefined,
  graphics: readonly string[],
): string | null {
  const read = readHandover(raw);
  if (typeof read === 'string') return read;
  if (!hasHandover(read)) return null;
  if (!rundown?.length) return `${read.folders || read.pins ? 'Folders and pins' : 'Dashboards'} name the rundown's cues, so they need the rundown (\`cues\`).`;
  const resolved = resolveHandover(handoverRows(rundown, graphics), read);
  return typeof resolved === 'string' ? resolved : null;
}

/**
 * The built rows' order once every folder stands together: each folder, in turn, gathers its rows
 * where the first of them stands, keeping their rundown order - the studio's New folder from
 * selection (./showFolders.ts `foldSelection`), so a delivered production and an installed pack put
 * the same cues in the same places. Returns the row indexes in their new order.
 */
export function gatheredOrder(count: number, resolved: ResolvedHandover): number[] {
  let order = Array.from({ length: count }, (_, i) => i);
  for (const f of resolved.folders) {
    const chosen = new Set(f.rows);
    const at = order.findIndex((r) => chosen.has(r));
    const rest = order.filter((r) => !chosen.has(r));
    order = [...rest.slice(0, at), ...order.filter((r) => chosen.has(r)), ...rest.slice(at)];
  }
  return order;
}

/** The ids a built production gave what a handover names. */
export interface BuiltIds {
  cue: (row: number) => string;
  folder: (index: number) => string;
  graphic: (name: string) => string;
  mint: () => string;
}

/** The handed-over dashboards as the production's profile stores them (./profile.ts `Dashboard`): the
 *  same record a person's own arranging writes, so either can go on from the other's. */
export function builtDashboards(resolved: ResolvedHandover, ids: BuiltIds) {
  return resolved.dashboards.map((d) => ({
    id: ids.mint(),
    name: d.name,
    groups: d.groups.map((g) => ({
      name: g.name,
      tiles: g.tiles.map((t) =>
        t.kind === 'choice' ? { kind: t.kind, cues: t.rows.map(ids.cue) }
        : t.kind === 'live' ? { kind: t.kind, id: ids.graphic(t.graphic) }
        : t.kind === 'cue' ? { kind: t.kind, id: ids.cue(t.row) }
        : { kind: t.kind, id: ids.folder(t.folder) }),
    })),
  }));
}
