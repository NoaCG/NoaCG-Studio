// The finished shows and the stand-in that delivers them, without the internet: each graphic is a small page
// with its name. test/shows/make.mjs builds the real ones and checks them with NoaCG's own command.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, afterEach, beforeEach, test as nodeTest } from 'node:test';
import { fileURLToPath } from 'node:url';
import { cameOf } from '../src/conversation.mjs';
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

/** As src/stage.mjs: a page that is only being written is empty until it is whole, and is not shown yet. */
const whole = (name) => Boolean(fs.statSync(path.join(project, name, 'index.html'), { throwIfNoEntry: false })?.size);
const titleOf = (name) => { try { return /<title>([^<]*)/.exec(fs.readFileSync(path.join(project, name, 'index.html'), 'utf8'))[1]; } catch { return name; } };

async function ask(name, way = '', { watch, pause = 0 } = {}) {
  const show = built(name);
  bench = new Workbench({
    data: path.join(root, 'data'), documents: path.join(root, 'documents'), home: root, agents: [agent], checkAfter: 30, onChange: () => {},
    look: async () => ({ version: '1', problem: null, help: '' }),
    validate: async (folder) => ({ ok: !fs.readFileSync(path.join(folder, 'js', 'template.js'), 'utf8').includes('broken on purpose'), output: '' }),
    stage: () => ({ graphics: [], async follow(names) { this.graphics = names.filter(whole).map((one) => ({ name: one, entry: 'index.html', title: titleOf(one) })); }, shownAlready: (name, work) => work(), async close() {} }),
    connect: (start) => AgentSession.start({
      ...start, mcpServers: [], stopLimit: 500,
      start: { file: process.execPath, args: [fileURLToPath(new URL('stand-in-show.mjs', import.meta.url))], options: {} },
      env: { ...process.env, STAND_IN_SHOW: show, STAND_IN_WAY: way, STAND_IN_PAUSE: String(pause) },
    }),
  });
  await bench.findAgents();
  project = path.join(root, 'documents', 'Show');
  await bench.create('Show');
  return say(SHOWS[name].request, { watch });
}
/** Sends a message, says yes to what is asked, and @returns how the answer ended. */
async function say(words, { stopWhen, watch } = {}) {
  let through = false;
  const sent = bench.send(words);
  void sent.catch(() => {}).finally(() => { through = true; });
  while (!through) {
    const view = await bench.view();
    watch?.(view);
    for (const id of view.waiting) bench.answer(id, 'allow');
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

/** The names in the order in which the rows need them first. */
const inOrder = ({ rundown }) => [...new Set(rundown.cues.map(({ graphic }) => graphic).filter(Boolean))];
const tilesOf = ({ show }) => show.tiles.map(({ title, state }) => `${title}: ${state}`);

test('while the agent works every graphic has its place in the order of the show, and it is counted', async () => {
  const titles = inOrder(SHOWS.hockey);
  const counts = new Set();
  const last = await ask('hockey', '', { pause: 300, watch: ({ show, state, graphics }) => {
    if (state === 'idle' || !show.count) return;
    assert.deepEqual(show.tiles.map(({ title }) => title), titles);
    assert.equal(show.count.all, titles.length);
    assert.equal(show.count.made, graphics.length);
    assert.equal(show.rest, undefined);
    counts.add(show.count.made);
  } });
  assert.ok(counts.size > 2, [...counts].join());
  const { show, graphics } = await bench.view();
  assert.deepEqual([graphics.map(({ title }) => title), show.rest, last.missing, cameOf(last)], [titles, undefined, undefined, 'done']);
  assert.match(last.rows.join('\n'), /^Added to the running order: /);
});

test('a show that is not finished says so, names what is missing and offers the rest, also after a restart', async () => {
  const { graphics } = SHOWS.election;
  const made = graphics.slice(0, graphics.length / 2).map((one) => one.name);
  const left = inOrder(SHOWS.election).filter((title) => !made.includes(title));
  const last = await ask('election', 'stops');
  assert.deepEqual([last.missing, cameOf(last)], [left, 'unfinished']);
  const id = bench.project.id;
  await bench.close();
  assert.equal((await bench.view()).projects[0].work, null);
  await bench.open(id);
  const { show } = await bench.view();
  assert.deepEqual(show.tiles.filter(({ state }) => state === 'planned').map(({ title }) => title), left);
  // Another message is judged by what it did itself, and the empty places stay.
  const other = await say('Hello');
  assert.deepEqual([other.missing, cameOf(other), (await bench.view()).show.rest], [undefined, 'done', show.rest]);
  const rest = await say(show.rest);
  assert.deepEqual([rest.missing, cameOf(rest), (await bench.view()).show.rest], [undefined, 'done', undefined]);
  // One message is one step: the graphics that it made, and nothing else.
  await bench.undo();
  assert.deepEqual((await bench.view()).show.rest, show.rest);
});

test('several cues of a graphic are listed, and one that changed since is not shown', async () => {
  await ask('talk-show');
  const { show, graphics } = await bench.view();
  const named = Object.fromEntries(graphics.map(({ name, title }) => [title, name]));
  assert.deepEqual(Object.keys(show.cues).sort(), [named.Name, named.Topic].sort());
  const all = show.cues[named.Name];
  assert.deepEqual([all[0], all[2]], [{ label: 'Host', says: '' }, { label: 'Tapio Rautavuo', says: 'Tapio Rautavuo · Bakes bread at night' }]);
  assert.deepEqual([(await bench.valuesOfCue(named.Name, 0, all[0])).f0, (await bench.valuesOfCue(named.Name, 2, all[2])).f0], [(await bench.valuesOf(named.Name)).f0, 'Tapio Rautavuo']);
  assert.equal(await bench.valuesOfCue(named.Name, 1, all[2]), null);
  assert.equal(await bench.valuesOfCue('gone', 0, all[0]), null);
});

test('a used-up plan leaves the empty places and the offer', async () => {
  const last = await ask('election', 'limit');
  assert.deepEqual([last.end, last.missing.length, Boolean((await bench.view()).show.rest)], ['failed', 3, true]);
});

test('a starting template that nobody touched is not made yet, until an agent looks at it or a person changes it', async () => {
  const { name, folder } = SHOWS.election.graphics.at(-1);
  const bare = async () => (await bench.view()).show.tiles.filter(({ state }) => state === 'bare').map(({ title }) => title);
  const last = await ask('election', 'bare');
  assert.deepEqual([last.missing, cameOf(last), await bare()], [[name], 'unfinished', [name]]);
  assert.ok((await bench.view()).graphics.some((one) => one.name === folder), 'it can be opened');
  await say((await bench.view()).show.rest, { watch: ({ state, graphics, show }) => { if (state === 'working' && show.count.made < show.count.all) assert.equal(graphics.some((one) => one.name === folder), false); } });
  assert.deepEqual(await bare(), []);
  // Undo gives the template back, and Redo the graphic, also after a restart.
  await bench.undo();
  assert.deepEqual([await bare(), Boolean((await bench.view()).show.rest)], [[name], true]);
  const { id: same } = bench.project;
  await bench.close();
  await bench.open(same);
  assert.deepEqual(await bare(), [name]);
  await bench.redo();
  assert.deepEqual(await bare(), []);
  await bench.undo();
  const second = await say((await bench.view()).show.rest);
  assert.deepEqual([await bare(), second.missing], [[], undefined]);
  await bench.end();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  fs.mkdirSync(root);

  await ask('election', 'bare');
  const { id } = bench.project;
  await bench.close();
  await bench.open(id);
  assert.deepEqual(await bare(), [name]);
  await bench.setText({ graphic: folder, selector: '#f0', text: 'B' });
  await bench.settled();
  assert.deepEqual([await bare(), (await bench.view()).show.rest], [[], undefined]);
  // Undo of the edit gives the template back too, also after a restart and when more edits came after it.
  await bench.setText({ graphic: folder, selector: '#f0', text: 'C' });
  await bench.settled();
  await bench.close();
  await bench.open(id);
  await bench.undo();
  assert.deepEqual(await bare(), []);
  await bench.undo();
  assert.deepEqual([await bare(), Boolean((await bench.view()).show.rest)], [[name], true]);
  await bench.redo();
  assert.deepEqual(await bare(), []);
  await bench.undo();
  await bench.close();
  await bench.open(id);
  assert.deepEqual(await bare(), [name]);
});

test('a running order that is gone or cut off is told, and the graphics stay', async () => {
  for (const [way, lost] of [['deletes', 'deleted'], ['torn', 'unreadable'], ['no-order', undefined]]) {
    const last = await ask('election', way);
    const { graphics, show } = await bench.view();
    assert.deepEqual([last.lost, last.missing, show.count, show.tiles.every(({ state }) => state === 'made'), graphics.length], [lost, undefined, undefined, true, SHOWS.election.graphics.length], way);
    assert.equal(cameOf(last), lost ? 'unfinished' : 'done');
    await bench.end();
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
    fs.mkdirSync(root);
  }
});

test('a graphic with another name than its rows stands after them, and its place stays empty', async () => {
  const last = await ask('election', 'other-name');
  const { name } = SHOWS.election.graphics.at(-1);
  assert.deepEqual(last.missing, [`${name} 2`]);
  assert.equal(tilesOf(await bench.view()).at(-1), `${name}: made`);
});

test('two graphics with one name are marked, and one step of undo takes back a graphic and its row', async () => {
  await ask('hockey');
  const [first, second] = SHOWS.hockey.graphics;
  const before = labels();
  await say(SHOWS.hockey.second.request);
  assert.notDeepEqual(labels(), before);
  await bench.undo();
  assert.deepEqual(labels(), before);
  await bench.renameGraphic(first.folder, second.name);
  await bench.settled();
  assert.deepEqual((await bench.view()).show.twice, [second.name]);
});
