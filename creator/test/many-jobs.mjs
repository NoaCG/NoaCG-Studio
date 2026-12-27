// Many jobs in a row, in an order that a number decides: messages, stops, undo and redo, edits by hand,
// leaving the project, changes by another program and a power cut in the middle. After each one the project
// must be at rest, every message must have its result, and what is told must be plain.
//   node test/many-jobs.mjs [jobs] [number]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AgentSession } from '../src/session.mjs';
import { Workbench } from '../src/workbench.mjs';

const JOBS = Number(process.argv[2] ?? 150);
const START = Number(process.argv[3] ?? 1);
let seed = START;
const chance = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const pick = (all) => all[Math.floor(chance() * all.length)];
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const PAGE = '<html><head><script>window.SPXGCTemplateDefinition = {"DataFields":[{"field":"f0","value":"Maya"}]};</script></head><body><b id="f0">Maya</b></body></html>';
const MESSAGES = ['Make a lower third', 'Change the label', 'Touch the lower third', 'Touch the lower third and wait', 'Explain in about 10 words', 'Ask me something', 'Ask me, and go on', 'Run dir and then unsure whoami', 'Think longer', 'Tell me things', 'Work without a word', 'Write after the stop', 'Leave a helper', 'Leave a helper and go', 'Paint', 'Look at something else', 'Look beside the check', 'Say nothing at a no', 'Hello'];
/** These never end by themselves. */
const ENDLESS = /and wait|Explain|without a word|after the stop/;
const FAULTS = ['', 'ignores-cancel', 'limit-reached', '', '', 'no-review'];

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'creator-many-')));
const folder = path.join(root, 'documents', 'Many');
const agents = ['one', 'two'].map((id) => ({ id, name: `Agent ${id}`, mode: 'default', auto: 'review', adapter: 'stand-in' }));
const make = () => new Workbench({
  data: path.join(root, 'data'), documents: path.join(root, 'documents'), home: root, agents, checkAfter: 20, onChange: () => {},
  look: async () => ({ version: '1', problem: null, help: '' }),
  validate: async (graphic) => {
    await wait(chance() * 30);
    try { fs.writeFileSync(path.join(graphic, 'controlpanel.html'), fs.readFileSync(path.join(graphic, 'index.html')).toString('base64')); } catch { /* half a graphic has no page */ }
    return { ok: true, output: '' };
  },
  addTypeface: async () => {},
  stage: () => ({ graphics: [], failed: [], async follow(names) { this.graphics = names.map((name) => ({ name, entry: 'index.html' })); }, async close() {} }),
  connect: (start) => AgentSession.start({
    ...start, mcpServers: [], stopLimit: 400,
    start: { file: process.execPath, args: [fileURLToPath(new URL('stand-in.mjs', import.meta.url))], options: {} },
    env: { ...process.env, STAND_IN_MEMORY: path.join(root, `${start.agent.id}.json`), STAND_IN: start.agent.id === 'two' ? pick(FAULTS) : '' },
  }),
});

/** The files of the graphics, without the one that the other program writes. */
const files = () => JSON.stringify(fs.readdirSync(folder, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && entry.name !== 'note.txt')
  .map((entry) => path.join(entry.parentPath, entry.name)).sort()
  .map((file) => [path.relative(folder, file), fs.readFileSync(file, 'utf8')]));

let bench = make();
let id;
/** The files at each step of undo. */
const at = new Map();
const told = {};
const heard = new Set();

async function answer() {
  const { waiting, entries } = await bench.view();
  for (const one of waiting) {
    const own = entries.find((entry) => entry.id === one).type === 'asked';
    bench.answer(one, own ? (chance() < 0.3 ? null : { question_0: { picks: [0], own: '' } }) : pick(['allow', 'allow', 'allow', 'refuse']));
  }
}

/** Answers what is asked until the message is through, and stops it when that is wanted. */
async function through(work, stopAfter = null) {
  let over = false;
  const done = work.finally(() => { over = true; });
  done.catch(() => {});
  const start = Date.now();
  for (let stopped = false; !over;) {
    assert.ok(Date.now() - start < 60_000, 'it did not end');
    if (stopAfter !== null && !stopped && Date.now() - start > stopAfter) { stopped = true; await bench.stop(); }
    await answer();
    await wait(5);
  }
  await done;
}

