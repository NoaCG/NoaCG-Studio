// Where "Add to Studio" puts things: the choice of the person is a promise. A small model of NoaCG Studio and of
// its command answers here, so that what lands is looked at and not only what is asked.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { studioActions } from '../app/studio.mjs';
import { Studio } from '../src/studio.mjs';
import { inLibrary, inLibraryNow, lastOf, otherShape, rundownsOf, sameName, wentTo } from '../src/where.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'creator-where-'));
after(() => fs.rmSync(root, { recursive: true, force: true }));
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/;
const url = (id) => `https://studio/app#/production/${id}`;
const page = (title, text) => `<script>window.SPXGCTemplateDefinition = ${JSON.stringify({ description: title, DataFields: [{ field: 'f0', ftype: 'textfield', title: 'Name' }] })};</script>${text}`;
const titleIn = (html) => JSON.parse(/SPXGCTemplateDefinition = (.*?);<\/script>/.exec(html)[1]).description;

/** NoaCG Studio with several accounts, and the command with its memory of a day. */
function model() {
  const it = {
    account: 'anna', key: 'k1', may: true, most: 50, asked: [], lose: null, meanwhile: null,
    productions: [], library: [], operations: new Map(), journal: new Map(),
    mine: () => it.productions.filter((one) => one.account === it.account),
    make: (name, more = {}) => { const one = { id: randomUUID(), account: it.account, name, graphics: [], ...more }; it.productions.push(one); return one; },
  };
  const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
  // A key belongs to one account.
  const signIn = () => `${it.account} ${it.key}`;
  const look = (wanted) => {
    const found = it.mine().filter(({ id, name }) => id === wanted || sameName(name, wanted));
    if (found.length > 1) return { ok: false, reason: 'refused', error: `Not saved: ${found.length} of your productions are named "${wanted}" (${found.map(({ id }) => id).join(', ')}). Name the one to add to by its id. Nothing was saved.` };
    if (!found.length && UUID.test(wanted)) return { ok: false, reason: 'refused', error: `Not saved: No production of yours has the id ${wanted}. Nothing was saved.` };
    return { target: found[0] ?? null };
  };
  const planned = (target, wanted, graphics, repeat) => ({
    production: target ? { id: target.id, url: url(target.id), name: target.name, isNew: false, ...(target.published && { published: true }), ...(target.team && { team: true }) } : { name: wanted, isNew: true },
    graphics: graphics.map(({ title, text }) => {
      const there = target?.graphics.find((one) => one.name === title);
      const same = there?.text === text;
      return { name: title, poolName: title, action: !there || repeat === 'add' ? 'add' : repeat === 'update' ? (same ? 'keep' : 'update') : 'ask', ...(same && { same }), ...(there && repeat !== 'add' && { graphicId: there.id }) };
    }),
    cues: [],
  });
  const receipt = ({ production, graphics }) => ({ resources: [
    ...graphics.map((id) => ({ kind: 'graphic', id, state: it.library.some((one) => one.id === id) ? 'saved' : 'missing' })),
    ...(production ? [{ kind: 'production', id: production, state: it.productions.some(({ id }) => id === production) ? 'saved' : 'missing', link: url(production) }] : []),
  ] });
  it.answer = async ([command, ...args], { onLine } = {}) => {
    it.asked.push([command, ...args]);
    if (command === 'whoami') return it.account ? { ok: true, loggedIn: true, url: 'https://studio', key: { prefix: signIn() }, account: { id: it.account } } : { ok: false, loggedIn: false };
    if (command === 'logout') { const was = it.account; it.account = null; return { ok: true, revoked: it.may, forgotten: true, source: was ? 'file' : undefined }; }
    if (command === 'productions' && !args.length) return it.may ? { ok: true, productions: it.mine().toReversed().slice(0, it.most).map(({ id, name, team, published }) => ({ id, name, updatedAt: '2026-12-27T10:00:00Z', published: Boolean(published), onAir: ['Secret'], ...(team && { team }) })), ...(it.mine().length > it.most && { more: it.mine().length - it.most }) } : { ok: false, error: 'This key may not read your productions. Run `noacg login` again and allow reading your productions.' };
    if (command === 'productions') return { ok: true, production: { graphics: it.mine().find(({ id }) => id === args[0]).graphics.map(({ name }) => ({ name, fields: [{ id: 'f0', title: 'Name' }] })) } };
    if (command === 'status') { const known = it.operations.get(args[0]); return known?.key === signIn() ? { ok: true, receipt: receipt(known) } : { ok: false, reason: 'not-found' }; }
    const at = args.indexOf('--production');
    const [wanted, repeat] = [at < 0 ? null : args[at + 1], args.includes('--update') ? 'update' : args.includes('--again') ? 'add' : null];
    const graphics = args.filter((one) => one.startsWith(root)).map((input) => { const html = fs.readFileSync(path.join(input, 'index.html'), 'utf8'); return { input, title: titleIn(html), text: html.split('</script>')[1] }; });
    const { target, ...no } = wanted === null ? { target: null } : look(wanted);
    if (no.error) return no;
    const plan = wanted === null ? null : planned(target, wanted, graphics, repeat);
    const asks = plan?.graphics.some(({ action }) => action === 'ask');
    const print = hash([signIn(), wanted, repeat, graphics.map(({ title, text }) => [title, text])]);
    if (args.includes('--plan') || (asks && !it.journal.has(print))) return { ok: !asks, plan, ...(asks && { reason: 'already-there', error: 'It is there already.' }) };
    const operation = it.journal.get(print) ?? randomUUID();
    onLine?.(`Saving under operation ${operation}…`);
    it.journal.set(print, operation);
    const lose = it.lose;
    it.lose = null;
    if (lose === 'before') return { ok: false, lost: true, error: '' };
    const known = it.operations.get(operation);
    if (!known) {
      // Another device can be faster than the save that this plan was made for.
      const other = it.meanwhile?.();
      const into = target ?? other ?? (wanted === null ? null : it.make(wanted));
      const ids = graphics.map(({ title, text, input }) => {
        const action = plan?.graphics.find(({ name }) => name === title).action ?? 'add';
        if (action !== 'add') { const there = into.graphics.find(({ name }) => name === title); if (action === 'update') for (const one of [there, it.library.find(({ id }) => id === there.id)]) if (one) one.text = text; return { id: there.id, input, name: title, action }; }
        const id = randomUUID();
        it.library.push({ id, account: it.account, name: title, text });
        into?.graphics.push({ id, name: title, text });
        return { id, input, name: title, action };
      });
      it.operations.set(operation, { key: signIn(), production: into?.id, added: Boolean(target ?? other), graphics: ids.map(({ id }) => id), ids });
    }
    const { production, ids, added } = it.operations.get(operation);
    if (repeat === 'add' && lose !== 'after') it.journal.delete(print);
    if (lose === 'after') return { ok: false, lost: true, error: '' };
    const gone = receipt(it.operations.get(operation)).resources.some(({ state }) => state === 'missing');
    if (gone) { it.journal.delete(print); return { ok: false, reason: 'deleted', error: 'gone', receipt: receipt(it.operations.get(operation)), production: { id: production, name: wanted, url: url(production) } }; }
    const of = (action) => ids.filter((one) => one.action === action);
    // What was found again has the wanted name, also when that was an id.
    return { ok: true, replayed: Boolean(known), graphics: of('add'), updated: of('update'), kept: of('keep'), ...(production && { production: { id: production, name: known ? wanted : it.productions.find(({ id }) => id === production).name, url: url(production), ...(added && { added: true }) } }) };
  };
  return it;
}

