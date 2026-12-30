// A project that worked with an agent which Creator does not have any more: it opens whole, and the person says who
// goes on. Until then nothing reaches another agent.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import files from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test as nodeTest } from 'node:test';
import { fileURLToPath } from 'node:url';
import { AgentSession } from '../src/session.mjs';
import { Workbench } from '../src/workbench.mjs';

const test = (name, run) => nodeTest(name, { timeout: 60_000 }, run);
const PAGE = '<html><head><script id="spx-template-definition">window.SPXGCTemplateDefinition = {"DataFields":[{"field":"f0","value":"Maya"}]};</script></head><body><b id="f0">Maya</b></body></html>';
const one = (id, name) => ({ id, name, company: `${name} Ltd`, mode: 'default', adapter: 'stand-in' });
const agents = [one('codex', 'Codex'), one('antigravity', 'Antigravity')];
let root; let bench; let started;
beforeEach(() => { root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'creator-choose-'))); started = []; });
afterEach(async () => { await bench?.end(); fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });

/** Creator as it starts, also a second time. */
async function start(options = {}, looked = true) {
  await bench?.end();
  bench = new Workbench({
    data: path.join(root, 'data'), documents: path.join(root, 'documents'), home: root, agents, checkAfter: 10, onChange: () => {},
    look: async () => ({ version: '1', problem: null, help: '' }), signedIn: async () => true,
    validate: async () => ({ ok: true, output: '' }), addTypeface: async () => {},
    stage: () => ({ graphics: [], failed: [], async follow(names) { this.graphics = names.map((name) => ({ name, entry: 'index.html', title: name })); }, shownAlready: (name, work) => work(), async close() {} }),
    connect: (request) => {
      started.push(request.agent.id);
      return AgentSession.start({ ...request, mcpServers: [], stopLimit: 500, start: { file: process.execPath, args: [fileURLToPath(new URL('stand-in.mjs', import.meta.url))], options: {} }, env: { ...process.env, STAND_IN_MEMORY: path.join(root, 'memory.json') } });
    },
    ...options,
  });
  if (looked) await bench.findAgents();
}
const at = (at) => new Date(Date.UTC(2026, 11, 28, 12, at)).toISOString();
const CHAT = [
  { id: 'a', at: at(1), type: 'person', text: 'Make a name strap' },
  { id: 'b', at: at(2), type: 'agent', agent: 'claude', text: 'Here it is.' },
  { id: 'c', at: at(3), type: 'done', agent: 'claude', end: 'end_turn', pictures: 0, checks: [], changed: ['strap'], untouched: [], gone: [] },
];
/** A project as an earlier build left it. */
async function old(name = 'Old show', about = { agent: 'claude', sessions: { claude: { id: 'x-1', tree: 't' } }, models: { claude: 'opus' } }, chat = CHAT) {
  await start({}, false);
  const { id, folder } = await bench.projects.create(name);
  fs.mkdirSync(path.join(folder, 'strap'));
  fs.writeFileSync(path.join(folder, 'strap', 'index.html'), PAGE);
  await bench.projects.update(id, about);
  fs.writeFileSync(path.join(root, 'data', 'projects', id, 'conversation.json'), JSON.stringify(chat));
  return id;
}
const record = (id) => JSON.parse(fs.readFileSync(path.join(root, 'data', 'projects', id, 'project.json'), 'utf8'));
const now = async () => { const { agent, choose, entries, graphics } = await bench.view(); return { agent, choose, entries: entries.length, graphics: graphics.length }; };
const ASKS = { agent: null, choose: { name: 'Claude', cut: false }, entries: 3, graphics: 1 };

test('an old project opens whole and asks who goes on, and nothing reaches an agent before that', async () => {
  const id = await old();
  await start();
  await bench.open(id);
  assert.deepEqual(await now(), ASKS);
  assert.equal((await bench.view()).former.claude, 'Claude');
  for (const press of [() => bench.send('Make the rest'), () => bench.newConversation()]) await assert.rejects(press(), /Choose an agent first/);
  await bench.askModels();
  await bench.askAgain();
  await bench.findAgents();
  // By hand everything goes on.
  await bench.setText({ graphic: 'strap', selector: '#f0', text: 'Anna' });
  await bench.settled();
  await bench.undo();
  await bench.redo();
  // Signing in is not choosing.
  bench.signIn = async () => {};
  await bench.signInTo('antigravity');
  assert.deepEqual([await now(), started], [ASKS, []]);
  await bench.pickAgent('antigravity');
  assert.deepEqual([(await now()).agent, (await now()).choose, started], ['antigravity', null, []]);
  await bench.send('Hello');
  assert.deepEqual([...new Set(started)], ['antigravity']);
  // What belongs to the earlier agent stays, and the choice holds after a restart.
  const { agent, sessions, models } = record(id);
  assert.deepEqual([agent, sessions.claude, models.claude], ['antigravity', { id: 'x-1', tree: 't' }, 'opus']);
  await start();
  await bench.open(id);
  assert.deepEqual([(await now()).agent, (await now()).choose], ['antigravity', null]);
});

