// Undo and redo of a whole project, also after a restart. Each step is a full picture of the folder.
// The contents are kept once each, by checksum, in a store of Creator's own outside the project,
// so that an agent never works on them. Files are streamed: a large video is never held in memory.
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { leadsToAnother } from './brought.mjs';

/** Git has a history of its own, the packages of a program come from its list again, and the systems write
 *  the others by themselves. */
export const NOT_OURS = new Set(['.git', 'node_modules', '.ds_store', 'thumbs.db', 'desktop.ini']);
/** A file on its way into the project. Creator removes only those that it noted as its own. */
const ARRIVING = '.noacg-creator-';
/** How much disk space the undo of one project may take. */
const MOST = 2 * 1024 ** 3;
/** Windows refuses while another program has the file open, and a virus scanner opens each new one.
 *  On a busy computer that takes seconds. */
export const BUSY = new Set(['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY']);
/** A file changed this recently could change again without a new time on it. */
const TOO_FRESH = 2_000_000_000n;

const later = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const gone = (error) => (error.code === 'ENOENT' ? null : Promise.reject(error));
const same = (a, b) => a?.hash === b?.hash && a?.link === b?.link;

/** Windows refuses a moment while another program reads the file. */
export async function patiently(work, tries = 40) {
  for (let left = tries - 1; ; left -= 1) {
    try { return await work(); } catch (error) {
      if (!left || !BUSY.has(error.code)) throw error;
      await later(100);
    }
  }
}

/** Copies a file and returns the checksum and size of what was copied. */
async function copy(from, to) {
  const hash = createHash('sha256');
  let size = 0;
  const source = await fs.open(from, 'r');
  try {
    const target = await fs.open(to, 'wx');
    try {
      const chunk = Buffer.allocUnsafe(1 << 20);
      for (;;) {
        const { bytesRead } = await source.read(chunk, 0, chunk.length, null);
        if (!bytesRead) break;
        const part = chunk.subarray(0, bytesRead);
        hash.update(part);
        size += bytesRead;
        for (let at = 0; at < bytesRead;) at += (await target.write(part, at)).bytesWritten;
      }
      await target.sync();
    } finally { await target.close(); }
  } finally { await source.close(); }
  return { hash: hash.digest('hex'), size };
}

/** Replaces a file in one go, so that a stop in the middle leaves the old one. */
export async function writeWhole(file, text) {
  const next = `${file}.${randomBytes(4).toString('hex')}.new`;
  try {
    const handle = await fs.open(next, 'wx');
    try {
      await handle.writeFile(text);
      await handle.sync();
    } finally { await handle.close(); }
    await patiently(() => fs.rename(next, file));
  } catch (error) {
    // A full disk: half a file beside the graphic would be taken for a part of it.
    await fs.rm(next, { force: true }).catch(() => {});
    throw error;
  }
}

/** Where a link to nowhere leads: its file is made there. */
async function endOf(file) {
  for (let links = 0; links < 40; links++) {
    const next = await fs.readlink(file).catch(() => null);
    if (next === null) return file;
    file = path.resolve(await fs.realpath(path.dirname(file)), next);
  }
  return file;
}

/** Puts what `write` makes in the place of a file that a person keeps, or leaves everything as it was. The same rules
 *  as the command's own exports (cli/src/wholeFile.ts): through a link to its file, with the permissions of the earlier
 *  one, and not over one that may not be changed.
 *  @param {string} file
 *  @param {(name: string) => Promise<unknown>} write makes the whole file under the name it is given */
export async function replaceWhole(file, write) {
  const known = await fs.stat(file).catch((error) => (error.code === 'ENOENT' ? null : Promise.reject(error)));
  // A pipe has nothing to lose.
  if (known && !known.isFile()) return void await write(file);
  const to = known ? await fs.realpath(file) : await endOf(file);
  if (known) await fs.access(to, fs.constants.W_OK);
  // Short: the longest name that a file can have leaves no room for an ending.
  const next = path.join(path.dirname(to), `.noacg-${randomBytes(6).toString('hex')}.tmp`);
  try {
    await write(next);
    const handle = await fs.open(next, 'r+');
    try {
      if (known) await handle.chmod(known.mode).catch(() => { /* a disk without permissions of its own */ });
      await handle.sync().catch((error) => { if (!['EINVAL', 'ENOTSUP', 'ENOSYS', 'EISDIR'].includes(error.code)) throw error; });
    } finally { await handle.close(); }
    await patiently(() => fs.rename(next, to));
  } catch (error) {
    await fs.rm(next, { force: true }).catch(() => {});
    throw error;
  }
}