let count = 0;
/** A project with two wide graphics and an upright one, and the window's side of the list. */
function creator(studio, more = {}) {
  const folder = path.join(root, `project-${count += 1}`);
  const scratch = path.join(root, `scratch-${count}`);
  const graphics = [{ name: 'strap', title: 'Strap', width: 1920, height: 1080 }, { name: 'clock', title: 'Clock', width: 1920, height: 1080 }, { name: 'phone', title: 'Phone', width: 1080, height: 1920 }];
  const state = { cannot: [], checks: {}, entries: [], steps: [], agents: [] };
  const bench = {
    project: { id: `p${count}`, name: 'Evening', folder, ...more }, graphics,
    graphic: (name) => ({ folder: path.join(folder, name) }), view: async () => state, marks: async () => ({}), keepChecks: async () => {},
    step: (_label, work) => work({ project: bench.project }), rememberFor: async (_id, change) => { Object.assign(bench.project, structuredClone(change)); },
    projects: { list: async () => [bench.project] },
  };
  const write = (name, text) => { fs.mkdirSync(path.join(folder, name), { recursive: true }); fs.writeFileSync(path.join(folder, name, 'index.html'), page(graphics.find((one) => one.name === name).title, text)); };
  for (const { name } of graphics) write(name, 'one');
  const start = () => studioActions({ bench, scratch, onChange() {}, open() {}, where: async () => null, command: async () => ({ ok: true, output: '' }), studio: new Studio({ scratch, answer: studio.answer, reach: async () => true }) }).actions;
  const one = {
    bench, state, write, folder, actions: start(),
    restart: () => { bench.project = JSON.parse(JSON.stringify(bench.project)); one.actions = start(); },
    names: (upright, library) => graphics.filter(({ width, height }) => library || height > width === upright).map(({ name }) => name),
    plan: (where, asks = {}, upright = false) => one.actions.plan({ graphics: one.names(upright, where.kind === 'library'), where, ...asks }),
    add: async (where, asks, upright) => { const told = await one.plan(where, asks, upright); assert.ok(told.id, JSON.stringify(told)); return one.actions.addtostudio(told.id); },
  };
  return one;
}
const NEW = (name) => ({ kind: 'new', name });
const THERE = ({ id }) => ({ kind: 'there', id });
const LIBRARY = { kind: 'library' };
const texts = (production) => production.graphics.map(({ name, text }) => `${name} ${text}`);

test('a typed name makes a new rundown only: one that is there is named, and goes by its id from then on', async () => {
  const studio = model();
  const news = studio.make('News', { published: true });
  const one = creator(studio);
  const told = await one.plan(NEW('  news '));
  assert.deepEqual([told.id, told.there], [null, { id: news.id, name: 'News', published: true }]);
  assert.equal((await one.add(THERE(news))).ok, true);
  assert.deepEqual([texts(news), studio.productions.length], [['Strap one', 'Clock one'], 1]);
  assert.deepEqual(one.actions.wentlast().last, { id: news.id, name: 'News', seen: 'News' });
  await assert.rejects(one.plan({ kind: 'there', id: randomUUID() }), /Choose the rundown again/, 'only one that Studio named');
});

test('two rundowns of one name: the person chooses one, and only that one gets something', async () => {
  const studio = model();
  const [, second] = [studio.make('News'), studio.make('NEWS', { team: 'Sports' })];
  const one = creator(studio);
  const { several, id } = await one.plan(NEW('News'));
  assert.deepEqual([id, several.name, several.rundowns.map(({ team }) => team)], [null, 'News', ['Sports', undefined]]);
  await one.add(THERE(second));
  assert.deepEqual(studio.productions.map(({ graphics }) => graphics.length), [0, 2]);
  // Not in the list, or without the right to see it: the page says to rename one.
  studio.may = false;
  assert.deepEqual((await creator(studio).plan(NEW('News'))).several.rundowns, []);
});

test('a chosen rundown that is gone is said to be gone, before the plan and before the press', async () => {
  const studio = model();
  const one = creator(studio);
  const gone = studio.make('Gone');
  await one.actions.rundowns(false);
  const { id } = await one.plan(THERE(gone));
  studio.productions = [];
  assert.equal((await one.actions.addtostudio(id)).again, true);
  const said = await one.plan(THERE(gone));
  assert.deepEqual([said.id, said.error], [null, 'This rundown was not found in your account. Choose another one, or make a new one.']);
  // Also when the list cannot be read, or shows only some of them.
  studio.may = false;
  assert.equal((await one.plan(THERE(gone))).error, said.error);
  [studio.may, studio.most] = [true, 1];
  studio.make('One'); studio.make('Two');
  assert.equal((await one.plan(THERE(gone))).error, said.error);
  assert.equal(studio.library.length, 0);
});

