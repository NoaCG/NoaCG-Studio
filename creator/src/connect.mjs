// Starts a person's own agent for a project, with the NoaCG tools.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { agentEnv, AS_NODE, findAgent, fits, hasKey, launch, noacgEntry, noLibrary, ofVersion, PAID, readVersion } from './agents.mjs';
import { hasNotes, inPlainWords, readyClaude } from './claude.mjs';
import { canGetPart, hasPart, partVersion } from './part.mjs';
import { AgentSession } from './session.mjs';

/** @returns {Promise<{ id: string, name: string, version: string|null, file: string|null, problem: string|null, note: string|null, hasKey: boolean, help: string, get: string }>} `get` is the line that installs it in a terminal. `note` is no reason not to use it */
export async function look(agent) {
  if (agent.ownKey) return lookForOwn(agent);
  const found = await findAgent(agent);
  const { program = agent.name } = agent;
  return {
    id: agent.id,
    name: agent.name,
    version: found?.version ?? null,
    file: found?.file ?? null,
    problem: !found ? `${program} is not installed` : found.fit === 'older' ? `${program} ${found.version} is too old for Creator. Update it in a terminal with: ${agent.update}` : found.fit === 'broken' ? `${program} is on this computer, but it does not start. Run "${agent.command}" in a terminal to see why` : found.fit === 'slow' ? `${program} is on this computer, but it did not start in time` : null,
    starting: found?.fit === 'slow',
    note: found?.fit === 'newer' ? `Version ${found.version} is newer than Creator was tried with. If something does not work, look for a new Creator.` : null,
    hasKey: hasKey(agent),
    help: found ? '' : agent.install,
    get: found ? '' : agent.get?.[process.platform === 'win32' ? 'win32' : 'other'] ?? '',
  };
}

/** One whose program Creator gets itself. `part`: it is not here yet, and a press gets it. */
function lookForOwn({ id, name }) {
  const here = hasPart();
  const part = !here && canGetPart();
  return { id, name, version: here ? partVersion() : null, file: null, problem: here ? null : part ? `${name} is not downloaded yet` : `${name} does not work on this kind of computer`, part, starting: false, note: null, hasKey: false, help: '', get: '' };
}

/** Every kind of sign-in that an agent reports. All but the first are billed by use. */
const KINDS = ['account', 'api_key', 'gateway', 'external'];

/** The NoaCG tools for one project: they stay inside it, save to no library, and take in the pictures
 *  that the agent's own image model made. */
export const toolServer = (agent, project, env = process.env) => {
  const pictures = agent.pictures?.(env);
  return { name: 'noacg', command: process.execPath, args: [noacgEntry(), 'mcp', '--root', project, '--no-save', ...(pictures ? ['--pictures-from', pictures] : [])], env: Object.entries({ ...AS_NODE, ...(agent.ownKey && { ANTHROPIC_API_KEY: '' }), ...(env.NOACG_KEPT_PAGE && { NOACG_KEPT_PAGE: env.NOACG_KEPT_PAGE }) }).map(([name, value]) => ({ name, value })) };
};

/** @param {object} options
 *  @param {boolean} [options.auto] the agent reviews its own steps
 *  @param {string|null} [options.pays] what the person chose: 'account', 'key' for the key in this computer's
 *   settings, or the one other kind of sign-in that they agreed to
 *  @param {boolean} [options.tools] whether it gets the NoaCG tools
 *  @param {{ key: object, folder: string }} [options.own] what an agent that is paid by the person's own key needs, with `limit` */
export async function connect({ agent, project, resume, signal, auto, pays, tools = true, known, answer, ask, onEvent, own, limit }) {
  if (agent.ownKey) return connectOwn({ agent, project, resume, signal, auto, tools, known, answer, ask, onEvent, own, limit });
  const { file, version, problem, help } = await look(agent);
  if (problem) throw new Error([problem, help].filter(Boolean).join('. '));
  agent = ofVersion(agent, version);
  const { env } = agentEnv(process.env, pays === 'key' ? agent : null, agent);
  const start = launch(agent, file, project, env);
  try {
    return await AgentSession.start({
      agent, start, project, resume, signal, auto, known, answer, ask, onEvent,
      signIns: pays === 'key' ? KINDS : ['account', pays].filter((kind) => KINDS.includes(kind)),
      env: { ...env, ...start.env, ...noLibrary() },
      mcpServers: tools ? [toolServer(agent, project, env)] : [],
    });
  } catch (error) {
    if (/authenticat|log ?in|sign ?in/i.test(error.message)) error.message = `${error.message}. ${agent.signIn}`;
    throw error;
  }
}

