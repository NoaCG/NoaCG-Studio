// SHARED DATA DELIVERED WITH A PRODUCTION (docs/AGENT_SAVE.md §13): the values several graphics show
// alike, and which field follows which value, so a score typed once moves on the scorebug and on the
// full-screen result. Two additive optional fields beside a delivered production's rundown:
//
//   data:     { match: { home: { score: 0 } } }                      the tree the production STARTS from
//   bindings: { "Scorebug": { "f1": "match.home.score" } }          graphic name -> field id -> path
//
// They become the record's own `Show.data` (the seed, docs/PRODUCTION_DATA_PLAN.md) and
// `Show.bindings`, as a pack's do (packs/graphicsPack.ts). Everything is resolved before anything is
// written: a graphic that is not in the delivery, a field it does not have, and a path that finds no
// value are refused by name, because a binding that finds nothing writes nothing, silently.
//
// `sheets` beside them connects Google Sheet tabs: a path `sheet.<name>.<leaf>` follows what the page reads
// there (control/deliveredSheets.ts reads the links; `connectSheets` below makes the sources).
//
// Only a new production takes them: an existing one has its own live values, which may be on air.
//
// PURE: it imports the data tree's one grammar (./productionData.ts, itself pure) and nothing else.

import { formatValue, getPath, sourcePrefix, type JsonObject, type ProductionBindings } from './productionData.js';

export interface DeliveredData {
  data?: JsonObject;
  bindings?: ProductionBindings;
  /** The Sheet tabs some of the bindings follow, only when given. */
  sheets?: DeliveredSheet[];
}

/** How a tab's rows become values (control/sheetSource.ts `SheetShape`). */
export const SHEET_SHAPES = ['lines', 'schedule', 'standings', 'credits', 'values'] as const;
type SheetShape = (typeof SHEET_SHAPES)[number];

/** A Google Sheet tab, its link read: `name` is the step a binding's path calls it by, and its label. */
export interface DeliveredSheet {
  name: string;
  sheetId: string;
  gid: string;
  published?: boolean;
  shape: SheetShape;
}

/** A sheet as the production keeps it (model/shows.ts `SheetShowSource`). */
export interface DeliveredSource {
  id: string;
  kind: 'sheet';
  label: string;
  config: { sheetId: string; gid: string; published?: boolean; shape: SheetShape };
}

/** A starting tree is typed values, not a data set: far above any real one, and far under the body. */
export const DELIVERED_DATA_LIMITS = { characters: 100_000, depth: 20, sheets: 20 };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

const deeperThan = (value: unknown, depth: number): boolean =>
  typeof value === 'object' && value !== null && (depth === 0 || Object.values(value).some((v) => deeperThan(v, depth - 1)));

/** The two fields' shape, trimmed and with nothing empty kept - or the reason they are not that. */
export function readDeliveredData(raw: { data?: unknown; bindings?: unknown }): DeliveredData | string {
  const out: DeliveredData = {};
  if (raw.data !== undefined) {
    if (!isRecord(raw.data)) return '`data` must be an object of the shared values, such as { "match": { "home": 0 } }.';
    if (deeperThan(raw.data, DELIVERED_DATA_LIMITS.depth)) return `\`data\` is nested deeper than ${DELIVERED_DATA_LIMITS.depth} levels.`;
    if (JSON.stringify(raw.data).length > DELIVERED_DATA_LIMITS.characters) return `\`data\` holds at most ${DELIVERED_DATA_LIMITS.characters} characters.`;
    if (Object.keys(raw.data).length) out.data = raw.data as JsonObject;
  }
  if (raw.bindings !== undefined) {
    const bad = '`bindings` must be { "<graphic>": { "<field id>": "<path in data>" } }.';
    if (!isRecord(raw.bindings)) return bad;
    const bindings: Array<[string, Record<string, string>]> = [];
    for (const [graphic, fields] of Object.entries(raw.bindings)) {
      if (!isRecord(fields) || Object.values(fields).some((p) => typeof p !== 'string')) return bad;
      const paths = Object.entries(fields as Record<string, string>).map(([field, path]) => [field, path.trim()] as const);
      if (paths.length) bindings.push([graphic, Object.fromEntries(paths)]);
    }
    if (bindings.length) out.bindings = Object.fromEntries(bindings);
  }
  return out;
}

export const hasDeliveredData = (d: DeliveredData): boolean => Boolean(d.data || d.bindings || d.sheets);

/** `sheet.<name>.<leaf>` taken apart, when the delivery has sheets; null for a path in `data`. */
function sheetPath(d: DeliveredData, path: string): { name: string; leaf: string } | null {
  if (!d.sheets || !path.startsWith('sheet.')) return null;
  const [, name, ...leaf] = path.split('.');
  return { name, leaf: leaf.join('.') };
}

/** What a tab read in this shape writes (control/sheetSource.ts `listLeaves` and `keyedValues`, whose key
 *  has no dots, single spaces, and is no number). */