test('an old project knows only the name of its rundown', async () => {
  const studio = model();
  const one = creator(studio, { production: 'News', page: 'https://studio/x' });
  const { last } = one.actions.wentlast();
  assert.deepEqual(last, { id: null, name: 'News', seen: 'News' });
  const old = { kind: 'old', name: 'News' };
  assert.match((await one.plan(old)).error, /was not found/);
  assert.equal(studio.productions.length, 0);
  const news = studio.make('News');
  assert.equal((await one.add(old)).ok, true);
  assert.equal(one.actions.wentlast().last.id, news.id);
  // The list on the screen is older than that.
  news.name = 'Renamed';
  assert.equal((await one.plan(old, { repeat: 'add' })).plan.production.id, news.id);
});

test('the account is named, and what went to another one is not offered', async () => {
  const studio = model();
  const one = creator(studio);
  assert.equal((await one.add(NEW('News'))).ok, true);
  const mine = await one.actions.account();
  assert.deepEqual(mine, { signedIn: true, address: null, waits: null }, 'and not the mark');
  assert.equal(one.actions.wentlast(false).last.name, 'News');
  const { account } = studio;
  assert.deepEqual(await one.actions.signoutstudio(), { ok: true, confirmed: true });
  assert.deepEqual(await one.actions.account(), { signedIn: false });
  studio.account = 'somebody else';
  await one.actions.account();
  assert.equal(one.actions.wentlast(false).last, null);
  studio.account = account;
  await one.actions.account();
  assert.equal(one.actions.wentlast(false).last.name, 'News');
  // What an older Creator kept does not say whose it was.
  delete one.bench.project.added.account;
  studio.account = 'somebody else';
  await one.actions.account();
  assert.equal(one.actions.wentlast(false).last.name, 'News');
});

test('while an adding has no answer, in any project, the account stays', async () => {
  const studio = model();
  const one = creator(studio);
  studio.lose = 'after';
  assert.ok((await one.add(NEW('News'))).unconfirmed);
  const other = { id: 'other', name: 'Later', folder: one.folder };
  const { project } = one.bench;
  Object.assign(one.bench, { project: other, projects: { list: async () => [other, project] } });
  assert.equal((await one.actions.account()).waits, 'Evening');
  await assert.rejects(one.actions.signoutstudio(), /has not confirmed an adding from “Evening” yet/);
  await assert.rejects(one.actions.signinstudio(true), /“Evening”/);
  assert.ok(studio.account);
  assert.equal(studio.asked.some(([command]) => ['login', 'logout'].includes(command)), false);
  // The same person can always sign in again, and once it is known both are there.
  await one.actions.signinstudio();
  one.bench.project = project;
  assert.equal((await one.actions.settle()).ok, true);
  assert.equal((await one.actions.account()).waits, null);
  assert.equal((await one.actions.signoutstudio()).ok, true);
});

test('an adding gives up a sign-in that still waits in the browser', async () => {
  const studio = model();
  const one = creator(studio);
  const { answer } = studio;
  let gaveUp = false;
  studio.answer = (args, options) => (args[0] !== 'login' ? answer(args, options) : new Promise((resolve) => { const end = () => { gaveUp = true; resolve({ ok: false }); }; if (options.signal.aborted) end(); else options.signal.addEventListener('abort', end); }));
  one.restart();
  const signing = one.actions.signinstudio(true);
  assert.equal((await one.add(NEW('News'))).ok, true);
  assert.deepEqual([gaveUp, await signing], [true, { signedIn: false }]);
  assert.equal(studio.library.length, 2);
  // Pressed twice, the first one is given up.
  gaveUp = false;
  const [again, last] = [one.actions.signinstudio(true), one.actions.signinstudio(true)];
  assert.deepEqual([await again, gaveUp], [{ signedIn: false }, true]);
  await one.add(NEW('Late'));
  await last;
  // Signed out, and the page in the browser signs nobody in any more.
  gaveUp = false;
  const open = one.actions.signinstudio(true);
  await one.actions.signoutstudio();
  assert.deepEqual([await open, gaveUp], [{ signedIn: false }, true]);
});

test('an adding of another account says so, and the person can still look', async () => {
  const studio = model();
  const one = creator(studio);
  studio.lose = 'after';
  await one.add(NEW('News'));
  studio.account = 'somebody else';
  const { unconfirmed } = await one.actions.settle();
  assert.equal(unconfirmed.asks, true);
  assert.match(unconfirmed.error, /sent with another account/);
  assert.equal((await one.actions.looked(true)).ok, true);
});

test('the list of rundowns says nothing of the project, and nothing of what is on air', async () => {
  const studio = model();
  studio.make('Quiz', { team: 'Sports' });
  const one = creator(studio);
  await one.actions.account();
  one.actions.wentlast(false);
  const { rundowns, more } = await one.actions.rundowns(false);
  assert.deepEqual([rundowns.map(({ id: _, ...rest }) => rest), more], [[{ name: 'Quiz', team: 'Sports', updatedAt: '2026-12-27T10:00:00Z', published: false }], false]);
  assert.deepEqual(studio.asked, [['whoami'], ['productions']]);
  studio.may = false;
  assert.match((await one.actions.rundowns(false)).problem, /^This sign-in may not see your rundowns/);
  // The others still work.
  assert.equal((await one.add(NEW('News'))).ok, true);
  for (let i = 0; i < 60; i += 1) studio.make(`Show ${i}`);
  [studio.may, studio.most] = [true, 70];
  const all = await one.actions.rundowns(false);
  assert.deepEqual([all.rundowns.length, all.more, all.rundowns[0].name], [50, true, 'Show 59']);
});

