// Everything the window can show and do, without the window: the projects, the open one with its
// conversation, its graphics, undo and the edits by hand. The window only draws `view()`.
import { firstModel, levelName } from './session.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { FORMER, rules } from './agents.mjs';
import { wipeForGood } from './wipe.mjs';
import { heldNote, isHeld, removeFolder } from './removal.mjs';
import { brought, broughtForGit, linksOut } from './brought.mjs';
import { cameOf, Conversation, counts, graphicsWith, waitsIn } from './conversation.mjs';
import { knownIn, outAgain } from './elsewhere.mjs';
import { fieldsIn, setColor, setName, setSize, setText, setTypeface, styleSet, textOf, typefacesIn, valuesOf } from './handedit.mjs';
import { writeWhole } from './history.mjs';
import { House } from './house.mjs';
import { FOLDER, isOwn } from './material.mjs';
import { Own } from './own.mjs';
import { FIELDS, mayName } from './plays.mjs';
import { Projects } from './projects.mjs';
import { arranged, besides, count as made, cuesOf, doubles, duplicated, follow, labelsOf, makeTheRest, missing, plannedNames, readRundown, REMEMBERED, renamed, replaced, rewritten, RUNDOWN, strip, valuesOfCue, writeRundown } from './show.mjs';
import { styleFrom } from './style.mjs';
import { rundownsOf } from './where.mjs';
import { inWords } from './trouble.mjs';
import { changedIn, colorOf, facesOf, isTypeface, nameOf, onlyFades, putBack, rowName, setFace, sharing, tune, tuned, usesOf } from './tune.mjs';
import { aboutLayers, asOriginal, handedOn, markedAs } from './layers.mjs';
import { namesFor } from './backup.mjs';
import { freeName } from './starts.mjs';
import { nameFor, titlesApart, versionsOf } from './versions.mjs';
import { isOne, olderOnes, suggestedOne } from './models.mjs';

/** Typefaces that NoaCG's own graphics use. Others can be asked of the agent. */
const TYPEFACES = ['Anton', 'Archivo', 'Bebas Neue', 'Big Shoulders', 'DM Sans', 'IBM Plex Sans', 'Inter', 'JetBrains Mono', 'Libre Franklin', 'Manrope', 'Oswald', 'Outfit', 'Playfair Display', 'Saira', 'Sora', 'Source Serif 4', 'Space Grotesk'];
const CHECK_AFTER = 1500;
const AGAIN_AFTER = 60_000;
/** Why a graphic is not checked yet. One that took too long would only take as long again. */
const AWAY = {
  studio: 'noacg.studio cannot be reached, so this graphic is not checked yet. Creator tries again every minute.',
  browser: 'The check needs Google Chrome or Microsoft Edge, and neither was found, so this graphic is not checked yet. Install one of them, and Creator checks it then.',
  blocked: 'Google Chrome or Microsoft Edge could not start, so this graphic is not checked yet. Restart the computer, and Creator checks it then.',
  old: 'noacg.studio needs a newer version of Creator, so this graphic is not checked yet. Get that one, and Creator checks it then.',
  slow: 'The check took too long and was stopped, so this graphic is not checked yet. It runs again after the next change.',
};
/** So many results of checks are kept with a project, the newest. */
const CHECKS = 200;

/** The picture follows what an agent writes within this time. */
const LOOK_AFTER = 150;
const READING = 'Wait until the Photoshop file is read, or take it out of the message.';

/** What can stand on the canvas while an agent works. They take turns, and a new person sees the first one first. */
const LOOKS = ['dots', 'blocks', 'draft'];

const STARTING = 'Starting. The first time can take a minute';

/** What was typed below the pictures, as a project's record holds it, without what no panel could read. */
const typedOf = (kept) => Object.fromEntries(Object.entries(Object(kept)).map(([graphic, fields]) => [graphic, Object.fromEntries(Object.entries(Object(fields)).filter(([, one]) => typeof one === 'object' && one && 'value' in one && 'was' in one))]));

/** What one message may cost with the person's own key, in US dollars. The second is the first choice. */
const LIMITS = [2, 5, 10, 20, 50];
const BILLED = 'Anthropic bills each message to your API key. In our tests, a request for a new graphic cost about $1 to $4.';
/** What a project has cost with such a key. `more`: some of it was never told. Null when it cost nothing. */
function costOf(costs) {
  const all = Object.values(costs);
  return all.length ? { dollars: all.reduce((sum, { amount }) => sum + amount, 0), more: all.some(({ more, open }) => more || open) } : null;
}
/** What undo puts back into the boxes, as a project's record holds it. */
const boxesOf = (kept) => new Map(Object.entries(Object(kept)).filter(([, box]) => typeof box?.graphic === 'string' && typeof box.field === 'string' && (!box.then || ('value' in Object(box.then) && 'was' in box.then))));
/** The same for whole graphics. */
const wordsOf = (kept) => new Map(Object.entries(Object(kept)).map(([at, all]) => [at, Object.fromEntries(Object.keys(Object(all)).map((name) => [name, all[name] && typedOf({ [name]: all[name] })[name]]))]));

export class Workbench {
  /** The project on the screen. */
  #open = null;
  /** By id: that one, and every other one where an agent still works. */
  #alive = new Map();
  /** By id: what came of the work in a project that nobody has looked at since. */
  #ended = new Map();
  #agents = [];
  #newest = new Map(); // what the newest look found for each agent
  #looks = 0;
  #agent = null;
  /** Whether this person worked with an agent that Creator does not have any more. Then no other one takes its place
   *  unasked, because each sends the messages to another company. */
  #left = false;
  /** By project: the agent that such a person chose for it since the start. */
  #picked = new Map();
  /** Told when no project is open. */
  #notice = null;
  #door = Promise.resolve();
  /** By agent: whether its subscription is signed in, or null when that is not known. */
  #signedIn = {};
  #read = null;
  /** The sign-in that is open now: `is`, what it leads to, and `was`, what the agent's program said before. */
  #signing = null;
  /** The agents that are being asked now for the first time whether they are signed in. */
  #asking = new Set();
  /** After so many milliseconds the agents that were found are shown, while others still start. */
  startsWithin = 4000;
  /** The models that each agent offered last, and `own`, the one it takes by itself. */
  #models = {};
  #listing = {};
  /** By agent, for its version: the levels of each model and the one it begins with, as its program lists them. */
  #listed = {};
  /** The level that a person set for the agent's own program: null for none, and undefined when that is not known. */
  #ownLevels = {};
  /** Messages that are being written, and what was typed below the pictures, by their project until they are on the disk. */
  #drafts = new Map();
  /** What was typed below the pictures, by the id of the project. The last words can come when it was closed just now. */
  #typed = new Map();
  /** How often the program put a word into a box below a picture. */
  renewals = 0;
  #drafting = null;
  #drafted = Promise.resolve();
  /** `auto`: agents review their own steps, where the project has no choice of its own. `pays`: by agent, what the person chose:
   *  'account', 'key' for the key in this computer's settings, or a kind of sign-in that is billed by use.
   *  `messages` and `sounds`: what tells that an agent is done or waits. `noAuto`: by agent, the version
   *  that turned out to have no auto mode on this computer. `place`: where something went last from "Export".
   *  `instead`: the agent for new projects, from a person who was asked for one. */
  #choices = { auto: true, pays: {}, messages: true, sounds: true, building: true, updates: false, look: null, place: null, noAuto: {} };
  /** How much of such a program is here, from 0 to 1, while it is fetched. */
  #getting = null;
  /** The agent of the project on the screen is one whose program has to be got first. */
  #lacks = false;
  #keeping = Promise.resolve();
  /** What the disk did not take yet, beside `#drafts`: whether it is the choices, the projects with a message that waits,
   *  and the conversations of projects that were closed. */
  #unchosen = false;
  #owing = new Map();
  #unkept = new Map();

  /**
   * @param {object} options
   * @param {string} options.data Creator's own folder
   * @param {string} options.documents where new projects go
   * @param {object[]} options.agents entries of AGENTS
   * @param {(agent: object) => Promise<object>} options.look whether an agent can be used
   * @param {(options: object) => Promise<object>} options.connect starts one
   * @param {(agent: object, options: { way: number }) => Promise<void>} options.signIn opens the agent's own sign-in
   * @param {(agent: object, file: string|null, key: boolean) => Promise<boolean|'key'|null>} [options.signedIn] what the agent's program says of it
   * @param {(agent: object, file: string|null) => Promise<Record<string, { usual: string, choices: string[] }>|null>} [options.levels] how long each model can think, as the agent's program says
   * @param {(agent: object) => string|null|undefined} [options.ownLevel] what the person set for that program: null for nothing, undefined when it is not known
   * @param {{ key: import('./own-key.mjs').OwnKey, folder: string, get: (options: { onProgress: (part: number) => void }) => Promise<void> }} [options.keyed] for an agent that is paid by the person's own key: that key, the folder of its program, and what gets the program
   * @param {(folder: string, signal?: AbortSignal) => Promise<{ ok: boolean, output: string }>} options.validate
   * @param {(about: object) => Promise<{ ok: boolean, output: string }>} [options.tryOut] the check of a graphic that was made elsewhere
   * @param {(about: object) => Promise<{ bytes: Buffer, file: string }|null>} [options.picture] how such a one looks now
   * @param {(family: string, folder: string) => Promise<void>} options.addTypeface
   * @param {(picture: Buffer) => string|null} [options.shrink] a small one of a picture that an agent made
   * @param {(options: { project: string, onChange: () => void }) => import('./stage.mjs').Stage} options.stage
   * @param {() => void} options.onChange
   */
  constructor(options) {
    Object.assign(this, { tryOut: async () => ({ ok: true, output: '' }), picture: async () => null, levels: async () => null, ownLevel: () => undefined }, options);
    this.projects = new Projects({ data: path.join(options.data, 'projects'), documents: options.documents, ...(options.home && { home: options.home }) });
    /** What the person brings: files, tables, templates and earlier projects. */
    this.own = new Own(this, options.own);
    this.house = new House(this);
  }

