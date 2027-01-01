// Graphics as files for a CasparCG server and for programs that play OGraf: a folder for each, all in one ZIP. Each one
// goes the way of `noacg validate --zip` (cli/src/commands/validate.ts), so one alone is the same file as from there. For
// OGraf only the manifest is called after the graphic, because an editing program shows the name of that file.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { openBridge } from './bridge.mjs';
import { inWords } from './check.mjs';
import { setValues, withName } from './handedit.mjs';
import { NOT_ON_WINDOWS } from './zip.mjs';

/** So many are checked at the same time. The check plays the graphic, and on a slow computer it must not lose its breath. */
const AT_ONCE = Math.max(1, Math.min(4, Math.floor(os.cpus().length / 2)));

/** Runs `work` for all, a few at a time. After the first that fails no other begins. */
async function each(all, work) {
  const results = [];
  let next = 0;
  let failed = false;
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, all.length) }, async () => {
    while (next < all.length && !failed) {
      const at = next;
      next += 1;
      try { results[at] = await work(all[at], at); } catch (error) { failed = true; throw error; }
    }
  }));
  return results;
}

/** The part of a name that its folder and its OGraf id come from (src/model/slug.ts of NoaCG Studio). Names in other letters all give the same. */
const slug = (name) => name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'spx_template';

/** Names whose folders and OGraf ids differ, as in the website's export of a show. */
export function apart(names) {
  const used = new Set();
  return names.map((name) => {
    let one = name;
    for (let n = 2; used.has(slug(one)); n += 1) one = `${name} ${n}`;
    used.add(slug(one));
    return one;
  });
}

/** A graphic under another name, in its page too: whoever opens the ZIP again gets the name from there. */
function called(template, name) {
  if (name === template.name) return template;
  const html = /<title>[^<]*<\/title>/i.test(template.html) ? withName(template.html, name) : template.html;
  return { ...template, name, html, settings: { ...template.settings, description: name } };
}

/** What a graphic's manifest is called where a person reads it, or null: then it keeps its name. Not one that differs from it
 *  only in capitals, because on most computers these are one file. */