test('wide and upright graphics never share a rundown, whatever it is called by then', async () => {
  const studio = model();
  const one = creator(studio);
  await one.add(NEW('News'));
  await one.add(NEW('Late'));
  const [news, late] = studio.productions;
  await one.add(NEW('Phones'), {}, true);
  news.name = 'Renamed';
  const { rundowns } = await one.actions.rundowns(true);
  assert.deepEqual(rundowns.map(({ name, taken }) => [name, taken]), [['Phones', undefined], ['Late', true], ['Renamed', true]]);
  for (const where of [THERE(news), THERE(late), NEW('renamed')]) assert.match((await one.plan(where, {}, true)).error, /holds the wide graphics/, JSON.stringify(where));
  assert.ok((await one.plan(NEW('News'), {}, true)).id, 'its old name is free');
  assert.deepEqual([news, late].map(texts), [['Strap one', 'Clock one'], ['Strap one', 'Clock one']]);
});

test('from one rundown to another and back, the project still knows what the first one has', async () => {
  const studio = model();
  const one = creator(studio);
  await one.add(NEW('A'));
  await one.add(NEW('B'));
  const [a, b] = studio.productions;
  one.restart();
  one.bench.graphics[0].title = 'Name strap';
  one.write('strap', 'two');
  const told = await one.plan(THERE(a), { repeat: 'add' });
  assert.deepEqual(told.renamed, [{ name: 'strap', title: 'Name strap', before: 'Strap' }]);
  await one.actions.addtostudio(told.id);
  assert.deepEqual([one.actions.wentlast().last.id, rundownsOf(one.bench.project).map(({ id }) => id)], [a.id, [a.id, b.id]]);
  // An older Creator writes only the last one of a shape.
  delete one.bench.project.rundowns;
  assert.deepEqual(rundownsOf(one.bench.project).map(({ id }) => id), [a.id]);
});

test('only the graphics go to the person’s own ones: no rundown, and nothing that went before', async () => {
  const studio = model();
  const one = creator(studio);
  fs.writeFileSync(path.join(one.folder, 'rundown.json'), '{ not a running order');
  const first = await one.plan(LIBRARY);
  assert.deepEqual(first.library.map(({ title, state, goes }) => [title, state, goes]), [['Strap', 'new', true], ['Clock', 'new', true], ['Phone', 'new', true]]);
  assert.deepEqual(await one.actions.addtostudio(first.id).then(({ ok, message }) => [ok, message]), [true, 'Added to your graphics in NoaCG Studio.']);
  assert.deepEqual([studio.productions, studio.library.length, one.actions.wentlast().last], [[], 3, null]);
  const args = studio.asked.findLast(([command]) => command === 'save');
  assert.ok(!args.includes('--production') && !args.includes('--rundown'));
  fs.rmSync(path.join(one.folder, 'rundown.json'));

  const second = await one.plan(LIBRARY);
  assert.deepEqual([second.id, second.library.map(({ state, goes }) => [state, goes])], [null, [['there', false], ['there', false], ['there', false]]]);
  one.write('strap', 'two');
  one.bench.graphics[0].title = 'Name strap';
  const third = await one.plan(LIBRARY);
  assert.deepEqual(third.library[0], { name: 'strap', title: 'Name strap', state: 'changed', before: 'Strap', goes: true });
  await one.actions.addtostudio(third.id);
  assert.deepEqual(studio.library.slice(3).map(({ text }) => text), ['two']);
  // Undo to the first version, which is there too.
  one.bench.graphics[0].title = 'Strap';
  one.write('strap', 'one');
  assert.equal((await one.plan(LIBRARY)).library[0].state, 'there');
  // Again, because the person wants it.
  await one.add(LIBRARY, { repeat: 'add' });
  assert.equal(studio.library.length, 7);
});

test('an update takes the place of a version, also after a lost answer, and other copies stay known', async () => {
  for (const lost of [null, 'found']) {
    const studio = model();
    const one = creator(studio);
    const told = await one.plan(NEW('News'));
    if (lost) studio.lose = 'after';
    await one.actions.addtostudio(told.id);
    // Another key of the same person cannot ask for it, so nobody knows the ids.
    if (lost) { studio.key = 'k2'; await one.actions.settle(); await one.actions.looked(true); }
    const news = THERE(studio.productions[0]);
    const state = async () => (await one.plan(LIBRARY)).library[0].state;
    await one.actions.rundowns(false);
    one.write('strap', 'two');
    await one.add(news, { repeat: 'update' });
    assert.equal(await state(), 'there');
    one.write('strap', 'one');
    assert.equal(await state(), 'changed', 'the update took its place');
    await one.add(LIBRARY);
    one.write('strap', 'three');
    await one.add(news, { repeat: 'update' });
    one.write('strap', 'one');
    assert.equal(await state(), 'there', 'that one is another graphic');
    one.write('strap', 'two');
    assert.equal(await state(), 'changed');
  }
});

test('a graphic that is known by its id counts until that id has another version', () => {
  const [v1, v2] = ['v1', 'v2'].map((version) => ({ name: 'strap', title: 'Strap', version }));
  const went = (project, to, graphics, updates) => ({ ...project, ...wentTo(project, false, { id: to, name: to }, graphics, '2026-12-28T10:00:00Z'), ...inLibraryNow(project, 'anna', graphics, '2026-12-28T10:00:00Z', updates) });
  const state = (project, one) => inLibrary(project, 'anna', [one])[0].state;
  // It lies in two rundowns, and is updated in the second one. Then the same goes once more, and the answer is lost.
  const both = went(went({}, 'a', { strap: { id: 'g1', ...v1 } }), 'b', { strap: { id: 'g1', ...v2 } }, ['strap']);
  assert.deepEqual([state(both, v1), state(both, v2)], ['changed', 'there']);
  assert.equal(state(went(both, 'c', { strap: v2 }), v1), 'changed');
  // Its folder had another name when it was updated.
  const renamed = went(went({}, 'a', { strap: { id: 'g1', ...v1 } }), 'a', { band: { id: 'g1', ...v2 } }, ['band']);
  assert.notEqual(state(renamed, v1), 'there');
});