test('it is known before anything was looked for, and while agents still start', async () => {
  const id = await old();
  const slow = Promise.withResolvers();
  await start({ look: async ({ id: which }) => { if (which === 'antigravity') await slow.promise; return { version: '1', problem: null, help: '' }; } }, false);
  bench.startsWithin = 5;
  await bench.open(id);
  assert.deepEqual(await now(), ASKS);
  const looked = bench.findAgents();
  await new Promise((resolve) => { setTimeout(resolve, 60); });
  assert.deepEqual(await now(), ASKS);
  slow.resolve();
  await looked;
  assert.deepEqual(await now(), ASKS);
});

test('who worked last is told by the project, then by its chat, then by its conversation numbers', async () => {
  const ways = [
    [{ sessions: {} }, CHAT, null], [{ sessions: { claude: { id: 'x' } } }, [], null], [{ sessions: { codex: { id: 'y' }, claude: { id: 'x' } } }, [], null],
    [{ agent: 'codex', sessions: { claude: { id: 'x' } } }, CHAT, 'codex'], [{ sessions: { claude: { id: 'x' } } }, CHAT.map((entry) => ({ ...entry, ...(entry.agent && { agent: 'codex' }) })), 'codex'],
  ];
  for (const [n, [about, chat, wanted]] of ways.entries()) {
    const id = await old(`Show ${n}`, about, chat);
    await start();
    await bench.open(id);
    const { agent, choose } = await now();
    assert.deepEqual([agent, choose?.name ?? null], [wanted, wanted ? null : 'Claude'], `way ${n}`);
  }
});

test('each old project asks for itself, and a new one asks once', async () => {
  const [first, second] = [await old('One'), await old('Two')];
  await start();
  await bench.open(first);
  await bench.pickAgent('antigravity');
  await bench.open(second);
  assert.deepEqual(await now(), ASKS);
  // Not the one that was chosen for another project.
  await bench.create('New');
  assert.deepEqual([(await now()).agent, (await now()).choose], [null, { name: null, cut: false }]);
  await assert.rejects(bench.send('Hello'), /Choose an agent first/);
  await bench.pickAgent('antigravity');
  for (const restart of [false, true]) {
    if (restart) await start();
    await bench.create('Newer');
    assert.equal((await now()).agent, 'antigravity');
  }
  await bench.open(second);
  assert.deepEqual([await now(), started], [ASKS, []]);
});

test('in a new project the last answer counts for the next one, and an old one gives none', async () => {
  const id = await old();
  await start();
  await bench.create('New');
  await bench.pickAgent('codex');
  await bench.pickAgent('antigravity');
  await bench.create('Newer');
  assert.equal((await now()).agent, 'antigravity');
  await bench.send('Hello');
  await bench.pickAgent('codex');
  await bench.open(id);
  await bench.pickAgent('codex');
  await bench.create('Newest');
  assert.deepEqual([(await now()).agent, [...new Set(started)]], ['antigravity', ['antigravity']]);
});

test('one that does not start is left for another, and that answer counts for the next new project', async () => {
  await old();
  await start();
  const { connect } = bench;
  bench.connect = async (request) => { if (request.agent.id === 'codex') throw new Error('It does not start'); return connect(request); };
  await bench.create('New');
  await bench.pickAgent('codex');
  await bench.askModels();
  assert.ok((await now()).entries > 0, 'the fault is in the chat');
  await bench.pickAgent('antigravity');
  await bench.create('Newer');
  assert.equal((await now()).agent, 'antigravity');
});

test('who moved on from the earlier agent is asked in a new project, whatever is left that tells it', async () => {
  const ways = [
    [{ agent: 'codex', sessions: {}, models: { claude: 'opus' } }, []], [{ agent: 'codex', sessions: {}, modelNames: { claude: 'Opus' } }, []],
    [{ agent: 'codex', sessions: {} }, CHAT],
  ];
  for (const [n, [about, chat]] of ways.entries()) {
    await old('Old', about, chat);
    await start();
    await bench.create('New');
    assert.deepEqual([(await now()).agent, (await now()).choose], [null, { name: null, cut: false }], `way ${n}`);
    await bench.end();
    for (const folder of ['data', 'documents']) fs.rmSync(path.join(root, folder), { recursive: true });
  }
  // What a person or an agent only wrote about it is no sign.
  await old('Talk', { agent: 'codex', sessions: {} }, [{ id: 'a', at: at(1), type: 'person', text: 'Write {"agent":"claude"} on it' }, { ...CHAT[2], agent: 'codex' }]);
  await start();
  await bench.create('New');
  assert.equal((await now()).agent, 'codex');
});

