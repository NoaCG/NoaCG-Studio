// "Add to Studio" without a Studio: what is asked of `noacg save`, and what the window hears.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { keepSignInIn } from '../src/agents.mjs';
import { besides, answerOf, ADDED, CHANGED, moved, readRundown, renamed, replaced, RUNDOWN, rewritten, Studio, withTyped, writeRundown } from '../src/studio.mjs';

let root; let project; let asked; let answers;
const page = (...fields) => `<script>window.SPXGCTemplateDefinition = ${JSON.stringify({ description: 'x', DataFields: fields.map((field) => ({ field, ftype: 'textfield', title: field })) })};</script>`;
const put = (name, text) => { fs.mkdirSync(path.dirname(path.join(project, name)), { recursive: true }); fs.writeFileSync(path.join(project, name), text); };
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'creator-studio-')); asked = []; answers = [];
  project = path.join(root, 'Evening');
  for (const name of ['strap', 'clock']) { put(`${name}/index.html`, page('f0')); put(`${name}/.git/x`, 'not a part of it'); }
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

/** What `noacg` is asked, with the places in the copy named as in the project, and what it finds there. */
const studio = (say = () => answers.shift()) => new Studio({
  scratch: path.join(root, 'scratch'),
  reach: async () => true,
  answer: async (args) => {
    const at = args.indexOf('--rundown');
    const folders = args.filter((one) => one.startsWith(root) && one !== args[at + 1]);
    const one = {
      args: (at < 0 ? args : args.toSpliced(at, 2)).map((arg) => (folders.includes(arg) ? path.basename(arg) : arg)),
      rundown: at < 0 ? null : JSON.parse(fs.readFileSync(args[at + 1], 'utf8')),
      pages: folders.map((folder) => fs.readFileSync(path.join(folder, 'index.html'), 'utf8')),
      hidden: folders.flatMap((folder) => fs.readdirSync(folder)).filter((name) => name.startsWith('.')),
      folders,
    };
    asked.push(one);
    return say(one, asked.length);
  },
});
const left = () => fs.readdirSync(path.join(root, 'scratch'));
const what = () => ({ project, graphics: ['strap', 'clock'], production: 'News' });
const RUN = { cues: [{ graphic: 'Strap', label: 'Anna' }, { graphic: 'Clock', label: 'Clock' }], folders: [{ name: 'Guests', cues: ['Anna'] }], pins: [{ cue: 'Clock' }], data: { a: 1 }, bindings: { Strap: { f0: 'a' } } };
const both = (action) => ['Strap', 'Clock'].map((name) => ({ name, poolName: name, action }));
const NEW = { ok: true, plan: { production: { isNew: true, name: 'News' }, graphics: both('add') } };
const THERE = { ok: true, plan: { production: { id: 'p1', isNew: false, name: 'News' }, graphics: both('update') } };
const SAVED = { ok: true, production: { name: 'News', url: 'https://studio/x' } };
const FIELDS = { ok: true, production: { graphics: [{ name: 'Strap', fields: [{ id: 'f0', title: 'Name' }] }, { name: 'Clock', fields: [{ id: 'f0', title: 'Time' }] }] } };

test('the plan of a new production carries the arrangement, and the project itself stays out of it', async () => {
  await writeRundown(project, RUN);
  answers = [NEW];
  const { id, ...plan } = await studio().plan(what());
  assert.ok(id);
  assert.deepEqual(plan, { plan: NEW.plan, leftOut: [], ask: false, lost: [] });
  assert.deepEqual(asked[0].args, ['save', 'strap', 'clock', '--production', 'News', '--plan', '--no-bench']);
  assert.deepEqual([asked[0].rundown, asked[0].hidden], [RUN, []]);
  assert.ok(asked[0].folders.every((folder) => !folder.startsWith(project)));
});

