// The projects a person has: ordinary folders with graphics, which work without Creator. What Creator
// remembers about each one is in a folder of its own, where no agent works.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { formOf, strangeIn } from './elsewhere.mjs';
import { History, NOT_OURS, writeWhole } from './history.mjs';
import { remembered } from './tune.mjs';

const exists = (folder) => fs.stat(folder).then((at) => at.isDirectory(), () => false);

function holds(outer, inner) {
  const relative = path.relative(outer, inner);
  return relative === '' || (!path.isAbsolute(relative) && relative.split(path.sep)[0] !== '..');
}

/** A folder name that Windows, macOS and Linux accept. */
export function folderName(name) {
  const plain = name.normalize('NFC').replace(/[<>:"/\\|?*\p{Cc}]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 60).replace(/^[. ]+|[. ]+$/g, '');
  return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(plain) ? `${plain} project` : plain || 'Untitled';
}

/** Beside the projects: the spreadsheets that a person fills in. It is no project itself. */
export const SPREADSHEETS = 'Spreadsheets';

/** Undo keeps a copy of everything in the project's folder. */
const MOST = 1024 ** 3;
const MOST_FILES = 20_000;

/** Whether a folder is small enough for that. It stops as soon as it is not. */
async function small(folder) {
  let [bytes, files] = [0, 0];
  const walk = async (dir) => {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      if (NOT_OURS.has(entry.name.toLowerCase())) continue;
      if (entry.isDirectory()) { if (!await walk(path.join(dir, entry.name))) return false; } else if (entry.isFile()) {
        files += 1;
        bytes += (await fs.lstat(path.join(dir, entry.name)).catch(() => ({ size: 0 }))).size;
        if (bytes > MOST || files > MOST_FILES) return false;
      }
    }
    return true;
  };
  return walk(folder);
}

export class Projects {
  #line = Promise.resolve();

  /**
   * @param {object} places
   * @param {string} places.data Creator's own folder
   * @param {string} places.documents where new projects go
   */
  constructor({ data, documents, home = os.homedir() }) {
    Object.assign(this, { data, documents, home });
  }

  /** @returns {Promise<{ id: string, name: string, folder: string, opened: string, sessions: Record<string, object>, missing: boolean }[]>} the last opened first */
  async list({ removed = false } = {}) {
    const ids = await fs.readdir(this.data).catch((error) => (error.code === 'ENOENT' ? [] : Promise.reject(error)));
    const found = [];
    for (const id of ids) {
      // One that cannot be read must not hide the others. Its folder with graphics is not touched.
      const about = await this.#read(id).catch(() => null);
      if (about && (removed || !about.removed)) found.push({ ...about, missing: !await exists(about.folder) });
    }
    return found.sort((a, b) => b.opened.localeCompare(a.opened));
  }

  /** Makes a project with a folder of its own.
   *  @param {string} name
   *  @param {string} [from] a folder with what it begins with. When that fails, the folder goes too. */
  async create(name, from) {
    await fs.mkdir(this.documents, { recursive: true });
    const wanted = folderName(name);
    for (let n = 1; ; n += 1) {
      const own = n === 1 ? wanted : `${wanted} ${n}`;
      if (own.toLowerCase() === SPREADSHEETS.toLowerCase()) continue;
      const folder = path.join(this.documents, own);
      try {
        await fs.mkdir(folder);
      } catch (error) {
        if (error.code === 'EEXIST') continue;
        throw error;
      }
      if (!from) return this.#add(name.trim() || wanted, await fs.realpath(folder));
      try {
        await fs.cp(from, folder, { recursive: true });
        return await this.#add(name.trim() || wanted, await fs.realpath(folder));
      } catch (error) {
        await fs.rm(folder, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
        throw error;
      }
    }
  }

  /** Takes a folder that is there already. The same folder is always the same project. Its agents ask until
   *  the person chooses otherwise for it. */
  async adopt(folder) {
    const real = await fs.realpath(folder);
    const known = await this.#fits(real);
    if (known) return known;
    if (!await small(real)) throw new Error('This folder is too large for a project. Creator keeps a copy of everything in it, so that you can undo. Choose a folder that holds only the graphics, with less than 1 GB');
    const elsewhere = strangeIn(real);
    return this.#add(path.basename(real), real, { auto: false, ...(elsewhere && { elsewhere }) });
  }

  /** The folder was moved or renamed outside Creator. Its undo history goes on. It can be another folder
   *  than before, so it starts in Ask permission, like every folder that Creator did not make. */
  async moved(id, folder) {
    const real = await fs.realpath(folder);
    const known = await this.#fits(real, id);
    if (known) throw new Error(`This folder already belongs to the project "${known.name}"`);
    return this.update(id, { folder: real, auto: false });
  }

  /** @param {{ name?: string, folder?: string, sessions?: Record<string, object>, agent?: string, style?: object, auto?: boolean, removed?: boolean }} change `sessions` holds each agent's conversation, to go on with it later. `auto` is a choice for this project alone */
  update(id, change) {
    // One after another: two at once would each write back what the other had not changed yet.
    const work = async () => {
      const about = { ...await this.#read(id), ...change };
      await writeWhole(this.#about(id), JSON.stringify(about, null, 2));
      return about;
    };
    const done = this.#line.then(work);
    this.#line = done.catch(() => {});
    return done;
  }

  /** Takes a project off the list. Its folder stays, and its undo comes back when the folder is opened again. */
  remove(id) { return this.update(id, { removed: true }); }

  /** @returns {Promise<{ project: object, history: History }>} */
  async open(id) {
    const { folder, name, elsewhere } = await this.#read(id);
    if (!await exists(folder)) throw new Error(`The folder of "${name}" is not there: ${folder}`);
    const store = path.join(this.data, id, 'history');
    const history = await History.open(folder, store, { form: formOf(elsewhere), remember: remembered }).catch(async (error) => {
      // A first look that failed, as on a full disk, leaves copies that nothing would ever use.
      if (!await fs.stat(path.join(store, 'history.json')).catch(() => null)) await fs.rm(store, { recursive: true, force: true }).catch(() => {});
      throw error;
    });
    return { project: await this.update(id, { opened: new Date().toISOString(), removed: false }), history };
  }

  /** Where the files that graphics came in are kept as they were. */
  came(id) { return path.join(this.data, id, 'came'); }

  #about(id) { return path.join(this.data, id, 'project.json'); }
  async #read(id) { return JSON.parse(await fs.readFile(this.#about(id), 'utf8')); }

  async #add(name, folder, more = {}) {
    const id = randomUUID();
    const about = { id, name, folder, opened: new Date().toISOString(), sessions: {}, ...more };
    await fs.mkdir(path.join(this.data, id), { recursive: true });
    await writeWhole(this.#about(id), JSON.stringify(about, null, 2));
    return about;
  }

  /** Undo works on everything in the folder, so it must not be one that holds more than a project.
   *  @returns {Promise<object|undefined>} the project that already has exactly this folder */
  async #fits(folder, besides) {
    if (!await exists(folder)) throw new Error('This is not a folder');
    const real = async (place) => fs.realpath(place).catch(() => path.resolve(place));
    const [home, data, documents] = await Promise.all([this.home, this.data, this.documents].map(real));
    if ([home, data, documents].some((place) => holds(folder, place)) || holds(data, folder)) {
      throw new Error('Choose a folder that holds only this project');
    }
    if (path.relative(path.join(documents, SPREADSHEETS), folder) === '') throw new Error('This folder holds the spreadsheets of all your projects');
    const others = (await this.list({ removed: true })).filter((one) => one.id !== besides);
    const known = others.find((one) => path.relative(one.folder, folder) === '');
    // One that was taken off the list comes back by this, so it is looked at like a new one.
    const near = (!known || known.removed) && others.find((one) => !one.removed && (holds(one.folder, folder) || holds(folder, one.folder)));
    if (near) throw new Error(`This folder and the project "${near.name}" are inside one another`);
    return known;
  }
}