test('what went with a rundown is among the person’s graphics, but only of the account that got it', async () => {
  const studio = model();
  const one = creator(studio);
  await one.add(NEW('News'));
  const now = await one.plan(LIBRARY);
  assert.deepEqual(now.library.map(({ state }) => state), ['there', 'there', 'new']);
  // Somebody else signs in between the look and the press.
  studio.account = 'bo';
  assert.equal((await one.actions.addtostudio(now.id)).again, true);
  assert.equal(studio.library.length, 2);
  assert.deepEqual((await one.plan(LIBRARY)).library.map(({ state }) => state), ['new', 'new', 'new']);
  // A new sign-in of the same person changes nothing.
  [studio.account, studio.key] = ['anna', 'k2'];
  assert.deepEqual((await one.plan(LIBRARY)).library.map(({ state }) => state), ['there', 'there', 'new']);
  // Nobody signed in: that is said, and nothing can be added.
  studio.account = null;
  assert.match((await one.plan(LIBRARY)).error, /could not be asked/);
});

test('what cannot go is held back from the person’s own graphics too, and nothing else is', async () => {
  const one = creator(model());
  Object.assign(one.state, { cannot: [{ name: 'broken', why: 'x' }], checks: { phone: 'fault', clock: 'owed' }, show: { tiles: [{ title: 'Strap', name: 'strap', state: 'bare' }] } });
  const { held } = await one.plan(LIBRARY);
  assert.deepEqual(held.list, [{ title: 'broken', why: 'broken' }, { title: 'Phone', why: 'fault' }]);
  assert.deepEqual((await one.plan(LIBRARY, { without: held.key })).library.map(({ title }) => title), ['Strap', 'Clock']);
  // Two of one title are two, also when both cannot go.
  one.bench.graphics.find(({ name }) => name === 'phone').title = 'Strap';
  one.state.checks.strap = 'fault';
  const both = (await one.plan(LIBRARY)).held;
  assert.equal(both.list.length, 3);
  assert.deepEqual((await one.plan(LIBRARY, { without: both.key })).library.map(({ title }) => title), ['Clock']);
});

test('an answer about the person’s own graphics that was lost is found again, or a person looks', async () => {
  const lost = async (lose, more) => {
    const studio = model();
    const one = creator(studio);
    const told = await one.plan(LIBRARY);
    studio.lose = lose;
    assert.deepEqual((await one.actions.addtostudio(told.id)).unconfirmed.library, true);
    await more?.(studio, one);
    one.restart();
    assert.deepEqual([one.actions.wentlast().unconfirmed.library, one.actions.wentlast().unconfirmed.production], [true, undefined]);
    return { studio, one };
  };
  // It landed, and Creator was closed. Two days later it is known without another copy.
  const late = (_, { bench }) => { bench.project.pending.at = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString(); };
  const found = await lost('after', late);
  assert.equal((await found.one.actions.settle()).ok, true);
  assert.deepEqual([found.studio.library.length, found.one.bench.project.pending, found.one.actions.wentlast().last], [3, null, null]);
  assert.equal((await found.one.plan(LIBRARY)).id, null);
  // It never came: it is sent once more.
  const again = await lost('before');
  assert.equal((await again.one.actions.settle()).ok, true);
  assert.equal(again.studio.library.length, 3);
  // A new sign-in does not know it, and it never came but is old: only the person can look.
  for (const [lose, more, there] of [['after', (studio) => { studio.key = 'k2'; }, true], ['before', late, false]]) {
    const { studio, one } = await lost(lose, more);
    assert.equal((await one.actions.settle()).unconfirmed.asks, true);
    assert.equal(studio.library.length, there ? 3 : 0);
    await one.actions.looked(there);
    assert.equal((await one.plan(LIBRARY)).id === null, there);
    assert.equal(studio.productions.length, 0);
  }
  // It came, and was deleted in Studio since.
  const gone = await lost('after', (studio) => { studio.library = []; });
  assert.match((await gone.one.actions.settle()).error, /deleted in NoaCG Studio/);
  assert.equal((await gone.one.plan(LIBRARY)).library[0].state, 'new');
});

test('a rundown that another device made in the last moment is named as it is', async () => {
  const studio = model();
  const one = creator(studio);
  const { id } = await one.plan(NEW('News'));
  studio.meanwhile = () => studio.make('News');
  const told = await one.actions.addtostudio(id);
  assert.deepEqual([told.ok, told.notes], [true, ['“News” was made in the meantime, and they went into it.']]);
  // An answer that is found again has the id in the place of the name.
  studio.meanwhile = null;
  const [news] = studio.productions;
  const next = await one.plan(THERE(news), { repeat: 'add' });
  studio.lose = 'after';
  await one.actions.addtostudio(next.id);
  const settled = await one.actions.settle();
  assert.deepEqual([settled.unconfirmed?.production ?? settled.production, one.actions.wentlast().last.name], ['News', 'News']);
});

test('what an older Creator kept is read as it was', () => {
  const added = { id: 'p1', at: '2026-12-20T10:00:00Z', graphics: { strap: { id: 'g1', title: 'Strap', version: 'v1' } } };
  const project = { production: 'News', page: 'x', added, upright: { production: 'Phones' } };
  assert.deepEqual(rundownsOf(project).map(({ id, name, upright }) => [id, name, upright]), [['p1', 'News', false], [null, 'Phones', true]]);
  assert.deepEqual([rundownsOf({}), rundownsOf(null), lastOf({}, false)], [[], [], null]);
  assert.equal(otherShape(project, false, { id: 'p9', name: ' PHONES ' }).name, 'Phones');
  assert.equal(otherShape(project, true, { id: 'p9', name: 'News' }), null, 'it is known by its id');
  const strap = { name: 'strap', title: 'Strap', version: 'v1' };
  assert.deepEqual(inLibrary(project, 'anna', [strap])[0], { ...strap, state: 'there', at: added.at });
  assert.equal(inLibrary(project, null, [strap])[0].state, 'new', 'nobody knows whose graphics these are');
  const kept = { ...project, ...wentTo(project, false, { id: 'p2', name: 'Late', url: 'y' }, { strap: { id: 'g2', title: 'Strap', version: 'v2' } }, '2026-12-27T10:00:00Z'), ...inLibraryNow(project, 'bo', { strap: { id: 'g2', title: 'Strap', version: 'v2' } }, '2026-12-27T10:00:00Z') };
  assert.deepEqual(rundownsOf(kept).map(({ id }) => id), ['p2', null, 'p1']);
  assert.equal(inLibrary(kept, 'anna', [{ ...strap, version: 'v2' }])[0].state, 'changed', 'that one went to somebody else');
});