/** What is different between two moments, by file name. */
export function difference(before, after) {
  return {
    added: [...after.keys()].filter((name) => !before.has(name)),
    removed: [...before.keys()].filter((name) => !after.has(name)),
    changed: [...after.keys()].filter((name) => before.has(name) && !same(before.get(name), after.get(name))),
  };
}
const anyOf = ({ added, removed, changed }) => added.length + removed.length + changed.length > 0;

export class History {
  /** Changes that nobody told Creator about since the project was last open, or null. */
  noticed = null;
  /** Work that Creator was closed in the middle of: `{ by, step }`, where `step` is null when it changed nothing. */
  interrupted = null;
  /** The form of the notes on the disk. A project with a graphic from elsewhere has 2 or 3 (`formOf`), so that an older
   *  Creator, which would check and change such a graphic or play it wrongly, does not open it. */
  form = 1;
  #steps = [];
  #at = -1;
  /** What was going on, so that a stop in the middle can be made good at the next start. */
  #pending = null;
  #seen = new Map();
  #busy = false;
  /** The start of the names of the files on their way in. */
  #arriving = `${ARRIVING}${randomBytes(8).toString('hex')}-`;
  #ours = new Set([this.#arriving]);
  /** What came into the store since it was last tidied. */
  #grown = 0;

  /**
   * @param {string} project the folder with the graphics
   * @param {string} store Creator's own folder for this project, outside of it
   * @param {{ keep?: number, most?: number, remember?: Function }} options how many steps to keep, and in how many bytes.
   *   `remember` is `remembered` of tune.mjs: what was set by hand, kept with each step so that undo and a restart know it too
   */
  static async open(project, store, { keep = 200, most = MOST, form = 1, remember } = {}) {
    const history = new History(await fs.realpath(project), store, keep, most, remember);
    await fs.mkdir(path.join(store, 'objects'), { recursive: true });
    await history.#load(form);
    return history;
  }

  constructor(project, store, keep, most, remember) {
    Object.assign(this, { project, store, keep, most, remember });
  }

  /** @returns {{ label: string, by: string, at: string, now: boolean, added: string[], removed: string[], changed: string[] }[]} oldest first */
  get steps() {
    return this.#steps.map(({ label, by, at, changes }, i) => ({ label, by, at, ...changes, now: i === this.#at }));
  }

  /** Whether the step of this time was taken back. One too old to be kept was not. */
  isUndone(at) {
    return at >= this.#steps[0]?.at && !this.#steps.slice(0, this.#at + 1).some((step) => step.at === at);
  }

