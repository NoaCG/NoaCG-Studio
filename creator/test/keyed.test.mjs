// A conversation that the person's own key pays for: what is asked before, what one message may cost, and what ends it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { AGENTS } from '../src/agents.mjs';
import { claudeSession } from '../src/claude.mjs';
import { AgentSession } from '../src/session.mjs';
import { Workbench } from '../src/workbench.mjs';
import { until as waitUntil } from './until.mjs';

const agent = AGENTS['claude-key'];
const other = { id: 'stand-in', name: 'Stand-in', mode: 'default', adapter: 'stand-in' };
const KEY = 'sk-ant-api03-made-up-key-for-tests-ABCD';
let root; let bench; let key; let begun; let refuses; let unread; let missing; let get; let changes = 0;
const file = (name) => path.join(root, name);
const how = (more = {}) => fs.writeFileSync(file('how.json'), JSON.stringify(more));
const sent = () => (fs.existsSync(file('memory.json.sent')) ? fs.readFileSync(file('memory.json.sent'), 'utf8').trim().split('\n').map(JSON.parse) : []);
const starts = () => (fs.existsSync(file('memory.json.starts')) ? fs.statSync(file('memory.json.starts')).size : 0);
const until = (what) => waitUntil(what, () => JSON.stringify({ sent: sent() }));

/** What src/own-key.mjs is to the workbench. */
class Key {
  secret = null;
  get mark() { return this.secret && `mark-${this.secret.slice(-4)}`; }
  get about() { return { ends: this.secret?.slice(-4) ?? null, kept: true, lost: false }; }
  async save(text) { this.secret = text; return null; }
  remove() { this.secret = null; }
}

beforeEach(async () => {
  root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'creator-keyed-')));
  key = new Key();
  begun = [];
  refuses = null;
  unread = false;
  missing = false;
  get = async () => {};
  how();
  await start();
});
afterEach(async () => {
  await bench.end();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
});

async function start({ agents = [other, agent], signed = () => true } = {}) {
  bench = new Workbench({
    data: file('data'), documents: file('documents'), home: root, agents, checkAfter: 30, onChange: () => { changes += 1; },
    keyed: { key, folder: file('claude'), get: (options) => get(options) },
    look: async ({ ownKey }) => (ownKey && missing ? { version: null, problem: 'It is not downloaded yet', help: '', part: true } : { version: '1', problem: null, help: '' }),
    signedIn: async ({ id }) => signed(id), ownLevel: ({ ownKey }) => (ownKey ? null : undefined),
    validate: async () => ({ ok: true, output: '' }),
    stage: () => ({ graphics: [], async follow() {}, shownAlready: (_name, work) => work(), async close() {} }),
    connect: ({ limit, own, ...options }) => {
      begun.push(limit);
      if (refuses) throw refuses;
      const secret = own.key.secret;
      return AgentSession.start({
        ...options, secret, agent: { ...agent, session: claudeSession({ limit }) }, signIns: ['own_key'], mcpServers: [], stopLimit: 500, sumBefore: (id) => (unread ? null : JSON.parse(fs.readFileSync(file('memory.json'), 'utf8'))[id]),
        keeps: () => !JSON.parse(fs.readFileSync(file('how.json'), 'utf8')).lost,
        start: { file: process.execPath, args: [fileURLToPath(new URL('stand-in-keyed.mjs', import.meta.url))], options: {} },
        env: { ...process.env, ANTHROPIC_API_KEY: secret, KEYED: file('how.json'), MEMORY: file('memory.json') },
      });
    },
  });
  await bench.findAgents();
}
async function project({ agrees = true } = {}) {
  await bench.saveKey(KEY);
  await bench.create('News');
  await bench.pickAgent(agent.id);
  if (agrees) await agreeing(() => bench.send('Hello'));
}
const entries = async () => (await bench.view()).entries;
const last = async (type) => (await entries()).findLast((one) => one.type === type);
/** Sends, and says yes to Creator's question before it. */
async function agreeing(work, pick = 0) {
  const done = work();
  await until(async () => (await bench.view()).waiting.length);
  const { waiting } = await bench.view();
  await bench.answer(waiting[0], { yes: { picks: [pick] } });
  await done;
}

