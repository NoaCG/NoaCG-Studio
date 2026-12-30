// What Creator did, for a person who reports a fault. It stays in Creator's own folder, and nobody gets it unless
// the person sends it. So it can never hold a text of theirs: each value has to be one short word or number, and
// of an error only its kind and the places in Creator's own code are kept, never its words.
import fs from 'node:fs';
import path from 'node:path';
import { cameOf } from './conversation.mjs';

/** Of each of the two files. */
const MOST = 256 * 1024;
/** One fault that comes over and over does not push everything else out. */
const AGAIN = 20;
const WORD = /^[\w.:+-]{1,60}$/;
const ENDED = 'closed';

export class Log {
  #faults = new Map();
  /** By project: what was last known of its agent. */
  #known = new Map();
  #said = new Map();

  /** @param {{ folder: string, own: string[], now?: () => number }} options own: the beginnings of the addresses of Creator's own code */
  constructor({ folder, own, now = Date.now }) {
    Object.assign(this, { folder, own, now, file: path.join(folder, 'log.txt'), before: path.join(folder, 'log-before.txt') });
  }

  /** The first line of a run. It says too when the last run did not come to its end. */
  start(facts) {
    let last = '';
    try { last = fs.readFileSync(this.file, 'utf8').trimEnd().split('\n').at(-1); } catch { /* the first run */ }
    this.write('started', { ...facts, ...(last && !last.endsWith(`  ${ENDED}`) && { before: 'not-closed' }) });
  }

  end() { this.write(ENDED); }

  /** @param {string} what in Creator's own words
   *  @param {Record<string, string|number|boolean|null|undefined>} [facts] what is no single word is left out as "?" */
  write(what, facts = {}) {
    const all = Object.entries(facts).filter(([, value]) => value !== null && value !== undefined).map(([name, value]) => `${name}=${WORD.test(value) ? value : '?'}`);
    try {
      fs.mkdirSync(this.folder, { recursive: true });
      if (fs.statSync(this.file, { throwIfNoEntry: false })?.size > MOST) fs.renameSync(this.file, this.before);
      fs.appendFileSync(this.file, `${[new Date(this.now()).toISOString(), what, ...all].join('  ')}\n`);
    } catch { /* Creator works without it, as on a full disk */ }
  }

  /** Says it only when it is something else than the last time. */
  change(what, facts) {
    const now = JSON.stringify(facts);
    if (this.#said.get(what) === now) return;
    this.#said.set(what, now);
    this.write(what, facts);
  }

  /** @param {string} where in Creator's own words
   *  @param {{ name?: string, code?: string|number, message?: string, stack?: string }} error */
  fault(where, error) {
    const facts = { kind: error?.name, code: error?.code, at: this.#places(error) };
    const key = JSON.stringify([where, facts]);
    const count = (this.#faults.get(key) ?? 0) + 1;
    this.#faults.set(key, count);
    if (count <= AGAIN) this.write(where, { ...facts, ...(count === AGAIN && { more: 'left-out' }) });
  }

  /** The files and lines of Creator's own code, the nearest first. The words of the error stand before them. */
  #places({ message = '', stack } = {}) {
    const text = String(stack ?? '');
    const words = text.indexOf(message);
    const lines = text.slice(message && words !== -1 ? words + message.length : 0).split('\n').filter((line) => /^\s+at /.test(line));
    const found = lines.filter((line) => this.own.some((place) => line.includes(place))).map((line) => /([\w-]+\.[cm]?js:\d+):\d+\)?\s*$/.exec(line)?.[1]).filter(Boolean);
    return found.slice(0, 3).join('+').slice(0, 60) || undefined;
  }

  /** When agents begin and how they end, from what the window shows. */
  follow({ runs, agents }) {
    this.change('agents', Object.fromEntries(agents.filter(({ starting }) => !starting).map(({ id, version, problem }) => [id, version ? String(version).split(' ')[0] + (problem ? '-problem' : '') : 'none'])));
    for (const id of this.#known.keys()) if (!runs.some((run) => run.id === id)) this.#known.delete(id);
    for (const { id, state, last } of runs) {
      const known = this.#known.get(id);
      const busy = state !== 'idle';
      if (busy && known?.since === undefined) {
        this.#known.set(id, { since: this.now() });
        this.write('agent begins');
      }
      if (busy || known?.since === undefined) continue;
      this.#known.set(id, {});
      this.write('agent ended', { agent: last?.agent, how: last?.end ?? last?.type, came: last?.type === 'done' ? cameOf(last) : undefined, fault: last?.kind, seconds: Math.round((this.now() - known.since) / 1000) });
    }
  }
}