  get project() { return this.#open?.project ?? null; }
  get graphics() { return this.#open?.stage.graphics ?? []; }
  /** Whether an agent works, so that nothing else can change the project. */
  get working() { const open = this.#open; return Boolean(open && this.#busy(open)); }
  /** An agent that only starts, to tell its models, keeps nothing from anybody, unless a message waits for it. */
  #busy({ talk, sending, goes }) { return sending || (talk.state !== 'idle' && !(talk.preparing && !goes.size)); }

  async view() {
    const open = this.#open;
    const { history, talk, stage, project } = open ?? {};
    const steps = history?.steps ?? [];
    const now = steps.findIndex((step) => step.now);
    const idle = Boolean(open) && !this.#busy(open);
    // Read with it: a message can begin while the running order is read. A moment before and after the agent's
    // own work, nothing else can begin yet.
    const state = idle ? 'idle' : open?.sending && talk.state === 'idle' ? 'working' : talk?.state ?? null;
    const runs = this.#runs();
    const models = this.#models[this.#agent];
    // Another project can still work as it was begun.
    const works = Boolean(talk) && talk.state !== 'idle' && !talk.preparing;
    const auto = works ? talk.auto : this.#autoOf(open);
    const begun = open?.begun;
    const show = open && await this.#showOf(open, idle);
    return {
      notice: open ? open.notice === READING && !this.#reads(open) ? null : open.notice : this.#notice,
      auto,
      // Why agents ask in this project whatever the person chose.
      asks: Boolean(open && this.#strange(open)),
      messages: this.#choices.messages,
      sounds: this.#choices.sounds,
      // Which drawing stands on the canvas while an agent works, or none.
      building: this.#choices.building && (open?.look ?? this.#choices.look ?? LOOKS[0]),
      updates: this.#choices.updates,
      place: this.#choices.place,
      agents: this.#agents.map((one) => {
        const autoMissing = auto && !(this.#about(one.id).auto && (talk?.hasAuto(one.id) ?? this.#choices.noAuto[one.id] !== (one.version ?? '')));
        const signedIn = this.#signedIn[one.id] ?? null;
        const pays = this.#pays(one.id);
        const { needs, unknown, during, company, uses, credit, ownKey, ways = [] } = this.#about(one.id);
        return { ...one, needs, unknown, during, company, uses, credit, ways: ways.map(({ name, is }) => ({ name, is })), signedIn, ...(ownKey ? { key: { ...this.keyed?.key.about, limit: this.#limit, limits: LIMITS }, getting: this.#getting, pays: pays && 'key' } : { pays }), asking: signedIn === null && this.#asking.has(one.id), autoMissing, offers: this.#models[one.id] ? this.#ranked(one.id).map(({ value, name, old }) => ({ value, name, ...(old && { old }) })) : null, model: this.#model(open, one.id) ?? null, ...rules(this.#about(one.id), auto && !autoMissing) };
      }),
      agent: this.#agent,
      // The person has to choose who goes on, and `name` is the agent that this project worked with. With `cut` there are
      // messages that it did not answer.
      choose: open && this.#mustChoose() ? this.#formerOf(open) : null,
      former: FORMER,
      // Several agents can make the versions of one message.
      by: works ? talk.by : null,
      cost: open ? costOf(talk.costs) : null,
      projects: open ? [] : (await this.projects.list()).map(({ id, name, opened, missing }) => ({ id, name, opened, missing, work: runs.find((one) => one.id === id)?.work ?? null })),
      runs,
      project: open && { id: project.id, name: project.name },
      // An agent that recommends none: the one it takes by itself.
      models: models ? this.#ranked(this.#agent) : null,
      model: this.#model() ?? null,
      // How long that one thinks: `choices` is empty for a model that decides it by itself, and null while nobody told.
      reasoning: open ? this.#reasoning(open) : null,
      // `held`: it goes only when the person sends it.
      later: this.#waits(open ?? {}).filter(({ id }) => id !== open.going).map((one) => ({ ...one, held: !open.goes.has(one.id) })),
      draft: project?.draft ?? '',
      shown: project?.[REMEMBERED.shown] ?? null,
      style: open && styleFrom(project.style),
      state,
      // The person pressed Stop, and what is there is still looked at.
      stops: Boolean(talk?.stopped) && talk.state !== 'idle',
      // The message that the agent works on. Work begins a moment before its entry is there.
      asked: talk?.asked ?? null,
      doing: talk?.doing ?? null,
      about: (talk?.doing && talk.about) || null,
      quiet: talk?.quiet ?? null,
      since: talk?.since ?? null,
      latest: talk?.latest ?? null,
      entries: talk?.entries ?? [],
      // Whether a new chat can begin now.
      renews: Boolean(open) && this.#mayRenew(open),
      waiting: talk?.waiting.map(({ id }) => id) ?? [],
      // The graphics of a project that is being opened come one after the other, and one that is being left has none.
      opening: Boolean(open && (!begun || open.leaving)),
      graphics: show?.graphics ?? [],
      show: show?.about ?? null,
      checks: idle ? await this.#checksOf(open).catch(() => ({})) : {},
      kept: idle ? await this.#keptOf(open).catch(() => ({})) : {},
      // Half written by an agent is no fault yet.
      cannot: idle ? stage.failed : [],
      unmade: idle && begun ? this.#unmade(open, stage.graphics.map(({ name }) => name)) : [],
      ...await this.own.view(project),
      house: open && await this.house.view(project, idle, open.talk.ownRules),
      undo: idle && now > 0 ? steps[now].label : null,
      // The changes that are in the project now, by their time. One that was undone is missing.
      steps: steps.slice(0, now + 1).map(({ at }) => at),
      redo: idle && now >= 0 && now < steps.length - 1 ? steps[now + 1].label : null,
    };
  }

  /** The graphics that are shown, in the order of the show, and how far the show is. */
  async #showOf({ project, talk, stage, begun }, idle) {
    const rundown = await readRundown(project.folder).catch(() => null);
    // While an agent works, what it still makes is a place where that is seen, and what an earlier message only began is an
    // empty one. Without a running order an older one stays.
    const making = idle ? [] : talk.forming;
    const known = this.#withVersions(stage.graphics).filter(({ name }) => idle || !rundown || making.includes(name) || !talk.bare.includes(name));
    const graphics = known.filter(({ name }) => !making.includes(name));
    const tiles = strip(rundown, known, talk.bare, making);
    const left = missing(tiles);
    const cues = graphics.filter(({ elsewhere }) => !elsewhere).map(({ name, title }) => [name, cuesOf(rundown, title)]).filter(([, all]) => all.length);
    return {
      graphics: tiles.filter(({ name, state }) => name && state !== 'making').map(({ name }) => graphics.find((one) => one.name === name)),
      about: {
        tiles,
        // A new one was asked for, and there is no sign of it yet.
        ...(!idle && talk.awaited && !tiles.some(({ state }) => state === 'planned') && { awaited: true }),
        ...(cues.length && { cues: Object.fromEntries(cues) }),
        // While the project is being opened nobody knows yet what is missing.
        ...(rundown && begun && { count: made(tiles), twice: doubles(graphics) }),
        ...(idle && begun && left.length && { rest: makeTheRest(left) }),
      },
    };
  }

  #withVersions(graphics) {
    const sets = this.#versions(graphics);
    if (!sets.size) return graphics;
    // The name of a version as the person gave it, and not one that an agent wrote.
    const steps = this.#open?.history.steps ?? [];
    const given = new Set(steps.slice(0, steps.findIndex(({ now }) => now) + 1).filter(({ by }) => by === 'person').map(({ label }) => label));
    return graphics.map((one) => (sets.has(one.name) ? { ...one, version: { ...sets.get(one.name), ...(given.has(`Name: ${one.title}`) && { named: true }) } } : one));
  }

  /** Between graphics that were made elsewhere nobody chooses here: keeping one gives it another folder. */
  #versions(graphics = this.graphics) {
    const strange = graphics.filter(({ elsewhere }) => elsewhere).map(({ name }) => name);
    return new Map([...versionsOf(graphics.map(({ name }) => name))].filter(([, { all }]) => !all.some((name) => strange.includes(name))));
  }

  /** The graphics by their folders, and what is known of those that were made elsewhere. */
  #knownOf({ project }) { return knownIn(project.folder, project); }
  /** Whether the project has one of those now. */
  #strange(open) { if (!open.project.elsewhere) return false; try { return Object.keys(this.#knownOf(open).elsewhere).length > 0; } catch { return Boolean(open.project.elsewhere); } }

  /** Whether the end of the program would cut an agent off. One that ended with a question waits too, but not here. */
  get cutsOff() { return this.#runs().some(({ work, state }) => work === 'working' || state === 'waiting'); }

  /** Where agents work, or did since the person was there last. `work`: 'working', 'waiting' for an
   *  answer, 'done', 'fault' or 'unchecked' by its check, 'unfinished' when some of the show is missing, or 'failed'. */
  #runs() {
    const alive = [...this.#alive.values()].map((open) => {
      const { project: { id, name }, talk, goes } = open;
      const last = talk.entries.at(-1);
      const busy = this.#busy(open);
      return { id, name, state: busy ? talk.state : 'idle', last, later: goes.size, here: open === this.#open, work: talk.state === 'waiting' ? 'waiting' : open.jobs && (busy || !talk.preparing) ? 'working' : null };
    });
    return [...alive, ...[...this.#ended].filter(([id]) => !this.#alive.has(id)).map(([id, one]) => ({ id, ...one, state: 'idle', here: false }))];
  }

  /** Once for each version of its program. */
  #listLevels(agent, file, version) { return this.#listing[agent.id] = this.#readLevels(agent, file, version); }
  async #readLevels(agent, file, version) {
    this.#ownLevels[agent.id] = this.ownLevel(agent);
    if (this.#listed[agent.id]?.version === version) return;
    const all = await this.levels(agent, file).catch(() => null);
    if (!all) return;
    this.#listed[agent.id] = { version, all };
    this.onChange();
  }

  /** What the person chose at an earlier start. */
  async choicesRead() {
    // `keys` is from an earlier build. A yes there holds while there is a key.
    // Once: later the newest ones are here, and a read could come back with older ones.
    this.#read ??= fs.readFile(this.#choicesFile, 'utf8').then((text) => {
      const { keys = {}, ...said } = JSON.parse(text);
      this.#choices = { ...this.#choices, ...said, pays: { ...Object.fromEntries(Object.entries(keys).filter(([, yes]) => yes).map(([id]) => [id, 'key'])), ...said.pays } };
    }).catch(() => { /* nothing chosen yet */ }).then(async () => {
      const all = await this.projects.list({ removed: true }).catch(() => null);
      this.#left = !all || Object.keys(this.#choices.pays).some((id) => !this.#about(id)) || all.some((project) => this.#formerIn(project));
      // A new conversation takes the number away, so in the end only the chat can tell it.
      if (this.#left) return;
      const chats = await Promise.all(all.map(({ id }) => fs.readFile(this.#chatOf(id), 'utf8').catch(() => '')));
      this.#left = chats.some((chat) => [...chat.matchAll(/"agent":\s*"([^"\\]+)"/g)].some(([, agent]) => !this.#about(agent)));
    });
    await this.#read;
    return this.#choices;
  }

  async findAgents() {
    await this.choicesRead();
    // Two looks can run at the same time, as after a return to the window. For each agent the newest look counts.
    const look = this.#looks += 1;
    const show = () => { this.#agents = this.agents.map(({ id, name }) => this.#newest.get(id)?.one ?? { id, name, version: null, problem: STARTING, note: null, hasKey: false, help: '', starting: true }); };
    // One program that is slow to start does not keep the person from the others: after a while each one shows as
    // soon as it is found.
    let late = false;
    const soon = setTimeout(() => { late = true; show(); this.#takeFound(); }, this.startsWithin);
    await Promise.all(this.agents.map(async (agent) => {
      const { problem, help, get = '', version, file = null, note = null, hasKey = false, starting = false, part = false } = await this.look(agent).catch((error) => ({ problem: error.message, help: '', version: null }));
      if (this.#newest.get(agent.id)?.look > look) return;
      if (!problem) {
        this.#asking.add(agent.id);
        void this.#listLevels(agent, file, version);
        void this.#askSignedIn(agent, file).catch(() => { /* the first message shows it */ }).finally(() => { this.#asking.delete(agent.id); this.onChange(); });
      }
      this.#newest.set(agent.id, { look, one: { id: agent.id, name: agent.name, version, problem, note, hasKey, help, get, starting, part } });
      if (late) { show(); this.#takeFound(); }
    })).finally(() => clearTimeout(soon));
    show();
    // A list from an earlier build does not say what each model is for, so it is asked for again.
    this.#models = await fs.readFile(this.#modelsFile, 'utf8').then((text) => Object.fromEntries(Object.entries(JSON.parse(text)).filter(([, { choices }]) => choices.every(({ about }) => about !== undefined)))).catch(() => ({}));
    this.#takeFound();
  }

  /** The one that works in a project, also while it still starts: no other one takes its place unasked. */
  #agentOf(project) { return this.#agents.find(({ id, problem, starting }) => id === project?.agent && (!problem || starting))?.id ?? null; }

  #chatOf(id) { return path.join(this.projects.data, id, 'conversation.json'); }

  /** Whether what is kept with a project names an agent that Creator does not have. */
  #formerIn({ agent, sessions, models, modelNames }) { return [agent, ...Object.keys({ ...sessions, ...models, ...modelNames })].some((id) => id && !this.#about(id)); }

  /** The agent that a project worked with last. */
  #workedWith({ project, talk }) {
    const own = project.agent ?? talk.entries.findLast((entry) => entry.agent)?.agent;
    if (own) return own;
    const all = Object.keys(project.sessions ?? {});
    return all.find((id) => !this.#about(id)) ?? all[0] ?? null;
  }

  #formerOf(open) {
    const id = this.#workedWith(open);
    return { name: id && !this.#about(id) ? FORMER[id] ?? 'another agent' : null, cut: Boolean(open.talk.unanswered) };
  }

  /** The agent for the next message in a project, or in a new one. Null when the person has to choose. */
  #agentFor(open, otherwise) {
    const own = open && (this.#picked.get(open.project.id) ?? this.#workedWith(open));
    // Its chat alone can tell it.
    if (own && !this.#about(own)) this.#left = true;
    // An update of Creator can need a newer Claude, which the person gets with a press. Until then no other company gets
    // this project's messages without a word.
    this.#lacks = Boolean(own && this.#about(own)?.ownKey && this.#agents.some(({ id, part }) => id === own && part));
    if (this.#lacks) return null;
    if (!this.#left) {
      const id = this.#agentOf(open?.project) ?? otherwise();
      // Another one worked here, and this one bills each message.
      return own && own !== id && this.#about(id)?.ownKey ? null : id;
    }
    const id = own ?? this.#choices.instead;
    return id && this.#about(id) ? id : null;
  }

  /** One that bills each message is never taken without a word, so with no other one there the person chooses it. */
  #mustChoose() { return !this.#agent && (this.#left || (this.#lacks && this.#agents.some(({ problem }) => !problem)) || this.#agents.some(({ id, problem }) => !problem && this.#about(id).ownKey && this.#pays(id))); }

  /** The one that goes on where no project says which. None that bills each message. */
  #goesOn() { return this.#usable(this.#agent) ?? this.#agents.find((agent) => !agent.problem && !this.#about(agent.id).ownKey)?.id ?? null; }

  #takeFound() {
    this.#take(this.#agentFor(this.#open, () => this.#goesOn()));
    this.#takeSignedIn();
    this.onChange();
  }

  /** The agent for the next message, here and in the project that is open now. */
  #take(id) {
    this.#agent = id;
    if (this.#open) this.#open.agent = id;
  }

  async #askSignedIn(agent, file) {
    const signing = this.#signing?.id === agent.id ? this.#signing : null;
    const known = agent.ownKey ? (this.#pays(agent.id) ? 'key' : false) : await this.signedIn?.(agent, file, !signing && this.#pays(agent.id) === 'key') ?? null;
    if (known !== null) this.#knowSignedIn(agent.id, known);
    // Its sign-in was opened here and changed: that is the person's choice.
    if (signing && known === signing.is && ![null, known].includes(await signing.was) && signing === this.#signing) await this.#choose({ pays: { ...this.#choices.pays, [agent.id]: known === 'key' ? 'api_key' : 'account' } });
    // On a plan again: another sign-in that is billed by use needs a new yes.
    else if (known === true && !['account', 'key', undefined].includes(this.#pays(agent.id))) await this.#choose({ pays: { ...this.#choices.pays, [agent.id]: undefined } });
    return known;
  }

  /** The person was away from the window, perhaps to sign in. */
  async askAgain() {
    await Promise.all(this.#agents.filter(({ id, problem }) => !problem && (this.#signedIn[id] !== true || this.#signing?.id === id)).map(async ({ id }) => {
      const agent = this.#about(id);
      const { file = null } = await this.look(agent).catch(() => ({}));
      await this.#askSignedIn(agent, file);
    }));
  }

  /** One project found out whether an agent has its auto mode, and that holds for every other one. */
  #learnAuto({ talk, agent }) {
    const has = talk.hasAuto(agent);
    const was = this.#choices.noAuto[agent];
    const now = has === false ? this.#agents.find(({ id }) => id === agent)?.version ?? '' : undefined;
    if (has !== null && was !== now) void this.#choose({ noAuto: { ...this.#choices.noAuto, [agent]: now } }).catch(() => { /* found out again next time */ });
  }

  #knowSignedIn(id, known) {
    if (this.#signedIn[id] === known) return;
    this.#signedIn[id] = known;
    this.#takeSignedIn();
    this.onChange();
  }

  /** Nobody is signed in to the chosen agent, so the one that somebody is signed in to is meant. What a person
   *  chose for a project stays, and so does what a project worked with, or is about to.
   *  @param {string} [just] the one whose sign-in was opened last, when its program does not say what came of it */
  #takeSignedIn(just) {
    const { project, talk, jobs, sending } = this.#open ?? {};
    if (this.#left || this.#signedIn[this.#agent] !== false || !['account', undefined].includes(this.#pays(this.#agent)) || project?.agent || talk?.entries.length || jobs || sending) return;
    const other = just ?? this.#agents.find((one) => !one.problem && this.#signedIn[one.id] && !this.#about(one.id).ownKey)?.id;
    if (other) this.#take(other);
  }

  get #choicesFile() { return path.join(this.data, 'choices.json'); }

  async #choose(change) {
    this.#choices = { ...this.#choices, ...change };
    this.onChange();
    // One after the other: of two choices in the same instant the older one could be the last on the disk.
    const kept = this.#keeping.then(() => this.#writeChoices());
    this.#keeping = kept.catch(() => { /* told to the one who chose */ });
    await kept;
  }

  async #writeChoices() {
    this.#unchosen = true;
    await writeWhole(this.#choicesFile, JSON.stringify(this.#choices));
    this.#unchosen = false;
  }

  /** Whether agents review their own steps in this project: its own choice, or the one for all. Not beside a
   *  graphic that was made elsewhere: what its files say could reach an agent as if it was asked for. */
  #autoOf(open) { return !(open && this.#strange(open)) && (open?.project.auto ?? this.#choices.auto); }

  /** A project with a choice of its own changes only that. Otherwise it is the choice for all: an agent that
   *  works in another project asks at once when that is chosen, and hears of the other choice with its next
   *  message. */
  async setAuto(auto) {
    const here = this.#open;
    if (here && this.#strange(here)) return;
    const own = here?.project.auto !== undefined;
    if (own) await this.rememberFor(here.project.id, { auto });
    else await this.#choose({ auto });
    const those = own ? [here] : [...this.#alive.values()].filter((open) => open.project.auto === undefined && (!auto || open === here));
    await Promise.all(those.map(({ talk }) => talk.useAuto(auto)));
    this.onChange();
  }

  /** Whether small messages come, or sounds, when an agent is done or waits, and whether the canvas moves while it works. */
  async setNews(what, on) { if (['messages', 'sounds', 'building', 'updates'].includes(what)) await this.#choose({ [what]: on }); }

  async setPlace(place) { await this.#choose({ place }); }

  /** A new graphic gets another drawing than the one before it, in whatever project that was. */
  #nextLook(open) {
    open.look = LOOKS[(LOOKS.indexOf(this.#choices.look) + 1) % LOOKS.length];
    void this.#choose({ look: open.look }).catch(() => { /* the same one again after a restart */ });
  }

  /** How the microphone writes: 'here' with Creator's own engine, 'computer' with the dictation of the computer. */
  get dictates() { return this.#choices.dictates; }
  async setDictates(how) { await this.#choose({ dictates: how }); }

  /** What the person chose for an agent. The key on this computer counts only while it is there. */
  #pays(id) {
    if (this.#about(id)?.ownKey) return this.keyed?.key.mark ? `own ${this.keyed.key.mark}` : undefined;
    const pays = this.#choices.pays[id];
    return pays === 'key' && !this.#agents.find((one) => one.id === id)?.hasKey ? undefined : pays;
  }

  /** Whether an agent uses the key in this computer's settings. Only ever the person's choice. */
  async setKey(id, key) {
    const agent = this.#about(id);
    if (!agent) return;
    // This is newer than a sign-in that is still open, and than what was known.
    if (this.#signing?.id === id) this.#signing = null;
    delete this.#signedIn[id];
    await this.#choose({ pays: { ...this.#choices.pays, [id]: key ? 'key' : 'account' } });
    this.#restart();
    const { file = null } = await this.look(agent).catch(() => ({}));
    await this.#askSignedIn(agent, file);
  }

  /** What one message to an agent may cost that is paid by the person's own key, in US dollars. */
  get #limit() { return LIMITS.includes(this.#choices.limit) ? this.#choices.limit : LIMITS[1]; }
  async setLimit(dollars) { if (LIMITS.includes(dollars)) await this.#choose({ limit: dollars }); }

  /** What the person has to know once for each key, before it pays for the first message. */
  #bills() {
    const { mark } = this.keyed.key;
    return this.#choices.billed === mark ? null : { text: BILLED, yes: 'Use my key', accept: () => this.#choose({ billed: mark }) };
  }

  /** @returns {Promise<string|null>} what the person should know about it, or null */
  async saveKey(text) {
    const { key } = this.keyed;
    const [was, mark] = [key.secret, key.mark];
    const unsure = await key.save(text);
    if (mark !== key.mark) await this.#keyGone(was);
    // With no other one here, this press says who is meant.
    const own = this.agents.find(({ ownKey }) => ownKey)?.id;
    if (!this.#agent && !this.#left && this.#usable(own)) this.#take(own);
    return unsure;
  }

  /** What works with it stops at once. */
  async removeKey() {
    const { key } = this.keyed;
    const was = key.secret;
    try { key.remove(); } finally { await this.#keyGone(was); }
  }

  async #keyGone(was) {
    const those = this.agents.filter(({ ownKey }) => ownKey);
    for (const { id } of those) this.#knowSignedIn(id, this.#pays(id) ? 'key' : false);
    await Promise.all([...this.#alive.values()].flatMap(({ talk }) => those.map(({ id }) => talk.cutOff(id))));
    void wipeForGood(this.keyed.folder, was);
    this.onChange();
  }

  /** Gets the program of such an agent. */
  async getProgram() {
    if (this.#getting !== null) return;
    this.#getting = 0;
    this.onChange();
    try {
      await this.keyed.get({ onProgress: (part) => {
        const now = Math.floor(part * 100) / 100;
        if (now === this.#getting) return;
        this.#getting = now;
        this.onChange();
      } });
    } finally {
      this.#getting = null;
      this.onChange();
    }
    await this.findAgents();
  }

  #restart() { for (const { talk } of this.#alive.values()) talk.restart(); }

  #isOwnService(agent, model = '') { return Boolean(agent.ownService?.models.test(model)); }
  #agreeToService(project, agent) { return this.rememberFor(project.id, { agreed: [...project.agreed ?? [], `${agent.id} service`].slice(-20) }); }

  /** What the project's folder would start with this agent, when the person did not agree to it yet. */
  #brought(project, agent) {
    const own = [
      agent.readsFolder && { ...brought(project.folder, agent.readsFolder), what: `settings for ${agent.name}. They can run programs on this computer as soon as it starts` },
      agent.usesGit && { ...broughtForGit(project.folder), what: `settings for Git. They can run programs on this computer when ${agent.name} looks at the folder` },
    ].filter((one) => one?.mark && !project.agreed?.includes(one.mark));
    if (!own.length) return null;
    return {
      text: own.map(({ files, what }) => {
        const named = files.slice(0, 5).map((file) => path.relative(project.folder, file)).join('\n');
        return `This folder brings its own ${what}. Go on only when you know who made them.\n${named}${files.length > 5 ? `\nand ${files.length - 5} more` : ''}`;
      }).join('\n\n'),
      accept: () => this.rememberFor(project.id, { agreed: [...project.agreed ?? [], ...own.map(({ mark }) => mark)].slice(-20) }),
    };
  }

  /** The links that lead out of the project's folder, when this agent would read through them and the person did not agree yet. */
  #links(project, agent) {
    const { files, mark } = (agent.followsLinks && linksOut(project.folder)) || {};
    if (!mark || project.agreed?.includes(mark)) return null;
    return {
      text: `This folder has links to places outside it. ${agent.name} may read what is there without asking you. Go on only when you know who made them.\n${files.slice(0, 5).join('\n')}${files.length > 5 ? `\nand ${files.length - 5} more` : ''}`,
      accept: () => this.rememberFor(project.id, { agreed: [...project.agreed ?? [], mark].slice(-20) }),
    };
  }

  get #modelsFile() { return path.join(this.data, 'models.json'); }

  /** The model for this project's next message, or undefined when the agent decides. */
  #model(open = this.#open, agent = this.#agent) {
    return this.#sameModel(agent, open?.project.models?.[agent], open?.project.modelNames?.[agent]) ?? firstModel(this.#models[agent]);
  }

  /** A model in the list that the agent offers now. The row "Default" keeps its value when it begins to lead to
   *  another model, so the name counts first. */
  #sameModel(agent, value, name) {
    const { choices = [] } = this.#models[agent] ?? {};
    return (choices.find((one) => one.value === value && one.name === name) ?? choices.find((one) => name && one.name === name) ?? choices.find((one) => one.value === value))?.value;
  }

  /** The models as the window lists them: which one is suggested, which one the agent takes by itself, and which have a
   *  newer one of their kind. */
  #ranked(id) {
    const models = this.#models[id];
    const suggested = suggestedOne(this.#about(id), models.choices);
    const older = olderOnes(models.choices);
    return models.choices.map((one) => ({
      ...one,
      ...(one.value === suggested ? { usual: 'suggested' } : one.value === models.own && one.value === firstModel(models) && !one.usual && { usual: 'default' }),
      ...(older.has(one.value) && { old: true }),
    }));
  }

  #nameOf(agent, value) { return this.#models[agent]?.choices.find((one) => one.value === value)?.name; }

  /** The model that the window shows, written down as one that was picked. Null when one stands there already: it can be
   *  offered again later, as after a change between an account and a key, and only the person changes it. */
  #settled(project, agent) {
    const model = this.#model({ project }, agent);
    return model && !project.modelNames?.[agent] ? { models: { ...project.models, [agent]: model }, modelNames: { ...project.modelNames, [agent]: this.#nameOf(agent, model) } } : null;
  }

  /** From its first message on, a project stays with the model that the button showed. The agent's own default can
   *  change at any time, by its settings or for another project. */
  async #stayWith(open, agent) {
    const { project } = open;
    const settled = this.#settled(project, agent.id);
    if (settled) await this.rememberFor(project.id, settled).catch(() => { /* the same again with the next message */ });
  }

  /** The model for a message, and a word to the person when it is not the one that the project had. */
  #modelToSend(open, agent, project = open.project) {
    const model = this.#model({ project }, agent.id);
    const [was, name] = [project.modelNames?.[agent.id], this.#nameOf(agent.id, model)];
    if (was && name && was !== name) {
      open.notice = `${agent.name} does not offer ${was} now. It goes on with ${name} until you choose another model.`;
      this.onChange();
    }
    return model;
  }

  /** The levels that a model has: as the running agent told, or else as its program lists them. Null when nobody told. */
  #levelsOf(agent, model) {
    const heard = this.#models[agent]?.levels?.[model];
    return heard ?? this.#listed[agent]?.all?.[model]?.choices.map((value) => ({ value, name: levelName(value) })) ?? null;
  }

  /** What Creator sets when nobody chose a level here: the one that the person set for the agent's own program, or else the
   *  one that this model begins with. Undefined when that cannot be told, and then nothing is set. */
  #levelFrom(agent, model) {
    const own = this.#ownLevels[agent.id];
    const offered = this.#levelsOf(agent.id, model)?.map(({ value }) => value) ?? [];
    return own === undefined ? undefined : [own, this.#suggested(agent, model), this.#listed[agent.id]?.all?.[model]?.usual].find((one) => one && offered.includes(one));
  }

  /** Creator's own suggestion, only for a person who set no level for the agent. */
  #suggested(agent, model) { return this.#ownLevels[agent.id] === null ? this.#beginsWith(agent, model) : undefined; }
  #beginsWith(agent, model) { return isOne(agent.begins?.models, { value: model, name: this.#nameOf(agent.id, model) }) ? agent.begins.level : undefined; }

  /** The model and level of the last message that this agent finished in the project. */
  #usedLast({ talk }, agent) { return talk.entries.findLast((one) => one.used && one.agent === agent.id)?.used; }

  /** For `Conversation.send`: what the person chose for the model. Otherwise nothing is touched, except after a change of
   *  the model by Creator: the level of the model before would stay. */
  #levelToSend(open, agent, project = open.project) {
    this.#ownLevels[agent.id] = this.ownLevel(agent);
    return ({ model, levels, moved, begins }) => {
      const chosen = project.levels?.[agent.id]?.[model];
      const offered = levels.choices.some(({ value }) => value === chosen);
      if (offered) return chosen;
      if (chosen) {
        open.notice = `${agent.name} does not offer the level “${levelName(chosen)}” for this model now. It goes on with “${levelName(levels.value)}” until you choose another one.`;
        this.onChange();
        return undefined;
      }
      // A program can come back with another model than its conversation had.
      const last = this.#usedLast(open, agent);
      if (moved && !begins && last?.model === model && levels.choices.some(({ value }) => value === last.level)) return last.level;
      return moved || (begins && this.#suggested(agent, model)) ? this.#levelFrom(agent, model) : undefined;
    };
  }

  #reasoning(open) {
    const agent = this.#about();
    const model = agent && this.#model(open, agent.id);
    if (!model) return null;
    const { project, talk } = open;
    const all = this.#levelsOf(agent.id, model);
    const offered = (value) => (!all || all.some((one) => one.value === value) ? value : null);
    const running = talk.uses(agent.id);
    const used = running || this.#usedLast(open, agent);
    const chosen = project.levels?.[agent.id]?.[model];
    const own = this.#ownLevels[agent.id];
    const past = used?.model === model ? used.level : null;
    let value;
    if (offered(chosen) && !(running && talk.untaken === chosen)) value = chosen;
    // Its conversation of an earlier build goes on at a level that nobody knows before it runs.
    else if (running || project.sessions?.[agent.id]) value = past ?? (used && this.#levelFrom(agent, model));
    // A new conversation. One that the person chose or set and that this model does not have leaves it to the agent.
    else if (!chosen) value = own === undefined ? past : own && !offered(own) ? null : this.#levelFrom(agent, model);
    // The program's word for its own level, which is none in the list.
    if (value === 'default' && !offered(value)) value = null;
    value ??= null;
    const usual = this.#listed[agent.id]?.all?.[model]?.usual;
    return {
      value, name: value && (all?.find((one) => one.value === value)?.name ?? levelName(value)),
      // These two can go on by themselves for long, and take much more of a plan. Who set one for the agent keeps it.
      choices: all?.filter((one) => !['ultra', 'persistent'].includes(one.value) || one.value === value).map((one) => ({ ...one, ...(one.value === usual && { usual: true }), ...(one.value === this.#beginsWith(agent, model) && { begins: true }) })) ?? null,
    };
  }

  /** @param {string} value one of `reasoning.choices` of the view */
  async pickLevel(value) {
    const { project } = this.#need();
    const [agent, model] = [this.#agent, this.#model()];
    if (!this.#levelsOf(agent, model)?.some((one) => one.value === value)) return;
    const more = (levels) => ({ ...levels, [agent]: { ...levels?.[agent], [model]: value } });
    await this.remember({ levels: more(project.levels) });
    // New projects begin with it.
    await this.#choose({ levels: more(this.#choices.levels) });
  }

  #hearLevels(agent, { models, levels }) {
    const known = this.#models[agent];
    const now = levels?.choices ?? [];
    if (!known || !models || isDeepStrictEqual(known.levels?.[models.value], now)) return;
    this.#models = { ...this.#models, [agent]: { ...known, levels: { ...known.levels, [models.value]: now } } };
    this.onChange();
    void writeWhole(this.#modelsFile, JSON.stringify(this.#models)).catch(() => { /* asked again next time */ });
  }

  async #hearModels(agent, { value, choices }, fresh) {
    this.#models = { ...this.#models, [agent]: { ...this.#models[agent], choices, own: fresh ? value : this.#models[agent]?.own } };
    this.onChange();
    await writeWhole(this.#modelsFile, JSON.stringify(this.#models)).catch(() => { /* asked again next time */ });
  }

  /** The edited graphics that still need their check, also when Creator is closed before it. */
  #keepOwed({ project, owed }) { return this.rememberFor(project.id, { unchecked: [...owed] }); }

  /** A name for each graphic as its files are now. What the check writes again by itself does not count. */
  async #marksOf(open) {
    const { history, stage, marks } = open;
    const names = stage.graphics.map(({ name }) => name);
    const of = `${history.now} ${names.join('/')}`;
    if (marks?.of === of) return marks.all;
    const known = this.#knownOf(open);
    const files = [...await history.files()].filter(([name]) => counts(name, known) && name !== RUNDOWN && !name.startsWith(`${FOLDER}/`)).sort(([a], [b]) => (a < b ? -1 : 1));
    const all = {};
    for (const graphic of names) {
      const own = files.filter(([name]) => (graphic === '.' ? !names.some((one) => one !== '.' && name.startsWith(`${one}/`)) : name.startsWith(`${graphic}/`)));
      const mark = createHash('sha256').update(graphic);
      for (const [name, { hash, link }] of own) mark.update(`\0${name}\0${hash ?? link}`);
      all[graphic] = mark.digest('hex').slice(0, 24);
    }
    open.marks = { of, all };
    return all;
  }

  /** How it stands with the check of each graphic: 'passed', 'fault', 'owed', or why it could not run, as in
   *  WHY of src/check.mjs. One whose files were never checked is not named. */
  async #checksOf(open) {
    const marks = await this.#marksOf(open);
    const known = new Map(open.project.checked);
    return Object.fromEntries(Object.entries(marks).map(([name, mark]) => [name, open.owed.has(name) ? open.why.get(name) ?? 'owed' : known.get(mark)]).filter(([, how]) => how));
  }

  /** The graphics that were checked without noacg.studio, each with the date of the page that did it. */
  async #keptOf(open) {
    const known = new Map((open.project.checked ?? []).map(([mark, , made]) => [mark, made]));
    return Object.fromEntries(Object.entries(await this.#marksOf(open)).map(([name, mark]) => [name, !open.owed.has(name) && known.get(mark)]).filter(([, made]) => made));
  }

  /** Keeps what checks found, with the files that they looked at. */
  async #found(open, results) {
    for (const { graphic, away } of results) if (away) open.why.set(graphic, away); else open.why.delete(graphic);
    const marks = await this.#marksOf(open);
    const news = results.filter(({ graphic, away }) => !away && marks[graphic]).map(({ graphic, ok, kept }) => [marks[graphic], ok ? 'passed' : 'fault', ...(kept ? [kept] : [])]);
    if (news.length) await this.rememberFor(open.project.id, { checked: [...new Map([...open.project.checked ?? [], ...news].map((one) => [one[0], one])).values()].slice(-CHECKS) });
  }

  /** A name for each graphic as its files are now, for `keepChecks`. */
  marks() { return this.#marksOf(this.#need()); }
  /** Keeps what a check outside the workbench found, for the graphics whose files are still the ones it looked at.
   *  @param {{ graphic: string, ok: boolean }[]} results
   *  @param {Record<string, string>} looked what `marks` said of them then */
  async keepChecks(results, looked) {
    const open = this.#need();
    const now = await this.#marksOf(open);
    const same = results.filter(({ graphic }) => now[graphic] && now[graphic] === looked[graphic]);
    if (!same.length) return;
    for (const { graphic } of same) open.owed.delete(graphic);
    await this.#keepOwed(open);
    await this.#found(open, same);
    this.onChange();
  }

  /** What Creator knows of the chosen agent, or of another one. */
  #about(id = this.#agent) { return this.agents.find((one) => one.id === id); }

  #usable(id) { return this.#agents.find((agent) => agent.id === id && !agent.problem)?.id ?? null; }

  async create(name) { return this.open((await this.projects.create(name)).id); }
  async adopt(folder) {
    return this.own.during(`Opening ${path.basename(folder)}`, async () => this.open((await this.projects.adopt(folder)).id));
  }

  /** Projects are opened and closed one after another: two at once would write one undo history. */
  #through(work) {
    const done = this.#door.then(work);
    this.#door = done.catch(() => {});
    return done;
  }

  open(id) { return this.#through(() => (this.#open?.project.id === id ? null : this.#enter(id))); }
  /** Back to the list. An agent that works goes on. */
  close() { return this.#through(() => this.#leave()); }
  /** Ends everything, before the window closes. What agents changed is kept. It can be asked again: what the disk did
   *  not take is tried once more then.
   *  @returns {Promise<boolean>} whether everything is on the disk */
  async end() {
    await this.#writeDrafts();
    await this.#through(async () => {
      await Promise.all([...this.#alive.values()].map((open) => this.#finish(open)));
      this.#leaveOwn();
      await this.own.photoshop.settled();
    });
    for (const [id, talk] of this.#unkept) if (await talk.keep()) this.#unkept.delete(id);
    await this.#keeping;
    if (this.#unchosen) await this.#writeChoices().catch(() => { /* it stays unchosen */ });
    // The page can have said something meanwhile.
    return await this.#writeDrafts() && !this.#unkept.size && !this.#unchosen;
  }

  async #enter(id) {
    await this.choicesRead();
    await this.#leave();
    this.#ended.delete(id);
    if (this.#alive.has(id)) {
      this.#show(this.#alive.get(id));
      await this.projects.update(id, { opened: new Date().toISOString() });
      return;
    }
    // What was typed right before it was closed is on the disk first.
    await this.#writeDrafts();
    const { project, history } = await this.projects.open(id);
    // What is known here is newer than the disk, where the last write may have failed.
    if (!this.#typed.has(id)) this.#typed.set(id, typedOf(project[REMEMBERED.typed]));
    const { draft } = this.#drafts.get(id) ?? {};
    if (draft !== undefined) project.draft = draft;
    if (this.#owing.has(id)) {
      project.later = this.#owing.get(id).later;
      this.#owing.set(id, project);
    }
    const unkept = this.#unkept.get(id);
    this.#unkept.delete(id);
    const open = { project, opened: randomUUID(), words: wordsOf(project[REMEMBERED.words]), boxes: boxesOf(project[REMEMBERED.boxes]), put: new Map(), goes: new Set(), coming: 0, renewing: null, going: null, stops: 0, history, begun: false, sending: false, jobs: 0, leaving: false, agent: null, notice: this.#unsaved(id), owed: new Set(), why: new Map(), marks: null, line: Promise.resolve(), delivery: Promise.resolve(), taken: Promise.resolve(), check: null, looking: null };
    const look = () => this.#follow(open, true).catch(() => { /* the next change looks again */ });
    // An answer comes word by word, and each look reads the whole project.
    const changed = () => {
      this.#learnAuto(open);
      this.onChange();
      open.looking ??= setTimeout(() => { open.looking = null; void look(); }, LOOK_AFTER);
    };
    open.stage = this.stage({ project: project.folder, onChange: this.onChange, onLost: changed });
    open.talk = new Conversation({
      project: project.folder,
      history,
      file: this.#chatOf(id),
      unkept: unkept?.entries,
      connect: (options) => this.connect({ ...options, project: project.folder, pays: this.#pays(options.agent.id), ...(options.agent.ownKey && { own: this.keyed }) }),
      brought: (agent) => this.#brought(project, agent),
      links: (agent) => this.#links(project, agent),
      serves: (agent, model) => (this.#isOwnService(agent, model) && !project.agreed?.includes(`${agent.id} service`) ? { accept: () => this.#agreeToService(project, agent) } : null),
      undecided: ({ id }) => {
        const { hasKey = false } = this.#agents.find((one) => one.id === id) ?? {};
        // Nothing goes over to the account by itself either.
        return !hasKey && this.#choices.pays[id] === 'key' ? 'gone' : hasKey && !this.#pays(id);
      },
      pays: ({ id }) => this.#pays(id),
      bills: () => this.#bills(),
      limit: () => this.#limit,
      costs: project.costs,
      onCost: (costs) => void this.rememberFor(id, { costs }).catch(() => { /* kept with the next message */ }),
      choose: async ({ id }, pays) => { if (this.#signing?.id === id) this.#signing = null; if (pays !== 'account') this.#knowSignedIn(id, 'key'); await this.#choose({ pays: { ...this.#choices.pays, [id]: pays } }); },
      validate: (_folder, graphic) => this.#check(open, graphic),
      known: () => this.#knownOf(open),
      picture: async (name) => { await this.#follow(open); const about = open.stage.graphics.find((one) => one.name === name); return about ? this.picture(about) : null; },
      look: () => this.#follow(open),
      bare: project[REMEMBERED.bare],
      byHand: project[REMEMBERED.byHand],
      keepBare: (names, byHand) => this.rememberFor(id, { [REMEMBERED.bare]: names, [REMEMBERED.byHand]: byHand }),
      house: () => this.house.of(project),
      titles: () => Object.fromEntries(open.stage.graphics.map(({ name, title }) => [name, title])),
      shrink: this.shrink,
      apart: (before) => this.#newOnes(open, before),
      sessions: project.sessions,
      onModels: (...heard) => void this.#hearModels(...heard),
      onLevels: (...heard) => this.#hearLevels(...heard),
      remember: (sessions) => this.rememberFor(id, { sessions }),
      onChange: changed,
    });
    this.#alive.set(id, open);
    // Creator ended before a new chat was marked, or before a message that the chat has was taken off the list.
    if (project.newChat) await open.talk.renewed(project.newChat).catch(() => { /* kept with the next change */ });
    if (await open.talk.keep()) await this.#shed(open);
    // A project in which nothing was asked yet begins with the levels that were chosen last.
    if (!open.talk.entries.length && !project.levels && this.#choices.levels) await this.rememberFor(id, { levels: this.#choices.levels }).catch(() => {});
    this.#show(open);
    if (history.noticed) this.#say('Files of this project were changed outside Creator. Undo takes that back.');
    await this.#follow(open).finally(() => { open.begun = true; });
    // Creator was closed before these were checked.
    open.owed = new Set([...project.unchecked ?? [], ...open.talk.interrupted].filter((name) => this.graphics.some((one) => one.name === name)));
    if (open.owed.size) this.#planCheck(open);
    this.onChange();
  }

  #show(open) {
    this.#open = open;
    this.own.enter(open.project.id);
    // The project before this one can have had none.
    const none = !this.#agent;
    this.#take(this.#agentFor(open, () => this.#agent ?? this.#goesOn()));
    if (none) this.#takeSignedIn();
    this.onChange();
  }

  #leaveOwn() {
    if (this.#open) this.own.leave(this.#open.project.id);
    this.#open = null;
    this.#lacks = false;
    if (!this.#agent && !this.#left) {
      this.#take(this.#goesOn());
      this.#takeSignedIn();
    }
    this.#notice = null;
    this.onChange();
  }

  async #leave() {
    const open = this.#open;
    if (!open) return;
    this.#stopCheck(open);
    if (!open.jobs) await this.#finish(open);
    this.#leaveOwn();
    await this.#writeDrafts();
  }

  async #finish(open) {
    open.leaving = true;
    clearTimeout(open.looking);
    this.#stopCheck(open);
    await open.line;
    await open.talk.close();
    // A message that was on its way is kept instead of sent, and that is written before the end. One can follow another.
    for (let last; last !== open.arriving;) { last = open.arriving; await last; }
    await open.delivery;
    await open.stage.close();
    this.#alive.delete(open.project.id);
    if (await open.talk.keep()) await this.#shed(open);
    else this.#unkept.set(open.project.id, open.talk);
  }

  /** Work with the agent. A project that nobody looks at is let go when the last of it is done. */
  async #job(open, work) {
    open.jobs += 1;
    try { return await work(); } finally {
      open.jobs -= 1;
      this.onChange();
      if (this.#open !== open && !open.jobs) void this.#through(async () => {
        if (this.#open === open || open.jobs || open.leaving) return;
        const { project: { id, name }, talk } = open;
        const last = talk.entries.at(-1);
        this.#ended.set(id, { name, last, later: open.goes.size, work: waitsIn(last) ? 'waiting' : ({ stopped: null, end_turn: cameOf(last ?? {}), refused: 'done' })[last?.end] ?? (last?.type === 'done' || last?.type === 'trouble' ? 'failed' : null) });
        await this.#finish(open);
        this.onChange();
      }).catch(() => {});
    }
  }

  async pickAgent(id) {
    if (!this.#agents.some((agent) => agent.id === id && !agent.problem)) return;
    const open = this.#open;
    // Signed in to it meanwhile, or not: this is the person's word, and counts also when it cannot be written.
    // In a project where nothing was asked yet it is the answer for new ones, and the last one counts.
    const anew = this.#left && open && !open.talk.entries.some(({ type }) => type === 'person') && !Object.keys(open.project.sessions ?? {}).length && !this.#formerIn(open.project);
    if (this.#left && open) this.#picked.set(open.project.id, id);
    this.#take(id);
    const kept = await Promise.allSettled([open && this.remember({ agent: id }), anew && this.#choose({ instead: id })]);
    this.onChange();
    const wrong = kept.find(({ reason }) => reason);
    if (wrong) throw wrong.reason;
  }

  async pickModel(value) {
    const { project } = this.#need();
    await this.remember({ models: { ...project.models, [this.#agent]: value }, modelNames: { ...project.modelNames, [this.#agent]: this.#nameOf(this.#agent, value) } });
    if (this.#isOwnService(this.#about(), value)) await this.#agreeToService(project, this.#about());
    this.onChange();
    // Its levels are known only from the model itself, where the program does not list them.
    await this.askModels();
  }

  /** Asks the chosen agent which models it offers, or how long the chosen one can think, when it never told. */
  async askModels() {
    const open = this.#need();
    const agent = this.#about();
    if (!agent || !this.#usable(agent.id) || (this.#models[agent.id] && this.#levelsOf(agent.id, this.#model())) || open.talk.state !== 'idle' || open.sending) return;
    let waited = false;
    await this.#job(open, async () => {
      await open.talk.prepare(agent, this.#autoOf(open), { model: () => this.#model(open, agent.id), level: this.#levelToSend(open, agent), listed: Promise.all(Object.values(this.#listing)) });
      waited = open.goes.size > 0;
      await this.#sendLater(open);
    });
    // Another one was chosen while this one started. A message that waited has started it already.
    if (this.#open === open && !open.leaving && !open.talk.stopped && !waited && this.#agent !== agent.id) await this.askModels();
  }

  /** All agents start fresh in this project. What was asked and not finished waits then until the person sends it. */
  async newChat() {
    const open = this.#need();
    this.#mustKnow(this.#agent);
    if (!this.#mayRenew(open)) throw new Error('A new chat can begin when the work is finished.');
    await this.#job(open, () => open.talk.renew((mark, cut) => {
      // Another message must not write the list meanwhile.
      const kept = this.#carry(open, mark, cut);
      open.renewing = kept.catch(() => {});
      return kept;
    }));
  }

  #mayRenew(open) { return !this.#busy(open) && !open.goes.size && !open.coming; }

  async #carry(open, mark, cut) {
    const { project } = open;
    const held = await Promise.all(cut.map(async ({ entry: { text, points = [], versions, fresh, like, base, on, given, brought }, said }) => ({ id: randomUUID(), text, points, ...(versions && { versions }), ...(fresh && { fresh }), ...(like && { like }), ...(base && { base }), ...(on && { on }), material: await this.own.again(project, { given, brought }), again: { said } })));
    // In one write, before the chat is changed. `newChat` finishes the rest after a power cut.
    await this.rememberFor(project.id, { later: [...held, ...this.#waits(open)], sessions: {}, newChat: mark });
    this.own.freed(project, held.filter((_, i) => !cut[i].began).map(({ material }) => material));
  }

  /** @param {number} [way] which of the agent's `ways`
   *  @returns {Promise<{ known: boolean|'key'|null }|undefined>} what its program says afterwards, null when it does not say */
  async signInTo(id = this.#agent, way = 0) {
    const agent = this.#about(id);
    if (!agent) return;
    const { file = null } = await this.look(agent).catch(() => ({}));
    const signing = { id: agent.id, is: agent.ways?.[way]?.is ?? true, was: Promise.resolve(this.signedIn?.(agent, file, false)).catch(() => null) };
    this.#signing = signing;
    try {
      await this.signIn(agent, { way });
      this.#restart();
      const known = await this.#askSignedIn(agent, file);
      if (known === null) this.#takeSignedIn(agent.id);
      return { known };
    } finally {
      if (this.#signing === signing) this.#signing = null;
      // Nothing changed, and the key on this computer still pays.
      if (this.#pays(agent.id) === 'key') await this.#askSignedIn(agent, file).catch(() => {});
    }
  }

  async renameProject(id, name) {
    if (!name.trim()) return;
    await this.rememberFor(id, { name: name.trim() });
    this.onChange();
  }

  async removeProject(id) {
    await this.#through(() => (this.#alive.has(id) ? this.#finish(this.#alive.get(id)) : null));
    this.#ended.delete(id);
    await this.projects.remove(id);
    this.onChange();
  }

  /** Keeps something with the open project. */
  remember(change) { return this.rememberFor(this.#need().project.id, change); }
  async rememberFor(id, change) {
    const project = this.#alive.get(id)?.project ?? {};
    // Its list waits for the disk. Until this is written, the next write could take the changed list along.
    const owed = this.#owing.get(id);
    const was = Object.fromEntries(Object.keys(change).map((key) => [key, project[key]]));
    Object.assign(project, change);
    try { return await this.projects.update(id, change); } catch (error) {
      // Not kept, as on a full disk. A message that waits must not be lost by that.
      for (const key of Object.keys(change)) if (project[key] === change[key]) project[key] = was[key];
      if (owed && change.later) this.#owing.set(id, owed);
      throw error;
    }
  }

  /** @param {{ look?: string, motion?: string }} change kept with the project, for the messages after it */
  async setStyle(change) {
    await this.remember({ style: styleFrom({ ...this.#need().project.style, ...change }) });
    this.onChange();
  }

  /** Nothing goes to an agent that nobody chose, or that Creator does not have any more. */
  #mustKnow(agent, versions) {
    if (!this.#about(agent) && this.#mustChoose()) throw new Error('Choose an agent first.');
    const gone = Array.isArray(versions) && versions.find((one) => !this.#about(one.agent));
    if (gone) throw new Error(FORMER[gone.agent] ? `One version was for ${FORMER[gone.agent]}, which Creator does not work with. Take the message back and choose again.` : 'One of the agents cannot be used yet.');
  }

  #mustWork({ agent }, versions) {
    this.#mustKnow(agent, versions);
    if (this.#usable(agent)) return;
    const one = this.#agents.find(({ id }) => id === agent);
    throw new Error(!one?.starting ? this.#left && one ? `${one.name} cannot be used now. ${one.problem}.` : 'No agent can be used yet.' : one.problem === STARTING ? `${one.name} is still starting. Send it again in a moment, or choose another agent.` : `${one.name} did not start in time. Press “Look again” in the settings, or choose another agent.`);
  }

  /** Sends a message. While the agent works it waits, and goes out when the agent is done.
   *  @param {{ graphic: string, selector: string, text: string }[]} points what the person points at
   *  @param {boolean|{ agent: string, model?: string }[]} versions three versions to choose from, and who makes each when that was chosen
   *  @param {{ fresh?: boolean, like?: string | null, on?: string | null, again?: string | null }} [canvas] whether it is for a new graphic, whose look that takes over, or which one
   *   is on the picture, and the entry of the message that is tried again with it
   *  @param {string} [project] the one it was written in
   *  @returns {Promise<false | void>} false when it did not go */
  async send(text, points = [], versions = false, { fresh = false, like = null, on = null, again = null } = {}, project = this.project?.id) {
    const open = this.#need();
    if (open.project.id !== project) throw new Error('This message was written in another project. It is still there.');
    this.#mustWork(open, versions);
    if (!text.trim()) return;
    const { stops } = open;
    if (!existsSync(open.project.folder)) throw new Error(`The folder of "${open.project.name}" is not there any more: ${open.project.folder}. Put it back, or go to all projects and say where it is now.`);
    const away = Array.isArray(versions) && versions.find((one) => !this.#usable(one.agent));
    if (away) throw new Error(`${this.#about(away.agent)?.name ?? 'One of the agents'} cannot be used yet.`);
    // Until it is with the agent, or kept, the project does not end.
    const { promise, resolve: arrived } = Promise.withResolvers();
    open.arriving = Promise.all([open.arriving, promise]);
    open.coming += 1;
    void promise.then(() => { open.coming -= 1; });
    try {
      await open.renewing;
      return await this.#bring(open, { text, points, versions, fresh, like, on, stops, again: again && open.talk.entries.find(({ id }) => id === again)?.again }, arrived);
    } finally { arrived(); }
  }

  async #bring(open, { text, points, versions, fresh, like, base, retry, brought, on, stops, again }, arrived) {
    // The list of a whole show waits for an answer, and this is it.
    const { listed } = open.talk;
    if (listed && !versions) {
      const material = await this.own.take(open.project);
      if (open.talk.listed === listed && !open.leaving) {
        const answered = open.talk.answer(listed.id, { go: { own: text.trim() } }, material);
        arrived();
        return answered;
      }
      this.own.giveBack(material, open.project.id);
    }
    // It would go out without the file that it speaks of. The answer above does go: the file waits for the agent, and the agent for the answer.
    if (!open.leaving && this.#reads(open)) { this.#say(READING); return false; }
    await this.#job(open, async () => {
      // What is beside the message goes with this one, also when it has to wait.
      // That reads the disk, and two messages sent one after the other stay in their order.
      const material = brought ? this.own.pack(open.project, brought.given, brought.ask) : this.own.take(open.project);
      open.taken = Promise.allSettled([open.taken, material]);
      await open.taken;
      const message = { id: randomUUID(), text: text.trim(), points, ...(versions && { versions }), ...(fresh && { fresh }), ...(like && { like }), ...(base && { base }), ...(retry && { retry }), ...(on && { on }), ...(again && { again }), material: await material };
      // A new chat can have begun to write the list meanwhile.
      await open.renewing;
      if (open.leaving) return this.#keep(open, message, true);
      // Stop was pressed after it was sent, while what is beside it was read.
      const halted = open.stops !== stops;
      if (halted || open.talk.state !== 'idle' || open.sending) {
        if (!halted) open.goes.add(message.id);
        await this.rememberFor(open.project.id, { later: [...open.project.later ?? [], message] }).catch((error) => { open.goes.delete(message.id); throw error; });
        return this.onChange();
      }
      const delivery = this.#deliver(open, message);
      arrived();
      await delivery;
      await this.#sendLater(open);
    });
  }

  /** Sends a message again of which something was not made: all of it, or one version. It goes with the same words and files,
   *  once, however often it is pressed.
   *  @param {string} id the entry of the message, or of the answer that lacks something
   *  @param {{ number?: number|null, agent?: string|null }} [what] the version, and another agent for it */
  async resend(id, { number = null, agent = null } = {}) {
    const open = this.#need();
    const { talk, project } = open;
    const at = talk.entries.findIndex((entry) => entry.id === id);
    const said = talk.entries.slice(0, at + 1).findLast(({ type }) => type === 'person');
    if (!said) return false;
    const retry = `${id} ${number ?? ''}`;
    // Only what the window offered when it was pressed: meanwhile it can be on its way already.
    if (open.retrying || this.#busy(open) || this.#waits(open).some((one) => one.retry === retry)) return false;
    open.retrying = true;
    try {
      const entry = talk.entries[at];
      const lacks = number === null ? null : entry.unmade?.find((one) => one.number === number);
      if (number !== null && !lacks) return false;
      if (agent && !this.#usable(agent)) throw new Error(`${this.#about(agent)?.name ?? 'This agent'} cannot be used yet.`);
      // When nothing was made, the other agent makes all of it. Otherwise it takes over from those that had a fault.
      const failed = new Set(talk.entries.slice(talk.entries.indexOf(said)).filter(({ type }) => type === 'trouble').map((one) => one.agent));
      const leaves = (by) => entry.type === 'done' || failed.has(by);
      if (agent && number === null) await this.pickAgent(agent);
      const versions = lacks ? [{ agent: agent ?? lacks.agent, ...(!agent && lacks.model && { model: lacks.model }), number }]
        : agent && Array.isArray(said.versions) ? said.versions.map((one, i) => (leaves(one.agent) ? { agent, number: one.number ?? i + 1 } : { ...one, number: one.number ?? i + 1 }))
          : said.versions ?? false;
      this.#mustWork(open, versions);
      const away = Array.isArray(versions) && versions.find((one) => !this.#usable(one.agent));
      if (away) throw new Error(`${this.#about(away.agent)?.name ?? 'One of the agents'} cannot be used yet.`);
      // When no agent finished it, its files are beside the message box again, and go from there.
      const had = await this.own.again(project, said);
      this.own.freed(project, [had]);
      // What the agent finished of it, or another agent made, is in the project.
      const again = agent || said.again ? { said: said.again?.said ?? talk.entries.slice(talk.entries.indexOf(said)).filter(({ type, creator, list }) => type === 'asked' && (!creator || list)).flatMap(({ answer }) => answer ?? []) } : undefined;
      const { promise, resolve: arrived } = Promise.withResolvers();
      open.arriving = Promise.all([open.arriving, promise]);
      open.coming += 1;
      void promise.then(() => { open.coming -= 1; });
      const going = this.#bring(open, { text: said.text, points: said.points ?? [], versions, fresh: said.fresh, like: said.like, base: entry.base ?? said.base, retry, brought: had, on: said.on, stops: open.stops, again }, () => { open.retrying = false; arrived(); }).finally(arrived);
      await going;
      return true;
    } finally { open.retrying = false; }
  }
  /** What was not made is not to be offered any more. */
  async letGo(id, number) { await this.#need().talk.letGo(id, number); this.onChange(); }

  /** The versions that an answer lacks and that nobody made since, while others of their set are there. The newest word on
   *  each counts. */
  #unmade({ talk }, names) {
    const found = new Map();
    // Whoever kept one version wants no other of that set.
    const settled = talk.entries.flatMap(({ chose = [] }) => chose).filter(({ at }) => !talk.history.isUndone(at));
    for (const { type, id, at, unmade = [], base, kept, changed = [] } of talk.entries) {
      if (type !== 'done' || talk.history.isUndone(kept)) continue;
      // Made after that. When it is gone now, the person removed it.
      for (const name of changed) found.delete(name);
      if (settled.some((one) => one.to === base && one.at > at)) continue;
      for (const one of unmade) found.set(nameFor(base, one.number), { ...one, entry: id, base });
    }
    return [...found].filter(([name, { base }]) => !names.includes(name) && names.some((other) => other === base || other.startsWith(`${base}-version-`))).map(([name, one]) => ({ name, ...one }));
  }

  /** The messages that wait. One that the chat has too is only there until the disk has the chat. */
  #waits({ project, talk }) { return (project?.later ?? []).filter(({ id }) => !talk.entries.some((entry) => entry.id === id)); }

  /** The chat is on the disk, and what it has does not wait any more. */
  async #shed(open) {
    const { project } = open;
    const waits = this.#waits(open);
    if (waits.length === (project.later?.length ?? 0)) return;
    project.later = waits;
    await this.projects.update(project.id, { later: waits }).catch(() => { this.#owing.set(project.id, project); });
  }

  /** A message that did not go out waits in its project: before the others, which are newer, or as the `newest`. */
  async #keep({ project }, message, newest = false) {
    const others = project.later ?? [];
    if (others.some(({ id }) => id === message.id)) return;
    project.later = newest ? [...others, message] : [message, ...others];
    await this.projects.update(project.id, { later: project.later }).catch(() => {
      this.#owing.set(project.id, project);
      this.#say(this.#unsaved(this.#open?.project.id));
    });
    this.onChange();
  }

  /** Sends a waiting message that a stop or a fault has held: now, or when its turn comes. */
  async sendWaiting(id) {
    const open = this.#need();
    await open.renewing;
    // A second press, while it is on its way.
    if (id === open.going) return;
    const message = this.#waits(open).find((one) => one.id === id);
    this.#mustWork(open, message?.versions);
    if (!message) return;
    if (open.sending || open.talk.state !== 'idle') { open.goes.add(id); return this.onChange(); }
    await this.#job(open, async () => {
      await this.#deliver(open, message);
      await this.#sendLater(open);
    });
  }

  /** Keeps a message that is not sent yet, for the next start. It comes with every key, and goes to the disk a moment later. */
  keepDraft(id, draft) {
    const project = this.#alive.get(id)?.project;
    if (project) project.draft = draft;
    this.#later(id, { draft });
  }

  /** Keeps which graphic is on the picture, so that the next start shows it again. */
  async keepShown(id, graphic) {
    const project = this.#alive.get(id)?.project;
    if (project && project[REMEMBERED.shown] !== graphic) await this.rememberFor(id, { [REMEMBERED.shown]: graphic });
  }

  /** Keeps what a person typed below the picture of a graphic, with what its files said. It is not in the files: it comes
   *  back in the same boxes when the project is opened again.
   *  @param {Record<string, { value: unknown, was: unknown }>} fields all that were typed there, by their field */
  keepTyped(id, graphic, fields) {
    const { [graphic]: known, ...others } = this.#typed.get(id) ?? {};
    if (isDeepStrictEqual(known ?? {}, fields)) return;
    const typed = { ...others, ...(Object.keys(fields).length && { [graphic]: fields }) };
    this.#typed.set(id, typed);
    this.#later(id, { [REMEMBERED.typed]: typed });
    // The small picture shows it too.
    this.onChange();
  }
  /** The words of versions go with the choice between them, and back with its undo. `at` is that step. */
  #swapWords(open, at) {
    const { project, words } = open;
    const then = words.get(at);
    if (!then) return;
    const now = this.#typed.get(project.id) ?? {};
    words.set(at, Object.fromEntries(Object.keys(then).map((name) => [name, now[name] ?? null])));
    this.#keepByStep(open, 'words');
    const typed = Object.fromEntries(Object.entries({ ...now, ...then }).filter(([, fields]) => fields));
    this.#typed.set(project.id, typed);
    this.#later(project.id, { [REMEMBERED.typed]: typed });
  }
  /** What was typed below a graphic that is gone is kept for the undo that brings it back. A new one that gets the same folder
   *  is another graphic, so the words step aside while something new is made. They go back with the undo of that.
   *  @returns {() => void} call it after that, however it ended: what fails can leave a step too */
  #aside(open) {
    const { project: { id, folder }, words, history } = open;
    const newest = () => history.steps.find((step) => step.now)?.at;
    const was = newest();
    const isThere = (name) => existsSync(path.join(folder, name));
    const gone = Object.entries(this.#typed.get(id) ?? {}).filter(([name]) => !isThere(name));
    this.#typed.set(id, Object.fromEntries(Object.entries(this.#typed.get(id) ?? {}).filter(([name]) => isThere(name))));
    return () => {
      if (!gone.length) return;
      const at = newest();
      const isTaken = ([name]) => at !== was && isThere(name);
      const taken = gone.filter(isTaken);
      if (taken.length) {
        words.set(at, { ...words.get(at), ...Object.fromEntries(taken) });
        this.#keepByStep(open, 'words');
      }
      const typed = { ...Object.fromEntries(gone.filter((one) => !isTaken(one))), ...this.#typed.get(id) };
      this.#typed.set(id, typed);
      this.#later(id, { [REMEMBERED.typed]: typed });
    };
  }
  /** One box gets the word that somebody typed there before, or with none what the files say. Its panel takes it with its next look. */
  #putInBox({ project, put }, graphic, field, typed) {
    const { [field]: _, ...others } = this.#typed.get(project.id)?.[graphic] ?? {};
    this.renewals += 1;
    const known = put.get(graphic) ?? {};
    put.set(graphic, { ...known, [field]: (known[field] ?? 0) + 1 });
    this.keepTyped(project.id, graphic, { ...others, ...(typed && { [field]: typed }) });
  }
  /** What undo puts back into the boxes, by the time of its step. The steps are still there after a restart, so these are too. */
  #keepByStep(open, what) {
    const { [what]: all, project, history } = open;
    for (const at of all.keys()) if (!history.steps.some((step) => step.at === at)) all.delete(at);
    this.#later(project.id, { [REMEMBERED[what]]: Object.fromEntries(all) });
  }
  /** The same for the panel of a graphic. `opened` is another one each time the project is opened. `put` counts how often the
   *  program put something into a box. */
  typedIn(graphic) {
    const { opened, project, put } = this.#need();
    return { opened, fields: this.#typed.get(project.id)?.[graphic] ?? {}, put: put.get(graphic) ?? {} };
  }
  /** What is typed in the boxes of a graphic by the word of its panel, except where the program put something since that the
   *  panel has not taken yet.
   *  @param {{ opened?: string, put?: Record<string, number> }} told how far the panel is */
  typedBy(graphic, told, fields) {
    const { opened, fields: known, put } = this.typedIn(graphic);
    if (told.opened !== opened) return fields;
    const ahead = Object.keys(put).filter((field) => put[field] !== told.put?.[field]);
    return Object.fromEntries([...Object.entries(fields).filter(([field]) => !ahead.includes(field)), ...ahead.filter((field) => known[field]).map((field) => [field, known[field]])]);
  }

  /** What to say where typed words wait for a disk that took no write. `id` is the project on the screen, if any. */
  #unsaved(id) {
    const waiting = [...new Set([...this.#drafts.keys(), ...this.#owing.keys()])];
    if (!waiting.length) return null;
    const where = id && !waiting.includes(id) ? 'in another project' : waiting.some((of) => this.#drafts.get(of)?.[REMEMBERED.typed]) ? 'in the fields' : 'in the chat';
    return `What you typed ${where} could not be saved. Is the disk full?`;
  }

  #later(id, change) {
    this.#drafts.set(id, { ...this.#drafts.get(id), ...change });
    this.#drafting ??= setTimeout(() => void this.#writeDrafts(), 400);
  }

  /** Ends when all of them are on the disk, also those that an earlier call began with.
   *  @returns {Promise<boolean>} false when one of these could not be written */
  #writeDrafts() {
    clearTimeout(this.#drafting);
    this.#drafting = null;
    // One after another: a write that fails late may not put its words over newer ones.
    this.#drafted = this.#drafted.then(async () => {
      const all = [...this.#drafts];
      this.#drafts.clear();
      let kept = true;
      // As on a full disk. The next write takes them along, and the last one is when Creator closes.
      const waits = () => { kept = false; this.#say(this.#unsaved(this.#open?.project.id)); };
      await Promise.allSettled([
        ...all.map(([id, change]) => this.projects.update(id, change).catch(() => { this.#drafts.set(id, { ...change, ...this.#drafts.get(id) }); waits(); })),
        // The list as it is now: a message that was sent or taken back since does not return.
        // One that changed while it was written, as when a failed take back returns it, is written once more.
        ...[...this.#owing].map(([id, project]) => { const { later } = project; return this.projects.update(id, { later }).then(() => { if (this.#owing.get(id) === project && project.later === later) this.#owing.delete(id); }, waits); }),
      ]);
      return kept;
    });
    return this.#drafted;
  }

  /** Takes a waiting message back.
   *  @returns {Promise<string>} its text */
  async takeBack(id) {
    const open = this.#need();
    const { project, goes } = open;
    await open.renewing;
    // It is on its way, and not in the list of the window any more.
    if (id === open.going) return '';
    const message = project.later?.find((one) => one.id === id);
    await this.remember({ later: (project.later ?? []).filter((one) => one.id !== id) });
    goes.delete(id);
    if (message?.material) this.own.giveBack(message.material, project.id);
    this.onChange();
    return message?.text ?? '';
  }

  /** Sends what goes by itself (`open.goes`), one after another: what was written while an agent worked. What waited
   *  before a stop, a fault or a new start stays until the person sends it, also when a later message went well. */
  async #sendLater(open) {
    const next = () => {
      if (open.leaving || open.talk.state !== 'idle' || open.sending) return null;
      return open.project.later?.find(({ id }) => open.goes.has(id)) ?? null;
    };
    for (let message; (message = next());) {
      // It is not the message that was sent just now that failed. This one waits on.
      try { await this.#deliver(open, message); } catch (error) { open.notice = inWords(error); return this.onChange(); }
    }
  }

  #deliver(open, message) {
    const done = this.#hand(open, message).then(() => {
      // An answer that did not come to its end. After a stop there is only what was written since, and that goes.
      const last = open.talk.entries.at(-1);
      if (last?.type === 'trouble' || (!open.talk.stopped && (last?.end ?? 'end_turn') !== 'end_turn')) open.goes.clear();
    }, (error) => { open.goes.clear(); throw error; });
    open.delivery = done.catch(() => {});
    return done;
  }

  /** What an agent hears of the look of a new graphic, or null. A new one has a look of its own unless the person chose
   *  another graphic for it: one weak design would spoil all that come after it. */
  async #lookOf(open, { fresh, like, versions }) {
    const { project, stage, talk } = open;
    const all = stage.graphics.filter(({ name, elsewhere }) => !elsewhere && !talk.bare.includes(name)).map(({ name }) => name);
    const first = 'The message, the brand file, the house rules and the chosen style come first.';
    if (like) return `From Creator: the person wants the new graphic to look like the one in ${JSON.stringify(like)}. Look at that one first, and take over its typeface, colors, shapes and movement, not its content.${versions ? ' The versions differ in their composition.' : ''} The message, the brand file and the house rules come first. The chosen style counts only as far as it fits that graphic.`;
    if (!all.length) return null;
    const there = `this project has graphics in these folders: ${all.slice(0, 20).map((name) => JSON.stringify(name)).join(', ')}.`;
    if (fresh) return `From Creator: ${there} The person chose a new look for the new one. Design it from the start, and do not take over the look of the others. ${first} When this message asks for several graphics, those belong together.`;
    if (versions) return null;
    const rundown = await readRundown(project.folder).catch(() => null);
    const shown = all.find((name) => stage.graphics.find((one) => one.name === name && rundown?.cues?.some(({ graphic }) => String(graphic ?? '').trim() === one.title.trim())));
    if (shown) return `From Creator: ${there} The running order makes them one show. If you make another graphic of that show, first look at the one in ${JSON.stringify(shown)} and take over its typeface, colors and movement, not its content: the chosen style then counts only as far as it fits that one. Any other new graphic gets a look of its own. ${first}`;
    return `From Creator: ${there} If the person asks for one that belongs with one of these, look at that one first and take over its typeface, colors and movement: the chosen style then counts only as far as it fits that one. Any other new graphic gets a look of its own. ${first}`;
  }

  /** Who makes which versions. One agent with one model makes all of its own in one go. */
  #makers(open, versions, picks) {
    const makers = [];
    for (const [i, one] of versions.entries()) {
      const agent = this.#about(one.agent);
      const model = one.model ?? this.#model({ project: picks }, agent.id);
      const same = makers.find((other) => other.agent === agent && other.model === model);
      const number = one.number ?? i + 1;
      if (same) same.numbers.push(number);
      else makers.push({ agent, model, numbers: [number] });
    }
    return makers.map(({ model, ...one }) => {
      const name = this.#nameOf(one.agent.id, model);
      return { ...one, model: () => this.#sameModel(one.agent.id, model, name) ?? model, level: this.#levelToSend(open, one.agent, picks) };
    });
  }

  async #hand(open, message) {
    const { text, points, versions, fresh, base, on, again } = message;
    let { material } = message;
    const { talk, project } = open;
    const agent = this.#about(open.agent);
    // What is picked from here on counts for the next one.
    const picks = { ...project, ...(agent && this.#settled(project, agent.id)) };
    open.notice = null;
    // Said at once, so that a second message in this moment waits behind it.
    open.sending = true;
    open.going = message.id;
    talk.asked = null;
    open.halted = false;
    if (fresh || versions || !open.stage.graphics.length) this.#nextLook(open);
    try {
      this.#stopCheck(open);
      await open.line;
      const waited = project.later?.some(({ id }) => id === message.id);
      if (open.leaving) return void (waited || await this.#keep(open, message));
      try { this.#mustKnow(agent?.id, versions); } catch (error) {
        // It stays where it was, and so does what is beside it.
        if (!waited && material) this.own.giveBack(material, project.id);
        throw error;
      }
      open.goes.delete(message.id);
      if (again) material = await this.own.pack(project, material.given, material.ask);
      // It waits until the chat has it on the disk.
      const kept = () => this.#shed(open);
      // Another one can have been picked for the next message by now.
      if (project.agent !== agent.id && open.agent === agent.id) await this.rememberFor(project.id, { agent: agent.id }).catch(() => { /* chosen again next time */ });
      await this.#stayWith(open, agent);
      const brand = await this.own.brand(project);
      const house = await this.house.of(project);
      await Promise.all(Object.values(this.#listing));
      // Closed meanwhile. An agent that began now would work on with nobody to end it.
      if (open.leaving) return void await this.#keep(open, message);
      const like = message.like && open.stage.graphics.find(({ name }) => name === message.like) ? message.like : undefined;
      if (message.like && !like) open.notice = 'The graphic whose look this one should take over is gone. It gets a new look.';
      const before = new Set(open.stage.graphics.map(({ name }) => name));
      const look = await this.#lookOf(open, { fresh, like, versions });
      const back = this.#aside(open);
      const went = await talk.send(agent, text, { id: message.id, kept, again, like, base, look, points, versions, ...(Array.isArray(versions) && { makers: this.#makers(open, versions, picks) }), fresh, on, style: project.style, unchecked: [...open.owed], model: () => this.#modelToSend(open, agent, picks), level: this.#levelToSend(open, agent, picks), auto: this.#autoOf(open), material, halted: open.halted }).finally(back);
      if (went === false) return void await this.#keep(open, message);
      if (await talk.keep()) await kept();
      // The first time the agent only now said which models it has.
      await this.#stayWith(open, agent);
      const said = talk.entries.slice(Math.max(0, talk.entries.findLastIndex(({ type }) => type === 'person')));
      for (const { agent: by, end, kind } of said) {
        // An answer is the best proof. Antigravity's program does not tell it in another way.
        if (end === 'end_turn' && this.#signedIn[by] !== 'key') this.#knowSignedIn(by, ['account', undefined].includes(this.#pays(by)) ? true : 'key');
        if (['sign-in', 'pays'].includes(kind)) this.#knowSignedIn(by, kind === 'pays' ? 'key' : false);
      }
      const ends = said.filter(({ type }) => type === 'done');
      const checks = ends.flatMap((one) => one.checks ?? []);
      // The agent never got it, so it stays beside the message.
      if (!ends.length && material) this.own.giveBack(material, project.id);
      for (const { graphic, away } of checks) open.owed[away ? 'add' : 'delete'](graphic);
      await this.#follow(open);
      // The message is through, so a trouble in keeping these is told and does not bring it back.
      try {
        // What the agent wrote down is the person's. One that they did not agree to stays so.
        if (!brand || brand.agreed) await this.own.agree(project);
        if (!house || house.agreed) await this.house.agree(project);
        await this.#keepOwed(open);
        await this.#found(open, checks);
        if (material?.given.some(isOwn)) await this.#fades(open, before);
      } catch (error) { if (talk.entries.at(-1).type !== 'trouble') open.notice = inWords(error); }
    } finally {
      open.sending = false;
      open.going = null;
      this.onChange();
    }
    if (open.owed.size) this.#planCheck(open);
  }

  /** A finished picture does not say how it moves. What was chosen in its place stands over the canvas, once. */
  async #fades(open, before) {
    const soft = [];
    for (const { name, title } of open.stage.graphics.filter((one) => !before.has(one.name))) {
      if (await onlyFades(this.#ownFolder(name), this.#shape(name)).catch(() => false)) soft.push(`“${title}”`);
    }
    if (soft.length && !open.notice) open.notice = `${soft.join(', ')} ${soft.length > 1 ? 'fade' : 'fades'} in and out. Under “Tune” you can choose another movement.`;
  }

  answer(id, answer) { this.#need().talk.answer(id, answer); }
  async stop() {
    const open = this.#need();
    const { talk } = open;
    // What is written from here on is what the person wants instead.
    open.goes.clear();
    open.stops += 1;
    // The message is on its way to the agent, which does not work yet.
    if (open.sending && talk.state === 'idle') open.halted = true;
    await talk.stop();
  }

  /** @param {string} [at] only while this step is the newest one */
  undo(at) { return this.#move('undo', at); }
  /** @param {number} [below] only while the project has fewer changes than this. Otherwise nothing happens, and it says `none`.
   *  It is asked here, in its turn: what the window knows can be older than the presses that are on their way. */
  async redo(below) {
    if (below === undefined) return this.#move('redo');
    if (this.#busy(this.#need())) return { none: true };
    let none = false;
    const how = await this.#move('redo', undefined, ({ steps }) => {
      const now = steps.findIndex((step) => step.now);
      none = now < 0 || now === steps.length - 1 || now + 1 >= below;
      return !none;
    });
    return { ...how, none: none || how.busy === true };
  }

  #move(way, at, may) {
    this.#stopCheck();
    return this.#next(async (open) => {
      const { history } = open;
      if (may && !may(history)) return void (open.owed.size && this.#planCheck(open));
      open.notice = null;
      if (at && history.steps.find((step) => step.now)?.at !== at) throw new Error('Something else was changed since. Undo takes back the newest change first.');
      const { moved, noticed, step } = await history[way]();
      if (noticed) this.#say(`Another program changed ${count(noticed)}. ${way === 'undo' ? 'Nothing was undone. Press Undo again to take that change back.' : 'So what was undone cannot come back. Undo takes that change back.'}`);
      const before = this.graphics.map(({ name }) => name);
      if (moved && open.words.has(step.at)) {
        // Their panels remember what stood in them, so each starts anew with the words that belong to it now.
        await this.#letGo(open, Object.keys(open.words.get(step.at)));
        this.#swapWords(open, step.at);
      }
      const box = moved && open.boxes.get(step.at);
      if (box) {
        const now = this.#typed.get(open.project.id)?.[box.graphic]?.[box.field];
        this.#putInBox(open, box.graphic, box.field, box.then);
        box.then = now;
        this.#keepByStep(open, 'boxes');
      }
      await this.#follow(open);
      if (moved) await this.own.stepped(step, way, before, history.steps);
      const label = moved && open.project.labels?.[step.at];
      if (label) await this.#keepLabel(open, label.graphic, way === 'undo' ? label.from : label.to);
      if (moved) await open.talk.moved(step, way);
      if (moved) {
        // The other graphics still wait for their check. The check after this edit may not have run before it was undone.
        const now = this.graphics.map(({ name }) => name);
        for (const name of graphicsWith([...step.added, ...step.removed, ...step.changed], [...new Set([...before, ...now])])) open.owed.delete(name);
        const known = way === 'redo' && step.by === 'person' ? await this.#checksOf(open) : null;
        if (known) for (const name of graphicsWith(step.changed, now)) if (!known[name]) open.owed.add(name);
        await this.#keepOwed(open);
      }
      if (open.owed.size) this.#planCheck(open);
    }, { keepNotice: Boolean(may) });
  }

  /** The new text takes the place of what a person typed in the box of this text, and undo brings that back.
   *  @param {string} [change.field] whose box that is
   *  @param {{ value: unknown }} [change.over] what stands in it by the word of its panel, where a button put it there */
  setText({ graphic, selector, text, field, over }) {
    let files;
    const typed = () => (field ? this.typedIn(graphic).fields[field] : undefined);
    const before = typed() ?? over;
    return this.step(`Text: ${text}`, async ({ project }) => {
      const folder = this.#ownFolder(graphic);
      const [title] = this.#titlesOnlyOf([graphic]);
      const was = await valuesOf(folder, this.#entry(graphic));
      await this.own.byHand(project, graphic, () => setText(folder, this.#entry(graphic), selector, text));
      const is = await valuesOf(folder, this.#entry(graphic));
      files = [was[field], is[field]];
      if (title) {
        await follow(project.folder, (rundown) => rewritten(rundown, title, was, is));
        await this.own.keepStill(this.project, title, was, is);
      }
      return [graphic];
    }, {
      // The word that the files have already, over another one that was typed: it is still a change.
      even: Boolean(before) && String(before.value) !== text,
      stepped: (open, step) => {
        // Somebody can have typed on while the files were written.
        const then = typed() ?? (over && { value: over.value, was: files[0] });
        if (!then) return;
        open.boxes.set(step.at, { graphic, field, then });
        this.#putInBox(open, graphic, field, undefined);
        this.#keepByStep(open, 'boxes');
      },
    });
  }

  /** @param {() => Promise<boolean>} [change.wear] shows it on the picture at once. Otherwise the picture loads again */
  setTypeface({ graphic, selector, family, wear = async () => false }) {
    return this.#edit(graphic, `Typeface: ${family}`, (folder, { stage }) => stage.shownAlready(graphic, async () => {
      await setTypeface(folder, selector, family, this.addTypeface);
      return Boolean(await (async () => wear())().catch(() => false));
    }));
  }

  setSize({ graphic, selector, pixels }) {
    return this.#edit(graphic, `Size: ${Math.round(pixels)}`, (folder) => setSize(folder, selector, pixels));
  }

  setColor({ graphic, selector, color }) {
    return this.#edit(graphic, `Color: ${color}`, (folder) => setColor(folder, selector, color));
  }

  /** What a person can change of a graphic with a slider, a color or a list, as its files have it now. */
  tuned(graphic) {
    const [folder, size] = [this.#ownFolder(graphic), this.#shape(graphic)];
    const made = this.#made(graphic).then((was) => changedIn(folder, size, was));
    return Promise.all([tuned(folder, size), this.#sharing(graphic), made, usesOf(folder, size), this.#typefacesFor(folder)]).then(([all, shared, changed, uses, typefaces]) => ({ ...all, shared, made: changed, uses, faces: facesOf(all), typefaces }));
  }
  /** The values that were set in Tune, as they were made. */
  async #made(graphic) { return (await this.#need().history.made())[graphic] ?? {}; }
  /** By color: the other graphics that have the same one. */
  #sharing(graphic) {
    const others = this.graphics.filter(({ name, elsewhere }) => name !== graphic && !elsewhere);
    return sharing(this.#ownFolder(graphic), this.#shape(graphic), others.map(({ name }) => ({ name, folder: this.#folder(name), size: this.#shape(name) })));
  }

  /** One such change, as the rows of the preview tell it, or several as one step: colors that are alike.
   *  @param {boolean} [everywhere] a color changes in every graphic that has the same one, as one step */
  async tune(graphic, change, everywhere = false) {
    const all = [change].flat();
    const own = await nameOf(this.#ownFolder(graphic), this.#shape(graphic), all[0]);
    const shared = everywhere && all.some(({ name }) => typeof name === 'string') ? await this.#sharing(graphic) : {};
    const others = [...new Set(all.flatMap(({ name }) => shared[name] ?? []))];
    return this.step(others.length ? `${own} in ${others.length + 1} graphics` : own, async ({ stage }) => {
      const work = async () => { for (const one of all) await tune(this.#ownFolder(graphic), this.#shape(graphic), one); };
      // The picture shows it already. Only another animation needs a new start.
      await (all.some((one) => 'phase' in one) ? work() : stage.shownAlready(graphic, work));
      for (const one of all) for (const name of shared[one.name] ?? []) await tune(this.#ownFolder(name), this.#shape(name), one);
      return [graphic, ...others];
    }, { tuned: true });
  }

  /** Another typeface for the whole graphic, or for its labels or numbers when those have one of their own.
   *  @param {string} change.name which of them, as the graphic calls it
   *  @param {() => Promise<boolean>} [change.wear] as for `setTypeface` */
  setFace({ graphic, name, family, wear = async () => false }) {
    return this.step(`Typeface: ${family}`, async ({ stage }) => {
      await stage.shownAlready(graphic, async () => {
        await setFace(this.#ownFolder(graphic), this.#shape(graphic), name, family, this.addTypeface);
        return Boolean(await (async () => wear())().catch(() => false));
      });
      return [graphic];
    }, { tuned: true });
  }

  /** Back to how it was made (`remembered` in tune.mjs), as one step.
   *  @param {string[]|null} keys the names of the rows, or null for all. `<name>:alpha` is only how solid a color is
   *  @param {boolean} [everywhere] a color goes back in every graphic that has the same one now, each to its own
   *  @param {object[]} [parts] what the graphic says it is made of */
  async tuneBack(graphic, keys, everywhere = false, parts = []) {
    const plan = async () => {
      const [folder, size, made] = [this.#ownFolder(graphic), this.#shape(graphic), await this.#made(graphic)];
      const all = await changedIn(folder, size, made);
      const changed = keys ? keys.filter((key) => colorOf(key) in all) : Object.keys(all);
      const shared = everywhere && changed.length ? await this.#sharing(graphic) : {};
      const plans = new Map(changed.length ? [[graphic, { folder, size, made, changed }]] : []);
      for (const key of changed) for (const name of shared[colorOf(key)] ?? []) {
        const one = plans.get(name) ?? { folder: this.#ownFolder(name), size: this.#shape(name), made: await this.#made(name), changed: [] };
        if (colorOf(key) in one.made) plans.set(name, { ...one, changed: [...one.changed, key] });
      }
      return plans;
    };
    const about = await plan();
    if (!about.size) return { kept: false };
    const { folder, size, changed } = about.get(graphic);
    const what = keys ? `${await rowName(folder, size, colorOf(changed[0]))}:${changed[0].endsWith(':alpha') ? ' opacity' : ''}` : 'Tune:';
    const label = `${what} as it was made${about.size > 1 ? ` in ${about.size} graphics` : ''}`;
    return this.step(label, async ({ stage }) => {
      // Again, now that history has seen what other programs wrote: that is how it is made from then on.
      const all = await plan();
      for (const [name, one] of all) {
        const work = () => putBack(one.folder, one.size, one.made, one.changed, name === graphic ? parts : []);
        await (name !== graphic || one.changed.some((key) => ['@in', '@out'].includes(key) || isTypeface(key)) ? work() : stage.shownAlready(graphic, work));
      }
      return [...all.keys()];
    }, { tuned: true });
  }

  renameGraphic(graphic, wanted) {
    // As a page reads it, and so everything that reads the page: with one space where there are more.
    const name = wanted.trim().replace(/\s+/g, ' ');
    if (!name) return;
    if (this.graphics.some((one) => one.name === graphic && one.elsewhere)) return this.#label(graphic, name);
    return this.#edit(graphic, `Name: ${name}`, async (folder, { project }) => {
      const [title] = this.#titlesOnlyOf([graphic]);
      // While two graphics have one name nobody can tell whose cues are whose.
      const taken = this.graphics.some((one) => one.name !== graphic && one.title === name);
      await setName(folder, this.#entry(graphic), name);
      if (!title || taken) return;
      await follow(project.folder, (rundown) => renamed(rundown, title, name));
      // Under both names, because Undo brings the old one back.
      const still = (project[REMEMBERED.still] ?? []).filter((one) => one.title === title);
      if (still.length) await this.rememberFor(project.id, { [REMEMBERED.still]: [...project[REMEMBERED.still], ...still.flatMap((one) => [{ ...one, title: name }, ...one.label === title ? [{ ...one, title: name, label: name }] : []])].slice(-100) });
    });
  }

  /** A second graphic that is as this one is now, without an agent. A spreadsheet stays with the first.
   *  @returns {Promise<string | null>} its folder */
  async duplicate(graphic) {
    let made = null;
    const title = this.graphics.find((one) => one.name === graphic)?.title;
    const { kept } = await this.step(`Duplicate ${title}`, async ({ project }) => {
      if (graphic === '.') throw new Error('This graphic is the whole project.');
      const from = this.#ownFolder(graphic);
      const rundown = await readRundown(project.folder).catch(() => undefined);
      const own = this.graphics.filter(({ elsewhere }) => !elsewhere);
      const [name] = namesFor([title], this.graphics.map((one) => one.title), rundown);
      const about = await aboutLayers(own.map((one) => path.join(project.folder, one.name)), own.map((one) => one.name), own.map((one) => one.title));
      const { mark, stays } = asOriginal(about, own.findIndex((one) => one.name === graphic), rundown);
      made = await freeName(project.folder, name, Object.keys(project.elsewhere ?? {}));
      const to = path.join(project.folder, made);
      try {
        await fs.cp(from, to, { recursive: true, verbatimSymlinks: true, filter: (file) => path.basename(file).toLowerCase() !== '.git' });
        const entry = this.#entry(graphic);
        await setName(to, entry, name);
        await writeWhole(path.join(to, entry), markedAs(await fs.readFile(path.join(to, entry), 'utf8'), made, mark));
      } catch (error) { await fs.rm(to, { recursive: true, force: true, maxRetries: 5 }); throw error; }
      await follow(project.folder, (now) => duplicated(now, title, name, stays));
      if (project.ours?.includes(graphic)) await this.remember({ ours: [...project.ours, made] });
      this.keepTyped(project.id, made, this.#typed.get(project.id)?.[graphic] ?? {});
      return [made];
    });
    return kept ? made : null;
  }

  /** Gives a graphic another place in the row, with all its versions.
   *  @param {string | null} before the title of the place that it then stands before, or null for the last
   *  @returns {Promise<boolean>} whether anything changed */
  async arrange(graphic, before) {
    const { kept } = await this.step('Order of the graphics', async ({ project, stage }) => {
      const rundown = await readRundown(project.folder);
      const set = this.#versions().get(graphic)?.all ?? [graphic];
      const titles = set.flatMap((name) => stage.graphics.filter((one) => one.name === name).map(({ title }) => title));
      const now = arranged(rundown, strip(rundown, stage.graphics).map(({ title }) => title), titles, before);
      if (now !== rundown) await writeRundown(project.folder, now);
      return [];
    });
    return kept;
  }

  /** The name of a graphic from elsewhere is only Creator's. Its files stay as they are. */
  #label(graphic, name) {
    return this.#next(async (open) => {
      const { project, history } = open;
      const [title] = this.#titlesOnlyOf([graphic]);
      const { title: from } = this.graphics.find((one) => one.name === graphic);
      const taken = this.graphics.some((one) => one.name !== graphic && one.title === name);
      if (name === from) return;
      // The name is in no file, and still a step of its own.
      const { step } = await history.turn({ label: `Name: ${name}`, by: 'person', even: true }, async () => { if (title && !taken) await follow(project.folder, (rundown) => renamed(rundown, title, name)); });
      await this.#keepLabel(open, graphic, name, { labels: { ...Object.fromEntries(Object.entries(project.labels ?? {}).filter(([at]) => history.steps.some((one) => one.at === at))), [step.at]: { graphic, from, to: name } } });
    });
  }
  async #keepLabel(open, graphic, title, more) {
    const { project } = open;
    const known = this.#knownOf(open).elsewhere[graphic] ?? project.elsewhere?.[graphic];
    if (known) await this.rememberFor(project.id, { elsewhere: { ...project.elsewhere, [graphic]: { ...known, title } }, ...more });
    await this.#follow(open);
  }

  /** A field that the person names, for a page that does not say it has one. No file changes by it. */
  nameField(graphic, name, there) {
    return this.#next(async (open) => {
      const known = this.#knownOf(open).elsewhere[graphic];
      if (known?.format !== 'html') return;
      const wanted = String(name).trim();
      if (there && !mayName(wanted)) throw new Error('A field cannot have this name.');
      const fields = [...(known.fields ?? []).filter((one) => one !== wanted), ...(there ? [wanted] : [])].slice(-FIELDS);
      await this.rememberFor(open.project.id, { elsewhere: { ...open.project.elsewhere, [graphic]: { ...known, fields } } });
      await this.#follow(open);
    });
  }

  /** A graphic from elsewhere as the file that it came as: a ZIP, or a single page. Without `packed` only how it differs. */
  async goesOut(graphic, packed = true) {
    const open = this.#need();
    const { names, elsewhere } = this.#knownOf(open);
    if (!elsewhere[graphic]) throw new Error('This graphic is not there any more');
    const { format, title, file = `${title}.zip` } = elsewhere[graphic];
    const { page, ...out } = await outAgain(path.join(open.project.folder, graphic), elsewhere[graphic], this.projects.came(open.project.id), graphic === '.' ? [...names.filter((name) => name !== '.'), FOLDER, RUNDOWN] : [], packed);
    // More files than one do not fit into a page.
    return { format, file: elsewhere[graphic].single && !page ? `${title}.zip` : file, ...out };
  }

  /** What a message made gets the names that the running order knows, and versions get the words of their original. */
  async #newOnes(open, before) {
    await this.#follow(open);
    await this.#wordsAlong(open, before);
    const rundown = await readRundown(open.project.folder).catch(() => null);
    const now = () => open.stage.graphics.filter(({ elsewhere }) => !elsewhere);
    const sets = versionsOf(now().map(({ name }) => name));
    const planned = plannedNames(rundown, open.stage.graphics.map(({ name, title }) => ({ name, title, set: sets.get(name)?.base })), (name) => !before.includes(name) && now().some((one) => one.name === name));
    for (const [name, title] of planned) await setName(path.join(open.project.folder, name), now().find((one) => one.name === name).entry, title);
    if (planned.size) await this.#follow(open);
    const { graphics } = open.stage;
    const own = now();
    // Versions are ordinary graphics, and a running order knows a graphic by its title alone.
    const named = titlesApart(own, own.map(({ name }) => name).filter((name) => !before.includes(name)), [...graphics.map(({ title }) => title), ...labelsOf(rundown), ...(rundown?.cues ?? []).map(({ graphic }) => String(graphic ?? ''))]);
    for (const [name, title] of named) await setName(path.join(open.project.folder, name), own.find((one) => one.name === name).entry, title);
    if (named.size) await this.#follow(open);
  }

  /** A score that somebody typed below a graphic is not in its files, so an agent that makes versions of it does not know it.
   *  They take it over where they have the same field and say what the original says. */
  async #wordsAlong({ project, stage, put }, before) {
    const own = stage.graphics.filter(({ elsewhere }) => !elsewhere).map(({ name }) => name);
    const fields = async (name) => new Map((await fieldsIn(path.join(project.folder, name)) ?? []).map((one) => [one.field, one]));
    for (const [name, { base }] of versionsOf(own)) {
      const typed = this.#typed.get(project.id)?.[base];
      if (before.includes(name) || !before.includes(base) || !typed) continue;
      const [was, is] = await Promise.all([base, name].map(fields));
      for (const [field, one] of Object.entries(typed)) {
        const same = is.has(field) && was.has(field) && is.get(field).title === was.get(field).title && String(is.get(field).value) === String(was.get(field).value);
        if (same && !this.#typed.get(project.id)?.[name]?.[field]) this.#putInBox({ project, put }, name, field, one);
      }
    }
  }

  /** The names of these graphics that no other graphic has. */
  #titlesOnlyOf(names) {
    const others = this.graphics.filter((one) => !names.includes(one.name)).map(({ title }) => title);
    return this.graphics.filter((one) => names.includes(one.name) && !others.includes(one.title)).map(({ title }) => title);
  }

  /** Undo keeps no history that a program such as Git has in a folder of its own, so such a folder stays. */
  async #refuseWithGit(names) {
    for (const name of names) {
      const files = await fs.readdir(this.#folder(name), { recursive: true });
      if (!files.some((file) => path.basename(file).toLowerCase() === '.git')) continue;
      const { title = name } = this.graphics.find((one) => one.name === name) ?? {};
      throw new Error(`“${title}” has a Git history of its own, which Undo could not bring back. Remove the folder “${name}” yourself when you do not need it.`);
    }
  }

  /** Before anything of these goes, and while their pictures are still there. */
  async #refuseHeld(names) {
    for (const name of names) if (await isHeld(this.#folder(name))) throw new Error(heldNote(this.graphics.find((one) => one.name === name)?.title ?? name));
  }
  /** After a removal that failed: these have the spreadsheets that they had. */
  async #sheetsBack(names, was = {}) {
    const now = this.project.sheets ?? {};
    const next = { ...now, ...Object.fromEntries(names.filter((name) => was[name]).map((name) => [name, was[name]])) };
    for (const name of names) if (!was[name]) delete next[name];
    if (!isDeepStrictEqual(now, next)) await this.remember({ sheets: next });
  }
  /** One that could not be shown right after that, because its file is still held, is tried again for a while. */
  #showAgain(open, names, waits = [500, 1500, 4000, 10_000]) {
    const missing = () => !open.leaving && names.some((name) => existsSync(path.join(open.project.folder, name)) && !open.stage.graphics.some((one) => one.name === name));
    if (!waits.length || this.#open !== open || !missing()) return;
    // In its turn, so that it does not begin a picture of one that is being removed.
    setTimeout(() => { if (this.#open === open) void this.#next(async () => { if (missing()) await this.#follow(open); }, { keepNotice: true, quiet: true }).then(() => this.#showAgain(open, names, waits.slice(1))); }, waits[0]).unref();
  }

  /** All of them in one step, or none. Undo brings them back.
   *  @returns {Promise<{ at?: string, titles?: string[], error?: string, busy?: boolean }>} `at` is the step */
  async removeGraphics(names) {
    this.#stopCheck();
    let told = {};
    const how = await this.#next(async (open) => {
      const { history, project } = open;
      const all = [...new Set(names)].filter((name) => this.graphics.some((one) => one.name === name));
      if (!all.length) return;
      if (all.includes('.')) throw new Error('This graphic is the whole project. Take the project off the list instead.');
      const folders = all.map((name) => this.#folder(name));
      await this.#refuseWithGit(all);
      const said = all.map((name) => this.graphics.find((one) => one.name === name).title);
      const titles = this.#titlesOnlyOf(all);
      await this.#refuseHeld(all);
      // Their previews hold the folders open.
      await this.#letGo(open, all);
      const was = this.project.sheets;
      let gone = false;
      try {
        const { step } = await history.turn({ whole: all, label: all.length > 1 ? `Remove ${all.length} graphics` : `Remove ${said[0]}`, by: 'person' }, async ({ still, writes }) => {
          // The files first: only they can be held by another program.
          for (const [i, folder] of folders.entries()) await removeFolder(folder, said[i], (name) => still(`${all[i]}/${name}`));
          writes();
          for (const name of all) await this.own.forget(project.folder, name);
          await follow(project.folder, (rundown) => besides(rundown, titles));
        });
        gone = true;
        await this.own.recorded(step, was, history.steps);
        told = { at: step?.at, titles: said };
      } catch (error) {
        // One was held after others were gone. They came back, and so do their spreadsheets.
        if (!gone) await this.#sheetsBack(all, was);
        throw error;
      } finally { await this.#follow(open); if (!gone) this.#showAgain(open, all); }
      for (const name of all) open.owed.delete(name);
      await this.#keepOwed(open);
      if (open.owed.size) this.#planCheck(open);
    });
    return { ...told, ...how };
  }
  removeGraphic(graphic) { return this.removeGraphics([graphic]); }

  /** Keeps one version of a design, under the name that they share, and removes the others. Undo brings
   *  them all back.
   *  @returns {Promise<string>} the folder that it has then */
  async keepVersion(graphic) {
    this.#stopCheck();
    let kept = graphic;
    await this.#next(async (open) => {
      const { history, stage, project } = open;
      const from = this.#folder(graphic);
      const set = this.#versions().get(graphic);
      if (!set) throw new Error('There is nothing to choose from any more.');
      const { base, number, all } = set;
      await this.#refuseWithGit(all);
      const { title } = this.graphics.find((one) => one.name === graphic);
      const original = this.graphics.find((one) => one.name === base)?.title;
      const titles = this.#titlesOnlyOf(all.filter((name) => name !== graphic));
      // The number in its title only told it from the others, which go.
      const plain = titles.find((one) => title.startsWith(`${one} `) && /^\d+$/.test(title.slice(one.length + 1))) ?? title;
      const page = this.#entry(graphic);
      let chosen = null;
      const called = new Map(this.graphics.map((one) => [one.name, one.title]));
      await this.#refuseHeld(graphic === base ? all.filter((name) => name !== graphic) : all);
      // Their previews hold the folders open.
      await this.#letGo(open, all);
      const remove = (name, still) => removeFolder(path.join(project.folder, name), called.get(name) ?? name, (file) => still(`${name}/${file}`));
      const was = this.project.sheets;
      try {
        const keepLayer = await handedOn(path.join(project.folder, base), base);
        const { step } = await history.turn({ whole: all, label: `Choose ${number ? `version ${number}` : 'the original'} of ${title}`, by: 'person' }, async ({ still, writes }) => {
          const others = all.filter((name) => name !== graphic);
          for (const name of others) await remove(name, still);
          writes();
          for (const name of others) await this.own.forget(project.folder, name);
          await follow(project.folder, (rundown) => {
            let now = besides(rundown, titles.filter((one) => one !== original && one !== plain));
            if (titles.includes(original) && original !== plain) now = replaced(now, original, plain);
            return title === plain ? now : replaced(now, title, plain);
          });
          if (graphic === base) return;
          // Copied: Windows refuses to rename a folder while any program still looks into it.
          await fs.cp(from, path.join(project.folder, base), { recursive: true, verbatimSymlinks: true });
          await keepLayer(page);
          await this.own.moved(project.folder, graphic, base, was?.[base], page);
          if (title !== plain) await setName(path.join(project.folder, base), page, plain);
          await remove(graphic, still);
          kept = base;
        });
        chosen = step;
        // Before its panel loads again: the words below it are those of the version that was chosen.
        open.words.set(step?.at, { ...Object.fromEntries(all.map((name) => [name])), [kept]: this.#typed.get(project.id)?.[graphic] });
        this.#swapWords(open, step?.at);
        await this.own.recorded(step, was, history.steps, graphic === base ? undefined : base);
      } catch (error) {
        if (!chosen) { kept = graphic; await this.#sheetsBack([...new Set([...all, base])], was); }
        throw error;
      } finally { await this.#follow(open); if (!chosen) this.#showAgain(open, all); }
      // Its check was told of a folder that is gone, so it gets one of its own.
      for (const name of all) open.owed.delete(name);
      await open.talk.touched(all, chosen);
      await open.talk.chose(graphic, kept, chosen);
      open.owed.add(kept);
      await this.#keepOwed(open);
      this.#planCheck(open);
    });
    return kept;
  }

  /** What can be edited by hand of an element. `text` is null when only the agent can change it. */
  async about(graphic, selector) {
    const folder = this.#ownFolder(graphic);
    return {
      ...await styleSet(folder, selector),
      text: await textOf(folder, this.#entry(graphic), selector),
      typefaces: await this.#typefacesFor(folder),
    };
  }

  /** The typefaces to choose from: those that the graphic has, and some more. */
  async #typefacesFor(folder) {
    const css = await fs.readFile(path.join(folder, 'css', 'template.css'), 'utf8').catch(() => '');
    return [...new Set([...typefacesIn(css), ...TYPEFACES])].sort((a, b) => a.localeCompare(b));
  }

  /** The values that the fields of a graphic start with in its files. */
  valuesOf(graphic) { return valuesOf(this.#ownFolder(graphic), this.#entry(graphic)); }

  /** The same with what the person typed below it, or null when nothing there counts: a field that changed in the files since
   *  then shows the files. */
  async valuesSeen(graphic) {
    const files = await this.valuesOf(graphic);
    const typed = Object.entries(this.typedIn(graphic).fields).filter(([field, { was }]) => field in files && String(was ?? '') === String(files[field] ?? ''));
    return typed.length ? { ...files, ...Object.fromEntries(typed.map(([field, { value }]) => [field, value])) } : null;
  }

  /** What a cue of a graphic puts on its picture, or null when the person saw another one there.
   *  @param {number} at its place among the cues of the graphic @param {{ label: string, says: string }} saw */
  async valuesOfCue(graphic, at, saw) {
    const { project } = this.#need();
    const title = this.graphics.find((one) => one.name === graphic && !one.elsewhere)?.title;
    const rundown = title && await readRundown(project.folder).catch(() => null);
    if (!rundown || !isDeepStrictEqual(cuesOf(rundown, title)[at], saw)) return null;
    return valuesOfCue(rundown, title, at, await this.valuesOf(graphic));
  }

  #shape(graphic) { const { width, height } = this.graphics.find((one) => one.name === graphic); return { width, height }; }

  #entry(graphic) { return this.graphics.find((one) => one.name === graphic).entry; }

  /** Waits for what was asked before this. For the tests and before the window closes. */
  async settled() {
    await this.#open?.line;
    await this.#open?.check?.done;
  }

  #edit(graphic, label, work) {
    return this.step(label, async (open) => { await work(this.#ownFolder(graphic), open); return [graphic]; });
  }

  /** One change by the person as one step of undo.
   *  @param {(open: { project: object, stage: object }) => Promise<string[]>} work gives the graphics that need the check after it
   *  @param {{ even?: boolean, quiet?: boolean, stepped?: (open: object, step: object) => void, tuned?: boolean }} [options] `even` when no file changes there is a step.
   *    `stepped` hears of the step. `quiet` for one that comes by itself: it leaves what stands there, and what goes wrong is only returned.
   *    `tuned` for values that were set in Tune, which have a way back
   *  @returns {Promise<{ busy?: boolean, error?: string, kept: boolean }>} `kept` when there is a step to undo */
  async step(label, work, { even = false, quiet = false, stepped = () => {}, tuned: set = false } = {}) {
    this.#stopCheck();
    let kept = false;
    const how = await this.#next(async (open) => {
      const { sheets } = this.project;
      const back = this.#aside(open);
      const { result: graphics, step } = await open.history.turn({ label, by: 'person', even, tuned: set }, async () => {
        const made = await work(open);
        // Before the step is there to be undone, the picture knows of it.
        await this.#follow(open);
        return made;
      }).finally(back);
      kept = Boolean(step);
      if (step) stepped(open, step);
      if (step) await this.own.recorded(step, sheets, open.history.steps);
      if (step) for (const name of graphics) open.why.delete(name);
      if (step) await open.talk.touched(graphics, step);
      if (step && graphics.some((name) => !open.owed.has(name))) {
        for (const name of graphics) open.owed.add(name);
        await this.#keepOwed(open);
      }
      if (open.owed.size) this.#planCheck(open);
    }, { keepNotice: quiet, quiet });
    return { ...how, kept };
  }

  /** The folder and the page of a graphic that is really there. The name comes from the window. */
  graphic(name) { return { folder: this.#ownFolder(name), entry: this.#entry(name) }; }
  /** Creator writes only into graphics that were made with NoaCG. */
  #ownFolder(graphic) {
    if (this.graphics.some(({ name, elsewhere }) => name === graphic && elsewhere)) throw new Error('This graphic was made elsewhere. Ask the agent to change it.');
    return this.#folder(graphic);
  }
  #folder(graphic) {
    const { stage, project } = this.#need();
    if (!stage.graphics.some((one) => one.name === graphic)) throw new Error('This graphic is not there any more');
    return path.join(project.folder, graphic);
  }

  /** NoaCG's own check, or for a graphic from elsewhere whether it still loads and plays. */
  async #check(open, graphic, signal) {
    if (!this.#knownOf(open).elsewhere[graphic]) return this.validate(path.join(open.project.folder, graphic), signal);
    await this.#follow(open);
    const about = open.stage.graphics.find(({ name }) => name === graphic);
    return about ? this.tryOut(about) : { ok: false, output: open.stage.failed.find(({ name }) => name === graphic)?.why ?? 'It cannot be shown.' };
  }

  /** The generated half of a graphic follows an edit by hand a moment later, as a part of that step. */
  #planCheck(open, after = this.checkAfter ?? CHECK_AFTER) {
    // Without anybody there it comes when the project is opened again.
    if (this.#open !== open || open.leaving) return;
    // What a check writes would take away the steps that were undone.
    if (!open.history.steps.at(-1).now) return;
    // Changes that come close together have each planned one, and only one that is known can be stopped.
    this.#stopCheck(open);
    const stop = new AbortController();
    const wait = new Promise((resolve) => {
      const timer = setTimeout(resolve, after);
      stop.signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); });
    });
    const done = wait.then(() => (stop.signal.aborted ? null : this.#next(async ({ history }) => {
      for (const graphic of [...open.owed]) {
        if (stop.signal.aborted) return;
        if (open.why.get(graphic) === 'slow') continue;
        // Renamed or removed by the agent.
        if (!this.graphics.some((one) => one.name === graphic)) { open.owed.delete(graphic); await this.#keepOwed(open); continue; }
        const { result } = await history.turn({ label: 'Check', by: 'person', amend: true }, () => this.#check(open, graphic, stop.signal));
        if (stop.signal.aborted) return;
        if (result.away) {
          this.#say(AWAY[result.away]);
          open.why.set(graphic, result.away);
          if (result.away === 'slow') continue;
          // It is no fault of the graphic, and nobody has to do anything for it.
          return void this.#planCheck(open, this.againAfter ?? AGAIN_AFTER);
        }
        if (Object.values(AWAY).includes(open.notice)) this.#say(null);
        open.owed.delete(graphic);
        await this.#keepOwed(open);
        await this.#found(open, [{ graphic, ...result }]);
        if (!result.ok) this.#say([open.notice, foundIn(this.graphics.find((one) => one.name === graphic)?.title ?? graphic, result.output)].filter(Boolean).join(' '));
      }
    }, { keepNotice: true })));
    open.check = { stop, done };
  }

  #stopCheck(open = this.#need()) {
    open.check?.stop.abort();
    open.check = null;
  }

  /** One thing after another, and nothing while an agent works. What goes wrong is told, not thrown.
   *  The check comes by itself, so it does not take away what the person is still reading. */
  #next(work, { keepNotice = false, quiet = false } = {}) {
    const open = this.#need();
    const run = async () => {
      const how = {};
      if (this.#open !== open) return how;
      if (this.#busy(open)) {
        if (!quiet) this.#say('Wait until the agent is done.');
        return { busy: true };
      }
      if (!keepNotice) open.notice = null;
      try { await work(open); } catch (error) {
        how.error = inWords(error);
        if (!quiet) this.#say(how.error);
      }
      this.onChange();
      return how;
    };
    open.line = open.line.then(run);
    return open.line;
  }

  #need() {
    if (!this.#open) throw new Error('No project is open');
    return this.#open;
  }

  say(text) { this.#say(text); }
  #reads({ project }) { return this.own.photoshop.of(project).length > 0; }
  /** Beside what stands there. */
  sayToo(text) {
    const there = this.#open && this.#open.notice !== READING ? this.#open.notice : null;
    this.#say(there?.includes(text) ? there : [there, text].filter(Boolean).join(' '));
  }
  /** The person closed this notice. One that came since stays. */
  unsay(text) { if ((this.#open ? this.#open.notice : this.#notice) === text) this.#say(null); }
  #say(text) {
    if (this.#open) this.#open.notice = text;
    else this.#notice = text;
    this.onChange();
  }

  /** Shows all but these, so that nothing holds their folders open. */
  #letGo(open, gone) { return open.stage.follow(this.graphics.map(({ name }) => name).filter((name) => !gone.includes(name)), false, this.#knownOf(open).elsewhere); }

  async #follow(open, writing = false) {
    if (open.leaving) return;
    const { names, elsewhere } = this.#knownOf(open);
    await open.stage.follow(names, writing, elsewhere);
  }
}

/** What a check that nobody asked for found, in one line: the first fault, in the check's own words. What a template's page
 *  reports is quoted in it, and can be of any length. */
export function foundIn(title, output) {
  const line = /^- ERROR [\w-]+: (.+)/m.exec(output)?.[1] ?? /^Its? .+/.exec(output)?.[0] ?? '';
  const why = line.length > 200 ? `${line.slice(0, 199).trimEnd()}…` : line;
  return [`The check found something in “${title}”.`, why && (/[.!?…]$/.test(why) ? why : `${why}.`), 'Ask the agent to look at it.'].filter(Boolean).join(' ');
}

const count = ({ added, removed, changed }) => {
  const all = [...added, ...removed, ...changed];
  return all.length === 1 ? all[0] : `${all.length} files`;
};