test('what a person said is there never leaves the name of one rundown with the id of another', async () => {
  // News was added, then a new one whose answer was lost, and a new sign-in does not know it.
  const lost = async (after) => {
    const studio = model();
    const one = creator(studio);
    await one.add(NEW('News'));
    const [news] = studio.productions;
    const told = await one.plan(NEW('Late'));
    studio.lose = 'after';
    assert.ok((await one.actions.addtostudio(told.id)).unconfirmed);
    studio.key = 'k2';
    after(studio);
    assert.equal((await one.actions.settle()).unconfirmed.asks, true);
    assert.equal((await one.actions.looked(true)).ok, true);
    return { studio, one, news };
  };
  for (const after of [(studio) => { studio.may = false; }, (studio) => { studio.make('Late'); }]) {
    const { studio, one, news } = await lost(after);
    const { last } = one.actions.wentlast(false);
    assert.deepEqual([last.id, last.name], [null, 'Late']);
    // The shape of it is known by its name, and News is still known by its id.
    assert.match((await one.plan({ kind: 'new', name: 'late' }, {}, true)).error, /holds the wide graphics/);
    assert.ok(rundownsOf(one.bench.project).some(({ id, name }) => id === news.id && name === 'News'));
    studio.may = true;
    const plan = await one.plan({ kind: 'old', name: 'Late' });
    assert.notEqual(plan.plan?.production.id, news.id);
  }
});

test('“Check again” makes no rundown of a name that somebody took in the meantime', async () => {
  for (const more of [{}, { published: true }, { twice: true }]) {
    const studio = model();
    const one = creator(studio);
    const told = await one.plan(NEW('Evening'));
    studio.lose = 'before';
    assert.ok((await one.actions.addtostudio(told.id)).unconfirmed);
    studio.make('Evening', more);
    if (more.twice) studio.make('Evening');
    const result = await one.actions.settle();
    assert.deepEqual([result.ok, result.none, one.bench.project.pending], [false, true, null]);
    assert.deepEqual([studio.library.length, studio.productions.flatMap(({ graphics }) => graphics)], [0, []]);
    // The new look says it before anything goes.
    const next = await one.plan(NEW('Evening'));
    assert.ok(more.twice ? next.several : next.there);
  }
});

test('“Added” is said only when something came: what the command finds again is sent as one more', async () => {
  // The very same as a new rundown, after the first one got another name in Studio.
  const studio = model();
  const one = creator(studio);
  await one.add(NEW('News'));
  studio.productions[0].name = 'Old news';
  const told = await one.add(NEW('News'));
  assert.deepEqual([told.ok, studio.productions.map(({ name, graphics }) => [name, graphics.length])], [true, [['Old news', 2], ['News', 2]]]);
  assert.equal(one.actions.wentlast(false).last.id, studio.productions[1].id);
  // Taken out of a rundown in Studio, and added to it once more.
  const [, news] = studio.productions;
  await one.actions.rundowns(false);
  news.graphics = [];
  await one.add(THERE(news));
  news.graphics = [];
  await one.add(THERE(news));
  assert.equal(news.graphics.length, 2);
  // “Add again” whose answer was lost and found, and then once more.
  await one.add(LIBRARY);
  const before = studio.library.length;
  studio.lose = 'after';
  const again = await one.plan(LIBRARY, { repeat: 'add' });
  assert.ok((await one.actions.addtostudio(again.id)).unconfirmed);
  studio.lose = null;
  assert.equal((await one.actions.settle()).ok, true);
  assert.equal(studio.library.length, before + 3);
  await one.add(LIBRARY, { repeat: 'add' });
  assert.equal(studio.library.length, before + 6);
});

test('an old project with a name that two rundowns have asks which one, without an id', async () => {
  const studio = model();
  const one = creator(studio, { production: 'News', page: 'https://studio/x' });
  const [, second] = [studio.make('News'), studio.make('News', { team: 'Sports' })];
  const { several, error } = await one.plan({ kind: 'old', name: 'News' });
  assert.deepEqual([several.name, several.rundowns.length, error], ['News', 2, undefined]);
  await one.add(THERE(second));
  assert.deepEqual(studio.productions.map(({ graphics }) => graphics.length), [0, 2]);
});

test('a plan belongs to the account that it was made with', async () => {
  const studio = model();
  const one = creator(studio);
  const { id } = await one.plan(NEW('News'));
  studio.account = 'bo';
  assert.equal((await one.actions.addtostudio(id)).again, true);
  const next = await one.plan(NEW('News'));
  studio.account = null;
  assert.match((await one.actions.addtostudio(next.id)).error, /could not be asked/);
  assert.deepEqual([studio.productions, studio.library], [[], []]);
});

test('an adding that is still under way is not said to be lost', async () => {
  const studio = model();
  const { answer } = studio;
  studio.answer = async (...asked) => { await new Promise((resolve) => { setTimeout(resolve, 5); }); return answer(...asked); };
  const one = creator(studio);
  const { id } = await one.plan(NEW('News'));
  const adding = one.actions.addtostudio(id);
  while (!one.bench.project.pending) await new Promise((resolve) => { setTimeout(resolve, 1); });
  const { unconfirmed, last } = await one.actions.wentlast(false);
  assert.deepEqual([unconfirmed, last.name, (await adding).ok], [undefined, 'News', true]);
});

test('graphics that the person saw there are known, also when nobody can say in which rundown', async () => {
  const studio = model();
  const one = creator(studio);
  const { id } = await one.plan(NEW('News'));
  studio.lose = 'after';
  await one.actions.addtostudio(id);
  // Another key of the same person cannot ask for it, and the name does not tell the two apart.
  studio.key = 'k2';
  studio.make('News');
  assert.equal((await one.actions.settle()).unconfirmed.asks, true);
  assert.equal((await one.actions.looked(true)).ok, true);
  assert.deepEqual((await one.plan(LIBRARY)).library.map(({ title, state }) => [title, state]), [['Strap', 'there'], ['Clock', 'there'], ['Phone', 'new']]);
});

