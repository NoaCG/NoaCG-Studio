// Everything the window can show and do, without the window: the projects, the open one with its
// conversation, its graphics, undo and the edits by hand. The window only draws `view()`.
import fs from 'node:fs/promises';
import path from 'node:path';
import { packagesIn } from './check.mjs';
import { Conversation, graphicsWith } from './conversation.mjs';
import { setSize, setText, setTypeface, styleSet, textOf, typefacesIn, valuesOf } from './handedit.mjs';
import { Own } from './own.mjs';
import { Projects } from './projects.mjs';
import { styleFrom } from './style.mjs';

/** Typefaces that NoaCG's own graphics use. Others can be asked of the agent. */
const TYPEFACES = ['Anton', 'Archivo', 'Bebas Neue', 'Big Shoulders', 'DM Sans', 'IBM Plex Sans', 'Inter', 'JetBrains Mono', 'Libre Franklin', 'Manrope', 'Oswald', 'Outfit', 'Playfair Display', 'Saira', 'Sora', 'Source Serif 4', 'Space Grotesk'];
const CHECK_AFTER = 1500;

export class Workbench {
  #open = null;
  #agents = [];
  #agent = null;
  #notice = null;
  #line = Promise.resolve();
  #door = Promise.resolve();
  #check = null;
  #owed = new Set();

  /**
   * @param {object} options
   * @param {string} options.data Creator's own folder
   * @param {string} options.documents where new projects go
   * @param {object[]} options.agents entries of AGENTS
   * @param {(agent: object) => Promise<object>} options.look whether an agent can be used
   * @param {(options: object) => Promise<object>} options.connect starts one
   * @param {(folder: string, signal?: AbortSignal) => Promise<{ ok: boolean, output: string }>} options.validate
   * @param {(family: string, folder: string) => Promise<void>} options.addTypeface
   * @param {(options: { project: string, onChange: () => void }) => import('./stage.mjs').Stage} options.stage
   * @param {() => void} options.onChange
   */
  constructor(options) {
    Object.assign(this, options);
    this.projects = new Projects({ data: path.join(options.data, 'projects'), documents: options.documents, ...(options.home && { home: options.home }) });
    /** What the person brings: files, tables, templates and earlier projects. */
    this.own = new Own(this, options.own);
  }

