// Templates that were made elsewhere: for SPX, and OGraf graphics. Their files stay as they came. Creator keeps
// the ZIP too, so that one that nobody changed goes out again byte for byte.
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { graphicsIn } from './check.mjs';
import { NOT_OURS, writeWhole } from './history.mjs';
import { decoded, readZip } from './zip.mjs';

/** What the person reads for each. */
export const FORMATS = { spx: 'SPX', ograf: 'OGraf' };

const baseOf = (name) => name.split('/').at(-1);
const dirOf = (name) => name.split('/').slice(0, -1).join('/');

/** What computers put beside the files by themselves. Nobody has to hear of it. */
const LITTER = /(^|\/)(__MACOSX\/|\._[^/]*$|\.DS_Store$|thumbs\.db$|desktop\.ini$)/i;
/** What tells an agent or Git what to do. */
const TELLS = /(^|\/)(\.[^/]+|_agents?)(\/|$)|(^|\/)(claude|agents|gemini)[^/]*\.md$/i;
/** Programs of the computer, and packages of a program. No page needs them. */
const RUNS = /\.(exe|com|bat|cmd|msi|dll|scr|ps1|psm1|vbs|vbe|wsf|wsh|hta|reg|lnk|url|jar|sh|bash|zsh|command|app|desktop|py|pyw|rb|pl|so|dylib)$|(^|\/)node_modules\//i;

/** Which files of a ZIP come into a project. The others are named.
 *  @param {Iterable<string>} names
 *  @param {boolean} foreign whether the graphic was made elsewhere
 *  @returns {{ out: string[], told: string[] }} `told` is what the person should know of */
export function leftOut(names, foreign) {
  const all = [...names];
  const told = all.filter((name) => !LITTER.test(name) && (TELLS.test(name) || (foreign && RUNS.test(name))));
  return { out: all.filter((name) => LITTER.test(name) || told.includes(name)), told };
}

/** The folder that holds all of these files, with its "/", or ''. */
export function topOf(names) {
  const [first = ''] = names;
  const top = first.slice(0, first.indexOf('/') + 1);
  return top && names.every((name) => name.startsWith(top)) ? top : '';
}

