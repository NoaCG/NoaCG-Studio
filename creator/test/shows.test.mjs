// The finished shows and the stand-in that delivers them, without the internet: each graphic is a small page
// with its name. test/shows/make.mjs builds the real ones and checks them with NoaCG's own command.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, afterEach, beforeEach, test as nodeTest } from 'node:test';
import { fileURLToPath } from 'node:url';
import { AgentSession } from '../src/session.mjs';
import { Workbench } from '../src/workbench.mjs';
import { SHOWS } from './shows/shows.mjs';

const test = (name, run) => nodeTest(name, { timeout: 60_000 }, run);
const agent = { id: 'stand-in', name: 'Stand-in', mode: 'default', adapter: 'stand-in' };
let root; let bench; let project;
beforeEach(() => { root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'creator-shows-'))); });
afterEach(async () => { await bench?.end(); bench = null; fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
after(() => { setTimeout(() => process.exit(1), 20_000).unref(); });

const page = (title) => `<html><head><title>${title}</title><script>window.SPXGCTemplateDefinition = {"DataFields":[{"field":"f0","value":"A"}]};</script></head><body><b id="f0">A</b></body></html>`;
function built(name) {
  const { graphics, rundown, second } = SHOWS[name];
  const at = path.join(root, 'shows', name);
  for (const [version, those, order] of [['first', graphics, rundown], ['second', [...graphics, ...second.graphics ?? []], second.rundown(rundown)]]) {
    for (const { folder, name: title } of those) {
      fs.mkdirSync(path.join(at, version, folder, 'js'), { recursive: true });
      fs.writeFileSync(path.join(at, version, folder, 'index.html'), page(title));
      fs.writeFileSync(path.join(at, version, folder, 'js', 'template.js'), 'window.play = () => {};\n');
    }
    fs.writeFileSync(path.join(at, version, 'rundown.json'), JSON.stringify(order, null, 2));
  }
  return at;
}

async function ask(name, way = '') {
  const show = built(name);
  bench = new Workbench({
    data: path.join(root, 'data'), documents: path.join(root, 'documents'), home: root, agents: [agent], checkAfter: 30, onChange: () => {},
    look: async () => ({ version: '1', problem: null, help: '' }),
    validate: async (folder) => ({ ok: !fs.readFileSync(path.join(folder, 'js', 'template.js'), 'utf8').includes('broken on purpose'), output: '' }),
    stage: () => ({ graphics: [], async follow(names) { this.graphics = names.map((one) => ({ name: one, entry: 'index.html', title: one })); }, shows() {}, async close() {} }),
    connect: (start) => AgentSession.start({
      ...start, mcpServers: [], stopLimit: 500,
      start: { file: process.execPath, args: [fileURLToPath(new URL('stand-in-show.mjs', import.meta.url))], options: {} },
      env: { ...process.env, STAND_IN_SHOW: show, STAND_IN_WAY: way },
    }),
  });
  await bench.findAgents();
  await bench.create('Show');
  project = path.join(root, 'documents', 'Show');
  return say(SHOWS[name].request);
}
/** Sends a message, says yes to what is asked, and @returns how the answer ended. */
async function say(words, { stopWhen } = {}) {
  let through = false;
  const sent = bench.send(words);
  void sent.catch(() => {}).finally(() => { through = true; });
  while (!through) {
    for (const id of (await bench.view()).waiting) bench.answer(id, 'allow');
    if (stopWhen?.()) await bench.stop();
    await new Promise((resolve) => { setTimeout(resolve, 20); });
  }
  await sent.catch(() => {});
  await bench.settled();
  return (await bench.view()).entries.at(-1);
}
const folders = () => fs.readdirSync(project, { withFileTypes: true }).filter((one) => one.isDirectory() && !one.name.startsWith('.')).map(({ name }) => name).sort();
const labels = () => JSON.parse(fs.readFileSync(path.join(project, 'rundown.json'), 'utf8')).cues.map(({ label }) => label);

for (const [name, { graphics, rundown, second }] of Object.entries(SHOWS)) {
  test(`${name}: every row, folder and pin names something that is there, and the second request changes what it says`, () => {
    const next = second.rundown(rundown);
    for (const [order, titles] of [[rundown, graphics], [next, [...graphics, ...second.graphics ?? []]]]) {
      const known = titles.map((one) => one.name);
      assert.equal(new Set(known).size, known.length);
      for (const cue of order.cues) assert.ok(known.includes(cue.graphic) || cue.osc || cue.clip, cue.label);
      for (const title of known) assert.ok(order.cues.some((cue) => cue.graphic === title), title);
      const all = order.cues.map(({ label }) => label);
      assert.equal(new Set(all).size, all.length);
      for (const label of [...(order.folders ?? []).flatMap(({ cues }) => cues), ...(order.pins ?? []).flatMap(({ cue }) => cue ?? [])]) assert.ok(all.includes(label), label);
      for (const { osc } of order.cues) if (osc) assert.ok(order.devices.some((one) => one.name === osc.device));
    }
    const [was, is] = [rundown, next].map(({ cues }) => cues.map(({ label }) => label));
    assert.deepEqual([was.filter((one) => !is.includes(one)), is.filter((one) => !was.includes(one))], [second.changed.removed ?? [], second.changed.added ?? []]);
  });

  test(`${name}: the stand-in delivers it, and then the second request`, async () => {
    const last = await ask(name);
    assert.equal(last.end, 'end_turn');
    assert.deepEqual([folders(), labels()], [graphics.map(({ folder }) => folder).sort(), rundown.cues.map(({ label }) => label)]);
    await say(second.request);
    assert.deepEqual([folders(), labels()], [[...graphics, ...second.graphics ?? []].map(({ folder }) => folder).sort(), second.rundown(rundown).cues.map(({ label }) => label)]);
  });
}

test('it stops half way in each manner, and makes the rest when it is asked', async () => {
  const { graphics } = SHOWS.election;
  for (const way of ['stops', 'limit', 'crashes']) {
    await ask('election', way);
    assert.equal(folders().length, graphics.length / 2, way);
    assert.equal(labels().length, 6, way);
    await say('Make the rest: Vieras');
    assert.equal(folders().length, graphics.length, way);
    await bench.end();
    bench = null;
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
    fs.mkdirSync(root);
  }
});

test('its other faults are the ones that they are called', async () => {
  const order = () => fs.readFileSync(path.join(project, 'rundown.json'), 'utf8');
  const seen = {
    'other-name': () => assert.match(order(), /"Tulos varmistunut 2"/),
    torn: () => assert.throws(() => JSON.parse(order())),
    deletes: () => assert.equal(fs.existsSync(path.join(project, 'rundown.json')), false),
    'no-order': () => assert.equal(fs.existsSync(path.join(project, 'rundown.json')), false),
    fault: () => assert.match(fs.readFileSync(path.join(project, 'paikat', 'js', 'template.js'), 'utf8'), /broken on purpose/),
  };
  for (const [way, look] of Object.entries(seen)) {
    await ask('election', way);
    look();
    await bench.end();
    bench = null;
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
    fs.mkdirSync(root);
  }
});