test('it is asked once for each key before the first message, and only then', async () => {
  await project({ agrees: false });
  await agreeing(() => bench.send('Hello'), 1);
  assert.deepEqual([sent(), (await last('trouble')).text], [[], 'Nothing was sent.']);
  assert.match((await last('asked')).text, /bills each message to your API key/);
  await agreeing(() => bench.send('Hello'));
  await bench.send('Again');
  assert.equal(sent().length, 2);
  await bench.saveKey(`${KEY.slice(0, -4)}WXYZ`);
  await agreeing(() => bench.send('With another key'));
  assert.equal(sent().length, 3);
});

test('to hear its models it is started and asks nothing, and it begins with its best model at Medium', async () => {
  await project({ agrees: false });
  await bench.askModels();
  const { model, models, reasoning, waiting } = await bench.view();
  assert.deepEqual([sent(), waiting, models.find(({ value }) => value === model).value, reasoning.value], [[], [], 'default', 'medium']);
  await agreeing(() => bench.send('Hello'));
  // The key and the settings of a company are looked at again before the message, so it starts anew.
  assert.deepEqual([starts(), sent().map(({ level }) => level)], [2, ['medium']]);
});

test('notes that cannot be read do not count the whole conversation again, and the sum is not called whole', async () => {
  await project();
  unread = true;
  await bench.send('Second');
  assert.deepEqual((await bench.view()).cost, { dollars: 2, more: true });
});

test('the sum is right where the program behind the adapter is ended before it noted it', { skip: process.platform === 'win32' && 'claude-program.mjs tries it with the real one' }, async () => {
  fs.mkdirSync(file('bin'));
  fs.symlinkSync(process.execPath, file('bin/claude'));
  how({ costs: 2, behind: file('bin/claude') });
  await project();
  how({ costs: 3, behind: file('bin/claude') });
  await bench.send('Second');
  assert.deepEqual((await bench.view()).cost, { dollars: 5, more: false });
});

test('each message may cost the limit: its program starts anew, with the same conversation, model and level', async () => {
  await project();
  await bench.pickLevel('low');
  await bench.send('Second');
  await bench.setLimit(10);
  await bench.send('Third');
  assert.deepEqual(sent().map(({ limit, level, id }) => [limit, level, id]), [[5, 'medium', 'talk-1'], [5, 'low', 'talk-1'], [10, 'low', 'talk-1']]);
  assert.deepEqual((await bench.view()).cost, { dollars: 3, more: false });
});

test('a limit that is none of the offered ones changes nothing', async () => {
  for (const wrong of [0, -5, NaN, null, undefined, '20', 1000, Infinity]) await bench.setLimit(wrong);
  assert.equal((await bench.view()).agents.find(({ id }) => id === agent.id).key.limit, 5);
});

test('over the limit it stops, that is said, and the next message goes on in the same conversation', async () => {
  await project();
  how({ costs: 6 });
  await bench.send('Much');
  const trouble = await last('trouble');
  assert.deepEqual([trouble.kind, /at your limit/.test(trouble.text)], ['most', true]);
  how();
  await bench.send('Go on');
  assert.equal((await last('done')).end, 'end_turn');
  assert.equal(sent().at(-1).id, 'talk-1');
  assert.equal((await bench.view()).cost.dollars, 8);
});

test('the key is in no text of the window, the chat or the project', async () => {
  await project();
  assert.match((await last('agent')).text, /^The key is \[your API key\]\. sk-a$/);
  // Nearly all of the key is hidden too.
  assert.equal((await last('thought')).text, 'I saw [your API key]');
  how({ dies: true });
  await bench.send('End');
  const view = JSON.stringify(await bench.view());
  assert.ok(!view.includes(KEY) && !view.includes(key.mark));
  await bench.end();
  for (const one of fs.readdirSync(root, { recursive: true, withFileTypes: true })) if (one.isFile()) assert.ok(!fs.readFileSync(path.join(one.parentPath, one.name)).includes(KEY), one.name);
});