test('what a production that is there cannot take is named, then left out of the plan and of the add', async () => {
  await writeRundown(project, RUN);
  const added = { ok: true, plan: { production: { id: 'p1', isNew: false, name: 'News' }, graphics: both('add') } };
  const refused = { ok: false, reason: 'refused', error: 'no', plan: { onlyForNew: ['folders', 'pins', 'data'] } };
  answers = [refused, added, refused, added, SAVED];
  const one = studio();
  const plan = await one.plan({ ...what(), repeat: 'add' });
  assert.deepEqual([plan.leftOut, plan.ask], [['folders', 'pins', 'data'], false]);
  assert.deepEqual(await one.add(plan.id), { ok: true, message: ADDED, production: 'News', url: 'https://studio/x', notes: [] });
  assert.deepEqual(asked.at(-1).rundown, { cues: RUN.cues });
  assert.deepEqual(asked.at(-1).args, ['save', 'strap', 'clock', '--production', 'p1', '--again'], 'named by its id');
  assert.deepEqual(left(), [], 'no copy stays');
});

test('sheets, devices and their cues stay out of a production that is there', async () => {
  await writeRundown(project, { ...RUN, cues: [...RUN.cues, { label: 'Camera 1', device: 'obs' }], bindings: { Strap: { f0: 'sheet.Guests.values.name' } }, sheets: [{ name: 'Guests', link: 'https://sheet', shape: 'values' }], devices: [{ name: 'Lights' }] });
  answers = [{ ok: false, reason: 'refused', error: 'no', plan: { onlyForNew: ['folders', 'pins', 'data', 'cues'] } }, { ok: true, plan: { production: { id: 'p1', isNew: false, name: 'News' }, graphics: both('add') } }];
  const plan = await studio().plan({ ...what(), repeat: 'add' });
  assert.deepEqual(plan.leftOut, ['folders', 'pins', 'data', 'cues']);
  assert.deepEqual(asked.at(-1).rundown, { cues: RUN.cues });
});

test('graphics that are there already need a choice first', async () => {
  answers = [{ ...THERE, ok: false, reason: 'already-there', error: 'there' }];
  const one = studio();
  const plan = await one.plan(what());
  assert.deepEqual([plan.ask, plan.id], [true, null]);
  await assert.rejects(one.add(plan.id), /Look at what/);
});

test('only the plan that was asked for last can be added, whichever answer comes first', async () => {
  const late = [];
  const one = studio(() => new Promise((resolve) => { late.push(resolve); }));
  const [first, second] = [one.plan({ ...what(), production: 'Old' }), one.plan(what())];
  while (late.length < 2) await new Promise((resolve) => { setTimeout(resolve, 5); });
  const old = asked.findIndex(({ args }) => args.includes('Old'));
  late[1 - old](NEW);
  const seen = await second;
  late[old](NEW);
  assert.equal((await first).id, null, 'the late answer of an older question is no plan any more');
  await assert.rejects(one.add(null), /Look at what/);
  const adding = one.add(seen.id);
  while (late.length < 3) await new Promise((resolve) => { setTimeout(resolve, 5); });
  late[2](NEW);
  while (late.length < 4) await new Promise((resolve) => { setTimeout(resolve, 5); });
  late[3](SAVED);
  assert.equal((await adding).ok, true);
  assert.ok(asked.at(-1).args.includes('News'));
});

test('a project that changed since the plan adds nothing and shows the new plan', async () => {
  answers = [NEW, NEW, NEW, SAVED];
  const one = studio();
  const plan = await one.plan(what());
  put('strap/index.html', page('f0', 'f1'));
  const result = await one.add(plan.id);
  assert.deepEqual([result.ok, result.error, asked.length], [false, CHANGED, 2]);
  assert.notEqual(result.next.id, plan.id);
  await assert.rejects(one.add(plan.id), /Look at what/, 'the old plan is over');
  assert.equal((await one.add(result.next.id)).ok, true);
  assert.equal(asked.at(-1).pages[0], page('f0', 'f1'));
  assert.ok(!asked.at(-1).args.includes('--plan'));
});

