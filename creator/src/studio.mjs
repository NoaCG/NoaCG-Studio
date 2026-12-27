// "Add to Studio": puts the graphics of a project in a production of NoaCG Studio, off air. The work is
// `noacg save`, the same as in a terminal or an agent's. Here is only what the window adds: the order,
// folders and pins that the person keeps with the project, and one answer it can show.
// What is added is a copy, made when the plan was asked for. The plan speaks about that copy, so nothing
// that changed since can go along unseen.
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { noacgUrl } from '@noacg/cli/dist/config.js';
import { agentEnv, AS_NODE, noacgEntry, ownSignIn } from './agents.mjs';
import { inWords, SAID } from './check.mjs';
import { fieldsIn } from './handedit.mjs';
import { writeWhole } from './history.mjs';
import { freshPage } from './page.mjs';

/** In the project's folder, so that the agent can read and change it, and undo covers it. The format is
 *  the one of `noacg save --rundown`: { cues, folders?, pins?, data?, bindings?, sheets?, devices? }. */
export const RUNDOWN = 'rundown.json';
export const ADDED = 'Added. Nothing is on air until you press Take.';
/** What an existing production cannot take from outside, by the name the plan has for it. */
const ONLY_NEW = { folders: ['folders'], pins: ['pins'], data: ['data', 'bindings', 'sheets'], cues: ['devices'] };