test('what a person saw by mistake lands once when they add it again', async () => {
  for (const where of [LIBRARY, 'rundown']) {
    const studio = model();
    const one = creator(studio);
    const to = where === LIBRARY ? where : THERE(studio.make('News'));
    if (where !== LIBRARY) await one.actions.rundowns(false);
    await one.add(to);
    const before = studio.library.length;
    const { id } = await one.plan(to, { repeat: 'add' });
    studio.lose = 'before';
    await one.actions.addtostudio(id);
    assert.equal((await one.actions.settle()).unconfirmed.asks, true);
    // The copies of before are taken for the new ones.
    await one.actions.looked(true);
    assert.equal(studio.library.length, before);
    assert.equal((await one.add(to, { repeat: 'add' })).ok, true);
    assert.equal(studio.library.length, 2 * before);
  }
});

test('a rundown that was chosen keeps its id when only the person saw that it got them', async () => {
  const studio = model();
  const [first] = [studio.make('Morning'), studio.make('Morning')];
  const one = creator(studio);
  await one.actions.rundowns(false);
  const { id } = await one.plan(THERE(first));
  studio.lose = 'after';
  await one.actions.addtostudio(id);
  [studio.key, studio.may] = ['k2', false];
  assert.equal((await one.actions.settle()).unconfirmed.asks, true);
  await one.actions.looked(true);
  assert.equal(one.actions.wentlast().last.id, first.id);
  first.name = 'Midday';
  assert.match((await one.plan(THERE(first), {}, true)).error, /holds the wide graphics/);
});

test('a rundown of which only the name is known stays known when others follow', async () => {
  const studio = model();
  const news = studio.make('News');
  const one = creator(studio, { production: 'News', page: 'https://studio/x' });
  await one.add(NEW('Late'));
  await one.add(NEW('Quiz'));
  await one.actions.rundowns(true);
  assert.match((await one.plan(THERE(news), {}, true)).error, /holds the wide graphics/);
  // Once it has its id, a name says nothing any more.
  await one.add(THERE(news));
  news.name = 'Evening';
  const other = studio.make('News');
  await one.actions.rundowns(true);
  assert.equal((await one.add(THERE(other), {}, true)).ok, true);
  assert.match((await one.plan(THERE(news), {}, true)).error, /holds the wide graphics/);
});

test('the project’s own upright rundown is not refused for the old name of its wide one', async () => {
  const studio = model();
  const news = studio.make('News');
  const one = creator(studio, { production: 'News', page: 'https://studio/x' });
  await one.add(NEW('Phones'), {}, true);
  const phones = studio.productions.find(({ name }) => name === 'Phones');
  [news.name, phones.name] = ['Old', 'News'];
  one.write('phone', 'two');
  await one.actions.rundowns(true);
  assert.equal((await one.add(THERE(phones), { repeat: 'update' }, true)).ok, true);
  assert.deepEqual(texts(phones), ['Phone two']);
});

test('what a person saw in one account is not looked for in another one', async () => {
  const studio = model();
  const one = creator(studio);
  const { id } = await one.plan(NEW('News'));
  studio.lose = 'after';
  await one.actions.addtostudio(id);
  const [mine] = studio.productions;
  [studio.account, studio.key] = ['bo', 'k2'];
  studio.make('News');
  assert.equal((await one.actions.settle()).unconfirmed.asks, true);
  await one.actions.looked(true);
  assert.deepEqual(one.actions.wentlast().last, { id: null, name: 'News', seen: 'News' });
  studio.account = 'anna';
  await one.actions.rundowns(true);
  assert.match((await one.plan(THERE(mine), {}, true)).error, /holds the wide graphics/);
});

test('hidden characters in a name from Studio are seen in the plan too', async () => {
  const studio = model();
  const one = creator(studio);
  const odd = studio.make('Ne\u202Ews');
  await one.actions.rundowns(false);
  assert.doesNotMatch((await one.plan(THERE(odd))).plan.production.name, /\u202E/);
});

