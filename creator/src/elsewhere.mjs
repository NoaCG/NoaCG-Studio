// Templates that were made elsewhere: for SPX, OGraf graphics, and pages for CasparCG or any browser. Their files stay as they came. Creator keeps
// the ZIP too, so that one that nobody changed goes out again byte for byte.
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { titleText } from '@noacg/cli/dist/htmlText.js';
import JSZip from 'jszip';
import { graphicsIn } from './check.mjs';
import { compare } from './files.mjs';
import { NOT_OURS, writeWhole } from './history.mjs';
import { decoded, readZip } from './zip.mjs';

/** What the person reads for each. */
export const FORMATS = { spx: 'SPX', ograf: 'OGraf', html: 'HTML' };

/** The form of a project's notes. One that an older Creator would treat wrongly has a higher one. */
export const formOf = (elsewhere) => (!elsewhere ? 1 : Object.values(elsewhere).some(({ format }) => format === 'html') ? 3 : 2);

const baseOf = (name) => name.split('/').at(-1);
const dirOf = (name) => name.split('/').slice(0, -1).join('/');

/** What computers put beside the files by themselves. Nobody has to hear of it. */
const LITTER = /(^|\/)(__MACOSX\/|\._[^/]*$|\.DS_Store$|thumbs\.db$|desktop\.ini$)/iu;
/** What tells an agent or Git what to do. */
const TELLS = /(^|\/)(\.[^/]+|_agents?)(\/|$)|(^|\/)(claude|agents|gemini)[^/]*\.md$/iu;
/** Programs of the computer, and packages of a program. No page needs them. */
const RUNS = /\.(exe|com|bat|cmd|msi|dll|scr|ps1|psm1|vbs|vbe|wsf|wsh|hta|reg|lnk|url|jar|sh|bash|zsh|command|app|desktop|py|pyw|rb|pl|so|dylib)$|(^|\/)node_modules\//iu;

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
/** What NoaCG writes into each of its pages. Anybody can write it too, so it never counts alone. */
const OURS = /name=["']noacg-project-format["']|id=["']spx-template-definition["']/i;
/** The form that NoaCG writes. Somebody who copies the mark and this gets a graphic that is treated as NoaCG's: they
 *  tell what a graphic is, and not whether its maker can be trusted. */
const inOurForm = (beside) => beside('css/template.css') && beside('js/template.js');
const text = (match) => match?.replace(/\\(["'\\])/g, '$1').replace(/\s+/g, ' ').trim() || null;
const shorten = (title) => (title.length > 80 ? `${title.slice(0, 79)}…` : title);

/** What a page for playout has: fields after the standard for them, the webcg tools, or both functions that a server calls. */
const PLAYOUT = [/\bgraphics-data-definition\b|\bwebcg\b/, ...['play', 'update'].map((name) => new RegExp(`\\bfunction\\s+${name}\\s*\\(|\\b(?:const|let|var)\\s+${name}\\s*=|\\bwindow\\s*(?:\\.\\s*${name}|\\[\\s*["']${name}["']\\s*\\])\\s*=(?!=)`))];
const forPlayout = (all) => { const [sure, play, update] = PLAYOUT.map((one) => all.some((text) => one.test(text))); return sure || (play && update); };

/** What an address in a page of the package leads to in it, or null. */
function local(page, address) {
  if (/^([a-z][a-z0-9+.-]*:|\/|\\)/i.test(address)) return null;
  let plain;
  try { plain = decodeURIComponent(address.replace(/[?#].*$/, '')); } catch { return null; }
  const at = path.posix.normalize(path.posix.join(dirOf(page), plain));
  return at.startsWith('..') ? null : at;
}

/** The files beside it that a page names. */
export const asksFor = (page) => [...new Set([...page.matchAll(/<(?:script|link|img|video|audio|source)\b[^<>]*?\s(?:src|href)\s*=\s*["']?([^"'\s>]+)/gi)].map(([, address]) => local('', address)).filter((name) => name && name !== '.'))];

/**
 * The graphics in some files that were made elsewhere, as an SPX server or an OGraf player would find them.
 * @param {string[]} names
 * @param {(name: string) => string} read
 * @param {(name: string) => boolean} [has] whether a file is there, when `names` are not all of them
 * @param {'none'|'playout'|'any'} [pages] which others count, where there is none of these and nothing of NoaCG's: none,
 *   those that look like a template for playout, or any page. The first two kinds stand in the order of the names
 * @returns {{ format: 'spx'|'ograf'|'html', at: string, title: string }[]} `at` is the page or the manifest
 */
export function templatesIn(names, read, has, pages = 'none') {
  const all = has ? { has } : new Set(names);
  const besideOf = (folder) => (name) => all.has(folder ? `${folder}/${name}` : name);
  const found = [];
  const others = [];
  const ours = new Set();
  let own = false; // whether something of NoaCG's is among them
  for (const at of names.filter((name) => /\.ograf\.json$/i.test(name))) {
    let manifest;
    try { manifest = JSON.parse(read(at).replace(/^\uFEFF/, '')); } catch { continue; }
    if (manifest?.v_noacg?.format === 'noacg-graphic' && inOurForm(besideOf(dirOf(at)))) { ours.add(dirOf(at)); own = true; continue; }
    const main = typeof manifest?.main === 'string' && local(at, manifest.main);
    if (main && all.has(main)) found.push({ format: 'ograf', at, title: shorten(text(String(manifest.name ?? '')) ?? baseOf(at).replace(/\.ograf\.json$/i, '')) });
  }
  for (const at of names.filter((name) => /\.html?$/i.test(name) && !/(^|\/)controlpanel\.html$/i.test(name))) {
    const folder = dirOf(at);
    const page = read(at);
    if (ours.has(folder) || (inOurForm(besideOf(folder)) && OURS.test(page))) { own = true; continue; }
    const scripts = () => [...page.matchAll(/<script\b[^<>]*\bsrc\s*=\s*["']?([^"'\s>]+)/gi)].map(([, address]) => local(at, address)).filter((name) => name && all.has(name));
    const texts = [page, ...(DEFINITION.test(page) ? [] : scripts().map(read))];
    const holds = texts.find((one) => DEFINITION.test(one));
    const named = (titleText(/<title>([^<]*)/i.exec(page)?.[1] ?? '') || null) ?? baseOf(at).replace(/\.html?$/i, '');
    if (holds === undefined) {
      const plays = pages !== 'none' && forPlayout(texts);
      if (plays || pages === 'any') others.push({ plays, one: { format: 'html', at, title: shorten(named) } });
      continue;
    }
    const said = /["']?description["']?\s*:\s*(?:"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)')/.exec(holds.slice(holds.search(DEFINITION)));
    found.push({ format: 'spx', at, title: shorten(text(said?.[1] ?? said?.[2]) ?? named) });
  }
  if (!found.length && !own) for (const plays of [true, false]) found.push(...others.filter((one) => one.plays === plays).map(({ one }) => one));
  return found;
}

/** The largest page, script or manifest that is read. Pictures and typefaces can be written into one. */
export const READ = 64e6;

/** The pages and manifests in a folder, by their names from there: the highest ones first, one step down at a time.
 *  @returns {Generator<string[]>} */
function* pagesIn(folder) {
  for (let level = ['']; level.length;) {
    const next = [];
    const pages = [];
    for (const under of level) {
      let all = [];
      try { all = readdirSync(path.join(folder, under), { withFileTypes: true }); } catch { /* it is being removed */ }
      for (const entry of all) {
        if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
        const name = under ? `${under}/${entry.name}` : entry.name;
        if (entry.isDirectory()) next.push(name);
        else if (entry.isFile() && /\.(html?|ograf\.json)$/i.test(name)) pages.push(name);
      }
    }
    if (pages.length) yield pages;
    level = next;
  }
}
/** One that is too large to be read counts as somebody's own, so that no tool writes into it. */
const readsIn = (folder) => (name) => { try { const at = path.join(folder, name); return lstatSync(at).size > READ ? 'SPXGCTemplateDefinition' : readFileSync(at, 'utf8'); } catch { return ''; } };

/** The same for a folder of a project.
 *  @param {boolean} [pages] whether one that is only a page for playout counts too, where there is no other
 *  @returns {{ format: string, at: string, title: string }|null} the highest of them */
function templateAt(folder, pages = false) {
  const has = (name) => existsSync(path.join(folder, name));
  let plain = null;
  for (const names of pagesIn(folder)) {
    const [one] = templatesIn(names, readsIn(folder), has, pages ? 'playout' : 'none');
    if (one && one.format !== 'html') return one;
    plain ??= one;
  }
  return plain ?? null;
}

/** Whether there is still a graphic in the folder of a note. What its files say does not count: a template, or an
 *  agent that follows one, could free itself of all that holds for it. */
function isStill(project, name, { at }) {
  const folder = path.join(project, name);
  if (existsSync(path.join(folder, ...at.split('/')))) return true;
  // A project that is one itself can hold others, and theirs do not count.
  const own = (page) => name !== '.' || !dirOf(page) || !['css', 'js'].some((one) => existsSync(path.join(folder, dirOf(page), one)));
  return pagesIn(folder).some((pages) => pages.some(own));
}

/**
 * The graphics of a project by their folders, and what is known of those that were made elsewhere. The notes tell
 * of the ones that came in. Beside them, one that looks like it is one too, such as a copy that an agent made.
 * @param {string} project its folder
 * @param {{ elsewhere?: Record<string, object>, ours?: string[] }} [notes] `ours`: graphics that were NoaCG's before
 * @returns {{ names: string[], elsewhere: Record<string, { format: string, at: string, title: string, zip?: string }>, noted: string[] }}
 *   `noted`: the folders of all that ever came in, also of those that are gone
 */
export function knownIn(project, { elsewhere = {}, ours = [] } = {}) {
  const found = Object.fromEntries(Object.entries(elsewhere).filter(([name, note]) => isStill(project, name, note)));
  const names = graphicsIn(project, Object.keys(found));
  // A page says little of itself, so it is looked for only where one came in: an agent can make a copy of that.
  const pages = Object.values(elsewhere).some(({ format }) => format === 'html');
  if (Object.keys(elsewhere).length) for (const name of names) {
    const one = !found[name] && !ours.includes(name) && templateAt(path.join(project, name), pages);
    if (one) found[name] = one;
  }
  return { names, elsewhere: found, noted: Object.keys(elsewhere) };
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
export const isForeign = (file, { names, elsewhere }) => Object.keys(elsewhere).length > 0 && Object.hasOwn(elsewhere, ownerOf(file, names));

/** The folder of such a graphic, for a file in it, or null. Also when the graphic is not there any more: the names
 *  of its files are words of somebody else, and nobody is to take them for Creator's. */
export function strangerOf(file, { names, elsewhere, noted = [] }) {
  const owner = ownerOf(file, [...names, ...noted]);
  return noted.includes(owner) || Object.hasOwn(elsewhere, owner) ? owner : null;
}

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
 * @param {{ zip?: string, top?: string, out?: string[], single?: boolean }} note what was kept when it came. `single`: it was a page, and no ZIP
 * @param {string} store where the ZIPs are
 * @param {string[]} [besides] what lies in the folder and belongs to the project, when the graphic is the whole of it
 * @param {boolean} [packed] whether the ZIP is made, or only the differences are named
 * @returns {Promise<{ bytes?: Buffer, changed: string[], added: string[], removed: string[], same: boolean, page?: boolean }>} `same`: the very file that came, `page`: it is a page, and no ZIP
 */
export async function outAgain(folder, { zip, top = '', out = [], single = false }, store, besides = [], packed = true) {
  const now = await filesIn(folder, besides);
  const came = zip ? await fs.readFile(path.join(store, zip)).catch(() => { throw new Error('Creator’s copy of the file that came is not there any more, so it cannot be put together again.'); }) : null;
  if (came && nameOf(came) !== zip) throw new Error('Creator’s copy of the file that came is damaged.');
  const before = came ? await readZip(came) : new Map();
  const stays = new Set(out);
  const wanted = new Map([...before].filter(([name]) => stays.has(name)));
  for (const [name, data] of now) wanted.set(`${top}${name}`, data);
  const differs = compare(before, wanted);
  const same = Boolean(came) && !Object.values(differs).flat().length;
  // Another name is still the one page.
  if (single && wanted.size === 1) return { bytes: [...wanted.values()][0], ...differs, same, page: true };
  if (same) return { bytes: came, ...differs, same };
  if (!packed) return { ...differs, same: false };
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
