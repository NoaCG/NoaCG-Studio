// What a project can start from besides a message: NoaCG's templates and kits, a person's own graphic
// packages, and projects from earlier test versions of Creator. Everything ends as ordinary graphic
// folders, made by the same route as `noacg scaffold` and `noacg validate`.
import fs from 'node:fs/promises';
import path from 'node:path';
import JSZip from 'jszip';
import { inWords } from './check.mjs';
import { fieldsOf } from './handedit.mjs';
import kits from './shared/kits.json' with { type: 'json' };
import { freshPage } from './page.mjs';
import { toCsv } from './tables.mjs';

export const KITS = kits;

/** Where NoaCG's own sets lie: the graphics, the Excel file and the picture of each. */
export const PACKS = 'https://noacg.studio/packs';

const MOST_FILES = 5000;
const MOST_BYTES = 600e6;
const OUTSIDE = 'This package names a file outside itself.';

/** @returns {Promise<string>} a folder name that is free in the project */
export async function freeName(project, name) {
  const plain = name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'graphic';
  // Windows keeps these names for itself, and "material" is Creator's.
  const wanted = /^(con|prn|aux|nul|com\d|lpt\d|material)$/.test(plain) ? `${plain}-graphic` : plain;
  const taken = new Set((await fs.readdir(project)).map((one) => one.toLowerCase()));
  for (let n = 1; ; n += 1) if (!taken.has(n === 1 ? wanted : `${wanted}-${n}`)) return n === 1 ? wanted : `${wanted}-${n}`;
}

const inside = (folder, name) => {
  const at = path.join(folder, ...name.split(/[\\/]/));
  if (!at.startsWith(folder + path.sep)) throw new Error(OUTSIDE);
  return at;
};

async function put(folder, files) {
  // Every name is looked at before the first file is written.
  const all = [...files].map(([name, data]) => [inside(folder, name), data]);
  for (const [at, data] of all) {
    await fs.mkdir(path.dirname(at), { recursive: true });
    await fs.writeFile(at, data);
  }
}

/** @returns {Promise<Map<string, Buffer>>} by name, without a folder that holds all of them */
async function unpack(bytes) {
  const zip = await JSZip.loadAsync(bytes).catch(() => { throw new Error('This ZIP cannot be opened. It may be damaged.'); });
  // A Mac puts notes of its own beside the files.
  const entries = Object.values(zip.files).filter((one) => !one.dir).map((entry) => ({ entry, name: entry.unsafeOriginalName ?? entry.name })).filter(({ name }) => !/(^|[\\/])(__MACOSX[\\/]|\._|\.DS_Store$)/.test(name));
  const size = entries.reduce((sum, { entry }) => sum + Number(entry._data?.uncompressedSize ?? 0), 0);
  if (entries.length > MOST_FILES || size > MOST_BYTES) throw new Error('This ZIP is too large for one project.');
  const names = entries.map(({ name }) => name.replaceAll('\\', '/'));
  if (names.some((name) => /^\/|^[a-z]:|(^|\/)\.\.(\/|$)/i.test(name))) throw new Error(OUTSIDE);
  const top = names[0]?.split('/')[0];
  const cut = names.every((name) => name.startsWith(`${top}/`)) ? top.length + 1 : 0;
  const files = new Map();
  for (const [i, { entry }] of entries.entries()) files.set(names[i].slice(cut), await entry.async('nodebuffer'));
  return files;
}

const dataOf = (asset) => {
  const found = /^data:[^,]*?(;base64)?,([\s\S]*)$/.exec(asset.data ?? '');
  if (!found) throw new Error(`The file ${asset.path} of this graphic is not in the package.`);
  return found[1] ? Buffer.from(found[2], 'base64') : Buffer.from(decodeURIComponent(found[2]));
};

/** A graphic as a pack or an old project holds it, in the form that NoaCG's exporter takes. */
function templateOf(one) {
  const { name, type = 'blank', html, css = '', js = '', assets = [], fps = 25 } = one;
  if (typeof name !== 'string' || typeof html !== 'string') throw new Error('This file holds a graphic without its page.');
  let settings = {};
  try { ({ DataFields: settings.none, ...settings } = JSON.parse(/SPXGCTemplateDefinition\s*=\s*(\{[\s\S]*?\})\s*;?\s*<\/script>/.exec(html)[1])); } catch { /* the exporter says what is wrong */ }
  for (const asset of assets) dataOf(asset);
  const { width = 1920, height = 1080 } = one.resolution ?? {};
  return {
    name, type, html, css, js, fps, layers: one.layers ?? [], assets: assets.map(({ path: at, data }) => ({ path: at, data })),
    resolution: { width, height, label: `${width}×${height}` }, fields: one.fields ?? fieldsOf(html), settings: one.settings ?? settings,
  };
}