async function walk(seed, seenKinds) {
  const random = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n; };
  const pick = (all) => all[random(all.length)];
  const idFree = (told, at = '') => { for (const [key, value] of Object.entries(told ?? {})) { if (typeof value === 'object') idFree(value, `${at}.${key}`); else if (!['id', 'url', 'graphicId'].includes(key)) assert.doesNotMatch(String(value), UUID, `${at}.${key}`); } return told; };
  for (let run = 0; run < 20; run += 1) {
    const studio = model();
    // Every third project comes from a Creator that kept only a name.
    const one = creator(studio, run % 3 === 0 ? { production: 'News', page: 'https://studio/x' } : {});
    const shapes = new Map(); // what each rundown got, by its id
    const onlyNamed = new Set(); // those that the project can know by their names alone
    const forgets = (id) => { if (!one.bench.project.rundowns?.[id]) shapes.delete(id); }; // what goes by its id is known for good
    // Once another one of the same name and shape has its id, the name is taken for that one.
    const nameGoesTo = (id) => {
      const { name } = studio.productions.find((now) => now.id === id) ?? {};
      for (const other of studio.productions) if (name && other.id !== id && onlyNamed.has(other.id) && sameName(other.name, name) && shapes.get(other.id) === shapes.get(id)) forgets(other.id);
    };
    let version = 0;
    // The answer to an update was lost, and its rundown is gone: nobody can tell any more which version is there.
    let unsure = false;
    const settle = async () => {
      const { unconfirmed } = one.actions.wentlast();
      if (!unconfirmed) return;
      if (random(3) === 0) studio.make(pending.name ?? 'Other');
      const before = structuredClone(studio.productions.map(({ id, graphics }) => [id, graphics.length]));
      const told = idFree(await one.actions.settle());
      // What was to be a new one never goes into one that somebody made meanwhile.
      if (pending.isNew) for (const [id, count] of before) if (!pending.known.includes(id) && id !== pending.into()) assert.equal(studio.productions.find((now) => now.id === id).graphics.length, count, 'into another one');
      if (told.reason === 'deleted' && pending.update && pending.landed()) unsure = true;
      seenKinds.add(told.unconfirmed?.asks ? 'asks' : told.ok ? 'found' : 'none');
      if (told.unconfirmed?.asks) {
        assert.deepEqual(studio.productions.map(({ id, graphics }) => [id, graphics.length]), before, 'nothing is sent while nobody knows');
        idFree(await one.actions.looked(pending.landed()));
        // With another name in Studio nobody can say which one it is. By its name it stays known.
        const into = studio.productions.find(({ id }) => id === pending.into());
        if (into && pending.isNew) { if (sameName(into.name, pending.name)) onlyNamed.add(into.id); else forgets(into.id); }
      }
    };
    let pending = null;
    for (let step = 0; step < 16; step += 1) {
      const upright = random(4) === 0;
      const does = random(12);
      if (does === 0) { one.restart(); continue; }
      if (does === 1) { one.write(pick(['strap', 'clock', 'phone']), `v${version += 1}`); continue; }
      if (does === 2 && studio.productions.length) { const one = pick(studio.productions); one.name = pick(['News', 'Late', 'Quiz']); if (onlyNamed.has(one.id)) forgets(one.id); continue; }
      if (does === 3) { studio.make(pick(['News', 'Quiz', 'Other'])); continue; }
      if (does === 4 && studio.productions.length) { studio.productions.splice(random(studio.productions.length), 1); continue; }
      if (does === 5) { studio.key = pick(['k1', 'k2']); studio.account = pick(['anna', 'anna', 'bo']); one.actions.signinstudio(); continue; }
      await settle();
      const { rundowns } = idFree(await one.actions.rundowns(upright));
      const { last } = one.actions.wentlast(upright);
      const where = pick([NEW(pick(['News', 'Late', 'Fresh', 'News '])), LIBRARY, ...(last ? [last.id ? THERE(last) : { kind: 'old', name: last.name }] : []), ...(rundowns.length ? [THERE(pick(rundowns))] : [])]);
      let told = idFree(await one.plan(where, {}, upright));
      if (told.there) { assert.equal(where.kind, 'new'); told = idFree(await one.plan(THERE(told.there), {}, upright)); where.kind = 'there'; where.id = told.plan?.production.id; }
      if (told.several) { assert.notEqual(where.kind, 'there'); continue; }
      if (where.kind === 'old' && told.plan && !told.plan.production.isNew) { where.kind = 'there'; where.id = told.plan.production.id; }
      let repeat = null;
      // What is said to be there is there, in this very version.
      for (const { name, title, state } of told.library ?? []) if (state === 'there' && !unsure) assert.ok(studio.library.some((other) => other.account === studio.account && other.name === title && other.text === fs.readFileSync(path.join(one.folder, name, 'index.html'), 'utf8').split('</script>')[1]), 'it is not there');
      if (told.ask || (told.library && !told.id && random(2))) { repeat = told.library ? 'add' : pick(['add', 'update']); told = idFree(await one.plan(where, { repeat }, upright)); }
      // There is no button when all of it is there.
      if (!told.id || told.plan?.graphics.every(({ action }) => action === 'keep')) continue;
      const { account } = studio;
      if (random(8) === 0) studio.account = pick(['anna', 'bo']);
      if (random(6) === 0) one.write(pick(one.names(upright)), `v${version += 1}`);
      const before = { productions: structuredClone(studio.productions), library: studio.library.length, went: structuredClone(studio.library) };
      studio.lose = pick([null, null, 'before', 'after']);
      const operations = studio.operations.size;
      const result = idFree(await one.actions.addtostudio(told.id));
      studio.lose = null;
      const landed = studio.operations.size > operations;
      const [made] = studio.productions.filter(({ id }) => !before.productions.some((was) => was.id === id));
      pending = { landed: () => landed, update: repeat === 'update', isNew: Boolean(told.plan?.production.isNew), name: told.plan?.production.name, known: before.productions.map(({ id }) => id), into: () => made?.id };
      if (account !== studio.account) assert.ok(!result.ok && !landed, 'another account');
      seenKinds.add(`${where.kind} ${repeat ?? ''} ${result.ok ? 'ok' : result.unconfirmed ? 'lost' : result.again ? 'again' : 'no'}`);
      // Where it landed. Nobody hears “Added” when nothing came.
      const changed = studio.productions.filter((now) => { const was = before.productions.find(({ id }) => id === now.id); return !was || JSON.stringify(was.graphics) !== JSON.stringify(now.graphics); });
      if (result.ok) assert.ok(changed.length > 0 || studio.library.length > before.library, 'nothing came');
      if (where.kind === 'library') {
        assert.deepEqual(changed, []);
        const came = studio.library.slice(before.library);
        if (came.length) assert.deepEqual(came.map(({ name }) => name), told.library.filter(({ goes }) => goes).map(({ title }) => title));
        if (!repeat && !unsure) for (const { name, text } of came) assert.ok(!before.went.some((other) => other.account === account && other.name === name && other.text === text), 'twice');
      } else {
        assert.ok(changed.length <= 1);
        for (const now of changed) {
          if (where.kind !== 'there') { assert.ok(!before.productions.some(({ id }) => id === now.id)); assert.equal(now.name, where.name.trim()); } else assert.equal(now.id, where.id);
          const had = shapes.get(now.id);
          assert.ok(had === undefined || had === upright, 'a rundown has one shape');
          shapes.set(now.id, upright);
          nameGoesTo(now.id);
          // Nothing comes a second time unless the person said so.
          const was = before.productions.find(({ id }) => id === now.id)?.graphics ?? [];
          if (repeat !== 'add') assert.ok(now.graphics.slice(was.length).every(({ name }) => !was.some((other) => other.name === name)), 'twice');
        }
      }
    }
    await settle();
  }
}
test('whatever a person, another device and the connection do, everything lands where the screen said, once', async () => {
  const seenKinds = new Set();
  // Each of these found something once.
  for (const seed of [1, 7, 12]) await walk(seed, seenKinds);
  // The walk went through what it is for.
  for (const kind of ['new  ok', 'new  lost', 'there add ok', 'there update ok', 'library  ok', 'library add ok', 'library  lost', 'found', 'asks']) assert.ok(seenKinds.has(kind), `${kind} of ${[...seenKinds].join(', ')}`);
});
