// The agent programs: where the person's own copy is, whether it is new enough, and how it
// is started. Nothing here reads, stores or passes on a sign-in; the agent program does that.
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);

/** This program's own, as it tells the agents. */
export const VERSION = require('../package.json').version;

/** `mode` is always one that asks. `auto` is the agent's own mode in which it reviews each step that
 *  needs a permission, and asks only when it is not sure. Never one that approves everything.
 *  `keys` are the settings of the person's own that lead to a paid account, when its program reads them. */
export const AGENTS = {
  codex: {
    id: 'codex',
    name: 'Codex',
    // Its desktop app alone is not enough.
    program: 'Codex for the terminal',
    command: 'codex',
    minVersion: '0.179.0',
    mode: 'read-only',
    auto: 'agent',
    // No `keys`: its program takes none from the computer's settings, tried with 0.179.0. A person who pays
    // by use signs in to it with their key.
    adapter: '@agentclientprotocol/codex-acp',
    pathVar: 'CODEX_PATH',
    usesGit: true,
    needs: 'Needs ChatGPT Plus or a larger plan',
    company: 'OpenAI',
    uses: 'https://help.openai.com/en/articles/5722486-how-your-data-is-used-to-improve-model-performance',
    install: 'https://learn.chatgpt.com/docs/codex/cli',
    // From https://github.com/openai/codex#readme: the page above leaves out the one for Windows.
    get: { win32: 'powershell -ExecutionPolicy ByPass -c "irm https://chatgpt.com/codex/install.ps1 | iex"', other: 'curl -fsSL https://chatgpt.com/codex/install.sh | sh' },
    update: 'codex update',
    // It gives an outside tool one second, and then answers the first message without it. NoaCG's tools take
    // longer on a slow computer, or while a virus scanner looks at them. The wait ends when they are there.
    session: { _meta: { mcpStartupAwaitTimeoutMs: 60_000 } },
    // Its other way to continue a conversation, which also tells all of it again, does not wait.
    resumes: true,
    signIn: 'Open a terminal, run "codex login" and choose ChatGPT.',
    ways: [{ name: 'Sign in', args: ['login'], is: true }],
    levels: ['debug', 'models', '--bundled'],
    // For a person who set no level anywhere: at a low one a scoreboard's Undo was wrong, and nobody saw its period change.
    // Only tried with that model. The others begin with their own.
    begins: { level: 'medium', models: /\bastra\b/i },
    suggests: /\bastra\b/i,
    signedIn: { args: ['login', 'status'], yes: /Logged in using ChatGPT/i, no: /Not logged in/i, key: /Logged in using an API key/i },
    // Where its image model puts what it makes.
    pictures: (env) => path.join(env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'generated_images'),
    // In the mode that asks, its program tells the model that it can only read files, and one took that for the end. An
    // edit works all the same, and a command that writes brings the question (tried with 0.179.0).
    whenAsking: 'From Creator: you can make and change files in this project, also where your session says that it only permits reading. Edit them with apply_patch, and use the noacg tool: both work here. For a command that has to write, ask for the permission with the parameter of that command, and the person gets the question. Do not stop because of read-only access.',
    brief: 'Asks before some steps.',
    asks: 'makes graphics, searches the web and runs protected commands without asking. It asks before a command goes outside that protection.',
    unprotected: 'Codex keeps its commands in a sandbox, which holds them back from the rest of your computer. A command that you allow runs outside it, and can do anything your account can.',
  },
  antigravity: {
    id: 'antigravity',
    name: 'Antigravity',
    program: 'Antigravity for the terminal',
    command: 'agy',
    minVersion: '1.5.0',
    mode: 'default',
    auto: 'auto',
    suggests: /\bneon\b/i,
    // The last one makes it bill a Google Cloud project.
    keys: /^(GEMINI_|GOOGLE_|AGY_ADC_AUTH$)/i,
    // It has no setting that leaves out what a project's folder brings (src/brought.mjs).
    readsFolder: true,
    // Links that lead out of the folder are asked about before it works there (src/brought.mjs).
    followsLinks: true,
    usesGit: true,
    args: ['acp', '--process-per-session'],
    needs: 'Needs a Google account. The free plan has a weekly limit',
    company: 'Google',
    uses: 'https://antigravity.google/terms',
    install: 'https://antigravity.google/docs/getting-started?tab=cli',
    get: { win32: 'irm https://antigravity.google/cli/install.ps1 | iex', other: 'curl -fsSL https://antigravity.google/cli/install.sh | bash' },
    update: 'agy update',
    signIn: 'Open a terminal and run "agy login".',
    // It opens the browser by itself, for every kind of Google account. The older one takes a code from the page, and
    // only personal accounts.
    ways: [{ name: 'Sign in', args: ['login'], since: '1.5.28', before: ['acp', '--login'], is: true }],
    // It says it with its exit code alone, and an older one could take this for a wish to sign in.
    signedIn: { args: ['login', '--status'], since: '1.5.28' },
    // Each conversation has a folder of its own in it. The others belong to other work of the person.
    pictures: () => path.join(os.homedir(), '.gemini', 'antigravity-cli', 'brain'),
    picturesByConversation: true,
    // It took the smallest sizes that the check lets through for the sizes to use. The other one does not.
    advice: '- Television is watched from across a room and on phones. On the 1920 by 1080 picture, make names and headlines about 60 pixels or more, and the lines under them 34 or more. The size that the check lets through is the smallest that can be read, not a good one. Let a long text take a second line before it gets smaller. An opening, a closing screen and a list of results may fill the whole picture.',
    brief: 'Asks before every command.',
    asks: 'makes graphics and searches the web without asking. It asks before every command.',
    unprotected: 'A command that you allow can do anything your account can. Not known yet how far Antigravity holds a command that you allow. It also does not tell which kind of account it is signed in with.',
  },
  grok: {
    id: 'grok',
    name: 'Grok',
    program: 'Grok Build',
    command: 'grok',
    minVersion: '1.0.122',
    mode: 'ask',
    auto: 'auto',
    // It names no modes over ACP, and takes them in a way of its own. `yoloMode` is the one that approves everything:
    // it is ruled out by name each time, because a person's own settings can start every conversation in it.
    ownModes: {
      // With the last one it waits for NoaCG's tools before the first message, for up to two minutes and not for two seconds.
      start: (auto) => ({ yoloMode: false, autoMode: auto, startupHints: { deliveryTools: ['noacg__noacg'] } }),
      change: (auto) => ['_x.ai/yolo_mode_changed', { yolo_mode: false, auto_mode: auto, permission_mode: auto ? 'auto' : 'ask' }],
    },
    // No `keys`: with a sign-in and a key it pays with the sign-in, so a choice of the key would not hold.
    usesGit: true,
    namesVariant: true,
    hasCommands: true,
    // Not the program that a terminal of the person's may share, whose settings are not known here.
    args: ['--no-auto-update', 'agent', '--no-leader', 'stdio'],
    // Hooks and outside tools that a project's folder brings along stay off unless the person trusted that folder in Grok.
    // Without the second one the settings of Claude Code on this computer count too, and one of them approves everything.
    // Its own way to make a plan first, and its own questions, need answers that Creator cannot give.
    env: { GROK_FOLDER_TRUST: '1', _GROK_CLAUDE_MARKER_OVERRIDE: '1', GROK_ASK_USER_QUESTION: '0' },
    needs: 'Needs a Grok account. The free plan is enough for about one graphic',
    company: 'xAI',
    uses: 'https://x.ai/legal/privacy-policy',
    // https://x.ai/legal/brand-guidelines, of 14 February 2025. It names text and images, and not graphics that Grok makes as code.
    credit: 'The free Grok plan is enough for about one graphic. If you show a picture or text that Grok itself made, xAI asks for a visible “Created with Grok”.',
    install: 'https://docs.grok.com/build/overview',
    get: { win32: 'irm https://x.ai/cli/install.ps1 | iex', other: 'curl -fsSL https://x.ai/cli/install.sh | bash' },
    update: 'grok update',
    signIn: 'Open a terminal and run "grok login".',
    ways: [{ name: 'Sign in', args: ['login'], is: true }],
    // It ends with 0 in both cases, so its words count. It also says no when a sign-in only has to be renewed, which it
    // does by itself: a no is sure only where no sign-in is kept.
    signedIn: { args: ['models'], yes: /You are logged in with/i, no: /not authenticated/i, kept: (env) => path.join(env.GROK_HOME || path.join(os.homedir(), '.grok'), 'auth.json'), key: /XAI_API_KEY|its own API key|deployment key/i },
    asks: 'makes graphics, searches the web and runs harmless commands, such as looking around or making a folder, without asking. It asks before other commands.',
    unprotected: 'A command that you allow can do anything your account can.',
  },
  opencode: {
    id: 'opencode',
    name: 'OpenCode',
    program: 'OpenCode for the terminal',
    command: 'opencode',
    minVersion: '1.19.6',
    // What it calls an agent is a mode here, and none of its own asks. So it gets one with every start (`openCode`).
    // It has no `auto`: the only other way approves everything.
    ownMode: openCode,
    installsParts,
    // It tells of its modes among its settings.
    modeSetting: true,
    noacgTool: 'noacg_noacg',
    hasCommands: true,
    usesGit: true,
    // Its variables do not keep it from running what a project's folder brings (src/brought.mjs), tried with 1.19.6.
    readsFolder: 'opencode',
    followsLinks: true,
    // It takes a provider that nobody chose for each of these that it finds.
    without: /^(AWS|GOOGLE|GCP|GCLOUD|VERTEX|AZURE|CLOUDFLARE|SNOWFLAKE|DATABRICKS|NEON|PRIVATEMODE|CLARIFAI|OTEL)_|(^|_)(API_?KEY|KEY|PAT|TOKEN|SECRET|PASSWORD|CREDENTIALS?)(_|$)|APIKEY/i,
    // The person's own settings could open its server to the network.
    args: ['acp', '--hostname=127.0.0.1', '--port=0', '--no-mdns'],
    // Since its version 2 it does not know these, and serves only this computer, whatever the person's settings say. It
    // installs no parts of its own before the first message either (tried with 2.7.0).
    later: { since: '2.0.0', args: ['acp'], ownMode: () => openCode(KEEPS_ASKING), installsParts: null },
    // It begins with a model of its own service when the person set none, also beside one that they connected.
    ownService: { models: /^opencode\//, about: 'OpenCode chose this model of its own service. It may be free, and free models may use what you send to improve themselves.' },
    unknown: 'Installed. Its free models need no account. Connect a provider to use others',
    needs: 'Needs a model that you connect in OpenCode, or one of its free ones',
    company: 'the company behind the model that you choose',
    uses: 'https://opencode.ai/docs/zen#privacy',
    credit: 'Some models cost money for each use. Free ones may use what you send to improve themselves.',
    install: 'https://opencode.ai/docs',
    get: { win32: 'npm install -g opencode-ai', other: 'curl -fsSL https://opencode.ai/install | bash' },
    update: 'opencode upgrade',
    signIn: 'Open a terminal and run "opencode auth login".',
    ways: [{ name: 'Connect a provider', args: ['auth', 'login', '--standalone'], since: '2.0.0', before: ['auth', 'login'], is: true }],
    // It fetches its list first and says nothing meanwhile. Only letters and signs that mean nothing in a command.
    hint: ['OpenCode now fetches its list of providers. That can take a few minutes.', 'Choose one there and follow its steps. For OpenCode itself, sign in at opencode.ai/auth,', 'make a key on that page and paste it here. Only OpenCode gets it, not NoaCG Creator.'],
    during: 'Go on in the window that opened. Its list of providers can take a few minutes to come',
    // Without any it may still have a model on this computer or a free one, so a no is never sure.
    // The newer one leaves a server of its own running unless it is told to stand alone.
    signedIn: { args: ['auth', 'list', '--standalone'], since: '2.0.0', before: ['auth', 'list'], yes: /(^|\D)[1-9]\d* credentials?\b|\sstored\s*$/im, no: /(?!)/ },
    asks: 'makes graphics without asking, and searches the web where its model can. It asks before it opens a web page or a file outside this project. It cannot run commands here.',
    unprotected: 'Keys that are set only for this computer, and not in OpenCode, are not passed on to it.',
  },
};

// Another number than the one in FORMER: what a project did with a person's plan never goes on with a key by itself.
AGENTS['claude-key'] = {
  id: 'claude-key',
  // Anthropic's rules for a product with an agent in it: the agent is "Claude", its program is Claude Code.
  name: 'Claude',
  program: 'Claude Code',
  // Only the person's own API key pays, and Creator gets the program itself (src/claude.mjs, src/part.mjs).
  ownKey: true,
  // It looks for one in the last part of a message, whatever comes before.
  hasCommands: 'last',
  mode: 'default',
  auto: 'auto',
  adapter: '@agentclientprotocol/claude-agent-acp',
  // Git's settings in a folder can name programs, and "git status" is one of the commands it runs by itself.
  usesGit: true,
  // A new start of its program forgets the level of the conversation.
  forgetsLevel: true,
  // The level that Anthropic says to start with, for these two.
  begins: { level: 'medium', models: /\b(opus|sonnet)\b/i },
  suggests: /\bopus\b/i,
  needs: 'Needs your own Anthropic API key',
  company: 'Anthropic',
  uses: 'https://code.claude.com/docs/en/data-usage',
  install: 'https://platform.claude.com/keys/api-keys',
  signIn: 'Add your API key in Settings.',
  ways: [{ name: 'Add your API key', is: 'key' }],
  brief: 'Asks before some steps.',
  asks: 'makes graphics without asking. It asks before it uses the web or runs most commands.',
  unprotected: 'A command that you allow can do anything your account can.',
  more: `Each message is billed by use to your Anthropic account. It runs simple commands that only read, such as a list of files, without asking. A command that you allow can do anything your account can.${process.platform === 'win32' ? ' Claude Code has no shell protection on Windows.' : ''}${process.platform === 'linux' ? ' On Linux, a command that it runs can also read your API key.' : ''} Your own skills and settings for Claude Code are not used here.`,
  advice: '- Your program has no image model, so you cannot make a photo or anything like one.',
};

/** The names of agents that Creator worked with once. Their chats are still there. */
export const FORMER = { claude: 'Claude' };

/** What the window says about an agent: `brief` always, and the others when a person asks for more. */
export const rules = (agent, auto = false) => ({
  brief: auto ? 'Works by itself.' : agent.brief ?? 'Asks before some steps.',
  rules: `${auto ? `${agent.name} works by itself. It asks only when a step looks risky.` : `${agent.name} ${agent.asks}`} It can be wrong, so check names and numbers.`,
  more: `${auto ? 'It checks each step itself, and can judge one wrongly. ' : ''}${agent.ownKey ? '' : 'Its own settings can let it do more without asking. '}${agent.more ?? agent.unprotected} The NoaCG tool that it gets here is not signed in to your library.${agent.credit ? ` ${agent.credit}` : ''}`.trim(),
});

/** Inside the window, this program is Electron. With this it runs a script as Node does. */
export const AS_NODE = process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {};

/** Any of these would send the work to a paid account instead of the person's subscription, or to
 *  another server, without a word. They reach an agent only when the person chose that for it. */
export const PAID = /^(ANTHROPIC_(API_KEY|AUTH_TOKEN|BASE_URL|BEDROCK_BASE_URL|VERTEX_BASE_URL|CUSTOM_HEADERS)|CLAUDE_CODE_USE_\w+|OPENAI_\w+|CODEX_API_KEY|CODEX_ACCESS_TOKEN|MODEL_PROVIDER|DEFAULT_AUTH_REQUEST|GEMINI_\w*KEY|GOOGLE_API_KEY|GOOGLE_GENAI_USE_\w+|AGY_ADC_AUTH|AI_GATEWAY_API_KEY|AWS_BEARER_TOKEN_BEDROCK|XAI_API_KEY|GROK_\w*(API_KEY|DEPLOYMENT_KEY|EXTRA_AUTH_KEY|BASE_URL|MODELS_LIST_URL|WS_URL|GATEWAY_URL|PROXY_URL)|GROK_AUTH_PROVIDER_\w+)$/i;
/** A key for the person's NoaCG library. With it the noacg command can send work out by itself. */
const LIBRARY = /^NOACG_AGENT_KEY$/i;
/** What a surrounding agent session or Node leaves behind and would change how the agent runs. Of Grok all of it but the
 *  folder with its sign-in and what a company's network needs, and all of OpenCode: such variables can hold whole settings, another sign-in or another server. */
const INHERITED = /^(OPENCODE_\w+|NODE_OPTIONS|CLAUDECODE|CLAUDE_PID|AI_AGENT|AGENT|CODEX_THREAD_ID|CODEX_CONFIG|CODEX_PATH|INITIAL_AGENT_MODE|CLAUDE_CODE_(EXECUTABLE|ENTRYPOINT|SESSION_\w+|SSE_PORT|REMOTE\w*)|CLAUDE_MODEL_CONFIG|_?GROK_(?!(HOME|EXTRA_CA_BUNDLE)$)\w+)$/i;

/** Creator signs in to NoaCG Studio by itself, in a folder of its own. */
let signIns = null;
export function keepSignInIn(folder) { signIns = folder; }
export const ownSignIn = () => (signIns ? { NOACG_CREDENTIALS_DIR: signIns } : {});

/** The environment for an agent, and the names (never the values) of the paid settings left out.
 *  @param {object|null} paid the agent that may use the person's own key
 *  @param {object|null} agent the one that it is for, when that is known */
export function agentEnv(base = process.env, paid = null, agent = null) {
  const env = {};
  const removed = [];
  for (const [name, value] of Object.entries(base)) {
    if ((PAID.test(name) && !paid?.keys?.test(name)) || agent?.without?.test(name)) removed.push(name);
    else if (!INHERITED.test(name) && !LIBRARY.test(name)) env[name] = value;
  }
  // Windows looks for a program in the folder where the agent works first, so a "git.exe" that came with
  // somebody's project would run in the place of the real one.
  if (process.platform === 'win32') env.NoDefaultCurrentDirectoryInExePath = '1';
  return { env, removed };
}

/** Whether this computer has a key set for this agent. Only its name is looked at. */
export const hasKey = (agent, base = process.env) => Object.keys(base).some((name) => base[name] && PAID.test(name) && agent.keys?.test(name) && !/(URL|HEADERS|PROVIDER|REQUEST)$/i.test(name));

/** The `noacg` command that an agent runs in a shell finds no sign-in there and can keep none, however
 *  it is written. It is not meant to save to a library or to run a show. A folder below a file can never
 *  be made. */
export const noLibrary = () => ({ NOACG_CREDENTIALS_DIR: path.join(noacgEntry(), 'none') });

export const parseVersion = (text) => /(\d+)\.(\d+)\.(\d+)/.exec(text ?? '')?.slice(1, 4).map(Number) ?? null;

/** 'ok', 'older' or 'newer' than what the connection is built for. */
export function fits(agent, version) {
  const have = parseVersion(version);
  const min = parseVersion(agent.minVersion);
  if (!have) return 'older';
  const at = have.findIndex((n, i) => n !== min[i]);
  if (at >= 0 && have[at] < min[at]) return 'older';
  if (agent.line && have.slice(0, 2).join('.') !== agent.line) return 'newer';
  return 'ok';
}

/** The agent as the person's copy of its program needs it: a later one can take other arguments. */
export const ofVersion = (agent, version) => (agent.later && fits({ minVersion: agent.later.since }, version) === 'ok' ? { ...agent, ...agent.later } : agent);

/** Node cannot start a Windows batch file directly (npm installs agents as one). */
export function startable(file, args, windows = process.platform === 'win32') {
  if (!windows || !/\.(cmd|bat)$/i.test(file)) return { file, args, options: {} };
  const quoted = [file, ...args].map((part) => `"${part}"`).join(' ');
  return { file: process.env.ComSpec ?? 'cmd.exe', args: ['/d', '/s', '/c', `"${quoted}"`], options: { windowsVerbatimArguments: true } };
}

/** The first start of a program that was just installed is slow on Windows, more than half a minute was seen.
 *  @returns {Promise<string|null|false>} null when it does not start, false when it gave no answer in time */
export function readVersion(file, env, timeout = 90_000) {
  const start = startable(file, ['--version']);
  return new Promise((resolve) => {
    execFile(start.file, start.args, { ...start.options, env, timeout, windowsHide: true }, (error, stdout) => {
      resolve(parseVersion(String(stdout))?.join('.') ?? (error?.killed ? false : null));
    });
  });
}

/** Whether the person is signed in, as the official program tells. It can also name the
 *  account, so nothing of its answer goes on but yes for a plan, 'key' for one that is billed by use, no, or null when that is
 *  not known.
 *  @returns {Promise<boolean|'key'|null>} */
export async function readSignedIn(agent, file, env = agentEnv().env, timeout = 30_000) {
  if (!agent.signedIn || !file) return null;
  const { args: now, since, before, yes, no, key, kept } = agent.signedIn;
  const args = since && fits({ minVersion: since }, await readVersion(file, env, timeout)) !== 'ok' ? before : now;
  if (!args) return null;
  const start = startable(file, args);
  return new Promise((resolve) => {
    execFile(start.file, start.args, { ...start.options, env, timeout, windowsHide: true }, (error, stdout, stderr) => {
      if (!yes) return resolve(!error ? true : error.code === 1 ? false : null);
      const said = `${stdout}${stderr}`;
      // With both, the program takes the key.
      resolve(key?.test(said) ? 'key' : no.test(said) ? (kept && fs.existsSync(kept(env)) ? null : false) : yes.test(said) ? true : null);
    });
  });
}

function folders(env, home, windows) {
  const list = (env.PATH ?? env.Path ?? '').split(path.delimiter);
  for (const dir of ['.local/bin', '.npm-global/bin', '.bun/bin', '.grok/bin', '.opencode/bin']) list.push(path.join(home, dir));
  if (windows) {
    if (env.APPDATA) list.push(path.join(env.APPDATA, 'npm'));
    // The makers' own installers add their folders to the PATH, which a program that runs already does not hear of.
    if (env.LOCALAPPDATA) for (const dir of [['Microsoft', 'WinGet', 'Links'], ['Programs', 'OpenAI', 'Codex', 'bin'], ['agy', 'bin']]) list.push(path.join(env.LOCALAPPDATA, ...dir));
  } else list.push('/opt/homebrew/bin', '/usr/local/bin');
  return [...new Set(list.filter((dir) => dir && path.isAbsolute(dir)))];
}

/** The person's own copy. A copy that fits wins over any other found earlier, because an old install
 *  is often left behind in front of the one in use. Then a newer one wins over an older one. */
export async function findAgent(agent, { env = agentEnv().env, home = os.homedir(), windows = process.platform === 'win32', timeout } = {}) {
  let other = null;
  let broken = null;
  for (const dir of folders(env, home, windows)) {
    for (const ending of windows ? ['.exe', '.cmd'] : ['']) {
      const file = path.join(dir, agent.command + ending);
      if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile()) continue;
      const version = await readVersion(file, env, timeout);
      if (!version) { broken ??= { file: null, version: null, fit: version === false ? 'slow' : 'broken' }; continue; }
      const found = { file, version, fit: fits(agent, version) };
      if (found.fit === 'ok') return found;
      if (!other || (other.fit === 'older' && found.fit === 'newer')) other = found;
    }
  }
  return other ?? broken;
}

