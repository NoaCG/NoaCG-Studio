// One project's conversation as the window shows it: what the person wrote, what the agent said, what
// it really did, and the question it waits for. It has no look of its own.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { packagesIn } from './check.mjs';
import { explain } from './explain.mjs';
import { writeWhole } from './history.mjs';
import { madeAt } from './pictures.mjs';
import { noacgCall } from './policy.mjs';
import { styleNote } from './style.mjs';

/** An agent may wait for an answer over night. Stopping it is a button, not a clock. */
const LONGEST_TURN = 24 * 60 * 60_000;

/** Goes with the first message of a conversation. The person does not see it. */
const FIRST = `You work in NoaCG Creator, a window for people who make broadcast graphics and do not read code.
- This folder is one project. Each graphic is a NoaCG package in a folder of its own.
- Make and check graphics with the "noacg" tool. Its docs, topic "skill", explain how.
- Change files with your file edit tools, not with shell commands. Every command interrupts the person with a question.
- After a change, look at a new picture before you say that it is good. If the tool names a saved picture instead of showing it, open that file.
- Change only what was asked for. Answer briefly, in the person's language, and without file names or code.`;

const shorten = (text, most = 80) => (text.length > most ? `${text.slice(0, most - 1).trimEnd()}…` : text);

/** What the noacg command makes from the rest of a package, and renews without being told. */
const GENERATED = /(^|\/)(\.[^/]*|[^/]*\.ograf\.json|graphic\.mjs|FIELDS\.md|README\.md|GETTING-ON-AIR\.md|controlpanel\.html|thumbnail\.png)$/;
export const isSource = (name) => !GENERATED.test(name);

/** The files that are not generated, and when each was touched. */
function touched(project) {
  const files = new Map();
  const walk = (dir) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      const at = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(at);
      else if (isSource(entry.name)) {
        const stat = fs.lstatSync(at, { throwIfNoEntry: false });
        if (stat) files.set(at, `${stat.size} ${stat.mtimeMs} ${stat.ino}`);
      }
    }
  };
  walk(project);
  return files;
}
const differs = (a, b) => a.size !== b.size || [...b].some(([name, mark]) => a.get(name) !== mark);

/**
 * Whether the agent looked at its work: 'after' its last change, only 'before' it, or 'never'.
 * @param {{ at: number, changed: boolean, picture: boolean, made: number|null }[]} log finished calls in order
 */
export function looked(log) {
  const seen = log.filter(({ picture }) => picture);
  if (!seen.length) return 'never';
  const last = log.findLastIndex(({ changed }) => changed);
  const since = last < 0 ? 0 : log[last].at;
  return log.slice(last + 1).some(({ picture, made }) => picture && made !== null && made >= since) ? 'after' : 'before';
}

/** The graphics that some changed files belong to. */
export function graphicsWith(names, graphics) {
  return graphics.filter((graphic) => names.some((name) => graphic === '.' || name.startsWith(`${graphic}/`)));
}

export class Conversation {
  /** 'idle' | 'starting' | 'working' | 'waiting' | 'checking' */
  state = 'idle';
  stopped = false;
  entries = [];
  #session = null;
  #agent = null;
  #questions = [];
  #log = [];
  #files = new Map();
  #said = 0;
  #speaking = null;
  #sent = false;
  #refused = false;
  #running = Promise.resolve();
  /** Ends the wait for an agent that is still starting. */
  #halt = Promise.withResolvers();

  /**
   * @param {object} options
   * @param {string} options.project the folder
   * @param {import('./history.mjs').History} options.history
   * @param {string} options.file where the conversation is kept, outside the project
   * @param {(options: object) => Promise<import('./session.mjs').AgentSession>} options.connect starts an agent; gets `{ agent, resume, answer, onEvent }`
   * @param {(folder: string) => Promise<{ ok: boolean, output: string }>} options.validate runs `noacg validate` on one graphic
   * @param {Record<string, { id: string, tree: string }>} options.sessions each agent's own conversation, and the project as that agent last knew it
   * @param {(sessions: object) => Promise<void>} options.remember keeps `sessions`
   * @param {() => void} options.onChange
   */
  constructor({ project, history, file, connect, validate, sessions = {}, remember = async () => {}, onChange = () => {} }) {
    Object.assign(this, { project, history, file, connect, validate, sessions, remember, onChange });
    try { this.entries = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* nothing said yet, or not readable: the project itself is whole */ }
  }