test('a production that changed since the plan adds nothing and shows the new plan', async () => {
  const other = structuredClone(NEW);
  other.plan.production = { id: 'p9', isNew: false, name: 'News', published: true };
  answers = [NEW, other];
  const one = studio();
  const result = await one.add((await one.plan(what())).id);
  assert.deepEqual([result.ok, result.error, result.next.plan.production.id], [false, CHANGED, 'p9']);
  assert.ok(asked.every(({ args }) => args.includes('--plan')), 'nothing was saved');
  // How full the storage is does not count.
  const filled = (used) => ({ ...NEW, plan: { ...NEW.plan, storage: { used, limit: 50, adds: 1 } } });
  answers = [filled(1), filled(9), SAVED];
  assert.equal((await one.add((await one.plan(what())).id)).ok, true);
});

test('what is added is the copy of the plan, also when the project changes in the meantime', async () => {
  const one = studio(({ args }, n) => { if (n === 2) put('strap/index.html', page('f0', 'f1')); return args.includes('--plan') ? NEW : SAVED; });
  assert.equal((await one.add((await one.plan(what())).id)).ok, true);
  assert.equal(asked.at(-1).pages[0], page('f0'));
});

test('an update names the fields that go, before and after', async () => {
  const more = structuredClone(FIELDS);
  more.production.graphics[0].fields.push({ id: 'f1', title: 'Job title' });
  answers = [THERE, more, THERE, more, { ...SAVED, updated: [{ name: 'Strap', dropped: ['f1'], alsoIn: [] }, { name: 'Clock', dropped: [], alsoIn: [] }], leftOut: ['1 cue of the rundown left out.'] }];
  const one = studio();
  const plan = await one.plan({ ...what(), repeat: 'update' });
  assert.deepEqual(plan.lost, [{ graphic: 'Strap', fields: ['Job title'] }]);
  assert.deepEqual(asked[1].args, ['productions', 'p1']);
  const { ok, notes } = await one.add(plan.id);
  assert.deepEqual([ok, notes], [true, ['Strap no longer has Job title.', '1 cue of the rundown left out.']]);
  assert.equal(asked.at(-1).args.at(-1), '--update');
});

test('an update that stops half way tells what is done and what is left', async () => {
  answers = [THERE, FIELDS, THERE, FIELDS, (one) => ({ ok: false, reason: 'unverified', production: { id: 'p1', name: 'News', url: 'https://studio/x' }, updated: [{ id: 'g1', input: one.folders[0], name: 'Strap', dropped: [], alsoIn: [] }], error: '"Clock": No answer came. Done before it: "Strap". Run the same command again to finish the rest.' })];
  const one = studio((asking) => { const next = answers.shift(); return typeof next === 'function' ? next(asking) : next; });
  const { ok, error, done, left, about } = await one.add((await one.plan({ ...what(), repeat: 'update' })).id);
  assert.deepEqual([ok, error, done, left], [false, '"Clock": No answer came.', ['Strap'], ['Clock']]);
  assert.deepEqual([about.production.id, about.graphics.strap.id, about.graphics.strap.version.length], ['p1', 'g1', 24]);
});

test('a published production is never updated, nor another published one that holds the graphic', async () => {
  const live = structuredClone(THERE);
  live.plan.production.published = true;
  answers = [live];
  const direct = await studio().plan({ ...what(), repeat: 'update' });
  assert.deepEqual([direct.id, direct.reason], [null, 'published']);
  // Where everything is there already, or is new, nothing that plays changes.
  live.plan.graphics = [{ ...both('add')[0] }, { ...both('keep')[1] }];
  answers = [live];
  assert.ok((await studio().plan({ ...what(), repeat: 'update' })).id);
  const shared = structuredClone(THERE);
  shared.plan.graphics[0].alsoIn = ['Morning'];
  const morning = (published) => ({ ok: true, productions: [{ name: 'Morning', published }, { name: 'Else', published: true }] });
  for (const [list, reason] of [[morning(true), 'published'], [morning(false), undefined], [{ ok: true, productions: [] }, 'unknown'], [{ ok: false, error: 'no' }, 'unknown']]) {
    answers = [shared, FIELDS, list];
    const plan = await studio().plan({ ...what(), repeat: 'update' });
    assert.deepEqual([plan.reason, Boolean(plan.id)], [reason, !reason]);
  }
});

