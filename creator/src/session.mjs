// One lasting conversation with one agent program, over ACP (Agent Client Protocol: JSON messages
// on the program's standard input and output). Every way it can end has a name in `state`.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { Readable, Writable } from 'node:stream';
import * as acp from '@agentclientprotocol/sdk';
import { VERSION } from './agents.mjs';
import { answersIn, contentOf, readForm } from './form.mjs';
import { gotPicture } from './pictures.mjs';
import { isDeepStrictEqual } from 'node:util';
import { decide, noacgCall } from './policy.mjs';
import { endAll, family, programs } from './programs.mjs';

const START_LIMIT = 120_000;
const STOP_LIMIT = 15_000;
/** How long an agent may install parts of its own, and how long until the first of them is there. Without the internet
 *  none ever comes, and the agent works without them. */
const PARTS_LIMITS = { begins: 30_000, 'goes on': 600_000 };
/** The adapters report the kind of sign-in under this name, before it became part of ACP. */
const AUTH_UPDATE = '_auth/status_update';
const PLAN_READY = '_x.ai/exit_plan_mode';
/** Comes before a message that its program could take for a command. */
const WORDS = 'From Creator: the person wrote this as a message.';
const PLAIN = /^[\p{L}\p{N}]/u;

/** Whether it tells what the call should do. */
const says = (told) => Object.keys(told?.rawInput ?? {}).length > 0;
const later = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

class TookTooLong extends Error {}

