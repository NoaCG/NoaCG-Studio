// THE GOOGLE SHEETS DELIVERED WITH A PRODUCTION (docs/work-specs/agent-whole-show/spec.md D1, D2): a tab by its
// link and how its rows are read, each an ordinary Sheet source of the new production
// (model/shows.ts `SheetShowSource`). Nothing is fetched: the page reads it once somebody opens the production.
//
//   "sheets": [{ "name": "results", "link": "https://docs.google.com/spreadsheets/d/<id>/edit#gid=0", "shape": "values" }]
//   "bindings": { "Winner": { "f1": "sheet.results.values.score" } }
//
// PURE: it imports the link's one reader (./sheetSource.ts) and the delivery's own types.

import { DELIVERED_DATA_LIMITS, LIST_LEAVES, SHEET_SHAPES, type DeliveredSheet } from '../model/deliveredData.js';
import { graphicListFormat, type GraphicShape } from './contentFormats.js';
import { parseSheetLink } from './sheetSource.js';

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The sheets beside a rundown, their links read, or the reason they are not that. */
export function readDeliveredSheets(raw: unknown): DeliveredSheet[] | string {
  if (raw === undefined) return [];
  const bad = '`sheets` must be a list of { name, link, shape }.';
  if (!Array.isArray(raw)) return bad;
  if (raw.length > DELIVERED_DATA_LIMITS.sheets) return `At most ${DELIVERED_DATA_LIMITS.sheets} sheets.`;
  const sheets: DeliveredSheet[] = [];
  for (const [i, s] of raw.entries()) {
    if (!isRecord(s)) return bad;
    const name = typeof s.name === 'string' ? s.name.trim() : '';
    // It is a step of a binding's path, which a dot would split.
    if (!/^[A-Za-z0-9_-]{1,60}$/.test(name)) return `Sheet ${i + 1} needs a name of letters, digits, - and _, at most 60.`;
    const stray = Object.keys(s).find((k) => !['name', 'link', 'shape'].includes(k));
    if (stray !== undefined) return `Sheet "${name}" has no \`${stray}\`. It takes \`name\`, \`link\` and \`shape\`.`;
    if (sheets.some((o) => o.name === name)) return `Two sheets are both named "${name}".`;
    if (!SHEET_SHAPES.some((shape) => shape === s.shape)) return `Sheet "${name}": \`shape\` is one of ${SHEET_SHAPES.join(', ')}.`;
    const read = parseSheetLink(typeof s.link === 'string' ? s.link : '');
    if ('error' in read) return `Sheet "${name}": \`link\` is not a Google Sheets link.`;
    if (read.link.gid === null) return `Sheet "${name}": the link names no tab. Open the tab in the browser and copy the address, which ends in gid= and a number.`;
    const tabs = new Set([...(s.link as string).matchAll(/[#&?]gid=(\d+)/g)].map((m) => m[1]));
    if (tabs.size > 1 || read.link.gid.length > 20 || read.link.sheetId.length > 200) return `Sheet "${name}": \`link\` names no one tab. Open the tab in the browser and copy the address.`;
    sheets.push({ name, shape: s.shape as DeliveredSheet['shape'], ...read.link, gid: read.link.gid });
  }
  return sheets;
}

/** The field types a Sheet's cell can fill, as Connect data offers them (./controlModel.ts `fieldDescriptors`):
 *  no picture, no hidden field and no caption or button. */
const CONNECTABLE = ['textfield', 'textarea', 'number', 'dropdown', 'checkbox', 'color'];

/**
 * What each field of a graphic can follow, as `<shape>/<leaf>`: a keyed value for any of them, and a list only
 * where the graphic draws that list, or, on a graphic whose list is not known, in a field of several lines.
 * A delivery has no preview, so this is what the studio's review would have shown.
 */
export function sheetFields(graphic: { type: GraphicShape['type']; template: { js?: string; fields: readonly { field: string; ftype: string }[] } }): Record<string, string[]> {
  // A board of names and figures takes a table, and still what it took before it did.
  const format = graphicListFormat(graphic);
  const list = format?.cells ? null : format;
  const lists = (Object.entries(LIST_LEAVES) as [string, string[]][]).flatMap(([shape, leaves]) => leaves.map((leaf) => `${shape}/${leaf}`));
  const drawn = (field: string): string[] => {
    if (field === list?.main) return [`${list.adapter}/${LIST_LEAVES[list.adapter][0]}`];
    return field === list?.headers ? [`${list.adapter}/headers`] : [];
  };
  return Object.fromEntries(graphic.template.fields.filter((f) => CONNECTABLE.includes(f.ftype)).map((f) => [f.field, ['values', ...(list ? drawn(f.field) : f.ftype === 'textarea' ? lists : [])]]));
}