export const LIST_LEAVES: Record<Exclude<SheetShape, 'values'>, string[]> = { lines: ['lines'], schedule: ['lines'], credits: ['lines'], standings: ['rows', 'headers'] };
const isValueLeaf = (leaf: string): boolean => /^values\.[^.\s]+( [^.\s]+)*$/.test(leaf) && !/^values\.\d+$/.test(leaf);

function sheetPathProblem(d: DeliveredData, { name, leaf }: { name: string; leaf: string }, graphic: BindableGraphic, field: string): string | null {
  const sheet = d.sheets!.find((s) => s.name === name);
  if (!sheet) return `and no sheet is named "${name}". The sheets: ${d.sheets!.map((s) => `"${s.name}"`).join(', ')}.`;
  const takes = graphic.sheetFields && (new Map(Object.entries(graphic.sheetFields)).get(field) ?? []);
  if (takes?.length === 0) return 'which only a text, number, choice, switch or colour can.';
  if (sheet.shape === 'values') return isValueLeaf(leaf) ? null : `and a sheet read as values is followed by the name in its first column: "sheet.${name}.values.<name>", a dot in it written as a space.`;
  const leaves = LIST_LEAVES[sheet.shape];
  if (!leaves.includes(leaf)) return `and a sheet read as ${sheet.shape} has ${leaves.map((l) => `"sheet.${name}.${l}"`).join(' and ')}.`;
  if (!takes || takes.includes(`${sheet.shape}/${leaf}`)) return null;
  const own = takes.filter((t) => t !== 'values').map((t) => `"sheet.${name}.${t.split('/')[1]}" of a sheet read as ${t.split('/')[0]}`);
  return `and that field ${own.length ? `takes ${own.join(' or ')}` : 'takes no list'}, or one value of a sheet read as values.`;
}

/** The sheets as sources under ids of their own, and the bindings that name them moved to those ids. */
export function connectSheets(d: DeliveredData, mintId: () => string): { sources?: DeliveredSource[]; bindings?: ProductionBindings } {
  if (!d.sheets) return d.bindings ? { bindings: d.bindings } : {};
  const sources = d.sheets.map(({ name, sheetId, gid, published, shape }): DeliveredSource => ({ id: mintId(), kind: 'sheet', label: name, config: { sheetId, gid, ...(published ? { published } : {}), shape } }));
  const moved = (path: string) => {
    const at = sheetPath(d, path);
    return at ? `${sourcePrefix(sources.find((s) => s.label === at.name)!.id, 'sheet')}.${at.leaf}` : path;
  };
  const bindings = Object.fromEntries(Object.entries(d.bindings ?? {}).map(([graphic, fields]) => [graphic, Object.fromEntries(Object.entries(fields).map(([field, path]) => [field, moved(path)]))]));
  return { sources, bindings };
}

/** A graphic of the delivery, as its bindings see it: its fields' ids, and whether its own script
 *  still reads a Sheet (model/liveDataMark.ts), which would write the same fields a second time. */
export interface BindableGraphic {
  name: string;
  fields: readonly string[];
  ownReader: boolean;
  /** What each field that can follow a Sheet takes (control/deliveredSheets.ts `sheetFields`). The save always
   *  has it; a plan asked by a tool that does not send it leaves this check to the save. */
  sheetFields?: Record<string, string[]>;
}

/** Why these bindings cannot be made of these graphics and this data, or null. */
export function deliveredDataProblem(d: DeliveredData, graphics: readonly BindableGraphic[]): string | null {
  if (d.sheets && d.data && 'sheet' in d.data) return '`data` holds "sheet", which is where the `sheets` write. Give it another name.';
  const followed = new Set<string>();
  for (const [name, fields] of Object.entries(d.bindings ?? {})) {
    const graphic = graphics.find((g) => g.name === name);
    if (!graphic) return `The bindings name "${name}", which is not one of: ${graphics.map((g) => `"${g.name}"`).join(', ')}.`;
    if (graphic.ownReader) return `"${name}" reads a Sheet in its own code, so its fields cannot follow shared data as well.`;
    for (const [field, path] of Object.entries(fields)) {
      if (!graphic.fields.includes(field)) return `"${name}" has no field "${field}". Its fields: ${graphic.fields.join(', ')}.`;
      const at = sheetPath(d, path);
      if (at) {
        const problem = sheetPathProblem(d, at, graphic, field);
        if (problem) return `"${name}" field "${field}" follows "${path}", ${problem}`;
        followed.add(at.name);
        continue;
      }
      if (formatValue(getPath(d.data, path)) === null) return `"${name}" field "${field}" follows "${path}", and \`data\` has no value there.`;
    }
  }
  // The studio keeps a source only while something follows it.
  const idle = d.sheets?.find((s) => !followed.has(s.name));
  return idle ? `No field follows the sheet "${idle.name}". Name one in \`bindings\`, such as "sheet.${idle.name}.${idle.shape === 'values' ? 'values.<name>' : LIST_LEAVES[idle.shape][0]}".` : null;
}