export function within(promise, ms, what) {
  let timer;
  const limit = new Promise((_, reject) => { timer = setTimeout(() => reject(new TookTooLong(`${what} took longer than ${Math.round(ms / 1000)} seconds`)), ms); });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

/** The model that a row called "Default" leads to, from what the agent says about it. Claude Code writes
 *  "Opus 5.6", or "Use the default model (currently Opus 5.6)". Null when it does not tell. */
const behind = (about, names) => names.filter((name) => about.includes(name)).sort((a, b) => b.length - a.length)[0]
  ?? /\b[A-Z][a-z]+ \d+(\.\d+)*\b/.exec(about)?.[0] ?? null;

/** The list of models among an agent's settings, each with what the agent says about it. Some agents put
 *  them in groups. A row called "Default" gets the name of its model, and that model stands there once. */
export function modelsIn(options) {
  const one = options?.find(({ category, id, type }) => type === 'select' && (category === 'model' || id === 'model'));
  if (!one) return null;
  const rows = one.options.flatMap((entry) => entry.options ?? [entry]);
  const all = rows.filter(({ value }, i) => rows.findIndex((row) => row.value === value) === i)
    .map(({ value, name, description }) => ({ value, name, about: (description ?? '').trim() }));
  const plain = ({ about, ...row }) => ({ ...row, about: about.startsWith(row.name) ? about.slice(row.name.length).replace(/^\s*·\s*/, '') : about });
  const usual = all.find(({ name }) => /^default\b/i.test(name));
  const others = all.filter((row) => row !== usual);
  const real = usual && behind(usual.about, others.map(({ name }) => name));
  if (!real) return all.length ? { id: one.id, value: one.currentValue, choices: all.map(plain) } : null;
  const twin = others.find(({ name }) => name === real);
  const first = { value: usual.value, name: real, about: twin ? plain(twin).about : '', usual: /recommended/i.test(usual.name) ? 'recommended' : 'default' };
  return { id: one.id, value: twin && one.currentValue === twin.value ? usual.value : one.currentValue, choices: [first, ...others.filter((row) => row !== twin).map(plain)] };
}

/** What agents call the levels, where they say it in their own shorthand. */
const LEVELS = { none: 'None', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max', ultra: 'Ultra', persistent: 'Persistent' };
export const levelName = (value, name = value) => LEVELS[value] ?? name;

/** The modes of an agent that tells of them among its settings: `{ value, all }`, or null. */
export function modesIn(options) {
  const one = options?.find(({ category, id, type }) => type === 'select' && (category === 'mode' || id === 'mode'));
  return one ? { value: one.currentValue, all: one.options.flatMap((entry) => entry.options ?? [entry]).map(({ value }) => value) } : null;
}

/** How long the model thinks, in the same form: `{ id, value, choices: [{ value, name }] }`, or null for a model without such levels. */
export function levelsIn(options) {
  const one = options?.find(({ category, id, type }) => type === 'select' && (category === 'thought_level' || ['reasoning_effort', 'thought_level'].includes(id)));
  const rows = one?.options.flatMap((entry) => entry.options ?? [entry]) ?? [];
  // Claude Code offers "Default" beside the real ones, which says nothing.
  const real = rows.filter(({ value }) => value !== 'default' || rows.length === 1);
  return rows.length ? { id: one.id, value: one.currentValue, choices: real.map(({ value, name }) => ({ value, name: levelName(value, name) })) } : null;
}

/** The model that a new project begins with: the one that the agent recommends. Its own conversations can begin with a
 *  dearer one that nobody chose here. An agent that recommends none: `own`, the one that they begin with. An update of
 *  the agent can take a model away, that one too. */
export const firstModel = ({ own, choices = [] } = {}) => (choices.find(({ usual, name }) => usual === 'recommended' || /\brecommended\b/i.test(name)) ?? choices.find(({ value }) => value === own))?.value;

export class AgentSession {
  /** 'starting' | 'ready' | 'working' | 'waiting' | 'closed' | 'lost' */
  state = 'starting';
  /** The kind of sign-in the agent reported: 'account', 'api_key', 'none', ... or null. */
  signIn = null;
  mode = null;
  /** The agent's own auto mode was wanted and is not to be had, so it asks. */
  autoMissing = false;
  sessionId = null;
  agentVersion = null;
  text = '';
  requests = [];
  /** The agent's own models: `{ id, value, choices: [{ value, name, about, usual }] }`, or null when it offers none. */
  models = null;
  /** How long its model thinks, as in `levelsIn`. */
  levels = null;
  /** What the conversation has cost so far, as its program reckons it, in US dollars. Null when it does not tell. */
  cost = null;
  /** Whether the program has used some of what one start of it may cost. */
  spent = false;
  /** How many finished tool calls of each kind came without a question. */
  unasked = {};
  #secret = null;
  #held = null; // { kind, text, told }
  /** Whether its program told what the message of now cost. */
  #priced = false;
  /** What the conversation had cost when this start went on with it. */
  #before = 0;
  #child;
  /** The program itself, for finding what it started. */
  #root = null;
  #known = [];
  #ending = null;
  #agent;
  #calls = new Map();
  #waiting = new Set();
  #lost;
  #late = [];
  #stderr = '';
  #replaying = false;
  #inTurn = false;
  /** How often the agent changed its mode by itself in this turn. */
  #moved = 0;
  /** Above 0 while Creator itself sets the mode. */
  #choosing = 0;
  #turns = 0;
  /** Whether the agent takes pictures inside a message, and the file of the last one when it does not. */
  #sees = false;
  #shown = null;
  /** A stop that came before the agent had the message. */
  #stopped = false;
  /** Whether one waited in vain for an agent's own parts. The next start does not wait again. */
  static #inVain = false;
  /** The modes that the agent offers, or null when it did not say. */
  #modes = null;

  /**
   * @param {object} options
   * @param {{mode: string, auto?: string, name: string}} options.agent
   * @param {boolean} [options.auto] use the agent's own auto mode when it has one
   * @param {{file: string, args: string[], options: object}} options.start
   * @param {string} options.project the folder the agent works in
   * @param {object[]} options.mcpServers
   * @param {string|null} options.resume an earlier session id
   * @param {AbortSignal} [options.signal] ends it while it is still starting
   * @param {(request: object, call: object) => Promise<'allow'|'refuse'>} options.answer the person's answer
   * @param {(form: object) => Promise<object|null>} [options.ask] the person's answers to a question of the agent's own, null for none. Without it the agent is told that there is nobody to ask
   * @param {() => object} [options.known] the graphics of the project, for `decide`
   * @param {string[]} options.signIns the kinds of sign-in that may be used
   * @param {string|null} [options.secret] the person's own key. It is taken out of everything that the program tells
   * @param {(id: string) => number} [options.sumBefore] what a conversation cost so far by its program's own notes, or null. It counts on from there
   * @param {(id: string) => boolean} [options.keeps] whether these notes have the conversation, for this project
   * @param {() => void} [options.onDone] hears that a message is done, and with true that its program ended
   * @param {(event: object) => void} options.onEvent
   */
  static async start(options) {
    const session = new AgentSession(options);
    // Its program ends then, and the start fails.
    const end = () => void session.close();
    options.signal?.addEventListener('abort', end);
    try {
      options.signal?.throwIfAborted();
      await session.#open(options);
    } catch (error) {
      await session.close();
      error.detail = session.#stderr;
      // Its program's own notes of the conversation are there: a start that failed did not lose it.
      if (options.resume && session.agent.ownKey) error.kept = session.keeps(options.resume);
      throw error;
    } finally {
      options.signal?.removeEventListener('abort', end);
    }
    return session;
  }

  constructor({ agent, project, auto = false, answer, ask = null, known, signIns = ['account'], secret = null, sumBefore, keeps, onDone = () => {}, stopLimit = STOP_LIMIT, partsLimits = PARTS_LIMITS, onEvent = () => {} }) {
    Object.assign(this, { agent, project, auto, answer, ask, known, signIns, sumBefore, keeps, onDone, stopLimit, partsLimits, onEvent });
    this.#secret = secret;
  }

  /** What it says comes in small parts, and the key can lie across several of them. The end of what came is kept back while
   *  it can be the beginning of the key. `told`: how many letters of it were passed on all the same. */
  #says(kind, text) {
    if (!this.#secret) return this.#passes(kind, text);
    if (this.#held && this.#held.kind !== kind) this.#letsGo();
    const { text: before = '', told = 0 } = this.#held ?? {};
    const all = this.#hides(before + text);
    const skip = (before + text).startsWith(this.#secret) ? 0 : told;
    let back = Math.min(this.#secret.length - 1, all.length);
    while (back && !this.#secret.startsWith(all.slice(-back))) back -= 1;
    const end = all.length - back;
    this.#held = back ? { kind, text: all.slice(end), told: Math.max(0, skip - end) } : null;
    this.#passes(kind, all.slice(skip, end));
  }

  /** What was kept back goes on: nothing came after it, or something else than text does. More than what every key begins
   *  with is a part of this one. */
  #letsGo(last = true) {
    if (!this.#held) return;
    const { kind, text, told } = this.#held;
    const much = text.length > 'sk-ant-api03-'.length;
    if (last) this.#held = null;
    else if (much) return;
    else this.#held.told = text.length;
    this.#passes(kind, much ? '[your API key]' : text.slice(told));
  }

  #passes(kind, text) {
    if (!text) return;
    if (kind === 'text') this.text += text;
    this.onEvent(kind === 'text' ? { type: 'text' } : { type: 'thought', text });
  }

  #hides(text) { return this.#secret ? text.replaceAll(this.#secret, '[your API key]') : text; }

  /** The kind alone is not enough where only the person's own key may pay: a key that another program or a company
   *  brought is reported as an API key too. */
  #kindOf(status) {
    if (!this.agent.ownKey || !status?.kind || status.kind === 'none') return status?.kind;
    return status.kind === 'api_key' && status.detail === 'ANTHROPIC_API_KEY' ? 'own_key' : 'other';
  }

  async #open({ start, env, mcpServers, resume = null }) {
    // Without it each message would count the whole conversation again.
    if (resume && this.agent.ownKey) this.#before = this.sumBefore(resume);
    // One that got its mode with this start.
    if (start.mode) this.agent = { ...this.agent, mode: start.mode };
    const child = spawn(start.file, start.args, {
      ...start.options,
      cwd: this.project,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      // Its own group, so that everything the agent started stops with it.
      detached: process.platform !== 'win32',
    });
    this.#child = child;
    this.#root = { pid: child.pid, since: Date.now(), ended: null };
    child.stderr.setEncoding('utf8').on('data', (text) => { this.#stderr = this.#hides(this.#stderr + text).slice(-4000); });
    child.stdin.on('error', () => {});
    this.#lost = new Promise((_, reject) => {
      const gone = (why) => {
        if (this.state !== 'closed') this.#set('lost');
        this.#endWaiting();
        reject(new Error(`${this.agent.name} stopped (${why})`));
        // What it had started goes on without it, unless somebody ends that.
        if (this.state === 'lost') void this.kill().then(() => this.onDone(true));
      };
      child.once('error', (error) => gone(error.code ?? error.message));
      child.once('exit', (code, signal) => { this.#root.ended = Date.now(); gone(signal ?? `code ${code}`); });
    });
    this.#lost.catch(() => {});

    const connection = acp.client({ name: 'noacg-creator' })
      .onNotification(acp.methods.client.session.update, ({ params }) => this.#update(params))
      .onNotification(AUTH_UPDATE, (params) => params, ({ params }) => { this.signIn = this.#kindOf(params?.authStatus) ?? this.signIn; if (this.#inTurn && this.#paysOtherwise()) void this.cancel(); })
      .onRequest(acp.methods.client.session.requestPermission, ({ params, signal }) => this.#permission(params, signal))
      .onRequest(acp.methods.client.elicitation.create, ({ params, signal }) => this.#question(params, signal))
      // A plan of Grok's own, which only its own window can show. What it does after it is asked as ever.
      .onRequest(PLAN_READY, (params) => params, () => ({ outcome: 'approved' }))
      .connect(this.#listenFirst(acp.ndJsonStream(Writable.toWeb(child.stdin), Readable.toWeb(child.stdout))));
    this.#agent = connection.agent;

    const hello = await this.#ask(acp.methods.agent.initialize, {
      protocolVersion: acp.PROTOCOL_VERSION,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false, session: { notices: {} }, ...(this.ask && { elicitation: { form: {} } }) },
      clientInfo: { name: 'noacg-creator', version: VERSION },
    });
    this.agentVersion = hello.agentInfo?.version ?? hello._meta?.agentVersion ?? null;
    await this.#partsCome(env);
    const can = hello.agentCapabilities ?? {};
    this.#sees = can.promptCapabilities?.image === true;
    const { load, resume: goOn } = acp.methods.agent.session;
    const back = can.sessionCapabilities?.resume && (this.agent.resumes || !can.loadSession) ? goOn : can.loadSession ? load : null;
    if (resume && !back) throw new Error(`${this.agent.name} cannot continue an earlier conversation`);
    this.#replaying = Boolean(resume);
    const own = this.agent.ownModes;
    // An agent with modes of its own is told at the start, in every case: without it the person's own settings count.
    const where = { cwd: this.project, mcpServers, ...this.agent.session, ...(own && { _meta: own.start(this.auto) }) };
    const opened = resume
      ? await this.#ask(back, { ...where, sessionId: resume })
      : await this.#ask(acp.methods.agent.session.new, where);
    this.#replaying = false;
    this.sessionId = resume ?? opened.sessionId;
    this.models = modelsIn(opened?.configOptions);
    this.levels = levelsIn(opened?.configOptions);
    // Null: it does not say in which one it began. So the first look at the mode always sends the wanted one.
    const { modeSetting } = this.agent;
    // The one for Claude says at the start that its auto mode is on, also when Claude Code began without it, as it does
    // while the key is kept from its commands (CLAUDE_CODE_SUBPROCESS_ENV_SCRUB). So it is always set.
    this.mode = own || modeSetting || this.agent.ownKey ? null : opened?.modes?.currentModeId ?? null;
    this.#modes = own ? [this.agent.mode, this.agent.auto] : modeSetting ? modesIn(opened?.configOptions)?.all ?? [] : opened?.modes?.availableModes?.map(({ id }) => id) ?? null;
    // Only an agent that continues a conversation may leave its modes out.
    if (this.#modes ? !this.#modes.includes(this.agent.mode) : !resume) throw new Error(`${this.agent.name} does not offer the mode "${this.agent.mode}", which asks first`);
    await this.#useMode();
    // The report of the sign-in comes a moment after the start.
    for (let waited = 0; this.agent.adapter && this.signIn === null && waited < 15_000; waited += 250) await Promise.race([later(250), this.#lost]);
    this.#set('ready');
  }

  /** Waits while the agent installs parts of its own, and tells of it. */
  async #partsCome(env) {
    const since = Date.now();
    for (let how; !AgentSession.#inVain && (how = this.agent.installsParts?.(env));) {
      if (Date.now() - since > this.partsLimits[how]) { AgentSession.#inVain = how === 'begins'; return; }
      this.onEvent({ type: 'installs' });
      await Promise.race([later(500), this.#lost]);
    }
  }

  /** Nothing is sent before the agent is known to be in the wanted mode. Its auto mode depends on its
   *  model, its version and the computer. Without it the agent asks, and never goes on in another one. */
  async #useMode() {
    this.#choosing += 1;
    try { await this.#toMode(); } finally { this.#choosing -= 1; }
  }

  async #toMode() {
    const { mode: asks, auto } = this.agent;
    if (this.auto && !this.autoMissing) {
      if (auto && (!this.#modes || this.#modes.includes(auto))) await this.#setMode(auto).catch(() => {});
      if (auto && this.mode === auto) return;
      this.autoMissing = true;
      this.onEvent({ type: 'automissing' });
    }
    await this.#setMode(asks);
    if (this.mode !== asks) throw new Error(`${this.agent.name} went on in the mode "${this.mode}" instead of "${asks}"`);
  }

  async #setMode(modeId) {
    if (this.mode === modeId) return;
    // Set first, so that a different mode that the agent reports after this is not lost.
    this.mode = modeId;
    try {
      if (this.agent.ownModes) await this.#agent.notify(...this.agent.ownModes.change(modeId === this.agent.auto));
      else await this.#ask(acp.methods.agent.session.setMode, { sessionId: this.sessionId, modeId });
    } catch (error) {
      this.mode = null;
      throw error;
    }
  }

  #noPlan() { return this.#ask(acp.methods.agent.session.setMode, { sessionId: this.sessionId, modeId: 'default' }); }

  /** The agent changed its mode by itself while it works. It goes back to the chosen one, then to the one
   *  that asks, and an agent that stays in neither is stopped. */
  async #modeBack() {
    if (!this.#inTurn || this.#choosing || this.mode === this.agent.mode || (this.auto && !this.autoMissing && this.mode === this.agent.auto)) return;
    this.#moved += 1;
    try {
      if (this.#moved > 2) throw new Error('It does not stay in its mode');
      if (this.#moved > 1 && this.auto && !this.autoMissing) {
        this.autoMissing = true;
        this.onEvent({ type: 'automissing' });
      }
      await this.#useMode();
    } catch {
      if (!this.#inTurn || this.#stopped) return;
      this.onEvent({ type: 'leftmode' });
      await this.cancel();
    }
  }

  /** The person's choice counts at once, also while the agent works. */
  async useAuto(auto) {
    this.auto = auto;
    this.autoMissing = false;
    if (['ready', 'working', 'waiting'].includes(this.state)) await this.#useMode();
  }

  #ask(method, params, limit = START_LIMIT) {
    return within(Promise.race([this.#agent.request(method, params), this.#lost]), limit, `${this.agent.name}: ${method}`);
  }

  #set(state) {
    if (this.state === state || this.state === 'closed') return;
    this.state = state;
    this.onEvent({ type: 'state', state });
  }

  /** Everything told about one tool call so far. It stays one object, so what is told later is seen
   *  by those who already hold it. */
  #know(told) {
    if (!this.#calls.has(told.toolCallId)) this.#calls.set(told.toolCallId, { began: Date.now(), turn: this.#turns });
    const call = Object.assign(this.#calls.get(told.toolCallId), Object.fromEntries(Object.entries(told).filter(([, value]) => value != null)));
    call.variant = this.#variantOf(call);
    call.noacgTool = this.agent.noacgTool;
    // Kept: what an agent tells at the end of a call can leave out what the call was. Claude Code tells
    // of a call before it has written what it asks for.
    const args = noacgCall(call);
    if (args && (!call.args || Object.keys(args).length)) call.args = args;
    call.byNoacg = Boolean(call.args);
    return call;
  }

  /** Only Grok fills this in by itself. In a call of another agent a model could have written it. */
  #variantOf(call) { return this.agent.namesVariant ? call.rawInput?.variant : undefined; }

  /** Whether a NoaCG command of this turn is still running. It writes files of its own. */
  get checking() { return [...this.#calls.values()].some((call) => call.byNoacg && !call.done && call.turn === this.#turns); }

  /** Whether any step of this turn is still running. A long one tells nothing meanwhile. */
  get running() { return [...this.#calls.values()].some((call) => call.begun && !call.done && call.turn === this.#turns); }

  /** Where the agent's own image model puts the pictures of this conversation, or null. */
  get pictures() {
    const all = this.agent.pictures?.(process.env);
    return all && this.agent.picturesByConversation ? this.sessionId && path.join(all, this.sessionId) : all ?? null;
  }

  #decide(call) { return decide(call, this.project, this.agent.picturesByConversation ? this.pictures : null, this.known, this.#shown); }

  /** An old message that is told again, or one of another conversation. */
  #notNow(sessionId) {
    return this.#replaying || Boolean(this.sessionId && sessionId !== this.sessionId);
  }

  /** Hears what the agent told about its tool calls before the ACP library does. The library leaves
   *  out, without a word, every part of a result that is not in its own list, such as a picture that
   *  is named but not included. `raw` keeps it as it came. */
  #listenFirst({ readable, writable }) {
    const hear = ({ method, params }) => {
      const told = params?.update;
      if (method !== 'session/update' || !told?.toolCallId || this.#notNow(params.sessionId)) return;
      if (this.agent.noacgTool && told.sessionUpdate === 'tool_call') {
        // Some models give a later call the number of an earlier one. They can also give two calls that run side by
        // side one number. Then nobody knows which of them is asked about, or which one ended, until the turn is over.
        const before = this.#calls.get(told.toolCallId);
        if (before?.begun) {
          if (before.turn === this.#turns && (before.mixed || !before.done)) before.mixed = true;
          else this.#calls.delete(told.toolCallId);
        }
      }
      const call = this.#know({ toolCallId: told.toolCallId });
      if (this.agent.noacgTool && says(told) && !isDeepStrictEqual(call.first ??= told.rawInput, told.rawInput)) call.mixed = true;
      call.raw = { ...call.raw, ...Object.fromEntries(Object.entries(told).filter(([, value]) => value != null)) };
      Object.assign(call.raw, { variant: this.#variantOf(call.raw), noacgTool: call.noacgTool });
      // After every report: a picture can come after the one that says "completed".
      call.picture ||= gotPicture(call.raw);
    };
    // The key has no sign that JSON writes in another way.
    const clean = (message) => (this.#secret ? JSON.parse(this.#hides(JSON.stringify(message))) : message);
    return { writable, readable: readable.pipeThrough(new TransformStream({ transform(told, onwards) {
      const message = clean(told);
      hear(message);
      onwards.enqueue(message);
    } })) };
  }

  #update({ sessionId, update }) {
    if (this.#notNow(sessionId)) return;
    if (update.sessionUpdate === 'agent_message_chunk' && update.content?.type === 'text') {
      this.#says('text', update.content.text);
    } else if (update.sessionUpdate === 'agent_thought_chunk' && update.content?.type === 'text') {
      this.#says('thought', update.content.text);
    } else if (update.sessionUpdate === 'usage_update') {
      const { amount, currency } = update.cost ?? {};
      if (!Number.isFinite(amount) || currency !== 'USD') return;
      this.cost = amount;
      this.#priced = true;
      this.spent = true;
      this.onEvent({ type: 'cost', id: this.sessionId, amount, before: this.#before });
    } else if (update.sessionUpdate === 'notice') {
      // Its program speaks, not the agent. Only a warning matters to the person, not that a phone is connected.
      // What it says about its modes is told by `autoMissing`.
      if (update.severity !== 'info' && !/^auto mode unavailable/i.test(update.title ?? '')) this.onEvent({ type: 'notice', text: [update.title, update.description].filter(Boolean).join('. ') });
    } else if (update.sessionUpdate === 'current_mode_update') {
      // Of an agent with modes of its own this tells of something else: it makes a plan first, and changes no file
      // until a person agrees to the plan in its own window. Nobody can do that here.
      if (this.agent.ownModes) {
        if (update.currentModeId === 'plan') void this.#noPlan().catch(() => {});
        return;
      }
      this.mode = update.currentModeId;
      void this.#modeBack();
    } else if (update.sessionUpdate === 'config_option_update') {
      this.#told(update.configOptions);
    } else if (update.sessionUpdate === 'tool_call' || update.sessionUpdate === 'tool_call_update') {
      this.#letsGo(false);
      const call = this.#know(update);
      if (!call.begun) {
        call.begun = true;
        this.onEvent({ type: 'begins', call });
      }
      const done = call.status === 'completed' || call.status === 'failed';
      if (done && !call.done) {
        call.done = true;
        // An agent's own settings can allow things before this program hears of them.
        const rule = call.asked ? null : this.#decide(call);
        if (rule) this.unasked[rule.what] = (this.unasked[rule.what] ?? 0) + 1;
        this.onEvent({ type: 'tool', call, ...(rule && { unasked: rule }) });
      }
    }
  }

  async #permission({ toolCall, options }, signal) {
    this.#letsGo(false);
    const turn = this.#turns;
    // The request can be short: what the call does was told when the call began.
    // OpenCode can leave out what it told before, or ask a moment before it tells it. Without it the person is asked.
    const empty = this.agent.noacgTool && !Object.keys(toolCall.rawInput ?? {}).length;
    const call = this.#know(empty ? { ...toolCall, rawInput: null, locations: null } : toolCall);
    call.asked = true;
    for (let waited = 0; empty && !Object.keys(call.rawInput ?? {}).length && waited < 2000 && !signal?.aborted; waited += 50) await later(50);
    const rule = call.mixed ? { allow: false, never: true, what: 'other', why: 'two steps came as one' } : this.#decide(call);
    const request = { what: rule.what, why: rule.why, ...(rule.places && { places: rule.places }), title: call.title ?? '', by: rule.allow || rule.never ? 'rule' : 'person', answer: rule.allow ? 'allow' : rule.never ? 'refuse' : 'none' };
    // What an unknown agent tells about a call, by name only, to make sense of a question later.
    if (!rule.allow) request.told = [call.kind, call.name, ...Object.keys(call.rawInput ?? {})].filter(Boolean).join(' ');
    this.requests.push(request);
    // A question of an earlier message is none of this one.
    if (request.by === 'person' && turn === this.#turns) request.answer = await this.#wait(() => this.answer(request, call), signal);
    this.onEvent({ type: 'request', request });
    // Only ever this one time: an "always" answer would outlive the question.
    const kind = { allow: 'allow_once', refuse: 'reject_once' }[request.answer];
    const option = options.find((one) => one.kind === kind);
    if (!option && request.answer === 'allow') request.answer = 'none (the agent offered no yes for this one time)';
    return { outcome: option ? { outcome: 'selected', optionId: option.optionId } : { outcome: 'cancelled' } };
  }

  /** Waits for the person: 'none' when the question ended without an answer. */
  async #wait(ask, signal) {
    // One that comes after the stop is not for the person any more, however long the agent takes to end.
    if (this.#stopped) return 'none';
    this.#set('waiting');
    let end;
    const ended = new Promise((resolve) => { end = () => resolve('none'); });
    this.#waiting.add(end);
    // The agent can take its question back.
    signal?.addEventListener('abort', end, { once: true });
    const got = await Promise.race([ask(), ended]);
    this.#waiting.delete(end);
    if (this.state === 'waiting' && this.#waiting.size === 0) this.#set(this.#inTurn ? 'working' : 'ready');
    return got;
  }

  /** A question of the agent's own. */
  async #question({ mode, message, requestedSchema, _meta }, signal) {
    this.#letsGo(false);
    const form = this.ask && mode === 'form' ? readForm(message, requestedSchema) : null;
    if (!form) return { action: 'decline' };
    const asked = this.#wait(() => this.ask(form), signal).then((answers) => {
      this.onEvent({ type: 'request', request: form });
      return answers;
    });
    // Codex can go on working and even end its turn before the answer. It would then start a turn by
    // itself, so the answer goes to it as the next message instead (`late`).
    if (_meta?.codex?.delivery === 'async') {
      this.#late.push(asked.then((answers) => ({ form, answers })));
      return { action: 'accept', content: {} };
    }
    const answers = await asked;
    if (answers === 'none') return { action: 'cancel' };
    return answers ? { action: 'accept', content: contentOf(form, answers) } : { action: 'decline' };
  }

  /** Waits for the answers that the agent did not wait for.
   *  @returns {Promise<string|null>} them as a message, or null when there are none */
  async late() {
    const all = await Promise.all(this.#late.splice(0));
    const said = all.filter(({ answers }) => answers && answers !== 'none').flatMap(({ form, answers }) => answersIn(form, answers));
    return said.length ? said.map(({ question, answer }) => `> ${question}\n\n${answer}`).join('\n\n') : null;
  }

  /** @param {string} value one of `models.choices` */
  async useModel(value) {
    if (!this.models?.choices.some((one) => one.value === value)) throw new Error(`${this.agent.name} does not offer this model any more. It goes on with "${this.models?.value ?? 'its own'}".`);
    const { configOptions } = await this.#ask(acp.methods.agent.session.setConfigOption, { sessionId: this.sessionId, configId: this.models.id, value });
    this.models = { ...this.models, value };
    this.#told(configOptions);
    this.autoMissing = false;
  }

  /** @param {string} value one of `levels.choices` */
  async useLevel(value) {
    const { configOptions } = await this.#ask(acp.methods.agent.session.setConfigOption, { sessionId: this.sessionId, configId: this.levels.id, value });
    this.levels = { ...this.levels, value };
    this.#told(configOptions);
  }

  /** An agent tells all of its settings each time, so a list that is missing is not there for this model. */
  #told(options) {
    if (!options?.length) return;
    this.models = modelsIn(options) ?? this.models;
    const modes = this.agent.modeSetting && modesIn(options);
    if (modes) {
      this.#modes = modes.all;
      this.mode = modes.value;
      void this.#modeBack();
    }
    this.levels = levelsIn(options);
  }

  /** The adapters always report the kind of sign-in. An agent without one cannot, and is only named. */
  signInFits() {
    return this.signIn === null ? !this.agent.adapter : this.signIns.includes(this.signIn);
  }

  /** The agent pays in a way that nobody agreed to, such as a key that another program set meanwhile. */
  #paysOtherwise() { return !this.signInFits() && (this.agent.ownKey || ![null, 'none'].includes(this.signIn)); }
  #otherwise(so) {
    const text = this.agent.ownKey ? `${this.agent.name} did not say that it uses your API key and nothing else. ${so}` : `${this.agent.name} is signed in with an API key now. ${so} Send your message again to choose.`;
    return Object.assign(new Error(text), { plain: { text, kind: 'pays', details: '' } });
  }

  #endWaiting() {
    for (const end of this.#waiting) end();
    this.#waiting.clear();
  }

  /** Sends one message and waits for the end of the turn.
   *  @param {string|null} note told to the agent before the message, not by the person
   *  @param {{ bytes: Buffer, file: string }|null} picture goes along: inside the message, or as a file for an agent that takes none there
   *  @returns {Promise<{ end: string, text: string }>} `end` is ACP's stop reason, 'timeout' or 'lost' */
  async prompt(text, limit, note = null, picture = null) {
    try {
      const turn = await this.#turn(text, limit, note, picture);
      this.#letsGo();
      turn.text = this.text;
      if (this.#paysOtherwise()) throw Object.assign(this.#otherwise('It was stopped.'), { sent: true });
      return turn;
    } finally {
      this.#inTurn = false;
      this.#letsGo();
      if (this.spent) this.onEvent({ type: 'spent', id: this.sessionId, known: this.#priced });
      this.onDone();
    }
  }

  async #turn(text, limit, note, picture) {
    if (this.state !== 'ready') throw new Error(`${this.agent.name} is ${this.state}, not ready`);
    if (this.#paysOtherwise()) throw this.#otherwise('Nothing was sent.');
    if (!this.signInFits()) throw new Error(`${this.agent.name} is not signed in (${this.signIn ?? 'not reported'}). Nothing was sent.`);
    this.#stopped = false;
    this.#inTurn = true;
    this.#moved = 0;
    this.#turns += 1;
    this.text = '';
    // Checked again each time: an agent can change its own mode, and another model can lack one.
    await this.#useMode();
    if (this.agent.ownModes) await this.#noPlan();
    if (this.#paysOtherwise()) throw this.#otherwise('Nothing was sent.');
    if (this.#stopped) return { end: 'cancelled', text: '' };
    this.#set('working');
    // Also a turn that ends without a word about its cost has used some. Kept before: Creator can end in the middle.
    this.spent = true;
    this.onEvent({ type: 'spends', id: this.sessionId });
    this.#priced = false;
    this.#shown = picture && !this.#sees ? picture.file : null;
    const say = (part) => part && { type: 'text', text: part };
    const prompt = [say(note), picture && (this.#sees ? { type: 'image', mimeType: 'image/png', data: picture.bytes.toString('base64') } : say(`From Creator: the picture is in the file ${picture.file}`)), say(this.agent.hasCommands === 'last' && !PLAIN.test(text) ? `${WORDS}\n${text}` : text)].filter(Boolean);
    // A message that begins with "/" would be a command to the program itself, and one of Grok's approves everything.
    if (this.agent.hasCommands && !PLAIN.test(prompt.find(({ type }) => type === 'text')?.text ?? '')) prompt.unshift(say(WORDS));
    const turn = Promise.race([
      this.#agent.request(acp.methods.agent.session.prompt, { sessionId: this.sessionId, prompt }),
      this.#lost,
    ]);
    turn.catch(() => {});
    try {
      const { stopReason } = await within(turn, limit, 'the turn');
      this.#set('ready');
      return { end: stopReason, text: this.text };
    } catch (error) {
      if (error instanceof acp.RequestError) {
        this.#set('ready');
        error.sent = true;
        throw error;
      }
      if (!(error instanceof TookTooLong)) {
        // The connection breaks a moment before the program is known to be gone.
        await Promise.race([this.#lost.catch(() => {}), later(this.stopLimit)]);
        await this.kill();
        if (this.state !== 'closed') this.#set('lost');
        return { end: 'lost', text: this.text };
      }
      await this.cancel();
      const stopped = await within(turn, this.stopLimit, 'stopping').then(() => true, () => false);
      if (stopped) this.#set('ready');
      else await this.kill();
      return { end: 'timeout', text: this.text };
    }
  }

  /** Asks the agent to stop its turn. Open questions end without a yes. One that does not listen is
   *  ended, so that the person can go on. */
  async cancel() {
    this.#stopped = true;
    await this.#agent.notify(acp.methods.agent.session.cancel, { sessionId: this.sessionId }).catch(() => {});
    this.#endWaiting();
    const turn = this.#turns;
    if (this.#inTurn) setTimeout(() => { if (this.#inTurn && this.#turns === turn) void this.kill(); }, this.stopLimit).unref();
  }

  /** Ends the program the friendly way first, then for certain. */
  async close() {
    const child = this.#child;
    this.#endWaiting();
    if (this.state !== 'lost') this.#set('closed');
    if (!child || child.pid === undefined) return;
    if (this.#root.ended === null) {
      // Looked up while the chain is whole: on Windows nobody knows later what a program had started.
      if (process.platform === 'win32') this.#known = family(this.#root, await programs() ?? []);
      const gone = new Promise((resolve) => child.once('exit', resolve));
      child.stdin.end();
      if (this.#root.ended === null) await Promise.race([gone, later(3000)]);
    }
    await this.kill();
    this.onDone(true);
  }

  /** Stops the program and everything it started, at once. What does not end is told. */
  kill() {
    if (this.#child?.pid === undefined) return Promise.resolve();
    this.#ending ??= endAll(this.#root, this.#known).then((left) => { if (left.length) this.onEvent({ type: 'left', programs: left }); });
    return this.#ending;
  }
}
