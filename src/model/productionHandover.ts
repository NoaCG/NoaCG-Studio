// FOLDERS AND PINS HANDED OVER WITH A RUNDOWN (docs/work-specs/show-control-surfaces/spec.md AC-6):
// what an agent that builds a show gives the operator beside its cues, so the second operator does
// not rebuild them by hand. Two additive optional fields, on a graphics pack (`noacg pack`) and on a
// delivered production (`noacg save --production`):
//
//   folders: [{ name, cues: [cue labels], mode? }]    mode 'manual' (One by one, the default) or
//                                                     'together' (All together)
//   pins:    [{ cue: label } | { folder: name } |     in pin order, as the strip shows them; a graphic's
//             { graphic: name }]                        pin keeps its live controls under the monitors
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

/** How a handed-over folder plays. Play through is not offered: it takes clips and audio with their
 *  files, and a handover's cues are graphics, device messages and clips nobody has chosen a file for. */
export type HandoverMode = 'manual' | 'together';

export interface HandoverFolder {
  name: string;
  cues: string[];
  mode?: HandoverMode;
}

export type HandoverPin = { cue: string } | { folder: string } | { graphic: string };

/** What a pin names. */
export const pinTarget = (p: HandoverPin): string => ('cue' in p ? p.cue : 'folder' in p ? p.folder : p.graphic);

export interface Handover {
  folders?: HandoverFolder[];
  pins?: HandoverPin[];
}

/** One cue of the production as built: the label it is stored under and its graphic's name, or '' for a
 *  row that cues none. */
export interface HandoverRow {
  label: string;
  graphic: string;
}

/** A handover resolved to the built rows: each folder's rows (in rundown order) and each pin. */
export interface ResolvedHandover {
  folders: Array<{ name: string; mode: HandoverMode; rows: number[] }>;
  pins: Array<{ kind: 'cue'; row: number } | { kind: 'folder'; folder: number } | { kind: 'graphic'; graphic: string }>;
}

/** The most folders and pins one handover carries (a pack carries at most 400 cues). */
export const HANDOVER_LIMITS = { folders: 100, pins: 100, name: 120 };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const quoted = (s: string): string => `"${s}"`;

/**
 * Check the two fields' shape and give them back normalized: names and labels trimmed, a label a
 * folder names twice kept once, a pin given twice kept once (the profile keeps one of each), and a
 * field with nothing in it left out. Or the reason, as a sentence naming what is wrong.
 */
export function readHandover(raw: { folders?: unknown; pins?: unknown }): Handover | string {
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
          ? `Folder ${quoted(name)}: Play through ("through") is set in the studio, once its clips have their files. Use "manual" (One by one) or "together" (All together).`
          : `Folder ${quoted(name)}: \`mode\` is "manual" (One by one) or "together" (All together).`;
      }
      folders.push({ name, cues, ...(f.mode === 'together' ? { mode: 'together' as const } : {}) });
    }
    if (folders.length) out.folders = folders;
  }
  if (raw.pins !== undefined) {
    const bad = '`pins` must be a list of { cue: "<label>" }, { folder: "<name>" } or { graphic: "<name>" }.';
    if (!Array.isArray(raw.pins)) return bad;
    if (raw.pins.length > HANDOVER_LIMITS.pins) return `At most ${HANDOVER_LIMITS.pins} pins.`;
    const pins: HandoverPin[] = [];
    const seen = new Set<string>();
    for (const p of raw.pins) {
      const kinds = isRecord(p) ? (['cue', 'folder', 'graphic'] as const).filter((k) => k in p) : [];
      if (!isRecord(p) || kinds.length !== 1) return bad;
      const target = text(p[kinds[0]]);
      if (!target) return bad;
      const pin = { [kinds[0]]: target } as HandoverPin;
      const key = `${kinds[0]}:${target}`;
      if (seen.has(key)) continue;
      seen.add(key);
      pins.push(pin);
    }
    if (pins.length) out.pins = pins;
  }
  return out;
}

/** Whether a handover carries anything. */
export function hasHandover(h: Handover | undefined): boolean {
  return Boolean(h?.folders?.length || h?.pins?.length);
}

/**
 * The cues a production is built with, as a handover names them: the rundown's rows in order, each
 * by its trimmed label or, blank, its graphic's name (as the rundown is stored), then one row per
 * graphic the rundown never names, labelled with that graphic's name.
 */
export function handoverRows(rundown: ReadonlyArray<{ graphic?: string; label?: string }>, graphics: readonly string[]): HandoverRow[] {
  const rows = rundown.map((c) => ({ label: (c.label ?? '').trim() || (c.graphic ?? ''), graphic: c.graphic ?? '' }));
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
    const named = hits.map((i) => `row ${i + 1}${rows[i].graphic ? ` (${rows[i].graphic})` : ''}`);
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
  const pins: ResolvedHandover['pins'] = [];
  for (const p of h.pins ?? []) {
    if ('cue' in p) {
      const row = rowOf(p.cue, 'A pin');
      if (typeof row === 'string') return row;
      pins.push({ kind: 'cue', row });
    } else if ('graphic' in p) {
      if (!rows.some((r) => r.graphic === p.graphic)) return `A pin names the graphic ${quoted(p.graphic)}, and no graphic is named that.`;
      pins.push({ kind: 'graphic', graphic: p.graphic });
    } else {
      const folder = folders.findIndex((f) => f.name === p.folder);
      if (folder < 0) return `A pin names the folder ${quoted(p.folder)}, and no folder is named that.`;
      pins.push({ kind: 'folder', folder });
    }
  }
  return { folders, pins };
}

/** Why a handover beside this rundown cannot be made, or null: its shape, that it has the rundown
 *  it names, then every label and folder name against the cues the production is built with. The
 *  one check every door runs (the CLI's copy included) before it writes anything. */
export function handoverProblem(
  raw: { folders?: unknown; pins?: unknown },
  rundown: ReadonlyArray<{ graphic?: string; label?: string }> | undefined,
  graphics: readonly string[],
): string | null {
  const read = readHandover(raw);
  if (typeof read === 'string') return read;
  if (!hasHandover(read)) return null;
  if (!rundown?.length) return 'Folders and pins name the rundown\'s cues, so they need the rundown (`cues`).';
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
