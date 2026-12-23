import { fieldDescriptors } from '../src/control/controlModel.ts';
import {
  fieldValue,
  parseSheetLink,
  readSheet,
  SHEET_TIMEOUT_MS,
  type SheetLink,
  type SheetRead,
} from '../src/control/sheetSource.ts';
import { FILE_MAX_BYTES, fileFormatOf, fileRead, type FileHandleLike } from '../src/control/fileSource.ts';
import type { ShowDataset } from '../src/model/shows.ts';
import {
  flattenLeaves,
  parseDataTree,
  setPath,
  type JsonObject,
  type JsonValue,
  type ProductionBindings,
} from '../src/model/productionData.ts';
import type { SpxTemplate } from '../src/model/types.ts';

type Link = { graphicId: string; field: string; column: string };
type Graphic = { id: string; template: SpxTemplate };
export type CreatorTable = ShowDataset & {
  selected: string;
  links: Link[];
  // A producer can elect a unique column to carry row identity across refreshes.
  keyColumn?: string;
  // A handle belongs to a single browser. Its opaque lookup id stays in the local
  // project. Neither the handle nor the table itself is part of a Studio pack.
  source?: {
    name: string;
    readAt: number;
    handleId?: string;
    sheet?: SheetLink;
    // Present on a Studio JSON snapshot. Column labels are exact binding paths.
    // Preserve native scalar types where field formatting keeps their text intact.
    studio?: Record<string, number | boolean>;
  };
};
type Project = { graphics: Graphic[]; tables?: CreatorTable[] };

const id = () => 't' + crypto.randomUUID().replaceAll('-', '');
const normalized = (s: string) => s.trim().toLowerCase();
export const rowLimit = 2000;
export const columnLimit = 48;

export function bindable(graphic?: Graphic) {
  return fieldDescriptors(graphic?.template.fields ?? []).filter((f) =>
    ['text', 'lines', 'number', 'toggle', 'select'].includes(f.kind),
  );
}

export function newTable(graphic?: Graphic, generate = true): CreatorTable {
  const fields = generate ? bindable(graphic).slice(0, columnLimit) : [];
  const columns = fields.map((f, i) => ({
    key: 'c' + i,
    label:
      fields.filter((d) => normalized(d.label) === normalized(f.label)).length > 1
        ? f.label + ' (' + f.key + ')'
        : f.label,
  }));
  if (!columns.length) columns.push({ key: 'c0', label: 'Text' });
  const selected = id();
  return {
    id: id(),
    name: graphic && fields.length ? graphic.template.name : 'New table',
    kind: 'generic',
    selected,
    columns,
    nextColumn: columns.length,
    rows: [
      {
        id: selected,
        values: Object.fromEntries(columns.map((c, i) => [c.key, String(fields[i]?.defaultValue ?? '')])),
      },
    ],
    links: graphic ? fields.map((f, i) => ({ graphicId: graphic.id, field: f.key, column: columns[i].key })) : [],
  };
}

export function suggestLinks(table: CreatorTable, graphic: Graphic, others: CreatorTable[]): CreatorTable {
  const links = [...table.links];
  for (const field of bindable(graphic)) {
    const taken = (l: Link) => l.graphicId === graphic.id && l.field === field.key;
    if (links.some(taken) || others.some((t) => t.id !== table.id && t.links.some(taken))) continue;
    const matches = table.columns.filter((c) =>
      [normalized(field.label), normalized(field.key)].includes(normalized(c.label)),
    );
    if (matches.length === 1) links.push({ graphicId: graphic.id, field: field.key, column: matches[0].key });
  }
  return { ...table, links };
}

function checkLabels(labels: string[]) {
  if (!labels.length || labels.some((label) => !label.trim())) throw Error('Each column needs a name.');
  if (labels.length > columnLimit) throw Error('Choose a table with up to ' + columnLimit + ' columns.');
  if (new Set(labels.map(normalized)).size !== labels.length) throw Error('Give each column a different name.');
}