test('an update whose fields cannot be compared is not offered', async () => {
  answers = [THERE, { ok: false, error: 'This key may not read your productions.' }];
  assert.equal((await studio().plan({ ...what(), repeat: 'update' })).reason, 'unknown');
  put('strap/index.html', '<p>no fields</p>');
  answers = [THERE, FIELDS];
  assert.equal((await studio().plan({ ...what(), repeat: 'update' })).reason, 'unknown');
});

test('pressed twice, it is added once; a refusal is passed on', async () => {
  answers = [NEW, NEW, { ok: false, reason: 'refused', error: 'Not saved: no room.' }, NEW, NEW, SAVED];
  const one = studio();
  const { id } = await one.plan(what());
  const [first, second] = await Promise.all([one.add(id), one.add(id)]);
  assert.equal(first, second);
  assert.deepEqual(first, { ok: false, error: 'Not saved: no room.', reason: 'refused' });
  assert.equal((await one.add((await one.plan(what())).id)).ok, true);
  assert.equal(asked.filter(({ args }) => !args.includes('--plan')).length, 2);
});

test('a plan of another project waits for the one that is being added, and takes nothing away from it', async () => {
  const other = path.join(root, 'other');
  fs.cpSync(project, other, { recursive: true });
  const waits = Promise.withResolvers();
  const one = studio(async ({ args, folders }) => {
    const name = args[args.indexOf('--production') + 1];
    if (args.includes('--plan')) return { ok: true, plan: { ...NEW.plan, production: { isNew: true, name } } };
    if (name === 'News') { await waits.promise; assert.ok(folders.every((folder) => fs.existsSync(folder)), 'the copy is still there'); }
    return { ok: true, production: { name, url: 'https://studio/x' } };
  });
  const saves = () => asked.filter(({ args }) => !args.includes('--plan')).length;
  const first = one.add((await one.plan(what())).id);
  while (!saves()) await new Promise((resolve) => { setTimeout(resolve, 5); });
  const second = one.add((await one.plan({ ...what(), project: other, production: 'Sports' })).id);
  assert.equal(saves(), 1);
  // Looking at another plan meanwhile, or adding a third, takes nothing away from the one that waits.
  const third = one.add((await one.plan({ ...what(), production: 'Weather' })).id);
  const seen = await one.plan({ ...what(), project: other, production: 'Later' });
  waits.resolve();
  assert.deepEqual((await Promise.all([first, second, third])).map(({ production }) => production), ['News', 'Sports', 'Weather']);
  assert.deepEqual([saves(), left().length], [3, 1]);
  assert.equal((await one.add(seen.id)).ok, true);
  assert.deepEqual(left(), []);
});

test('files that have no room are refused in the plan already, and a full storage takes what adds nothing', async () => {
  const planned = async (storage) => { answers = [{ ok: true, plan: { ...NEW.plan, storage } }]; return studio().plan(what()); };
  const refused = await planned({ used: 40, limit: 50, adds: 11 });
  assert.deepEqual([refused.ask, refused.reason, refused.id], [false, 'quota', null]);
  assert.match(refused.error, /do not fit in your NoaCG Studio storage/);
  assert.equal((await planned({ used: 40, limit: 50, adds: 10 })).error, undefined);
  assert.equal((await planned({ used: 60, limit: 50, adds: 0 })).error, undefined);
});

test('an export works on a copy, and nothing of it stays', async () => {
  put('index.html', page('f0'));
  const [name] = await studio().onCopy(project, ['.', 'strap'], async ([whole, strap]) => {
    fs.writeFileSync(path.join(strap, 'renewed'), '');
    return [path.basename(whole)];
  });
  assert.equal(name, 'Evening', 'called after its own folder');
  assert.equal(fs.existsSync(path.join(project, 'strap', 'renewed')), false);
  assert.deepEqual(left(), []);
});