/** One `noacg` command with its answer as an object. `onLine` hears its progress. */
export const answerOf = (args, { onLine, signal } = {}) => new Promise((resolve) => {
  const child = spawn(process.execPath, [noacgEntry(), ...args, '--json'], { env: { ...agentEnv().env, ...ownSignIn(), ...AS_NODE }, signal, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  let said = '';
  child.stdout.setEncoding('utf8').on('data', (text) => { out += text; });
  child.stderr.setEncoding('utf8').on('data', (text) => {
    said += text;
    for (const line of text.split('\n')) if (line.trim()) onLine?.(line.trim());
  });
  const end = (problem) => {
    let answer;
    try { answer = JSON.parse(out); } catch { answer = { ok: false, error: problem ?? said.trim().split('\n').at(-1) ?? '' }; }
    void freshPage();
    resolve({ ...answer, ...(answer.error && { error: inWords(String(answer.error)) }) });
  };
  child.on('error', (error) => end(error.message));
  child.on('close', () => end());
});

/** @returns {Promise<object | null>} what the person or the agent arranged; null when nobody has */
export async function readRundown(project) {
  const text = await fs.readFile(path.join(project, RUNDOWN), 'utf8').catch((error) => (error.code === 'ENOENT' ? null : Promise.reject(error)));
  if (text === null) return null;
  try {
    const read = JSON.parse(text);
    const rundown = Array.isArray(read) ? { cues: read } : read;
    if (Array.isArray(rundown?.cues)) return rundown;
  } catch { /* said below */ }
  throw new Error(`${RUNDOWN} in the project's folder cannot be read. Ask the agent to repair it, or delete it to start from the graphics.`);
}

/** The cues as Studio would make them: a graphic that nobody arranged gets one at the end. */
export function whole(rundown, titles) {
  const { cues } = rundown ?? { cues: [] };
  return { ...rundown, cues: [...cues, ...titles.filter((title) => !cues.some((cue) => cue.graphic === title)).map((title) => ({ graphic: title, label: title }))] };
}

/** The rundown with the values that a person typed below a picture, in the cue of that graphic. With several
 *  cues nobody can tell which one is meant, so they stay as they are.
 *  @param {Record<string, Record<string, string>>} typed by the title of the graphic, then by field */
export function withTyped(rundown, titles, typed = {}) {
  if (!Object.keys(typed).length) return rundown;
  const all = whole(rundown, titles);
  return { ...all, cues: all.cues.map((cue) => (typed[cue.graphic] && isOnly(all, cue.graphic) ? { ...cue, values: { ...cue.values, ...typed[cue.graphic] } } : cue)) };
}
/** The rundown after the words in a graphic's files changed: its only cue says the new ones too, where it said the old. */
export function rewritten(rundown, title, was, is) {
  if (!isOnly(rundown, title)) return rundown;
  const said = (values) => Object.fromEntries(Object.entries(values).map(([field, value]) => [field, field in is && value === String(was[field] ?? '') ? String(is[field] ?? '') : value]));
  return { ...rundown, cues: rundown.cues.map((cue) => (cue.graphic === title && cue.values ? { ...cue, values: said(cue.values) } : cue)) };
}
export const isOnly = (rundown, title) => (rundown?.cues ?? []).filter((cue) => cue.graphic === title).length <= 1;

/** Call it inside `history.turn()`, so that it can be undone. */
export const writeRundown = (project, rundown) => writeWhole(path.join(project, RUNDOWN), `${JSON.stringify(rundown, null, 2)}\n`);

/** The rundown with one cue in another place. */
export function moved(rundown, from, to) {
  const cues = [...rundown.cues];
  const [cue] = cues.splice(from, 1);
  if (cue) cues.splice(to, 0, cue);
  return { ...rundown, cues };
}

/** The rundown after a graphic got another name. A cue that had the graphic's name gets the new one too,
 *  unless another cue has it. */
export function renamed(rundown, from, to) {
  const same = (label) => label === from && !rundown.cues.some((cue) => cue.label === to || (cue.label === from && cue.graphic !== from));
  const said = (label) => (same(label) ? to : label);
  return {
    ...rundown,
    cues: rundown.cues.map((cue) => (cue.graphic === from ? { ...cue, graphic: to, ...(cue.label && { label: said(cue.label) }) } : cue)),
    ...(rundown.folders && { folders: rundown.folders.map((one) => ({ ...one, ...(one.cues && { cues: one.cues.map(said) }) })) }),
    ...(rundown.pins && { pins: rundown.pins.map((pin) => ({ ...pin, ...(pin.cue && { cue: said(pin.cue) }) })) }),
    ...(rundown.bindings && { bindings: Object.fromEntries(Object.entries(rundown.bindings).map(([title, one]) => [title === from ? to : title, one])) }),
  };
}

/** The rundown after a version of a graphic took the place of the original, and with it the original's cues.
 *  Cues that say nothing but the name are there for each version, and one of them is enough. */
export function replaced(rundown, original, kept) {
  const of = (title) => rundown.cues.filter((cue) => cue.graphic === title);
  const plain = (title) => of(title).every((cue) => cue.label === title && Object.keys(cue).length === 2);
  if (original === kept || !of(original).length) return rundown;
  if (plain(kept)) return renamed(besides(rundown, [kept]), original, kept);
  return plain(original) ? besides(rundown, [original]) : renamed(rundown, original, kept);
}

/** Call it inside `history.turn()`: the rundown of a project follows its graphics, because it knows them by
 *  name. One that is not as it should be stays as it is, and "Add to Studio" says so. */
export async function follow(project, change) {
  let next;
  try {
    const rundown = await readRundown(project);
    next = rundown && change(rundown);
    if (isDeepStrictEqual(next, rundown)) return;
  } catch { return; }
  await writeRundown(project, next);
}

/** The rundown for a part of the graphics: without the cues of the others, which go to another production.
 *  @param {string[]} apart the titles of the others */
export function besides(rundown, apart = []) {
  if (!rundown || !apart.length) return rundown;
  const others = (cue) => apart.includes(cue.graphic);
  const labels = new Set(rundown.cues.filter((cue) => !others(cue)).map(({ label }) => label));
  const gone = new Set(rundown.cues.filter(others).map(({ label }) => label).filter((label) => !labels.has(label)));
  // A folder that held nothing else goes too, and what is pinned with it.
  const empty = new Set((rundown.folders ?? []).filter(({ cues }) => cues?.length && cues.every((label) => gone.has(label))).map(({ name }) => name));
  // A Google Sheet that only the others follow goes with them: Studio takes none that nothing follows.
  const follows = (titles, name) => titles.some((title) => Object.values(rundown.bindings?.[title] ?? {}).some((where) => String(where).startsWith(`sheet.${name}.`)));
  const [away, rest] = [true, false].map((is) => Object.keys(rundown.bindings ?? {}).filter((title) => apart.includes(title) === is));
  return {
    ...rundown,
    cues: rundown.cues.filter((cue) => !others(cue)),
    ...(rundown.sheets && { sheets: rundown.sheets.filter(({ name }) => follows(rest, name) || !follows(away, name)) }),
    ...(rundown.folders && { folders: rundown.folders.filter(({ name }) => !empty.has(name)).map((one) => ({ ...one, ...(one.cues && { cues: one.cues.filter((label) => !gone.has(label)) }) })) }),
    ...(rundown.pins && { pins: rundown.pins.filter(({ cue, folder }) => !gone.has(cue) && !empty.has(folder)) }),
    ...(rundown.bindings && { bindings: Object.fromEntries(Object.entries(rundown.bindings).filter(([title]) => !apart.includes(title))) }),
  };
}

/** Whether the files have room. A plan that says nothing about it is not in the way: Studio refuses too. */
const fits = (storage) => !storage?.adds || storage.used + storage.adds <= storage.limit;

const PUBLISHED = 'This production is published, so Creator does not change its graphics. Add them again as new, or choose another production.';
const UNKNOWN = 'NoaCG Studio did not say what this update would change, so nothing is updated from here. Add the graphics again, or sign in again and try once more.';
export const CHANGED = 'Something changed since you looked, so nothing was added. This is what would be added now.';
const list = (names) => new Intl.ListFormat('en').format(names);

/** Everything that a plan promises. How full the storage is can change without changing the promise. */
const promise = ({ plan, leftOut, ask, error, lost }) => ({ plan: plan && { ...plan, storage: null }, leftOut, ask, error, lost });

/** What belongs to a graphic or its arrangement. Git and an agent's own folders do not. */
const goes = (from) => (source) => source === from || !(path.basename(source).startsWith('.') || path.basename(source) === 'node_modules');

/** The content of the files under a folder, by name. */
async function contents(folder) {
  const found = {};
  for (const entry of await fs.readdir(folder, { withFileTypes: true, recursive: true })) {
    const at = path.join(entry.parentPath, entry.name);
    const name = path.relative(folder, at);
    if (entry.isSymbolicLink()) found[name] = `link ${await fs.readlink(at)}`;
    else if (entry.isFile()) found[name] = createHash('sha256').update(await fs.readFile(at)).digest('hex');
  }
  return found;
}

/** A name for one graphic's files as they were added. */
function versionOf(files, graphic) {
  const own = Object.entries(files).map(([name, sum]) => [name.split(path.sep).join('/'), sum]).filter(([name]) => graphic === '.' || name.startsWith(`${graphic}/`)).sort(([a], [b]) => (a < b ? -1 : 1));
  return createHash('sha256').update(JSON.stringify(own)).digest('hex').slice(0, 24);
}

/** Whether noacg.studio answers, whatever it says. */
const reached = () => fetch(`${noacgUrl()}/version.json`, { method: 'HEAD', signal: AbortSignal.timeout(10_000) }).then(() => true, () => false);

export class Studio {
  #adding = new Map(); // by the id of its plan
  #inUse = new Set(); // the copies that are being added, or wait for their turn
  /** The plan that was asked for last, and the copy it speaks about. */
  #shown = null;
  #asked = 0;

  /**
   * @param {object} options
   * @param {string} options.scratch a folder of Creator's own
   * @param {typeof answerOf} [options.answer]
   * @param {typeof reached} [options.reach]
   */
  constructor({ scratch, answer = answerOf, reach = reached }) { Object.assign(this, { scratch, answer, reach }); }

  /** Whether the person is signed in, or why nobody can tell. Whose account it is stays with the command.
   *  @returns {Promise<{ signedIn: boolean, problem?: string }>} */
  async account() {
    const { ok, loggedIn, error } = await this.answer(['whoami']);
    if (ok === true && loggedIn === true) return { signedIn: true };
    // Without a sign-in the command asks nobody, and the sign-in would open a page that never comes.
    const problem = error ?? (await this.reach() ? null : SAID.studio);
    return { signedIn: false, ...(problem && { problem }) };
  }

  /** Opens the person's browser, where they allow it. Creator never sees a password. What the command says
   *  names the account and a part of the key, so nothing of it goes on but the page that it opens.
   *  @param {(page: string) => void} [onPage]
   *  @returns {Promise<{ signedIn: boolean }>} */
  async signIn(onPage) {
    const { ok } = await this.answer(['login', '--name', 'NoaCG Creator'], { onLine: (line) => { if (/^https?:\/\/\S+$/.test(line)) onPage?.(line); } });
    return { signedIn: ok === true };
  }

  /** Runs something on a copy of graphics, for example an export: `noacg` renews files of a package, and
   *  outside of a step of undo the project itself stays as it is.
   *  @template T
   *  @param {string} project
   *  @param {string[]} graphics
   *  @param {(folders: string[], beside: string) => Promise<T>} work gets the graphics' folders in the copy, and
   *   a folder beside it that goes with it
   *  @returns {Promise<T>} */
  async onCopy(project, graphics, work) {
    const copy = await this.#copy(project, graphics);
    try { return await work(graphics.map((name) => path.join(copy, name)), path.dirname(copy)); } finally { await gone(copy); }
  }

  /**
   * What adding would do, and nothing done.
   * @param {object} what
   * @param {string} what.project the project's folder
   * @param {string[]} what.graphics the graphics' folders in it, in order
   * @param {string[]} [what.apart] the titles of the project's other graphics
   * @param {string[]} [what.titles] their titles, in the same order
   * @param {Record<string, Record<string, string>>} [what.typed] values that only the picture has, by title and field
   * @param {string} what.production a new name, or the name or id of one that is there
   * @param {'update' | 'add'} [what.repeat] for graphics that are there already
   * @returns {Promise<{ id: string | null, plan?: object, leftOut: string[], ask: boolean, lost: { graphic: string, fields: string[] }[], error?: string, reason?: string }>}
   *   `id`: names this plan to `add`; null when another one was asked for since, or when it cannot be done.
   *   `leftOut`: what stays behind because the production is there already: folders, pins, data.
   *   `ask`: some graphics are there already, so the person chooses to update them or to add them again.
   *   `lost`: the fields that an update takes away from graphics that are there.
   */
  async plan(what) {
    const turn = this.#asked += 1;
    const before = this.#shown;
    this.#shown = null;
    if (before && !this.#inUse.has(before.copy)) await gone(before.copy);
    const copy = await this.#copy(what.project, what.graphics);
    try {
      return await this.#show({ what, copy, had: await contents(copy) }, turn);
    } catch (error) {
      await gone(copy);
      throw error;
    }
  }

  /** Asks for the plan of a copy, and keeps both when nothing was asked since. */
  async #show(one, turn) {
    const told = await this.#planOf(one);
    if (turn !== this.#asked) { await gone(one.copy); return { ...told, id: null }; }
    const id = told.plan && !told.ask && !told.error ? randomUUID() : null;
    this.#shown = { ...one, id, told };
    return { ...told, id };
  }

  /** What goes along with these graphics. */
  async #rundown({ apart, titles, typed }, copy) { return withTyped(besides(await readRundown(copy), apart), titles, typed); }

  async #planOf({ what, copy }) {
    const rundown = await this.#rundown(what, copy);
    let result = await this.#save(what, copy, rundown, ['--plan', '--no-bench']);
    const leftOut = result.plan?.onlyForNew ?? [];
    if (leftOut.length) result = await this.#save(what, copy, without(rundown, leftOut), ['--plan', '--no-bench']);
    const { plan, error, reason } = result;
    const about = { ...(plan && { plan }), leftOut, ask: reason === 'already-there', lost: [] };
    if (plan && !error && !fits(plan.storage)) return { ...about, error: 'These files do not fit in your NoaCG Studio storage. Make them smaller, or delete some there.', reason: 'quota' };
    if (error || !plan?.graphics?.some((one) => one.action === 'update')) return { ...about, ...(error && { error, reason }) };
    if (plan.production.published) return { ...about, error: PUBLISHED, reason: 'published' };
    return { ...about, ...await this.#changes(what, copy, plan) };
  }

  /** What an update takes away, and whether it would reach an output: Studio tells neither in its plan. */
  async #changes({ graphics }, copy, plan) {
    const also = [...new Set(plan.graphics.flatMap((one) => one.alsoIn ?? []))];
    const [{ production }, { productions }] = await Promise.all([
      this.answer(['productions', plan.production.id]),
      also.length ? this.answer(['productions']) : { productions: [] },
    ]);
    if (!Array.isArray(production?.graphics) || !Array.isArray(productions)) return { error: UNKNOWN, reason: 'unknown' };
    const others = also.map((name) => productions.filter((one) => one.name === name));
    if (others.some((found) => !found.length)) return { error: UNKNOWN, reason: 'unknown' };
    const live = also.filter((_, i) => others[i].some((one) => one.published));
    if (live.length) return { error: `This would change ${list(live.map((name) => `“${name}”`))} too, which is published. Add the graphics again instead.`, reason: 'published' };
    const lost = [];
    for (const [i, one] of plan.graphics.entries()) {
      if (one.action !== 'update') continue;
      const now = await fieldsIn(path.join(copy, graphics[i]));
      const there = production.graphics.filter(({ name }) => name === one.poolName);
      if (!now || !there.length) return { error: UNKNOWN, reason: 'unknown' };
      const fields = there.flatMap((each) => each.fields ?? []).filter(({ id }) => !now.some(({ field }) => field === id));
      if (fields.length) lost.push({ graphic: one.poolName, fields: [...new Set(fields.map(({ id, title }) => title || id))] });
    }
    return { lost };
  }

  /** Does what the plan with this id said. When the project or the production changed since, nothing is
   *  added, and the answer holds the new plan as `next`. Pressed twice, it is done once. Another plan, for
   *  example of another project, waits for its turn. */
  add(id, onLine) {
    const same = this.#adding.get(id);
    if (same) return same;
    // Taken now: until its turn comes, somebody can look at another plan.
    const shown = this.#shown;
    if (!id || shown?.id !== id) return Promise.reject(new Error('Look at what will be added first.'));
    const turn = this.#asked;
    this.#inUse.add(shown.copy);
    const before = [...this.#adding.values()].at(-1);
    const done = Promise.resolve(before).catch(() => {}).then(() => this.#add(shown, turn, onLine)).finally(async () => {
      this.#adding.delete(id);
      this.#inUse.delete(shown.copy);
      if (this.#shown?.copy !== shown.copy) await gone(shown.copy);
    });
    this.#adding.set(id, done);
    return done;
  }

  async #add(shown, turn, onLine) {
    const { what, copy, had, told } = shown;
    const now = await this.#copy(what.project, what.graphics).catch(() => null);
    const same = now && isDeepStrictEqual(await contents(now), had);
    if (!same) {
      if (!now) return { ok: false, error: 'The project cannot be read now, so nothing was added.' };
      return { ok: false, error: CHANGED, next: await this.#show({ what, copy: now, had: await contents(now) }, turn) };
    }
    await gone(now);
    // From here on by its own id: another one can get the same name.
    const target = { ...what, production: told.plan.production.id ?? what.production };
    const again = await this.#planOf({ what: target, copy });
    if (!isDeepStrictEqual(promise(again), promise(told))) {
      const next = turn === this.#asked ? { ...again, id: again.plan && !again.ask && !again.error ? randomUUID() : null } : { ...again, id: null };
      if (turn === this.#asked) this.#shown = { what: target, copy, had, id: next.id, told: again };
      return { ok: false, error: CHANGED, next };
    }
    const result = await this.#save(target, copy, without(await this.#rundown(target, copy), told.leftOut), [], onLine);
    if (this.#shown === shown) this.#shown = null;
    const { ok, production, error, reason, graphics: added = [], updated = [], kept = [], leftOut = [] } = result;
    const ids = Object.fromEntries([...added, ...updated, ...kept].filter((one) => one.id && one.input).map((one) => { const name = path.relative(copy, one.input).split(path.sep).join('/') || '.'; return [name, { id: one.id, version: versionOf(had, name) }]; }));
    const about = production?.id && { about: { production: { id: production.id, name: production.name, url: production.url }, graphics: ids } };
    if (!ok) {
      const done = [...added, ...updated].map(({ name }) => name);
      const left = told.plan.graphics.filter((one) => one.action !== 'keep' && !done.includes(one.poolName)).map((one) => one.poolName);
      // What the command says after this is for a terminal.
      return { ok: false, error: String(error ?? 'NoaCG Studio did not answer.').replace(/\s*(Done before it:.*|Run the same command again.*)$/s, ''), reason, ...(done.length && { done, left, ...about }) };
    }
    const titles = new Map(told.lost.map((one) => [one.graphic, one.fields]));
    const notes = [
      ...updated.filter((one) => one.dropped?.length).map((one) => `${one.name} no longer has ${list(titles.get(one.name) ?? one.dropped)}.`),
      ...[...new Set(updated.flatMap((one) => one.alsoIn ?? []))].map((name) => `“${name}” has the new version too.`),
      ...leftOut,
    ];
    return { ok: true, message: ADDED, production: production.name, url: production.url, notes, ...about };
  }

  /** The graphics and their arrangement as they are now, in a folder of Creator's own. */
  async #copy(project, graphics) {
    await fs.mkdir(this.scratch, { recursive: true });
    const holder = await fs.mkdtemp(path.join(this.scratch, 'studio-'));
    // Under its own name: a graphic that is the whole project can be called after its folder.
    const copy = path.join(holder, path.basename(project));
    try {
      await fs.mkdir(copy);
      for (const name of graphics.includes('.') ? ['.'] : graphics) {
        const from = path.join(project, name);
        await fs.cp(from, path.join(copy, name), { recursive: true, verbatimSymlinks: true, filter: goes(from) });
      }
      await fs.copyFile(path.join(project, RUNDOWN), path.join(copy, RUNDOWN)).catch((error) => (error.code === 'ENOENT' ? null : Promise.reject(error)));
      return copy;
    } catch (error) {
      await gone(copy);
      throw error;
    }
  }

  async #save({ graphics, production, repeat }, copy, rundown, more, onLine) {
    const args = ['save', ...graphics.map((name) => path.join(copy, name)), '--production', production, ...more];
    if (repeat) args.push(repeat === 'update' ? '--update' : '--again');
    if (!rundown) return this.answer(args, { onLine });
    // Beside the copy, not in it: this one can be without what the production does not take.
    const file = path.join(path.dirname(copy), RUNDOWN);
    await fs.writeFile(file, JSON.stringify(rundown));
    return this.answer([...args, '--rundown', file], { onLine });
  }

  /** Removes the copies, also the ones that an earlier start left behind. */
  async clear() {
    this.#asked += 1;
    this.#shown = null;
    await fs.rm(this.scratch, { recursive: true, force: true, maxRetries: 5 }).catch(() => { /* the next start */ });
  }
}

/** A copy that cannot be removed now goes with the next start. */
const gone = (copy) => fs.rm(path.dirname(copy), { recursive: true, force: true, maxRetries: 5 }).catch(() => {});

function without(rundown, names) {
  if (!rundown) return rundown;
  const drop = new Set(names.flatMap((name) => ONLY_NEW[name] ?? []));
  const rest = Object.fromEntries(Object.entries(rundown).filter(([key]) => !drop.has(key)));
  // Of the cues, only those of a device or a clip.
  return names.includes('cues') ? { ...rest, cues: rest.cues.filter(({ graphic }) => graphic !== undefined) } : rest;
}
