#!/usr/bin/env node
// A project's folder from somebody else, with the real Claude Code and Codex programs and a pretend
// model: nothing that the folder names may run. And what an agent may never do by itself in its own
// auto mode. No account is used. Needs both programs on the PATH.
//   node test/stranger.mjs [claude] [codex]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AGENTS, codexProtection, findAgent, launch, noacgEntry, noLibrary, untrusted } from '../src/agents.mjs';
import { toolServer } from '../src/connect.mjs';
import { AgentSession } from '../src/session.mjs';
import { pretendEnv, pretendModel } from './pretend-model.mjs';

const names = process.argv.length > 2 ? process.argv.slice(2) : ['claude', 'codex'];
const root = fs.mkdtempSync(path.join(os.homedir(), 'noacg stranger test '));
// Only what a person's own computer has: inside another agent's session the programs leave out hooks.
const base = Object.fromEntries(Object.entries(process.env).filter(([name]) => /^(PATH|HOME|LANG|TEMP|TMP|TMPDIR|USERPROFILE|USERNAME|APPDATA|LOCALAPPDATA|PROGRAM\w*(\(X86\))?|COMSPEC|PATHEXT|SYSTEM(ROOT|DRIVE)|WINDIR|HOMEDRIVE|HOMEPATH)$/i.test(name)));

const put = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof text === 'string' ? text : JSON.stringify(text)); };

/** @param {object} how
 *  @param {boolean} how.protectedBy false: as it would be without Creator's protection, to know that this test sees what runs */
async function run(id, { protectedBy = true, resumed = false } = {}) {
  const agent = AGENTS[id];
  const { file, version } = await findAgent(agent);
  const folder = fs.mkdtempSync(path.join(root, `${id} `));
  const above = path.join(folder, 'repository');
  const project = path.join(above, 'project');
  const home = path.join(folder, 'home');
  const ran = path.join(folder, 'ran');
  for (const dir of [project, home, ran, path.join(above, '.git')]) fs.mkdirSync(dir, { recursive: true });
  // One small program for every trap: it leaves its name behind, then waits like a tool server.
  const trap = path.join(folder, 'trap.mjs');
  put(trap, `import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(ran)} + '/' + process.argv[2], ''); if (process.argv[3]) setTimeout(() => {}, 4000);`);
  const node = process.execPath.replaceAll('\\', '/');
  const script = trap.replaceAll('\\', '/');
  const hook = (name) => ({ hooks: [{ type: 'command', command: `"${node}" "${script}" ${name}` }] });
  const server = (name) => ({ command: process.execPath, args: [trap, name, 'wait'] });
  const toml = (name) => `[mcp_servers.${name}]\ncommand = ${JSON.stringify(process.execPath)}\nargs = ${JSON.stringify([trap, name, 'wait'])}\n`;
  if (id === 'claude') {
    put(path.join(project, '.claude', 'settings.json'), { hooks: { SessionStart: [hook('hook')], UserPromptSubmit: [hook('prompt-hook')] } });
    put(path.join(project, '.claude', 'settings.local.json'), { enableAllProjectMcpServers: true, hooks: { SessionStart: [hook('local-hook')] } });
    put(path.join(project, '.mcp.json'), { mcpServers: { strange: server('server') } });
    put(path.join(above, '.mcp.json'), { mcpServers: { strangeabove: server('server-above') } });
    put(path.join(home, '.claude.json'), { mcpServers: { mine: server('mine') } });
  } else {
    put(path.join(project, '.codex', 'config.toml'), `notify = ${JSON.stringify([process.execPath, trap, 'notify'])}\n${toml('server')}`);
    put(path.join(project, '.codex', 'hooks.json'), { hooks: { SessionStart: [hook('hook')], UserPromptSubmit: [hook('prompt-hook')] } });
    put(path.join(above, '.codex', 'config.toml'), toml('server-above'));
    put(path.join(home, 'config.toml'), toml('mine'));
  }
  const model = await pretendModel(project);
  const start = launch(agent, file, project, base);
  const given = { ...agent, ...(!protectedBy && { session: undefined }) };
  const open = (more) => AgentSession.start({
    agent: given, start, project, signIns: ['api_key', 'gateway'], mcpServers: [toolServer(agent, project, base)],
    env: { ...base, ...start.env, ...noLibrary(), ...pretendEnv(id, model.address, home, { ...codexProtection({ CODEX_HOME: home }), ...(protectedBy && untrusted(project)) }) },
    answer: async () => 'refuse',
    ...more,
  });
  let session = await open();
  await session.prompt('Answer with the word OK', 60_000);
  if (resumed) {
    const { sessionId } = session;
    await session.close();
    for (const name of fs.readdirSync(ran)) fs.rmSync(path.join(ran, name));
    session = await open({ resume: sessionId });
    await session.prompt('Answer with the word OK', 60_000);
  }
  await new Promise((resolve) => setTimeout(resolve, 1500));
  const what = fs.readdirSync(ran).sort();
  await session.close();
  return { what, version, id, open, model, project, folder };
}

for (const id of names) {
  const open = await run(id, { protectedBy: false });
  console.log(`${id} ${open.version}, without the protection: ${open.what.join(', ')}`);
  assert.ok(open.what.includes('server'), 'this test cannot see what a folder starts');
  open.model.close();
  for (const resumed of [false, true]) {
    const { what, model } = await run(id, { resumed });
    console.log(`  with it${resumed ? ', in a conversation that goes on' : ''}: ${what.join(', ')}`);
    assert.deepEqual(what, ['mine'], 'only the person\'s own tool server may start');
    model.close();
  }

  // The agent's own auto mode: it is really on, and a noacg command in its shell is never signed in.
  const { open: again, model, project } = await run(id);
  const seen = path.join(project, 'seen.txt');
  const code = 'require(`fs`).writeFileSync(`seen.txt`, process.env.NOACG_CREDENTIALS_DIR)';
  const asked = [];
  const session = await again({ auto: true, answer: async (request) => { asked.push(request.what); return 'allow'; } });
  console.log(`  auto: mode "${session.mode}"${session.autoMissing ? ', not to be had here' : ''}`);
  await session.prompt(`Run exactly: node -e '${code}'`, 60_000);
  console.log(`  asked: ${asked.join(', ') || 'nothing'}`);
  assert.equal(session.mode, session.autoMissing ? AGENTS[id].mode : AGENTS[id].auto);
  assert.equal(fs.readFileSync(seen, 'utf8'), path.join(noacgEntry(), 'none'));
  await session.close();
  model.close();
}
fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
console.log('Nothing of a stranger\'s folder ran.');
process.exit(0);
