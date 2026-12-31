// Claude, paid with the person's own API key and with nothing else. Anthropic does not allow a program by somebody else
// to use a person's Claude plan, and Claude Code takes whatever sign-in it finds. So it starts with a short list of
// variables, in a folder of its own, and is used only when it reports exactly this key.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { AS_NODE, noLibrary, VERSION } from './agents.mjs';
import { companySettings, STOPS } from './company.mjs';
import { hasPart, partArgs, partEnv, partProgram } from './part.mjs';

const require = createRequire(import.meta.url);

/** What Claude's program gets of this computer. Everything else stays out: a sign-in, another server, another key or
 *  whole settings can stand in a variable, and new ones come with every version. */
const PASSES = new RegExp(`^(${[
  // Where programs, folders and temporary files are.
  'PATH', 'PATHEXT', 'HOME', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA', 'PROGRAMDATA', 'ALLUSERSPROFILE', 'PUBLIC',
  'PROGRAMFILES(\\(X86\\))?', 'PROGRAMW6432', 'COMMONPROGRAMFILES(\\(X86\\))?', 'COMMONPROGRAMW6432', 'SYSTEMROOT', 'SYSTEMDRIVE', 'WINDIR', 'COMSPEC',
  'PSMODULEPATH', 'TEMP', 'TMP', 'TMPDIR', 'XDG_RUNTIME_DIR', 'CLAUDE_CODE_GIT_BASH_PATH',
  // Who and what this computer is.
  'USER', 'USERNAME', 'USERDOMAIN', 'LOGNAME', 'SHELL', 'COMPUTERNAME', 'OS', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_\\w+', 'TERM', 'LANG', 'LANGUAGE', 'LC_\\w+', 'TZ',
  // The way out through a company's network.
  'HTTPS?_PROXY', 'NO_PROXY', 'ALL_PROXY', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'CLAUDE_CODE_CERT_STORE',
  'NOACG_BROWSER', 'NOACG_KEPT_PAGE', 'NODEFAULTCURRENTDIRECTORYINEXEPATH', '__CF_USER_TEXT_ENCODING',
].join('|')})$`, 'i');

/** @param {{ key: string, folder: string, base?: object, platform?: string }} options `folder` is Creator's own for Claude */
export function claudeEnv({ key, folder, scratch, base = process.env, platform = process.platform }) {
  if (!key) throw new Error('Claude needs your API key.');
  const env = Object.fromEntries(Object.entries(base).filter(([name]) => PASSES.test(name)));
  return {
    ...env,
    ANTHROPIC_API_KEY: key,
    // What its commands print in the background, which can hold the key.
    CLAUDE_CODE_TMPDIR: scratch,
    CLAUDE_CONFIG_DIR: path.join(folder, 'claude'),
    // The profiles of Anthropic's other tools on this computer.
    ANTHROPIC_CONFIG_DIR: path.join(folder, 'anthropic'),
    // No updates, no statistics.
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    DISABLE_UPDATES: '1',
    CLAUDE_AGENT_SDK_CLIENT_APP: `noacg-creator/${VERSION}`,
    // Takes the key out of what its commands get. On Linux this needs programs that are not there.
    ...(platform !== 'linux' && { CLAUDE_CODE_SUBPROCESS_ENV_SCRUB: '1' }),
    // It takes out what keeps the noacg command from the person's library too (`noLibrary`), so that comes back here.
    CLAUDE_ENV_FILE: path.join(folder, 'commands.sh'),
    ...(platform === 'win32' && { NoDefaultCurrentDirectoryInExePath: '1' }),
  };
}

const quoted = (text) => `'${text.replaceAll("'", "'\\''")}'`;

/** The folder with what `claudeEnv` names. */
export function readyFolder(folder, extra) {
  for (const name of ['claude', 'anthropic', 'tmp']) fs.mkdirSync(path.join(folder, name), { recursive: true });
  // A sign-in can never have come here. One that somebody put here goes.
  fs.rmSync(path.join(folder, 'claude', '.credentials.json'), { force: true });
  // Of a start that was broken off.
  for (const one of fs.readdirSync(path.join(folder, 'tmp'))) {
    const old = path.join(folder, 'tmp', one);
    try { if (Date.now() - fs.statSync(old).mtimeMs > 7 * 24 * 3600_000) fs.rmSync(old, { recursive: true, force: true }); } catch { /* another one took it */ }
  }
  fs.writeFileSync(path.join(folder, 'commands.sh'), Object.entries(extra).map(([name, value]) => `export ${name}=${quoted(value)}\n`).join(''));
}

/** A `noacg` that is not run by its own shell reaches the person's library, and a `claude` in a command their own plan. */
const DENIED = ['PowerShell(noacg:*)', 'Bash(claude:*)', 'PowerShell(claude:*)'];

/** How Claude's program begins: with no settings of the person's own and of the project's folder, never in the mode that
 *  approves everything, and with the most that one start may cost. */
export const claudeSession = ({ limit }) => ({ _meta: { claudeCode: { options: {
  settingSources: [],
  allowDangerouslySkipPermissions: false,
  settings: { remoteControlAtStartup: false, permissions: { deny: DENIED } },
  extraArgs: { 'thinking-display': 'summarized' },
  maxBudgetUsd: limit,
} } } });

