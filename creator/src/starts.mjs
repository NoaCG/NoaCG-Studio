// What a project can start from besides a message: NoaCG's templates and kits, a person's own graphic
// packages, and projects from earlier test versions of Creator. Everything ends as ordinary graphic
// folders, made by the same route as `noacg scaffold` and `noacg validate`.
import fs from 'node:fs/promises';
import path from 'node:path';
import JSZip from 'jszip';
import { BASICS, basics } from './basics.mjs';
import { showIn } from './backup.mjs';
import { openBridge } from './bridge.mjs';
import { asksFor, inLetters, leftOut, READ, sorted, topOf } from './elsewhere.mjs';
import { fieldsOf, hasBrokenList, withDefault } from './handedit.mjs';
import { marked, markedAnew } from './layers.mjs';
import kits from './shared/kits.json' with { type: 'json' };
import { toCsv } from './tables.mjs';
import { OUTSIDE, readZip } from './zip.mjs';

/** Basics first: whoever needs only names and a title finds it at once. */
export const KITS = [BASICS, ...kits];

const BROKEN = 'This OGraf graphic is not complete: its script is missing, or its manifest cannot be read.';

/** Where NoaCG's own sets lie: the graphics, the Excel file and the picture of each. */
export const PACKS = 'https://noacg.studio/packs';

/** @param {string[]} [used] names that are not free although nothing is there
 *  @returns {Promise<string>} a folder name that is free in the project */
export async function freeName(project, name, used = []) {
  const plain = name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'graphic';
  // Windows keeps these names for itself, and "material" is Creator's.
  const wanted = /^(con|prn|aux|nul|com\d|lpt\d|material)$/.test(plain) ? `${plain}-graphic` : plain;
  const taken = new Set([...used, ...await fs.readdir(project)].map((one) => one.toLowerCase()));
  for (let n = 1; ; n += 1) if (!taken.has(n === 1 ? wanted : `${wanted}-${n}`)) return n === 1 ? wanted : `${wanted}-${n}`;
}

const inside = (folder, name) => {
  const at = path.join(folder, ...name.split(/[\\/]/));
  if (!at.startsWith(folder + path.sep)) throw new Error(OUTSIDE);
  return at;
};

export async function put(folder, files) {
  // Every name is looked at before the first file is written.
  const all = [...files].map(([name, data]) => [inside(folder, name), data]);
  for (const [at, data] of all) {
    await fs.mkdir(path.dirname(at), { recursive: true });
    await fs.writeFile(at, data);
  }
}

/** @returns {Promise<{ files: Map<string, Buffer>, top: string, out: string[], told: string[], templates: object[], ours: string[], pages: object[] }>}
 *   `files` by name, without the folder that holds all of them. `templates`: what in it was made elsewhere. Any page is that,
 *   where nothing says more. `ours` and `pages`: those in NoaCG's form, and those beside them that are not */
