// The copy of NoaCG's own page that checks and makes graphics, for when noacg.studio cannot be reached.
// Creator keeps the newest one: an older page is wrong about newer graphics. The `noacg` command decides
// by itself when a copy may be used (cli/src/keptPage.ts), and finds them through NOACG_KEPT_PAGE. The
// installer brings the first one (scripts/package-window.mjs).
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { noacgUrl, SUPPORTED_BRIDGE_V } from '@noacg/cli/dist/config.js';
import { findKeptPage } from '@noacg/cli/dist/keptPage.js';

/** More than this is not the page. Today it is 98 files with 7.4 MB. */
const MOST = { files: 200, bytes: 30e6 };
const PATH = /^(?:\/[\w-][\w.-]*)+$/;
const COMMIT = /^[0-9a-f]{7,64}$/;
const read = async (file) => JSON.parse(await fs.readFile(file, 'utf8'));

let folder = null;
/** Where the copies lie, for every `noacg` command that this program starts. */
export function keepPagesIn(to) {
  folder = to;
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
 * @returns {Promise<{ commit: string, fetched: boolean }>}
 */
export async function getPage({ fetch, to, from = noacgUrl() }) {
  const get = async (name) => {
    const answer = await fetch(`${from}${name}`, { credentials: 'omit', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(60_000) });
    if (!answer.ok) throw new Error(`${name} was answered with ${answer.status}`);
    return Buffer.from(await answer.arrayBuffer());
  };
  const list = looked(JSON.parse((await get('/bridge-files.json')).toString('utf8')));
  // It is there only when every file of it is whole.
  if (findKeptPage(to, from)?.commit === list.commit) return { commit: list.commit, fetched: false };
  const place = path.join(to, list.commit);
  const fresh = path.join(to, `.${randomUUID()}`);
  try {
    const left = [...list.files];
    const worker = async () => {
      for (let one = left.shift(); one; one = left.shift()) {
        const bytes = await get(one.path);
        // A new version of the site can come out in the middle of this.
        if (bytes.length !== one.bytes || createHash('sha256').update(bytes).digest('hex') !== one.sha256) throw new Error(`${one.path} is not the file in the list`);
        await fs.mkdir(path.dirname(path.join(fresh, one.path)), { recursive: true });
        await fs.writeFile(path.join(fresh, one.path), bytes);
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
    await fs.writeFile(path.join(fresh, 'kept.json'), JSON.stringify({ from, list }));
    // One with this name that is no whole page.
    await fs.rm(place, { recursive: true, force: true, maxRetries: 5 });
    await fs.rename(fresh, place);
  } catch (error) {
    await fs.rm(fresh, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
    throw error;
  }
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
    await fs.cp(brought.dir, fresh, { recursive: true });
    await fs.rm(path.join(folder, brought.name), { recursive: true, force: true, maxRetries: 5 });
    await fs.rename(fresh, path.join(folder, brought.name));
  }
  // The one that the site had last stays also when a newer one is there: the site can go back to an older one.
  const noted = (await read(path.join(folder, 'site.json')).catch(() => null))?.[site]?.commit;
  const stays = [(await newest(folder))?.name, noted];
  for (const entry of await fs.readdir(folder, { withFileTypes: true })) if (entry.isDirectory() && !stays.includes(entry.name)) await fs.rm(path.join(folder, entry.name), { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}

let fetching = null;
/** Has the page that the site has now, as far as the `noacg` command noted it. `ask` looks at the site
 *  itself. It never fails: without it the copies stay as they are, and the next check asks again. */
export function freshPage({ fetch, ask = false }) {
  fetching ??= (async () => {
    const noted = (await read(path.join(folder, 'site.json')).catch(() => null))?.[noacgUrl()]?.commit;
    const have = noted && (await pagesIn(folder)).some((one) => one.name === noted && one.from === noacgUrl());
    return ask || (noted && !have) ? await getPage({ fetch, to: folder }) : null;
  })().catch(() => null).finally(() => { fetching = null; });
  return fetching;
}
