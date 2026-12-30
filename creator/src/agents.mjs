// The three agent programs: where the person's own copy is, whether it is new enough, and how it
// is started. Nothing here reads, stores or passes on a sign-in; the agent program does that.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { partArgs, partEnv } from './part.mjs';

const require = createRequire(import.meta.url);

/** This program's own, as it tells the agents. */
export const VERSION = require('../package.json').version;

/** `mode` is always one that asks. `auto` is the agent's own mode in which it reviews each step that
 *  needs a permission, and asks only when it is not sure. Never one that approves everything.
 *  `keys` are the settings of the person's own that lead to a paid account, when its program reads them. */
export const AGENTS = {
  claude: {
    id: 'claude',
    // Anthropic's rules for a product with an agent in it: the agent is "Claude", its program is Claude Code.
    name: 'Claude',
    program: 'Claude Code',
    command: 'claude',
    // Claude Code takes its tool servers at start only from this version on, and the adapter is
    // built for the 2.1 line.
    minVersion: '2.1.327',
    line: '2.1',
    mode: 'default',
    auto: 'auto',
    keys: /^(ANTHROPIC_|CLAUDE_CODE_USE_|AWS_BEARER_TOKEN_BEDROCK$)/i,
    adapter: '@agentclientprotocol/claude-agent-acp',
    // Its adapter needs a part of Anthropic's (part.mjs).
    part: true,
    pathVar: 'CLAUDE_CODE_EXECUTABLE',
    // Git's settings in a folder can name programs, and "git status" is one of the commands it runs by itself.
    usesGit: true,
    needs: 'Needs a paid Claude plan or API billing',
    company: 'Anthropic',
    // Whether its maker learns from what a person sends, and where they change that.
    uses: 'https://code.claude.com/docs/en/data-usage',
    install: 'https://code.claude.com/docs/en/setup',
    // The line of the makers for their own program, word for word from the page above. The person runs it.
    get: { win32: 'irm https://claude.ai/install.ps1 | iex', other: 'curl -fsSL https://claude.ai/install.sh | bash' },
    update: 'claude update',
    signIn: 'Open a terminal, run "claude auth login" for a plan or "claude auth login --console" for API billing.',
    // Both ways to pay stand side by side: neither may be held back.
    ways: [
      { name: 'Sign in with a plan', args: ['auth', 'login', '--claudeai'], is: true },
      { name: 'Sign in with API billing', args: ['auth', 'login', '--console'], is: 'key' },
    ],
    signedIn: { args: ['auth', 'status', '--json'], yes: /"authMethod":\s*"(claude\.ai|oauth_token)"/, no: /"loggedIn":\s*false/, key: /"apiKeySource":\s*"|"authMethod":\s*"(api_key|console|third_party)\w*"/ },
    // Only the person's own settings. The ones in a project's folder can name commands, and those would
    // run at the start without a question, also in a folder that came from somebody else.
    // And it tells of its thinking in short, as its own window does. It thinks no more or less by that.
    // A person can have every session of their own open to their phone. One in this window would then run
    // in two places, and its questions could be answered where the window does not see it.
    session: { _meta: { claudeCode: { options: { settingSources: ['user'], settings: { remoteControlAtStartup: false }, extraArgs: { 'thinking-display': 'summarized' } } } } },
    asks: 'makes graphics without asking. It asks before it uses the web or runs most commands.',
    unprotected: process.platform === 'win32'
      ? 'A command that you allow can do everything your account can. Claude Code has no shell protection on Windows.'
      : 'A command that you allow can do everything your account can.',
    advice: '- Your program has no image model, so you cannot make a photo or anything like one.',
    more: `It runs simple commands that only read, such as a list of files, without asking. A command can do anything your account can, such as download files.${process.platform === 'win32' ? ' Claude Code has no shell protection on Windows.' : ''}`,
  },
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
    needs: 'Needs a ChatGPT account, free or paid',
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
    signedIn: { args: ['login', 'status'], yes: /Logged in using ChatGPT/i, no: /Not logged in/i, key: /Logged in using an API key/i },
    // Where its image model puts what it makes.
    pictures: (env) => path.join(env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'generated_images'),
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
    // The last one makes it bill a Google Cloud project.
    keys: /^(GEMINI_|GOOGLE_|AGY_ADC_AUTH$)/i,
    // It has no setting that leaves out what a project's folder brings (src/brought.mjs).
    readsFolder: true,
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
    // It took the smallest sizes that the check lets through for the sizes to use. The other two do not.
    advice: '- Television is watched from across a room and on phones. On the 1920 by 1080 picture, make names and headlines about 60 pixels or more, and the lines under them 34 or more. The size that the check lets through is the smallest that can be read, not a good one. Let a long text take a second line before it gets smaller. An opening, a closing screen and a list of results may fill the whole picture.',
    asks: 'makes graphics and searches the web without asking. It asks before every command.',
    unprotected: 'A command that you allow can do anything your account can. Not known yet how far Antigravity holds a command that you allow. It also does not tell which kind of account it is signed in with.',
  },
};