export async function readLocal(handle: FileHandleLike): Promise<SheetRead> {
  const format = fileFormatOf(handle.name);
  if (!format) throw Error('Choose a CSV, TSV or Excel (.xlsx) file.');
  return fileRead({ handle: async () => handle, format }).read(AbortSignal.timeout(10000));
}

function rowIndex(rows: CreatorTable['rows'], key: string) {
  const index = new Map<string, string>();
  for (const row of rows) {
    const value = row.values[key]?.trim();
    if (!value || index.has(value))
      throw Error('Each row needs a unique, non-empty ID. Check the source or change the ID column.');
    index.set(value, row.id);
  }
  return index;
}

function safePath(path: string) {
  const keys = path.split('.');
  if (
    keys.length > 24 ||
    ['noacgBoard', 'noacgTour'].includes(keys[0]) ||
    keys.some((k) => !k || k.trim() !== k || ['__proto__', 'constructor', 'prototype'].includes(k))
  )
    throw Error('Choose a Studio data object with ordinary field names and no dashboard state.');
}

// A single Studio value tree and a list of flat records have different semantics.
// Keep a tree's original binding paths. Never follow a moving array index as a path.
export function jsonTable(text: string, name: string, previous?: CreatorTable): CreatorTable {
  const body = text.trim();
  if (body.startsWith('[')) {
    let list: unknown[];
    try {
      list = JSON.parse(body);
    } catch {
      throw Error('Check the JSON file for syntax errors.');
    }
    if (!list.length || list.length > rowLimit) throw Error('Include 1 to ' + rowLimit + ' records in the JSON file.');
    const labels = Object.keys(list[0] ?? {});
    checkLabels(labels);
    const rows = list.map((record, i) => {
      if (
        !record ||
        typeof record !== 'object' ||
        Array.isArray(record) ||
        Object.keys(record).length !== labels.length
      )
        throw Error('Use the same fields in each JSON record.');
      return labels.map((key) => {
        const value = (record as JsonObject)[key];
        if (!Object.hasOwn(record, key) || !isScalar(value))
          throw Error('Check “' + key + '” in row ' + (i + 1) + '. Use text, a number or a boolean.');
        return String(value);
      });
    });
    return importedTable({ ok: true, rows: [labels, ...rows] }, name, previous);
  }
  const { data } = parseDataTree(body);
  if (!data || data.format === 'noacg-pack')
    throw Error('Choose a Studio data object or a list of records. For a pack, use just its data object.');
  // Reject ambiguous keys before flattening and cap traversal of untrusted trees.
  function inspect(node: JsonObject, prefix = '') {
    for (const [key, value] of Object.entries(node)) {
      if (key.includes('.')) throw Error('Remove dots from JSON field names. Studio uses dots between levels.');
      const path = prefix + key;
      safePath(path);
      if (value && typeof value === 'object' && !Array.isArray(value)) inspect(value, path + '.');
      else if (!isScalar(value))
        throw Error('Use text, numbers or booleans in a Studio data object. Import record lists separately.');
    }
  }
  inspect(data);
  const leaves = flattenLeaves(data);
  const read = { ok: true as const, rows: [leaves.map((l) => l.path), leaves.map((l) => l.text)] };
  const table = importedTable(read, name, previous, undefined, true);
  const studio: Record<string, number | boolean> = {};
  for (const [i, { value }] of leaves.entries()) {
    if (typeof value === 'number' || typeof value === 'boolean') studio[table.columns[i].key] = value;
  }
  return { ...table, source: { name, readAt: Date.now(), studio } };
}

function isScalar(value: JsonValue) {
  return typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value);
}

export async function readJsonFile(handle: FileHandleLike, previous?: CreatorTable) {
  const file = await handle.getFile();
  if (file.size > FILE_MAX_BYTES) throw Error('Choose a JSON file smaller than 1 MB.');
  return jsonTable(await file.text(), handle.name, previous);
}

/** Imports and refreshes are staged. A reordered spreadsheet must never switch
 * the selected player or redirect a binding to the next available column. */