for (const [name, status] of [['another key', { kind: 'api_key', detail: 'API key helper' }], ['a plan', { kind: 'account', detail: 'x' }], ['a cloud', { kind: 'external' }], ['nobody', { kind: 'none' }], ['a key without its place', { kind: 'api_key' }]]) {
  test(`nothing is sent when ${name} would pay, and nobody is asked to agree to it`, async () => {
    how({ status });
    await project({ agrees: false });
    await agreeing(() => bench.send('Hello'));
    const trouble = await last('trouble');
    assert.deepEqual([sent(), trouble.kind], [[], 'pays']);
    assert.match(trouble.text, /did not say that it uses your API key.*Nothing was sent/);
    assert.equal((await entries()).filter(({ type }) => type === 'asked').length, 1);
  });
}

test('when something else begins to pay in the middle of the work, it stops', async () => {
  await project();
  how({ turns: { kind: 'account', detail: 'plan' }, hangs: true });
  await bench.send('Go');
  assert.deepEqual([(await last('trouble')).kind, sent().length], ['pays', 2]);
});

test('without a key nothing is started, also after it was removed while it worked', async () => {
  await project();
  how({ hangs: true });
  const work = bench.send('Long');
  await until(() => sent().length === 2);
  await bench.removeKey();
  await work;
  assert.equal((await last('done')).end, 'stopped');
  const [was, all] = [starts(), begun.length];
  await bench.send('More');
  assert.deepEqual([(await last('trouble')).kind, starts(), begun.length, sent().length], ['sign-in', was, all, 2]);
  const { key: about, signedIn } = (await bench.view()).agents.find(({ id }) => id === agent.id);
  assert.deepEqual([about.ends, signedIn], [null, false]);
});

test('a key that is removed or changed while it starts is not used', async () => {
  await project();
  how({ status: null });
  const work = bench.send('Go');
  await until(() => starts() === 2);
  await bench.removeKey();
  await work;
  assert.equal(sent().length, 1);
});

test('another key stops the work with the one before', async () => {
  await project();
  how({ hangs: true });
  const work = bench.send('Long');
  await until(() => sent().length === 2);
  await bench.saveKey(`${KEY.slice(0, -4)}WXYZ`);
  await work;
  assert.equal((await last('done')).end, 'stopped');
});

test('a project that nobody looks at stops too when its key goes', async () => {
  await project();
  how({ hangs: true });
  const work = bench.send('Long');
  await until(() => sent().length === 2);
  await bench.close();
  await bench.create('Another');
  await bench.removeKey();
  await work;
  assert.deepEqual(bench.cutsOff, false);
  assert.equal(sent().length, 2);
});

test('a no of Creator does not begin a new conversation, and one that is gone does', async () => {
  await project();
  refuses = Object.assign(new Error('no'), { plain: { text: 'no', kind: 'company', details: '' } });
  await bench.send('Go');
  assert.deepEqual([begun.length, (await last('trouble')).kind], [2, 'company']);
  refuses = null;
  await bench.send('Go');
  assert.equal(sent().at(-1).id, 'talk-1');
  how({ lost: true });
  await bench.send('Go');
  assert.equal(sent().at(-1).id, 'talk-2');
  assert.ok(await last('forgot'));
  assert.equal((await bench.view()).cost.dollars, 3);
});

test('the cost is still there after a restart, and what nobody told is said', async () => {
  await project();
  how({ dies: true });
  await bench.send('End');
  assert.deepEqual((await bench.view()).cost, { dollars: 1, more: true });
  await bench.end();
  await start();
  const [{ id }] = await bench.projects.list();
  await bench.open(id);
  how();
  await bench.send('Go on');
  assert.deepEqual((await bench.view()).cost, { dollars: 2, more: true });
});

