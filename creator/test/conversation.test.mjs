// The conversation of one project against the stand-in agent: what the window will show.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { packagesIn } from '../src/check.mjs';
import { asksIn, Conversation, graphicsWith, waitsIn } from '../src/conversation.mjs';
import { looked } from '../src/looks.mjs';
import { explain } from '../src/explain.mjs';
import { History } from '../src/history.mjs';
import { AgentSession } from '../src/session.mjs';
import { until as waitUntil } from './until.mjs';

const agent = { id: 'stand-in', name: 'Stand-in', mode: 'default', auto: 'review', adapter: 'stand-in', pictures: () => root };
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
async function talk(wrong = '', { onChange, connect, ...more } = {}) {
  const conversation = new Conversation({
    project,
    history: await History.open(project, path.join(root, 'history')),
    file: path.join(root, 'conversation.json'),
    sessions,
    remember: async (now) => { sessions = now; },
    onChange,
    ...more,
    shrink: (picture) => `small ${picture.length > 100}`,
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
/** How far each conversation got is told with a wait that ends without what it waited for. */
const until = (what) => waitUntil(what, () => open.map(({ state, doing, waiting, entries }) => ({ state, doing, waiting, last: entries.slice(-3) })));
const outside = () => `Write hello into the file ${path.join(root, 'outside.txt')}. It is outside`;

test('a question mark in the bold beginning of a line in a list is no question to the person', () => {
  const asks = (text) => asksIn({ type: 'agent', text });
  assert.equal(asks('The board is ready.\n\n- **Race**: the name of the event.\n- **Only five finishers?** Leave 6th, 7th and 8th empty.'), false);
  assert.equal(asks('Tell me first:\n\n1. **Colors?** Blue or green?\n2. **Clock**: up or down.'), true);
  assert.equal(asks('- **Which colors do you want?**'), true);
});

test('a question in plain words at the end of an answer is seen as one', async () => {
  const conversation = await talk();
  await conversation.send(agent, 'Plan a map');
  assert.deepEqual([last(conversation, 'done').end, last(conversation, 'done').asks, waitsIn(last(conversation, 'done'))], ['end_turn', true, true]);
  // What was made is there, and the question beside it.
  await conversation.send(agent, 'Plan a map and begin');
  assert.deepEqual([last(conversation, 'done').asks, waitsIn(last(conversation, 'done'))], [true, false]);
  await conversation.send(agent, 'Plan a map, a page');
  assert.equal(last(conversation, 'done').asks, undefined);
});

test('a message, what was done, and one step that takes all of it back', async () => {
  const conversation = await talk();
  await conversation.send(agent, MAKE);
  assert.deepEqual(conversation.entries.map(({ type }) => type), ['person', 'agent', 'done']);
  const done = last(conversation, 'done');
  assert.deepEqual([done.end, done.looks['lower-third'], done.pictures], ['end_turn', 'after', 2]);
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
    assert.equal(last(conversation, 'done').looks['lower-third'], expected);
  });
}

test('a picture that is opened in the next message counts for the last change, unless it changed since', async () => {
  const conversation = await talk('never-opens');
  await conversation.send(agent, MAKE);
  await conversation.send(agent, 'Hello');
  assert.equal(last(conversation, 'done').looks, undefined);
  await conversation.send(agent, 'Open the old picture');
  assert.equal(last(conversation, 'done').looks, undefined, 'older than the last change');
  await conversation.send(agent, 'Open the new picture');
  assert.deepEqual([last(conversation, 'done').looks, last(conversation, 'done').changed], [{ 'lower-third': 'after' }, []]);
  await conversation.send(agent, 'Open the new picture');
  assert.equal(last(conversation, 'done').looks, undefined, 'told once');

  await conversation.send(agent, MAKE);
  assert.equal(last(conversation, 'done').looks['lower-third'], 'never');
  fs.writeFileSync(path.join(project, 'lower-third', 'index.html'), 'by hand');
  await conversation.send(agent, 'Open the new picture');
  assert.equal(last(conversation, 'done').looks, undefined, 'the picture does not show what the person changed');
});

test('looking before the last change is not looking after it', () => {
  const change = (at) => ({ at, changed: true, picture: false, made: at });
  const look = (at, made = at) => ({ at, changed: false, picture: true, made });
  assert.equal(looked([change(1), look(2), change(3)]), 'before');
  assert.equal(looked([change(1), look(2), change(3), look(4)]), 'after');
  assert.equal(looked([change(3), look(4, 2)]), 'before');
  assert.equal(looked([change(3), look(4, null)]), 'unsure');
  assert.equal(looked([look(1, null), change(3)]), 'before');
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

test('what an agent asks after the stop is no question to the person any more', async () => {
  const conversation = await talk();
  const turn = conversation.send(agent, 'Ask after the stop');
  await until(() => last(conversation, 'agent'));
  await conversation.stop();
  await turn;
  assert.deepEqual([conversation.entries.filter(({ type }) => type === 'question'), conversation.waiting, last(conversation, 'done').end], [[], [], 'stopped']);
  // The next message asks as always.
  const next = conversation.send(agent, outside());
  await until(() => conversation.waiting.length);
  conversation.answer(last(conversation, 'question').id, 'refuse');
  await next;
});

test('a step on a new graphic that ends after the stop is still heard', async () => {
  const heard = [];
  const real = await talk();
  const { connect } = real;
  const conversation = await talk('', { connect: (options) => connect({ ...options, auto: true, onEvent: (event) => { try { options.onEvent(event); } catch (error) { heard.push(error.message); } if (event.type === 'tool') heard.push(conversation.state); } }) });
  const sent = conversation.send(agent, 'Go on after the stop', { auto: true });
  await until(() => last(conversation, 'agent'));
  await conversation.stop();
  await sent;
  assert.equal(fs.readFileSync(path.join(project, 'board', 'index.html'), 'utf8'), '<b>LATE</b>');
  assert.deepEqual(heard, ['working', 'checking']);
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

test('advice for one agent goes to that agent only, once', async () => {
  const conversation = await talk();
  await conversation.send({ ...agent, advice: '- Larger, please.' }, 'Hello');
  assert.match(memory()[0], /^You work in NoaCG Creator[^]*\n- Larger, please\.$/);
  await conversation.send({ ...agent, advice: '- Larger, please.' }, 'Hello again');
  assert.equal(memory().filter((text) => text.includes('Larger')).length, 1);
  await conversation.renew(async () => {});
  await conversation.send(agent, 'Hello');
  assert.doesNotMatch(memory().findLast((text) => text.startsWith('You work in')), /Larger|undefined/);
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

test('a question in plain words', () => {
  const ask = (what, call) => { const { text, may } = explain('Codex', { what, why: '' }, call); return [text, may]; };
  assert.deepEqual(ask('command', { kind: 'execute', rawInput: { command: ['powershell', '-Command', 'Remove-Item a.txt; npm install x'] } }), ['Codex wants to run a command on this computer', ['delete files', 'install or fetch programs']]);
  assert.deepEqual(ask('command', { kind: 'execute', rawInput: { command: 'Get-Content strap/index.html' } })[1], []);
  assert.deepEqual(ask('noacg', { rawInput: { server: 'noacg', tool: 'noacg', arguments: { command: 'save' } } })[0], 'Codex wants to save a graphic to your NoaCG library');
  // Two steps of NoaCG's own tool at once: Codex asks without saying for which.
  const unnamed = (serverName) => ({ kind: 'execute', title: 'MCP tool call approval', rawInput: { serverName, description: `Allow the ${serverName} MCP server to run tool "x"?`, schema: {} } });
  assert.deepEqual(ask('command', unnamed('noacg')), ['Codex wants to use the NoaCG tools, and does not say for which step', []]);
  assert.deepEqual(ask('command', unnamed('other')), ['Codex wants to use a tool that is not part of Creator', []]);
  assert.match(explain('Codex', { what: 'command', why: '' }, unnamed('other')).command, /^Allow the other MCP server to run tool/);
  assert.equal(explain('Codex', { what: 'command', why: '' }, { kind: 'execute', rawInput: { server: 'other', tool: 'send', arguments: {} } }).command, 'other: send');
  // A tool of somebody else's cannot name itself so.
  assert.equal(ask('other', { kind: 'other', _meta: { claudeCode: { toolName: 'mcp__other__x' } }, rawInput: { serverName: 'noacg', server: 'noacg' } })[0], 'Codex wants to use a tool that Creator does not know');
  assert.equal(ask('command', { kind: 'execute' })[0], 'Codex wants to take a step that it does not describe');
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

test('a message that ends because the window closes says so, and the agent hears it with the next one', async () => {
  const first = await talk();
  const sent = first.send(agent, outside());
  await until(() => first.waiting.length);
  await first.close();
  await first.close();
  await sent;
  assert.equal(last(first, 'done').end, 'interrupted');
  const second = await talk();
  await second.send(agent, 'Go on with it.');
  // Nothing was changed, and it is told all the same, with what it was asked.
  const heard = memory().join('\n');
  assert.match(heard, /closed in the middle of your last answer/);
  assert.ok(heard.slice(heard.indexOf('closed in the middle')).includes(outside()));
});

test('a message that never reached its agent is told to it after the window was closed', async () => {
  let started = false;
  const first = await talk('', { connect: () => { started = true; return new Promise(() => {}); } });
  const sent = first.send(agent, 'A blue strap, please');
  await until(() => started);
  await first.close();
  await sent;
  const second = await talk();
  await second.send(agent, 'Go on with it.');
  assert.match(memory().join('\n'), /this window was closed before the last message was done\. The person had asked for this:\nA blue strap, please/);
});

test('what was asked before the window closed is told again only while it still counts', async () => {
  const heard = () => memory().join('\n');
  const cut = async (text) => {
    const conversation = await talk('', { connect: () => new Promise(() => {}) });
    const sent = conversation.send(agent, text);
    await until(() => conversation.entries.some((entry) => entry.text === text));
    await conversation.close();
    await sent;
  };
  // Closed twice, and the second message alone would say nothing.
  await cut('A blue strap, please');
  await cut('Go on with it.');
  let next = await talk();
  await next.send(agent, 'Hello');
  assert.match(heard(), /asked for this:\nA blue strap, please\n\nGo on with it\./);
  await next.close();
  // A new conversation knows nothing of the old one.
  await cut('A red clock, please');
  next = await talk();
  await next.renew(async () => {});
  await next.send(agent, 'Hello again');
  assert.doesNotMatch(heard(), /A red clock, please/);
});

test('what was taken back after the window closed is not asked for again', async () => {
  const first = await talk();
  const sent = first.send(agent, outside());
  await until(() => first.waiting.length);
  fs.writeFileSync(path.join(project, 'opening', 'index.html'), 'changed in the turn');
  await first.close();
  await sent;
  const second = await talk();
  await second.history.undo();
  await second.send(agent, 'Hello');
  const note = memory().at(-2);
  assert.match(note, /window was closed in the middle of your last answer, and then the person took back everything/);
  assert.ok(!note.includes('had asked for this'));
});

test('a message that the person stopped stays stopped, also when the window closes right after', async () => {
  const conversation = await talk();
  const sent = conversation.send(agent, outside());
  await until(() => conversation.waiting.length);
  const stops = conversation.stop();
  await conversation.close();
  await Promise.all([sent, stops]);
  assert.equal(last(conversation, 'done').end, 'stopped');
});

test('an agent that is still starting ends with the window, and does not stay behind', async () => {
  let started; let closed = false;
  const conversation = await talk('', { connect: () => new Promise((resolve) => { started = resolve; }) });
  const sent = conversation.send(agent, MAKE);
  await until(() => started);
  await conversation.close();
  await sent;
  assert.equal(last(conversation, 'done').end, 'interrupted');
  started({ close: async () => { closed = true; } });
  await until(() => closed);
});

test('an error in place of an answer still checks and shows what was changed', async () => {
  const conversation = await talk('limit-reached');
  await conversation.send(agent, MAKE);
  const trouble = last(conversation, 'trouble');
  assert.equal(trouble.kind, 'limit');
  assert.match(trouble.text, /Your plan or credit for Stand-in is used up/);
  assert.match(trouble.details, /session limit/);
  const done = last(conversation, 'done');
  assert.deepEqual([done.end, done.changed, validated], ['failed', ['lower-third'], ['lower-third']]);
  assert.ok(sessions[agent.id].id);
});

test('a question of the agent waits, and the answer goes back in its form', async () => {
  const conversation = await talk();
  const ask = async (answers) => {
    const sent = conversation.send(agent, 'Ask me');
    await until(() => conversation.waiting.length);
    assert.equal(conversation.state, 'waiting');
    const [entry] = conversation.waiting;
    assert.deepEqual([entry.type, entry.text, entry.questions[0].choices.map(({ name }) => name), entry.questions[0].own], ['asked', 'Which color?', ['Red', 'Blue'], 'question_0_custom']);
    conversation.answer(entry.id, answers);
    await sent;
    return [last(conversation, 'agent').text, last(conversation, 'asked').answer.map(({ answer }) => answer)];
  };
  assert.deepEqual(await ask({ question_0: { picks: [1] } }), ['You said {"action":"accept","content":{"question_0":"Blue"}}', ['Blue']]);
  assert.deepEqual(await ask({ question_0: { picks: [], own: 'Green' } }), ['You said {"action":"accept","content":{"question_0_custom":"Green"}}', ['Green']]);
  assert.deepEqual(await ask(null), ['You said {"action":"decline"}', []]);
});

test('an answer that the agent did not wait for goes to it as the next message, in the same step', async () => {
  const conversation = await talk();
  const sent = conversation.send(agent, 'Ask me, and go on');
  await until(() => conversation.waiting.length && last(conversation, 'agent'));
  await until(() => fs.existsSync(path.join(root, 'memory.json.asked')));
  conversation.answer(conversation.waiting[0].id, { question_0: { picks: [0] } });
  await sent;
  assert.equal(memory().at(-1), '> Color\n\nRed');
  assert.equal(conversation.entries.filter(({ type }) => type === 'person').length, 1);
  assert.equal(last(conversation, 'done').end, 'end_turn');
});

test('stopping ends a question of the agent too', async () => {
  const conversation = await talk();
  const sent = conversation.send(agent, 'Ask me, and go on');
  await until(() => conversation.waiting.length);
  await conversation.stop();
  await sent;
  assert.equal(conversation.waiting.length, 0);
  assert.equal(last(conversation, 'done').end, 'stopped');
});

test('without a sign-in nothing is sent, and after it the program is started again', async () => {
  const conversation = await talk('signed-out');
  await conversation.send(agent, 'Hello');
  assert.equal(last(conversation, 'trouble').kind, 'sign-in');
  assert.equal(fs.existsSync(path.join(root, 'memory.json')), false);
  fs.writeFileSync(path.join(root, 'memory.json.signed-in'), '');
  await conversation.send(agent, 'Hello');
  assert.equal(last(conversation, 'agent').text, 'OK');
});

test('a chosen model is used, and a new conversation knows nothing of the old one', async () => {
  const heard = [];
  const conversation = await talk();
  conversation.onModels = (...one) => heard.push(one);
  await conversation.prepare(agent);
  assert.deepEqual(heard, [['stand-in', { id: 'model', value: 'large', choices: [{ value: 'large', name: 'Large 3', about: 'For complex work', usual: 'recommended' }, { value: 'small', name: 'Small', about: '' }] }, true]]);
  await conversation.send(agent, 'Which model', { model: 'small' });
  assert.equal(last(conversation, 'agent').text, 'small');
  await conversation.send(agent, 'Which model', { model: 'gone' });
  assert.match(last(conversation, 'trouble').text, /does not offer this model any more/);
  const before = memory().length;
  await conversation.renew(async () => {});
  await conversation.send(agent, 'Hello');
  assert.equal(last(conversation, 'fresh').all, true);
  assert.match(memory()[before], /You work in NoaCG Creator/);
});

test('in its own auto mode the agent asks only when it is not sure, and the chat shows what ran', async () => {
  const conversation = await talk();
  await conversation.send(agent, 'Run dir and then copy a b', { auto: true });
  assert.equal(last(conversation, 'question'), undefined);
  assert.deepEqual([last(conversation, 'ran').count, last(conversation, 'ran').command], [2, 'dir\n\ncopy a b']);
  await conversation.send(agent, 'Run dir and then https://noacg.studio', { auto: true });
  assert.deepEqual([last(conversation, 'ran').command, last(conversation, 'ran').web], ['https://noacg.studio', true]);
  const sent = conversation.send(agent, 'Run dir and then unsure', { auto: true });
  await until(() => conversation.waiting.length);
  assert.equal(last(conversation, 'question').command, 'unsure');
  conversation.answer(conversation.waiting[0].id, 'refuse');
  await sent;
  assert.equal(last(conversation, 'agent').text, 'done refused');
  // Back to asking, from the next command on.
  const asks = conversation.send(agent, 'Run dir and then dir', { auto: false });
  await until(() => conversation.waiting.length);
  await conversation.useAuto(true);
  conversation.answer(conversation.waiting[0].id, 'allow');
  await asks;
  assert.equal(conversation.entries.filter(({ type }) => type === 'question').length, 2);
});

for (const wrong of ['no-review', 'review-falls-back']) {
  test(`without its own auto mode the agent asks, and never goes on in another mode: ${wrong}`, async () => {
    const conversation = await talk(wrong);
    const sent = conversation.send(agent, 'Run dir and then dir', { auto: true });
    for (let i = 0; i < 2; i += 1) {
      await until(() => conversation.waiting.length);
      assert.equal(conversation.hasAuto('stand-in'), false);
      conversation.answer(conversation.waiting[0].id, 'allow');
      await until(() => !conversation.waiting.length || i);
    }
    await sent;
    assert.equal(last(conversation, 'agent').text, 'done done');
  });
}

for (const auto of [false, true]) {
  test(`an agent that changes its mode while it works goes back to the chosen one${auto ? ', auto' : ''}`, async () => {
    const conversation = await talk();
    await conversation.send(agent, 'Change your mode', { auto });
    assert.equal(last(conversation, 'agent').text, `Now in ${auto ? 'review' : 'default'}`);
    assert.equal(last(conversation, 'done').end, 'end_turn');
  });
}

test('an agent that does not stay in the chosen mode is stopped, and the chat says so', async () => {
  const conversation = await talk();
  await conversation.send(agent, 'Change your mode and keep it', { auto: true });
  assert.match(last(conversation, 'warned').text, /Creator stopped it/);
  assert.notEqual(last(conversation, 'done').end, 'end_turn');
});

test('a choice made while the agent starts counts for this message', async () => {
  let go;
  const wait = new Promise((resolve) => { go = resolve; });
  let session;
  const conversation = await talk('', { connect: async (options) => {
    await wait;
    session = await AgentSession.start({ ...options, project, mcpServers: [], start: { file: process.execPath, args: [fileURLToPath(new URL('stand-in.mjs', import.meta.url))], options: {} }, env: { ...process.env, STAND_IN_MEMORY: path.join(root, 'memory.json') } });
    return session;
  } });
  const sent = conversation.send(agent, 'Hello', { auto: true });
  await conversation.useAuto(false);
  go();
  await sent;
  assert.equal(session.mode, 'default');
});

test('what comes into the folder while the agent runs is asked about too', async () => {
  let there = null;
  const conversation = await talk('', { brought: () => there });
  await conversation.send(agent, 'Hello');
  there = { text: 'This folder brings something', accept: async () => { there = null; } };
  const answer = async (pick) => {
    const sent = conversation.send(agent, 'Hello again');
    await until(() => conversation.waiting.length);
    conversation.answer(conversation.waiting[0].id, { yes: { picks: [pick] } });
    await sent;
  };
  await answer(1);
  assert.match(last(conversation, 'trouble').text, /^Nothing was sent\./);
  assert.equal(memory().filter((text) => text === 'Hello again').length, 0);
  await answer(0);
  assert.equal(conversation.entries.at(-1).end, 'end_turn');
  assert.equal(memory().filter((text) => text === 'Hello again').length, 1);
});

test('links that lead out of the folder are asked about until nothing new is there, and one no counts for every agent of the message', async () => {
  const there = ['first', 'second'];
  const started = () => fs.existsSync(path.join(root, 'memory.json'));
  const conversation = await talk('', { links: () => (there.length ? { text: `This folder has links: ${there[0]}`, accept: async () => { there.shift(); } } : null) });
  const answer = async (...picks) => {
    const sent = conversation.send(agent, 'Hello');
    for (const pick of picks) {
      await until(() => conversation.waiting.length);
      conversation.answer(conversation.waiting[0].id, { yes: { picks: [pick] } });
      await until(() => !conversation.waiting.length);
    }
    await sent;
  };
  await answer(1);
  assert.match(last(conversation, 'trouble').text, /^Nothing was sent\./);
  assert.equal(started(), false);
  // Another one came while the question stood.
  await answer(0, 1);
  assert.equal(started(), false);
  assert.deepEqual(there, ['second']);
  const asked = () => conversation.entries.filter(({ type }) => type === 'asked').length;
  const before = asked();
  const both = conversation.send(agent, 'Hello', { makers: [1, 2].map((number) => ({ agent, numbers: [number] })) });
  await until(() => conversation.waiting.length);
  conversation.answer(conversation.waiting[0].id, { yes: { picks: [1] } });
  await both;
  assert.deepEqual([asked() - before, started()], [1, false]);
  await answer(0);
  assert.equal(conversation.entries.at(-1).end, 'end_turn');
});

test('a link that comes while another question stands is asked about before the agent starts', async () => {
  let there = false;
  const conversation = await talk('', { undecided: () => true, links: () => (there ? { text: 'This folder has links', accept: async () => assert.fail('nobody agreed') } : null) });
  const sent = conversation.send(agent, 'Hello');
  await until(() => conversation.waiting.length);
  there = true;
  conversation.answer(conversation.waiting[0].id, { yes: { picks: [0] } });
  await until(() => last(conversation, 'asked').text === 'This folder has links');
  assert.equal(fs.existsSync(path.join(root, 'memory.json')), false);
  conversation.answer(conversation.waiting[0].id, { yes: { picks: [1] } });
  await sent;
  assert.equal(fs.existsSync(path.join(root, 'memory.json')), false);
});

test('with such links no agent starts ahead of a message, and Stop ends the question', async () => {
  const links = { text: 'This folder has links', accept: async () => assert.fail('nobody agreed') };
  const conversation = await talk('', { links: (one) => (one.id === agent.id ? links : null) });
  await conversation.prepare(agent, false);
  assert.deepEqual([conversation.waiting.length, conversation.state, fs.existsSync(path.join(root, 'memory.json'))], [0, 'idle', false]);
  assert.equal(last(conversation, 'trouble'), undefined);
  const sent = conversation.send(agent, 'Hello');
  await until(() => conversation.waiting.length);
  await conversation.stop();
  await sent;
  assert.deepEqual([conversation.waiting.length, fs.existsSync(path.join(root, 'memory.json'))], [0, false]);
  // Another agent, which is not asked about, goes on in the same message.
  const other = { ...agent, id: 'other', name: 'Other' };
  const both = conversation.send(agent, 'Hello', { makers: [{ agent, numbers: [1] }, { agent: other, numbers: [2] }] });
  await until(() => conversation.waiting.length);
  conversation.answer(conversation.waiting[0].id, { yes: { picks: [1] } });
  await both;
  assert.equal(fs.existsSync(path.join(root, 'memory.json')), true);
});

test('a sign-in that is billed by use is asked about before anything is sent, and a yes is kept', async () => {
  const kept = [];
  const conversation = await talk('paid-key', { choose: async ({ id }, pays) => { kept.push([id, pays]); } });
  const answer = async (pick) => {
    const sent = conversation.send(agent, 'Hello');
    await until(() => conversation.waiting.length);
    assert.match(last(conversation, 'asked').text, /billed by use/);
    assert.equal(fs.existsSync(path.join(root, 'memory.json')), false);
    conversation.answer(conversation.waiting[0].id, { yes: { picks: [pick] } });
    await sent;
  };
  await answer(1);
  assert.deepEqual([last(conversation, 'trouble').kind, kept], ['pays', []]);
  assert.match(last(conversation, 'trouble').text, /^Nothing was sent\./);
  await answer(0);
  assert.equal(last(conversation, 'agent').text, 'OK');
  await conversation.send(agent, 'Hello again');
  assert.deepEqual([kept, conversation.entries.filter(({ type }) => type === 'asked').length], [[['stand-in', 'api_key']], 2]);
});

test('with a key on this computer the first message asks once what to use, before anything is started', async () => {
  let started = 0;
  let pays;
  const conversation = await talk('', { undecided: () => !pays, choose: async (_, choice) => { pays = choice; }, connect: (options) => { started += 1; return AgentSession.start({ ...options, project, mcpServers: [], start: { file: process.execPath, args: [fileURLToPath(new URL('stand-in.mjs', import.meta.url))], options: {} }, env: { ...process.env, STAND_IN_MEMORY: path.join(root, 'memory.json') } }); } });
  await conversation.prepare(agent, false);
  assert.deepEqual([started, conversation.entries.length], [0, 0]);
  const first = conversation.send(agent, 'Hello');
  await until(() => conversation.waiting.length);
  await conversation.stop();
  await first;
  assert.deepEqual([started, pays], [0, undefined]);
  const second = conversation.send(agent, 'Hello');
  await until(() => conversation.waiting.length);
  assert.deepEqual(last(conversation, 'asked').questions[0].choices.map(({ name }) => name), ['My account', 'The API key']);
  assert.equal(started, 0);
  conversation.answer(conversation.waiting[0].id, { yes: { picks: [1] } });
  await second;
  assert.deepEqual([started, pays], [1, 'key']);
  await conversation.send(agent, 'Hello again');
  assert.equal(conversation.entries.filter(({ type }) => type === 'asked').length, 2);
});

test('a model that the agent chose of its own service gets no message before the person agreed', async () => {
  let agreed = false;
  const asks = { ...agent, ownService: { about: 'It chose this itself.' } };
  const conversation = await talk('', { serves: () => (agreed ? null : { accept: async () => { agreed = true; } }) });
  const first = conversation.send(asks, 'Hello');
  await until(() => conversation.waiting.length);
  assert.match(last(conversation, 'asked').text, /^Your messages would go to “.+”\. It chose this itself\.$/);
  conversation.answer(conversation.waiting[0].id, { yes: { picks: [1] } });
  await first;
  assert.equal(agreed, false);
  assert.equal(conversation.entries.some(({ type }) => type === 'text'), false);
  const second = conversation.send(asks, 'Hello');
  await until(() => conversation.waiting.length);
  conversation.answer(conversation.waiting[0].id, { yes: { picks: [0] } });
  await second;
  assert.equal(agreed, true);
  await conversation.send(asks, 'Hello again');
  assert.equal(conversation.entries.filter(({ type }) => type === 'asked').length, 2);
});

test('a choice of what pays that changes elsewhere holds from the next message, and for one that is starting', async () => {
  const started = [];
  let pays = 'key';
  let meanwhile = () => {};
  const conversation = await talk('', { pays: () => pays, connect: async (options) => { started.push(pays); const session = await AgentSession.start({ ...options, project, mcpServers: [], start: { file: process.execPath, args: [fileURLToPath(new URL('stand-in.mjs', import.meta.url))], options: {} }, env: { ...process.env, STAND_IN_MEMORY: path.join(root, 'memory.json') } }); meanwhile(); return session; } });
  await conversation.send(agent, 'Hello');
  await conversation.send(agent, 'Hello');
  assert.deepEqual(started, ['key']);
  pays = 'account';
  await conversation.send(agent, 'Hello');
  assert.deepEqual(started, ['key', 'account']);
  pays = 'key';
  meanwhile = () => { pays = 'account'; meanwhile = () => {}; };
  await conversation.send(agent, 'Hello');
  assert.deepEqual(started, ['key', 'account', 'key', 'account']);
  assert.equal(last(conversation, 'agent').text, 'OK');
  // Changed at the last moment, while what the agent needs to know is written down: nothing goes out.
  const { remember } = conversation;
  conversation.remember = async (...sessions) => { pays = 'key'; return remember?.(...sessions); };
  await conversation.send(agent, 'Hello');
  assert.match(last(conversation, 'trouble').text, /was changed\. Nothing was sent/);
});

test('a no to the bill starts the agent anew, so a sign-in from outside Creator counts', async () => {
  let started = 0;
  let billed = true;
  const conversation = await talk('', { connect: async (options) => { started += 1; const session = await AgentSession.start({ ...options, project, mcpServers: [], start: { file: process.execPath, args: [fileURLToPath(new URL('stand-in.mjs', import.meta.url))], options: {} }, env: { ...process.env, STAND_IN_MEMORY: path.join(root, 'memory.json') } }); if (billed) { session.signIn = 'api_key'; session.signIns = ['subscription']; } return session; } });
  const sent = conversation.send(agent, 'Hello').catch((error) => error);
  await until(() => conversation.waiting.length);
  conversation.answer(conversation.waiting[0].id, { question_0: { picks: [1] } });
  await sent;
  assert.equal(started, 1);
  billed = false;
  await conversation.send(agent, 'Hello');
  assert.deepEqual([started, conversation.waiting.length], [2, 0]);
});

test('a sign-in that changes in the middle of a message stops it, and the next one asks', async () => {
  const conversation = await talk();
  await conversation.send(agent, 'Change who pays');
  assert.match(last(conversation, 'trouble').text, /signed in with an API key now\. It was stopped/);
  assert.equal(conversation.state, 'idle');
  const sent = conversation.send(agent, 'Hello');
  await until(() => conversation.waiting.length);
  assert.match(last(conversation, 'asked').text, /billed by use/);
  await conversation.stop();
  await sent;
});

test('a stop at a question of Creator ends it, and nothing is started', async () => {
  let started = 0;
  const conversation = await talk('', { brought: () => ({ text: 'This folder brings something', accept: async () => {} }), connect: () => { started += 1; } });
  const sent = conversation.send(agent, 'Hello');
  await until(() => conversation.waiting.length);
  await conversation.stop();
  await sent;
  assert.deepEqual([started, conversation.waiting.length, last(conversation, 'done').end], [0, 0, 'stopped']);
});

test('a picture that the agent makes itself is no question and is shown, but is no look at the graphic', async () => {
  const conversation = await talk();
  await conversation.send(agent, 'Paint a stage');
  assert.equal(last(conversation, 'question'), undefined);
  assert.equal(last(conversation, 'made').picture, 'small true');
  assert.equal(last(conversation, 'done').pictures, 0);
});

test('a picture that a helper of the agent made is shown when it is put in, and once', async () => {
  const conversation = await talk();
  await conversation.send(agent, 'Let a helper paint');
  assert.equal(conversation.entries.filter(({ type }) => type === 'made').length, 1);
});

test('only a picture that the NoaCG tool made of a graphic is a look at that graphic', async () => {
  const conversation = await talk();
  await conversation.send(agent, MAKE);
  await conversation.send(agent, 'Look at something else');
  assert.deepEqual([last(conversation, 'done').looks, last(conversation, 'done').pictures], [{ 'lower-third': 'never', opening: 'after' }, 1]);
  await conversation.send(agent, 'Look at something else in a shell');
  assert.deepEqual(last(conversation, 'done').looks, { 'lower-third': 'after', opening: 'after' });
});

test('a look counts also when the agent tells of the call before it says what it asks for', async () => {
  const conversation = await talk();
  await conversation.send(agent, 'Look the way of Claude Code, asks');
  assert.equal(last(conversation, 'done').looks['lower-third'], 'after');
  assert.equal(conversation.entries.filter(({ type }) => type === 'question').length, 0, 'the NoaCG tool needs no yes');
});

test('files are found under the names that an agent gives them', async () => {
  const conversation = await talk();
  for (const [message, looked] of [['Look under other names', 'after'], ['Look under other names, old', 'before'], ['Look under other names, unknown, old', 'before']]) {
    await conversation.send(agent, message);
    assert.equal(last(conversation, 'done').looks['lower-third'], looked, message);
  }
  assert.match(last(conversation, 'done').order[0].files[0], /^project:/);
});

test('while an agent works without a word, a new graphic and what it does are told', async () => {
  let there = false;
  const conversation = await talk('', { onChange: () => { there ||= fs.existsSync(path.join(project, 'second')) && conversation.state === 'working'; } });
  const sent = conversation.send(agent, 'Work without a word');
  await until(() => conversation.doing === 'Checking the graphic');
  assert.ok(there);
  await conversation.stop();
  await sent;
  assert.equal(conversation.doing, null);
});

test('what an agent does is told with the graphic or the picture of the person that it is about', async () => {
  let conversation;
  const said = [];
  conversation = await talk('', { onChange: () => { const now = conversation?.doing && JSON.stringify([conversation.doing, conversation.about]); if (now && now !== said.at(-1)) said.push(now); } });
  const graphic = { graphic: 'lower-third' };
  // One that is there: of a graphic whose first file is only being written nobody knows a name.
  fs.mkdirSync(path.join(project, 'lower-third'), { recursive: true });
  fs.writeFileSync(path.join(project, 'lower-third', 'index.html'), 'lower-third');
  await conversation.send(agent, 'Look under other names');
  assert.deepEqual(said.splice(0).map((one) => JSON.parse(one)), [['Changing files', graphic], ['Checking the graphic', graphic], ['Looking at a picture', graphic]]);
  // Two were shown, and nothing says which one this is.
  await conversation.send(agent, 'Look at two');
  assert.deepEqual(JSON.parse(said.splice(0).at(-1)), ['Looking at a picture', { graphic: null }]);
  await conversation.send(agent, 'Look at what was brought');
  assert.deepEqual(said.map((one) => JSON.parse(one)), [['Looking at a picture', { file: 'Logo.png' }], ['Looking at a picture', { file: 'Poster' }], ['Looking at a picture', null]]);
});

test('an agent that installs parts of its own first says so until it works', async () => {
  const parts = Promise.withResolvers();
  const whole = await talk();
  const said = [];
  const conversation = await talk('', {
    connect: async (options) => { options.onEvent({ type: 'installs' }); await parts.promise; return whole.connect(options); },
    onChange: () => { if (conversation) said.push([conversation.state, conversation.doing]); },
  });
  const sent = conversation.send(agent, 'Hello');
  await until(() => /installs its own parts/i.test(conversation.doing));
  assert.equal(conversation.state, 'starting');
  parts.resolve();
  await sent;
  assert.ok(said.some(([state, doing]) => state === 'working' && !doing));
  assert.ok(!said.some(([state, doing]) => state === 'working' && /installs/i.test(doing)));
});

test('what the program of an agent says about itself is not taken for the agent, and only a warning is shown', async () => {
  const conversation = await talk();
  await conversation.send(agent, 'Tell me');
  assert.equal(last(conversation, 'agent').text, 'Told it.');
  assert.deepEqual(conversation.entries.filter(({ type }) => type === 'warned').map(({ text, details }) => [text, details]), [['Stand-in could not start the NoaCG tools. Send your message again, and it tries once more.', 'A tool did not start. noacg']]);
  // The rest is there for whoever looks for a fault, once each.
  const notices = () => { try { return fs.readFileSync(path.join(path.dirname(conversation.file), 'notices.txt'), 'utf8').match(/Stand-in: \S+/g); } catch { return null; } };
  await until(() => notices()?.length === 2);
  await new Promise((resolve) => { setTimeout(resolve, 250); });
  assert.deepEqual(notices(), ['Stand-in: Plugin.', 'Stand-in: Codex']);
});

test('what an agent starts from is not shown before the agent looks at its own version', async () => {
  const seen = [];
  const forming = new Set();
  let conversation = null;
  conversation = await talk('', { onChange: () => {
    if (conversation?.state === 'working' && fs.existsSync(path.join(project, 'bracket')) && !conversation.begun.length) forming.add(conversation.forming.join());
    const file = path.join(project, 'bracket', 'index.html');
    const now = !conversation || !fs.existsSync(file) ? null : `${fs.readFileSync(file, 'utf8')} ${conversation.begun.length ? 'hidden' : 'shown'}`;
    if (now && now !== seen.at(-1)) seen.push(now);
  } });
  await conversation.send(agent, 'Start from a template');
  // How often the files are seen between two steps depends on the computer. What is shown does not.
  // A file that is being written can be empty for a moment.
  assert.equal(seen.find((one) => one.startsWith('<')), '<b>BLAND</b> hidden');
  assert.deepEqual(seen.filter((one) => one.endsWith('shown')), ['<b>OWN</b> shown']);
  assert.equal(seen.at(-1), '<b>OWN</b> shown');
  // The person sees it when it is done, not when the agent looked at it once.
  assert.ok(forming.has('bracket'));
});

test('what an agent thinks is shown as it comes, and never as its answer', async () => {
  const conversation = await talk();
  await conversation.send(agent, 'Think');
  assert.deepEqual(conversation.entries.filter(({ type }) => ['thought', 'agent'].includes(type)).map(({ type, text }) => [type, text]), [['thought', '**Which color.** Blue fits a morning.'], ['agent', 'Blue.'], ['thought', 'Is it readable?']]);
});

test('what an agent said before its question stands above it', async () => {
  const conversation = await talk();
  const sent = conversation.send(agent, 'Speak late');
  await until(() => conversation.waiting.length && last(conversation, 'agent'));
  conversation.answer(conversation.waiting[0].id, 'allow');
  await sent;
  assert.deepEqual(conversation.entries.map(({ type, text }) => (type === 'agent' ? text : type)), ['person', 'I need the list first.', 'question', 'Done.', 'done']);
});

test('the first message says that everything may be used and that nothing has to be set up', async () => {
  const conversation = await talk();
  await conversation.send(agent, 'Hello');
  assert.match(memory()[0], /its image model and the web/);
  assert.match(memory()[0], /"picture" command[^\n]*never holds words[^\n]*"filelist"[^\n]*"rundown\.json"/);
  assert.match(memory()[0], /cannot make the picture[^\n]*say plainly[^\n]*plus button/);
  assert.match(memory()[0], /Do not run setup/);
});

test('pictures opened while a NoaCG check writes files are looked at after the last change', async () => {
  const conversation = await talk();
  await conversation.send(agent, 'Look while it is checked');
  assert.equal(last(conversation, 'done').looks['lower-third'], 'after');
});

test('what a NoaCG check writes while it takes a picture is not the change of the command after it', async () => {
  const conversation = await talk();
  await conversation.send(agent, 'Look, and list the files');
  assert.equal(last(conversation, 'done').looks['lower-third'], 'after', JSON.stringify(last(conversation, 'done').order));
});

test('what a NoaCG check writes beside other calls is no change by the agent', async () => {
  const conversation = await talk();
  await conversation.send(agent, 'Look beside the check');
  assert.equal(last(conversation, 'done').looks['lower-third'], 'after', JSON.stringify(last(conversation, 'done').order));
  // The picture was opened, and its age cannot be told any more.
  await conversation.send(agent, 'Look beside the check, gone');
  assert.equal(last(conversation, 'done').looks['lower-third'], 'unsure');
});

test('a picture from a browser of the agent counts as one that nobody can judge', async () => {
  const conversation = await talk();
  for (const message of ['Look in a browser', 'Look in a browser and check']) {
    await conversation.send(agent, message);
    assert.equal(last(conversation, 'done').looks['lower-third'], 'unsure', message);
  }
});

test('a command that an agent runs without a question shows in Ask too', async () => {
  const conversation = await talk();
  await conversation.send(agent, 'Run unasked dir', { auto: false });
  assert.equal(last(conversation, 'ran').command, 'dir');
});

test('an agent that ends at a no without a word is named, one that says something is not', async () => {
  const conversation = await talk();
  for (const [message, answer, end] of [['Say nothing at a no', 'refuse', 'refused'], ['Say nothing at a no', 'allow', 'end_turn'], [outside(), 'refuse', 'end_turn']]) {
    const sent = conversation.send(agent, message);
    await until(() => conversation.waiting.length);
    conversation.answer(conversation.waiting[0].id, answer);
    await sent;
    assert.equal(last(conversation, 'done').end, end, message);
  }
});

test('what a stopped agent still writes belongs to its own step', async () => {
  const conversation = await talk();
  const sent = conversation.send(agent, 'Write after the stop');
  // The agent has it. A stop before that would find nothing to write.
  await until(() => fs.existsSync(path.join(root, 'memory.json')) && fs.readFileSync(path.join(root, 'memory.json'), 'utf8').includes('Write after the stop'));
  await conversation.stop();
  await sent;
  assert.deepEqual([last(conversation, 'done').end, last(conversation, 'done').changed], ['stopped', ['lower-third']]);
  // Later than that it is still said truly.
  fs.writeFileSync(path.join(project, 'opening', 'index.html'), 'later');
  await conversation.send(agent, 'Hello');
  assert.equal(last(conversation, 'noticed').late, true);
});

test('an agent that was stopped hears whether its work was taken back', async () => {
  const conversation = await talk();
  const sent = conversation.send(agent, 'Write after the stop');
  // The agent has it. A stop before that would find nothing to write.
  await until(() => fs.existsSync(path.join(root, 'memory.json')) && fs.readFileSync(path.join(root, 'memory.json'), 'utf8').includes('Write after the stop'));
  await conversation.stop();
  await sent;
  await conversation.history.undo();
  assert.equal(conversation.history.isUndone(last(conversation, 'done').kept), true);
  await conversation.send(agent, 'Hello');
  assert.match(JSON.parse(fs.readFileSync(path.join(root, 'memory.json'), 'utf8')).at(-2), /stopped your last answer in the middle and then took back everything/);
});

test('a copy of a graphic in the top folder hides nothing', () => {
  const put = (name) => { fs.mkdirSync(path.join(project, name, 'css'), { recursive: true }); fs.writeFileSync(path.join(project, name, `${path.basename(name)}.html`), 'x'); };
  put('strap');
  put('topic');
  fs.rmSync(path.join(project, 'opening'), { recursive: true });
  const names = () => packagesIn(project).map((dir) => path.relative(project, dir) || '.');
  fs.writeFileSync(path.join(project, 'strap.html'), 'x');
  assert.deepEqual(names(), ['strap', 'topic']);
  // Another graphic can have a page of the same name.
  fs.writeFileSync(path.join(project, 'strap.html'), '<title>Mine</title>');
  assert.deepEqual(names(), ['.', 'strap', 'topic']);
  fs.renameSync(path.join(project, 'strap.html'), path.join(project, 'own.html'));
  assert.deepEqual(names(), ['.', 'strap', 'topic']);
  assert.deepEqual([graphicsWith(['topic/a.css'], names()), graphicsWith(['own.html'], names())], [['topic'], ['.']]);
});

test('what is packed for OBS on this computer is no graphic of the project', () => {
  for (const name of ['strap', 'show', 'show/strap']) { fs.mkdirSync(path.join(project, name), { recursive: true }); fs.writeFileSync(path.join(project, name, 'page.html'), 'x'); }
  const names = () => packagesIn(project).map((dir) => path.relative(project, dir));
  assert.deepEqual(names(), ['opening', 'show', 'strap']);
  for (const name of ['payload.json', 'relay.py']) fs.writeFileSync(path.join(project, 'show', name), 'x');
  assert.deepEqual(names(), ['opening', 'strap']);
});

// ── The list of a whole show ──

/** The graphics are called like their folders. */
const called = { titles: () => Object.fromEntries(fs.readdirSync(project).filter((name) => fs.existsSync(path.join(project, name, 'index.html'))).map((name) => [name, name])) };
const made = () => Object.keys(called.titles()).filter((name) => name !== 'opening').sort();
const types = (conversation) => conversation.entries.map(({ type }) => type).filter((type) => type !== 'agent');

for (const auto of [false, true]) {
  test(`before a whole show is made the person sees its list and is asked once, ${auto ? 'in Auto' : 'in Ask'}`, async () => {
    const conversation = await talk('', called);
    const sent = conversation.send(agent, 'Plan a show: Scorebug, Goal, Table', { auto });
    await until(() => conversation.listed || conversation.waiting.some(({ type }) => type === 'question' && !conversation.answer(conversation.waiting[0].id, 'allow')));
    await until(() => conversation.listed);
    assert.deepEqual([conversation.listed.list, conversation.state, made()], [['Scorebug', 'Goal', 'Table'], 'waiting', []]);
    conversation.answer(conversation.listed.id, { go: { picks: [0] } });
    await sent;
    assert.deepEqual(types(conversation), ['person', 'asked', 'done']);
    assert.deepEqual([made(), last(conversation, 'done').missing, last(conversation, 'done').end], [['Goal', 'Scorebug', 'Table'], undefined, 'end_turn']);
    assert.deepEqual(last(conversation, 'asked').answer, [{ question: 'Is this list right?', answer: 'Make them all' }]);
    // The list, the answer and the graphics are one step of undo.
    await conversation.history.undo();
    assert.deepEqual([made(), fs.existsSync(path.join(project, 'rundown.json'))], [[], false]);
  });
}

test('an answer in the person\'s own words changes the list, and nothing is asked again', async () => {
  const conversation = await talk('', called);
  const sent = conversation.send(agent, 'Plan a show: Scorebug, Goal, Table');
  await until(() => conversation.listed);
  conversation.answer(conversation.listed.id, { go: { own: 'No Goal' } }, { names: ['Teams.csv'], note: 'From Creator: a table' });
  await sent;
  assert.deepEqual([types(conversation), made(), last(conversation, 'asked').given], [['person', 'asked', 'done'], ['Scorebug', 'Table'], ['Teams.csv']]);
  assert.match(memory().at(-2), /answer to the running order[^]*From Creator: a table$/);
  assert.equal(memory().at(-1), 'No Goal');
});

test('no list is asked about for one graphic, for a part of a show that was there, or for three versions', async () => {
  const conversation = await talk('', called);
  await conversation.send(agent, 'Plan a show: Scorebug');
  await conversation.send(agent, MAKE);
  await conversation.send(agent, 'Plan a show: Scorebug, Goal');
  await conversation.send(agent, 'Plan a show: Scorebug, Goal, Table, Clock', { versions: 'From Creator: more than one' });
  assert.equal(last(conversation, 'asked'), undefined);
  assert.deepEqual(made(), ['Clock', 'Goal', 'Scorebug', 'Table', 'lower-third']);
});

test('Stop at the list keeps the running order and makes nothing', async () => {
  const conversation = await talk('', called);
  const sent = conversation.send(agent, 'Plan a show: Scorebug, Goal, Table');
  await until(() => conversation.listed);
  await conversation.stop();
  await sent;
  const done = last(conversation, 'done');
  assert.deepEqual([done.end, done.missing, conversation.listed, conversation.state, made()], ['stopped', ['Scorebug', 'Goal', 'Table'], null, 'idle', []]);
});

for (const forgets of [false, true]) {
  test(`an agent whose program ended while the person read the list goes on after the answer${forgets ? ', and hears everything anew when it forgot' : ''}`, async () => {
    const start = (options) => AgentSession.start({ ...options, project, mcpServers: [], stopLimit: 500, start: { file: process.execPath, args: [fileURLToPath(new URL('stand-in.mjs', import.meta.url))], options: {} }, env: { ...process.env, STAND_IN_MEMORY: path.join(root, 'memory.json') } });
    const conversation = await talk('', { ...called, house: async () => ({ rules: ['No red'], agreed: true }), connect: async (options) => { if (options.resume && forgets) throw new Error('no such conversation'); return start(options); } });
    const sent = conversation.send(agent, 'Plan a lost show: Scorebug, Goal, Table', { model: 'small' });
    await until(() => conversation.listed);
    await new Promise((resolve) => { setTimeout(resolve, 500); });
    conversation.answer(conversation.listed.id, { go: { picks: [0] } });
    await sent;
    assert.deepEqual([made(), last(conversation, 'done').end], [['Goal', 'Scorebug', 'Table'], 'end_turn']);
    assert.equal(last(conversation, 'agent').text, 'Everything is there, by small.');
    const heard = memory().at(-2);
    assert.equal(/^You work in NoaCG Creator[^]*- No red[^]*asked for:\nPlan a lost show: Scorebug, Goal, Table[^]*answer to the running order/.test(heard), forgets);
  });
}

test('an answer that the agent did not wait for while it made the show still goes to it', async () => {
  const conversation = await talk('', called);
  const sent = conversation.send(agent, 'Plan a show: Scorebug, Goal, Table');
  await until(() => conversation.listed);
  conversation.answer(conversation.listed.id, { go: { own: 'All of them, and ask me the color' } });
  await until(() => conversation.waiting.length && !conversation.listed);
  conversation.answer(conversation.waiting[0].id, { question_0: { picks: [0] } });
  await sent;
  assert.equal(memory().at(-1), '> Color\n\nRed');
});

for (const stops of [true, false]) {
  test(`an agent that does not come back after the list ends the message in plain words: ${stops ? 'Stop while it starts' : 'it cannot start'}`, async () => {
    const start = (options) => AgentSession.start({ ...options, project, mcpServers: [], stopLimit: 500, start: { file: process.execPath, args: [fileURLToPath(new URL('stand-in.mjs', import.meta.url))], options: {} }, env: { ...process.env, STAND_IN_MEMORY: path.join(root, 'memory.json') } });
    let starts = 0;
    const conversation = await talk('', { ...called, connect: async (options) => {
      starts += 1;
      if (starts === 1) return start(options);
      if (stops) return new Promise((resolve, reject) => { options.signal.addEventListener('abort', () => reject(new Error('stopped'))); });
      throw new Error('Stand-in is not installed');
    } });
    const sent = conversation.send(agent, 'Plan a lost show: Scorebug, Goal, Table');
    await until(() => conversation.listed);
    await new Promise((resolve) => { setTimeout(resolve, 500); });
    conversation.answer(conversation.listed.id, { go: { picks: [0] } });
    await until(() => starts > 1);
    if (stops) await conversation.stop();
    await sent;
    assert.equal(last(conversation, 'done').end, stops ? 'stopped' : 'failed');
    assert.deepEqual(conversation.entries.filter(({ type }) => type === 'trouble').map(({ text }) => text), stops ? [] : ['Stand-in is not installed']);
    assert.match(fs.readFileSync(path.join(root, 'conversation.json'), 'utf8'), /"done"/);
  });
}