export function importedTable(
  read: SheetRead,
  name: string,
  previous?: CreatorTable,
  handleId?: string,
  studio = false,
): CreatorTable {
  if (previous && !!previous.source?.studio !== studio)
    throw Error('The data shape changed. Import it as a new table instead.');
  if (!read.ok) throw Error('Could not read the file (' + read.error + '). Check the source and try again.');
  const [header, ...body] = studio ? read.rows : read.rows.filter((row) => row.some((value) => value.trim()));
  const labels = Array.from(header ?? [], (s) => (s ?? '').trim());
  checkLabels(labels);
  if (!body.length || body.length > rowLimit) throw Error('Include a header and 1 to ' + rowLimit + ' data rows.');
  if (body.some((row) => row.slice(labels.length).some((cell) => cell.trim()))) {
    throw Error('A row has more cells than the header. Check the column names.');
  }
  let nextColumn = previous?.nextColumn ?? previous?.columns.length ?? 0;
  const columns = labels.map((label) => ({
    label,
    key:
      previous?.columns.find((c) => (studio ? label === c.label : normalized(label) === normalized(c.label)))?.key ??
      'c' + nextColumn++,
  }));
  for (const link of previous?.links ?? []) {
    if (!columns.some((c) => c.key === link.column)) {
      const label = previous?.columns.find((c) => c.key === link.column)?.label;
      throw Error('Missing column “' + label + '”. Restore its heading or unlink the field first.');
    }
  }
  const rows = body.map((values) => ({
    id: id(),
    values: Object.fromEntries(columns.map((c, i) => [c.key, values[i] ?? ''])),
  }));
  const keyColumn = previous?.keyColumn;
  if (previous && keyColumn) {
    if (!columns.some((c) => c.key === keyColumn))
      throw Error('The row ID column is missing. Restore it before refreshing.');
    const priorIds = rowIndex(previous.rows, keyColumn);
    rowIndex(rows, keyColumn);
    for (const row of rows) row.id = priorIds.get(row.values[keyColumn].trim()) ?? row.id;
  } else if (previous && studio) {
    // A native tree is a single record. Its path, not its text, supplies identity.
    rows[0].id = previous.selected;
  } else if (previous) {
    const prior = previous.rows.find((r) => r.id === previous.selected);
    const matches = prior && rows.filter((r) => previous.columns.every((c) => r.values[c.key] === prior.values[c.key]));
    if (matches?.length === 1) matches[0].id = previous.selected;
  }
  return {
    id: previous?.id ?? id(),
    name: previous?.name ?? name.replace(/\.[^.]+$/, ''),
    kind: 'generic',
    columns,
    rows,
    nextColumn,
    links: previous?.links ?? [],
    selected: previous ? (rows.find((r) => r.id === previous.selected)?.id ?? '') : rows[0].id,
    keyColumn,
    source: { name, readAt: Date.now(), handleId },
  };
}

/** The public Sheet reader rebuilds a Google export URL from the tab ID.
 * No cookies, pasted URLs or provider tokens cross the request boundary. */
export async function sheetTable(
  source: string | SheetLink,
  previous?: CreatorTable,
  request: typeof fetch = fetch,
): Promise<CreatorTable> {
  const parsed = typeof source === 'string' ? parseSheetLink(source) : { link: source };
  if ('error' in parsed) throw Error(parsed.error);
  const read = await readSheet(
    async (url, init) => {
      const response = await request(url, { ...init, credentials: 'omit', referrerPolicy: 'no-referrer' });
      return {
        ok: response.ok,
        status: response.status,
        text: async () => {
          if (!response.ok || !response.body) return '';
          const reader = response.body.getReader();
          const decoder = new TextDecoder();
          let size = 0;
          let text = '';
          while (true) {
            const chunk = await reader.read();
            if (chunk.done) return text + decoder.decode();
            size += chunk.value.byteLength;
            if (size > FILE_MAX_BYTES) {
              await reader.cancel();
              throw Object.assign(Error(), { code: 'too_large' });
            }
            text += decoder.decode(chunk.value, { stream: true });
          }
        },
      };
    },
    parsed.link,
    AbortSignal.timeout(SHEET_TIMEOUT_MS),
  );
  if (!read.ok) throw Error('Google Sheets — ' + read.error + '. For private data, import a file instead.');
  const table = importedTable(read, 'Google Sheet', previous);
  return { ...table, source: { name: 'Google Sheet', readAt: Date.now(), sheet: parsed.link } };
}