export function readable(name, was) {
  const own = [...name.normalize('NFC').replace(/(?:(?![\u200c\u200d])[\p{C}<>:"/\\|?*#%])+/gu, ' ')].slice(0, 60).join('').replace(/\s+/g, ' ').replace(/^[. ]+|[. ]+$/g, '');
  return !own || NOT_ON_WINDOWS.test(own) || own.toLowerCase() === was.toLowerCase() ? null : own;
}

const MANIFEST = /^([^/]+)\/([^/]+)\.ograf\.json$/;
/** A graphic's ZIP for programs that play OGraf, and whether it is for live programs alone. */
async function asOgraf(bytes, name) {
  const all = await JSZip.loadAsync(bytes);
  const [, folder, was] = Object.keys(all.files).map((one) => MANIFEST.exec(one)).find(Boolean) ?? [];
  if (!folder) return { bytes, live: false };
  const manifest = all.file(`${folder}/${was}.ograf.json`);
  const text = await manifest.async('string');
  const live = JSON.parse(text).supportsNonRealTime !== true;
  const now = readable(name, was);
  if (!now) return { bytes, live };
  all.remove(manifest.name);
  all.file(`${folder}/${now}.ograf.json`, text, { date: manifest.date });
  const readme = all.file(`${folder}/README.md`);
  if (readme) all.file(readme.name, (await readme.async('string')).replaceAll(`${was}.ograf.json`, () => `${now}.ograf.json`), { date: readme.date });
  return { bytes: await all.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }), live };
}

/** One ZIP of several, each of which has a folder of its own. */
async function merged(zips) {
  const all = new JSZip();
  for (const bytes of zips) {
    const one = await JSZip.loadAsync(bytes);
    // Never one graphic over the files of another.
    if (Object.values(one.files).some(({ name, dir }) => !dir && all.file(name))) throw new Error('Two of these graphics would get the same folder. Rename one of them.');
    for (const { name, dir, date } of Object.values(one.files)) if (!dir) all.file(name, await one.file(name).async('nodebuffer'), { date });
  }
  return all.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

/**
 * @param {string[]} folders of the graphics, on a copy: what was typed is written into their pages
 * @param {object} [options]
 * @param {(faults: number[]) => boolean | Promise<boolean>} [options.anyway] whether they go with the faults that the check found in these
 * @param {{ entry: string, values: Record<string, string> }[]} [options.typed] what a person typed below the pictures, in the
 *   order of the folders. It goes into the file as what the fields start with, and the check is of the graphic without it
 * @param {(done: number) => void} [options.progress]
 * @param {boolean} [options.ograf] for programs that play OGraf: the manifests get names to read
 * @param {AbortSignal} [options.signal]
 * @param {typeof openBridge} [options.open]
 * @returns {Promise<{ bytes?: Buffer, stopped?: true, faults: number[], unreadable: number[], live?: number[] }>} without `bytes` when a fault stands in
 *   the way. `unreadable`: those of them that cannot go in any case, because the export would lose their fields.
 *   `live`, for OGraf: those that only live programs can play. An editing program draws nothing of them
 */
export async function makeZip(folders, { anyway = () => false, typed = [], progress = () => {}, ograf = false, signal, open = openBridge } = {}) {
  const [{ readPackageInput }, { mustBePackageFolder, notRegenerated }] = await Promise.all([import('@noacg/cli/dist/workspace.js'), import('@noacg/cli/dist/commands/validate.js')]);
  if (signal?.aborted) return { stopped: true, faults: [], unreadable: [] };
  const { bridge, close } = await open();
  // Stop can be pressed while it opened.
  if (signal?.aborted) { await close(); return { stopped: true, faults: [], unreadable: [] }; }
  // The browser goes at once: what is under way fails, and says so below.
  const stop = () => { void close(); };
  signal?.addEventListener('abort', stop);
  let done = 0;
  try {
    const templateIn = async (folder) => {
      const { bytes, fileName } = await readPackageInput(folder);
      const { imported } = await bridge.readPackage(bytes, fileName);
      if (!imported) throw new Error('This graphic was made elsewhere, and goes out as it came.');
      return (await bridge.normalize(imported.template)).template;
    };
    const read = await each(folders, async (folder) => {
      await mustBePackageFolder(folder);
      const template = await templateIn(folder);
      const checked = await bridge.validate(template, { bench: true, houseContract: true });
      const picture = await fs.readFile(path.join(folder, 'thumbnail.png')).catch(() => null);
      done += 1;
      progress(done);
      return { template, ok: checked.ok, unreadable: Boolean(notRegenerated(checked, template)), picture };
    });
    const found = (of) => read.flatMap((one, at) => (of(one) ? [at] : []));
    const [faults, unreadable] = [found(({ ok }) => !ok), found((one) => one.unreadable)];
    if (unreadable.length || (faults.length && !await anyway(faults))) return { faults, unreadable };
    const names = apart(read.map(({ template }) => template.name));
    const made = await each(read, async (one, at) => {
      let { template, picture } = one;
      let own = false;
      if (Object.keys(typed[at]?.values ?? {}).length) {
        try {
          if (await setValues(folders[at], typed[at].entry, typed[at].values)) {
            template = await templateIn(folders[at]);
            // It shows the words from before.
            picture = null;
          }
          // Its page keeps the words in a form of its own. The file is worth more than these.
        } catch { own = true; }
      }
      const bytes = Buffer.from(await bridge.exportPackage(called(template, names[at]), picture ? { thumbnail: { png: new Uint8Array(picture), width: template.resolution.width, height: template.resolution.height } } : {}));
      return { ...(ograf ? await asOgraf(bytes, names[at]) : { bytes }), own };
    });
    const zips = made.map(({ bytes }) => bytes);
    if (signal?.aborted) return { stopped: true, faults, unreadable };
    return { bytes: zips.length > 1 ? await merged(zips) : zips[0], faults, unreadable, own: made.flatMap(({ own }, at) => (own ? [at] : [])), ...(ograf && { live: made.flatMap(({ live }, at) => (live ? [at] : [])) }) };
  } catch (error) {
    if (signal?.aborted) return { stopped: true, faults: [], unreadable: [] };
    throw new Error(inWords(error.message), { cause: error });
  } finally {
    signal?.removeEventListener('abort', stop);
    await close();
  }
}