test('one start that fails does not cost the conversation: the next message goes on in it', async () => {
  await project();
  how({ quits: true });
  await bench.send('Second');
  assert.deepEqual([sent().length, Boolean(await last('trouble')), await last('forgot')], [1, true, undefined]);
  how();
  await bench.send('Second');
  assert.deepEqual(sent().map(({ id }) => id), ['talk-1', 'talk-1']);
  // Also when the program between them answers for a Claude Code that ended.
  how({ fails: true });
  await bench.send('Third');
  assert.deepEqual([sent().length, await last('forgot')], [2, undefined]);
  how();
  await bench.send('Third');
  assert.equal(sent().at(-1).id, 'talk-1');
});

test('a download that fails can be tried again', async () => {
  missing = true;
  await bench.findAgents();
  const seen = async () => (await bench.view()).agents.find(({ id }) => id === agent.id).getting;
  let told;
  get = async ({ onProgress }) => { onProgress(0.4); assert.equal(await seen(), 0.4); told = changes; throw new Error('no connection'); };
  await assert.rejects(bench.getProgram(), /no connection/);
  assert.ok(changes > told);
  assert.equal(await seen(), null);
});

test('a project of Claude does not go to another agent while a newer Claude has to be got', async () => {
  await project();
  missing = true;
  await bench.findAgents();
  const view = await bench.view();
  assert.deepEqual([view.agent, view.choose], [null, { name: null, cut: false }]);
  await assert.rejects(bench.send('Go'), /Choose an agent first/);
  const [{ id }] = await bench.projects.list();
  await bench.close();
  assert.equal((await bench.view()).agent, other.id);
  await bench.open(id);
  assert.equal((await bench.view()).agent, null);
  await bench.create('Another');
  assert.equal((await bench.view()).agent, other.id);
  await bench.open(id);
  missing = false;
  await bench.findAgents();
  assert.equal((await bench.view()).agent, agent.id);
  missing = true;
  await bench.findAgents();
  await bench.pickAgent(other.id);
  assert.equal((await bench.view()).agent, other.id);
});

test('after such a project the agent goes on that somebody is signed in to', async () => {
  await bench.end();
  await start({ agents: [{ ...other, id: 'first', name: 'First' }, other, agent], signed: (id) => id !== 'first' });
  await until(async () => (await bench.view()).agent === other.id);
  await project();
  const [{ id }] = await bench.projects.list();
  missing = true;
  await bench.findAgents();
  for (const go of [() => bench.close(), async () => { await bench.open(id); await bench.create('Fresh'); }]) {
    await go();
    assert.equal((await bench.view()).agent, other.id);
  }
});

test('a model that begins at its own level shows none, and not the first of the list', async () => {
  await project({ agrees: false });
  await bench.pickModel('haiku');
  await agreeing(() => bench.send('Hello'));
  const { reasoning } = await bench.view();
  assert.deepEqual([sent().at(-1).level, reasoning.value, reasoning.choices.map(({ value }) => value)], ['default', null, ['low', 'medium', 'high']]);
});

test('it is never chosen by itself, not even when nobody is signed in to another one', async () => {
  bench.signedIn = async () => false;
  await bench.saveKey(KEY);
  await bench.findAgents();
  await bench.create('Quiet');
  assert.equal((await bench.view()).agent, other.id);
});

/** The programs that still run. */
const alive = () => fs.readFileSync(file('memory.json.pids'), 'utf8').trim().split('\n').map(Number).filter((pid) => { try { return process.kill(pid, 0); } catch { return false; } });

test('its program ends with each message, so nothing can work by itself afterwards', async () => {
  await project();
  assert.deepEqual(alive(), []);
});

test('a key that is removed while it works ends its program, also after another agent was given another way to pay', async () => {
  await project();
  how({ hangs: true });
  const work = bench.send('Long');
  await until(() => sent().length === 2);
  assert.equal(alive().length, 1);
  await bench.setKey(other.id, true);
  await bench.removeKey();
  assert.deepEqual(alive(), []);
  await work;
});

test('a program that did not end as it should forgets its sum, and nothing of the cost is lost', async () => {
  await project();
  how({ stuck: true });
  await bench.send('Second');
  how();
  await bench.send('Third');
  assert.equal((await bench.view()).cost.dollars, 3);
});