/** An old project, by the form of its saved file. */
const isOld = (raw) => Boolean(raw && Array.isArray(raw.graphics) && typeof raw.title === 'string' && Number.isInteger(raw.rev) && raw.graphics.every((one) => one?.template));

/** An old project's tables in today's form. A graphic takes its values from one table. */
function oldTables({ tables = [], graphics }) {
  return tables.filter((table) => table?.columns?.length && table.rows?.length).map((table) => {
    const label = (key) => table.columns.find((one) => one.key === key)?.label;
    const key = table.keyColumn ?? table.columns.find((one) => { const cells = table.rows.map((row) => row.values[one.key]); return cells.every(Boolean) && new Set(cells).size === cells.length; })?.key;
    const row = table.rows.find((one) => one.id === table.selected);
    const cells = (one) => table.columns.map((column) => String(one.values[column.key] ?? ''));
    const mark = row && (key ? { column: label(key), value: String(row.values[key]).trim() } : { cells: cells(row) });
    const links = graphics.flatMap((graphic, at) => {
      const columns = Object.fromEntries((table.links ?? []).filter((one) => one.graphicId === graphic.id && label(one.column)).map((one) => [one.field, label(one.column)]));
      return Object.keys(columns).length && mark ? [{ at, columns, row: mark }] : [];
    });
    return { name: String(table.name), csv: toCsv([table.columns.map((one) => one.label), ...table.rows.map(cells)]), links, ...(table.source?.sheet && { sheet: table.source.sheet }) };
  });
}

const fromOld = (raw) => ({ title: raw.title, graphics: raw.graphics.map(({ template }) => ({ name: template.name, template: templateOf(template) })), tables: oldTables(raw) });

function fromJson(text) {
  let raw;
  try { raw = JSON.parse(text); } catch { return null; }
  if (raw?.format === 'noacg-pack' && Array.isArray(raw.graphics)) return { title: raw.name, graphics: raw.graphics.map((one) => ({ name: one.name, template: templateOf(one) })), tables: [], ...(raw.cues?.length && { note: 'The graphics are here. The rundown of this package is not: Creator has none.' }) };
  return isOld(raw) ? fromOld(raw) : null;
}

/**
 * A package or an old project, read and not yet written.
 * @returns {Promise<{ title: string, graphics: { name: string, files?: Map<string, Buffer>, template?: object }[], tables: object[], note?: string }|null>} null for a file that is something else
 */