async function rests() {
  await bench.settled();
  const view = await bench.view();
  assert.equal(view.state, 'idle');
  let open = null;
  view.entries.forEach(({ type, text, answer: got }, i) => {
    if (type === 'person') {
      assert.equal(open, null, `"${open}" has no result`);
      open = text;
    } else if (type === 'done' || (type === 'trouble' && view.entries[i + 1]?.type !== 'done')) open = null;
    if (type === 'question' || type === 'asked') assert.notEqual(got, null, 'a question stayed open');
  });
  assert.equal(open, null, `"${open}" has no result`);
  const words = view.entries.filter((one) => ['trouble', 'warned'].includes(one.type) && !heard.has(one.id)).map((one) => { heard.add(one.id); return one.text; });
  for (const text of [...words, view.notice].filter(Boolean)) {
    assert.doesNotMatch(text, /undefined|null|\[object|\bE[A-Z]{4,}\b|not ready/);
    told[text] = (told[text] ?? 0) + 1;
  }
  assert.doesNotMatch(files(), /\.new"|noacg-creator-/, 'half a file was left in the project');
  at.set(view.steps.at(-1), files());
  return view;
}

const ACTIONS = {
  async send() { const text = pick(MESSAGES); await through(bench.send(text), ENDLESS.test(text) ? 300 + chance() * 200 : null); return text; },
  async stop() { const text = pick(MESSAGES); await through(bench.send(text), chance() * 400); return text; },
  async undo() { await back('undo'); },
  async redo() { await back('redo'); },
  async edit() { if (fs.existsSync(path.join(folder, 'strap', 'index.html'))) await bench.setText({ graphic: 'strap', selector: '#f0', text: `Name ${Math.floor(chance() * 1000)}` }); },
  async leave() { await bench.close(); await bench.open(id); },
  async outside() { fs.mkdirSync(path.join(folder, 'strap'), { recursive: true }); fs.writeFileSync(path.join(folder, 'strap', 'note.txt'), String(chance())); },
  async agent() { await bench.pickAgent(pick(['one', 'two'])); },
  async auto() { await bench.setAuto(chance() < 0.6); },
  async fresh() { await bench.newConversation(); },
  async two() {
    const first = bench.send('Think longer');
    await wait(chance() * 300);
    await through(Promise.all([first, bench.send('Hello')]), chance() < 0.5 ? chance() * 400 : null);
  },
  async away() {
    const sent = bench.send(pick(['Make a lower third', 'Touch the lower third', 'Think longer']));
    await wait(chance() * 200);
    await bench.close();
    await wait(300);
    await bench.open(id);
    await through(sent);
  },
  /** A power cut: what the old one still did afterwards is not on the disk. */
  async cut() {
    const text = pick(MESSAGES);
    const old = bench;
    old.send(text).catch(() => {});
    await wait(chance() * 500);
    for (const name of ['data', 'documents']) fs.cpSync(path.join(root, name), path.join(root, `${name} kept`), { recursive: true });
    await old.end();
    // Also one that was only starting.
    if (process.platform !== 'win32') assert.doesNotMatch(execFileSync('ps', ['-A', '-o', 'ppid=', '-o', 'args='], { encoding: 'utf8' }), new RegExp(`^ *${process.pid} .*stand-in`, 'm'), 'an agent went on after the end');
    for (const name of ['data', 'documents']) {
      fs.rmSync(path.join(root, name), { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
      fs.cpSync(path.join(root, `${name} kept`), path.join(root, name), { recursive: true });
      fs.rmSync(path.join(root, `${name} kept`), { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
    bench = make();
    await bench.findAgents();
    await bench.open(id);
    return text;
  },
};
async function back(way) {
  await bench.settled();
  await bench[way]();
  const { steps, notice } = await bench.view();
  if (way === 'undo' && !notice && at.has(steps.at(-1))) assert.equal(files(), at.get(steps.at(-1)), 'undo did not bring the files back');
}
const ORDER = ['send', 'send', 'send', 'send', 'stop', 'undo', 'undo', 'redo', 'edit', 'edit', 'leave', 'cut', 'outside', 'agent', 'auto', 'two', 'away', 'fresh'];

fs.mkdirSync(path.join(root, 'data'), { recursive: true });
await bench.findAgents();
await bench.create('Many');
for (const name of ['strap', 'lower-third']) {
  fs.mkdirSync(path.join(folder, name, 'css'), { recursive: true });
  for (const page of ['index.html', 'strap.html']) fs.writeFileSync(path.join(folder, name, page), PAGE);
  fs.writeFileSync(path.join(folder, name, 'css', 'template.css'), 'b { color: red }\n');
}
[{ id }] = await bench.projects.list();
await bench.close();
await bench.open(id);
const done = [];
try {
  for (let job = 1; job <= JOBS; job += 1) {
    done.push(pick(ORDER));
    done[done.length - 1] += ` ${await ACTIONS[done.at(-1)]() ?? ''}`;
    await rests();
  }
  // All the way back.
  for (let left = JOBS * 3; (await bench.view()).undo; left -= 1) {
    assert.ok(left, 'undo does not come to an end');
    await back('undo');
  }
  await bench.end();
} catch (error) {
  console.error(`Job ${done.length} of ${JOBS}, number ${START}. The last of them: ${done.slice(-6).join(' | ')}`);
  console.error(JSON.stringify((await bench.view()).entries.slice(-6), null, 1));
  throw error;
}
console.log(`${JOBS} jobs went through. What was told:`, told);
fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
process.exit(0);
