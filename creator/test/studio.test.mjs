// "Add to Studio" without a Studio: what is asked of `noacg save`, and what the window hears.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { keepSignInIn } from '../src/agents.mjs';
import { marked } from '../src/layers.mjs';
import { besides, readRundown, renamed, replaced, rewritten, RUNDOWN, withTyped, writeRundown } from '../src/show.mjs';
import { ADDED, answerOf, CHANGED, Studio } from '../src/studio.mjs';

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
    // Which sign-in it is, asked with every adding.
    if (args[0] === 'whoami' && answers[0]?.loggedIn === undefined) return WHO;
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
const WHO = { ok: true, loggedIn: true, url: 'https://studio', key: { prefix: 'k1' }, account: { id: 'a' } };
const left = () => fs.readdirSync(path.join(root, 'scratch'));
const what = () => ({ project, graphics: ['strap', 'clock'], titles: ['Strap', 'Clock'], all: ['Strap', 'Clock'], production: 'News' });
const RUN = { cues: [{ graphic: 'Strap', label: 'Anna' }, { graphic: 'Clock', label: 'Clock' }], folders: [{ name: 'Guests', cues: ['Anna'] }], pins: [{ cue: 'Clock' }], data: { a: 1 }, bindings: { Strap: { f0: 'a' } } };
const both = (action) => ['Strap', 'Clock'].map((name) => ({ name, poolName: name, action }));
const NEW = { ok: true, plan: { production: { isNew: true, name: 'News' }, graphics: both('add'), cues: [{ graphic: 'Strap', label: 'Anna' }, { graphic: 'Clock', label: 'Clock' }] } };
const THERE = { ok: true, plan: { production: { id: 'p1', isNew: false, name: 'News' }, graphics: both('update') } };
const SAVED = { ok: true, production: { name: 'News', url: 'https://studio/x' } };
const FIELDS = { ok: true, production: { graphics: [{ name: 'Strap', fields: [{ id: 'f0', title: 'f0' }] }, { name: 'Clock', fields: [{ id: 'f0', title: 'f0' }] }] } };

test('the plan of a new production carries the arrangement, and the project itself stays out of it', async () => {
  await writeRundown(project, RUN);
  answers = [NEW];
  const { id, show, ...plan } = await studio().plan(what());
  assert.ok(id);
  assert.deepEqual(show.rows.map(({ label, folder }) => [label, folder]), [['Anna', 'Guests'], ['Clock', undefined]]);
  assert.deepEqual(plan, { plan: NEW.plan, leftOut: [], ask: false, lost: [] });
  assert.deepEqual(asked[0].args, ['save', 'strap', 'clock', '--production', 'News', '--plan', '--no-bench']);
  assert.deepEqual([asked[0].rundown, asked[0].hidden], [RUN, []]);
  assert.ok(asked[0].folders.every((folder) => !folder.startsWith(project)));
});

/** Both graphics as those of a set, on one layer. */
const ofOneSet = () => { for (const name of ['strap', 'clock']) put(`${name}/index.html`, marked(page('f0'), { set: 'basics', layer: 20, shared: true }, name)); };

test('a new production gets the layers of a template set, in the plan and in what is sent', async () => {
  ofOneSet();
  put('own/index.html', page('f0'));
  answers = [NEW, NEW, SAVED];
  const one = studio();
  const { id } = await one.plan({ ...what(), graphics: ['strap', 'own', 'clock'], titles: ['Strap', 'Own', 'Clock'], all: ['Strap', 'Own', 'Clock'] });
  const kept = [];
  assert.equal((await one.add(id, async (sending) => { kept.push(sending); })).ok, true);
  assert.deepEqual(asked.map(({ args }) => args[args.indexOf('--layer') + 1]), ['20,21,20', '20,21,20', '20,21,20']);
  assert.deepEqual(kept[0].what.layers, [20, 21, 20]);
});

test('what the running order says of the layers goes along as layers, and never as a word of its own', async () => {
  ofOneSet();
  put('own/index.html', page('f0'));
  const three = { ...what(), graphics: ['strap', 'own', 'clock'], titles: ['Strap', 'Own', 'Clock'], all: ['Strap', 'Own', 'Clock'] };
  const cues = [...RUN.cues, { graphic: 'Own', label: 'Own' }];
  const planned = { ...NEW, plan: { ...NEW.plan, cues } };
  for (const [stays, layers] of [[{}, '20,20,20'], [{ Own: true }, '20,21,20'], [{ Own: 'behind', Clock: true }, '20,10,21']]) {
    put(RUNDOWN, JSON.stringify({ ...RUN, cues, stays }));
    asked = []; answers = [planned, planned, SAVED];
    const one = studio();
    assert.equal((await one.add((await one.plan(three)).id)).ok, true);
    assert.deepEqual(asked.map(({ args }) => args[args.indexOf('--layer') + 1]), [layers, layers, layers]);
    assert.ok(asked.every(({ rundown }) => rundown.cues.length === 3 && !('stays' in rundown)));
  }
});