function resolve(project: Project) {
  let data: JsonObject = {};
  const paths = new Map<string, { owner: string; text: string }>();
  const parents = new Set<string>();
  const ids = new Set<string>();
  const perGraphic = new Map<string, Map<string, { path: string; text: string }>>();
  for (const table of project.tables ?? []) {
    if (!table.name.trim()) throw Error('Give the table a name.');
    checkLabels(table.columns.map((c) => c.label));
    if (!/^[\w-]+$/.test(table.id)) throw Error('This table has an invalid ID.');
    if (ids.has(table.id)) throw Error('Two tables have the same ID.');
    ids.add(table.id);
    if (table.keyColumn) rowIndex(table.rows, table.keyColumn);
    const row = table.rows.find((r) => r.id === table.selected);
    if (!row) throw Error('Choose a row in “' + table.name + '” before saving.');
    for (const { graphicId, field, column } of table.links) {
      const g = project.graphics.find((g) => g.id === graphicId);
      const f = bindable(g).find((f) => f.key === field);
      if (!g || !f) continue;
      const col = table.columns.find((c) => c.key === column);
      if (!col || !/^c\d+$/.test(column)) throw Error('Reconnect the column for “' + f.label + '”.');
      const text = fieldValue(f, row.values[column] ?? '');
      if (text === null) throw Error('Check “' + col.label + '”. This value is not valid for “' + f.label + '”.');
      const native = table.source?.studio;
      const path = native ? col.label : 'creator.' + table.id + '.' + column;
      safePath(path);
      const owner = table.id + '.' + column;
      const ancestors = path.split('.').slice(0, -1);
      let prefix = '';
      for (const p of ancestors) {
        prefix = prefix ? prefix + '.' + p : p;
        if (paths.has(prefix)) throw Error('Studio data conflicts at “' + prefix + '”. Unlink one source.');
        parents.add(prefix);
      }
      if (parents.has(path) || (paths.has(path) && paths.get(path)?.owner !== owner))
        throw Error('Two sources write “' + path + '”. Unlink one source.');
      if (paths.has(path) && paths.get(path)?.text !== text) {
        throw Error('The fields linked to “' + col.label + '” need different formats. Use separate columns.');
      }
      paths.set(path, { owner, text });
      const raw = native?.[column];
      data = setPath(data, path, raw !== undefined && String(raw) === text ? raw : text);
      const fields = perGraphic.get(g.id) ?? new Map();
      if (fields.has(field)) throw Error('Only one column can feed “' + f.label + '”.');
      fields.set(field, { text, path });
      perGraphic.set(g.id, fields);
    }
  }
  return { data, perGraphic };
}

export function applyTables<P extends Project>(project: P, tables: CreatorTable[]): P {
  const { perGraphic } = resolve({ ...project, tables });
  const graphics = project.graphics.map((g) => {
    const changes = perGraphic.get(g.id);
    if (!changes) return g;
    const fields = g.template.fields.map((f) =>
      changes.has(f.field) ? { ...f, value: changes.get(f.field)!.text } : f,
    );
    return { ...g, template: { ...g.template, fields } };
  });
  return { ...project, tables, graphics };
}

/** A v3 pack carries only selected and linked values. Private columns, alternative
 * rows, source names and local handles must never be embedded in the delivery. */
export function productionData(project: Project): { data?: JsonObject; bindings?: ProductionBindings } {
  const { data, perGraphic } = resolve(project);
  if (!perGraphic.size) return {};
  const bindings = Object.fromEntries(
    project.graphics.flatMap((g) => {
      const fields = perGraphic.get(g.id);
      if (!fields) return [];
      return [[g.template.name.trim(), Object.fromEntries([...fields].map(([key, { path }]) => [key, path]))]];
    }),
  );
  return { data, bindings };
}