  /** The questions that are open now. */
  get waiting() { return this.#questions.map(({ entry }) => entry); }

  /** Sends one message. Everything that happens until the graphics are checked is one step of undo.
   *  @param {object} about
   *  @param {{ graphic: string, selector: string, text: string }} [about.selected] what the person points at
   *  @param {{ look: string, motion: string }} [about.style] how strong it should look and move
   *  @param {{ names: string[], first: string, note: string }} [about.material] what the person brought: the names go
   *   with the message, `first` to an agent that is new here, and `note` tells what this message is about
   *  @param {string[]} [about.unchecked] graphics that need the check after this, changed or not */
  send(agent, text, about = {}) {
    if (this.state !== 'idle') return Promise.reject(new Error('The agent is still working'));
    this.#running = this.#send(agent, text, about);
    return this.#running;
  }

  async #send(agent, text, about) {
    const { selected, material } = about;
    this.#set('starting');
    this.stopped = false;
    this.#halt = Promise.withResolvers();
    this.#refused = false;
    this.#sent = false;
    try {
      const noticed = await this.history.notice();
      if (noticed) this.#add({ type: 'noticed', ...noticed });
      this.#add({ type: 'person', text, ...(selected && { selected }), ...(material?.names.length && { given: material.names }) });
      await this.#save();
      const before = this.#graphics();
      const { result: done, step } = await this.history.turn({ label: shorten(text), by: agent.id }, () => this.#work(agent, text, about));
      const all = this.#graphics();
      const changed = graphicsWith(step ? [...step.added, ...step.removed, ...step.changed].filter(isSource) : [], all);
      this.#tell(done, { changed, untouched: all.filter((graphic) => !changed.includes(graphic)), gone: before.filter((graphic) => !all.includes(graphic)), step: Boolean(step) });
    } catch (error) {
      this.#trouble(error);
    } finally {
      this.#speaking = null;
      this.#set('idle');
    }
    if (this.#sent) {
      this.sessions = { ...this.sessions, [agent.id]: { id: this.#session.sessionId, tree: this.history.now } };
      await this.remember(this.sessions);
    }
    await this.#save();
  }

  /** @param {'allow'|'refuse'} answer for this one time */
  answer(id, answer) {
    const question = this.#questions.find(({ entry }) => entry.id === id);
    if (!question) return;
    if (answer === 'refuse') this.#refused = true;
    question.resolve(answer);
  }

  async stop() {
    this.stopped = true;
    this.#halt.resolve(null);
    if (this.state !== 'starting') await this.#session?.cancel();
  }

  /** Ends everything, a running message too: what it changed is kept before the project is let go. */
  async close() {
    if (this.state !== 'idle') {
      await this.stop();
      await this.#session?.close();
    }
    await this.#running.catch(() => {});
    await this.#session?.close();
  }

  async #work(agent, text, { selected, style, material, unchecked = [] }) {
    const start = touched(this.project);
    const session = await this.#ready(agent);
    const points = selected && `From Creator: the person points at this part of the graphic in the folder "${selected.graphic}": ${selected.selector}${selected.text ? `, which shows ${JSON.stringify(selected.text)}` : ''}.`;
    const news = [await this.#news(agent, material?.first), points, styleNote(style), material?.note].filter(Boolean).join('\n\n') || null;
    this.#log = [];
    this.#files = start;
    this.#said = 0;
    let end = 'stopped';
    // Stop can be pressed while the agent is starting.
    if (session && !this.stopped) {
      this.#set('working');
      try {
        ({ end } = await session.prompt(text, LONGEST_TURN, news));
        this.#sent = true;
      } catch (error) {
        // An error in place of an answer, such as a used up limit. What was changed before it stays.
        if (!error.sent) throw error;
        this.#sent = true;
        this.#trouble(error);
        end = 'failed';
      }
    }
    this.#set('checking');
    const done = this.#add({
      type: 'done',
      agent: agent.id,
      // 'refused': some agents end their turn at a no, so the person can be offered to go on.
      end: this.stopped ? 'stopped' : end === 'cancelled' && this.#refused ? 'refused' : end,
      looked: looked(this.#log),
      pictures: this.#log.filter(({ picture }) => picture).length,
      checks: [],
    });
    const now = touched(this.project);
    for (const graphic of this.#graphics()) {
      const folder = path.join(this.project, graphic);
      const inside = (files) => new Map([...files].filter(([file]) => file.startsWith(folder + path.sep)));
      if (!unchecked.includes(graphic) && !differs(inside(start), inside(now))) continue;
      const { ok, output } = await this.validate(folder);
      this.#tell(done, { checks: [...done.checks, { graphic, ok, ...(!ok && { output: output.slice(-4000) }) }] });
    }
    return done;
  }

  /** The agent of this message, started when it is not running. It goes on with its own conversation.
   *  Null when the person stopped it before it was there. */
  async #ready(agent) {
    if (this.#session && this.#agent === agent.id && this.#session.state === 'ready') return this.#session;
    await this.#session?.close();
    this.#session = null;
    this.#agent = agent.id;
    const connect = async (resume) => {
      const starting = this.connect({
        agent,
        resume,
        answer: (request, call) => this.#ask(agent, request, call),
        onEvent: (event) => this.#hear(agent, event),
      });
      const session = await Promise.race([starting, this.#halt.promise]);
      if (!session) void starting.then((late) => late.close(), () => {});
      return session;
    };
    const earlier = this.sessions[agent.id]?.id;
    if (earlier) {
      try { this.#session = await connect(earlier); if (this.#session || this.stopped) return this.#session; } catch { /* the agent may have thrown its conversation away */ }
    }
    this.#session = this.stopped ? null : await connect(null);
    if (this.#session && earlier) {
      this.sessions = Object.fromEntries(Object.entries(this.sessions).filter(([id]) => id !== agent.id));
      this.#add({ type: 'forgot', agent: agent.id });
    }
    return this.#session;
  }

  /** What the agent cannot know by itself. */
  async #news(agent, first) {
    const known = this.sessions[agent.id];
    if (!known) return [FIRST, first].filter(Boolean).join('\n');
    const files = await this.history.since(known.tree);
    const own = files?.filter(isSource);
    if (own?.length === 0) return null;
    const which = own && own.length <= 20 ? `: ${own.join(', ')}` : '';
    return `From Creator, not from the person: since your last message files were changed or changes were undone${which}. Read them again before you change anything, and keep those changes.`;
  }

  #hear(agent, event) {
    if (event.type === 'text') {
      const words = this.#session?.text.slice(this.#said) ?? '';
      this.#said += words.length;
      if (this.#speaking) this.#tell(this.#speaking, { text: this.#speaking.text + words });
      else if (words.trim()) this.#speaking = this.#add({ type: 'agent', agent: agent.id, text: words });
    } else if (event.type === 'tool') {
      this.#speaking = null;
      const at = performance.timeOrigin + performance.now();
      const now = touched(this.project);
      // A NoaCG command rewrites files too. That is not a change that has to be looked at again.
      const changed = !noacgCall(event.call) && differs(this.#files, now);
      this.#files = now;
      this.#log.push({ at, changed, picture: Boolean(event.call.picture), made: madeAt(event.call, this.project, at) });
    } else if (event.type === 'request') {
      // Also when the agent took its question back, or the turn was stopped.
      this.#questions.find(({ request }) => request === event.request)?.resolve('none');
    } else if (event.type === 'state' && ['waiting', 'working'].includes(event.state) && ['waiting', 'working'].includes(this.state)) this.#set(event.state);
  }

  #ask(agent, request, call) {
    this.#speaking = null;
    const entry = this.#add({ type: 'question', agent: agent.id, ...explain(agent.name, request, call), answer: null });
    return new Promise((done) => {
      const resolve = (answer) => {
        this.#questions = this.#questions.filter((one) => one.entry !== entry);
        this.#tell(entry, { answer });
        done(answer);
      };
      this.#questions.push({ entry, request, resolve });
      this.onChange();
    });
  }

  #set(state) {
    this.state = state;
    this.onChange();
  }

  #add(entry) {
    const added = { id: randomUUID(), at: new Date().toISOString(), ...entry };
    this.entries.push(added);
    this.onChange();
    return added;
  }

  #tell(entry, more) {
    Object.assign(entry, more);
    this.onChange();
  }

  #trouble(error) {
    this.#add({ type: 'trouble', text: error.message, ...(error.detail && { details: error.detail }) });
  }

  #save() { return writeWhole(this.file, JSON.stringify(this.entries)); }

  #graphics() {
    return packagesIn(this.project).map((folder) => path.relative(this.project, folder).split(path.sep).join('/') || '.');
  }
}
