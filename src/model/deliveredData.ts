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
// Only a new production takes them: an existing one has its own live values, which may be on air.
//
// PURE: it imports the data tree's one grammar (./productionData.ts, itself pure) and nothing else.

import { formatValue, getPath, type JsonObject, type ProductionBindings } from './productionData.js';

export interface DeliveredData {
  data?: JsonObject;
  bindings?: ProductionBindings;
}

/** A starting tree is typed values, not a data set: far above any real one, and far under the body. */
export const DELIVERED_DATA_LIMITS = { characters: 100_000, depth: 20 };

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

export const hasDeliveredData = (d: DeliveredData): boolean => Boolean(d.data || d.bindings);

/** A graphic of the delivery, as its bindings see it: its fields' ids, and whether its own script
 *  still reads a Sheet (model/liveDataMark.ts), which would write the same fields a second time. */
export interface BindableGraphic {
  name: string;
  fields: readonly string[];
  ownReader: boolean;
}

/** Why these bindings cannot be made of these graphics and this data, or null. */
export function deliveredDataProblem(d: DeliveredData, graphics: readonly BindableGraphic[]): string | null {
  for (const [name, fields] of Object.entries(d.bindings ?? {})) {
    const graphic = graphics.find((g) => g.name === name);
    if (!graphic) return `The bindings name "${name}", which is not one of: ${graphics.map((g) => `"${g.name}"`).join(', ')}.`;
    if (graphic.ownReader) return `"${name}" reads a Sheet in its own code, so its fields cannot follow shared data as well.`;
    for (const [field, path] of Object.entries(fields)) {
      if (!graphic.fields.includes(field)) return `"${name}" has no field "${field}". Its fields: ${graphic.fields.join(', ')}.`;
      if (formatValue(getPath(d.data, path)) === null) return `"${name}" field "${field}" follows "${path}", and \`data\` has no value there.`;
    }
  }
  return null;
}
