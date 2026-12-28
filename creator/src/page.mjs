// The copy of NoaCG's own page that checks and makes graphics, for when noacg.studio cannot be reached.
// Creator keeps the newest one: an older page is wrong about newer graphics. The `noacg` command decides
// by itself when a copy may be used (cli/src/keptPage.ts), and finds them through NOACG_KEPT_PAGE. The
// installer brings the first one (scripts/package-window.mjs).
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { noacgUrl, SUPPORTED_BRIDGE_V } from '@noacg/cli/dist/config.js';
import { findKeptPage, noted, noteSite } from '@noacg/cli/dist/keptPage.js';
import { patiently } from './history.mjs';

/** More than this is not the page. Today it is 98 files with 7.4 MB. */
const MOST = { files: 200, bytes: 30e6, list: 1e6 };
const PATH = /^(?:\/[\w-][\w.-]*)+$/;
const COMMIT = /^[0-9a-f]{7,64}$/;
const read = async (file) => JSON.parse(await fs.readFile(file, 'utf8'));

const remove = (dir) => fs.rm(dir, { recursive: true, force: true, maxRetries: 5 });

let folder = null;
let asks = null;
/** The page that this program saw to be whole itself, or fetched. */
let whole = null;
/** Where the copies lie, for every `noacg` command that this program starts, and what fetches them. */
export function keepPagesIn(to, fetch) {
  [folder, asks, whole] = [to, fetch, null];
  process.env.NOACG_KEPT_PAGE = to;
}

/** The list of the page's files, or an error that says why it cannot be taken. */
function looked(list) {
  const { v, bridge, commit, made, files } = Object(list);
  if (v !== 1 || !SUPPORTED_BRIDGE_V.includes(bridge)) throw new Error('This version of Creator does not know that page');
  if (!COMMIT.test(commit) || Number.isNaN(Date.parse(made)) || !Array.isArray(files) || !files.some((one) => one.path === '/bridge')) throw new Error('The list of the page is not complete');
  if (files.length > MOST.files || !(files.reduce((sum, { bytes }) => sum + bytes, 0) <= MOST.bytes)) throw new Error('The page is too large');
  if (files.some((one) => !PATH.test(one.path) || !Number.isSafeInteger(one.bytes) || one.bytes < 0)) throw new Error('The list of the page names a file outside it');
  return list;
}

/** The copies in a folder, the newest first. */
async function pagesIn(at) {
  const found = [];
  for (const name of await fs.readdir(at).catch(() => [])) {
    const kept = await read(path.join(at, name, 'kept.json')).catch(() => null);
    if (kept?.list?.commit === name) found.push({ dir: path.join(at, name), name, from: kept.from, made: Date.parse(kept.list.made) });
  }
  return found.sort((one, other) => other.made - one.made);
}

/**
 * Fetches the page of `from` as a whole into a folder named by its commit, or changes nothing.
 * @param {(url: string, options: object) => Promise<Response>} fetch
 * @param {(list: { commit: string, made: string }) => void} [onList] hears which page the site has, before its files are here
 * @returns {Promise<{ commit: string, fetched: boolean }>}
 */