test('a part of the graphics goes without the cues, folders and pins of the others', () => {
  const run = { ...RUN, cues: [...RUN.cues, { label: 'Camera 1' }], pins: [{ cue: 'Clock' }, { folder: 'Guests' }] };
  assert.deepEqual(besides(run, ['Strap']), { cues: [{ graphic: 'Clock', label: 'Clock' }, { label: 'Camera 1' }], folders: [], pins: [{ cue: 'Clock' }], data: { a: 1 }, bindings: {} });
  assert.deepEqual(besides(run, ['Clock']), { ...run, cues: [run.cues[0], run.cues[2]], pins: [{ folder: 'Guests' }] });
  assert.equal(besides(run), run);
  const sheet = (name) => ({ name, link: 'https://sheet', shape: 'values' });
  const both = { ...run, sheets: [sheet('Guests'), sheet('Times'), sheet('Shared'), sheet('Nobody')], bindings: { Strap: { f0: 'sheet.Guests.values.a', f1: 'sheet.Shared.values.a' }, Clock: { f0: 'sheet.Times.values.a', f1: 'sheet.Shared.values.b' } } };
  assert.deepEqual(besides(both, ['Strap']).sheets.map(({ name }) => name), ['Times', 'Shared', 'Nobody'], 'one that nothing follows stays, so that it is told');
  assert.equal(besides(null, ['Clock']), null);
});

test('the arrangement follows a graphic that gets another name', () => {
  const run = { cues: [{ graphic: 'Strap', label: 'Strap' }, { graphic: 'Strap', label: 'Guest' }, { graphic: 'Clock', label: 'Clock' }], folders: [{ name: 'Guests', cues: ['Strap', 'Guest'] }], pins: [{ cue: 'Strap' }, { folder: 'Guests' }], bindings: { Strap: { f0: 'a' } } };
  assert.deepEqual(renamed(run, 'Strap', 'Host'), { cues: [{ graphic: 'Host', label: 'Host' }, { graphic: 'Host', label: 'Guest' }, run.cues[2]], folders: [{ name: 'Guests', cues: ['Host', 'Guest'] }], pins: [{ cue: 'Host' }, { folder: 'Guests' }], bindings: { Host: { f0: 'a' } } });
  assert.deepEqual(renamed(run, 'Strap', 'Guest').cues.map(({ graphic, label }) => [graphic, label]), [['Guest', 'Strap'], ['Guest', 'Guest'], ['Clock', 'Clock']], 'two cues never get one name');
});

test('the version that is kept gets the cues of the original, and none of them twice', () => {
  const plain = (title) => ({ graphic: title, label: title });
  const guest = { graphic: 'Strap', label: 'Guest', values: { f0: 'Anna' } };
  const more = { folders: [{ name: 'Guests', cues: ['Guest'] }], pins: [{ cue: 'Guest' }] };
  assert.deepEqual(replaced({ cues: [plain('Clock'), guest], ...more }, 'Strap', 'Calm'), { cues: [plain('Clock'), { ...guest, graphic: 'Calm' }], ...more });
  assert.deepEqual(replaced({ cues: [plain('Strap'), plain('Clock'), plain('Calm')] }, 'Strap', 'Calm').cues, [plain('Calm'), plain('Clock')]);
  assert.deepEqual(replaced({ cues: [plain('Strap'), { ...guest, graphic: 'Calm' }] }, 'Strap', 'Calm').cues, [{ ...guest, graphic: 'Calm' }]);
  assert.deepEqual(replaced({ cues: [guest, { ...guest, graphic: 'Calm', label: 'Host' }] }, 'Strap', 'Calm').cues.map(({ graphic, label }) => [graphic, label]), [['Calm', 'Guest'], ['Calm', 'Host']]);
});