/** Claude, with the person's own key and no other payer. */
async function connectOwn({ agent, project, tools, own, limit, ...rest }) {
  let ready;
  try {
    const { problem } = await look(agent);
    if (problem) throw new Error(`${problem}.`);
    ready = await readyClaude({ ...own, limit });
  } catch (error) {
    // As for a start that fails (src/session.mjs).
    error.kept = Boolean(rest.resume) && hasNotes(own.folder, rest.resume, project);
    throw error;
  }
  const { start, secret, done, sumBefore, keeps, session, env } = ready;
  try {
    return await AgentSession.start({
      ...rest, project, start, secret, sumBefore, keeps: (id) => keeps(id, project), env,
      agent: { ...agent, session },
      signIns: ['own_key'],
      onDone: done,
      // Each server of tools gets everything that its program has, so the key is taken out here.
      mcpServers: tools ? [toolServer(agent, project, env)] : [],
    });
  } catch (error) {
    // One that never began tells nobody that it ended.
    done(true);
    throw inPlainWords(error);
  }
}

/** Opens the official program's own sign-in in a window of its own. Creator sees nothing of it.
 *  @param {number} [options.way] which of the agent's `ways`
 *  @returns {Promise<void>} when that window is closed */
export async function signIn(agent, { way = 0, platform = process.platform, file, open } = {}) {
  if (!['win32', 'darwin'].includes(platform)) throw new Error(agent.signIn);
  const program = file ?? (await look(agent)).file;
  if (!program) throw new Error(`${agent.program ?? agent.name} is not installed. ${agent.install}`);
  const { args: now, since, before } = agent.ways[way] ?? agent.ways[0];
  const args = since && fits({ minVersion: since }, await readVersion(program, agentEnv(process.env, null, agent).env, 20_000)) === 'older' ? before : now;
  if (platform === 'darwin') return signInOnMac(agent, args, program, open);
  const { env } = agentEnv(process.env, null, agent);
  // By its name, from its own folder: the path to it can hold signs that mean something in a command.
  const name = Object.keys(env).find((key) => key.toLowerCase() === 'path') ?? 'Path';
  env[name] = [`"${path.dirname(program)}"`, env[name]].filter(Boolean).join(path.delimiter);
  // The window stays open when something went wrong, so that it can be read.
  const inside = `"${(agent.hint ?? []).map((line) => `echo ${line}& `).join('')}${path.basename(program)} ${args.join(' ')} || pause"`;
  const child = spawn(process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', `"start "${agent.name}" /wait cmd /d /s /c ${inside}"`], { env, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true });
  await new Promise((resolve, reject) => { child.once('exit', resolve); child.once('error', reject); });
}

const quoted = (text) => `'${text.replaceAll("'", "'\\''")}'`;

/** The same on a Mac, in Terminal. It opens a file that ends in .command, and needs no permission for that. */
async function signInOnMac(agent, args, program, open = (file) => spawn('/usr/bin/open', [file], { stdio: 'ignore' })) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'noacg-creator-sign-in-'));
  const file = path.join(folder, `Sign in to ${agent.name}.command`);
  const [begun, ended] = ['begun', 'ended'].map((name) => path.join(folder, name));
  fs.writeFileSync(file, [
    '#!/bin/bash',
    `touch ${quoted(begun)}`,
    // Terminal has the person's own settings, and a paid key among them would come first.
    `for name in $(compgen -e | grep -iE ${quoted(`${PAID.source}|^GROK_(AUTH|CONFIG|OAUTH2|OIDC|LOCAL_AUTH)\\w*$|^OPENCODE_\\w+$`)}); do unset "$name"; done`,
    `export PATH=${quoted([path.dirname(program), process.env.PATH].join(path.delimiter))}`,
    `trap ${quoted(`touch ${quoted(ended)}`)} EXIT`,
    "trap 'exit 1' HUP TERM",
    'clear',
    ...(agent.hint ?? []).map((line) => `echo ${quoted(line)}`),
    `${quoted(program)} ${args.map(quoted).join(' ')} && echo && echo 'You can close this window and go back to NoaCG Creator.'`,
    '',
  ].join('\n'), { mode: 0o700 });
  try {
    await new Promise((resolve, reject) => { const child = open(file); child.once('error', reject); child.once('exit', (code) => (code ? reject(new Error(agent.signIn)) : resolve())); });
    for (let waited = 0; !fs.existsSync(ended) && waited < 1800; waited += 1) {
      // Another program can be set to open such files.
      if (waited > 60 && !fs.existsSync(begun)) throw new Error(agent.signIn);
      await new Promise((resolve) => { setTimeout(resolve, 500); });
    }
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
}