async function unpack(bytes) {
  const all = await readZip(bytes);
  const { out, told } = leftOut(all.keys());
  const names = [...all.keys()].filter((name) => !out.includes(name));
  const top = topOf(names);
  const inside = new Map(names.map((name) => [name.slice(top.length), all.get(name)]));
  const { templates, pages, ours } = sorted([...inside.keys()], (name) => {
    if (inside.get(name).length > READ) throw new Error(`${JSON.stringify(name.split('/').at(-1))} in this ZIP is too large for a page.`);
    return inLetters(inside.get(name));
  });
  return { files: inside, top, out, told, templates: templates.length || ours.length ? templates : pages, ours, pages };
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

const layerIn = ({ template }) => Number(template.settings.playlayer);
/** One of a set, with the layer that the set gives it, and whether others of the whole set share that one. */
const ofSet = (set, all, one) => ({ name: one.name, template: one.template, place: { set, layer: layerIn(one), ...(all.filter((other) => layerIn(other) === layerIn(one)).length > 1 && { shared: true }) } });

/** The chosen graphics of Basics, in the person's colors. They need no download. */
export function readBasics(designs, look) {
  const read = (which) => basics(which, look).map((one) => ({ name: one.name, template: templateOf(one) }));
  const all = read(BASICS.graphics.map(({ design }) => design));
  return read(designs).map((one) => ofSet(BASICS.id, all, one));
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

/** The page that a manifest of NoaCG's was made from: it says so, and an older one is called like it. */
function pageOf(bytes, name) {
  let said;
  try { said = JSON.parse(bytes.toString('utf8')).v_noacg.source.html; } catch { /* not in it */ }
  return typeof said === 'string' ? said : name.replace(/\.ograf\.json$/i, '.html');
}

function fromJson(text) {
  let raw;
  try { raw = JSON.parse(text); } catch { return null; }
  if (raw?.format === 'noacg-pack' && Array.isArray(raw.graphics)) {
    if (Number(raw.version) > 3) throw new Error('This file was made with a newer NoaCG. Get the newest Creator, then open it again.');
    // One made elsewhere, and one that Playout builds from its own designs, have no page of NoaCG's in the file.
    const [own, others] = [false, true].map((is) => raw.graphics.filter((one) => Boolean(one?.foreign || one?.recipe) === is));
    if (!own.length) throw new Error('There is no graphic in this file that Creator can open. Open it in NoaCG Playout.');
    return { title: String(raw.name ?? ''), graphics: own.map((one) => ({ name: one?.name, template: templateOf(Object(one)) })), tables: [], backup: showIn({ ...raw, graphics: own }, others.map((one) => String(one.name))) };
  }
  return isOld(raw) ? fromOld(raw) : null;
}

/**
 * A package or an old project, read and not yet written.
 * @returns {Promise<{ title: string, graphics: { name: string, files?: Map<string, Buffer>, template?: object }[], tables: object[], note?: string, backup?: object, elsewhere?: object }|null>}
 *   null for a file that is something else. `backup`: the running order of a backup file, as `showIn` reads it. `single`: it is a page, and no ZIP. `elsewhere`: a template that was made elsewhere, with its `templates` to choose from
 */
export async function readPackage(file) {
  const name = path.basename(file);
  if (/\.json$/i.test(name)) return fromJson((await fs.readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
  const single = /\.html?$/i.test(name);
  if (!single && !/\.zip$/i.test(name)) return null;
  if (single && (await fs.stat(file)).size > READ) throw new Error(`${name} is too large for a page.`);
  // A page is one file of a ZIP from here on, so that all that holds for one holds for the other.
  const bytes = single ? await new JSZip().file(name, await fs.readFile(file), { date: new Date(0) }).generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }) : await fs.readFile(file);
  const { files, told, templates, ours, pages: others, ...rest } = await unpack(bytes);
  if (single) {
    if (!templates.length) throw new Error(`Creator cannot open a page with the name ${name}.`);
    const beside = asksFor(inLetters(files.get(name)));
    const note = beside.length ? `${name} asks for other files, such as ${beside.slice(0, 3).join(', ')}. To bring them along, put the whole folder into a ZIP and open that.` : undefined;
    return { title: templates[0].title, graphics: [], tables: [], note, elsewhere: { bytes, files, templates, single, ...rest } };
  }
  let note = told.length ? `Not taken from ${name}: ${told.slice(0, 5).join(', ')}${told.length > 5 ? ` and ${told.length - 5} more` : ''}. ${templates.length ? `${told.length > 1 ? 'They are' : 'It is'} in the file again when you export it.` : 'A graphic does not need such files.'}` : undefined;
  if (templates.some(({ format }) => format === 'html') && [...files.keys()].some((one) => /\.ograf\.json$/i.test(one))) throw new Error(BROKEN);
  const folderOf = (one) => one.split('/').slice(0, -1).join('/');
  if (templates.length) {
    // Those of NoaCG's beside it would need another way in than this one, so they are named.
    const left = [...new Set(ours.map(folderOf))].filter((folder) => !templates.some(({ at }) => folderOf(at) === folder)).map((folder) => folder.split('/').at(-1) || folder).filter(Boolean);
    if (left.length) note = [note, `Made with NoaCG, so open ${left.length > 1 ? 'them' : 'it'} in a ZIP of ${left.length > 1 ? 'their' : 'its'} own: ${left.slice(0, 5).join(', ')}${left.length > 5 ? ` and ${left.length - 5} more` : ''}.`].filter(Boolean).join(' ');
    return { title: name.replace(/\.zip$/i, ''), graphics: [], tables: [], note, elsewhere: { bytes, files, templates, ...rest } };
  }
  const names = [...files.keys()];
  // The page of a graphic is in the highest folder that has one of NoaCG's. Several folders are several graphics.
  // A whole show from NoaCG has pages to control it above its graphics, which are none.
  const shows = names.filter((one) => /(^|\/)show_controlpanel\.s?html$/i.test(one)).map(folderOf);
  const folders = [...new Set(ours.map(folderOf))].filter((one, _, every) => !every.some((other) => other !== one && (other === '' || one.startsWith(`${other}/`))));
  if (folders.length) {
    // A stranger's page beside them does not become one of NoaCG's by that.
    const strange = others.map(({ at }) => at).filter((one) => !shows.includes(folderOf(one)) && !folders.some((folder) => !folder || one.startsWith(`${folder}/`)));
    const besides = strange.length ? `Not made with NoaCG, so open ${strange.length > 1 ? 'them' : 'it'} in a ZIP of ${strange.length > 1 ? 'their' : 'its'} own: ${strange.slice(0, 5).join(', ')}${strange.length > 5 ? ` and ${strange.length - 5} more` : ''}.` : undefined;
    return { title: name.replace(/\.zip$/i, ''), note: [note, besides].filter(Boolean).join(' ') || undefined, tables: [], graphics: folders.map((folder) => {
      const title = folder.split('/').at(-1) || name.replace(/\.zip$/i, '');
      const inside = names.filter((one) => !folder || one.startsWith(`${folder}/`)).map((one) => [folder ? one.slice(folder.length + 1) : one, files.get(one)]);
      const top = inside.map(([one]) => one).filter((one) => /^[^/]+\.html?$/i.test(one) && one !== 'controlpanel.html');
      const manifest = inside.map(([one]) => one).find((one) => /^[^/]+\.ograf\.json$/i.test(one));
      // A file for OGraf calls it after the graphic. In a project it has the name of its page again, as NoaCG writes it.
      const page = manifest && pageOf(inside.find(([one]) => one === manifest)[1], manifest);
      const stem = (one) => one.replace(/\.html?$/i, '');
      if (top.length > 1 && !top.some((one) => stem(one) === stem(page ?? ''))) throw new Error(`"${title}" has several pages (${top.join(', ')}), and nothing in it says which one is the graphic. Keep only that page and try again.`);
      const all = inside.map(([one]) => one);
      const asKnown = (one, data) => {
        if (!top.includes(one)) return data;
        let html;
        // A page in other letters stays as it is: writing it again would spoil them.
        try { html = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data); } catch { return data; }
        const page = withPictures(html, all);
        return page === html ? data : Buffer.from(page);
      };
      return { name: title, files: new Map(inside.map(([one, data]) => [one === manifest && top.includes(page) ? `${stem(page)}.ograf.json` : /^[^/]+\.htm$/i.test(one) ? `${one}l` : one, asKnown(one, data)])) };
    }) };
  }
  // Saved projects: the newest state of each.
  const saved = new Map();
  for (const one of names.filter((at) => /\.json$/i.test(at)).sort()) {
    const found = fromJson(files.get(one).toString('utf8'));
    if (found) saved.set(one.split('/').slice(0, -1).join('/') || one, found);
  }
  const [first, ...more] = saved.values();
  if (first && !more.length) return first;
  // Of several nobody can tell which order comes first.
  if (first) return { title: first.title, graphics: [first, ...more].flatMap((one) => one.graphics), tables: [], ...([first, ...more].some(({ backup }) => backup?.show) && { note: 'There are several files in this ZIP, so the cues were not taken. Open one file at a time to get them.' }) };
  throw new Error(names.some((one) => /\.ograf\.json$/i.test(one))
    ? BROKEN
    : 'There is no graphic in this ZIP.');
}

/** The page with its pictures named by their path in the package, as its controls list them. SPX writes the same
 *  picture as `./images/logo.png` or by its name alone, and a picture that is not in the list shows as none. */
function withPictures(html, names) {
  let page = html;
  for (const { field, ftype, value } of fieldsOf(html)) {
    if (ftype !== 'filelist' || typeof value !== 'string' || !value || names.includes(value) || /^(\w+:|\/\/)/.test(value)) continue;
    const same = names.filter((one) => value === `./${one}`);
    const found = same.length ? same : names.filter((one) => one.startsWith('images/') && path.posix.basename(one) === path.posix.basename(value));
    if (found.length === 1) page = withDefault(page, field, found[0]) ?? page;
  }
  return page;
}

/**
 * The chosen graphics of a set, and the Excel file that fills them, where it has one.
 * @param {{ id: string, set: string, sheet?: string, name: string }} kit
 * @param {string[]} names of its graphics
 * @param {typeof fetch} request
 */
export async function readSet(kit, names, request = fetch) {
  const get = async (at) => {
    const answer = await request(`${PACKS}/${at}`, { credentials: 'omit' }).catch(() => null);
    if (!answer?.ok) throw new Error(`${kit.name} could not be loaded. Check the internet connection and try again.`);
    return Buffer.from(await answer.arrayBuffer());
  };
  const [pack, workbook] = await Promise.all([get(`${kit.set}.noacgpack.json`), kit.sheet && get(`${kit.sheet}-example.xlsx`)]);
  const all = fromJson(pack.toString('utf8'))?.graphics ?? [];
  const graphics = names.map((name) => all.find((one) => one.name === name));
  // The set on the site can be newer than this Creator.
  if (graphics.includes(undefined)) throw new Error(`${kit.name} has changed since this Creator was made. Get the newest Creator.`);
  return { graphics: graphics.map((one) => ofSet(kit.id, all, one)), workbook };
}

/** Opens NoaCG's own maker once for several graphics. */
export async function maker() {
  const { bridge, close } = await openBridge();
  return {
    /** @param {{ type: string, design: string, name: string, palette?: string }} one */
    scaffold: async ({ type, design, name, palette }) => (await bridge.scaffold({ type, design, name, ...(palette && { style: { palette } }) })).template,
    files: async (template) => (await unpack(await bridge.exportPackage(template))).files,
    close,
  };
}

/**
 * Writes graphics as folders of a project. All of them, or none.
 * @param {{ name: string, files?: Map<string, Buffer>, template?: object, type?: string, place?: { set: string, layer: number, shared?: boolean }, layer?: number }[]} graphics `place`: for one of a set.
 *   `layer`: for one of a backup, as its file says it
 * @param {{ make: typeof maker, progress?: (done: number, all: number) => void, used?: string[] }} options `used` as for `freeName`
 * @returns {Promise<string[]>} the folders
 */
export async function write(project, graphics, { make = maker, progress = () => {}, used = [] } = {}) {
  const made = [];
  const open = graphics.some((one) => !one.files) ? await make() : null;
  try {
    for (const [i, one] of graphics.entries()) {
      progress(i + 1, graphics.length);
      const folder = await freeName(project, one.name, used);
      const html = one.place ? marked(one.template.html, one.place, folder) : one.layer !== undefined && one.template ? markedAnew(one.template.html, folder, one.layer) : one.template?.html;
      const template = one.template && { ...one.template, html };
      const files = one.files ?? await open.files(template ?? await open.scaffold(one));
      // Its page as it came: the mistake is found by the check, and can be repaired there.
      if (template?.html && hasBrokenList(template.html)) for (const at of files.keys()) if (/^[^/]+\.html$/i.test(at) && at !== 'controlpanel.html') files.set(at, Buffer.from(template.html));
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