  /** A name for the project as the newest look found it, for `since`. */
  get now() { return this.#steps[this.#at].tree; }

  /** The files of the newest look, by name. @returns {Promise<Map<string, { hash?: string, link?: string }>>} */
  async files() { return (await this.#tree(this.#at)).files; }

  /** What `remember` gave for the project as it is now. */
  async made() { return (await this.#tree(this.#at)).made ?? {}; }

  /** The files that differ from an earlier moment, or null when that moment is no longer kept. */
  async since(moment) {
    const { files } = await this.#tree(this.#at);
    const then = await this.#read(moment).catch(gone);
    return then && Object.values(difference(then.files, files)).flat();
  }

  get canUndo() { return !this.#busy && this.#at > 0; }
  get canRedo() { return !this.#busy && this.#at < this.#steps.length - 1; }

  /**
   * Runs something that changes the project and keeps it as one step, whatever happens inside: an
   * agent's turn together with the `noacg validate` after it, or one edit by hand. What someone else
   * changed before it gets a step of its own first.
   * @param {{ label: string, by: string, tuned?: boolean, amend?: boolean, even?: boolean, whole?: string[] }} about `amend` adds to the newest step instead,
   *   for what follows from it later: the check after an edit by hand. `even` when no file changes there is a step.
   *   `whole` when half of it must not stay: the folders that the work removes, before it writes anything. When that fails,
   *   what is missing in them comes back, and what somebody else saved meanwhile stays.
   *   `tuned` when a person set values of a graphic, for `remember`
   * @param {(removal: { still: (name: string) => Promise<void>, writes: () => void }) => Promise<T>} work with `whole` it
   *   gets `still`, which throws for a file of the project that the history does not have as it is now, and `writes`, to
   *   call once all is removed. What fails after that stays as a step, for Undo
   * @returns {Promise<{ result: T, step: object|null, noticed: object|null }>} `step` is null when nothing changed, unless `even`
   * @template T
   */
  turn({ label, by, tuned = false, amend = false, even = false, whole }, work) {
    const about = { label, by, ...(tuned && { tuned }) };
    return this.#alone(async () => {
      const noticed = await this.#notice();
      const [seen, kept] = whole ? [(await this.#scan()).files, (await this.#tree(this.#at)).files] : [];
      await this.#save({ kind: 'turn', ...about, ...(whole && { arriving: this.#arriving }) });
      let [wrote, done] = [false, null];
      const still = async (name) => {
        if (name.split('/').some((part) => NOT_OURS.has(part.toLowerCase()))) return;
        const [is, was] = [seen.get(name), kept.get(name)];
        // Saved between the two looks, it would be in no step.
        if (!same(is, was)) throw new Error(`${name} was changed by another program`);
        // Another name of the same file went, which leaves a mark on this one. Its content decides.
        try { await this.#unchanged(name, is); } catch (error) { if (!is?.hash || !same(await this.#fileAt(name), was)) throw error; }
      };
      try {
        const result = await work({ still, writes: () => { wrote = true; } });
        done = { result };
        return { result, step: await this.#keep(about, { amend, even }), noticed };
      } catch (error) {
        if (whole && !done) await this.#afterHalf(about, whole, wrote, error);
        else await this.#keep(about, { amend });
        // All of it went, and only the notes needed a second try.
        if (whole && done) return { ...done, step: this.steps[this.#at], noticed };
        throw error;
      }
    });
  }

  /** Looks for changes by someone else and keeps them as a step of their own. */
  notice() { return this.#alone(() => this.#notice()); }

  /** One step back. When someone else changed files in the meantime, only that is kept as a step, and
   *  nothing is undone: the person did not know what the undo would take away.
   *  @returns {Promise<{ moved: boolean, noticed: object|null, step: object|null }>} `step` is what was undone */
  undo() { return this.#alone(() => this.#move(-1)); }
  redo() { return this.#alone(() => this.#move(1)); }

  async #alone(work) {
    if (this.#busy) throw new Error('The project is being changed at this moment');
    this.#busy = true;
    try { return await work(); } finally { this.#busy = false; }
  }

  async #load(form) {
    this.form = form;
    const text = await fs.readFile(path.join(this.store, 'history.json'), 'utf8').catch(gone);
    if (text !== null) {
      let kept;
      try { kept = JSON.parse(text); } catch { throw new Error('The undo history of this project cannot be read'); }
      if (![1, 2, 3].includes(kept.version)) throw new Error('The undo history of this project was made by a newer version');
      this.form = Math.max(form, kept.version);
      this.#steps = kept.steps;
      this.#at = kept.at;
      this.#pending = kept.pending;
      if (this.#pending?.arriving?.startsWith(ARRIVING)) this.#ours.add(this.#pending.arriving);
      const seen = await fs.readFile(path.join(this.store, 'seen.json'), 'utf8').then(JSON.parse).catch(() => []);
      this.#seen = new Map(seen);
    }
    if (this.#at < 0) {
      await this.#keep({ label: 'Start', by: 'start' }, { first: true });
    } else if (this.#pending?.kind === 'move') {
      // Stopped in the middle of an undo: finish it. A file that someone changed since stays as it is.
      const { to } = this.#pending;
      await this.#apply(await this.#tree(this.#at), await this.#tree(to), true);
      this.#at = to;
      await this.#save();
      this.noticed = await this.#notice();
    } else if (this.#pending?.kind === 'turn') {
      const { by } = this.#pending;
      this.interrupted = { by, step: await this.#keep(this.#pending) };
    } else {
      this.noticed = await this.#notice();
    }
    // Only makes room, so a trouble in it does not keep anyone from the project.
    await this.#tidy().catch(() => {});
  }

  async #notice() {
    // Work whose step could not be kept, as on a full disk, still has its own name.
    const own = this.#pending?.kind === 'turn' && this.#pending;
    const step = await this.#keep(own || { label: 'Changed outside Creator', by: 'other' });
    return own || !step ? null : { added: step.added, removed: step.removed, changed: step.changed };
  }

  /** Keeps the project as it is now, when it differs from the step before. */
  async #keep({ label, by, tuned }, { first = false, amend = false, even = false } = {}) {
    const now = await this.#scan();
    const changes = first ? { added: [], removed: [], changed: [] } : difference((await this.#tree(this.#at)).files, now.files);
    if (!first && !even && !anyOf(changes)) {
      if (this.#pending) await this.#save();
      return null;
    }
    const into = amend && this.#at > 0;
    let step = into ? this.#steps[this.#at] : { label, by, at: new Date().toISOString(), ...(tuned && { tuned }), changes };
    const before = first ? null : await this.#tree(into ? this.#at - 1 : this.#at);
    if (into) step = { ...step, changes: difference(before.files, now.files) };
    step.tree = await this.#putTree({ ...now, made: before && await this.#made(before, now, step) });
    this.#steps = [...this.#steps.slice(0, this.#at + (into ? 0 : 1)), step].slice(-this.keep);
    this.#at = this.#steps.length - 1;
    await this.#save();
    if (this.#grown > this.most / 10) await this.#tidy().catch(() => {});
    return this.steps[this.#at];
  }

  /** A trouble in it costs a way back in Tune, never the step. */
  async #made(before, after, { tuned = false }) {
    const text = (file) => (file?.hash ? fs.readFile(this.#object(file.hash)) : null);
    return this.remember?.({ was: before.made ?? {}, tuned, before: before.files, after: after.files, text }).catch(() => ({}));
  }

  async #move(by) {
    const noticed = await this.#notice();
    const to = this.#at + by;
    if (noticed || to < 0 || to >= this.#steps.length) return { moved: false, noticed, step: null };
    const [here, there] = [await this.#tree(this.#at), await this.#tree(to)];
    await this.#whole(there);
    await this.#room(here, there);
    await this.#save({ kind: 'move', to, arriving: this.#arriving });
    try {
      await this.#apply(here, there);
    } catch (error) {
      // Back to where it was. If that fails too, the next start finishes the move.
      await this.#apply(there, here, true);
      await this.#save();
      throw BUSY.has(error.code) ? new Error('Another program is using a file of this project, so nothing was changed. Try again in a moment.', { cause: error }) : error;
    }
    const step = this.steps[Math.max(this.#at, to)];
    this.#at = to;
    await this.#save();
    return { moved: true, noticed: null, step };
  }

  /** After work that must not stay by half. While it only removed, what is missing comes back. Once it `wrote`, nobody can
   *  tell its files from those that somebody else saved, so it stays as one step and the person takes it back. */
  async #afterHalf(about, removed, wrote, cause) {
    if (!wrote) {
      const trouble = await this.#putBack(removed).then(() => null, (error) => error);
      // All is there, whatever becomes of the notes.
      if (!trouble) { this.#pending = null; return void await this.#notice().then(() => this.#save()).catch(() => {}); }
      cause = trouble;
    }
    const half = await this.#keep({ ...about, label: `${about.label}, not finished` }).catch(() => null);
    throw new Error(`${BUSY.has(cause?.code ?? cause?.cause?.code) ? 'Another program uses files of this project, so this' : 'This'} went only by half.${half ? ` Undo brings back what is missing.${half.added.length + half.changed.length ? ' It also takes back anything that another program saved meanwhile, and Redo has that.' : ''}` : ''}`, { cause });
  }

  /** Puts back what is missing in these folders since the newest step. */
  async #putBack(folders) {
    const mine = (name) => folders.some((folder) => name === folder || name.startsWith(`${folder}/`));
    const [was, disk] = [await this.#tree(this.#at), await this.#scan()];
    const to = { files: new Map([...was.files].filter(([name]) => mine(name) && !disk.files.has(name))), dirs: new Set([...[...was.dirs].filter(mine), ...disk.dirs]) };
    await this.#whole(to);
    await this.#apply({ files: new Map() }, to);
  }

  /** Turns the project from one moment into another. Nothing that is in neither of them is touched.
   *  @param {boolean} finish after a stop or a failure: go on past files that someone else changed */
  async #apply(from, to, finish = false) {
    const disk = await this.#scan();
    const work = [];
    for (const name of new Set([...from.files.keys(), ...to.files.keys()])) {
      const [is, goal] = [disk.files.get(name), to.files.get(name)];
      if (same(is, goal)) continue;
      if (same(is, from.files.get(name))) work.push({ name, is, goal });
      else if (!finish) throw new Error(`${name} was changed by another program`);
    }
    // First everything that goes, so that a folder can become a file and logo.png can become Logo.png.
    for (const { name, is } of work.filter(({ goal }) => !goal)) {
      await this.#unchanged(name, is);
      await patiently(() => fs.unlink(this.#place(name)));
    }
    const left = [...disk.dirs].filter((name) => !to.dirs.has(name)).sort((a, b) => b.length - a.length);
    for (const name of left) await patiently(() => fs.rmdir(this.#place(name)), 2).catch(() => {});
    for (const name of [...to.dirs].sort((a, b) => a.length - b.length)) {
      await this.#insideStill(name);
      await fs.mkdir(this.#place(name), { recursive: true });
    }
    for (const { name, is, goal } of work.filter((one) => one.goal)) await this.#put(name, is, goal);
  }

  async #put(name, is, goal) {
    await this.#insideStill(name);
    const place = this.#place(name);
    const arriving = path.join(path.dirname(place), `${this.#arriving}${randomBytes(6).toString('hex')}`);
    try {
      if (goal.link !== undefined) await fs.symlink(goal.link, arriving, goal.dir ? 'junction' : 'file');
      else if ((await copy(this.#object(goal.hash), arriving)).hash !== goal.hash) throw new Error(`Creator's own copy of ${name} is damaged`);
      await this.#unchanged(name, is);
      // Windows does not put a file in the place of one that is marked as read-only, or of a link to a folder.
      if (is?.link !== undefined) await patiently(() => fs.unlink(place));
      else if (is && process.platform === 'win32') await fs.chmod(place, 0o666);
      await patiently(() => fs.rename(arriving, place));
    } catch (error) {
      await fs.rm(arriving, { force: true });
      throw error;
    }
  }

  /** The last look before a file is replaced or removed. */
  async #unchanged(name, is) {
    const now = await fs.lstat(this.#place(name), { bigint: true }).catch(gone);
    if (is ? !now || mark(now) !== is.mark : now) throw new Error(`${name} was changed by another program`);
  }

  /** A folder on the way that became a link would lead the writing out of the project. */
  async #insideStill(name) {
    for (let at = path.dirname(name); at !== '.'; at = path.dirname(at)) {
      if ((await fs.lstat(this.#place(at)).catch(gone))?.isSymbolicLink()) throw new Error(`${at} is a link now`);
    }
  }

  /** The project at this moment, with every content in the store. An agent's program can still be
   *  writing, so a file that changes or goes while it is read means another look. */
  async #scan() {
    for (let left = 7; ; left -= 1) {
      try {
        const now = { files: new Map(), dirs: new Set() };
        await this.#look('', now);
        return now;
      } catch (error) {
        if (!left || !(BUSY.has(error.code) || error.code === 'ENOENT' || error.code === 'CHANGING')) throw error;
        await later(150);
      }
    }
  }

  async #look(folder, now) {
    for (const entry of await fs.readdir(this.#place(folder), { withFileTypes: true })) {
      const name = folder ? `${folder}/${entry.name}` : entry.name;
      if (NOT_OURS.has(entry.name.toLowerCase())) continue;
      if (!entry.isDirectory() && [...this.#ours].some((ours) => entry.name.startsWith(ours))) await fs.rm(this.#place(name), { force: true });
      else if (entry.isSymbolicLink()) {
        const at = this.#place(name);
        const link = await fs.readlink(at);
        const dir = !leadsToAnother(link) && await fs.stat(at).then((target) => target.isDirectory(), () => false);
        now.files.set(name, { link, ...(dir && { dir }), mark: mark(await fs.lstat(at, { bigint: true })) });
      } else if (entry.isDirectory()) {
        now.dirs.add(name);
        await this.#look(name, now);
      } else if (entry.isFile()) now.files.set(name, await this.#fileAt(name));
    }
  }

  async #fileAt(name) {
    const place = this.#place(name);
    const stat = await fs.lstat(place, { bigint: true });
    const seen = this.#seen.get(name);
    if (seen?.mark === mark(stat) && await this.#has(seen)) return seen;
    const arriving = path.join(this.store, 'objects', `${randomBytes(8).toString('hex')}.new`);
    try {
      const copied = await copy(place, arriving);
      if (mark(await fs.lstat(place, { bigint: true })) !== mark(stat)) throw Object.assign(new Error(`${name} keeps changing`), { code: 'CHANGING' });
      const file = { ...copied, mark: mark(stat) };
      if (!await this.#has(file)) {
        await fs.mkdir(path.dirname(this.#object(file.hash)), { recursive: true });
        await patiently(() => fs.rename(arriving, this.#object(file.hash)));
        this.#grown += file.size;
      }
      const newest = stat.mtimeNs > stat.ctimeNs ? stat.mtimeNs : stat.ctimeNs;
      if (BigInt(Date.now()) * 1_000_000n - newest > TOO_FRESH) this.#seen.set(name, file);
      else this.#seen.delete(name);
      return file;
    } finally {
      await fs.rm(arriving, { force: true });
    }
  }

  #place(name) { return path.join(this.project, ...name.split('/')); }
  #object(hash) { return path.join(this.store, 'objects', hash.slice(0, 2), hash.slice(2)); }
  async #has({ hash, size }) { return (await fs.stat(this.#object(hash)).catch(gone))?.size === size; }

  /** Before the project is touched: is there a copy of everything it will need? */
  async #whole({ files }) {
    for (const [name, file] of files) if (file.hash && !await this.#has(file)) throw new Error(`Creator's own copy of ${name} is missing`);
  }

  /** Half of a move could not be taken back on a full disk. */
  async #room(here, there) {
    const { bavail, bsize } = await fs.statfs(this.project).catch(() => ({ bavail: Infinity, bsize: 1 }));
    const more = [...there.files].filter(([name, file]) => file.size && !same(file, here.files.get(name))).reduce((sum, [, { size }]) => sum + size, 0);
    if (more > bavail * bsize) throw Object.assign(new Error('The disk is full'), { code: 'ENOSPC' });
  }

  async #putTree({ files, dirs, made }) {
    const text = JSON.stringify({ files: [...files].map(([name, { mark: _, ...file }]) => [name, file]), dirs: [...dirs], ...(made && Object.keys(made).length && { made }) });
    const hash = createHash('sha256').update(text).digest('hex');
    await fs.mkdir(path.dirname(this.#object(hash)), { recursive: true });
    await writeWhole(this.#object(hash), text);
    return hash;
  }

  #tree(at) { return this.#read(this.#steps[at].tree); }

  async #read(tree) {
    const { files, dirs, made } = JSON.parse(await fs.readFile(this.#object(tree), 'utf8'));
    // A step from an earlier build can hold what is left alone now.
    const ours = (name) => !name.split('/').some((part) => NOT_OURS.has(part.toLowerCase()));
    return { files: new Map(files.filter(([name]) => ours(name))), dirs: new Set(dirs.filter(ours)), made };
  }

  async #save(pending = null) {
    await writeWhole(path.join(this.store, 'seen.json'), JSON.stringify([...this.#seen]));
    await writeWhole(path.join(this.store, 'history.json'), JSON.stringify({ version: this.form, at: this.#at, pending, steps: this.#steps }));
    this.#pending = pending;
  }

  /** Lets go of the oldest steps when they take too much space, and removes copies that no step needs
   *  any more. The project as it is now and the step before it always stay. */
  async #tidy() {
    const needed = new Set();
    let size = 0;
    let first = this.#steps.length;
    while (first > 0) {
      const { tree } = this.#steps[first - 1];
      const files = [...(await this.#tree(first - 1)).files.values()].filter(({ hash }) => hash && !needed.has(hash));
      const more = [...new Map(files.map((file) => [file.hash, file.size])).values()].reduce((sum, one) => sum + one, 0);
      if (first - 1 < this.#at - 1 && size + more > this.most) break;
      first -= 1;
      size += more;
      needed.add(tree);
      for (const { hash } of files) needed.add(hash);
    }
    if (first > 0) {
      this.#steps = this.#steps.slice(first);
      this.#at -= first;
      await this.#save(this.#pending);
    }
    this.#grown = 0;
    const objects = path.join(this.store, 'objects');
    for (const entry of await fs.readdir(objects, { withFileTypes: true, recursive: true })) {
      if (!entry.isFile()) continue;
      const at = path.join(entry.parentPath, entry.name);
      if (!needed.has(path.relative(objects, at).split(path.sep).join(''))) await fs.rm(at, { force: true }).catch(() => {});
    }
  }
}

/** Tells whether a file was touched, without reading it. */
function mark({ size, mtimeNs, ctimeNs, ino }) {
  return [size, mtimeNs, ctimeNs, ino].join(' ');
}