const DEFINITION = /\bSPXGCTemplateDefinition\b/;
/** What NoaCG writes into each of its pages. */
const OURS = /name=["']noacg-project-format["']|id=["']spx-template-definition["']/i;
/** The form that NoaCG writes. An agent can lose the mark, but not that. */
const inOurForm = (beside) => beside('css/template.css') && beside('js/template.js');
const text = (match) => match?.replace(/\\(["'\\])/g, '$1').replace(/\s+/g, ' ').trim() || null;
const shorten = (title) => (title.length > 80 ? `${title.slice(0, 79)}…` : title);

/** What an address in a page of the package leads to in it, or null. */
function local(page, address) {
  if (/^([a-z][a-z0-9+.-]*:|\/|\\)/i.test(address)) return null;
  let plain;
  try { plain = decodeURIComponent(address.replace(/[?#].*$/, '')); } catch { return null; }
  const at = path.posix.normalize(path.posix.join(dirOf(page), plain));
  return at.startsWith('..') ? null : at;
}

/**
 * The graphics in some files that were made elsewhere, as an SPX server or an OGraf player would find them.
 * @param {string[]} names
 * @param {(name: string) => string} read
 * @param {boolean} [own] whether these files were made here. Then the form of NoaCG's own is enough
 * @returns {{ format: 'spx'|'ograf', at: string, title: string }[]} `at` is the page or the manifest
 */
export function templatesIn(names, read, own = false) {
  const all = new Set(names);
  const found = [];
  const ours = new Set();
  for (const at of names.filter((name) => /\.ograf\.json$/i.test(name))) {
    let manifest;
    try { manifest = JSON.parse(read(at).replace(/^\uFEFF/, '')); } catch { continue; }
    if (manifest?.v_noacg?.format === 'noacg-graphic') { ours.add(dirOf(at)); continue; }
    const main = typeof manifest?.main === 'string' && local(at, manifest.main);
    if (main && all.has(main)) found.push({ format: 'ograf', at, title: shorten(text(String(manifest.name ?? '')) ?? baseOf(at).replace(/\.ograf\.json$/i, '')) });
  }
  for (const at of names.filter((name) => /\.html?$/i.test(name) && !/(^|\/)controlpanel\.html$/i.test(name))) {
    const folder = dirOf(at);
    const beside = (name) => all.has(folder ? `${folder}/${name}` : name);
    const page = read(at);
    if (ours.has(folder) || OURS.test(page) || (own && inOurForm(beside))) continue;
    const scripts = () => [...page.matchAll(/<script\b[^<>]*\bsrc\s*=\s*["']?([^"'\s>]+)/gi)].map(([, address]) => local(at, address)).filter((name) => name && all.has(name));
    const holds = [page, ...(DEFINITION.test(page) ? [] : scripts().map(read))].find((one) => DEFINITION.test(one));
    if (holds === undefined) continue;
    const said = /["']?description["']?\s*:\s*(?:"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)')/.exec(holds.slice(holds.search(DEFINITION)));
    found.push({ format: 'spx', at, title: shorten(text(said?.[1] ?? said?.[2]) ?? text(/<title>([^<]*)/i.exec(page)?.[1]) ?? baseOf(at).replace(/\.html?$/i, '')) });
  }
  return found;
}

/** The largest file that is read to find out what it is. */
export const READ = 4e6;

/** The files in a folder, by their names from there. */
function namesIn(folder) {
  try { return readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => path.relative(folder, path.join(entry.parentPath, entry.name)).split(path.sep).join('/')).filter((name) => !name.split('/').some((part) => part.startsWith('.') || part === 'node_modules')); } catch { return []; }
}
const readsIn = (folder) => (name) => { try { const at = path.join(folder, name); return lstatSync(at).size > READ ? '' : readFileSync(at, 'utf8'); } catch { return ''; } };

/** The same for a folder of a project. Not for one with a mark of NoaCG in it.
 *  @param {boolean} [own] as for `templatesIn`
 *  @returns {{ format: string, at: string, title: string }|null} the first of them */
function templateAt(folder, own) {
  return templatesIn(namesIn(folder), readsIn(folder), own).sort((a, b) => a.at.split('/').length - b.at.split('/').length)[0] ?? null;
}

/** Whether a note is still about what lies in this folder. After Undo another graphic can have come there. */
function isStill(folder, { at }) {
  // An agent can have given its page another name.
  const pages = existsSync(path.join(folder, ...at.split('/'))) ? [at] : namesIn(folder).filter((name) => /\.(html?|ograf\.json)$/i.test(name));
  return pages.length > 0 && !pages.map(readsIn(folder)).some((page) => OURS.test(page) || /"noacg-graphic"/.test(page));
}

/**
 * The graphics of a project by their folders, and what is known of those that were made elsewhere. The notes tell
 * of the ones that came in. Beside them, one that looks like it is one too, such as a copy that an agent made.
 * @param {string} project its folder
 * @param {{ elsewhere?: Record<string, object>, ours?: string[] }} [notes] `ours`: graphics that were NoaCG's before
 * @returns {{ names: string[], elsewhere: Record<string, { format: string, at: string, title: string, zip?: string }> }}
 */
export function knownIn(project, { elsewhere = {}, ours = [] } = {}) {
  const found = Object.fromEntries(Object.entries(elsewhere).filter(([name, note]) => isStill(path.join(project, name), note)));
  const names = graphicsIn(project, Object.keys(found));
  if (Object.keys(elsewhere).length) for (const name of names) {
    const one = !found[name] && !ours.includes(name) && templateAt(path.join(project, name), true);
    if (one) found[name] = one;
  }
  return { names, elsewhere: found };
}

/** What was there already when a folder is opened as a project, or null. */
export function strangeIn(project) {
  // Looked for as if one was known, because an OGraf graphic needs no page.
  const found = graphicsIn(project, ['']).map((name) => [name, templateAt(path.join(project, name))]).filter(([, one]) => one);
  return found.length ? Object.fromEntries(found) : null;
}

/** The graphic that a file belongs to. */
const ownerOf = (file, names) => names.filter((name) => file === name || file.startsWith(`${name}/`)).sort((a, b) => b.length - a.length)[0] ?? '.';
/** Whether a file of the project belongs to a graphic from elsewhere. There every file is somebody's own. */
export const isForeign = (file, { names, elsewhere }) => Object.hasOwn(elsewhere, ownerOf(file, names));

/** Whether a place is such a graphic, lies in one, or holds one.
 *  @param {string} place in the project, with "/" between the folders, '' or '.' for all of it
 *  @param {boolean} [free] whether nothing is there yet. A project that is such a graphic itself can get others beside it */
export function touchesForeign(place, { names, elsewhere }, free = false) {
  const at = place === '.' ? '' : place;
  const all = Object.keys(elsewhere);
  if (!at) return all.length > 0;
  const owner = ownerOf(at, names);
  return (Object.hasOwn(elsewhere, owner) && !(free && owner === '.')) || all.some((name) => name.startsWith(`${at}/`));
}

// ── In and out again ──

const nameOf = (bytes) => `${createHash('sha256').update(bytes).digest('hex')}.zip`;

/** Keeps a ZIP as it came, in Creator's own folder for the project. @returns {Promise<string>} its name there */
export async function keepZip(store, bytes) {
  const name = nameOf(bytes);
  await fs.mkdir(store, { recursive: true });
  if ((await fs.stat(path.join(store, name)).catch(() => null))?.size !== bytes.length) await writeWhole(path.join(store, name), bytes);
  return name;
}

/** Everything in a folder that belongs to the graphic. A link is not followed, and not taken.
 *  @param {string[]} besides what is in it and does not */
async function filesIn(folder, besides) {
  const files = new Map();
  const walk = async (under) => {
    for (const entry of await fs.readdir(path.join(folder, under), { withFileTypes: true })) {
      if (NOT_OURS.has(entry.name.toLowerCase())) continue;
      const name = under ? `${under}/${entry.name}` : entry.name;
      if (besides.includes(name)) continue;
      if (entry.isDirectory()) await walk(name);
      else if (entry.isFile()) files.set(name, await fs.readFile(path.join(folder, name)));
    }
  };
  await walk('');
  return files;
}

/**
 * A template as a ZIP in the format that it came in.
 * @param {string} folder of the graphic
 * @param {{ zip?: string, top?: string, out?: string[] }} note what was kept when it came
 * @param {string} store where the ZIPs are
 * @param {string[]} [besides] what lies in the folder and belongs to the project, when the graphic is the whole of it
 * @returns {Promise<{ bytes: Buffer, changed: string[], added: string[], removed: string[], same: boolean }>} `same`: the very file that came
 */
export async function outAgain(folder, { zip, top = '', out = [] }, store, besides = []) {
  const now = await filesIn(folder, besides);
  const came = zip ? await fs.readFile(path.join(store, zip)).catch(() => { throw new Error('Creator’s copy of the file that came is not there any more, so it cannot be put together again.'); }) : null;
  if (came && nameOf(came) !== zip) throw new Error('Creator’s copy of the file that came is damaged.');
  const before = came ? await readZip(came) : new Map();
  const stays = new Set(out);
  const wanted = new Map([...before].filter(([name]) => stays.has(name)));
  for (const [name, data] of now) wanted.set(`${top}${name}`, data);
  const differs = {
    changed: [...wanted.keys()].filter((name) => before.has(name) && !before.get(name).equals(wanted.get(name))),
    added: [...wanted.keys()].filter((name) => !before.has(name)),
    removed: [...before.keys()].filter((name) => !wanted.has(name)),
  };
  if (came && !Object.values(differs).flat().length) return { bytes: came, ...differs, same: true };
  const pack = came ? await JSZip.loadAsync(came, { decodeFileName: decoded }) : new JSZip();
  // The names as the ZIP itself writes them: some have "\" between the folders.
  const written = new Map(Object.keys(pack.files).map((name) => [name.replaceAll('\\', '/'), name]));
  for (const name of differs.removed) pack.remove(written.get(name));
  for (const name of [...differs.changed, ...differs.added]) pack.file(written.get(name) ?? name, wanted.get(name), { createFolders: false });
  const bytes = await pack.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  // Read again as anybody would, before it is called good.
  const again = await readZip(bytes);
  if (again.size !== wanted.size || [...wanted].some(([name, data]) => !again.get(name)?.equals(data))) throw new Error('The ZIP could not be put together.');
  return { bytes, ...differs, same: false };
}
