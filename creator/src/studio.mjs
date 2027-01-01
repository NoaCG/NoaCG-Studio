// "Add to Playout": puts the graphics of a project in a production of NoaCG Studio, off air. The work is
// `noacg save`, the same as in a terminal or an agent's. Here is only what the window adds: the order,
// folders and pins that the person keeps with the project, and one answer it can show.
// What is added is a copy, made when the plan was asked for. The plan speaks about that copy, so nothing
// that changed since can go along unseen. What a row of the running order means is asked of show.mjs.
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { noacgUrl } from '@noacg/cli/dist/config.js';
import { agentEnv, AS_NODE, noacgEntry, ownSignIn, packageVersion } from './agents.mjs';
import { inWords, SAID } from './check.mjs';
import { fieldsIn } from './handedit.mjs';
import { layersFor } from './layers.mjs';
import { freshPage } from './page.mjs';
import { isSource } from './conversation.mjs';
import { addedBy, againstSent, equipmentGoes, fault, inTheFile, kindOf, partFor, readRundown, rowsInStudio, RUNDOWN, samePlan, waiting, withTyped } from './show.mjs';
import { sameName } from './where.mjs';

export const ADDED = 'Added. Nothing is on air until you press Take.';
const IN_LIBRARY = 'Added to your graphics in NoaCG Studio.';
/** One `noacg` command with its answer as an object. `onLine` hears its progress. `lost`: it ended without one.
 *  The answer counts as soon as it is whole: the command still closes its browser after it, and that can take long. */