test('a list that cannot be read makes nobody the agent unasked', async () => {
  await start({}, false);
  bench.projects.list = async () => { throw new Error('EIO'); };
  await bench.findAgents();
  await bench.create('New');
  assert.equal((await now()).agent, null);
});

test('one that was taken off the list, and a choice of how it is paid, count too', async () => {
  const id = await old();
  await bench.projects.remove(id);
  await start();
  await bench.create('New');
  assert.equal((await now()).agent, null);
  await bench.end();
  fs.rmSync(path.join(root, 'data'), { recursive: true });
  fs.mkdirSync(path.join(root, 'data'));
  for (const said of [{ pays: { claude: 'account' } }, { keys: { claude: true } }]) {
    fs.writeFileSync(path.join(root, 'data', 'choices.json'), JSON.stringify(said));
    await start();
    await bench.create('New');
    assert.equal((await now()).agent, null);
  }
});

test('the chosen agent is not replaced when it is gone or signed out', async () => {
  const id = await old();
  await start();
  await bench.open(id);
  await bench.pickAgent('codex');
  await bench.create('New');
  await bench.pickAgent('codex');
  await start({ look: async ({ id: which }) => ({ version: null, problem: which === 'codex' ? 'Codex is not installed' : null, help: '' }) });
  for (const go of [() => bench.open(id), () => bench.create('Newer')]) {
    await go();
    assert.equal((await now()).agent, 'codex');
    await assert.rejects(bench.send('Hello'), /Codex cannot be used now\. Codex is not installed/);
  }
  await start({ signedIn: async ({ id: which }) => which !== 'codex' });
  await bench.create('Newest');
  await bench.askAgain();
  assert.deepEqual([(await now()).agent, started], ['codex', []]);
});

test('a waiting message stays until somebody is chosen, and one that names the earlier agent stays after that too', async () => {
  const versions = [{ agent: 'codex' }, { agent: 'claude', model: 'opus' }, { agent: 'codex' }];
  const id = await old('Old', { agent: 'claude', sessions: {}, draft: 'Half a thought', later: [{ id: 'm1', text: 'Hello', points: [] }, { id: 'm2', text: 'Three of them', points: [], versions }] });
  await start();
  await bench.open(id);
  const waits = async () => (await bench.view()).later.map((message) => message.id);
  await assert.rejects(bench.sendWaiting('m1'), /Choose an agent first/);
  assert.deepEqual([await waits(), (await bench.view()).draft, started], [['m1', 'm2'], 'Half a thought', []]);
  await bench.pickAgent('codex');
  assert.deepEqual([await waits(), started], [['m1', 'm2'], []]);
  await assert.rejects(bench.sendWaiting('m2'), /One version was for Claude.*Take the message back/);
  await assert.rejects(bench.send('Again', [], versions), /One version was for Claude/);
  assert.deepEqual([await waits(), record(id).later.length, started], [['m1', 'm2'], 2, []]);
  await bench.sendWaiting('m1');
  assert.deepEqual([await waits(), await bench.takeBack('m2'), await waits()], [['m2'], 'Three of them', []]);
});

test('a choice that cannot be written counts at once, and is asked again after a restart', async (t) => {
  const id = await old();
  await start();
  await bench.open(id);
  const { rename } = files;
  const full = t.mock.method(files, 'rename', async (from, to) => { if (String(to).endsWith('project.json')) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); return rename(from, to); });
  await assert.rejects(bench.pickAgent('codex'), /ENOSPC/);
  await bench.findAgents();
  assert.equal((await now()).agent, 'codex');
  await bench.close().catch(() => {});
  full.mock.restore();
  await start();
  await bench.open(id);
  assert.deepEqual(await now(), ASKS);
});

test('what the earlier agent did not answer goes along, and that is said', async () => {
  const id = await old('Cut', undefined, [...CHAT, { id: 'd', at: at(4), type: 'person', text: 'And a scoreboard' }]);
  await start();
  await bench.open(id);
  assert.deepEqual((await now()).choose, { name: 'Claude', cut: true });
  assert.deepEqual([(await bench.view()).entries.at(-1).end, started], ['interrupted', []]);
  // It does not where a new conversation began since then.
  await old('Fresh', undefined, [...CHAT, { id: 'd', at: at(4), type: 'person', text: 'And a scoreboard' }, { ...CHAT[2], id: 'e', at: at(5), end: 'interrupted' }, { id: 'f', at: at(6), type: 'fresh' }]).then(async (fresh) => { await start(); await bench.open(fresh); });
  assert.deepEqual((await now()).choose, { name: 'Claude', cut: false });
});

test('who never used it notices nothing: the first agent is taken, and the first message goes out', async () => {
  await start();
  await bench.create('Evening news');
  assert.deepEqual([(await now()).agent, (await now()).choose], ['codex', null]);
  await bench.send('Hello');
  assert.deepEqual([...new Set(started)], ['codex']);
});
