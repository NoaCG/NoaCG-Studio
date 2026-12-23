// The conversation of one project against the stand-in agent: what the window will show.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Conversation, looked } from '../src/conversation.mjs';
import { explain } from '../src/explain.mjs';
import { History } from '../src/history.mjs';
import { AgentSession } from '../src/session.mjs';

const agent = { id: 'stand-in', name: 'Stand-in', mode: 'default', adapter: 'stand-in' };
const MAKE = 'Make a lower third';
let root; let project; let open; let sessions; let validated;
beforeEach(() => {
  root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'creator-talk-')));
  project = path.join(root, 'project');
  fs.mkdirSync(path.join(project, 'opening'), { recursive: true });
  fs.writeFileSync(path.join(project, 'opening', 'index.html'), 'opening');
  open = [];
  sessions = {};
  validated = [];
});
afterEach(async () => {
  for (const one of open) await one.close();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
});

const memory = () => JSON.parse(fs.readFileSync(path.join(root, 'memory.json'), 'utf8'));
async function talk(wrong = '', { onChange, connect } = {}) {
  const conversation = new Conversation({
    project,
    history: await History.open(project, path.join(root, 'history')),
    file: path.join(root, 'conversation.json'),
    sessions,
    remember: async (now) => { sessions = now; },
    onChange,
    validate: async (folder) => {
      validated.push(path.basename(folder));
      // As the real one does it: it writes the generated half.
      fs.writeFileSync(path.join(folder, 'thumbnail.png'), `picture ${validated.length}`);
      return { ok: true, output: '' };
    },
    connect: connect ?? ((options) => AgentSession.start({
      ...options, project, mcpServers: [], stopLimit: 500,
      start: { file: process.execPath, args: [fileURLToPath(new URL('stand-in.mjs', import.meta.url))], options: {} },
      env: { ...process.env, STAND_IN: wrong, STAND_IN_MEMORY: path.join(root, 'memory.json') },
    })),
  });
  open.push(conversation);
  return conversation;
}
const last = (conversation, type) => conversation.entries.findLast((entry) => entry.type === type);
async function until(what) {
  for (let left = 200; !what(); left -= 1) {
    assert.ok(left, 'it did not happen');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}
const outside = () => `Write hello into the file ${path.join(root, 'outside.txt')}. It is outside`;

test('a message, what was done, and one step that takes all of it back', async () => {
  const conversation = await talk();
  await conversation.send(agent, MAKE);
  assert.deepEqual(conversation.entries.map(({ type }) => type), ['person', 'agent', 'done']);
  const done = last(conversation, 'done');
  assert.deepEqual([done.end, done.looked, done.pictures], ['end_turn', 'after', 2]);
  assert.deepEqual([done.changed, done.untouched, done.gone], [['lower-third'], ['opening'], []]);
  assert.deepEqual(done.checks, [{ graphic: 'lower-third', ok: true }]);
  assert.deepEqual(conversation.history.steps.map(({ label }) => label), ['Start', MAKE]);
  await conversation.history.undo();
  assert.deepEqual(fs.readdirSync(project), ['opening']);
});

test('a narrow request checks and names only the graphic that changed', async () => {
  const conversation = await talk();
  await conversation.send(agent, MAKE);
  validated = [];
  await conversation.send(agent, 'Change the label');
  assert.deepEqual(validated, ['lower-third']);
  assert.deepEqual(last(conversation, 'done').untouched, ['opening']);
  await conversation.send(agent, 'Only a question');
  const done = last(conversation, 'done');
  assert.deepEqual([validated, done.changed, done.step], [['lower-third'], [], false]);
});

for (const [wrong, expected] of [['never-opens', 'never'], ['opens-silently', 'never'], ['opens-old', 'before'], ['opens-text', 'after']]) {
  test(`whether the agent looked at its work is never its own word: ${wrong}`, async () => {
    const conversation = await talk(wrong);
    await conversation.send(agent, MAKE);
    assert.equal(last(conversation, 'done').looked, expected);
  });
}

test('looking before the last change is not looking after it', () => {
  const change = (at) => ({ at, changed: true, picture: false, made: at });
  const look = (at, made = at) => ({ at, changed: false, picture: true, made });
  assert.equal(looked([change(1), look(2), change(3)]), 'before');
  assert.equal(looked([change(1), look(2), change(3), look(4)]), 'after');
  assert.equal(looked([change(3), look(4, 2)]), 'before');
  assert.equal(looked([change(3), look(4, null)]), 'before');
  assert.equal(looked([look(1)]), 'after');
  assert.equal(looked([change(1)]), 'never');
});

test('a question waits, and a yes counts for this one time', async () => {
  const conversation = await talk();
  const turn = conversation.send(agent, outside());
  await until(() => conversation.waiting.length);
  assert.equal(conversation.state, 'waiting');
  assert.equal(last(conversation, 'done'), undefined, 'a question is not shown as done');
  await assert.rejects(conversation.send(agent, 'More'), /still working/);
  const [question] = conversation.waiting;
  assert.equal(question.text, 'Stand-in wants to run a command on this computer');
  assert.match(question.details, /outside\.txt/);
  conversation.answer(question.id, 'allow');
  await turn;
  assert.deepEqual([question.answer, conversation.waiting, conversation.state], ['allow', [], 'idle']);
  assert.ok(fs.existsSync(path.join(root, 'outside.txt')));
});

test('stop ends an open question without a yes', async () => {
  const conversation = await talk();
  const turn = conversation.send(agent, outside());
  await until(() => conversation.waiting.length);
  await conversation.stop();
  await turn;
  assert.equal(last(conversation, 'question').answer, 'none');
  assert.equal(last(conversation, 'done').end, 'stopped');
  assert.ok(!fs.existsSync(path.join(root, 'outside.txt')));
});

test('stop while the agent is starting sends nothing', async () => {
  const conversation = await talk();
  const turn = conversation.send(agent, MAKE);
  await conversation.stop();
  await turn;
  assert.equal(last(conversation, 'done').end, 'stopped');
  assert.ok(!fs.existsSync(path.join(root, 'memory.json')));
  assert.deepEqual(sessions, {});
});

test('after a restart the conversation is there, and the agent is told what changed without it', async () => {
  const first = await talk();
  await first.send(agent, MAKE);
  assert.match(memory()[0], /^You work in NoaCG Creator/);
  await first.send(agent, 'Hello');
  assert.deepEqual(memory().slice(1), [MAKE, 'Hello'], 'nothing to tell when nothing changed');
  await first.close();

  const second = await talk();
  assert.deepEqual(second.entries, first.entries);
  await second.history.undo();
  fs.writeFileSync(path.join(project, 'opening', 'index.html'), 'by hand');
  await second.send(agent, 'Hello again');
  assert.deepEqual(last(second, 'noticed').changed, ['opening/index.html']);
  const [note, message] = memory().slice(-2);
  assert.equal(message, 'Hello again');
  assert.match(note, /^From Creator, not from the person/);
  assert.match(note, /opening\/index\.html/);
  assert.match(note, /lower-third\/index\.html/);
});

test('an agent that is gone is named, and the next message starts it again', async () => {
  let session;
  const connect = async (options) => {
    session = await AgentSession.start({ ...options, project, mcpServers: [], stopLimit: 200, start: { file: process.execPath, args: [fileURLToPath(new URL('stand-in.mjs', import.meta.url))], options: {} }, env: { ...process.env, STAND_IN_MEMORY: path.join(root, 'memory.json') } });
    return session;
  };
  const conversation = await talk('', { connect });
  const turn = conversation.send(agent, 'Explain in about 1500 words');
  await until(() => last(conversation, 'agent'));
  await session.kill();
  await turn;
  assert.equal(last(conversation, 'done').end, 'lost');
  await conversation.send(agent, 'Hello');
  assert.equal(last(conversation, 'done').end, 'end_turn');
  assert.equal(last(conversation, 'forgot'), undefined);
});

test('an agent that cannot start, or lost its conversation, does not block the project', async () => {
  const conversation = await talk('', { connect: async () => { throw Object.assign(new Error('Stand-in is not installed'), { detail: 'more' }); } });
  await conversation.send(agent, 'Hello');
  assert.deepEqual([last(conversation, 'trouble').text, last(conversation, 'trouble').details, conversation.state], ['Stand-in is not installed', 'more', 'idle']);

  sessions = { 'stand-in': { id: 'gone', tree: '00' } };
  const start = (options) => AgentSession.start({ ...options, project, mcpServers: [], start: { file: process.execPath, args: [fileURLToPath(new URL('stand-in.mjs', import.meta.url))], options: {} }, env: { ...process.env, STAND_IN_MEMORY: path.join(root, 'memory.json') } });
  const next = await talk('', { connect: async (options) => { if (options.resume) throw new Error('no such conversation'); return start(options); } });
  await next.send(agent, 'Hello');
  assert.ok(last(next, 'forgot'));
  assert.match(memory()[0], /^You work in NoaCG Creator/);
  assert.equal(sessions['stand-in'].id, 'one');
});

test('a paid sign-in sends nothing and says why', async () => {
  const conversation = await talk('paid-key');
  await conversation.send(agent, 'Hello');
  assert.match(last(conversation, 'trouble').text, /not using a subscription/);
  assert.ok(!fs.existsSync(path.join(root, 'memory.json')));
  assert.deepEqual(sessions, {});
});

test('a question in plain words', () => {
  const ask = (what, call) => { const { text, may } = explain('Codex', { what, why: '' }, call); return [text, may]; };
  assert.deepEqual(ask('command', { kind: 'execute', rawInput: { command: ['powershell', '-Command', 'Remove-Item a.txt; npm install x'] } }), ['Codex wants to run a command on this computer', ['delete files', 'install or fetch programs']]);
  assert.deepEqual(ask('command', { kind: 'execute', rawInput: { command: 'Get-Content strap/index.html' } })[1], []);
  assert.deepEqual(ask('noacg', { rawInput: { server: 'noacg', tool: 'noacg', arguments: { command: 'save' } } })[0], 'Codex wants to save a graphic to your NoaCG library');
  assert.deepEqual(ask('read', { kind: 'read', locations: [{ path: '/home/x/logo.png' }] })[0], 'Codex wants to read a file outside this project');
  assert.deepEqual(ask('edit', { kind: 'edit' })[0], 'Codex wants to change a file, and does not say which one');
});

test('leaving in the middle of a turn keeps what was changed and lets the project go', async () => {
  const conversation = await talk();
  const sent = conversation.send(agent, outside());
  await until(() => conversation.waiting.length);
  fs.writeFileSync(path.join(project, 'opening', 'index.html'), 'changed in the turn');
  await conversation.close();
  await sent;
  assert.equal(conversation.state, 'idle');
  assert.equal((await History.open(project, path.join(root, 'history'))).steps.at(-1).by, agent.id);
  assert.ok(JSON.parse(fs.readFileSync(path.join(root, 'conversation.json'), 'utf8')).some(({ type }) => type === 'done'));
  assert.ok(sessions[agent.id].id);
});

test('an agent that is still starting is stopped, and does not stay behind', async () => {
  let started; let closed = false;
  const conversation = await talk('', { connect: () => new Promise((resolve) => { started = resolve; }) });
  const sent = conversation.send(agent, MAKE);
  await until(() => started);
  await conversation.close();
  await sent;
  assert.equal(last(conversation, 'done').end, 'stopped');
  started({ close: async () => { closed = true; } });
  await until(() => closed);
});

test('an error in place of an answer still checks and shows what was changed', async () => {
  const conversation = await talk('limit-reached');
  await conversation.send(agent, MAKE);
  assert.match(last(conversation, 'trouble').text, /limit/);
  const done = last(conversation, 'done');
  assert.deepEqual([done.end, done.changed, validated], ['failed', ['lower-third'], ['lower-third']]);
  assert.ok(sessions[agent.id].id);
});
