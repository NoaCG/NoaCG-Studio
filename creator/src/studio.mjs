// "Add to Studio": puts the graphics of a project in a production of NoaCG Studio, off air. The work is
// `noacg save`, the same as in a terminal or an agent's. Here is only what the window adds: the order,
// folders and pins that the person keeps with the project, and one answer it can show.
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { agentEnv, AS_NODE, noacgEntry } from './agents.mjs';
import { writeWhole } from './history.mjs';

/** In the project's folder, so that the agent can read and change it, and undo covers it. The format is
 *  the one of `noacg save --rundown`: { cues, folders?, pins?, data?, bindings? }. */
export const RUNDOWN = 'rundown.json';
export const ADDED = 'Added. Nothing is on air until you press Take.';
/** What an existing production cannot take from outside, by the name the plan has for it. */
const ONLY_NEW = { folders: ['folders'], pins: ['pins'], data: ['data', 'bindings'] };

/** One `noacg` command with its answer as an object. `onLine` hears its progress. */
export const answerOf = (args, { onLine, signal } = {}) => new Promise((resolve) => {
  const child = spawn(process.execPath, [noacgEntry(), ...args, '--json'], { env: { ...agentEnv().env, ...AS_NODE }, signal, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  let said = '';
  child.stdout.setEncoding('utf8').on('data', (text) => { out += text; });
  child.stderr.setEncoding('utf8').on('data', (text) => {
    said += text;
    for (const line of text.split('\n')) if (line.trim()) onLine?.(line.trim());
  });
  const end = (problem) => {
    try { resolve(JSON.parse(out)); } catch { resolve({ ok: false, error: problem ?? said.trim().split('\n').at(-1) ?? '' }); }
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

/** Call it inside `history.turn()`, so that it can be undone. */
export const writeRundown = (project, rundown) => writeWhole(path.join(project, RUNDOWN), `${JSON.stringify(rundown, null, 2)}\n`);

/** The rundown with one cue in another place. */
export function moved(rundown, from, to) {
  const cues = [...rundown.cues];
  const [cue] = cues.splice(from, 1);
  if (cue) cues.splice(to, 0, cue);
  return { ...rundown, cues };
}

/** Whether the files have room. A plan that says nothing about it is not in the way: Studio refuses too. */
const fits = (storage) => !storage?.adds || storage.used + storage.adds <= storage.limit;

export class Studio {
  #adding = null;

  /**
   * @param {object} options
   * @param {string} options.scratch a folder of Creator's own
   * @param {typeof answerOf} [options.answer]
   */
  constructor({ scratch, answer = answerOf }) { Object.assign(this, { scratch, answer }); }

  /** Whether the person is signed in. Whose account it is stays with the command. */
  async account() {
    const { ok, loggedIn } = await this.answer(['whoami']);
    return { signedIn: ok === true && loggedIn === true };
  }

  /** Opens the person's browser, where they allow it. Creator never sees a password. What the command says
   *  names the account and a part of the key, so nothing of it goes on but the page that it opens.
   *  @param {(page: string) => void} [onPage]
   *  @returns {Promise<{ signedIn: boolean }>} */
  async signIn(onPage) {
    const { ok } = await this.answer(['login', '--name', 'NoaCG Creator'], { onLine: (line) => { if (/^https?:\/\/\S+$/.test(line)) onPage?.(line); } });
    return { signedIn: ok === true };
  }

  /**
   * What adding would do, and nothing done.
   * @param {object} what
   * @param {string} what.project the project's folder
   * @param {string[]} what.graphics the graphics' folders in it, in order
   * @param {string} what.production a new name, or the name or id of one that is there
   * @param {'update' | 'add'} [what.repeat] for graphics that are there already
   * @returns {Promise<{ plan?: object, leftOut: string[], ask: boolean, error?: string, reason?: string }>}
   *   `leftOut`: what stays behind because the production is there already: folders, pins, data.
   *   `ask`: some graphics are there already, so the person chooses to update them or to add them again.
   */
  async plan(what) {
    const rundown = await readRundown(what.project);
    let result = await this.#save(what, rundown, ['--plan', '--no-bench']);
    const leftOut = result.plan?.onlyForNew ?? [];
    if (leftOut.length) result = await this.#save(what, without(rundown, leftOut), ['--plan', '--no-bench']);
    const { plan, error, reason } = result;
    if (plan && !error && !fits(plan.storage)) return { plan, leftOut, ask: false, error: 'These files do not fit in your NoaCG Studio storage. Make them smaller, or delete some there.', reason: 'quota' };
    return { ...(plan && { plan }), leftOut, ask: reason === 'already-there', ...(error && { error, reason }) };
  }

  /** Does it. `leftOut` is the plan's, so that nothing stays behind that the person was not told about.
   *  Pressed twice, it is done once. */
  add(what, onLine) {
    this.#adding ??= this.#add(what, onLine).finally(() => { this.#adding = null; });
    return this.#adding;
  }

  async #add({ leftOut = [], ...what }, onLine) {
    const rundown = await readRundown(what.project);
    const { ok, production, error, reason, plan } = await this.#save(what, without(rundown, leftOut), [], onLine);
    if (!ok) return { ok: false, ask: reason === 'already-there', error, reason, ...(plan && { plan }) };
    return { ok: true, message: ADDED, production: production.name, url: production.url };
  }

  async #save({ project, graphics, production, repeat }, rundown, more, onLine) {
    const args = ['save', ...graphics.map((name) => path.join(project, name)), '--production', production, ...more];
    if (repeat) args.push(repeat === 'update' ? '--update' : '--again');
    if (!rundown) return this.answer(args, { onLine });
    await fs.mkdir(this.scratch, { recursive: true });
    const folder = await fs.mkdtemp(path.join(this.scratch, 'studio-'));
    try {
      const file = path.join(folder, RUNDOWN);
      await fs.writeFile(file, JSON.stringify(rundown));
      return await this.answer([...args, '--rundown', file], { onLine });
    } finally {
      await fs.rm(folder, { recursive: true, force: true });
    }
  }
}

function without(rundown, names) {
  if (!rundown) return rundown;
  const drop = new Set(names.flatMap((name) => ONLY_NEW[name] ?? []));
  return Object.fromEntries(Object.entries(rundown).filter(([key]) => !drop.has(key)));
}