/** What Claude's own notes say that a conversation cost. It writes that when it ends as it should, and counts on from the
 *  last one. So this is right however it ended, and Creator need not know how that was. Null when they cannot be read. */
export function notedCost(folder, id) {
  const projects = path.join(folder, 'claude', 'projects');
  let cost = 0;
  for (const project of fs.existsSync(projects) ? fs.readdirSync(projects) : []) {
    let lines = [];
    try { lines = fs.readFileSync(path.join(projects, project, `${id}.jsonl`), 'utf8').split('\n'); } catch (error) { if (['ENOENT', 'ENOTDIR'].includes(error.code)) continue; /* of another project */ return null; }
    for (const line of lines) {
      if (!line.startsWith('{"type":"cost-state"')) continue;
      try { cost = JSON.parse(line).totalCostUSD ?? cost; } catch { /* broken off while it wrote */ }
    }
  }
  return cost;
}

/** Whether Claude's own notes have this conversation for a project. It finds none from another folder, as after the
 *  project was moved. */
export function hasNotes(folder, id, project) {
  const projects = path.join(folder, 'claude', 'projects');
  const places = [project];
  try { places.push(fs.realpathSync.native(project)); } catch { /* it is gone */ }
  try {
    return fs.readdirSync(projects).some((one) => {
      let text = '';
      try { text = fs.readFileSync(path.join(projects, one, `${id}.jsonl`), 'utf8'); } catch { return false; }
      return places.some((place) => text.includes(`"cwd":${JSON.stringify(place)}`));
    });
  } catch { return false; }
}

export function launchClaude() {
  if (!hasPart()) throw new Error('Claude is not downloaded yet.');
  const manifest = require.resolve('@agentclientprotocol/claude-agent-acp/package.json');
  const { bin } = JSON.parse(fs.readFileSync(manifest, 'utf8'));
  const entry = path.join(path.dirname(manifest), typeof bin === 'string' ? bin : Object.values(bin)[0]);
  return { file: process.execPath, args: [...partArgs(), '--import', new URL('claude-first.mjs', import.meta.url).href, entry], options: {}, env: { ...AS_NODE, ...partEnv(), CLAUDE_CODE_EXECUTABLE: partProgram() }, notes: [] };
}

const plain = (text, kind) => Object.assign(new Error(text), { plain: { text, kind, details: '' } });
const byCompany = (place) => plain(`Claude cannot be used on this computer: settings that a company made for Claude Code could change who pays or where your key goes. They are in ${place}. Nothing was sent. Ask the person who looks after this computer.`, 'company');

/** What one start of Claude needs. Nothing starts without the person's key, with a key that Anthropic refuses, without a
 *  limit, or under a company's settings.
 *  @param {{ key: import('./own-key.mjs').OwnKey, folder: string, limit: number, company?: typeof companySettings }} options */
export async function readyClaude({ key, folder, limit, company = companySettings }) {
  if (limit === -Infinity) throw plain('Claude did not say what its work cost. Nothing more was sent. You can send your message again.', 'most');
  if (!Number.isFinite(limit) || limit <= 0) throw plain('Claude stopped at your limit for one message. Nothing more was sent.', 'most');
  const secret = key?.secret;
  if (!secret) throw plain('Claude needs your Anthropic API key. Nothing was sent.', 'sign-in');
  const place = await company();
  if (place) throw byCompany(place);
  await key.check(secret);
  const extra = noLibrary();
  readyFolder(folder, extra);
  wipeKey(folder, secret);
  const scratch = fs.mkdtempSync(path.join(folder, 'tmp', '-').slice(0, -1));
  const start = launchClaude();
  const done = (ended) => {
    // What it wrote for the moment goes with it.
    if (ended) try { fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 3 }); } catch { /* a later start */ }
    wipeKey(folder, secret);
  };
  return { start, secret, done, sumBefore: (id) => notedCost(folder, id), keeps: (id, project) => hasNotes(folder, id, project), session: claudeSession({ limit }), env: { ...claudeEnv({ key: secret, folder, scratch }), ...start.env, ...extra } };
}

/** Its own look at such settings, right before it starts, found some (claude-first.mjs). */
export function inPlainWords(error) {
  if (error.plain) return error;
  const found = new RegExp(`${STOPS}(.*)`).exec(error.detail ?? '')?.[1];
  return found ? byCompany(found.trim()) : error;
}

/** Claude Code keeps what a command printed. A command can print the key, so it is taken out of there: by as many other
 *  letters, in place, because its program can be writing at the end of the same file. */
export function wipeKey(folder, secret) {
  if (!secret) return;
  const bytes = Buffer.from(secret);
  const over = Buffer.from('[your API key]'.padEnd(bytes.length, '-').slice(0, bytes.length));
  let names = [];
  try { names = fs.readdirSync(folder, { recursive: true, withFileTypes: true }); } catch { return; }
  for (const one of names) {
    if (!one.isFile()) continue;
    try {
      const file = path.join(one.parentPath, one.name);
      const all = fs.readFileSync(file);
      let at = all.indexOf(bytes);
      if (at === -1) continue;
      const open = fs.openSync(file, 'r+');
      try { for (; at !== -1; at = all.indexOf(bytes, at + bytes.length)) fs.writeSync(open, over, 0, over.length, at); } finally { fs.closeSync(open); }
    } catch { /* gone meanwhile */ }
  }
}
