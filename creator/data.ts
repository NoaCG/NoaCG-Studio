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
import type { JsonObject, ProductionBindings } from '../src/model/productionData.ts';
import type { SpxTemplate } from '../src/model/types.ts';

type Link = { graphicId: string; field: string; column: string };
type Graphic = { id: string; template: SpxTemplate };
export type CreatorTable = ShowDataset & {
  selected: string;
  links: Link[];
  // A handle belongs to a single browser. Its opaque lookup id stays in the local
  // project. Neither the handle nor the table itself is part of a Studio pack.
  source?: { name: string; readAt: number; handleId?: string; sheet?: SheetLink };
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

/** Imports and refreshes are staged. A reordered spreadsheet must never switch
 * the selected player or redirect a binding to the next available column. */
export function importedTable(read: SheetRead, name: string, previous?: CreatorTable, handleId?: string): CreatorTable {
  if (!read.ok) throw Error('Could not read the file (' + read.error + '). Check the source and try again.');
  const [header, ...body] = read.rows.filter((row) => row.some((value) => value.trim()));
  const labels = Array.from(header ?? [], (s) => (s ?? '').trim());
  checkLabels(labels);
  if (!body.length || body.length > rowLimit) throw Error('Include a header and 1 to ' + rowLimit + ' data rows.');
  if (body.some((row) => row.slice(labels.length).some((cell) => cell.trim()))) {
    throw Error('A row has more cells than the header. Check the column names.');
  }
  let nextColumn = previous?.nextColumn ?? previous?.columns.length ?? 0;
  const columns = labels.map((label) => ({
    label,
    key: previous?.columns.find((c) => normalized(label) === normalized(c.label))?.key ?? 'c' + nextColumn++,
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
  const prior = previous?.rows.find((r) => r.id === previous.selected);
  const match =
    prior && previous && rows.find((r) => previous.columns.every((c) => r.values[c.key] === prior.values[c.key]));
  if (match && prior) match.id = prior.id;
  return {
    id: previous?.id ?? id(),
    name: previous?.name ?? name.replace(/\.[^.]+$/, ''),
    kind: 'generic',
    columns,
    rows,
    nextColumn,
    links: previous?.links ?? [],
    selected: previous ? (match?.id ?? '') : rows[0].id,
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
  const seed = new Map<string, Record<string, string>>();
  const perGraphic = new Map<string, Map<string, { path: string; text: string }>>();
  for (const table of project.tables ?? []) {
    if (!table.name.trim()) throw Error('Give the table a name.');
    checkLabels(table.columns.map((c) => c.label));
    if (!/^[\w-]+$/.test(table.id)) throw Error('This table has an invalid ID.');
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
      const cells = seed.get(table.id) ?? {};
      if (cells[column] !== undefined && cells[column] !== text) {
        throw Error('The fields linked to “' + col.label + '” need different formats. Use separate columns.');
      }
      cells[column] = text;
      seed.set(table.id, cells);
      const fields = perGraphic.get(g.id) ?? new Map();
      if (fields.has(field)) throw Error('Only one column can feed “' + f.label + '”.');
      fields.set(field, { text, path: 'creator.' + table.id + '.' + column });
      perGraphic.set(g.id, fields);
    }
  }
  return { seed, perGraphic };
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
  const { seed, perGraphic } = resolve(project);
  if (!seed.size) return {};
  const bindings = Object.fromEntries(
    project.graphics.flatMap((g) => {
      const fields = perGraphic.get(g.id);
      if (!fields) return [];
      return [[g.template.name.trim(), Object.fromEntries([...fields].map(([key, { path }]) => [key, path]))]];
    }),
  );
  return { data: { creator: Object.fromEntries(seed) }, bindings };
}
