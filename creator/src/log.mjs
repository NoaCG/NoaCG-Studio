// What Creator did, for a person who reports a fault. It stays in Creator's own folder, and nobody gets it unless
// the person sends it. So it can never hold a text of theirs: a value is written only when it is one of those that
// Creator expects at that place, and of an error only its kind and the places in Creator's own code are kept, never
// its words. A new value has to be added to KNOWN.
import fs from 'node:fs';
import path from 'node:path';
import { getSystemErrorMap } from 'node:util';
import { AGENTS } from './agents.mjs';
import { cameOf } from './conversation.mjs';

/** Of each of the two files. */
const MOST = 256 * 1024;
/** One fault that comes over and over does not push everything else out. */
const AGAIN = 20;
const one = (...words) => (value) => words.includes(value);
const form = (pattern) => (value) => typeof value === 'string' && pattern.test(value);
const VERSION = /^\d{1,6}(\.\d{1,6}){1,3}(-(alpha|beta|rc)(\.\d{1,4})?)?$/;
const CODES = new Set([...getSystemErrorMap().values()].map(([code]) => code));
/** What each value can be. A number, yes and no can stand anywhere. */
const KNOWN = {
  version: form(VERSION), newer: form(VERSION), release: form(VERSION), build: form(/^[0-9a-f]{7}$/),
  system: one('Windows', 'macOS', 'Linux'), processor: one('x64', 'arm64', 'ia32'), before: one('not-closed'), more: one('left-out'),
  // Each agent with its version.
  ...Object.fromEntries(Object.values(AGENTS).map(({ id }) => [id, (value) => value === 'none' || form(VERSION)(String(value).replace(/-problem$/, ''))])),
  agent: one(...Object.values(AGENTS).map(({ id }) => id)),
  how: one('end_turn', 'timeout', 'lost', 'max_tokens', 'max_turn_requests', 'refusal', 'cancelled', 'stopped', 'interrupted', 'refused', 'failed', 'done', 'trouble', 'warned', 'noticed', 'person', 'agent', 'asked', 'question', 'ran', 'thought', 'made', 'fresh', 'forgot'),
  // Not the name of a company's own model.
  model: form(/^((gpt|gemini|grok)-\d[\w.-]{0,39}|grok-build|(claude-)?(opus|sonnet|haiku|fable)[\w.-]{0,30}(\[1m\])?|default)$/),
  reasoning: one('none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent'),
  came: one('done', 'fault', 'unfinished', 'unchecked'),
  fault: one('plan', 'limit', 'sign-in', 'long', 'busy', 'offline', 'slow', 'gone', 'disk', 'pays', 'most', 'company'),
  step: one('none', 'link', 'offered', 'fetching', 'ready'),
  kind: one('Error', 'TypeError', 'RangeError', 'SyntaxError', 'ReferenceError', 'URIError', 'EvalError', 'AggregateError', 'AbortError', 'TimeoutError', 'DOMException', 'DataCloneError', 'InvalidStateError', 'NetworkError', 'NotAllowedError', 'NotFoundError', 'NotReadableError', 'NotSupportedError', 'QuotaExceededError', 'SecurityError', 'RequestError'),
  code: (value) => CODES.has(value) || value === 'CHANGING' || form(/^ERR_[A-Z][A-Z0-9_]{1,60}$/)(value),
  at: form(/^[\w-]+\.[cm]?js:\d+(\+[\w-]+\.[cm]?js:\d+){0,2}$/),
  // What Electron calls its parts, and how one ended.
  type: one('Utility', 'Zygote', 'Sandbox-helper', 'GPU', 'Pepper-Plugin', 'Pepper-Plugin-Broker', 'Unknown'),
  reason: one('clean-exit', 'abnormal-exit', 'killed', 'crashed', 'oom', 'launch-failed', 'integrity-failure', 'memory-eviction'),
};
const passes = (name, value) => Number.isFinite(value) || typeof value === 'boolean' || (Object.hasOwn(KNOWN, name) && KNOWN[name](value));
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
   *  @param {Record<string, string|number|boolean|null|undefined>} [facts] what is not in KNOWN is left out as "?" */
  write(what, facts = {}) {
    const all = Object.entries(facts).filter(([, value]) => value !== null && value !== undefined).map(([name, value]) => `${name}=${passes(name, value) ? value : '?'}`);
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
    // Without knowing where its words end, a line of them could pass for a place.
    if (message && words === -1) return undefined;
    const lines = text.slice(words + String(message).length).split('\n').filter((line) => /^\s+at /.test(line));
    const found = lines.filter((line) => this.own.some((place) => line.includes(place))).map((line) => /([\w-]+\.[cm]?js:\d+):\d+\)?\s*$/.exec(line)?.[1]).filter(Boolean);
    return found.slice(0, 3).join('+') || undefined;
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
      this.write('agent ended', { agent: last?.agent, how: last?.end ?? last?.type, came: last?.type === 'done' ? cameOf(last) : undefined, fault: last?.kind, model: last?.used?.model, reasoning: last?.used?.level, seconds: Math.round((this.now() - known.since) / 1000) });
    }
  }
}