test('the arrangement: none, a plain list, a broken file, and a cue moved', async () => {
  assert.equal(await readRundown(project), null);
  fs.writeFileSync(path.join(project, RUNDOWN), JSON.stringify(RUN.cues));
  assert.deepEqual(await readRundown(project), { cues: RUN.cues });
  for (const bad of ['{', '{}', 'null']) {
    fs.writeFileSync(path.join(project, RUNDOWN), bad);
    await assert.rejects(readRundown(project), /cannot be read\. Ask the agent/);
  }
  assert.deepEqual(moved(RUN, 1, 0).cues.map((cue) => cue.label), ['Clock', 'Anna']);
  assert.deepEqual(moved(RUN, 9, 0).cues, RUN.cues);
});

test('whether someone is signed in', async () => {
  answers = [{ ok: true, loggedIn: true, url: 'https://studio', account: { email: 'a@b.c' } }, { ok: false, loggedIn: false, url: 'https://studio' }];
  assert.deepEqual(await studio().account(), { signedIn: true });
  assert.deepEqual(await studio().account(), { signedIn: false });
});

test('without the internet it says so, signed in or not', async () => {
  const words = 'noacg.studio could not be reached. Check the internet connection, then try again.';
  const [url, sign] = [process.env.NOACG_URL, path.join(root, 'sign-in')];
  // Nobody listens there. This is the real command, and the real question whether the site is there.
  process.env.NOACG_URL = 'http://127.0.0.1:47';
  try {
    keepSignInIn(sign);
    const one = new Studio({ scratch: path.join(root, 'scratch') });
    assert.deepEqual(await one.account(), { signedIn: false, problem: words });
    const key = `noacg_ak_${'a'.repeat(43)}`;
    fs.mkdirSync(sign, { recursive: true });
    fs.writeFileSync(path.join(sign, 'credentials.json'), JSON.stringify({ version: 1, deployments: { [process.env.NOACG_URL]: { key, prefix: 'noacg_ak_a', name: 'Creator', createdAt: '2026-12-27T10:00:00.000Z' } } }));
    assert.deepEqual(await one.account(), { signedIn: false, problem: words });
    assert.equal((await answerOf(['productions'])).error, words);
  } finally {
    keepSignInIn(null);
    if (url === undefined) delete process.env.NOACG_URL; else process.env.NOACG_URL = url;
  }
});

test('nothing of the account or its key comes back from a sign-in', async () => {
  const said = ['Open this page in your browser', 'https://studio/app?agent=1', 'Logged in as a@b.c - key "NoaCG Creator" (noacg_ak_1234)'];
  const one = new Studio({ scratch: root, answer: async (args, { onLine }) => { said.forEach((line) => onLine(line)); return { ok: true, prefix: 'noacg_ak_1234', account: { email: 'a@b.c' } }; } });
  const pages = [];
  assert.deepEqual(await one.signIn((page) => pages.push(page)), { signedIn: true });
  assert.deepEqual(pages, ['https://studio/app?agent=1']);
});

test('what was typed below a picture goes into the only cue of that graphic', () => {
  const titles = ['Strap', 'Table'];
  const typed = { Table: { f1: '95' } };
  assert.equal(withTyped(null, titles), null);
  assert.deepEqual(withTyped(null, titles, typed), { cues: [{ graphic: 'Strap', label: 'Strap' }, { graphic: 'Table', label: 'Table', values: { f1: '95' } }] });
  const one = { graphic: 'Table', label: 'Final', values: { f1: '92', f2: '87' } };
  assert.deepEqual(withTyped({ cues: [one], pins: [] }, ['Table'], typed), { cues: [{ ...one, values: { f1: '95', f2: '87' } }], pins: [] });
  assert.deepEqual(withTyped({ cues: [one, { ...one, label: 'Later' }] }, ['Table'], typed).cues, [one, { ...one, label: 'Later' }]);
  // A text that was changed on the picture is in the files, and the cue that said the old one says the new one.
  const [old, now] = [{ f1: '92', f2: '80' }, { f1: '95', f2: '81' }];
  assert.deepEqual(rewritten({ cues: [one] }, 'Table', old, now).cues, [{ ...one, values: { f1: '95', f2: '87' } }]);
  assert.deepEqual(rewritten({ cues: [one, one] }, 'Table', old, now).cues, [one, one]);
});