  get project() { return this.#open?.project ?? null; }
  get graphics() { return this.#open?.stage.graphics ?? []; }

  async view() {
    const open = this.#open;
    const { history, talk, stage, project } = open ?? {};
    const steps = history?.steps ?? [];
    const now = steps.findIndex((step) => step.now);
    const idle = talk?.state === 'idle';
    return {
      notice: this.#notice,
      agents: this.#agents,
      agent: this.#agent,
      projects: open ? [] : (await this.projects.list()).map(({ id, name, opened, missing }) => ({ id, name, opened, missing })),
      project: open && { id: project.id, name: project.name },
      style: open && styleFrom(project.style),
      state: talk?.state ?? null,
      entries: talk?.entries ?? [],
      waiting: talk?.waiting.map(({ id }) => id) ?? [],
      graphics: stage?.graphics ?? [],
      ...await this.own.view(project),
      undo: idle && now > 0 ? steps[now].label : null,
      redo: idle && now >= 0 && now < steps.length - 1 ? steps[now + 1].label : null,
    };
  }

  async findAgents() {
    this.#agents = await Promise.all(this.agents.map(async (agent) => {
      const { problem, help, version } = await this.look(agent).catch((error) => ({ problem: error.message, help: '', version: null }));
      return { id: agent.id, name: agent.name, version, problem, help };
    }));
    this.#agent = this.#usable(this.#open?.project.agent) ?? this.#usable(this.#agent) ?? this.#agents.find((agent) => !agent.problem)?.id ?? null;
    this.onChange();
  }

  #usable(id) { return this.#agents.find((agent) => agent.id === id && !agent.problem)?.id ?? null; }

  async create(name) { return this.open((await this.projects.create(name)).id); }
  async adopt(folder) { return this.open((await this.projects.adopt(folder)).id); }

  /** Projects are opened and closed one after another: two at once would write one undo history. */
  #through(work) {
    const done = this.#door.then(work);
    this.#door = done.catch(() => {});
    return done;
  }

  open(id) { return this.#through(() => (this.#open?.project.id === id ? null : this.#enter(id))); }
  close() { return this.#through(() => this.#leave()); }

  async #enter(id) {
    await this.#leave();
    const { project, history } = await this.projects.open(id);
    const changed = () => { void this.#follow(); this.onChange(); };
    const stage = this.stage({ project: project.folder, onChange: this.onChange, onLost: () => { void this.#follow(); this.onChange(); } });
    const talk = new Conversation({
      project: project.folder,
      history,
      file: path.join(this.projects.data, id, 'conversation.json'),
      connect: (options) => this.connect({ ...options, project: project.folder }),
      validate: (folder) => this.validate(folder),
      sessions: project.sessions,
      remember: (sessions) => this.projects.update(id, { sessions }),
      onChange: changed,
    });
    this.#open = { project, history, stage, talk };
    this.#agent = this.#usable(project.agent) ?? this.#agent;
    if (history.noticed) this.#say('Files of this project were changed outside Creator. Undo takes that back.');
    await this.#follow();
    // Creator was closed before these were checked.
    this.#owed = new Set((project.unchecked ?? []).filter((name) => this.graphics.some((one) => one.name === name)));
    if (this.#owed.size) this.#planCheck();
    this.onChange();
  }

  async #leave() {
    const open = this.#open;
    if (!open) return;
    this.#stopCheck();
    await this.#line;
    await open.talk.close();
    await open.stage.close();
    this.#open = null;
    this.#owed.clear();
    this.#notice = null;
    this.own.leave();
    this.onChange();
  }

  async pickAgent(id) {
    if (!this.#agents.some((agent) => agent.id === id && !agent.problem)) return;
    this.#agent = id;
    if (this.#open) await this.#remember({ agent: id });
    this.onChange();
  }

  /** Keeps something with the open project. */
  remember(change) { return this.#remember(change); }
  #remember(change) {
    const { project } = this.#need();
    Object.assign(project, change);
    return this.projects.update(project.id, change);
  }

  /** @param {{ look?: string, motion?: string }} change kept with the project, for the messages after it */
  async setStyle(change) {
    await this.#remember({ style: styleFrom({ ...this.#need().project.style, ...change }) });
    this.onChange();
  }

  async send(text, selected = null) {
    const { talk } = this.#need();
    const agent = this.agents.find((one) => one.id === this.#agent);
    if (!agent) throw new Error('No agent can be used yet.');
    if (!text.trim() || talk.state !== 'idle') throw new Error('Wait until the agent is done.');
    this.#notice = null;
    this.#stopCheck();
    await this.#line;
    // The project was left in the meantime.
    if (this.#open?.talk !== talk) return;
    if (this.#open.project.agent !== agent.id) await this.#remember({ agent: agent.id });
    const { project } = this.#open;
    const unchecked = [...this.#owed];
    const material = await this.own.take(project);
    await talk.send(agent, text.trim(), { selected, style: project.style, material, unchecked });
    if (this.#open?.talk !== talk) return;
    // The agent never got it, so it stays beside the message.
    if (talk.entries.findLast(({ type }) => type === 'done' || type === 'person')?.type === 'person') this.own.giveBack(material);
    const { checks = [] } = talk.entries.findLast(({ type }) => type === 'done' || type === 'person') ?? {};
    for (const { graphic } of checks) this.#owed.delete(graphic);
    await this.#remember({ unchecked: [...this.#owed] });
    await this.#follow();
    if (this.#owed.size) this.#planCheck();
  }

  answer(id, answer) { this.#need().talk.answer(id, answer); }
  stop() { return this.#need().talk.stop(); }

  undo() { return this.#move('undo'); }
  redo() { return this.#move('redo'); }

  #move(way) {
    this.#stopCheck();
    return this.#next(async ({ history }) => {
      const { moved, noticed, step } = await history[way]();
      if (noticed) this.#say(`Another program changed ${count(noticed)}. Nothing was undone. Press Undo again to take that change back.`);
      if (moved) {
        this.#owed.clear();
        await this.#remember({ unchecked: [] });
      } else if (this.#owed.size) this.#planCheck();
      await this.#follow();
      // The check after this edit may not have run before it was undone.
      if (way === 'redo' && moved && step.by === 'person' && history.steps.at(-1).now) {
        for (const name of graphicsWith(step.changed, this.graphics.map((one) => one.name))) this.#owed.add(name);
        this.#planCheck();
      }
    });
  }

  setText({ graphic, selector, text }) {
    return this.#edit(graphic, `Text: ${text}`, (folder) => setText(folder, this.#entry(graphic), selector, text));
  }

  setTypeface({ graphic, selector, family }) {
    return this.#edit(graphic, `Typeface: ${family}`, (folder) => setTypeface(folder, selector, family, this.addTypeface));
  }

  setSize({ graphic, selector, pixels }) {
    return this.#edit(graphic, `Size: ${Math.round(pixels)}`, (folder) => setSize(folder, selector, pixels));
  }

  /** What can be edited by hand of an element. `text` is null when only the agent can change it. */
  async about(graphic, selector) {
    const folder = this.#folder(graphic);
    const css = await fs.readFile(path.join(folder, 'css', 'template.css'), 'utf8').catch(() => '');
    return {
      ...await styleSet(folder, selector),
      text: await textOf(folder, this.#entry(graphic), selector),
      typefaces: [...new Set([...typefacesIn(css), ...TYPEFACES])].sort((a, b) => a.localeCompare(b)),
    };
  }

  /** The values that the fields of a graphic start with in its files. */
  valuesOf(graphic) { return valuesOf(this.#folder(graphic), this.#entry(graphic)); }

  #entry(graphic) { return this.graphics.find((one) => one.name === graphic).entry; }

  /** Waits for what was asked before this. For the tests and before the window closes. */
  async settled() {
    await this.#line;
    await this.#check?.done;
  }

  #edit(graphic, label, work) {
    return this.step(label, async () => { await work(this.#folder(graphic)); return [graphic]; });
  }

  /** One change by the person as one step of undo.
   *  @param {(open: { project: object, stage: object }) => Promise<string[]>} work gives the graphics that need the check after it */
  step(label, work) {
    this.#stopCheck();
    return this.#next(async (open) => {
      const { result: graphics, step } = await open.history.turn({ label, by: 'person' }, () => work(open));
      await this.#follow();
      if (step && graphics.some((name) => !this.#owed.has(name))) {
        for (const name of graphics) this.#owed.add(name);
        await this.#remember({ unchecked: [...this.#owed] });
      }
      if (this.#owed.size) this.#planCheck();
    });
  }

  /** The folder and the page of a graphic that is really there. The name comes from the window. */
  graphic(name) { return { folder: this.#folder(name), entry: this.#entry(name) }; }
  #folder(graphic) {
    const { stage, project } = this.#need();
    if (!stage.graphics.some((one) => one.name === graphic)) throw new Error('This graphic is not there any more');
    return path.join(project.folder, graphic);
  }

  /** The generated half of a graphic follows an edit by hand a moment later, as a part of that step. */
  #planCheck() {
    const stop = new AbortController();
    const wait = new Promise((resolve) => {
      const timer = setTimeout(resolve, this.checkAfter ?? CHECK_AFTER);
      stop.signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); });
    });
    const done = wait.then(() => (stop.signal.aborted ? null : this.#next(async ({ history }) => {
      for (const graphic of [...this.#owed]) {
        if (stop.signal.aborted) return;
        const { result } = await history.turn({ label: 'Check', by: 'person', amend: true }, () => this.validate(this.#folder(graphic), stop.signal));
        if (stop.signal.aborted) return;
        this.#owed.delete(graphic);
        await this.#remember({ unchecked: [...this.#owed] });
        if (!result.ok) this.#say(`The check found something in ${graphic}. Ask the agent to look at it.`);
      }
    })));
    this.#check = { stop, done };
  }

  #stopCheck() {
    this.#check?.stop.abort();
    this.#check = null;
  }

  /** One thing after another, and nothing while an agent works. What goes wrong is told, not thrown. */
  #next(work) {
    const open = this.#need();
    const run = async () => {
      if (this.#open !== open) return;
      if (open.talk.state !== 'idle') return this.#say('Wait until the agent is done.');
      this.#notice = null;
      try { await work(open); } catch (error) { this.#say(error.message); }
      this.onChange();
    };
    this.#line = this.#line.then(run);
    return this.#line;
  }

  #need() {
    if (!this.#open) throw new Error('No project is open');
    return this.#open;
  }

  say(text) { this.#say(text); }
  #say(text) {
    this.#notice = text;
    this.onChange();
  }

  async #follow() {
    const open = this.#open;
    if (!open) return;
    const names = packagesIn(open.project.folder).map((folder) => path.relative(open.project.folder, folder).split(path.sep).join('/') || '.');
    await open.stage.follow(names);
  }
}

const count = ({ added, removed, changed }) => {
  const all = [...added, ...removed, ...changed];
  return all.length === 1 ? all[0] : `${all.length} files`;
};