test('while a message works, its cost is kept as not whole, because Creator can end there', async () => {
  await project();
  how({ hangs: true });
  const work = bench.send('Long');
  await until(() => sent().length === 2);
  const [{ id }] = await bench.projects.list();
  const kept = () => bench.projects.list().then((all) => all.find((one) => one.id === id).costs['talk-1']);
  await until(async () => (await kept()).open);
  assert.deepEqual((await bench.view()).cost, { dollars: 1, more: true });
  await bench.stop();
  await work;
  assert.deepEqual(await kept(), { amount: 1, more: true });
});

for (const [name, first, starts, amount] of [['gets only what is left of its limit', { costs: 2, crashes: true }, [5, 5, 3], 3], ['is not made when nobody knows what it cost so far', { dies: true }, [5, 5, -Infinity], 1]]) {
  test(`a second start for one message ${name}`, async () => {
    await project();
    how(first);
    const work = bench.send('Two', [], [{ agent: agent.id, model: 'default' }, { agent: agent.id, model: 'haiku' }]);
    await until(() => sent().length === 2);
    how();
    await work;
    assert.deepEqual(begun, starts);
    assert.equal((await bench.view()).cost.dollars, amount + (starts[2] > 0 ? 1 : 0));
  });
}

/** As when the other agent was taken off this computer. */
const onlyClaude = async () => {
  bench.look = async (one) => (one.ownKey ? { version: '1', problem: null, help: '' } : { version: null, problem: 'gone', help: '' });
  await bench.findAgents();
};

test('another agent that is gone is not replaced by one that is billed: the person chooses', async () => {
  await bench.saveKey(KEY);
  await bench.create('News');
  await bench.pickAgent(other.id);
  const id = bench.project.id;
  await onlyClaude();
  assert.equal((await bench.view()).agent, null);
  // Also not when it was chosen in another project meanwhile.
  await bench.close();
  await bench.create('Another');
  assert.deepEqual((await bench.view()).choose, { name: null, cut: false });
  await assert.rejects(bench.send('Hello'), /Choose an agent first/);
  await bench.pickAgent(agent.id);
  await bench.close();
  await bench.open(id);
  const { agent: now, choose } = await bench.view();
  assert.deepEqual([now, choose], [null, { name: null, cut: false }]);
});

test('a person with this agent alone chooses it once for a project, also after a restart', async () => {
  await onlyClaude();
  await bench.create('News');
  // Without a key there is nothing to choose.
  assert.equal((await bench.view()).choose, null);
  await bench.saveKey(KEY);
  assert.equal((await bench.view()).agent, agent.id);
  await bench.end();
  await start();
  await onlyClaude();
  await bench.create('Another');
  assert.ok((await bench.view()).choose);
  await bench.pickAgent(agent.id);
  assert.equal((await bench.view()).agent, agent.id);
});

test('words before a command stay whole, and a key around one stays hidden', async () => {
  await project();
  how({ command: ['I look at the files', 'Now I write it.'] });
  await bench.send('Go');
  assert.deepEqual((await entries()).filter(({ type }) => type === 'agent').slice(-2).map(({ text }) => text), ['I look at the files', 'Now I write it.']);
  for (const at of [3, 25]) {
    how({ command: [`It is ${KEY.slice(0, at)}`, `${KEY.slice(at)}.`] });
    await bench.send('Go');
    assert.ok(!(await entries()).slice(-4).some(({ text = '' }) => text.includes(KEY.slice(at)) || text.includes(KEY.slice(0, 20))), String(at));
  }
});

for (const [auto, mode] of [[true, 'auto'], [false, 'default']]) {
  test(`with Auto ${auto ? 'on' : 'off'} it is told so, whatever it says at the start`, async () => {
    how({ mode });
    await project({ agrees: false });
    await bench.setAuto(auto);
    await agreeing(() => bench.send('Hello'));
    assert.deepEqual([...new Set(fs.readFileSync(file('memory.json.modes'), 'utf8').trim().split('\n'))], [mode]);
  });
}