export async function readPackage(file) {
  const name = path.basename(file);
  if (/\.json$/i.test(name)) return fromJson((await fs.readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
  if (!/\.zip$/i.test(name)) return null;
  const files = await unpack(await fs.readFile(file));
  const names = [...files.keys()];
  // The page of a graphic is in the highest folder that has one. Several folders are several graphics.
  // A whole show from NoaCG has pages to control it above its graphics, which are none.
  const folderOf = (one) => one.split('/').slice(0, -1).join('/');
  const shows = names.filter((one) => /(^|\/)show_controlpanel\.s?html$/i.test(one)).map(folderOf);
  const pages = names.filter((one) => /\.html?$/i.test(one) && !/(^|\/)controlpanel\.html$/i.test(one) && !shows.includes(folderOf(one)));
  const folders = [...new Set(pages.map(folderOf))].filter((one, _, every) => !every.some((other) => other !== one && (other === '' || one.startsWith(`${other}/`))));
  if (folders.length) {
    return { title: name.replace(/\.zip$/i, ''), tables: [], graphics: folders.map((folder) => {
      const title = folder.split('/').at(-1) || name.replace(/\.zip$/i, '');
      const inside = names.filter((one) => !folder || one.startsWith(`${folder}/`)).map((one) => [folder ? one.slice(folder.length + 1) : one, files.get(one)]);
      const top = inside.map(([one]) => one).filter((one) => /^[^/]+\.html?$/i.test(one) && one !== 'controlpanel.html');
      const manifest = inside.map(([one]) => one).find((one) => /^[^/]+\.ograf\.json$/i.test(one))?.replace(/\.ograf\.json$/i, '');
      if (top.length > 1 && !top.some((one) => one.replace(/\.html?$/i, '') === manifest)) throw new Error(`"${title}" has several pages (${top.join(', ')}), and nothing in it says which one is the graphic. Keep only that page and try again.`);
      return { name: title, files: new Map(inside.map(([one, data]) => [/^[^/]+\.htm$/i.test(one) ? `${one}l` : one, data])) };
    }) };
  }
  // Saved projects: the newest state of each.
  const saved = new Map();
  for (const one of names.filter((at) => /\.json$/i.test(at)).sort()) {
    const found = fromJson(files.get(one).toString('utf8'));
    if (found) saved.set(one.split('/').slice(0, -1).join('/') || one, found);
  }
  if (saved.size) return { title: [...saved.values()][0].title, graphics: [...saved.values()].flatMap((one) => one.graphics), tables: [...saved.values()].length === 1 ? [...saved.values()][0].tables : [] };
  throw new Error(names.some((one) => /\.ograf\.json$/i.test(one))
    ? 'This OGraf graphic comes without a page that can be edited. It plays in Studio, but Creator cannot change it.'
    : 'There is no graphic in this ZIP.');
}

/**
 * The chosen graphics of a set, and the Excel file that fills them.
 * @param {{ set: string, sheet: string, name: string }} kit
 * @param {string[]} names of its graphics
 * @param {typeof fetch} request
 */
export async function readSet(kit, names, request = fetch) {
  const get = async (at) => {
    const answer = await request(`${PACKS}/${at}`, { credentials: 'omit' }).catch(() => null);
    if (!answer?.ok) throw new Error(`${kit.name} could not be loaded. Check the internet connection and try again.`);
    return Buffer.from(await answer.arrayBuffer());
  };
  const [pack, workbook] = await Promise.all([get(`${kit.set}.noacgpack.json`), get(`${kit.sheet}-example.xlsx`)]);
  const all = fromJson(pack.toString('utf8'))?.graphics ?? [];
  const graphics = names.map((name) => all.find((one) => one.name === name));
  // The set on the site can be newer than this Creator.
  if (graphics.includes(undefined)) throw new Error(`${kit.name} has changed since this Creator was made. Get the newest Creator.`);
  return { graphics, workbook };
}

/** Opens NoaCG's own maker once for several graphics. */
export async function maker() {
  const [{ BridgeClient }, { closeBrowser }] = await Promise.all([import('@noacg/cli/dist/bridgeClient.js'), import('@noacg/cli/dist/browser.js')]);
  const bridge = await BridgeClient.connect().catch(async ({ message }) => {
    await closeBrowser();
    throw new Error(inWords(message));
  });
  return {
    /** @param {{ type: string, design: string, name: string, palette?: string }} one */
    scaffold: async ({ type, design, name, palette }) => (await bridge.scaffold({ type, design, name, ...(palette && { style: { palette } }) })).template,
    files: async (template) => unpack(await bridge.exportPackage(template)),
    close: async () => { await bridge.close(); await closeBrowser(); void freshPage(); },
  };
}

/**
 * Writes graphics as folders of a project. All of them, or none.
 * @param {{ name: string, files?: Map<string, Buffer>, template?: object, type?: string }[]} graphics
 * @param {{ make: typeof maker, progress?: (done: number, all: number) => void }} options
 * @returns {Promise<string[]>} the folders
 */
export async function write(project, graphics, { make = maker, progress = () => {} } = {}) {
  const made = [];
  const open = graphics.some((one) => !one.files) ? await make() : null;
  try {
    for (const [i, one] of graphics.entries()) {
      progress(i + 1, graphics.length);
      const files = one.files ?? await open.files(one.template ?? await open.scaffold(one));
      const folder = await freeName(project, one.name);
      made.push(folder);
      await put(path.join(project, folder), files);
    }
  } catch (error) {
    for (const folder of made) await fs.rm(path.join(project, folder), { recursive: true, force: true, maxRetries: 5 });
    throw error;
  } finally { await open?.close(); }
  return made;
}

/** Projects of the earlier test versions on this computer. They are only read. */
export async function oldProjects(folder) {
  const found = [];
  for (const id of await fs.readdir(folder).catch(() => [])) {
    if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) continue;
    const revisions = (await fs.readdir(path.join(folder, id)).catch(() => [])).filter((name) => /^\d{10}\.json$/.test(name)).sort();
    const file = revisions.length && path.join(folder, id, revisions.at(-1));
    try {
      const raw = JSON.parse(await fs.readFile(file, 'utf8'));
      if (isOld(raw) && raw.graphics.length) found.push({ id, name: raw.title, file, opened: new Date(raw.updated ?? 0).toISOString() });
    } catch { /* one that cannot be read must not hide the others */ }
  }
  return found;
}