export const answerOf = (args, { onLine, signal, entry = noacgEntry() } = {}) => new Promise((resolve) => {
  const child = spawn(process.execPath, [entry, ...args, '--json'], { env: { ...agentEnv().env, ...ownSignIn(), ...AS_NODE }, signal, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  let said = '';
  let ended = false;
  child.stdout.setEncoding('utf8').on('data', (text) => {
    out += text;
    if (out.trimEnd().endsWith('}')) try { JSON.parse(out); end(); } catch { /* more comes */ }
  });
  child.stderr.setEncoding('utf8').on('data', (text) => {
    said += text;
    for (const line of text.split('\n')) if (line.trim()) onLine?.(line.trim());
  });
  const end = (problem) => {
    if (ended) return;
    ended = true;
    let answer;
    try { answer = JSON.parse(out); } catch { answer = { ok: false, lost: true, error: problem ?? said.trim().split('\n').at(-1) ?? '' }; }
    void freshPage();
    resolve({ ...answer, ...(answer.error && { error: inWords(String(answer.error)) }) });
  };
  child.on('error', (error) => end(error.message));
  child.on('close', () => end());
});

/** Whether the files have room. A plan that says nothing about it is not in the way: Studio refuses too. */
const fits = (storage) => !storage?.adds || storage.used + storage.adds <= storage.limit;

const PUBLISHED = 'This rundown is published, so Creator does not change its graphics. Add them again as new, or choose another rundown.';
const UNKNOWN = 'NoaCG did not say what this update would change, so nothing is updated from here. Add the graphics again, or sign in again and try once more.';
export const CHANGED = 'Something changed since you looked, so nothing was added. Look at it again.';
const DELETED = 'This was added before, but it or a part of it was deleted in NoaCG since. Look there, or try again to add it as new.';
/** Whether the production of a receipt is still there. */
const stands = (receipt) => receipt?.resources?.some(({ kind, state }) => kind === 'production' && state !== 'missing') === true;
export const NOT_FOUND = 'This rundown was not found in your account. Choose another one, or make a new one.';
const NO_SUCH = /\bNo production of yours has the id\b/;
/** Studio's words for a person, who never saw the id of a rundown. */
export function plainly(error, { what: { production }, called }) {
  if (!error || !production) return error;
  if (NO_SUCH.test(error)) return NOT_FOUND;
  if (/\bof your productions are named\b/.test(error)) return `You have more than one rundown called “${called}”. Choose one of them.`;
  return /^[0-9a-f-]{36}$/.test(production) ? error.replaceAll(production, () => `“${called}”`) : error;
}
/** The same for its graphics, which are among the person's own ones also without it. */
const leftAll = (receipt) => { const all = receipt?.resources?.filter(({ kind }) => kind === 'graphic') ?? []; return all.length > 0 && all.every(({ state }) => state !== 'missing'); };
/** What was added before and is not all there any more, and what is known of the rest. */
const deleted = (sending, receipt, production) => ({
  ok: false, error: DELETED, reason: 'deleted',
  // The command adds first, so nothing was updated.
  ...((stands(receipt) || leftAll(receipt)) && { about: { ...aboutOf(sending, stands(receipt) ? production : undefined, Object.fromEntries(Object.entries(sending.graphics).filter(([name]) => !sending.updates?.includes(name)))), library: leftAll(receipt) } }),
});
const NOT_NOW = 'NoaCG could not be asked. Look at your connection, or sign in again.';
const FAULTS = 'The check found something, so nothing was added.';
const UNLIKE = 'NoaCG would make other cues than the ones Creator can show you, so nothing can be added from here. Look for a newer Creator.';
/** How long the command knows an adding again, and so does it only once. */
export const KNOWN_FOR = 24 * 60 * 60 * 1000;
const list = (names) => new Intl.ListFormat('en').format(names);

/** How many rundowns the person can choose from. */
const MOST_RUNDOWNS = 50;

/** Everything that a plan promises. How full the storage is can change without changing the promise. */
const promise = ({ plan, ...told }) => ({ ...told, plan: plan && { ...plan, storage: null } });

/** The fields that hold a value in a cue, as Studio has them, and what each is called. The two of text are one. */
const KINDS = { textfield: 'a text', textarea: 'a text', number: 'a number', dropdown: 'a list', filelist: 'a file', checkbox: 'a switch', color: 'a color' };
const kindIn = ({ ftype = 'textfield', numeric }) => (numeric === true && ftype === 'textfield' ? KINDS.number : KINDS[ftype]);
const MOST_FIELDS = 3;

/** What fields mean now that meant something else, or null. A cue keeps its values by the id of the field alone, so a
 *  “Home” that became “Away” would show the wrong team on air.
 *  @param {{ id: string, title?: string, type?: string }[]} there as Studio has them @param {object[]} now of the files */
function meaningOf(there, now) {
  const changed = there.flatMap(({ id, title = '', type }) => {
    const one = now.find(({ field }) => field === id);
    const [was, is] = [KINDS[type], one && kindIn(one)];
    const renamed = one && title.trim() && String(one.title ?? '').trim() && !sameName(title, one.title);
    const other = was && is && was !== is;
    if (!renamed && !other) return [];
    return [`“${title.trim() || id}” is now ${[renamed && `“${one.title.trim()}”`, other && `${is} instead of ${was}`].filter(Boolean).join(', ')}`];
  });
  const more = changed.length - MOST_FIELDS;
  return changed.length ? list([...changed.slice(0, MOST_FIELDS), ...(more > 0 ? [`${more} more ${more > 1 ? 'fields' : 'field'} changed`] : [])]) : null;
}

/** What the command leaves for a person, said to that person. */
const toYou = (line) => line.replace(/\b(t)he user (\w+?)s\b/gi, (_, t, does) => `${t === 'T' ? 'You' : 'you'} ${does}`).replace(/\bor allows\b/g, 'or allow').replaceAll('the user', 'you');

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

/** The files of these graphics as they are on the disk now, by name, without the ones that `noacg` renews by itself.
 *  @param {string} project its folder @param {string[]} graphics their folders in it */
export async function sourcesOf(project, graphics) {
  const all = await Promise.all(graphics.map(async (name) => Object.entries(await contents(path.join(project, name)).catch((error) => (error.code === 'ENOENT' ? {} : Promise.reject(error))))
    .filter(([file]) => isSource(path.basename(file)) && !file.split(path.sep).some((part) => part.startsWith('.') || part === 'node_modules'))
    .map(([file, sum]) => [name, file, sum])));
  return all.flat().sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
}

/** A name for one graphic's files as they were added. */
function versionOf(files, graphic) {
  const own = Object.entries(files).map(([name, sum]) => [name.split(path.sep).join('/'), sum]).filter(([name]) => graphic === '.' || name.startsWith(`${graphic}/`)).sort(([a], [b]) => (a < b ? -1 : 1));
  return createHash('sha256').update(JSON.stringify(own)).digest('hex').slice(0, 24);
}

/** Tells one sign-in or account from another without saying which it is. */
const markOf = (...of) => createHash('sha256').update(JSON.stringify(of)).digest('hex').slice(0, 24);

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

  /** Whether the person is signed in and to which account, or why nobody can tell. The address is for that person's
   *  screen alone: it goes into no file, no log and no conversation. Of the key nothing is said.
   *  @returns {Promise<{ signedIn: boolean, address?: string | null, mark?: string | null, problem?: string }>} `mark`: the account, as
   *   a mark that does not say it. Null, as the address, where Studio did not name it */
  async account() {
    const { ok, loggedIn, url, account, error } = await this.answer(['whoami']);
    if (ok === true && loggedIn === true) return { signedIn: true, address: typeof account?.email === 'string' ? account.email : null, mark: account?.id ? markOf(url, account.id) : null };
    // Without a sign-in the command asks nobody, and the sign-in would open a page that never comes.
    const problem = error ?? (await this.reach() ? null : SAID.studio);
    return { signedIn: false, ...(problem && { problem }) };
  }

  /** The rundowns that the person can add to, newest first. It asks about the account, and says nothing of a project.
   *  @returns {Promise<{ rundowns: { id: string, name: string, team?: string, updatedAt?: string, published: boolean }[], more: boolean } | { problem: string }>} */
  async rundowns() {
    const { productions, more, error } = await this.answer(['productions']);
    if (!Array.isArray(productions)) return { problem: /\bmay not read\b/.test(error ?? '') ? 'This sign-in may not see your rundowns. Sign in again and allow it.' : error || 'NoaCG did not answer.' };
    return {
      rundowns: productions.filter(({ id }) => typeof id === 'string').slice(0, MOST_RUNDOWNS).map(({ id, name, team, updatedAt, published }) => ({ id, name: String(name ?? ''), ...(team && { team: String(team) }), ...(updatedAt && { updatedAt }), published: published === true })),
      more: Boolean(more) || productions.length > MOST_RUNDOWNS,
    };
  }

  /** Opens the person's browser, where they allow it. Creator never sees a password. What the command says
   *  names the account and a part of the key, so nothing of it goes on but the page that it opens.
   *  @param {(page: string) => void} [onPage]
   *  @param {AbortSignal} [signal] gives it up. The sign-in of now stays
   *  @returns {Promise<{ signedIn: boolean }>} */
  async signIn(onPage, signal) {
    const { ok } = await this.answer(['login', '--name', 'NoaCG Creator'], { signal, onLine: (line) => { if (/^https?:\/\/\S+$/.test(line)) onPage?.(line); } });
    return { signedIn: ok === true };
  }

  /** Ends Creator's own sign-in, there and on this computer. Other programs keep theirs.
   *  @returns {Promise<{ ok: boolean, confirmed: boolean }>} `confirmed`: Studio ended it too */
  async signOut() {
    const { ok, revoked, source } = await this.answer(['logout']);
    // Without a sign-in there was nothing to end.
    return { ok: ok === true, confirmed: ok === true && (revoked === true || !source) };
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
   * @param {string[]} what.titles their titles, in the same order
   * @param {string[]} what.all every title of the project
   * @param {{ upright: boolean, hasWide: boolean, taken: object | null, here?: boolean }} [what.equipment] where the
   *  equipment cues of the project belong: see `equipmentGoes`
   * @param {Record<string, object>} [what.sent] what each production got before, by its id
   * @param {boolean} [what.part] whether the person chose some of the graphics: see `partFor`
   * @param {string} [what.production] a new name, or the name or id of one that is there
   * @param {boolean} [what.library] only to the person's own graphics, into no production. Nobody has to be asked what
   *  that would do, so the answer has `library`: whose graphics they are, and the version of each
   * @param {Record<string, Record<string, string>>} [what.typed] what the person typed below the pictures, by title and
   *  field. It goes into the cues and not into what `sent` remembers, which is compared with the file
   * @param {boolean} [what.there] whether it is known that the production is there already
   * @param {'update' | 'add'} [what.repeat] for graphics that are there already
   * @returns {Promise<{ id: string | null, plan?: object, leftOut: string[], ask: boolean, lost: { graphic: string, fields: string[] }[], meant?: { graphic: string, text: string }[], error?: string, reason?: string, repair?: string, refused?: string[], show?: object }>}
   *   `id`: names this plan to `add`; null when another one was asked for since, or when it cannot be done.
   *   `leftOut`: what stays behind because the production is there already: folders, pins, data.
   *   `ask`: some graphics are there already, so the person chooses to update them or to add them again.
   *   `lost`: the fields that an update takes away from graphics that are there.
   *   `meant`: what fields of theirs mean now, where cues in Studio keep the values that they got before.
   *   `repair`: what is wrong with the running order, in words for an agent.
   *   `refused`: the graphics that the check of the command found a fault in.
   *   `show`: with a running order, what it means for this production: see `#meaning`.
   */
  async plan(what) {
    const turn = this.#asked += 1;
    const before = this.#shown;
    this.#shown = null;
    if (before && !this.#inUse.has(before.copy)) await gone(before.copy);
    const copy = await this.#copy(what.project, what.graphics);
    try {
      const layers = what.there || what.library ? null : await layersFor(what.graphics.map((name) => path.join(copy, name)), what.graphics, what.titles, await readRundown(copy).catch(() => null));
      return await this.#show({ what: { ...what, ...(layers && { layers }) }, copy, had: await contents(copy) }, turn);
    } catch (error) {
      await gone(copy);
      throw error;
    }
  }

  /** Asks for the plan of a copy, and keeps both when nothing was asked since. */
  async #show(one, turn) {
    const asks = this.#account();
    const [told, { account }] = await Promise.all([this.#lookAt(one, asks), asks]);
    if (turn !== this.#asked) { await gone(one.copy); return { ...told, id: null }; }
    const id = (told.plan || told.library) && !told.ask && !told.error ? randomUUID() : null;
    this.#shown = { ...one, id, told, account };
    return { ...told, id };
  }

  #lookAt(one, account) { return one.what.library ? this.#libraryOf(one, account) : this.#planOf(one); }

  async #libraryOf({ what, had }, whose) {
    const { signedIn, account } = await whose;
    const about = { leftOut: [], ask: false, lost: [] };
    return signedIn ? { ...about, library: { account, graphics: what.graphics.map((name, i) => ({ name, title: what.titles[i], version: versionOf(had, name) })) } } : { ...about, error: NOT_NOW, reason: 'not-logged-in' };
  }

  async #planOf({ what, copy }) {
    const file = await readRundown(copy);
    const wrong = fault(file, what.all);
    if (wrong) return { leftOut: [], ask: false, lost: [], error: wrong.text, reason: 'rundown', repair: wrong.text };
    let part = partOf(file, what);
    const ask = (layers) => this.#save({ ...what, layers }, copy, part?.rundown, ['--plan', '--no-bench']);
    let result = await ask(what.layers);
    // What a production that is there takes of a running order is less, and it gives the layers by itself.
    const leftOut = result.plan?.onlyForNew ?? [];
    const isThere = result.plan?.production?.isNew === false;
    if (leftOut.length) part = partOf(file, what, true);
    if (leftOut.length || (isThere && what.layers)) {
      result = await ask();
      if (what.layers && result.plan?.production?.isNew) return { leftOut: [], ask: false, lost: [], error: CHANGED, reason: 'changed' };
    }
    const layers = result.plan?.production?.isNew ? what.layers : undefined;
    const { reason } = result;
    const plan = result.plan && { ...result.plan, ...(result.plan.cuesLeftOut && { cuesLeftOut: result.plan.cuesLeftOut - madeFor(result.plan, part, what) }) };
    const refused = refusedBy(result, copy, what.graphics);
    const error = result.error && (part ? inTheFile(result.error, file, part.rows).replace(/--rundown (?:"[^"]*"|\S+)/g, RUNDOWN) : result.error);
    const about = {
      ...(plan && { plan }), ...(layers && { layers }), leftOut, ask: reason === 'already-there', lost: [],
      ...(part && plan && { show: meaning(file, part, plan, what) }),
      ...(result.leftToDo && { leftToDo: result.leftToDo.map(toYou) }),
    };
    if (error) return { ...about, error, reason, ...(refused.length ? { refused } : part && error !== result.error && { repair: error }) };
    if (plan && !fits(plan.storage)) return { ...about, error: 'These files do not fit in your NoaCG storage. Make them smaller, or delete some there.', reason: 'quota' };
    if (about.show && plan.production.isNew && !samePlan(about.show.rows, plan.cues)) return { ...about, error: UNLIKE, reason: 'unlike' };
    if (!plan?.graphics?.some((one) => one.action === 'update')) return about;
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
    const meant = [];
    for (const [i, one] of plan.graphics.entries()) {
      if (one.action !== 'update') continue;
      const now = await fieldsIn(path.join(copy, graphics[i]));
      const there = production.graphics.filter(({ name }) => name === one.poolName);
      if (!now || !there.length) return { error: UNKNOWN, reason: 'unknown' };
      // One that takes no value any more, such as a button, is as good as gone.
      const fields = there.flatMap((each) => each.fields ?? []).filter(({ id }) => !now.some((each) => each.field === id && kindIn(each)));
      if (fields.length) lost.push({ graphic: one.poolName, fields: [...new Set(fields.map(({ id, title }) => title || id))] });
      const text = meaningOf(this.#filled(production, there, one), now);
      const elsewhere = [...new Set(one.alsoIn ?? [])].map((name) => `“${name}”`);
      if (text) meant.push({ graphic: one.poolName, text: `In “${one.poolName}”, ${text}. Cues in Playout keep the values they have${elsewhere.length ? `, also in ${list(elsewhere)}` : ''}. Check them before they go on air.` });
    }
    return { lost, ...(meant.length && { meant }) };
  }

  /** The fields for which something in Studio holds a value. What cannot be known counts as one that does. */
  #filled({ rundown }, there, { poolName, alsoIn = [] }) {
    const cues = Array.isArray(rundown) ? rundown.filter(({ graphic }) => graphic === poolName) : null;
    const holds = (id, { fromData = [] }) => !cues || alsoIn.length > 0 || fromData.includes(id)
      || cues.some(({ values = {}, longValues = [], files = [], typedData, followsData }) => typedData || followsData || Object.hasOwn(values, id) || longValues.includes(id) || files.includes(id));
    const all = there.flatMap((each) => (each.fields ?? []).filter(({ id }) => holds(id, each)));
    return [...new Map(all.map((field) => [JSON.stringify([field.id, field.title, field.type]), field])).values()];
  }

  /** Does what the plan with this id said. When the project or the production changed since, nothing is
   *  added, and the answer says `changed`: the new look goes by all that is asked of a first one. Pressed
   *  twice, it is done once. Another plan, for example of another project, waits for its turn.
   *  @param {(sending: object) => Promise<unknown>} [keep] keeps what is being sent, before it is sent. An answer
   *   with `unconfirmed` leaves it to `settle`
   *  @param {{ graphics?: string[], again?: boolean, ended?: string[] }} [more] for the person's own graphics: those
   *   that go, and whether one of them went before. `ended`: the operations whose end is known */
  add(id, keep = async () => {}, more = {}) {
    const same = this.#adding.get(id);
    if (same) return same;
    // Taken now: until its turn comes, somebody can look at another plan.
    const shown = this.#shown;
    if (!id || shown?.id !== id) return Promise.reject(new Error('Look at what will be added first.'));
    this.#inUse.add(shown.copy);
    const before = [...this.#adding.values()].at(-1);
    let open = false;
    const done = Promise.resolve(before).catch(() => {}).then(() => this.#add(shown, keep, more)).then((result) => { open = Boolean(result.unconfirmed); return result; }).finally(async () => {
      this.#adding.delete(id);
      this.#inUse.delete(shown.copy);
      if (!open && this.#shown?.copy !== shown.copy) await gone(shown.copy);
    });
    this.#adding.set(id, done);
    return done;
  }

  async #add(shown, keep, { graphics: some = [], again: twice = false, ended = [] }) {
    const { what, copy, had, told } = shown;
    const now = await this.#copy(what.project, what.graphics).catch(() => null);
    if (!now) return { ok: false, error: 'The project cannot be read now, so nothing was added.' };
    const same = isDeepStrictEqual(await contents(now), had);
    await gone(now);
    const over = () => { if (this.#shown === shown) this.#shown = null; return { ok: false, error: CHANGED, changed: true }; };
    if (!same) return over();
    // From here on by its own id: another one can get the same name.
    const { layers: _, ...rest } = what;
    const target = what.library ? what : { ...rest, production: told.plan.production.id ?? what.production, ...(told.layers && { layers: told.layers }) };
    const asks = this.#account();
    const [again, { who, account }] = await Promise.all([this.#lookAt({ what: target, copy, had }, asks), asks]);
    if (!account && shown.account) return { ok: false, error: NOT_NOW, reason: 'not-logged-in' };
    // Another account can have all of it just the same.
    if (account !== shown.account || !isDeepStrictEqual(promise(again), promise(told))) return over();
    const send = async (sending, rundown) => {
      // Before it goes: Creator can be closed at any moment from here on.
      await keep(sending);
      const result = await this.#send(sending, copy, rundown, keep, ended);
      if (this.#shown === shown) this.#shown = null;
      return result;
    };
    const about = (asks, planned = []) => ({
      at: new Date().toISOString(), copy: path.relative(this.scratch, copy), what: asks, version: packageVersion('@noacg/cli'), who, account,
      // One that is there already has its id. One that is added gets its own.
      graphics: Object.fromEntries(asks.graphics.map((name, i) => [name, { title: asks.titles[i], version: versionOf(had, name), ...(planned[i]?.graphicId && planned[i].action !== 'add' && { id: planned[i].graphicId }) }])),
      updates: asks.graphics.filter((_, i) => planned[i]?.action === 'update'),
    });
    if (what.library) {
      const going = what.graphics.flatMap((name, i) => (some.includes(name) ? [[name, what.titles[i]]] : []));
      return send({ ...about({ project: what.project, library: true, graphics: going.map(([name]) => name), titles: going.map(([, title]) => title), ...(twice && { repeat: 'add' }) }), planned: [], lost: [] });
    }
    const { production, graphics } = told.plan;
    const comes = addedBy(told.plan);
    const file = await readRundown(copy);
    const part = partOf(file, target, !production.isNew);
    const { sent: __, ...wants } = target;
    return send({
      ...about(wants, graphics), called: production.name, isNew: production.isNew, ...(production.url && { url: production.url }),
      hasRundown: Boolean(part), planned: graphics.map(({ action, poolName }) => ({ action, poolName })),
      // What a graphic that is there already keeps is not a part of it.
      ...(part && { sent: { rundown: production.isNew ? part.rundown : partFor(file, { titles: comes, all: what.all, existing: true }).rundown, titles: comes } }),
      ...(told.show?.equipment?.goes && { equipment: true }),
      ...(told.leftToDo && { leftToDo: told.leftToDo }), lost: told.lost, ...(told.meant && { meant: told.meant }),
    }, part?.rundown);
  }

  /** Sends it, and says what came of it.
   *  @param {string[]} [ended] the operations whose end is known already */
  async #send(sending, copy, rundown, keep, ended = []) {
    const { what } = sending;
    let operation = sending.operation ?? null;
    const heard = (line) => {
      const [, named] = /\bunder operation ([0-9a-f-]{36})\b/.exec(line) ?? [];
      // An update is several of them, and none says that it is done.
      if (!named || named === operation || what.repeat === 'update') { operation ??= named ?? null; return; }
      operation = named;
      void keep({ ...sending, operation }).catch(() => { /* the command knows it for a day by itself */ });
    };
    const result = await this.#save(what, copy, rundown, [], heard);
    // The command found an adding of before again, so nothing came now: what the person was shown is one more. That it
    // ended can be a person's word alone. Then this can be the first time that it lands, and the command says so.
    if (result.ok && result.replayed && what.repeat !== 'update' && ended.includes(operation)) {
      const { operation: _, ...next } = { ...sending, what: { ...what, repeat: 'add' } };
      await keep(next);
      return this.#send(next, copy, rundown, keep, ended.filter((one) => one !== operation));
    }
    // One of this name was made since the last look. Studio adds nothing where a layer is taken.
    if (!result.ok && what.layers && result.reason === 'refused' && /\blayer \d+ is already taken\b/i.test(result.error)) return { ok: false, error: CHANGED, changed: true };
    // The command names the operation before it sends anything, so without one nothing was sent.
    const unconfirmed = !result.ok && (result.reason === 'unverified' || Boolean(result.lost) || (!result.reason && operation !== null));
    return { ...this.#outcome(sending, copy, result), ...(unconfirmed && { unconfirmed: true }) };
  }

  #outcome(sending, copy, { production: went, ...result }) {
    // An answer that was found again knows what was asked for in the place of the name, and that can be the id.
    const production = went && { ...went, name: !went.name || went.name === went.id ? sending.called : went.name };
    const { ok, error, reason, graphics: added = [], updated = [], kept = [], leftOut = [] } = result;
    const nameOf = (one) => path.relative(copy, one.input).split(path.sep).join('/') || '.';
    const ids = Object.fromEntries([...added, ...updated, ...kept].filter((one) => one.id && one.input).map((one) => [nameOf(one), { ...sending.graphics[nameOf(one)], id: one.id }]));
    const about = (production?.id || (sending.what.library && Object.keys(ids).length > 0)) && { about: aboutOf(sending, production, ids) };
    if (!ok) {
      const done = [...added, ...updated].map(({ name }) => name);
      const left = sending.planned.filter((one) => one.action !== 'keep' && !done.includes(one.poolName)).map((one) => one.poolName);
      const refused = refusedBy(result, copy, sending.what.graphics);
      const said = meantIn(sending, done);
      if (refused.length) return { ok: false, error: FAULTS, reason, refused };
      // The very same was added before, and something of it is not there any more. The command forgets it now, so a
      // new look can add it. A production that is still there keeps what it got.
      if (reason === 'deleted') return deleted(sending, result.receipt, production);
      // What the command says after this is for a terminal.
      return { ok: false, error: plainly(String(error || 'NoaCG did not answer.'), sending).replace(/^Unconfirmed: /, '').replace(/\s*(Done before it:.*|Run the same command again.*)$/s, ''), reason, ...(done.length && { done, left, ...(said.length && { notes: said }), ...about }) };
    }
    if (sending.what.library) return { ok: true, message: IN_LIBRARY, notes: [], ...about };
    const titles = new Map(sending.lost.map((one) => [one.graphic, one.fields]));
    const notes = [
      ...(sending.isNew && production.added ? [`“${production.name}” was made in the meantime, and they went into it.`] : []),
      ...updated.filter((one) => one.dropped?.length).map((one) => `${one.name} no longer has ${list(titles.get(one.name) ?? one.dropped)}.`),
      ...meantIn(sending, updated.map(({ name }) => name)),
      ...[...new Set(updated.flatMap((one) => one.alsoIn ?? []))].map((name) => `“${name}” has the new version too.`),
      ...leftOut,
    ];
    // An answer that came a second time does not say what is left to do.
    const todo = result.leftToDo?.map(toYou) ?? sending.leftToDo ?? [];
    return { ok: true, message: ADDED, production: production.name, url: production.url, notes, ...(todo.length && { leftToDo: todo }), ...about };
  }

  /** Which sign-in it is and whose, as marks that do not say it. The command knows an adding again only with the same
   *  sign-in. A new one of the same person has the same graphics. */
  async #account() {
    const { ok, loggedIn, url, account, key } = await this.answer(['whoami']);
    const signedIn = Boolean(ok && loggedIn);
    return { signedIn, who: signedIn ? markOf(url, account, key?.prefix) : null, account: signedIn && account?.id ? markOf(url, account.id) : null };
  }

  /** What became of an adding whose answer was lost. It is sent again only where the command does it once.
   *  @param {object} sending what `keep` got last
   *  @param {(sending: object) => Promise<unknown>} [keep]
   *  @returns {Promise<object>} what `add` answers; or `unconfirmed` while nothing is known; `asks` when only the
   *   person can see it; `none` when a new plan says the rest */
  async settle(sending, keep = async () => {}) {
    const copy = this.#kept(sending);
    const done = await this.#settle(sending, copy, keep);
    if (!done.unconfirmed && !done.asks) await gone(copy);
    return done;
  }

  async #settle(sending, copy, keep) {
    const { what, operation, at, version, who } = sending;
    const { who: is, account } = await this.#account();
    if (!is) return { ok: false, unconfirmed: true, reason: 'not-logged-in', error: NOT_NOW };
    const whole = await fs.stat(copy).then(() => true, () => false);
    if (what.repeat === 'update') {
      if (!whole) return { ok: false, none: true };
      const { plan, error } = await this.#planOf({ what, copy });
      // Another account does not have it either, and says nothing about this one.
      if (!plan) return NO_SUCH.test(error) && sending.account && sending.account === account ? { ok: false, error: NOT_FOUND, reason: 'deleted' } : { ok: false, unconfirmed: true, error: plainly(error, sending) };
      // What landed is there already. The rest gets a new look, with all that a first one has.
      const there = new Set(plan.graphics.filter(({ action }) => action === 'keep').map(({ name }) => name));
      const names = what.graphics.filter((_, i) => there.has(plan.graphics[i]?.name));
      const sent = sending.sent && { ...sending.sent, titles: sending.sent.titles.filter((title) => there.has(title)) };
      if (sent) sent.rundown = { cues: sent.rundown.cues.filter(({ graphic }) => sent.titles.includes(graphic)) };
      const about = aboutOf({ ...sending, sent }, plan.production, Object.fromEntries(names.map((name) => [name, sending.graphics[name]])));
      const all = there.size === plan.graphics.length;
      return { ok: all, ...(all ? { message: ADDED, production: plan.production.name, url: plan.production.url, notes: meantIn(sending, plan.graphics.map(({ poolName }) => poolName)) } : { none: true }), ...(there.size && { about }) };
    }
    if (operation) {
      const { ok, receipt, reason, error } = await this.answer(['status', operation]);
      if (ok && what.library && receipt?.resources?.length) {
        if (!leftAll(receipt)) return deleted(sending, receipt);
        return { ok: true, message: IN_LIBRARY, notes: [], about: aboutOf(sending, undefined, sending.graphics) };
      }
      const { id, link: url } = (ok && receipt?.resources?.find(({ kind }) => kind === 'production')) || {};
      const production = id && { id, name: sending.called, url };
      // The receipt names no graphic, so they are known by their files and names alone.
      if (production && receipt.resources.some(({ state }) => state === 'missing')) return deleted(sending, receipt, production);
      if (production) return { ...this.#outcome(sending, copy, { ok: true, production }), about: aboutOf(sending, production, sending.graphics) };
      if (!ok && reason !== 'not-found') return { ok: false, unconfirmed: true, error };
    }
    if (!whole || what.repeat === 'add' || Date.now() - Date.parse(at) > KNOWN_FOR || version !== packageVersion('@noacg/cli') || who !== is) return { ok: false, asks: true, ...(sending.account && account !== sending.account && { error: 'This was sent with another account. Sign in to that one and check again, or look there yourself.' }) };
    if (sending.isNew) {
      // The person, or another project, can have made one of this name since. Then it is not a new one any more.
      const { plan, reason, error } = await this.#planOf({ what, copy });
      if (plan ? !plan.production.isNew : reason === 'refused') return { ok: false, none: true };
      if (!plan) return { ok: false, unconfirmed: true, error: plainly(error, sending) };
    }
    const rundown = sending.hasRundown ? JSON.parse(await fs.readFile(path.join(path.dirname(copy), RUNDOWN), 'utf8')) : null;
    return this.#send(sending, copy, rundown, keep);
  }

  /** The person looked and saw it there: finds which production it is. */
  async found(sending) {
    if (sending.what.library) {
      await this.forget(sending);
      return { ok: true, message: IN_LIBRARY, notes: [], about: aboutOf(sending, undefined, sending.graphics) };
    }
    // One that was there went by its id. Only a new one is known by its name. Which rundown it is can stay unknown,
    // but the graphics are the person's now.
    let one = { id: sending.what.production, name: sending.called, url: sending.url };
    if (sending.isNew) {
      const [{ productions = [] }, { account }] = await Promise.all([this.answer(['productions']), this.#account()]);
      // The rundowns of another account say nothing about this one.
      const same = productions.filter(({ id, name }) => id && sameName(name, sending.called) && (!sending.account || sending.account === account));
      one = same.length === 1 ? same[0] : { name: sending.called };
    }
    await this.forget(sending);
    return { ok: true, message: ADDED, notes: meantIn(sending, (sending.planned ?? []).map(({ poolName }) => poolName)), ...(sending.leftToDo && { leftToDo: sending.leftToDo }), production: one.name, url: one.url, about: aboutOf(sending, one, sending.graphics) };
  }

  /** The copy of an adding that is settled. */
  forget(sending) { return gone(this.#kept(sending)); }
  /** Its place is read from a file, and that folder is removed in the end: only one of Creator's own. */
  #kept({ copy }) {
    const [holder, name, ...more] = String(copy).split(/[\\/]/);
    if (!/^studio-\w+$/.test(holder) || !name || /^\.*$/.test(name) || more.length) throw new Error('What was kept of the last adding cannot be read.');
    return path.join(this.scratch, holder, name);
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

  async #save({ graphics, titles, production, repeat, typed, layers }, copy, arranged, more, onLine) {
    const rundown = withTyped(arranged, titles, typed);
    const args = ['save', ...graphics.map((name) => path.join(copy, name)), ...(production === undefined ? [] : ['--production', production]), ...(layers ? ['--layer', layers.join(',')] : []), ...more];
    if (repeat) args.push(repeat === 'update' ? '--update' : '--again');
    if (!rundown) return this.answer(args, { onLine });
    // Beside the copy, not in it: this one can be without what the production does not take.
    const file = path.join(path.dirname(copy), RUNDOWN);
    await fs.writeFile(file, JSON.stringify(rundown));
    return this.answer([...args, '--rundown', file], { onLine });
  }

  /** Removes the copies that an earlier start left behind, but for the ones that wait for their answer.
   *  @param {object[]} [waiting] what `keep` got last */
  async clear(waiting = []) {
    this.#asked += 1;
    this.#shown = null;
    const stay = waiting.map((one) => path.basename(path.dirname(this.#kept(one))));
    const there = await fs.readdir(this.scratch).catch(() => []);
    await Promise.all(there.filter((name) => !stay.includes(name)).map((name) => fs.rm(path.join(this.scratch, name), { recursive: true, force: true, maxRetries: 5 }).catch(() => { /* the next start */ })));
  }
}

/** A copy that cannot be removed now goes with the next start. */
const gone = (copy) => fs.rm(path.dirname(copy), { recursive: true, force: true, maxRetries: 5 }).catch(() => {});

/** What goes along of the running order, or null for a project without one. */
const partOf = (file, { titles, all, equipment, part = false }, existing = false) => file && partFor(file, { titles, all, existing, part, equipment: Boolean(equipment) && equipmentGoes({ ...equipment, existing }).goes });

/** How many cues of graphics that are there already exist only because something was typed: nobody misses them. */
const madeFor = (plan, part, { titles, typed }) => {
  const [own, comes] = [part?.rundown.cues ?? [], addedBy(plan)];
  return withTyped({ cues: own }, titles, typed).cues.slice(own.length).filter(({ graphic }) => !comes.includes(graphic)).length;
};

/** What a new production would get, read on this computer alone. `what` is that of `Studio.plan`.
 *  @param {object | null} file the running order, one without a `fault` */
export const beforehand = (file, what) => {
  const whole = file ?? { cues: [] };
  return meaning(whole, partOf(whole, what), { production: { isNew: true } }, what);
};

/** The graphics that a refusal is about, by their folders: several are named, and one is meant. */
function refusedBy({ ok, failures = [], validation }, copy, graphics) {
  if (ok) return [];
  if (failures.length) return failures.map(({ input }) => path.relative(copy, input).split(path.sep).join('/') || '.');
  return validation?.ok === false ? graphics.slice(0, 1) : [];
}

/** What the person read about the meaning of fields, once more for those that Studio has now. */
const meantIn = ({ meant = [] }, names) => meant.filter(({ graphic }) => names.includes(graphic)).map(({ text }) => text);

/** What to keep of it. Without a production it is about the person's own graphics. */
const aboutOf = ({ sent, equipment, account = null, updates = [] }, production, graphics) => ({ ...(production && { production: { id: production.id, name: production.name, url: production.url } }), account, graphics, updates, ...(sent?.titles.length && { sent }), ...(equipment && { equipment: true }) });

/**
 * What a running order means for one production, for the person to read.
 * @returns {{ rows: object[], torn: object[], idle: string[], waits: object[], against?: object[], known?: boolean,
 *   equipment?: { goes: boolean, where: string | null, offer: boolean } }} `against`: how the order differs from
 *   what a production that is there got, and `known`: whether Creator put something into it before
 */
function meaning(file, part, plan, { titles, all, equipment, sent }) {
  const { production, cues = [] } = plan;
  const { rundown, rows: places, torn, idle } = part;
  const has = file.cues.some(kindOf);
  const goes = has && equipment && equipmentGoes({ ...equipment, existing: !production.isNew });
  if (production.isNew) {
    const rows = rowsInStudio(rundown, titles, places);
    return { rows, torn, idle, waits: waiting(rundown, rows), ...(goes && { equipment: goes }) };
  }
  const was = sent?.[production.id];
  const here = equipment && (equipment.taken ? equipment.taken.id === production.id : !equipment.part && equipment.upright !== equipment.hasWide);
  const against = againstSent(file, was, { titles, all, adding: addedBy(plan), ...(here && { equipment: true }) })
    // Of a graphic that somebody else put there, Creator does not know the cues.
    .filter(({ what, kind }) => was || what !== 'cue' || kind);
  return { rows: cues, torn: [], idle: [], waits: [], against, known: Boolean(was), ...(goes && !against.some(({ kind }) => kind) && { equipment: goes }) };
}