/** Codex's own protection for Windows, when the person has not chosen one. Without any, Codex asks
 *  before every command, even to read a project file. This is its light form: it needs no
 *  administrator and holds for this conversation only. A choice of the person's stays as it is. */
export function codexProtection(env, { home = os.homedir(), windows = process.platform === 'win32' } = {}) {
  if (!windows) return null;
  let settings = '';
  try {
    settings = fs.readFileSync(path.join(env.CODEX_HOME || path.join(home, '.codex'), 'config.toml'), 'utf8');
  } catch { /* no settings yet */ }
  const table = /^\s*\[windows\]([^[]*)/m.exec(settings)?.[1] ?? '';
  const chosen = /^\s*sandbox\s*=/m.test(table) || /^\s*windows(\.sandbox\s*=|\s*=.*\bsandbox\s*=)/m.test(settings) || /^\s*(features\.)?prefer_mxc\s*=\s*true/m.test(settings);
  return chosen ? null : { windows: { sandbox: 'unelevated' } };
}

/** The level of reasoning that a person set for Codex itself: null when none, and undefined when that cannot be told, as when
 *  only one of several profiles names one. */
export function codexLevel(env = agentEnv().env, { home = os.homedir() } = {}) {
  let settings;
  try {
    settings = fs.readFileSync(path.join(env.CODEX_HOME || path.join(home, '.codex'), 'config.toml'), 'utf8');
  } catch (error) { return error.code === 'ENOENT' ? null : undefined; }
  // What stands before the first table counts for all of it. A profile can also have a file of its own.
  const [top] = settings.split(/^\s*\[/m);
  if (/^\s*profile\s*=/m.test(top)) return undefined;
  if (!settings.includes('model_reasoning_effort')) return null;
  return /^\s*model_reasoning_effort\s*=\s*["']([\w-]+)["']\s*(#.*)?$/m.exec(top)?.[1];
}

/** The levels of each model and the one that it begins with, as the program itself lists them. It needs no account and no
 *  network for that.
 *  @returns {Promise<Record<string, { usual: string, choices: string[] }>|null>} by the model, or null when it does not say */
export function readLevels(agent, file, env = agentEnv().env, timeout = 30_000) {
  if (!agent.levels || !file) return Promise.resolve(null);
  const start = startable(file, agent.levels);
  return new Promise((resolve) => {
    // Its warnings come on the other output.
    execFile(start.file, start.args, { ...start.options, env, timeout, windowsHide: true, maxBuffer: 50e6 }, (error, stdout) => {
      try {
        const all = JSON.parse(stdout).models.map(({ slug, default_reasoning_level: usual, supported_reasoning_levels: levels = [] }) => [slug, { usual, choices: levels.map(({ effort }) => effort) }]);
        resolve(all.length ? Object.fromEntries(all) : null);
      } catch { resolve(null); }
    });
  });
}

/** Without this its adapter trusts the folder, and Codex then runs what the settings in it name. */
export const untrusted = (project) => ({ projects: Object.fromEntries([...new Set([project, fs.realpathSync.native(project)])].map((place) => [place, { trust_level: 'untrusted' }])) });

/** The first time on a computer OpenCode installs parts of its own beside its settings, and nothing that it is sent
 *  arrives meanwhile: a message hung for a minute and then failed (tried with 1.19.6).
 *  @param {Record<string, string>} env what it was started with
 *  @returns {'begins'|'goes on'|null} 'begins' while nothing came yet, as without the internet, and null when nothing is missing */
export function installsParts(env, home = (process.platform === 'win32' ? env.USERPROFILE : env.HOME) || os.homedir()) {
  const missing = [path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'opencode'), path.join(home, '.opencode')].filter((folder) => {
    // It leaves out a folder that is not there or that it may not change.
    try { fs.accessSync(folder, fs.constants.W_OK); } catch { return false; }
    // Both lists are written last. It installs again when either its parts or the list of them is gone.
    try {
      return !fs.existsSync(path.join(folder, 'node_modules', '.package-lock.json'))
        || !JSON.parse(fs.readFileSync(path.join(folder, 'package-lock.json'), 'utf8')).packages[''].dependencies['@opencode-ai/plugin'];
    } catch { return true; }
  });
  if (!missing.length) return null;
  return missing.some((folder) => fs.existsSync(path.join(folder, 'node_modules'))) ? 'goes on' : 'begins';
}

/** For OpenCode 2, which keeps the answer "always" and uses it in every later start: here each question is asked anew. It
 *  also does not know OPENCODE_PURE any more, so plugins stay out by a rule of its own (both tried with 2.7.0). */
const KEEPS_ASKING = { policies: ['experimental.permission.save', 'plugin.use'].map((action) => ({ action, resource: '*', effect: 'deny' })) };

/** OpenCode allows nearly everything unless its settings say otherwise. So it gets an agent that asks, with a name that is
 *  new for each start: settings of the same name would be put together, and the person's could allow more. What is not
 *  named here does not exist for it. That holds for commands too: it looks for the names of commands to know what to ask,
 *  and a line without one, such as "> file", ran without a question (tried with 1.19.6).
 *  @param {object} [more] settings that only some versions know
 *  @returns {{ mode: string, env: Record<string, string> }} */
export function openCode(more) {
  const mode = `noacg-${randomBytes(6).toString('hex')}`;
  const permission = {
    '*': 'deny',
    read: { '*': 'allow', '*.env': 'ask', '*.env.*': 'ask', 'mcp:*': 'deny' },
    glob: 'allow', grep: 'allow', todowrite: 'allow', skill: 'allow', websearch: 'allow',
    edit: 'ask', webfetch: 'ask', external_directory: 'ask', doom_loop: 'ask', noacg_noacg: 'ask',
  };
  return {
    mode,
    env: {
      OPENCODE_CONFIG_CONTENT: JSON.stringify({
        default_agent: mode,
        // The title of a chat would be written by another model, which can be another company's.
        agent: { [mode]: { mode: 'primary', description: 'NoaCG Creator', permission }, title: { disable: true } },
        share: 'disabled', autoupdate: false, snapshot: false, lsp: false, formatter: false, ...more,
      }),
      OPENCODE_DISABLE_PROJECT_CONFIG: '1',
      OPENCODE_DISABLE_AUTOUPDATE: '1',
      // Plugins of the person's could answer questions, or use a plan where its company forbids that. Version 2 has a rule for it, above.
      OPENCODE_PURE: '1',
      // It opens a server on this computer, which anybody here could use without this.
      OPENCODE_SERVER_PASSWORD: randomBytes(24).toString('hex'),
    },
  };
}

/** What to start for the connection. Codex is started by its adapter, which is
 *  told to use the person's own copy.
 *  @param {string} project the folder it will work in */
export function launch(agent, file, project, env = agentEnv().env) {
  if (!agent.adapter) return { ...startable(file, agent.args), env: agent.env ?? {}, ...agent.ownMode?.(), notes: [] };
  const manifest = require.resolve(`${agent.adapter}/package.json`);
  const { bin } = JSON.parse(fs.readFileSync(manifest, 'utf8'));
  const entry = path.join(path.dirname(manifest), typeof bin === 'string' ? bin : Object.values(bin)[0]);
  const start = { file: process.execPath, args: [entry], options: {}, env: { ...AS_NODE, [agent.pathVar]: file }, notes: [] };
  if (agent.id === 'codex') {
    start.env.INITIAL_AGENT_MODE = agent.mode;
    const protection = codexProtection(env);
    start.env.CODEX_CONFIG = JSON.stringify({ ...protection, ...untrusted(project) });
    if (protection) {
      start.notes.push('Codex\'s own protection for Windows is not set up on this computer. Its light form is on for this conversation.');
    }
  }
  return start;
}

/** The `noacg` command this program runs its own checks with, and hands to the agent. */
export function noacgEntry() {
  const manifest = require.resolve('@noacg/cli/package.json');
  return path.join(path.dirname(manifest), JSON.parse(fs.readFileSync(manifest, 'utf8')).bin.noacg);
}

export const packageVersion = (name) => {
  try {
    return JSON.parse(fs.readFileSync(require.resolve(`${name}/package.json`), 'utf8')).version;
  } catch {
    return null;
  }
};