test('a production that is there never gets a layer from here', async () => {
  ofOneSet();
  const added = { ok: true, plan: { production: { id: 'p1', isNew: false, name: 'News' }, graphics: both('add') } };
  const refused = { ok: false, reason: 'refused', error: 'Layer 20 is already taken', plan: added.plan };
  // By its name, so that only the answer says that it is there.
  for (const repeat of [undefined, 'add']) {
    asked = []; answers = [refused, added, added, SAVED];
    const one = studio();
    const plan = await one.plan({ ...what(), ...(repeat && { repeat }) });
    assert.equal(plan.error, undefined);
    assert.equal((await one.add(plan.id)).ok, true);
    assert.deepEqual(asked.map(({ args }) => args.includes('--layer')), [true, false, false, false]);
  }
  put(RUNDOWN, JSON.stringify({ ...RUN, stays: { Strap: true } }));
  // Chosen from the list, it is asked once.
  asked = []; answers = [added];
  assert.ok((await studio().plan({ ...what(), there: true })).id);
  assert.deepEqual(asked.map(({ args }) => args.includes('--layer')), [false]);
});

test('one that comes or goes between two looks is looked at again, and nothing is sent without its layers', async () => {
  ofOneSet();
  answers = [THERE, NEW];
  const plan = await studio().plan(what());
  assert.deepEqual([plan.id, plan.error], [null, CHANGED]);
  // Made after the last look: Studio refuses the taken layer, and the person hears it in our words.
  answers = [NEW, NEW, { ok: false, reason: 'refused', error: 'Not saved: Layer 20 is already taken in this production by another graphic of this delivery: leave the layer out.' }];
  const one = studio();
  const result = await one.add((await one.plan(what())).id);
  assert.deepEqual([result.ok, result.changed, result.error], [false, true, CHANGED]);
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
  await writeRundown(project, { ...RUN, cues: [...RUN.cues, { label: 'Camera 1', osc: { device: 'Lights', address: '/cam/1' } }], bindings: { Strap: { f0: 'sheet.Guests.values.name' } }, sheets: [{ name: 'Guests', link: 'https://docs.google.com/spreadsheets/d/1aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789abcd/edit#gid=0', shape: 'values' }], devices: [{ name: 'Lights' }] });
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

test('a project that changed since the plan adds nothing, and is looked at again', async () => {
  answers = [NEW, NEW, NEW, SAVED];
  const one = studio();
  const plan = await one.plan(what());
  put('strap/index.html', page('f0', 'f1'));
  const result = await one.add(plan.id);
  assert.deepEqual([result.ok, result.changed, result.error, asked.length], [false, true, CHANGED, 1]);
  assert.deepEqual(left(), []);
  await assert.rejects(one.add(plan.id), /Look at what/, 'the old plan is over');
  assert.equal((await one.add((await one.plan(what())).id)).ok, true);
  assert.equal(asked.at(-1).pages[0], page('f0', 'f1'));
  assert.ok(!asked.at(-1).args.includes('--plan'));
});

test('a production that changed since the plan adds nothing, and is looked at again', async () => {
  const other = structuredClone(NEW);
  other.plan.production = { id: 'p9', isNew: false, name: 'News', published: true };
  answers = [NEW, other];
  const one = studio();
  const result = await one.add((await one.plan(what())).id);
  assert.deepEqual([result.ok, result.changed, result.error], [false, true, CHANGED]);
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

test('a field that means something else now is named, where cues in Studio keep their values', async () => {
  const wrote = (...fields) => put('strap/index.html', `<script>window.SPXGCTemplateDefinition = ${JSON.stringify({ description: 'x', DataFields: fields })};</script>`);
  const field = (id, title, ftype = 'textfield', more = {}) => ({ field: id, ftype, title, ...more });
  const there = (fields, cue = { values: { f0: '1', f1: '2', f2: '3', f3: '4', f4: '5' } }, more = {}) => ({ ok: true, production: { graphics: [{ name: 'Strap', fields: fields.map(([id, title, type = 'textfield']) => ({ id, title, type })), ...more }, FIELDS.production.graphics[1]], rundown: cue ? [{ graphic: 'Strap', label: 'Cue', ...cue }] : [] } });
  const told = async (studioHas, plan = THERE, ...rest) => { answers = [plan, studioHas, ...rest]; const { id, meant, lost } = await studio().plan({ ...what(), repeat: 'update' }); assert.ok(id, 'it never stops the update'); return [meant?.map(({ text }) => text) ?? [], lost]; };
  const END = 'Cues in Studio keep the values they have. Check them before they go on air.';
  const TEAMS = [['f0', 'Home'], ['f1', 'Away']];

  wrote(field('f0', 'Away'), field('f1', 'Home'));
  assert.deepEqual(await told(there(TEAMS)), [[`In “Strap”, “Home” is now “Away” and “Away” is now “Home”. ${END}`], []], 'they changed places');
  wrote(field('f0', ' home '), field('f1', 'AWAY', 'textarea'));
  assert.deepEqual(await told(there(TEAMS)), [[], []], 'the same words, and two kinds of text');
  wrote(field('f0', 'Home', 'number'), field('f1', 'Guests', 'textfield', { numeric: true }));
  assert.deepEqual((await told(there(TEAMS)))[0], [`In “Strap”, “Home” is now a number instead of a text and “Away” is now “Guests”, a number instead of a text. ${END}`]);
  wrote(field('f0', ''), field('f1', 'Away', 'dropdown'));
  assert.deepEqual((await told(there([['f0', 'Home'], ['f1', '']])))[0], [`In “Strap”, “f1” is now a list instead of a text. ${END}`], 'no title says nothing');
  wrote(field('f0', 'Home', 'button'), field('f1', 'Away', 'hidden'));
  assert.deepEqual(await told(there(TEAMS)), [[], [{ graphic: 'Strap', fields: ['Home', 'Away'] }]], 'no value can come through these');
  wrote(...['A', 'B', 'C', 'D', 'E'].map((title, i) => field(`f${i}`, title)));
  assert.match((await told(there([1, 2, 3, 4, 5].map((n, i) => [`f${i}`, `T${n}`]))))[0][0], /“T3” is now “C”, and 2 more fields changed\. Cues/);

  // Only where something holds a value for it.
  wrote(field('f0', 'Guest'), field('f1', 'Away'));
  for (const [cue, more, says] of [
    [null, {}, false], [{ values: { f1: 'x' } }, {}, false], [{ values: { f0: '' } }, {}, true], [{ longValues: ['f0'] }, {}, true], [{ files: ['f0'] }, {}, true],
    [{ typedData: true }, {}, true], [{ followsData: true }, {}, true], [null, { fromData: ['f0'] }, true], [{ graphic: 'Clock', values: { f0: '1' } }, {}, false],
  ]) assert.equal((await told(there(TEAMS, cue, more)))[0].length, says ? 1 : 0, JSON.stringify([cue, more]));
  const blind = there(TEAMS);
  delete blind.production.rundown;
  assert.equal((await told(blind))[0].length, 1, 'what cannot be known is said');
  const shared = structuredClone(THERE);
  shared.plan.graphics[0].alsoIn = ['Morning'];
  assert.deepEqual((await told(there(TEAMS, null), shared, { ok: true, productions: [{ name: 'Morning', published: false }] }))[0], ['In “Strap”, “Home” is now “Guest”. Cues in Studio keep the values they have, also in “Morning”. Check them before they go on air.']);

  // It is said once more when it is there, also after half an update, and a Studio that changed since is looked at again.
  const line = `In “Strap”, “Home” is now “Guest”. ${END}`;
  const has = there(TEAMS);
  const press = async (last, second = has) => { answers = [THERE, has, THERE, second, last]; const one = studio((asking) => { const next = answers.shift(); return typeof next === 'function' ? next(asking) : next; }); return one.add((await one.plan({ ...what(), repeat: 'update' })).id); };
  const updated = (one) => [{ id: 'g1', input: one.folders[0], name: 'Strap', dropped: [], alsoIn: [] }];
  assert.deepEqual((await press((one) => ({ ...SAVED, updated: updated(one) }))).notes, [line]);
  assert.deepEqual((await press((one) => ({ ok: false, reason: 'x', error: 'no', updated: updated(one) }))).notes, [line]);
  assert.equal((await press(SAVED, there([['f0', 'Host'], ['f1', 'Away']]))).changed, true);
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

test('the arrangement: none, a plain list, and a broken file', async () => {
  assert.equal(await readRundown(project), null);
  fs.writeFileSync(path.join(project, RUNDOWN), JSON.stringify(RUN.cues));
  assert.deepEqual(await readRundown(project), { cues: RUN.cues });
  for (const bad of ['{', '{}', 'null']) {
    fs.writeFileSync(path.join(project, RUNDOWN), bad);
    await assert.rejects(readRundown(project), /cannot be read\. Ask the agent/);
  }
});

test('whether someone is signed in', async () => {
  answers = [{ ok: true, loggedIn: true, url: 'https://studio', account: { id: 'u1', email: 'a@b.c' }, key: { prefix: 'noacg_ak_x' } }, { ok: false, loggedIn: false, url: 'https://studio' }, { ok: true, loggedIn: true, account: null }];
  const { mark, ...told } = await studio().account();
  assert.deepEqual(told, { signedIn: true, address: 'a@b.c' });
  assert.match(mark, /^[0-9a-f]{24}$/);
  assert.deepEqual(await studio().account(), { signedIn: false });
  assert.deepEqual(await studio().account(), { signedIn: true, address: null, mark: null }, 'an account without an address, or a Studio that does not say');
});

test('a sign-out says whether Studio ended it too', async () => {
  for (const [answer, says] of [
    [{ ok: true, revoked: true, forgotten: true, source: 'file' }, { ok: true, confirmed: true }],
    [{ ok: true, revoked: false, forgotten: true, source: 'file' }, { ok: true, confirmed: false }],
    [{ ok: true, revoked: false, forgotten: false }, { ok: true, confirmed: true }],
    [{ ok: false, error: 'EACCES' }, { ok: false, confirmed: false }],
  ]) { answers = [answer]; assert.deepEqual(await studio().signOut(), says); }
  assert.deepEqual(asked.at(-1).args, ['logout']);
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

test('the answer of a command counts though the command does not end', async () => {
  const entry = path.join(root, 'lingers.mjs');
  const pid = path.join(root, 'lingers.pid');
  // The answer comes in two pieces, and the first one ends with a brace, too.
  fs.writeFileSync(entry, `import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(pid)}, String(process.pid)); process.stdout.write('{ "ok": true, "production": { "name": "A" }'); setTimeout(() => process.stdout.write(', "graphics": [] }\\n'), 300); setTimeout(() => {}, 60_000);`);
  const from = Date.now();
  const answer = await answerOf(['save'], { entry });
  process.kill(Number(fs.readFileSync(pid, 'utf8')));
  assert.deepEqual(answer, { ok: true, production: { name: 'A' }, graphics: [] });
  assert.ok(Date.now() - from < 30_000);
});

test('nothing of the account or its key comes back from a sign-in', async () => {
  const said = ['Open this page in your browser', 'https://studio/app?agent=1', 'Logged in as a@b.c - key "NoaCG Creator" (noacg_ak_1234)'];
  const one = new Studio({ scratch: root, answer: async (args, { onLine }) => { said.forEach((line) => onLine(line)); return { ok: true, prefix: 'noacg_ak_1234', account: { email: 'a@b.c' } }; } });
  const pages = [];
  assert.deepEqual(await one.signIn((page) => pages.push(page)), { signedIn: true });
  assert.deepEqual(pages, ['https://studio/app?agent=1']);
});

// ── A whole show ──
const LIGHT = { label: 'Goal light', osc: { device: 'Desk', address: '/goal' }, note: 'Not tested yet' };
const SHOW = { cues: [{ graphic: 'Strap', label: 'Anna' }, LIGHT, { graphic: 'Clock', label: 'Clock' }], folders: [{ name: 'Goal', mode: 'together', cues: ['Anna', 'Goal light'] }], devices: [{ name: 'Desk', host: '10.0.0.5', port: 53000 }] };
const whole = (more = {}) => ({ ...what(), equipment: { upright: false, hasWide: true, taken: null }, sent: {}, ...more });
// A folder gathers its cues, and the light has to be tested in Studio.
const PLANNED = { ok: true, leftToDo: ['1 cue is locked: nothing reaches a device until the user tests it or allows it in the production.'], plan: { ...NEW.plan, cues: [{ graphic: 'Strap', label: 'Anna' }, { label: 'Goal light', needs: 'approval' }, { graphic: 'Clock', label: 'Clock' }] } };
const OP = '11111111-2222-4333-8444-555555555555';
const DONE = (one) => ({ ok: true, production: { id: 'p1', name: 'News', url: 'https://studio/x' }, graphics: one.folders.map((folder, i) => ({ id: `g${i}`, input: folder, name: path.basename(folder) })) });

test('equipment cues are shown with what they send, go once, and what is left to do is said', async () => {
  await writeRundown(project, SHOW);
  answers = [PLANNED, PLANNED, DONE];
  const one = studio((asking) => { const next = answers.shift(); return typeof next === 'function' ? next(asking) : next; });
  const plan = await one.plan(whole());
  const light = plan.show.rows.find(({ needs }) => needs);
  assert.deepEqual([light.label, light.to, light.take, light.note], ['Goal light', 'Desk, 10.0.0.5, port 53000', '/goal', 'Not tested yet']);
  assert.deepEqual([plan.show.equipment, plan.show.waits], [{ goes: true, where: null, offer: false }, [{ folder: 'Goal', graphics: ['Strap'], for: ['Goal light'] }]]);
  const kept = [];
  const result = await one.add(plan.id, async (sending) => { kept.push([asked.length, sending]); });
  assert.deepEqual(result.leftToDo, ['1 cue is locked: nothing reaches a device until you test it or allow it in the production.']);
  assert.deepEqual([result.about.equipment, result.about.sent.titles, result.about.sent.rundown.cues.length], [true, ['Strap', 'Clock'], 3]);
  assert.equal(result.about.graphics.strap.title, 'Strap');
  assert.deepEqual([kept.length, kept[0][0], asked.length], [1, 2, 3], 'kept before it is sent');
  assert.deepEqual(asked.at(-1).rundown, SHOW);
  assert.deepEqual(left(), []);

  // Another production has them: they stay out unless the person asks for them here.
  const without = { ...PLANNED, plan: { ...PLANNED.plan, cues: PLANNED.plan.cues.filter(({ needs }) => !needs) } };
  answers = [without, PLANNED];
  const taken = { upright: false, hasWide: true, taken: { id: 'p0', name: 'Last week' } };
  const next = await one.plan(whole({ equipment: taken }));
  assert.deepEqual([next.show.equipment, next.show.torn, asked.at(-1).rundown.devices], [{ goes: false, where: 'Last week', offer: true }, [{ name: 'Goal', without: ['Goal light'] }], undefined]);
  assert.equal((await one.plan(whole({ equipment: { ...taken, here: true } }))).show.equipment.goes, true);
});

test('a plan that is not what the person would see adds nothing, and a changed address is seen', async () => {
  await writeRundown(project, SHOW);
  answers = [{ ...PLANNED, plan: { ...PLANNED.plan, cues: PLANNED.plan.cues.toReversed() } }];
  const plan = await studio().plan(whole());
  assert.deepEqual([plan.id, plan.reason], [null, 'unlike']);
  answers = [PLANNED, PLANNED];
  const one = studio();
  const { id } = await one.plan(whole());
  await writeRundown(project, { ...SHOW, devices: [{ ...SHOW.devices[0], host: '10.0.0.9' }] });
  const result = await one.add(id);
  assert.deepEqual([result.changed, result.error, asked.filter(({ args }) => !args.includes('--plan')).length], [true, CHANGED, 0]);
});

test('a production that is there gets graphics and their cues, and the person reads what stays', async () => {
  await writeRundown(project, SHOW);
  const refused = { ok: false, reason: 'refused', error: 'no', plan: { production: { id: 'p1', isNew: false, name: 'News' }, onlyForNew: ['folders', 'cues'] } };
  const there = { ok: true, plan: { production: { id: 'p1', isNew: false, name: 'News' }, graphics: [{ name: 'Strap', poolName: 'Strap', action: 'keep' }, { name: 'Clock', poolName: 'Clock', action: 'add' }], cues: [{ graphic: 'Clock', label: 'Clock' }] } };
  const states = ({ show }) => show.against.map(({ label, state }) => [label, state]);
  answers = [refused, there];
  assert.deepEqual(states(await studio().plan(whole({ repeat: 'update' }))), [['Goal light', 'new'], ['Goal', 'new']], 'cues that somebody else made are not judged');
  // It got the first graphic and the light from here, and the light goes to another address now.
  const before = { ...SHOW, cues: [SHOW.cues[0], { ...LIGHT, osc: { ...LIGHT.osc, address: '/old' } }] };
  answers = [refused, there, refused, there, DONE];
  const one = studio((asking) => { const next = answers.shift(); return typeof next === 'function' ? next(asking) : next; });
  const plan = await one.plan(whole({ repeat: 'update', sent: { p1: before }, equipment: { upright: false, hasWide: true, taken: { id: 'p1', name: 'News' } } }));
  assert.deepEqual(states(plan), [['Anna', 'before'], ['Goal light', 'changed'], ['Goal', 'before']]);
  const { about } = await one.add(plan.id);
  assert.deepEqual([about.sent, about.equipment], [{ rundown: { cues: [SHOW.cues[2]] }, titles: ['Clock'] }, undefined], 'only what came now');
});

test('a graphic that the check refuses is named, and a refused row by its place in the file', async () => {
  const fault = (folder) => ({ input: folder, validation: { ok: false } });
  for (const [graphics, answer, names] of [
    [['strap', 'clock'], (one) => ({ ok: false, reason: 'invalid', error: 'no', failures: [fault(one.folders[1])] }), ['clock']],
    [['strap'], () => ({ ok: false, reason: 'invalid', error: 'no', validation: { ok: false } }), ['strap']],
  ]) {
    const asks = { ...what(), graphics, titles: graphics.map((name) => name[0].toUpperCase() + name.slice(1)) };
    const plain = { ...NEW, plan: { ...NEW.plan, graphics: NEW.plan.graphics.slice(0, graphics.length) } };
    answers = [answer];
    const say = (asking) => { const next = answers.shift(); return typeof next === 'function' ? next(asking) : next; };
    assert.deepEqual((await studio(say).plan(asks)).refused, names, 'by its plan');
    answers = [plain, plain, answer];
    const one = studio(say);
    const result = await one.add((await one.plan(asks)).id);
    assert.deepEqual([result.ok, result.refused, result.unconfirmed], [false, names, undefined], 'by the save');
  }
  await writeRundown(project, SHOW);
  // Only the clock goes, so its row is the first one that is sent.
  answers = [{ ok: false, reason: 'refused', error: 'Not saved: Production cue 1 ("Clock"): no.' }];
  const { error, repair } = await studio().plan(whole({ graphics: ['clock'], titles: ['Clock'], equipment: { upright: true, hasWide: true, taken: null } }));
  assert.match(error, /Row 3 of rundown\.json \(“Clock”\)/);
  assert.equal(repair, error);
  // The whole file is looked at before anything of it is left out, and no command runs.
  await writeRundown(project, { ...SHOW, cues: [SHOW.cues[0], { label: 'Bad', osc: { device: 'Desk', address: 'goal' } }, SHOW.cues[2]] });
  const count = asked.length;
  assert.match((await studio().plan(whole())).repair, /Row 2 of rundown\.json \(“Bad”\)/);
  assert.equal(asked.length, count);
});

/** A production, an adding whose answer is lost, and what is kept of it. */
async function lost({ more = {}, named = true, plans = [PLANNED, PLANNED], end = { ok: false, reason: 'unverified', error: 'No answer came. Run the same command again: it resumes.' } } = {}) {
  await writeRundown(project, SHOW);
  let kept = null;
  const keep = async (sending) => { kept = structuredClone(sending); };
  const says = [...plans];
  const one = new Studio({ scratch: path.join(root, 'scratch'), answer: async (args, { onLine } = {}) => {
    if (args[0] === 'whoami') return WHO;
    if (args.includes('--plan')) return says.shift();
    if (args[0] === 'productions') return FIELDS;
    if (named) onLine(`Saving 2 graphics and the production "News" under operation ${OP}…`);
    return end;
  } });
  const result = await one.add((await one.plan(whole(more))).id, keep);
  return { result, kept };
}
/** Creator after a restart. */
const later = (say) => {
  const heard = [];
  const one = new Studio({ scratch: path.join(root, 'scratch'), answer: async (args, options) => { heard.push(args); return args[0] === 'whoami' ? say.who ?? WHO : say[args[0]]?.(args, options) ?? { ok: false, error: 'no' }; } });
  return { one, heard, saves: () => heard.filter(([command, ...rest]) => command === 'save' && !rest.includes('--plan')) };
};
const LANDED = { ok: true, receipt: { resources: [{ kind: 'production', id: 'p1', state: 'saved', link: 'https://studio/x' }] } };
const NOT_FOUND = { ok: false, reason: 'not-found', error: 'Nothing delivered' };

test('a lost answer that landed is found, and nothing is sent again', async () => {
  const { result, kept } = await lost();
  assert.deepEqual([result.unconfirmed, kept.operation, left().length], [true, OP, 1], 'the copy stays');
  // Another start clears what is left behind, but not this.
  fs.mkdirSync(path.join(root, 'scratch', 'studio-old'));
  const { one, heard, saves } = later({ status: () => LANDED });
  await one.clear([kept]);
  assert.equal(left().length, 1);
  const found = await one.settle(kept);
  assert.deepEqual([found.ok, found.about.production.id, found.about.equipment, found.about.sent.titles, found.leftToDo.length], [true, 'p1', true, ['Strap', 'Clock'], 1]);
  assert.deepEqual(Object.values(found.about.graphics).map(({ title }) => title), ['Strap', 'Clock'], 'so that another name is seen later');
  assert.deepEqual([heard.find(([command]) => command === 'status'), saves(), left()], [['status', OP], [], []]);
});

test('one that landed and was deleted before it was found is not said to be there', async () => {
  const { kept } = await lost();
  const resources = (production, graphic) => ({ ok: true, receipt: { resources: [{ kind: 'graphic', id: 'g1', state: graphic, link: 'x' }, { kind: 'production', id: 'p1', state: production, link: 'https://studio/x' }] } });
  for (const [status, id] of [[resources('missing', 'saved'), undefined], [resources('saved', 'missing'), 'p1']]) {
    const { one, saves } = later({ status: () => status });
    const found = await one.settle(kept);
    assert.deepEqual([found.ok, found.reason, found.unconfirmed, found.about?.production?.id, found.about?.library, saves()], [false, 'deleted', undefined, id, !id, []], 'its graphics can still be among the person’s own ones');
  }
});

test('one that did not land is sent once more, the very same, and only where the command knows it', async () => {
  const { kept } = await lost();
  put('strap/index.html', page('f0', 'f1'));
  const resent = later({ status: () => NOT_FOUND, save: (args) => (args.includes('--plan') ? PLANNED : { ok: true, production: { id: 'p1', name: 'News', url: 'https://studio/x' }, graphics: [{ id: 'g1', input: args[1], name: 'Strap' }], same: assert.equal(fs.readFileSync(path.join(args[1], 'index.html'), 'utf8'), page('f0')) }) });
  const again = structuredClone(kept);
  // A day later, with another command or another sign-in, the command would not know it: a person looks.
  for (const change of [{ at: new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString() }, { version: '0.0.1' }, { who: 'somebody else' }, { what: { ...kept.what, repeat: 'add' } }]) {
    const { one, saves } = later({ status: () => NOT_FOUND });
    assert.deepEqual(await one.settle({ ...again, ...change }), { ok: false, asks: true });
    assert.deepEqual([saves(), left().length], [[], 1]);
  }
  const result = await resent.one.settle(kept);
  assert.equal(result.ok, true);
  const [args] = resent.saves();
  assert.deepEqual([args.at(-2), args.includes('--again'), JSON.parse(JSON.stringify(result.about.sent.rundown.cues.length))], ['--rundown', false, 3]);
  assert.deepEqual(left(), []);
});

test('without a connection or a sign-in nothing is known, nothing is sent and the copy stays', async () => {
  const { kept } = await lost();
  for (const say of [{ status: () => ({ ok: false, reason: 'refused', error: 'fetch failed' }) }, { who: { ok: false, loggedIn: false } }]) {
    const { one, saves } = later(say);
    const result = await one.settle(kept);
    assert.deepEqual([result.unconfirmed, saves(), left().length], [true, [], 1]);
    assert.ok(result.error);
  }
});

test('when the command ended without an answer it may have been sent; when it said no, or never began, it was not', async () => {
  assert.equal((await lost({ named: false, end: { ok: false, lost: true, error: '' } })).result.unconfirmed, true);
  assert.equal((await lost({ end: { ok: false, error: 'fetch failed' } })).result.unconfirmed, true);
  assert.equal((await lost({ named: false, end: { ok: false, error: 'noacg.studio cannot be reached' } })).result.unconfirmed, undefined);
  assert.equal((await lost({ end: { ok: false, reason: 'refused', error: 'no room' } })).result.unconfirmed, undefined);
});

test('an update whose answer is lost is looked at again from its copy, and never sent by that', async () => {
  const actions = (...those) => ({ ok: true, plan: { production: { id: 'p1', name: 'News', isNew: false, url: 'https://studio/x' }, graphics: both('add').map((one, i) => ({ ...one, action: those[i] })), cues: [] } });
  const more = { repeat: 'update' };
  const { result, kept } = await lost({ more, plans: [actions('update', 'add'), actions('update', 'add')] });
  assert.deepEqual([result.unconfirmed, kept.operation], [true, undefined], 'several operations, so none is asked for');
  const half = later({ save: () => actions('update', 'keep'), productions: () => FIELDS });
  fs.cpSync(path.join(root, 'scratch'), path.join(root, 'second'), { recursive: true });
  const some = await half.one.settle(kept);
  assert.deepEqual([some.none, some.about.graphics.clock.title, some.about.sent.titles, half.saves()], [true, 'Clock', ['Clock'], []]);
  fs.cpSync(path.join(root, 'second'), path.join(root, 'scratch'), { recursive: true });
  const all = await later({ save: () => actions('keep', 'keep') }).one.settle({ ...kept, meant: [{ graphic: 'Strap', text: 'It means more now.' }, { graphic: 'Else', text: 'Not this.' }] });
  assert.deepEqual([all.ok, all.none, all.notes], [true, undefined, ['It means more now.']]);
});

test('only a copy of Creator\'s own is ever removed', async () => {
  // Everything stays inside the folder of this test, also if the names were taken as they are.
  const other = path.join(root, 'someone', 'else');
  fs.mkdirSync(other, { recursive: true });
  const { one } = later({});
  for (const copy of ['../someone/else', 'someone/else', 'studio-a']) assert.throws(() => one.forget({ copy }), /cannot be read/, copy);
  assert.ok(fs.existsSync(other));
});

test('a person who saw it there is believed', async () => {
  const { kept } = await lost();
  const { one } = later({ productions: () => ({ ok: true, productions: [{ id: 'p1', name: 'News', url: 'https://studio/x' }, { id: 'p2', name: 'Else' }] }) });
  const found = await one.found(kept);
  assert.deepEqual([found.ok, found.about.production.id, left()], [true, 'p1', []]);
  const two = later({ productions: () => ({ ok: true, productions: [{ id: 'p1', name: 'News' }, { id: 'p2', name: 'News' }] }) });
  assert.deepEqual((await two.one.found(kept)).about.production, { id: undefined, name: 'News', url: undefined }, 'two with one name: which one is not guessed');
});

test('one that was added before and deleted there since is not said to be added', async () => {
  const gone = { ok: false, reason: 'deleted', error: 'The same delivery was saved earlier.', production: { id: 'p1', name: 'News', url: 'https://studio/x' }, graphics: [{ id: 'g1', input: 'x', name: 'Strap' }] };
  answers = [NEW, NEW, gone];
  const one = studio();
  const { error, ...told } = await one.add((await one.plan(what())).id);
  assert.deepEqual(told, { ok: false, reason: 'deleted' });
  assert.match(error, /deleted in NoaCG Studio since/);
  assert.deepEqual(left(), []);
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
  assert.deepEqual(rewritten({ cues: [one, LIGHT] }, 'Table', old, now).cues, [{ ...one, values: { f1: '95', f2: '87' } }, LIGHT]);
  assert.deepEqual(rewritten({ cues: [one, one] }, 'Table', old, now).cues, [one, one]);
});

test('typed values are sent in the cues, and what is remembered and shown is the running order of the file', async () => {
  await writeRundown(project, SHOW);
  const typed = { Clock: { f0: '3' } };
  answers = [PLANNED, PLANNED, DONE];
  const one = studio((asking) => { const next = answers.shift(); return typeof next === 'function' ? next(asking) : next; });
  const plan = await one.plan(whole({ typed }));
  assert.equal(plan.error, undefined);
  const { about } = await one.add(plan.id);
  assert.deepEqual(asked.at(-1).rundown, { ...SHOW, cues: [SHOW.cues[0], LIGHT, { ...SHOW.cues[2], values: { f0: '3' } }] });
  assert.deepEqual(about.sent.rundown.cues, SHOW.cues);
  // Without a running order the cues are made for it, and none of a graphic that is there is missed.
  fs.rmSync(path.join(project, RUNDOWN));
  const there = { ok: true, plan: { production: { id: 'p1', isNew: false, name: 'News' }, cuesLeftOut: 1, graphics: [{ name: 'Strap', poolName: 'Strap', action: 'keep' }, { name: 'Clock', poolName: 'Clock', action: 'add' }], cues: [{ graphic: 'Clock', label: 'Clock' }] } };
  answers = [there];
  assert.equal((await studio().plan({ ...what(), repeat: 'update', typed })).plan.cuesLeftOut, 0);
  assert.deepEqual(asked.at(-1).rundown.cues, [{ graphic: 'Strap', label: 'Strap' }, { graphic: 'Clock', label: 'Clock', values: { f0: '3' } }]);
});