export async function getPage({ fetch, to, from = noacgUrl(), onList = () => {} }) {
  const stop = new AbortController();
  const get = async (name, most) => {
    const answer = await fetch(`${from}${name}`, { credentials: 'omit', cache: 'no-store', redirect: 'error', signal: AbortSignal.any([stop.signal, AbortSignal.timeout(60_000)]) });
    if (!answer.ok) throw new Error(`${name} was answered with ${answer.status}`);
    const parts = [];
    let size = 0;
    for await (const part of answer.body ?? []) {
      size += part.length;
      if (size > most) throw new Error(`${name} is larger than it can be`);
      parts.push(part);
    }
    return Buffer.concat(parts);
  };
  const list = looked(JSON.parse((await get('/bridge-files.json', MOST.list)).toString('utf8')));
  onList(list);
  // It is there only when every file of it is whole.
  if (findKeptPage(to, from)?.commit === list.commit) return { commit: list.commit, fetched: false };
  const place = path.join(to, list.commit);
  const fresh = path.join(to, `.${randomUUID()}`);
  try {
    const left = [...list.files];
    let wrong = null;
    const each = async () => {
      for (let one = left.shift(); one && !wrong; one = left.shift()) {
        const bytes = await get(one.path, one.bytes);
        // A new version of the site can come out in the middle of this.
        if (bytes.length !== one.bytes || createHash('sha256').update(bytes).digest('hex') !== one.sha256) throw new Error(`${one.path} is not the file in the list`);
        await fs.mkdir(path.dirname(path.join(fresh, one.path)), { recursive: true });
        await fs.writeFile(path.join(fresh, one.path), bytes);
      }
    };
    // After the first one that is wrong the others stop, and only then is the folder removed.
    await Promise.all(Array.from({ length: 6 }, () => each().catch((error) => { wrong ??= error; stop.abort(); })));
    if (wrong) throw wrong;
    await fs.writeFile(path.join(fresh, 'kept.json'), JSON.stringify({ from, list }));
    // One with this name that is no whole page.
    await remove(place);
    await patiently(() => fs.rename(fresh, place));
  } finally { await remove(fresh).catch(() => {}); }
  return { commit: list.commit, fetched: true };
}

/** At the start, before any check: takes the page of the installer when it is newer than every copy here,
 *  and removes the copies that a newer one has replaced. */
export async function readyPages(shipped) {
  if (!folder) return;
  await fs.mkdir(folder, { recursive: true });
  const site = noacgUrl();
  const newest = async (at) => (await pagesIn(at)).find((one) => one.from === site);
  const [here, brought] = [await newest(folder), await newest(shipped)];
  if (brought && !(here?.made >= brought.made)) {
    const fresh = path.join(folder, `.${randomUUID()}`);
    try {
      await fs.cp(brought.dir, fresh, { recursive: true });
      await remove(path.join(folder, brought.name));
      await patiently(() => fs.rename(fresh, path.join(folder, brought.name)));
    } finally { await remove(fresh).catch(() => {}); }
  }
  // The one that the site had last stays also when a newer one is there: the site can go back to an older one.
  const stays = [(await newest(folder))?.name, noted(folder, site)?.commit];
  for (const entry of await fs.readdir(folder, { withFileTypes: true })) if (entry.isDirectory() && !stays.includes(entry.name)) await remove(path.join(folder, entry.name)).catch(() => {});
}

/** One of NoaCG's typefaces as the newest copy holds it, or null.
 *  @param {string} file its name on noacg.studio, without the ending */
export async function typefaceIn(file) {
  const page = folder && /^[\w-]+$/.test(file) && (await pagesIn(folder)).find((one) => one.from === noacgUrl());
  return page ? fs.readFile(path.join(page.dir, 'fonts', `${file}.woff2`)).catch(() => null) : null;
}

let fetching = null;
/** Has the page that the site has now, as far as the `noacg` command noted it: after every command, for the
 *  time without the site. `ask` looks at the site itself. It never fails: without it the copies stay as they
 *  are, and the next command asks again. */
export function freshPage({ fetch = asks, ask = false } = {}) {
  if (!folder) return Promise.resolve(null);
  fetching ??= (async () => {
    const site = noacgUrl();
    const last = noted(folder, site)?.commit;
    if (!ask && (!last || last === whole)) return null;
    // From then on an older copy is out of date, also when the files of this one do not arrive. A command that
    // noted another page while the list was on its way knows better.
    const got = await getPage({ fetch, to: folder, onList: ({ commit, made }) => { if (noted(folder, site)?.commit === last) noteSite(folder, site, { commit, made }); } });
    whole = got.commit;
    return got;
  })().catch(() => null).finally(() => { fetching = null; });
  return fetching;
}