/** The names of agents that Creator worked with once. Their chats are still there. */
export const FORMER = { claude: 'Claude' };

/** What the window always says about an agent, and what it says when a person asks for more. */
export const rules = (agent, auto = false) => ({
  rules: `${auto ? `${agent.name} works by itself. It asks only when a step looks risky.` : `${agent.name} ${agent.asks}`} It can be wrong, so check names and numbers.`,
  more: `${auto ? 'It checks each step itself, and can judge one wrongly. ' : ''}Its own settings can let it do more without asking. ${agent.more ?? agent.unprotected} The NoaCG tool that it gets here is not signed in to your library.`.trim(),
});

/** Inside the window, this program is Electron. With this it runs a script as Node does. */
export const AS_NODE = process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {};

/** Any of these would send the work to a paid account instead of the person's subscription, or to
 *  another server, without a word. They reach an agent only when the person chose that for it. */
export const PAID = /^(ANTHROPIC_(API_KEY|AUTH_TOKEN|BASE_URL|BEDROCK_BASE_URL|VERTEX_BASE_URL|CUSTOM_HEADERS)|CLAUDE_CODE_USE_\w+|OPENAI_\w+|CODEX_API_KEY|CODEX_ACCESS_TOKEN|MODEL_PROVIDER|DEFAULT_AUTH_REQUEST|GEMINI_\w*KEY|GOOGLE_API_KEY|GOOGLE_GENAI_USE_\w+|AGY_ADC_AUTH|AI_GATEWAY_API_KEY|AWS_BEARER_TOKEN_BEDROCK)$/i;
/** A key for the person's NoaCG library. With it the noacg command can send work out by itself. */
const LIBRARY = /^NOACG_AGENT_KEY$/i;
/** What a surrounding agent session or Node leaves behind and would change how the agent runs. */
const INHERITED = /^(NODE_OPTIONS|CLAUDECODE|CLAUDE_PID|AI_AGENT|AGENT|CODEX_THREAD_ID|CODEX_CONFIG|CODEX_PATH|INITIAL_AGENT_MODE|CLAUDE_CODE_(EXECUTABLE|ENTRYPOINT|SESSION_\w+|SSE_PORT|REMOTE\w*)|CLAUDE_MODEL_CONFIG)$/i;

/** Creator signs in to NoaCG Studio by itself, in a folder of its own. */
let signIns = null;
export function keepSignInIn(folder) { signIns = folder; }
export const ownSignIn = () => (signIns ? { NOACG_CREDENTIALS_DIR: signIns } : {});

/** The environment for an agent, and the names (never the values) of the paid settings left out.
 *  @param {object|null} paid the agent that may use the person's own key */
export function agentEnv(base = process.env, paid = null) {
  const env = {};
  const removed = [];
  for (const [name, value] of Object.entries(base)) {
    if (PAID.test(name) && !paid?.keys?.test(name)) removed.push(name);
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
  const { args, since, yes, no, key } = agent.signedIn;
  if (since && fits({ minVersion: since }, await readVersion(file, env, timeout)) !== 'ok') return null;
  const start = startable(file, args);
  return new Promise((resolve) => {
    execFile(start.file, start.args, { ...start.options, env, timeout, windowsHide: true }, (error, stdout, stderr) => {
      if (!yes) return resolve(!error ? true : error.code === 1 ? false : null);
      const said = `${stdout}${stderr}`;
      // With both, the program takes the key.
      resolve(key?.test(said) ? 'key' : no.test(said) ? false : yes.test(said) ? true : null);
    });
  });
}

function folders(env, home, windows) {
  const list = (env.PATH ?? env.Path ?? '').split(path.delimiter);
  for (const dir of ['.local/bin', '.claude/local', '.npm-global/bin', '.bun/bin']) list.push(path.join(home, dir));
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

/** Without this its adapter trusts the folder, and Codex then runs what the settings in it name. */
export const untrusted = (project) => ({ projects: Object.fromEntries([...new Set([project, fs.realpathSync.native(project)])].map((place) => [place, { trust_level: 'untrusted' }])) });

/** What to start for the connection. Claude Code and Codex are started by their adapter, which is
 *  told to use the person's own copy.
 *  @param {string} project the folder it will work in */
export function launch(agent, file, project, env = agentEnv().env) {
  if (!agent.adapter) return { ...startable(file, agent.args), env: {}, notes: [] };
  const manifest = require.resolve(`${agent.adapter}/package.json`);
  const { bin } = JSON.parse(fs.readFileSync(manifest, 'utf8'));
  const entry = path.join(path.dirname(manifest), typeof bin === 'string' ? bin : Object.values(bin)[0]);
  const start = { file: process.execPath, args: [...(agent.part ? partArgs() : []), entry], options: {}, env: { ...AS_NODE, ...(agent.part && partEnv()), [agent.pathVar]: file }, notes: [] };
  // The way in which Anthropic asks a program to say what it is.
  if (agent.id === 'claude') start.env.CLAUDE_AGENT_SDK_CLIENT_APP = `noacg-creator/${VERSION}`;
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
