// What a person brings to a project, through the workbench: every change is one step of undo.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import JSZip from 'jszip';
import { readTable, readTables, toCsv, xlsxFile } from '../src/tables.mjs';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { setValues } from '../src/handedit.mjs';
import { AgentSession } from '../src/session.mjs';
import { layersFor, marked } from '../src/layers.mjs';
import { fault, readRundown, writeRundown, stillOld } from '../src/show.mjs';
import { KITS, PACKS } from '../src/starts.mjs';
import { Workbench } from '../src/workbench.mjs';
import { until } from './until.mjs';
import { workbook } from './workbook.mjs';

const PAGE = `<html><head><script id="spx-template-definition">window.SPXGCTemplateDefinition = {"DataFields":[{"field":"f0","ftype":"textfield","title":"Name","value":"Maya"},{"field":"f1","ftype":"textfield","title":"Role","value":"Host"}]};</script></head><body><b id="f0">Maya</b><i id="f1">Host</i></body></html>`;
const agent = { id: 'stand-in', name: 'Stand-in', mode: 'default', adapter: 'stand-in' };
let root; let project; let bench; let broken; let requests;

beforeEach(async () => {
  root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'creator-own-')));
  project = path.join(root, 'documents', 'News');
  broken = false;
  requests = [];
  bench = new Workbench({
    data: path.join(root, 'data'), documents: path.join(root, 'documents'), home: root, agents: [agent], checkAfter: 10, onChange: () => {},
    look: async () => ({ version: '1', problem: null, help: '' }),
    validate: async () => ({ ok: true, output: '' }),
    addTypeface: async () => {},
    stage: () => ({ graphics: [], async follow(names) { this.graphics = names.map((name) => ({ name, title: name, entry: 'index.html' })); }, async close() {} }),
    connect: (start) => (broken ? Promise.reject(new Error('It does not start')) : AgentSession.start({
      ...start, mcpServers: [], stopLimit: 500,
      start: { file: process.execPath, args: [fileURLToPath(new URL('stand-in.mjs', import.meta.url))], options: {} },
      env: { ...process.env, STAND_IN_MEMORY: path.join(root, 'memory.json') },
    })),
    own: {
      old: path.join(root, 'old'),
      request: async (url) => { if (String(url).startsWith(`${PACKS}/`)) return requests[0] === 'offline' ? new Response('', { status: 503 }) : new Response(fs.readFileSync(new URL(`../../public/packs/${url.slice(PACKS.length + 1)}`, import.meta.url))); const body = requests.shift(); if (!body) throw new Error('offline'); return new Response(body, { headers: { 'content-type': 'text/csv', 'content-disposition': 'attachment; filename*=UTF-8\'\'Guests.csv' } }); },
      make: async () => ({ scaffold: async ({ name }) => ({ name }), files: async ({ name, html, js }) => { if (html && js) return new Map([['index.html', Buffer.from(html)], ['js/template.js', Buffer.from(js)], ['css/template.css', Buffer.from('')]]); if (name === 'Broken') throw new Error('This graphic cannot be made'); return new Map([['index.html', Buffer.from(PAGE)], ['css/template.css', Buffer.from('')]]); }, close: () => {} }),
    },
  });
  await bench.findAgents();
  await bench.create('News');
});
afterEach(async () => {
  await bench.close();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
});

const file = (name, content) => { const at = path.join(root, 'from', name); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, content); return at; };
const has = (...name) => fs.existsSync(path.join(project, ...name));
const values = (graphic) => bench.valuesOf(graphic);
const CSV = 'Nr,Name,Role\n1,Aino,Coach\n2,Lee,Forward\n3,Kim,Goalkeeper\n';
const heard = () => JSON.parse(fs.readFileSync(path.join(root, 'memory.json'), 'utf8')).join('\n');
/** Two graphics from a kit, without the network. */
async function graphics() {
  const kit = bench.own.kits().find(({ looks }) => !looks);
  await bench.own.start(kit.id, kit.graphics.slice(0, 2).map((one) => one.design));
  await bench.settled();
  return bench.graphics.map((one) => one.name);
}

test('a file goes with the message, and only with that one', async () => {
  await bench.own.add([file('Logo.png', 'a'), file('look.jpg', 'b'), file('bad.exe', ''), file('bad.noacgpack.json', '{"format":"noacg-pack","graphics":[{}]}')]);
  let view = await bench.view();
  assert.deepEqual(view.given.map(({ name, use }) => [name, use]), [['Logo.png', 'logo'], ['look.jpg', 'example']]);
  assert.match(view.notice, /cannot use bad\.exe.*bad\.noacgpack\.json: This file holds a graphic without its page\.$/);
  bench.own.use('look.jpg', 'picture');
  bench.own.use('look.jpg', 'nonsense');
  bench.own.ask(true);
  await bench.send('Hello');
  view = await bench.view();
  assert.deepEqual([view.given, view.ask], [[], false]);
  assert.deepEqual(view.entries.find(({ type }) => type === 'person').given, ['Logo.png', 'look.jpg']);
  assert.match(heard(), /"material\/Logo\.png" is a logo/);
  assert.match(heard(), /"material\/look\.jpg" is a picture to use/);
  assert.match(heard(), /wants to be asked before/);
  assert.match(heard(), /brand\.md/);
  fs.rmSync(path.join(root, 'memory.json'));
  await bench.send('Hello again');
  assert.equal(heard(), 'Hello again');
});

test('a file chosen to become a graphic is one at once, and a soft fade is the movement nobody asked for', async () => {
  assert.equal(await bench.own.add([file('Our logo strap.png', 'a'), file('sheet.pdf', '%PDF-1.4'), file('Anton.ttf', 'c'), file('guests.csv', CSV)], [], 'artwork'), 2);
  // One that cannot be used, or while the agent works, is none.
  assert.equal(await bench.own.add([file('broken.svg', '<svg>')], [], 'artwork'), 0);
  const working = bench.send('Explain in about');
  // Until the agent has read it: one stopped before that has heard nothing.
  const got = () => { try { return heard().includes('Explain in about'); } catch { return false; } };
  for (let i = 0; i < 2000 && !(got() && (await bench.view()).state === 'working'); i += 1) await new Promise((resolve) => { setTimeout(resolve, 10); });
  assert.equal(await bench.own.add([file('late.png', 'b')], [], 'artwork'), 0);
  await bench.stop();
  await working;
  await bench.own.add([file('Our logo strap.png', 'a'), file('sheet.pdf', '%PDF-1.4')], [], 'artwork');
  await bench.send('Make this graphic into a template');
  assert.match(heard(), /Our logo strap\.png" is the person's own graphic as a finished picture/);
  assert.match(heard(), /sheet\.pdf" holds the person's own graphic as a finished page\. Rebuild that same graphic/);
  assert.equal(heard().match(/fade in and out softly as a whole/g).length, 2, 'once with each message');
});

test('a graphic made from a picture says how it moves, where that is the soft fade', async () => {
  const step = (name, from, to) => ({ name, duration: 0.5, layers: { '.name': { opacity: [{ time: 0, value: from }, { time: 0.5, value: to, ease: 'sine.out' }] } } });
  const js = (...steps) => `var NOACG_ANIM = ${JSON.stringify({ root: '.strap', speed: 1, steps })};\n`;
  const make = async (name, steps, use) => {
    fs.mkdirSync(path.join(project, name, 'js'), { recursive: true });
    fs.writeFileSync(path.join(project, name, 'js', 'template.js'), js(...steps));
    fs.mkdirSync(path.join(project, name, 'css'));
    fs.writeFileSync(path.join(project, name, 'css', 'template.css'), '.strap { left: 0; }');
    if (use) { await bench.own.add([file(`${name}.png`, name)]); bench.own.use(`${name}.png`, use); }
    bench.say(null);
    await bench.send(`Write ${name}/index.html: <title>${name}</title>`);
    assert.ok((await bench.view()).graphics.some((one) => one.name === name));
    return (await bench.view()).notice;
  };
  const fade = [step('In', 0, 1), step('Out', 1, 0)];
  assert.match(await make('strap', fade, 'artwork'), /“strap” fades in and out\. Under “Tune”/);
  assert.equal(await make('photo', fade, 'picture'), null);
  assert.equal(await make('still', [], 'artwork'), null);
  // A bar that grows while the text fades is more than a fade.
  const grows = fade.map((one, i) => ({ ...one, layers: { ...one.layers, '.bar': { width: [{ time: 0, value: i ? 400 : 0 }, { time: 0.5, value: i ? 0 : 400 }] } } }));
  assert.equal(await make('grows', grows, 'artwork'), null);
});

test('a place on the screen goes with a picture that becomes a graphic, and with no other', async () => {
  await bench.own.add([file('strap.png', 'a'), file('photo.png', 'b')]);
  bench.own.use('strap.png', 'artwork');
  const place = { x: 120, y: 826, width: 940, height: 158 };
  for (const name of ['strap.png', 'photo.png']) bench.own.place(name, place);
  for (const wrong of [{ ...place, x: 1000 }, { ...place, y: -1 }, { ...place, width: '940' }, {}]) bench.own.place('strap.png', wrong);
  assert.deepEqual((await bench.view()).given.map(({ place: at }) => at), [place, place]);
  assert.deepEqual(await bench.own.look('strap.png'), { src: 'data:image/png;base64,YQ==' });
  assert.equal(await bench.own.look('../project.json'), null);
  await bench.send('Here it is');
  assert.match(heard(), /strap\.png" is the person's own graphic.*the picture covers x 120 to 1060 and y 826 to 984\. Put it exactly there/);
  assert.equal(heard().match(/where it stands on the screen/g).length, 1);
  assert.equal(await bench.own.look('strap.png'), null, 'only what is beside the message');
});

test('a file goes with the message it was beside, also when that one waits', async () => {
  await bench.own.add([file('logo.png', 'a')]);
  const first = bench.send('Hello');
  await bench.own.add([file('late.png', 'b')]).catch(() => {});
  await bench.send('Use this');
  await first;
  const said = (await bench.view()).entries.filter(({ type }) => type === 'person').map(({ text, given }) => [text, given ?? []]);
  assert.deepEqual(said[0], ['Hello', ['logo.png']]);
  assert.equal(said[1][0], 'Use this');
  assert.ok(!said[1][1].includes('logo.png'));

  const next = bench.send('More');
  const later = [{ id: 'w', text: 'With a picture', points: [], material: { given: [{ name: 'logo.png', use: 'logo' }], ask: true, names: ['logo.png'], first: '', note: 'x' } }];
  await bench.remember({ later });
  assert.equal(await bench.takeBack('w'), 'With a picture');
  assert.deepEqual([(await bench.view()).given.map(({ name }) => name), (await bench.view()).ask], [['logo.png'], true]);
  await next;
});

test('a message that the agent never got keeps what came with it', async () => {
  await bench.own.add([file('logo.png', 'a')]);
  broken = true;
  await bench.send('Hello');
  assert.deepEqual((await bench.view()).given.map(({ name }) => name), ['logo.png']);
});

test('a link in the place of the folder leads nowhere', async () => {
  const outside = path.join(root, 'outside');
  fs.mkdirSync(outside);
  fs.symlinkSync(outside, path.join(project, 'material'), 'junction');
  await bench.own.add([file('logo.png', 'a'), file('people.csv', CSV)]);
  assert.match((await bench.view()).notice, /is a link now/);
  assert.deepEqual(fs.readdirSync(outside), []);
});

test('undo takes an added file away, and it goes with no message then', async () => {
  await bench.own.add([file('logo.png', 'a')]);
  assert.equal((await bench.view()).undo, 'Added logo.png');
  await bench.undo();
  assert.equal(has('material', 'logo.png'), false);
  assert.deepEqual((await bench.view()).given, []);
  await bench.send('Hello');
  assert.doesNotMatch(heard(), /logo\.png/);
});

test('graphics from a kit come as one step', async () => {
  const names = await graphics();
  assert.equal(names.length, 2);
  await bench.undo();
  assert.deepEqual(bench.graphics, []);
  await bench.redo();
  assert.equal(bench.graphics.length, 2);
  await assert.rejects(bench.own.start(bench.own.kits()[1].id, ['no such design']), /Choose a graphic/);
});

test('a table fills a graphic, and a refresh finds the row again', async () => {
  const [one, two] = await graphics();
  await bench.own.add([file('players.csv', CSV)]);
  await bench.own.follow(one, 'players.csv');
  assert.deepEqual(await values(one), { f0: 'Aino', f1: 'Coach' });
  await bench.own.row(one, 2);
  assert.deepEqual(await values(one), { f0: 'Lee', f1: 'Forward' });
  assert.deepEqual((await bench.own.rows(one)).rows.map(({ now }) => now), [false, true, false]);
  assert.equal(await bench.own.rows(two), null);
  const other = fs.readFileSync(path.join(project, two, 'index.html'), 'utf8');

  await bench.setText({ graphic: one, selector: '#f1', text: 'Captain' });
  file('players.csv', 'Nr,Name,Role\n2,Lee Taylor,Striker\n1,Aino,Coach\n3,Kim,Goalkeeper\n');
  await bench.own.refresh('players.csv');
  assert.deepEqual(await values(one), { f0: 'Lee Taylor', f1: 'Captain' });
  // The check that follows by itself leaves it there to read.
  await bench.settled();
  assert.match((await bench.view()).notice, /keeps what was changed by hand: Role/);
  await bench.undo();
  assert.deepEqual(await values(one), { f0: 'Lee', f1: 'Captain' });
  await bench.redo();

  file('players.csv', 'Nr,Name,Role\n1,Aino,Coach\n');
  await bench.own.refresh('players.csv');
  assert.match((await bench.view()).notice, /stays as it was.*"Lee Taylor" is not one row/);
  assert.deepEqual(await values(one), { f0: 'Lee Taylor', f1: 'Captain' });
  await bench.own.refresh('players.csv');
  assert.match((await bench.view()).notice, /Nothing new/);
  fs.rmSync(path.join(root, 'from', 'players.csv'));
  await assert.rejects(bench.own.refresh('players.csv'), /not where it was/);

  await bench.own.follow(one, null);
  assert.equal(await bench.own.rows(one), null);
  assert.deepEqual(await values(one), { f0: 'Lee Taylor', f1: 'Captain' });
  assert.equal(fs.readFileSync(path.join(project, two, 'index.html'), 'utf8'), other);
});

test('a table that is connected names the texts that it has no column for, once', async () => {
  page('strap', [['f0', 'textfield', 'Name', 'Sample'], ['f1', 'textfield', 'Title', 'Head of Research'], ['f2', 'textfield', 'Note', ''], ['f3', 'color', 'Accent', '#ff0000']]);
  page('board', [['f0', 'textfield', 'Name', 'A'], ...['Home', 'Away', 'Place', 'Day', 'Hour'].map((title, i) => [`f${i + 1}`, 'textfield', title, 'Sample'])]);
  await again();
  await bench.own.add([file('ranks.csv', 'Rank,Name,Role\n1,Ana,10\n2,Ben,8\n')]);
  await bench.own.follow('strap', 'ranks.csv');
  assert.equal(await notice(), 'Title has no column in ranks.csv, so it keeps its text. Name a column “Title”, or ask the agent to connect another one.');
  assert.deepEqual([(await values('strap')).f0, (await values('strap')).f1], ['Ana', 'Head of Research']);
  file('ranks.csv', 'Rank,Name,Role\n2,Ana,12\n1,Ben,14\n');
  await bench.own.refresh('ranks.csv');
  assert.doesNotMatch(await notice() ?? '', /no column/);
  // The column that was asked for fills it.
  file('ranks.csv', 'Rank,Name,Role,Title\n1,Ana,10,Captain\n2,Ben,8,Coach\n');
  await bench.own.refresh('ranks.csv');
  assert.equal((await values('strap')).f1, 'Captain');

  // What the person typed is no sample text, and many are not all named.
  file('ranks.csv', 'Rank,Name\n1,Ana\n');
  await bench.own.refresh('ranks.csv');
  await bench.own.follow('strap', null);
  bench.keepTyped((await bench.view()).project.id, 'strap', { f1: { value: 'Guest', was: 'Captain' } });
  await bench.own.follow('strap', 'ranks.csv');
  assert.doesNotMatch(await notice() ?? '', /no column/);
  await bench.own.follow('board', 'ranks.csv');
  assert.match(await notice(), /^Home, Away, Place, and 2 more have no column in ranks\.csv, so they keep their texts\. Name columns after them, or ask the agent to connect others\.$/);
});

test('a refresh and a newer file stay with the player when the ranks change', async () => {
  const [one, two] = await graphics();
  const ranks = (...rows) => ['Rank,Name,Role', ...rows, ''].join('\n');
  await bench.own.add([file('ranks.csv', ranks('1,Ana,10', '2,Ben,8', '3,Kim,5'))]);
  await bench.own.follow(one, 'ranks.csv');
  // The other one was connected by an agent, to whoever leads.
  await bench.own.follow(two, 'ranks.csv');
  const data = path.join(project, 'material', 'data.json');
  const links = () => JSON.parse(fs.readFileSync(data, 'utf8'));
  fs.writeFileSync(data, JSON.stringify({ ...links(), [two]: { table: 'ranks.csv', row: { column: 'Rank', value: '1' } } }));
  const title = (name) => bench.graphics.find((graphic) => graphic.name === name).title;
  file('ranks.csv', ranks('1,Ben,14', '2,Ana,12', '3,Kim,9'));
  await bench.own.refresh('ranks.csv');
  assert.deepEqual([await values(one), await values(two)], [{ f0: 'Ana', f1: '12' }, { f0: 'Ben', f1: '14' }]);
  assert.match((await bench.view()).notice, new RegExp(`^${title(two)} shows Ben now\\. It was Ana\\. Choose the row of Ana to follow it\\.`));
  assert.deepEqual((await bench.own.rows(one)).rows.map(({ now }) => now), [false, true, false]);
  await bench.undo();
  assert.deepEqual([(await values(one)).f1, (await values(two)).f0], ['10', 'Ana']);
  await bench.redo();
  // Her name was typed beside the leader: his numbers do not come to it.
  await bench.setText({ graphic: two, selector: '#f0', text: 'BEN' });
  file('ranks.csv', ranks('1,Kim,20', '2,Ben,15', '3,Ana,13'));
  await bench.own.refresh('ranks.csv');
  assert.deepEqual([await values(one), await values(two)], [{ f0: 'Ana', f1: '13' }, { f0: 'BEN', f1: '14' }]);
  assert.match((await bench.view()).notice, /stays as it was\. Its row shows Kim now and not Ben, and the name on it was typed by hand\./);
  await bench.own.add([file('ranks-2.csv', ranks('1,Ana,30', '2,Kim,21', '3,Ben,16'))]);
  const { newer } = await bench.view();
  await bench.own.takeNewer(newer.id, newer.instead[0].id);
  assert.deepEqual(await values(one), { f0: 'Ana', f1: '30' });
  // She left the table.
  file('ranks-2.csv', ranks('1,Kim,31', '2,Ben,26'));
  await bench.own.refresh('ranks-2.csv');
  assert.deepEqual(await values(one), { f0: 'Ana', f1: '30' });
  assert.match((await bench.view()).notice, /"Ana" is not one row/);
});

test('no edit of a table puts the numbers of one person beside the name of another', async () => {
  const [one] = await graphics();
  const data = path.join(project, 'material', 'data.json');
  let n = 0;
  /** @returns what the graphic says after each reading, and the last notice */
  const play = async (tables, { row, typed = {}, pick, gone, more } = {}) => {
    const name = `t${n += 1}.csv`;
    const text = (table) => `${table.split('/').join('\n')}\n`;
    await bench.own.add([file(name, text(tables[0]))]);
    await bench.own.follow(one, null);
    await bench.own.follow(one, name);
    if (pick) await bench.own.row(one, pick);
    if (row) fs.writeFileSync(data, JSON.stringify({ [one]: { table: name, row, ...more } }));
    for (const [selector, words] of Object.entries(typed)) for (const word of [words].flat()) await bench.setText({ graphic: one, selector, text: word });
    if (gone) fs.rmSync(path.join(project, 'material', name));
    for (const table of tables.slice(1)) { file(name, text(table)); await bench.own.refresh(name); }
    const { f0, f1 } = await values(one);
    return [f0, f1, (await bench.view()).notice ?? ''];
  };
  const says = async (args, f0, f1, notice) => { const got = await play(...args); assert.deepEqual(got.slice(0, 2), [f0, f1], args[0].at(-1)); assert.match(got[2], notice, args[0].at(-1)); };
  const leader = { row: { column: 'Rank', value: '1' } };
  // The team stands before the player, and a team has several.
  await says([['Rank,Team,Name,Role/1,HJK,Ana,10/2,Ilves,Ben,8/3,Ilves,Kim,5', 'Rank,Team,Name,Role/1,Ilves,Ben,12/2,HJK,Zoe,11/3,Ilves,Kim,5']], 'Ana', '10', /"Ana" is not one row/);
  await says([['Rank,Team,Name,Role/1,HJK,Ana,10/2,HJK,Ben,8', 'Rank,Team,Name,Role/1,HJK,Ana,11/2,HJK,Ben,8']], 'Ana', '11', /^$/);
  await says([['#,Team,Name,Role/1,HJK,Ana,10/2,Ilves,Ben,8/3,KuPS,Kim,2', '#,Team,Name,Role/1,KuPS,Ana,11/2,Ilves,Ben,8/3,HJK,Kim,2'], { row: { column: 'Name', value: 'Ana' }, typed: { '#f0': 'ANA V.' } }], 'ANA V.', '11', /^$/);
  // Her name was typed by hand, and somebody else has her place.
  await says([['Rank,Name,Role/1,Ana,10/2,Ben,8', 'Rank,Name,Role/1,Ben,14/2,Kim,9'], { ...leader, typed: { '#f0': 'ANA V.' } }], 'ANA V.', '10', /shows Ben now and not Ana, and the name on it was typed by hand/);
  await says([['#,Name,Role/1,Ana,10/2,Ben,8', '#,Name,Role/1,Zoe,14/2,Ben,9'], { typed: { '#f0': 'ANA V.' } }], 'ANA V.', '10', /"Ana" is not one row/);
  // A stop holds for as long as nothing is taken: the next readings are not compared with one that it never took.
  await says([['Rank,Name,Role/1,Ana,10/2,Ben,8', 'Rank,Name,Role/1,Ben,14/2,Ana,9', 'Rank,Name,Role/1,Ben,15/2,Ana,9', 'Rank,Name,Role/1,Ben,16/2,Ana,9'], { ...leader, typed: { '#f0': 'ANA V.' } }], 'ANA V.', '10', /shows Ben now and not Ana/);
  await says([['Rank,Name,Role/1,Ana,10/2,Ben,8', 'Rank,Name,Role/1,Ben,14/2,Ana,9', 'Rank,Name,Role/1,Ana,14/2,Ben,14'], { ...leader, typed: { '#f0': 'ANA V.' } }], 'ANA V.', '14', /^$/);
  await says([['Rank,Name,Role/1,Ana,10/2,Ben,8', 'Rank,Name,Role/2,Ana,9', 'Rank,Name,Role/1,Ben,14/2,Ana,9'], { ...leader, typed: { '#f0': 'ANA V.' } }], 'ANA V.', '10', /shows Ben now and not Ana/);
  await says([['Rank,Name,Role/1,Ana,10/2,Ben,8', 'Rank,Name,Role/1,Ben,14/2,Ana,9'], { ...leader, typed: { '#f0': 'ANA V.' }, gone: true }], 'ANA V.', '10', /the table before is not there to compare/);
  // After a stop an agent gives it another row, and keeps all the rest of what is written there.
  await play(['#,Name,Role/1,Ana,1/2,Kim,0/3,Lee,0', '#,Name,Role/1,Lee,2/2,Kim,0/3,Bo,0']);
  const [link] = Object.values(linked());
  assert.ok(link.last && link.of);
  await setValues(path.join(project, one), 'index.html', { f0: 'Kim', f1: '0' });
  fs.writeFileSync(data, JSON.stringify({ [one]: { ...link, row: { column: 'Name', value: 'Kim' } } }));
  for (const [bo, notice] of [[0, null], [1, null]]) {
    file(link.table, `#,Name,Role\n1,Lee,2\n2,Kim,1\n3,Bo,${bo}\n`);
    await bench.own.refresh(link.table);
    assert.deepEqual([await values(one), (await bench.view()).notice], [{ f0: 'Kim', f1: '1' }, notice]);
  }
  assert.doesNotMatch(fs.readFileSync(data, 'utf8'), /"(last|of)"/);
  /** After `tables` stopped it, an agent changes the connection only, and each of `next` is read. */
  const changed = async (tables, how, change, next) => {
    await play(tables, how);
    const [now] = Object.values(linked());
    fs.writeFileSync(data, JSON.stringify({ [one]: { ...now, ...change } }));
    const said = [];
    for (const table of next) {
      file(now.table, `${table.split('/').join('\n')}\n`);
      await bench.own.refresh(now.table);
      said.push(Object.values(await values(one)).join(' '));
    }
    return said;
  };
  assert.deepEqual(await changed(['#,Name,Role/1,Ana,1/2,Kim,0/3,Lee,0', '#,Name,Role/1,Lee,2/2,Kim,1/3,Bo,0'], {}, { row: { column: 'Name', value: 'Kim' } }, ['#,Name,Role/1,Lee,2/2,Bo,1', '#,Name,Role/1,Lee,2/2,Kim,1/3,Bo,1', '#,Name,Role/1,Lee,2/2,Kim,3/3,Bo,1']), ['Ana 1', 'Kim 1', 'Kim 3']);
  assert.deepEqual(await changed(['Rank,Name,Role/1,Ana,10/2,Ben,8', 'Rank,Name,Role/2,Ben,10'], leader, { row: { column: 'Rank', value: '2' } }, ['Rank,Name,Role/1,Kim,14/2,Ben,10', 'Rank,Name,Role/1,Kim,14/2,Ben,12']), ['Ben 10', 'Ben 12']);
  assert.deepEqual(await changed(['Rank,Name,Role/1,Ana,10/2,Ben,8', 'Rank,Name,Role/1,Ben,14/2,Ana,9'], { ...leader, typed: { '#f0': 'ANA V.' } }, { columns: { f0: 'Name' } }, ['Rank,Name,Role/1,Ben,15/2,Ana,9', 'Rank,Name,Role/1,Ben,16/2,Ana,9']), ['ANA V. 10', 'ANA V. 10']);
  // A place can be written with letters.
  for (const [column, place] of [['Rank', '1st'], ['Lane', 'Lane A'], ['Country', 'FIN']]) {
    const [before, after] = ['Ana,10/2,Ben,8', 'Zoe,14/2,Ben,9'].map((rows) => `${column},Name,Role/${place},${rows}`);
    await says([[before, after], { row: { column, value: place } }], 'Zoe', '14', /shows Zoe now\. It was Ana/);
    await says([[before, after], { row: { column, value: place }, typed: { '#f0': 'ANA V.' } }], 'ANA V.', '10', /shows Zoe now and not Ana/);
  }
  // Two that a longer name fits, and one that comes after she was away.
  await says([['#,Name,Role/1,Kim,10/2,Lee,8', '#,Name,Role/1,Kim,14/2,Kim,11/3,Lee,8', '#,Name,Role/1,Kim Park,14/2,Kim Berg,11/3,Lee,8']], 'Kim', '10', /"Kim" is not one row/);
  await says([['#,Name,Role/1,Kim,10/2,Lee,8', '#,Name,Role/1,Kim Park,14/2,Kim Berg,11/3,Lee,8']], 'Kim', '10', /"Kim" is not one row/);
  await says([['#,Name,Role/1,Kim,10/2,Lee,8', '#,Name,Role/1,Kim Park,14/2,Lee,8']], 'Kim Park', '14', /It was Kim/);
  await says([['#,Name,Role/1,Ilves,10/2,HJK,8', '#,Name,Role/1,HJK,8', '#,Name,Role/1,Ilves U20,2/2,HJK,8']], 'Ilves', '10', /"Ilves" is not one row/);
  // Other words that were typed do not hold the leader back.
  await says([['Rank,Name,Role/1,Ana,10/2,Ben,8', 'Rank,Name,Role/1,Ben,14/2,Ana,9'], { ...leader, typed: { '#f1': ['x', '10'] } }], 'Ben', '14', /shows Ben now\. It was Ana/);
  await says([['Rank,Name,Role/1,Ana,10/2,Ben,8', 'Rank,Name,Role/1,Ben,14/2,Ana,9'], { ...leader, typed: { '#f1': 'Leader tonight' } }], 'Ben', 'Leader tonight', /keeps what was changed by hand: Role/);
  // Two of one name: the one that is left is the other one, also a reading later.
  await says([['#,Name,Role/7,Kim,10/9,Lee,8', '#,Name,Role/7,Kim,11/9,Lee,8/12,Kim,3', '#,Name,Role/9,Lee,8/12,Kim,4', '#,Name,Role/9,Lee,9/12,Kim,5']], 'Kim', '11', /"Kim" is not one row/);
  await says([['Rank,Name,Role/1,Kim,10/2,Lee,8', 'Rank,Name,Role/1,Lee,11/2,Kim,10/3,Kim,3', 'Rank,Name,Role/1,Lee,11/2,Kim,4', 'Rank,Name,Role/1,Lee,11/2,Kim,5']], 'Kim', '10', /"Kim" is not one row/);
  await says([['#,Name,Role/1,Ana,10/2,Kim,8/3,Lee,6', '#,Name,Role/1,Ana,20/2,Kim,17/3,Lee,9/3,Bo,9/5,Kim,8'], { pick: 2 }], 'Kim', '8', /"Kim" is not one row/);
  await says([['Name,Role,Country/Kim,8,Finland/Kim,5,Korea', 'Name,Role,Country/Kim,12,Finland/Kim,8,Korea']], 'Kim', '8', /"The chosen row" is not one row/);
  // Nobody can tell whether a name was corrected without the table before, or when all of the row is another one.
  await says([['#,Name,Role/1,Ana,10/2,Ben,8', '#,Name,Role/1,Ben,14/2,Kim,9'], { gone: true }], 'Ana', '10', /"Ana" is not one row/);
  await says([['#,Name,Role/1,Ana,10/2,Ben,8', '#,Name,Role/1,Zoe,14']], 'Ana', '10', /"Ana" is not one row/);
  await says([['#,Name,Role/1,Ana,10/2,Ben,8', '#,Name,Role/1,Anna,10/2,Ben,9']], 'Anna', '10', /shows Anna now\. It was Ana/);
  await says([['#,Name,Role/7,Ana,10/9,Ben,8', '#,Name,Role/9,Ben,8', '#,Name,Role/7,Zoe,3/9,Ben,8']], 'Ana', '10', /"Ana" is not one row/);
  // The match of today is the only row there is.
  await says([['Match,Home,Name,Role/1,HJK,Ana,10', 'Match,Home,Name,Role/1,Ilves,Zoe,14']], 'Zoe', '14', /^$/);
  // A second table gives it the values of the earlier one, in whatever letters.
  await bench.own.add([file('goals.csv', 'Ana,GoalsA\nBen,GoalsB\n')]);
  for (const name of ['Ana', 'ana']) await says([['Rank,Name,Role/1,Ana,10/2,Ben,8', 'Rank,Name,Role/1,Ben,14/2,Kim,11'], { ...leader, more: { columns: { f0: 'Name' }, beside: { table: 'goals.csv', cells: { f1: name } } } }], 'Ana', '10', /another table gives it the values of Ana/);
  // The one row of Ben is chosen: what the second table gives is still hers.
  await play(['Rank,Name,Role/1,Ana,10/2,Ben,8'], { more: { columns: { f0: 'Name' }, beside: { table: 'goals.csv', cells: { f1: 'Ana' } } }, ...leader });
  await bench.own.row(one, 2);
  assert.match((await bench.view()).notice, /^Its values from goals\.csv are still those of Ana\. Ask the agent/i);
});

test('what was changed by hand stays when a row was gone for a while', async () => {
  const [one] = await graphics();
  const shirts = CSV.replace('2,Lee', '22,Lee');
  await bench.own.add([file('players.csv', shirts)]);
  await bench.own.follow(one, 'players.csv');
  await bench.own.row(one, 2);
  await bench.setText({ graphic: one, selector: '#f1', text: 'Captain' });
  for (const left of ['Nr,Name,Role\n1,Aino,Coach\n', 'Nr,Name,Role\n1,Aino,Host\n']) {
    file('players.csv', left);
    await bench.own.refresh('players.csv');
    assert.match((await bench.view()).notice, /stays as it was/);
  }
  file('players.csv', shirts.replace('Lee', 'Lee Taylor'));
  await bench.own.refresh('players.csv');
  assert.deepEqual(await values(one), { f0: 'Lee Taylor', f1: 'Captain' });
  assert.doesNotMatch(fs.readFileSync(path.join(project, 'material', 'data.json'), 'utf8'), /last/);
});

test('a table that arrives after its project was left goes nowhere', async () => {
  const [one] = await graphics();
  await bench.own.add([file('players.csv', CSV)]);
  const [{ id }] = await bench.projects.list();
  await bench.create('Sports');
  await bench.own.add([file('players.csv', CSV)]);
  const sports = path.join(root, 'documents', 'Sports', 'material', 'players.csv');
  const before = fs.readFileSync(sports, 'utf8');
  await bench.open(id);
  file('players.csv', CSV.replace('Aino', 'Aada'));
  let go;
  const read = bench.own.request;
  bench.own.request = () => new Promise((resolve) => { go = () => resolve(new Response('Nr,Name\n7,Mo\n', { headers: { 'content-type': 'text/csv' } })); });
  const sheet = bench.own.sheet('https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcd/edit#gid=0');
  sheet.catch(() => {});
  await until(() => go);
  const [, other] = (await bench.projects.list()).map((each) => each.id);
  await bench.open(other);
  go();
  await assert.rejects(sheet, /You left the project/);
  assert.deepEqual([fs.readFileSync(sports, 'utf8'), (await bench.view()).tables.length], [before, 1]);
  bench.own.request = read;
  assert.ok(one);
});

test('two tables with the same name but another kind stay apart, and the same file is read again', async () => {
  await bench.own.add([file('people.csv', CSV)]);
  await bench.own.add([file('people.json', '[{"Nr":"9","Name":"Mo"}]')]);
  await bench.own.add([file('newer/people.csv', CSV.replace('Aino', 'Aada'))]);
  let { tables, given } = await bench.view();
  assert.deepEqual(tables.map(({ name, label, again }) => [name, label, again]).sort(), [['people 2.csv', 'people.json', true], ['people 3.csv', 'people.csv (newer)', true], ['people.csv', 'people.csv', true]]);
  assert.equal(given.length, 3);
  const kept = (name) => fs.readFileSync(path.join(project, 'material', name), 'utf8');
  assert.doesNotMatch(kept('people.csv'), /Aada/);
  // The same file again, and one that was moved, renew what is there.
  await bench.own.add([file('people.csv', CSV.replace('Aino', 'Anna'))]);
  assert.match(kept('people.csv'), /Anna/);
  fs.rmSync(path.join(root, 'from', 'people.csv'));
  await bench.own.add([file('moved/people.csv', CSV.replace('Aino', 'Olga'))]);
  assert.match(kept('people.csv'), /Olga/);
  ({ tables } = await bench.view());
  assert.equal(tables.length, 3);
  await bench.own.add([file('more/newer/people.csv', CSV)]);
  ({ tables } = await bench.view());
  assert.equal(new Set(tables.map(({ label }) => label)).size, 4);
  // A pasted one has no place to be read from again, but pasting it again renews it.
  for (const name of ['Mo', 'Bo']) { const pasted = file('pasted.csv', `Nr,Name\n1,${name}\n`); await bench.own.add([pasted], [pasted]); }
  assert.equal((await bench.view()).tables.find(({ label }) => label === 'pasted.csv').again, false);
  assert.match(fs.readFileSync(path.join(project, 'material', 'pasted.csv'), 'utf8'), /Bo/);
});

const PEOPLE = CSV.trim().split('\n').map((row) => row.split(','));
const GUESTS = [['Id', 'Name', 'Role'], ['a', 'Olga', 'Guest'], ['b', 'Mo', 'Host']];
const kept = (name) => fs.readFileSync(path.join(project, 'material', name), 'utf8');
const tables = async () => (await bench.view()).tables.map(({ name, label }) => [name, label]).sort();

test('an Excel file with several sheets is several tables, and one refresh reads them all in one step', async () => {
  const [one, two] = await graphics();
  const at = file('show.xlsx', await workbook({ People: PEOPLE, Guests: GUESTS, Empty: [], Heads: [['A']], Lists: { hidden: true, rows: GUESTS } }));
  await bench.own.add([at]);
  assert.deepEqual(await tables(), [['show Guests.csv', 'show.xlsx, Guests'], ['show People.csv', 'show.xlsx, People']]);
  assert.deepEqual((await bench.view()).given.map(({ label }) => label), ['show.xlsx, People', 'show.xlsx, Guests']);
  assert.match((await bench.view()).notice, /^show\.xlsx, Heads has no rows[^,]*$/);
  await bench.undo();
  assert.deepEqual(await tables(), []);
  await bench.redo();
  assert.equal((await tables()).length, 2);

  await bench.own.follow(one, 'show People.csv');
  await bench.own.follow(two, 'show Guests.csv');
  await bench.own.row(one, 2);
  // Rows change places in one sheet and a value changes in the other.
  fs.writeFileSync(at, await workbook({ Guests: [GUESTS[0], ['b', 'Mo', 'Host'], ['a', 'Olga', 'Expert']], People: [PEOPLE[0], ['2', 'Lee', 'Captain'], PEOPLE[1]] }));
  await bench.own.refresh('show Guests.csv');
  assert.deepEqual([await values(one), await values(two)], [{ f0: 'Lee', f1: 'Captain' }, { f0: 'Olga', f1: 'Expert' }]);
  await bench.settled();
  await bench.undo();
  assert.deepEqual([await values(one), await values(two)], [{ f0: 'Lee', f1: 'Forward' }, { f0: 'Olga', f1: 'Guest' }]);
  assert.match(kept('show People.csv'), /Forward/);
  await bench.redo();
  await bench.settled();

  await bench.own.refresh('show People.csv');
  assert.equal((await bench.view()).notice, 'Nothing new in show.xlsx.');
});

test('a sheet that is gone keeps what it gave, and the other sheets still follow', async () => {
  const [one, two] = await graphics();
  const at = file('show.xlsx', await workbook({ People: PEOPLE, Guests: GUESTS }));
  await bench.own.add([at]);
  await bench.own.follow(one, 'show People.csv');
  await bench.own.follow(two, 'show Guests.csv');
  const { title } = bench.graphics.find(({ name }) => name === two);
  const renamed = { People: [PEOPLE[0], ['1', 'Aada', 'Coach']], Visitors: [GUESTS[0], ['a', 'Olga', 'Expert']] };
  fs.writeFileSync(at, await workbook(renamed));
  await bench.own.refresh('show Guests.csv');
  assert.deepEqual([await values(one), await values(two)], [{ f0: 'Aada', f1: 'Coach' }, { f0: 'Olga', f1: 'Guest' }]);
  await bench.settled();
  assert.ok((await bench.view()).notice.includes(`no sheet "Guests" any more. Give the sheet that name again, or add the file again. What it had stays in ${title}.`));

  // Added again, the sheet with the new name is a new table, and the one that is there stays connected.
  await bench.own.add([at]);
  assert.deepEqual(await tables(), [['show Guests.csv', 'show.xlsx, Guests'], ['show People.csv', 'show.xlsx, People'], ['show Visitors.csv', 'show.xlsx, Visitors']]);
  fs.writeFileSync(at, await workbook({ Other: PEOPLE }));
  const before = kept('show People.csv');
  await assert.rejects(bench.own.refresh('show People.csv'), /no sheet "People" any more/);
  fs.rmSync(at);
  await assert.rejects(bench.own.refresh('show People.csv'), /not where it was/);
  assert.equal(kept('show People.csv'), before);
  assert.deepEqual(await values(one), { f0: 'Aada', f1: 'Coach' });
});

test('a table from the first sheet stays as it is when the file gets more sheets', async () => {
  const [one] = await graphics();
  const at = file('show.xlsx', await workbook({ People: PEOPLE }));
  await bench.own.add([at]);
  assert.deepEqual(await tables(), [['show.csv', 'show.xlsx']]);
  await bench.own.follow(one, 'show.csv');
  fs.writeFileSync(at, await workbook({ People: [PEOPLE[0], ['1', 'Aada', 'Coach']], Guests: GUESTS }));
  await bench.own.refresh('show.csv');
  assert.deepEqual(await tables(), [['show.csv', 'show.xlsx']]);
  assert.deepEqual(await values(one), { f0: 'Aada', f1: 'Coach' });
  await bench.own.add([at]);
  assert.deepEqual(await tables(), [['show Guests.csv', 'show.xlsx, Guests'], ['show.csv', 'show.xlsx']]);

  // Moved, and with its sheets in another order: both are still known.
  fs.rmSync(at);
  await bench.own.add([file('moved/show.xlsx', await workbook({ Guests: [GUESTS[0], ['a', 'Olga', 'Expert']], People: PEOPLE }))]);
  assert.equal((await tables()).length, 2);
  assert.match(kept('show Guests.csv'), /Expert/);
  assert.match(kept('show.csv'), /Goalkeeper/);
});

test('the only sheet of a file may get another name, and a new one in front takes nothing over', async () => {
  const [one] = await graphics();
  const at = file('show.xlsx', await workbook({ People: PEOPLE }));
  await bench.own.add([at]);
  await bench.own.follow(one, 'show.csv');
  fs.writeFileSync(at, await workbook({ Team: [PEOPLE[0], ['1', 'Aada', 'Coach']] }));
  await bench.own.refresh('show.csv');
  assert.deepEqual(await values(one), { f0: 'Aada', f1: 'Coach' });
  fs.writeFileSync(at, await workbook({ Guests: [PEOPLE[0], ['1', 'Olga', 'Guest']], Team: PEOPLE }));
  await bench.own.add([at]);
  await bench.own.refresh('show.csv');
  assert.deepEqual(await tables(), [['show Guests.csv', 'show.xlsx, Guests'], ['show.csv', 'show.xlsx']]);
  assert.deepEqual(await values(one), { f0: 'Aino', f1: 'Coach' });
  await bench.settled();
  await bench.undo();
  await bench.own.refresh('show.csv');
  assert.match(kept('show.csv'), /Aino/);
});

test('a sheet that was hidden is a table of its own when a person sees it instead of the other', async () => {
  const at = file('show.xlsx', await workbook({ People: PEOPLE, Guests: { hidden: true, rows: GUESTS } }));
  await bench.own.add([at]);
  fs.writeFileSync(at, await workbook({ People: { hidden: true, rows: PEOPLE }, Guests: GUESTS }));
  await bench.own.add([at]);
  assert.deepEqual(await tables(), [['show Guests.csv', 'show.xlsx, Guests'], ['show People.csv', 'show.xlsx, People']]);
  assert.match(kept('show People.csv'), /Aino/);
});

test('a sheet that is no longer the only one is known by the name it has now', async () => {
  const at = file('show.xlsx', await workbook({ People: PEOPLE }));
  const save = async (sheets) => { fs.writeFileSync(at, await workbook(sheets)); await bench.own.refresh('show.csv'); };
  const guests = [PEOPLE[0], ['1', 'Olga', 'Guest']];
  await bench.own.add([at]);
  await save({ Team: PEOPLE });
  await save({ Guests: guests, Team: [PEOPLE[0], ['1', 'Aada', 'Coach']] });
  assert.match(kept('show.csv'), /Aada/);
  await assert.rejects(save({ Guests: guests }), /no sheet "Team" any more/);
  assert.match(kept('show.csv'), /Aada/);
});

test('a pasted file that gets more sheets stays one table for each', async () => {
  for (const [name, more] of [['Aino', {}], ['Aada', { Guests: GUESTS }], ['Anna', { Guests: GUESTS }]]) {
    const pasted = file('pasted.xlsx', await workbook({ People: [PEOPLE[0], ['1', name, 'Coach']], ...more }));
    await bench.own.add([pasted], [pasted]);
  }
  assert.deepEqual(await tables(), [['pasted Guests.csv', 'pasted.xlsx, Guests'], ['pasted.csv', 'pasted.xlsx']]);
  assert.match(kept('pasted.csv'), /Anna/);
});

test('a file that is known is not taken for one that was moved', async () => {
  const [b, a] = [file('b/show.xlsx', await workbook({ People: PEOPLE, Guests: GUESTS })), file('a/show.xlsx', await workbook({ People: PEOPLE }))];
  await bench.own.add([b]);
  await bench.own.add([a]);
  const before = kept('show People.csv');
  fs.rmSync(b);
  fs.writeFileSync(a, await workbook({ People: [PEOPLE[0], ['1', 'Aada', 'Coach']], Guests: [GUESTS[0], ['z', 'Zoe', 'Host']] }));
  await bench.own.add([a]);
  assert.deepEqual([kept('show People.csv'), (await tables()).length], [before, 4]);
  assert.match(kept('show.csv'), /Aada/);
  assert.doesNotMatch(kept('show Guests.csv'), /Zoe/);
});

test('a table of an earlier version still reads the first sheet', async () => {
  const at = file('show.xlsx', await workbook({ People: PEOPLE }));
  await bench.own.add([at]);
  await bench.remember({ sources: { 'show.csv': { file: at, label: 'show.xlsx' } } });
  fs.writeFileSync(at, await workbook({ Guests: GUESTS, People: PEOPLE }));
  await bench.own.refresh('show.csv');
  assert.match(kept('show.csv'), /Olga/);
  await bench.own.add([at]);
  assert.deepEqual(await tables(), [['show People.csv', 'show.xlsx, People'], ['show.csv', 'show.xlsx']]);
});

test('thirty sheets are thirty tables, and sheets without a place are known by their names', async () => {
  const many = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`Region ${i + 1}`, [['Party', 'Votes'], ['North', String(i)]]]));
  await bench.own.add([file('regions.xlsx', await workbook(many))]);
  assert.equal((await tables()).length, 30);
  assert.match(kept('regions Region 30.csv'), /North,29/);
  for (const role of ['Guest', 'Expert']) { const pasted = file('pasted.xlsx', await workbook({ People: PEOPLE, Guests: [GUESTS[0], ['a', 'Olga', role]] })); await bench.own.add([pasted], [pasted]); }
  assert.equal((await tables()).length, 32);
  assert.match(kept('pasted Guests.csv'), /Expert/);
});

test('a sheet with the values of a graphic goes to it beside tables, and is read again by its name', async () => {
  const one = await bracket();
  const made = (await bench.own.sheetFor(one)).file;
  const rows = (await readTable({ file: made })).rows;
  // The sheet that Creator made is still the one when another is put in front.
  fs.writeFileSync(made, await workbook({ Notes: GUESTS, [(await readTables(made))[0].tab]: rows.map((row) => row.map((cell) => (cell === 'Playoffs' ? 'Kim' : cell))) }));
  await bench.own.refreshFrom(one);
  assert.equal((await values(one)).f0, 'Kim');
  // With the other one now beside it, it is not the only sheet any more: without it, the other one is not read.
  fs.writeFileSync(made, await workbook({ Notes: rows }));
  await assert.rejects(bench.own.refreshFrom(one), /has no sheet/);
  assert.equal((await values(one)).f0, 'Kim');
  const said = (name) => rows.map((row) => row.map((cell) => (cell === 'Playoffs' ? name : cell)));
  const at = file('evening.xlsx', await workbook({ Old: { hidden: true, rows: said('Old') }, Empty: [], Values: said('Aino'), People: PEOPLE }));
  await bench.own.add([at]);
  assert.equal((await values(one)).f0, 'Aino');
  assert.deepEqual(await tables(), [['evening People.csv', 'evening.xlsx, People']]);
  await bench.own.refreshFrom(one);
  assert.equal((await values(one)).f0, 'Aino');
  fs.writeFileSync(at, await workbook({ People: PEOPLE, Values: said('Olga') }));
  await bench.own.refreshFrom(one);
  assert.equal((await values(one)).f0, 'Olga');
  // Two for one graphic: the first counts, the other is named, and one Undo takes all of it back.
  await bench.settled();
  const before = await values(one);
  await bench.own.add([file('rounds.xlsx', await workbook({ R1: said('Round 1'), R2: said('Round 2'), Guests: GUESTS }))]);
  assert.equal((await values(one)).f0, 'Round 1');
  assert.match((await bench.view()).notice, /rounds\.xlsx, R2 is for the same graphic as rounds\.xlsx, R1/);
  await bench.settled();
  await bench.undo();
  assert.deepEqual([await values(one), (await tables()).length], [before, 1]);
});

test('a table that does not fit says so and changes nothing', async () => {
  const [one] = await graphics();
  await bench.own.add([file('other.csv', 'A,B\n1,2\n')]);
  await bench.own.follow(one, 'other.csv');
  assert.match((await bench.view()).notice, /The agent can connect them/);
  assert.equal(await bench.own.rows(one), null);
  assert.deepEqual(await values(one), { f0: 'Maya', f1: 'Host' });
});

/** An election evening: two graphics, connected as an agent does it to two sheets of one file. */
async function evening() {
  const [one, two] = await graphics();
  const at = file('results-20-15.xlsx', await workbook(results({})));
  await bench.own.add([at]);
  fs.writeFileSync(path.join(project, 'material', 'data.json'), JSON.stringify({
    [one]: { table: 'results-20-15 Parties.csv', lists: { f1: '{Party} | {Share}' } },
    [two]: { table: 'results-20-15 People.csv', columns: { f0: 'Who', f1: 'Votes' }, row: { column: 'Who', value: 'Lee' } },
  }));
  await bench.setText({ graphic: one, selector: '#f1', text: 'North | 21\nSouth | 19' });
  await bench.setText({ graphic: two, selector: '#f0', text: 'Lee' });
  await bench.setText({ graphic: two, selector: '#f1', text: '50' });
  fs.writeFileSync(path.join(project, 'material', 'data.json'), fs.readFileSync(path.join(project, 'material', 'data.json'), 'utf8').replace(/,\s*"hand": \{[^}]*\}/g, ''));
  await bench.settled();
  return { one, two, at };
}
const results = ({ parties = [['North', '21'], ['South', '19']], people = [['Aino', '70'], ['Lee', '50']], heads = ['Party', 'Share'] }) => ({ Parties: [heads, ...parties], People: [['Who', 'Votes'], ...people] });
const NEWER = { parties: [['South', '22'], ['North', '20']], people: [['Lee', '90'], ['Aino', '80']] };
const linked = () => JSON.parse(kept('data.json'));

test('a newer file with another name changes nothing until the person says so, and then all graphics in one step', async () => {
  const { one, two } = await evening();
  const before = [await values(one), await values(two)];
  await bench.own.add([file('results-22-40.xlsx', await workbook(results(NEWER)))]);
  await bench.settled();
  const { newer } = await bench.view();
  assert.deepEqual([newer.name, newer.instead.map(({ name, graphics }) => [name, graphics])], ['results-22-40.xlsx', [['results-20-15.xlsx', 2]]]);
  assert.deepEqual([await values(one), await values(two)], before);

  await bench.own.takeNewer(newer.id, newer.instead[0].id);
  await bench.settled();
  assert.deepEqual([await values(one), await values(two)], [{ f0: 'Maya', f1: 'South | 22\nNorth | 20' }, { f0: 'Lee', f1: '90' }]);
  let view = await bench.view();
  let again;
  assert.equal(view.newer, null);
  assert.match(view.notice, /^2 graphics are connected to results-22-40\.xlsx now\.$/);
  assert.equal(linked()[one].table, 'results-22-40 Parties.csv');
  // Both files are still there, and one Undo takes all of it back.
  assert.equal(view.tables.length, 4);
  await bench.undo();
  assert.deepEqual([await values(one), await values(two)], before);
  assert.equal(linked()[two].table, 'results-20-15 People.csv');
  // The question is there again, and what fits nothing does not take it away.
  await bench.own.add([file('Logo.png', 'a'), file('other.xlsx', await workbook({ Guests: GUESTS })), file('odd.xlsx', await workbook({ Parties: GUESTS, People: GUESTS }))]);
  ({ newer: again } = await bench.view());
  await bench.own.takeNewer(again.id, again.instead[0].id);
  assert.equal((await values(two)).f1, '90');
  // The third file of the evening takes the place of the second.
  await bench.own.add([file('results-23-10.xlsx', await workbook(results({ people: [['Lee', '95']] })))]);
  view = await bench.view();
  assert.deepEqual(view.newer.instead.map(({ name }) => name), ['results-22-40.xlsx']);
  await bench.own.takeNewer(view.newer.id, null);
  await bench.settled();
  view = await bench.view();
  assert.deepEqual([view.newer, await values(two)], [null, { f0: 'Lee', f1: '90' }]);
});

test('what a person wrote stays with a newer file, and a row that is gone is told and not guessed', async () => {
  const { one, two } = await evening();
  await bench.setText({ graphic: one, selector: '#f1', text: 'By hand' });
  await bench.own.add([file('late.xlsx', await workbook(results({ ...NEWER, people: [['Aino', '80']] })))]);
  let { newer } = await bench.view();
  await bench.own.takeNewer(newer.id, newer.instead[0].id);
  await bench.settled();
  assert.deepEqual([await values(one), await values(two)], [{ f0: 'Maya', f1: 'By hand' }, { f0: 'Lee', f1: '50' }]);
  const { notice } = await bench.view();
  assert.match(notice, /keeps what was changed by hand: Role\./);
  assert.match(notice, /stays as it was\. "Lee" is not one row/);
  // Once the row is back, the newer file reaches it.
  file('late.xlsx', await workbook(results({ ...NEWER, people: [['Aino', '80'], ['Lee', '91']] })));
  await bench.own.refresh('late People.csv');
  assert.deepEqual(await values(two), { f0: 'Lee', f1: '91' });
  // A graphic that follows no table is named: its numbers can be old ones.
  await bench.own.follow(two, null);
  await bench.own.add([file('last.xlsx', await workbook(results({})))]);
  ({ newer } = await bench.view());
  await bench.own.takeNewer(newer.id, newer.instead[0].id);
  assert.match((await bench.view()).notice, /Not connected to it, so unchanged: /);
});

test('the numbers of a rehearsed election evening all follow the newer file, in the order of that file', async () => {
  const { one, two } = await evening();
  const parties = Array.from({ length: 8 }, (_, i) => [`Party ${i + 1}`, String(20 - i)]);
  const people = Array.from({ length: 12 }, (_, i) => [`Person ${i + 1}`, String(9000 - i)]);
  const moved = (rows) => rows.map(([name, votes]) => [name, String(Number(votes) * 3)]).reverse();
  await bench.own.add([file('first.xlsx', await workbook(results({ parties, people: [...people, ['Lee', '1']] })))]);
  let { newer } = await bench.view();
  await bench.own.takeNewer(newer.id, newer.instead[0].id);
  await bench.own.add([file('second.xlsx', await workbook(results({ parties: moved(parties), people: moved([...people, ['Lee', '1']]) })))]);
  ({ newer } = await bench.view());
  await bench.own.takeNewer(newer.id, newer.instead[0].id);
  assert.equal((await values(one)).f1, moved(parties).map((row) => row.join(' | ')).join('\n'));
  assert.deepEqual(await values(two), { f0: 'Lee', f1: '3' });
});

test('a value beside its name follows a refresh and a newer file, also when the heading has the time in it', async () => {
  const [one, two] = await graphics();
  const status = (time, share, more = {}) => workbook({ Status: [[`Rehearsal ${time}`], ['Counted %', share], ['Updated', time]], People: PEOPLE, ...more });
  const at = file('at-20.xlsx', await status('20:15', '38,4'));
  await bench.own.add([at]);
  fs.writeFileSync(path.join(project, 'material', 'data.json'), JSON.stringify({ [one]: { table: 'at-20 Status.csv', cells: { f0: 'Counted %', f1: 'Updated' } } }));
  await bench.own.follow(two, 'at-20 People.csv');
  fs.writeFileSync(at, await status('20:20', '40,1'));
  await bench.own.refresh('at-20 Status.csv');
  assert.deepEqual(await values(one), { f0: '40,1', f1: '20:20' });
  await bench.own.add([file('at-22.xlsx', await status('22:40', '97,9'))]);
  const { newer } = await bench.view();
  assert.equal(newer.instead[0].graphics, 2);
  await bench.own.takeNewer(newer.id, newer.instead[0].id);
  assert.deepEqual(await values(one), { f0: '97,9', f1: '22:40' });
  // Without the name the file is not offered.
  await bench.own.add([file('at-23.xlsx', await workbook({ Status: [['Rehearsal'], ['Counted', '99']], People: PEOPLE }))]);
  assert.equal((await bench.view()).newer, null);
  assert.match((await bench.view()).notice, /other names: Status\./);
});

/** Results with the time of the count beside them, in two sheets of one file. */
const counted = (time, share, points) => workbook({ Results: [['Name', 'Role'], ['Foxes', points]], Status: [[`Situation ${time}`], ['Counted %', share], ['Updated', time]] });
/** @param {object} [beside] how the agent connected the second sheet, or nothing when it only typed its values */
async function count(beside) {
  page('results', [['f0', 'textfield', 'Name', 'Foxes'], ['f1', 'textfield', 'Role', '28'], ['f2', 'textfield', 'Share', '38.4 %'], ['f3', 'textfield', 'Time', '20:15']]);
  await bench.settled();
  const at = file('at 20.xlsx', await counted('20:15', '38.4', '28'));
  await bench.own.add([at]);
  fs.writeFileSync(path.join(project, 'material', 'data.json'), JSON.stringify({ results: { table: 'at 20 Results.csv', row: { column: 'Name', value: 'Foxes' }, ...(beside && { beside }) } }));
  return at;
}
const instead = async () => { const { newer } = await bench.view(); await bench.own.takeNewer(newer.id, newer.instead[0].id); await bench.settled(); };

test('a graphic takes a few values from a second sheet beside its table, and all of it follows a newer file', async () => {
  const at = await count({ table: 'at 20 Status.csv', cells: { f2: 'Counted %', f3: 'Updated' } });
  fs.writeFileSync(at, await counted('20:20', '41.0', '30'));
  await bench.own.refresh('at 20 Results.csv');
  await bench.own.refresh('at 20 Status.csv');
  assert.deepEqual(await values('results'), { f0: 'Foxes', f1: '30', f2: '41.0', f3: '20:20' });
  await bench.own.add([file('at 22.xlsx', await counted('22:40', '97.9', '33'))]);
  assert.equal((await bench.view()).newer.instead[0].graphics, 1);
  await instead();
  assert.deepEqual(await values('results'), { f0: 'Foxes', f1: '33', f2: '97.9', f3: '22:40' });
  assert.equal((await bench.view()).notice, '1 graphic is connected to at 22.xlsx now.');
  await bench.undo();
  assert.deepEqual([await values('results'), linked().results.beside.table], [{ f0: 'Foxes', f1: '30', f2: '41.0', f3: '20:20' }, 'at 20 Status.csv']);
  // What a person wrote belongs to the sheet that gives it, and stays.
  await bench.own.byHand(bench.project, 'results', () => bench.setText({ graphic: 'results', selector: '#f3', text: 'soon' }));
  assert.deepEqual([linked().results.hand, linked().results.beside.hand], [undefined, { f3: 'soon' }]);
  await instead();
  assert.deepEqual(await values('results'), { f0: 'Foxes', f1: '33', f2: '97.9', f3: 'soon' });
  assert.match((await bench.view()).notice, /keeps what was changed by hand: Time\./);
});

test('without its second sheet a graphic keeps its table, and the other way round', async () => {
  await count({ table: 'at 20 Status.csv', cells: { f2: 'Counted %' } });
  bench.own.drop('at 20 Status.csv');
  await bench.own.erase('at 20 Status.csv');
  assert.deepEqual([linked().results.table, linked().results.beside], ['at 20 Results.csv', undefined]);
  await bench.undo();
  bench.own.drop('at 20 Results.csv');
  await bench.own.erase('at 20 Results.csv');
  assert.deepEqual(linked().results, { table: 'at 20 Status.csv', cells: { f2: 'Counted %' } });
});

test('another table chosen in the menu takes the second sheet of its file along, or says what is still the old one', async () => {
  await count({ table: 'at 20 Status.csv', cells: { f2: 'Counted %', f3: 'Updated' } });
  await bench.own.add([file('at 22.xlsx', await counted('22:40', '97.9', '33'))]);
  await bench.own.follow('results', 'at 22 Results.csv');
  assert.deepEqual([await values('results'), linked().results.beside.table], [{ f0: 'Foxes', f1: '33', f2: '97.9', f3: '22:40' }, 'at 22 Status.csv']);
  await bench.own.add([file('alone.csv', 'Name,Role\nFoxes,40\n')]);
  await bench.own.follow('results', 'alone.csv');
  assert.deepEqual(await values('results'), { f0: 'Foxes', f1: '40', f2: '97.9', f3: '22:40' });
  assert.match((await bench.view()).notice, /Still from at 22\.xlsx, Status: Share and Time\./);
  // Back to a file that has both, by way of one that had not.
  await bench.own.follow('results', 'at 20 Results.csv');
  assert.deepEqual([await values('results'), linked().results.beside.table], [{ f0: 'Foxes', f1: '28', f2: '38.4', f3: '20:15' }, 'at 20 Status.csv']);
});

test('a newer file for the first table alone says that the second is still the old one', async () => {
  page('results', [['f0', 'textfield', 'Name', 'Foxes'], ['f1', 'textfield', 'Role', '28'], ['f2', 'textfield', 'Share', '38.4']]);
  await bench.settled();
  await bench.own.add([file('results 20.csv', 'Name,Role\nFoxes,28\n'), file('status 20.csv', 'Counted %,38.4\nUpdated,20:15\n')]);
  fs.writeFileSync(path.join(project, 'material', 'data.json'), JSON.stringify({ results: { table: 'results 20.csv', row: { column: 'Name', value: 'Foxes' }, beside: { table: 'status 20.csv', cells: { f2: 'Counted %' } } } }));
  await bench.own.add([file('results 22.csv', 'Name,Role\nFoxes,33\n')]);
  const { newer } = await bench.view();
  await bench.own.takeNewer(newer.id, newer.instead.find(({ name }) => name === 'results 20.csv').id);
  assert.deepEqual(await values('results'), { f0: 'Foxes', f1: '33', f2: '38.4' });
  assert.match((await bench.view()).notice, /Still from status 20\.csv: Share\./);
});

test('Refresh reads the second table of a graphic too, also when it is another file', async () => {
  const at = await count();
  const more = file('time.xlsx', await workbook({ Status: [['Counted %', '38.4'], ['Updated', '20:15']] }));
  await bench.own.add([more]);
  const second = (await bench.view()).tables.map(({ name }) => name).find((name) => name.startsWith('time'));
  const links = linked();
  links.results.beside = { table: second, cells: { f2: 'Counted %', f3: 'Updated' } };
  fs.writeFileSync(path.join(project, 'material', 'data.json'), JSON.stringify(links));
  fs.writeFileSync(at, await counted('20:20', '41.0', '30'));
  fs.writeFileSync(more, await workbook({ Status: [['Counted %', '41.0'], ['Updated', '20:20']] }));
  await bench.own.refresh('at 20 Results.csv');
  assert.deepEqual(await values('results'), { f0: 'Foxes', f1: '30', f2: '41.0', f3: '20:20' });
  await bench.undo();
  assert.deepEqual(await values('results'), { f0: 'Foxes', f1: '28', f2: '38.4 %', f3: '20:15' });
  // Without that file the rest is still read, and the person hears it.
  fs.rmSync(more);
  await bench.own.refresh('at 20 Results.csv');
  assert.equal((await values('results')).f1, '30');
  assert.match((await bench.view()).notice, /its values? stay|stays? as it was|What it had stays/);
});

test('a replaced text that a cue still says is remembered for a text typed on the picture, and through another name', async () => {
  const one = 'topic';
  page(one, [['f0', 'textfield', 'Topic', 'Maya']]);
  await bench.create('Other');
  await bench.open((await bench.projects.list()).find(({ name }) => name === 'News').id);
  fs.writeFileSync(path.join(project, 'rundown.json'), JSON.stringify({ cues: [{ graphic: one, values: { f0: 'Maya' } }, { graphic: one, label: 'Two' }] }));
  await bench.setText({ graphic: one, selector: '#f0', text: 'Aino' });
  await bench.renameGraphic(one, 'Board');
  await bench.settled();
  const now = { Board: await values(one) };
  assert.deepEqual(stillOld(await readRundown(project), bench.project.still, now), [{ title: 'Board', label: 'Board', text: 'Maya' }]);
});

test('values of the older file that an agent only typed are named after a newer one', async () => {
  await count();
  await bench.own.add([file('at 22.xlsx', await counted('22:40', '97.9', '33'))]);
  await instead();
  assert.deepEqual(await values('results'), { f0: 'Foxes', f1: '33', f2: '38.4 %', f3: '20:15' });
  assert.match((await bench.view()).notice, /Still from the older file in results: Share \(38\.4 %\) and Time \(20:15\)\. Type the new values, or ask the agent to connect them\.$/);
});

test('after a refresh the graphics that still show the old name are named', async () => {
  const [one, two] = await graphics();
  await bench.own.add([file('teams.csv', 'Nr,Name,Role\n1,Icebreakers,Visitors\n')]);
  await bench.own.follow(one, 'teams.csv');
  await bench.setText({ graphic: two, selector: '#f1', text: 'Foxes against Icebreakers' });
  file('teams.csv', 'Nr,Name,Role\n1,Icebears,Visitors\n');
  await bench.own.refresh('teams.csv');
  const { notice, graphics: all } = await bench.view();
  assert.equal(notice, `“Icebreakers” is still in ${all.find(({ name }) => name === two).title}.`);
  assert.equal((await values(two)).f1, 'Foxes against Icebreakers');
  await bench.own.refresh('teams.csv');
  assert.match((await bench.view()).notice, /Nothing new/);
  // Also after a newer file, while the older one stays in the project.
  await bench.own.add([file('teams-2.csv', 'Nr,Name,Role\n1,Foxes,Visitors\n')]);
  await bench.setText({ graphic: two, selector: '#f1', text: 'Icebears' });
  const { newer } = await bench.view();
  await bench.own.takeNewer(newer.id, newer.instead[0].id);
  assert.equal((await values(one)).f0, 'Foxes');
  assert.match((await bench.view()).notice, /“Icebears” is still in /);
});

test('the only cue of a graphic says what a refresh, another row and a newer file brought', async () => {
  const [one, two] = await graphics();
  await bench.own.add([file('teams.csv', 'Nr,Name,Role\n1,Icebreakers,Visitors\n2,Wolves,Home\n')]);
  await bench.own.follow(one, 'teams.csv');
  await bench.own.follow(two, 'teams.csv');
  const title = (name) => bench.graphics.find((graphic) => graphic.name === name).title;
  const order = path.join(project, 'rundown.json');
  const cues = () => JSON.parse(fs.readFileSync(order, 'utf8')).cues.map((cue) => cue.values);
  // The second graphic has two cues, and nobody can tell which one is meant.
  fs.writeFileSync(order, JSON.stringify({ cues: [{ graphic: title(one), label: 'Visitors', values: { f0: 'Icebreakers', f1: 'Tonight' } }, { graphic: title(two), label: 'A', values: { f0: 'Icebreakers' } }, { graphic: title(two), label: 'B', values: { f0: 'Lynx' } }] }));
  file('teams.csv', 'Nr,Name,Role\n1,Icebears,Visitors\n2,Wolves,Home\n');
  await bench.own.refresh('teams.csv');
  const others = [{ f0: 'Icebreakers' }, { f0: 'Lynx' }];
  assert.deepEqual(cues(), [{ f0: 'Icebears', f1: 'Tonight' }, ...others]);
  await bench.undo();
  assert.deepEqual([(await values(one)).f0, cues()[0].f0], ['Icebreakers', 'Icebreakers']);
  await bench.own.refresh('teams.csv');
  await bench.own.row(one, 2);
  assert.deepEqual(cues()[0], { f0: 'Wolves', f1: 'Tonight' });
  await bench.own.add([file('teams-2.csv', 'Nr,Name,Role\n1,Icebears,Visitors\n2,Foxes,Home\n')]);
  const { newer } = await bench.view();
  await bench.own.takeNewer(newer.id, newer.instead[0].id);
  assert.deepEqual(cues(), [{ f0: 'Foxes', f1: 'Tonight' }, ...others]);
});

/** A graphic of a page with these fields: [field, type, title, value, items]. */
function page(name, fields) {
  const all = fields.map(([field, ftype, title, value, items]) => ({ field, ftype, title, value, ...(items && { items: items.map((one) => ({ text: one, value: one.toLowerCase() })) }) }));
  fs.mkdirSync(path.join(project, name, 'css'), { recursive: true });
  fs.writeFileSync(path.join(project, name, 'css', 'template.css'), '');
  fs.writeFileSync(path.join(project, name, 'index.html'), `<html><head><title>${name}</title><script id="spx-template-definition">window.SPXGCTemplateDefinition = ${JSON.stringify({ DataFields: all })};</script></head><body>${all.map(({ field, value }) => `<b id="${field}">${value}</b>`).join('')}</body></html>`);
}
/** A match evening: two graphics with both teams, a menu with them, and a line-up as a table. */
async function match() {
  page('bug', [['f0', 'textfield', 'Home', 'Lynx'], ['f1', 'textfield', 'Away', 'Icebreakers'], ['f2', 'dropdown', 'Side', 'left', ['Left', 'Right']]]);
  page('break', [['f0', 'textfield', 'Away', 'Icebreakers'], ['f1', 'textarea', 'Note', 'Back soon\nThank you']]);
  page('goal', [['f0', 'dropdown', 'Team', 'lynx', ['Lynx', 'Icebreakers']], ['f1', 'textfield', 'Player', 'Lynx']]);
  page('lines', [1, 2, 3, 4].flatMap((n) => [[`f${2 * n}`, 'textfield', `Player ${n}: name`, `Name ${n}`], [`f${2 * n + 1}`, 'number', `Player ${n}: number`, String(n)]]));
  await bench.create('Other');
  await bench.open((await bench.projects.list()).find(({ name }) => name === 'News').id);
  return (await bench.own.showSheet()).file;
}
/** Changes cells of an Excel file: "B3" to a text, or to null to empty it. */
async function type(at, sheet, cells) {
  const zip = await JSZip.loadAsync(fs.readFileSync(at));
  const name = `xl/worksheets/sheet${sheet}.xml`;
  let xml = await zip.file(name).async('string');
  for (const [cell, to] of Object.entries(cells)) {
    const now = new RegExp(`<c r="${cell}"[^>]*?(/>|>.*?</c>)`);
    assert.match(xml, now, cell);
    xml = xml.replace(now, to === null ? `<c r="${cell}"/>` : to.startsWith('<') ? to : `<c r="${cell}" t="inlineStr"><is><t>${to}</t></is></c>`);
  }
  zip.file(name, xml);
  fs.writeFileSync(at, await zip.generateAsync({ type: 'nodebuffer' }));
}
const cellsOf = async (at) => (await readTables(at, [{ tab: 'Texts' }]))[0].rows;
const notice = async () => (await bench.view()).notice;

test('one spreadsheet holds the words of all graphics, and a refresh fills them in one step', async () => {
  const at = await match();
  assert.match(at, /Spreadsheets.News show\.xlsx$/);
  assert.deepEqual(await cellsOf(at), [
    ['What', 'Text', 'Shown in', 'NoaCG number'],
    ['Away', 'Icebreakers', 'break, bug', '1'], ['Note', 'Back soon\nThank you', 'break', '2'], ['Home', 'Lynx', 'bug', '3'], ['Player', 'Lynx', 'goal', '4'], ['Side (Left, Right)', 'Left', 'bug', '5'], ['Team (Lynx, Icebreakers)', 'Lynx', 'goal', '6'],
  ]);
  assert.deepEqual((await readTables(at, [{ tab: 'lines' }]))[0].rows.slice(0, 2), [['NoaCG table', 'Name', 'Number'], ['Player 1', 'Name 1', '1']]);
  await bench.own.refreshShow();
  assert.match(await notice(), /^Nothing new in News show\.xlsx\.$/);

  fs.writeFileSync(path.join(project, 'rundown.json'), JSON.stringify({ cues: [{ graphic: 'bug', label: 'Bug', values: { f1: 'Icebreakers' } }, { graphic: 'break', label: 'First', values: { f0: 'Icebreakers' } }, { graphic: 'break', label: 'Second', values: {} }] }));
  await type(at, 1, { B2: 'Bears', B3: 'One &amp; two', B6: 'Right' });
  await type(at, 2, { B2: 'Aino', C2: '<c r="C2"><v>77</v></c>' });
  // Any of its graphics reads the whole file.
  await bench.own.refreshFrom('lines');
  const all = async () => [(await values('bug')), (await values('break')), (await values('goal')).f1, (await values('lines')).f2, (await values('lines')).f3];
  const after = [{ f0: 'Lynx', f1: 'Bears', f2: 'right' }, { f0: 'Bears', f1: 'One & two' }, 'Lynx', 'Aino', '77'];
  assert.deepEqual(await all(), after);
  assert.equal(await notice(), 'Changed break, bug, and lines. The cue “First” still says “Icebreakers”. “Icebreakers” is still in goal.');
  assert.deepEqual(bench.project.still, [{ title: 'break', label: 'First', text: 'Icebreakers' }]);
  assert.equal(JSON.parse(fs.readFileSync(path.join(project, 'rundown.json'), 'utf8')).cues[0].values.f1, 'Bears');
  await bench.undo();
  assert.deepEqual((await all()).slice(0, 2), [{ f0: 'Lynx', f1: 'Icebreakers', f2: 'left' }, { f0: 'Icebreakers', f1: 'Back soon\nThank you' }]);
  // Undo, and the file is read again.
  await bench.own.refreshShow();
  assert.deepEqual(await all(), after);
});

test('in the spreadsheet of a show a cell that changed wins over what was typed on the picture', async () => {
  const at = await match();
  await bench.setText({ graphic: 'bug', selector: '#f1', text: 'ICE' });
  await bench.own.refreshShow();
  assert.deepEqual([(await values('bug')).f1, await notice()], ['ICE', 'bug keeps what was changed by hand: Away.']);
  await type(at, 1, { B2: 'Bears' });
  await bench.own.refreshShow();
  assert.deepEqual([(await values('bug')).f1, (await values('break')).f0], ['Bears', 'Bears']);
});

test('a broken cell, a lost number and a moved word change nothing, and an emptied text empties it', async () => {
  const at = await match();
  await type(at, 1, { B2: '<c r="B2" t="e"><f>X</f><v>#REF!</v></c>', B4: null, B7: 'Bears' });
  await type(at, 2, { B3: '<c r="B3" t="e"><v>#N/A</v></c>', B2: 'Aino' });
  await bench.own.refreshShow();
  assert.deepEqual([(await values('bug')), (await values('break')).f0, (await values('goal')).f0, (await values('lines')).f2], [{ f0: '', f1: 'Icebreakers', f2: 'left' }, 'Icebreakers', 'lynx', 'Name 1']);
  assert.match(await notice(), /^Changed bug\. B2 has an error in it.*The sheet “lines” has an error in B3.*goal: “Team” cannot be “Bears” \(B7\), so it stays\./);

  // A row that was copied, one without a number, and one beside another name.
  await bench.undo();
  const [head, ...rows] = await cellsOf(at);
  const write = async (all) => { const zip = await JSZip.loadAsync(fs.readFileSync(at)); const cell = (text, at) => `<c r="${at}" t="inlineStr"><is><t xml:space="preserve">${text}</t></is></c>`; zip.file('xl/worksheets/sheet1.xml', `<worksheet><sheetData>${all.map((row, r) => `<row r="${r + 1}">${row.map((text, c) => cell(text, `${'ABCD'[c]}${r + 1}`)).join('')}</row>`).join('')}</sheetData></worksheet>`); fs.writeFileSync(at, await zip.generateAsync({ type: 'nodebuffer' })); };
  const row = (number, text, more = {}) => [more.what ?? rows.find(([, , , one]) => one === number)[0], text, '', more.number ?? number];
  await write([head, row('1', 'Bears'), row('1', 'Wolves'), row('3', 'Owls', { number: '' }), row('4', 'Owls', { what: 'Home' }), row('5', 'Right')]);
  await bench.own.refreshShow();
  assert.deepEqual([await values('bug'), (await values('break')).f0, (await values('goal')).f1], [{ f0: 'Lynx', f1: 'Icebreakers', f2: 'right' }, 'Icebreakers', 'Lynx']);
  assert.match(await notice(), /B4 has no NoaCG number.*B5 is no longer beside “Player”.*“Away” stands twice.*3 rows are not in the spreadsheet any more/);
});

test('words that moved to other rows without their numbers are asked about', async () => {
  page('guests', ['Aino', 'Lee', 'Kim'].map((name, i) => [`f${i}`, 'textfield', `Guest ${i + 1}`, name]));
  page('other', [['f0', 'textfield', 'Name', 'Host']]);
  await bench.create('Other');
  await bench.open((await bench.projects.list()).find(({ name }) => name === 'News').id);
  const { file: at } = await bench.own.showSheet();
  await type(at, 1, { B2: 'Kim', B3: 'Aino', B4: 'Lee' });
  await bench.own.refreshShow();
  assert.deepEqual(await values('guests'), { f0: 'Aino', f1: 'Lee', f2: 'Kim' });
  assert.match((await bench.view()).book.asks.text, /sorted without their numbers/);
  await bench.own.showSheet('sorted');
  assert.deepEqual(await values('guests'), { f0: 'Kim', f1: 'Aino', f2: 'Lee' });
  assert.equal((await bench.view()).book.asks, null);
  await bench.own.refreshShow();
  assert.match(await notice(), /Nothing new/);
  // Two that change places are no question.
  await type(at, 1, { B2: 'Aino', B3: 'Kim' });
  await bench.own.refreshShow();
  assert.deepEqual(await values('guests'), { f0: 'Aino', f1: 'Kim', f2: 'Lee' });
});

test('a new spreadsheet for a show loses no words, and one of another project is refused', async () => {
  const at = await match();
  page('late', [['f0', 'textfield', 'Away', 'Icebreakers']]);
  // The agent made another field of it.
  page('break', [['f0', 'textfield', 'Period', '2'], ['f1', 'textarea', 'Note', 'Back soon\nThank you']]);
  await bench.create('Third');
  await bench.open((await bench.projects.list()).find(({ name }) => name === 'News').id);
  assert.deepEqual([(await bench.view()).book.label, (await bench.view()).book.fills.includes('late')], ['News show.xlsx', false]);
  await type(at, 1, { B2: 'Bears' });
  await assert.rejects(bench.own.showSheet(), /has words that are not here yet\. Press "Refresh" first/);
  await bench.own.refreshShow();
  assert.deepEqual([(await values('bug')).f1, await values('break'), (await values('late')).f0], ['Bears', { f0: '2', f1: 'Back soon\nThank you' }, 'Icebreakers']);
  assert.match(await notice(), /break has other fields now.*Not in the spreadsheet: late\..*“Icebreakers” is still in goal and late\./);
  assert.equal((await bench.own.rows('break')).sheet.old, true);
  const { file: next } = await bench.own.showSheet();
  assert.match(next, /News show 2\.xlsx$/);
  assert.equal((await bench.own.rows('late')).sheet.label, 'News show 2.xlsx');

  // The file is gone: asked once, and a new one is made.
  fs.rmSync(next);
  assert.equal(await bench.own.showSheet(), null);
  assert.match((await bench.view()).book.asks.text, /is not where it was/);
  const { file: third } = await bench.own.showSheet('new');
  assert.notEqual(third, at);

  // An older copy brings old words back, and says which.
  const copy = path.join(root, 'from', 'mine.xlsx');
  fs.mkdirSync(path.dirname(copy), { recursive: true });
  fs.copyFileSync(third, copy);
  await type(copy, 1, { B2: 'Owls' });
  await bench.own.add([copy]);
  assert.match(await notice(), /^Changed break\. “2” is “Owls” now\./);
  assert.equal((await bench.own.rows('bug')).sheet.label, 'mine.xlsx');

  await bench.create('Fourth');
  await bench.own.add([copy]);
  assert.match(await notice(), /made for another project/);
});

test('graphics with a spreadsheet of their own are taken into the one for the show, with what was typed there', async () => {
  const one = await bracket();
  page('bug', [['f0', 'textfield', 'Away', 'Icebreakers']]);
  page('table', [['f0', 'textfield', 'Name', 'Aino']]);
  await bench.create('Third');
  await bench.open((await bench.projects.list()).find(({ name }) => name === 'News').id);
  await bench.own.add([file('t.csv', 'Name\nLee\n')]);
  await bench.own.follow('table', 't.csv');
  const { file: at } = await bench.own.sheetFor(one);
  const rows = (await readTable({ file: at })).rows;
  fs.writeFileSync(at, await xlsxFile([rows[0], ['Semi-final 1, Upper', 'Serral', '3'], ...rows.slice(2)]));
  assert.equal(await bench.own.showSheet(), null);
  assert.match((await bench.view()).book.asks.text, /bracket has a spreadsheet of its own/);
  const { file: show } = await bench.own.showSheet('take');
  assert.equal((await values(one)).f1, 'Serral');
  assert.equal((await readTables(show, [{ tab: 'bracket' }]))[0].rows[1][1], 'Serral');
  assert.match(await notice(), /table \(t\.csv\) follows another table and is not in it\./);
  assert.equal(fs.existsSync(at), true);
});

/** Opens the project again, so that it knows graphics that were written there. */
async function again() {
  const { name } = (await bench.view()).project;
  await bench.create('Another');
  await bench.open((await bench.projects.list()).find((one) => one.name === name).id);
}
/** A copy of a file with another name, as a colleague sends it. */
function copyOf(at, name = 'mine.xlsx') {
  const to = path.join(root, 'from', name);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(at, to);
  return to;
}

test('the spreadsheet of a show leaves a graphic to the table that it follows', async () => {
  await match();
  await bench.own.add([file('t.csv', 'Home,Away\nOwls,Wolves\n')]);
  await bench.own.follow('bug', 't.csv');
  await bench.own.refreshShow();
  assert.deepEqual([(await values('bug')).f0, (await values('bug')).f1], ['Owls', 'Wolves']);
  assert.match(await notice(), /^bug \(t\.csv\) follows another table, so it stays\.$/);
  assert.match((await bench.own.showSheet()).file, /News show 2\.xlsx$/);
});

test('a chosen version keeps its own words in the spreadsheet of a show, and a removed graphic is named', async () => {
  page('goal', [['f0', 'textfield', 'Head', 'Old look']]);
  page('goal-version-2', [['f0', 'textfield', 'Head', 'New look'], ['f1', 'textfield', 'Foot', 'Small']]);
  page('bug', [['f0', 'textfield', 'Home', 'Lynx']]);
  await again();
  const { file: at } = await bench.own.showSheet();
  const row = async (word) => `B${(await cellsOf(at)).findIndex(([, one]) => one === word) + 1}`;
  await bench.keepVersion('goal-version-2');
  await bench.own.refreshShow();
  assert.deepEqual([(await values('goal')).f0, await notice()], ['New look', 'goal is in the spreadsheet, but not in the project any more.']);
  await type(at, 1, { [await row('Small')]: 'Large' });
  await bench.own.refreshShow();
  assert.equal((await values('goal')).f1, 'Large');
  // Another graphic with the folder of one that was removed takes nothing, also from a copy.
  await bench.removeGraphic('goal');
  page('goal', [['f0', 'textfield', 'Head', 'Another']]);
  await again();
  await bench.own.add([copyOf(at)]);
  assert.equal((await values('goal')).f0, 'Another');
  assert.match(await notice(), /Not in the spreadsheet: goal\./);
});

test('a copy with moved words is asked about and then read, and Undo gives the file before', async () => {
  page('guests', ['Aino', 'Lee', 'Kim'].map((name, i) => [`f${i}`, 'textfield', `Guest ${i + 1}`, name]));
  page('other', [['f0', 'textfield', 'Name', 'Host']]);
  await again();
  const { file: at } = await bench.own.showSheet();
  page('late', [['f0', 'textfield', 'Name', 'Late']]);
  page('color', [['f0', 'color', 'Color', '#ffffff']]);
  await again();
  const copy = copyOf(at);
  await type(copy, 1, { B2: 'Kim', B3: 'Aino', B4: 'Lee' });
  await bench.own.add([copy]);
  assert.match((await bench.view()).book.asks.text, /mine\.xlsx/);
  assert.equal((await bench.view()).book.label, 'News show.xlsx');
  await bench.own.showSheet('sorted');
  assert.deepEqual([(await values('guests')).f0, (await bench.view()).book.label], ['Kim', 'mine.xlsx']);
  assert.match(await notice(), /Not in the spreadsheet: late\./);
  assert.deepEqual((await bench.view()).book.fills.toSorted(), ['guests', 'other']);
  await bench.undo();
  assert.deepEqual([(await values('guests')).f0, (await bench.view()).book.label], ['Aino', 'News show.xlsx']);
  // A new file that was made in the meantime stays when an earlier step is undone.
  await bench.setText({ graphic: 'other', selector: '#f0', text: 'Guest' });
  await bench.own.showSheet();
  await bench.undo();
  assert.deepEqual([(await values('other')).f0, (await bench.view()).book.label], ['Host', 'News show 2.xlsx']);
});

test('a row that a sheet of the show does not have any more is named', async () => {
  const at = await match();
  await type(at, 2, { A2: 'Goalie', B2: 'Aino' });
  await bench.own.refreshShow();
  assert.equal((await values('lines')).f2, 'Name 1');
  assert.match(await notice(), /^Not found in the sheet “lines”: Player 1: name and Player 1: number\. What it filled stays\.$/);
});

test('what was typed on the picture stays while its cell is broken, and after the agent changed it', async () => {
  const at = await match();
  await bench.setText({ graphic: 'bug', selector: '#f1', text: 'ICE' });
  await type(at, 1, { B2: '<c r="B2" t="e"><f>X</f><v>#REF!</v></c>' });
  await bench.own.refreshShow();
  await type(at, 1, { B2: 'Icebreakers' });
  await bench.own.refreshShow();
  assert.equal((await values('bug')).f1, 'ICE');
  // The cell still says what it said, whatever stood in the graphic before.
  page('break', [['f0', 'textfield', 'Away', 'By the agent'], ['f1', 'textarea', 'Note', 'Back soon\nThank you']]);
  await bench.setText({ graphic: 'break', selector: '#f0', text: 'IBK' });
  await bench.own.refreshShow();
  assert.equal((await values('break')).f0, 'IBK');
  await type(at, 1, { B2: 'Bears' });
  await bench.own.refreshShow();
  await bench.undo();
  await type(at, 1, { B2: 'Icebreakers' });
  await bench.own.refreshShow();
  assert.deepEqual([(await values('bug')).f1, (await values('break')).f0], ['ICE', 'IBK']);
});

/** The fields of a match in a bracket, as an agent names them. */
const games = (names, scores, more = []) => [...names.flatMap((name, i) => [[`n${i}`, 'textfield', `Game ${i + 1}: name`, name], [`s${i}`, 'number', `Game ${i + 1}: score`, scores[i]]]), ...more];

test('a table that several graphics show is typed once, and one with another score is named', async () => {
  const names = ['Vantar', 'Mirelle', 'Okto', 'Skarnox'];
  const scores = ['3', '1', '2', '3'];
  page('bracket', games(names, scores, [['e', 'textfield', 'Event', 'Evening'], ['w', 'number', 'Wins needed', '3'], ['x', 'textfield', 'Note', '']]));
  page('winner', games(names, scores, [['e', 'textfield', 'Event', 'Evening'], ['w', 'number', 'Wins needed', '3'], ['x', 'textfield', 'Note', '']]));
  page('names', names.map((name, i) => [`k${i}`, 'textfield', `Game ${i + 1}: name`, name]).concat([['c', 'textfield', 'Caption', 'Tonight'], ['d', 'textfield', 'Place', 'Hall']]));
  page('strict', games(names, ['3', '1', '2', '0']));
  // Three times the same word is no table that both have.
  page('open', games(['TBD', 'TBD', 'TBD', 'TBD'], ['', '', '', '']));
  page('open-2', games(['TBD', 'TBD', 'TBD', 'TBD'], ['', '', '', '']));
  await again();
  const { file: at } = await bench.own.showSheet();
  const said = await notice();
  assert.match(said, /One table is typed once for bracket, winner, and names\./);
  assert.match(said, /strict has another value than bracket \(Game 4: score\), so it is typed apart\./);
  assert.deepEqual((await cellsOf(at)).map(([what, , where]) => [what, where]).slice(1, 6), [['Event', 'bracket, winner'], ['Wins needed', 'bracket, winner'], ['Note', 'bracket'], ['Caption', 'names'], ['Place', 'names']]);
  const [{ rows }] = await readTables(at, [{ tab: 'bracket and 2 more' }]);
  assert.deepEqual([rows[1], rows.at(-1)[1]], [['Game 1', 'Vantar', '3'], 'bracket, winner, names']);
  await bench.own.refreshShow();
  assert.match(await notice(), /^Nothing new/);

  await type(at, 2, { B2: 'Luma', C2: null });
  await bench.own.refreshShow();
  const first = async (name) => { const { n0, s0 } = await values(name); return [n0, s0]; };
  assert.deepEqual([await first('bracket'), await first('winner'), (await values('names')).k0, await first('strict')], [['Luma', ''], ['Luma', ''], 'Luma', ['Vantar', '3']]);
  assert.match(await notice(), /strict shows this table too, but is typed apart, and nothing changed there\./);
  await bench.undo();
  assert.deepEqual(await first('winner'), ['Vantar', '3']);
});

test('a graphic that contradicts one of those in a sheet does not join it, and a score with a button is named', async () => {
  const names = ['Vantar', 'Mirelle', 'Okto', 'Skarnox'];
  page('a', games(names, ['3', '1', '2', '3']));
  // It has no scores, so it agrees with both.
  page('b', names.map((name, i) => [[`n${i}`, 'textfield', `Game ${i + 1}: name`, name], [`t${i}`, 'textfield', `Game ${i + 1}: team`, `Team ${i}`]]).flat());
  page('c', games(names, ['0', '0', '0', '0']));
  // One title as a number here and as a text there is not one cell.
  page('d', games(names, ['3', '1', '2', '3']).map((field) => (field[0] === 's0' ? ['s0', 'textfield', ...field.slice(2)] : field)));
  await again();
  const { file: at } = await bench.own.showSheet();
  assert.match(await notice(), /typed once for a and b\..*c has 4 other values than a.*d has another value than a \(Game 1: score\)/);
  for (const tab of ['a and 1 more', 'c', 'd']) assert.ok((await readTables(at, [{ tab }]))[0].rows, tab);
});

test('graphics that show only some names of a table never stop the spreadsheet, and one with another name is named', async () => {
  const names = ['Vantar', 'Mirelle', 'Okto', 'Skarnox'];
  const strap = (all) => page('strap', all.map((name, i) => [`k${i}`, 'textfield', `Game ${i + 1}: name`, name]));
  page('a', games(names, ['3', '1', '2', '3']));
  page('c', games(names, ['0', '0', '0', '0']));
  strap([...names.slice(0, 3), 'Haneul']);
  await again();
  fs.rmSync((await bench.own.showSheet()).file);
  page('c', games(names, ['3', '1', '2', '3']));
  await again();
  assert.equal(await bench.own.showSheet(), null);
  const { file: at } = await bench.own.showSheet('new');
  assert.match(await notice(), /typed once for a and c\. strap has another value than a \(Game 4: name\), so it is typed apart\./);
  const row = (await readTables(at, [{ tab: 'a and 1 more' }]))[0].rows.findIndex(([, name]) => name === 'Vantar') + 1;
  await type(at, 2, { [`B${row}`]: 'Luma' });
  await bench.own.refreshShow();
  assert.deepEqual([(await values('c')).n0, (await values('strap')).k0], ['Luma', 'Vantar']);
  assert.match(await notice(), /strap shows this table too.*“Vantar” is still in strap\./);
});

test('a graphic of the show that is left behind with the old name is named, and a winner that moves on is not', async () => {
  const at = await match();
  await type(at, 1, { B4: 'Owls' });
  await bench.own.refreshShow();
  assert.equal(await notice(), 'Changed bug. “Lynx” is still in goal.');
  page('final', games(['Vantar', 'Mirelle', 'TBD', 'TBD'], ['3', '1', '', '']));
  await again();
  const { file: next } = await bench.own.showSheet();
  await type(next, 2, { B4: 'Vantar' });
  await bench.own.refreshShow();
  assert.deepEqual([(await values('final')).n2, await notice()], ['Vantar', 'Changed final.']);
});

test('Undo of a chosen version never leaves its words to the original, also after a new spreadsheet', async () => {
  page('goal', [['f0', 'textfield', 'Head', 'Old look']]);
  page('goal-version-2', [['f0', 'textfield', 'Head', 'New look']]);
  page('bug', [['f0', 'textfield', 'Home', 'Lynx']]);
  await again();
  await bench.own.showSheet();
  await bench.keepVersion('goal-version-2');
  await bench.undo();
  await bench.own.refreshShow();
  assert.deepEqual([(await values('goal')).f0, (await values('goal-version-2')).f0], ['Old look', 'New look']);
  await bench.redo();
  await bench.own.refreshShow();
  assert.equal((await values('goal')).f0, 'New look');
  await bench.own.showSheet();
  await bench.undo();
  await bench.own.refreshShow();
  assert.equal((await values('goal')).f0, 'Old look');
  assert.match(await notice(), /Not in the spreadsheet: goal/);
});

test('what is typed after an Undo stays, and a copy without new words is a step of its own', async () => {
  const at = await match();
  await type(at, 1, { B2: 'Bears' });
  await bench.own.refreshShow();
  await bench.undo();
  await bench.setText({ graphic: 'bug', selector: '#f1', text: 'ICE' });
  await bench.own.refreshShow();
  assert.deepEqual([(await values('bug')).f1, (await values('break')).f0], ['ICE', 'Bears']);
  await bench.own.add([copyOf(at)]);
  assert.equal((await bench.view()).book.label, 'mine.xlsx');
  await bench.undo();
  assert.deepEqual([(await bench.view()).book.label, (await values('break')).f0], ['News show.xlsx', 'Bears']);
  // A sheet emptied to nothing.
  const zip = await JSZip.loadAsync(fs.readFileSync(at));
  zip.file('xl/worksheets/sheet2.xml', '<worksheet><sheetData></sheetData></worksheet>');
  fs.writeFileSync(at, await zip.generateAsync({ type: 'nodebuffer' }));
  await bench.own.refreshShow();
  assert.match(await notice(), /The sheet “lines” is empty, so lines stays as it was\./);
});

test('a version made after the spreadsheet of a show takes no words of the original, unless both say the same', async () => {
  page('goal', [['f0', 'textfield', 'Head', 'Old look']]);
  page('bug', [['f0', 'textfield', 'Home', 'Lynx']]);
  await again();
  const { file: at } = await bench.own.showSheet();
  page('goal-version-2', [['f0', 'textfield', 'Head', 'New look']]);
  page('bug-version-2', [['f0', 'textfield', 'Home', 'Lynx']]);
  await again();
  await bench.keepVersion('goal-version-2');
  await bench.keepVersion('bug-version-2');
  await bench.own.refreshShow();
  assert.deepEqual([(await values('goal')).f0, await notice()], ['New look', 'Not in the spreadsheet: goal.']);
  await type(at, 1, { B2: 'Owls', B3: 'Owls' });
  await bench.own.refreshShow();
  assert.deepEqual([(await values('goal')).f0, (await values('bug')).f0], ['New look', 'Owls']);
});

test('a broken cell keeps what it said, for later versions and for what is typed meanwhile', async () => {
  page('goal', [['f0', 'textfield', 'Head', 'Old look']]);
  page('bug', [['f0', 'textfield', 'Home', 'Lynx']]);
  await again();
  const { file: at } = await bench.own.showSheet();
  const broken = (cell) => `<c r="${cell}" t="e"><f>X</f><v>#REF!</v></c>`;
  await type(at, 1, { B2: broken('B2'), B3: broken('B3') });
  await bench.own.refreshShow();
  page('goal-version-2', [['f0', 'textfield', 'Head', 'New look']]);
  page('bug', [['f0', 'textfield', 'Home', 'By the agent']]);
  await again();
  await bench.keepVersion('goal-version-2');
  await bench.setText({ graphic: 'bug', selector: '#f0', text: 'LYN' });
  await type(at, 1, { B2: 'Lynx', B3: 'Old look' });
  await bench.own.refreshShow();
  assert.deepEqual([(await values('goal')).f0, (await values('bug')).f0], ['New look', 'LYN']);

  // The same in a spreadsheet of one graphic, when a name is gone for a while.
  const one = await bracket();
  const { file: own } = await bench.own.sheetFor(one);
  await bench.own.refreshFrom(one);
  await type(own, 1, { A10: 'Heading' });
  await bench.own.refreshFrom(one);
  const html = path.join(project, one, 'index.html');
  fs.writeFileSync(html, fs.readFileSync(html, 'utf8').replaceAll('Playoffs', 'By the agent'));
  await bench.setText({ graphic: one, selector: '#f0', text: 'Cup' });
  await type(own, 1, { A10: 'Title' });
  await bench.own.refreshFrom(one);
  assert.equal((await values(one)).f0, 'Cup');
});

test('what is typed after Undo of another file stays, also with a spreadsheet of one graphic', async () => {
  const at = await match();
  const copy = copyOf(at);
  await type(copy, 1, { B2: 'Owls' });
  await bench.own.add([copy]);
  await bench.undo();
  await bench.setText({ graphic: 'bug', selector: '#f1', text: 'ICE' });
  await bench.own.refreshShow();
  assert.deepEqual([(await values('bug')).f1, (await bench.view()).book.label], ['ICE', 'News show.xlsx']);

  const one = await bracket();
  const { file: own } = await bench.own.sheetFor(one);
  const { rows } = await readTable({ file: own });
  const other = file('b.xlsx', await xlsxFile(rows.map((row) => row.map((cell) => cell.replace('Playoffs', 'Finals')))));
  await bench.own.add([other]);
  assert.equal((await values(one)).f0, 'Finals');
  await bench.undo();
  await bench.setText({ graphic: one, selector: '#f0', text: 'Cup' });
  await bench.own.refreshFrom(one);
  assert.equal((await values(one)).f0, 'Cup');
});

test('a graphic that several Undos bring back does not take words of a newer spreadsheet', async () => {
  page('goal', [['f0', 'textfield', 'Head', 'Old look']]);
  page('goal-version-2', [['f0', 'textfield', 'Head', 'New look']]);
  page('goal-version-3', [['f0', 'textfield', 'Head', 'Third look']]);
  page('bug', [['f0', 'textfield', 'Home', 'Lynx']]);
  await again();
  await bench.own.showSheet();
  await bench.removeGraphic('goal');
  await bench.keepVersion('goal-version-2');
  await bench.own.showSheet();
  await bench.undo();
  await bench.undo();
  await bench.own.refreshShow();
  assert.equal((await values('goal')).f0, 'Old look');
  assert.deepEqual((await bench.view()).book, { label: 'News show 2.xlsx', fills: ['bug'], asks: null });
});

test('another match beside the league table names no graphic, and neither do colors and choices', async () => {
  const [one, two] = await graphics();
  await bench.own.add([file('match.csv', 'Nr,Name,Role\n1,Foxes,Bears\n')]);
  await bench.own.add([file('league.csv', 'Place,Name,Role\n1,Foxes,Bears\n2,Wolves,Lynx\n')]);
  await bench.own.follow(one, 'match.csv');
  await bench.own.follow(two, 'league.csv');
  file('match.csv', 'Nr,Name,Role\n1,Wolves,Lynx\n');
  await bench.own.refresh('match.csv');
  assert.deepEqual([await values(one), await values(two), (await bench.view()).notice], [{ f0: 'Wolves', f1: 'Lynx' }, { f0: 'Foxes', f1: 'Bears' }, null]);
  // What is no text of the show is not looked at.
  await bench.own.follow(two, null);
  const page = path.join(project, two, 'index.html');
  fs.writeFileSync(page, fs.readFileSync(page, 'utf8').replace('"field":"f0","ftype":"textfield"', '"field":"f0","ftype":"dropdown"').replace('"value":"Foxes"', '"value":"Wolves"'));
  file('match.csv', 'Nr,Name,Role\n1,Owls,Lynx\n');
  await bench.own.refresh('match.csv');
  assert.deepEqual([(await values(one)).f0, (await values(two)).f0, (await bench.view()).notice], ['Owls', 'Wolves', null]);
});

test('a leftover row beside names does not stop the question about a newer file', async () => {
  const [one] = await graphics();
  await bench.own.add([file('a.xlsx', await workbook({ Status: [['Rehearsal 20:15'], ['Counted', '38']] }))]);
  const [table] = (await bench.view()).tables.map(({ name }) => name);
  fs.writeFileSync(path.join(project, 'material', 'data.json'), JSON.stringify({ [one]: { table, cells: { f0: 'Counted' }, row: { column: 'Rehearsal 20:15', value: 'Counted' } } }));
  await bench.own.add([file('b.xlsx', await workbook({ Status: [['Rehearsal 22:40'], ['Counted', '97']] }))]);
  const { newer } = await bench.view();
  await bench.own.takeNewer(newer.id, newer.instead[0].id);
  assert.equal((await values(one)).f0, '97');
  // Without one of its names, or with one twice, a file fills nothing here. Also when the first row is the same.
  const { table: now } = linked()[one];
  fs.writeFileSync(path.join(project, 'material', 'data.json'), JSON.stringify({ [one]: { table: now, cells: { f0: 'Counted', f1: 'Rehearsal 22:40' } } }));
  await bench.own.add([file('c.xlsx', await workbook({ Status: [['Rehearsal 23:10'], ['Counted', '99']] }))]);
  await bench.own.add([file('d.xlsx', await workbook({ Status: [['Rehearsal 22:40'], ['Counted', '99'], ['Counted', '98']] }))]);
  assert.equal((await bench.view()).newer, null);
});

test('two files that come one after the other are each asked about', async () => {
  const [one, two] = await graphics();
  const votes = (count) => `Title,Votes\n1,${count}\n`;
  await bench.own.add([file('people-1.csv', CSV), file('votes-1.csv', votes(5))]);
  await bench.own.follow(one, 'people-1.csv');
  fs.writeFileSync(path.join(project, 'material', 'data.json'), JSON.stringify({ ...linked(), [two]: { table: 'votes-1.csv', columns: { f0: 'Votes' }, row: { column: 'Title', value: '1' } } }));
  await bench.own.add([file('people-2.csv', CSV.replace('Coach', 'Judge'))]);
  await bench.own.add([file('votes-2.csv', votes(9))]);
  const asked = async () => (await bench.view()).newer;
  assert.equal((await asked()).name, 'people-2.csv');
  // What names nothing beside the connection changes nothing.
  fs.writeFileSync(path.join(project, 'material', 'data.json'), JSON.stringify({ ...linked(), [one]: { ...linked()[one], cells: {} } }));
  assert.equal((await asked()).name, 'people-2.csv');
  // A still newer one takes the place of that question.
  await bench.own.add([file('people-3.csv', CSV.replace('Coach', 'Mayor'))]);
  assert.equal((await asked()).name, 'votes-2.csv');
  await bench.own.takeNewer((await asked()).id, (await asked()).instead[0].id);
  assert.equal((await asked()).name, 'people-3.csv');
  await bench.own.takeNewer((await asked()).id, (await asked()).instead[0].id);
  assert.deepEqual([(await values(one)).f1, await asked()], ['Mayor', null]);
});

test('a value beside its name is told as unknown when the table before it is gone', async () => {
  const [one] = await graphics();
  await bench.own.add([file('a.csv', 'Updated,20:15\nSeats,200\n'), file('b.csv', 'Updated,22:40\nSeats,200\n')]);
  fs.writeFileSync(path.join(project, 'material', 'data.json'), JSON.stringify({ [one]: { table: 'a.csv', cells: { f0: 'Updated', f9: 'Gone' } } }));
  fs.rmSync(path.join(project, 'material', 'a.csv'));
  await bench.own.follow(one, 'b.csv');
  assert.deepEqual(await values(one), { f0: '22:40', f1: 'Host' });
});

test('a file of which only some sheets fit is not offered, and says which', async () => {
  const { one } = await evening();
  await bench.own.add([file('odd.xlsx', await workbook(results({ heads: ['Party', 'Seats'] })))]);
  const view = await bench.view();
  assert.equal(view.newer, null);
  assert.match(view.notice, /still follow results-20-15\.xlsx\. In odd\.xlsx these sheets are missing or have other names: Parties\./);
  assert.equal(linked()[one].table, 'results-20-15 Parties.csv');
  // Also when none of them fits.
  await bench.own.add([file('all-odd.xlsx', await workbook({ Parties: GUESTS, People: GUESTS }))]);
  assert.match((await bench.view()).notice, /In all-odd\.xlsx .*: Parties and People\./);
  // One that has nothing to do with it asks and says nothing, and neither does the same file again.
  await bench.own.add([file('guests.xlsx', await workbook({ Guests: GUESTS }))]);
  assert.deepEqual([(await bench.view()).newer, (await bench.view()).notice], [null, null]);
  await bench.own.add([path.join(root, 'from', 'results-20-15.xlsx')]);
  assert.equal((await bench.view()).newer, null);
});

test('a newer table that is chosen under a graphic keeps the connection that an agent made', async () => {
  const { one, two } = await evening();
  await bench.own.add([file('results-22-40.xlsx', await workbook(results(NEWER)))]);
  await bench.own.follow(one, 'results-22-40 Parties.csv');
  await bench.own.follow(two, 'results-22-40 People.csv');
  assert.deepEqual([await values(one), await values(two)], [{ f0: 'Maya', f1: 'South | 22\nNorth | 20' }, { f0: 'Lee', f1: '90' }]);
  assert.deepEqual(linked()[two], { table: 'results-22-40 People.csv', columns: { f0: 'Who', f1: 'Votes' }, row: { column: 'Who', value: 'Lee' } });
  // Every graphic has it now, so there is nothing left to ask.
  assert.equal((await bench.view()).newer, null);
});

test('a file that got more sheets is still the newer one', async () => {
  const [one] = await graphics();
  await bench.own.add([file('people.xlsx', await workbook({ People: PEOPLE }))]);
  await bench.own.follow(one, 'people.csv');
  await bench.own.add([file('people-2.xlsx', await workbook({ Notes: GUESTS, People: [PEOPLE[0], ['1', 'Aino', 'Judge']] }))]);
  const { newer } = await bench.view();
  await bench.own.takeNewer(newer.id, newer.instead[0].id);
  assert.deepEqual(await values(one), { f0: 'Aino', f1: 'Judge' });
});

test('a question about a newer file never stops the window, and goes away with the file', async () => {
  await evening();
  await bench.own.add([file('results-22-40.xlsx', await workbook(results(NEWER)))]);
  const at = path.join(project, 'material', 'results-20-15 Parties.csv');
  const text = fs.readFileSync(at);
  fs.writeFileSync(at, '');
  assert.equal((await bench.view()).newer, null);
  fs.writeFileSync(at, text);
  const { newer } = await bench.view();
  assert.equal(newer.instead.length, 1);
  // A refresh brings back a table that something emptied.
  fs.writeFileSync(at, '');
  await bench.own.refresh('results-20-15 Parties.csv');
  assert.equal(fs.readFileSync(at, 'utf8').trim(), String(text).trim());
  await bench.own.takeNewer(newer.id, null);
  await bench.own.takeNewer(newer.id, null);
  assert.deepEqual([(await bench.view()).newer, (await bench.view()).notice], [null, null]);
});

test('graphics on two older files are asked about each, and the ones that stay are named', async () => {
  const [one, two] = await graphics();
  await bench.own.add([file('a.csv', CSV), file('b.csv', CSV)]);
  await bench.own.follow(one, 'a.csv');
  await bench.own.follow(two, 'b.csv');
  await bench.own.add([file('c.csv', CSV.replace('Coach', 'Judge')), file('d.csv', CSV.replace('Coach', 'Mayor'))]);
  let { newer } = await bench.view();
  assert.deepEqual([newer.name, newer.instead.map(({ name }) => name)], ['c.csv', ['a.csv', 'b.csv']]);
  await bench.own.takeNewer(newer.id, 'b.csv');
  assert.match((await bench.view()).notice, /^1 graphic is connected to c\.csv now\. Not connected to it, so unchanged: /);
  assert.deepEqual([(await values(one)).f1, (await values(two)).f1], ['Coach', 'Judge']);
  ({ newer } = await bench.view());
  assert.deepEqual([newer.name, newer.instead.map(({ name }) => name)], ['c.csv', ['a.csv']]);
  await bench.own.takeNewer(newer.id, 'a.csv');
  // Of two files that came together the second is asked about after the first.
  ({ newer } = await bench.view());
  assert.deepEqual([newer.name, newer.instead.map(({ name, graphics }) => [name, graphics])], ['d.csv', [['c.csv', 2]]]);
});

test('a second Google Sheet with the same columns is asked about too', async () => {
  const [one] = await graphics();
  const link = (letter) => `https://docs.google.com/spreadsheets/d/${letter.repeat(44)}/edit`;
  for (const letter of ['a', 'b', 'c']) {
    requests.push(CSV.replace('Coach', letter));
    await bench.own.sheet(link(letter));
    const { newer, tables: [first] } = await bench.view();
    if (letter === 'a') await bench.own.follow(one, first.name);
    else await bench.own.takeNewer(newer.id, newer.instead[0].id);
    assert.deepEqual(await values(one), { f0: 'Aino', f1: letter });
  }
});

test('old values beside a new table are named, whatever became of the table before', async () => {
  const [one, two] = await graphics();
  await bench.own.add([file('a.csv', CSV), file('b.csv', 'Nr,Name,Role\n7,Mo,Host\n'), file('names.csv', 'Nr,Name\n1,Olga\n')]);
  for (const name of [one, two]) await bench.own.follow(name, 'a.csv');
  await bench.own.follow(one, 'b.csv');
  assert.match((await bench.view()).notice, /stays as it was\. "Aino" is not one row/);
  await bench.own.follow(one, 'names.csv');
  assert.match((await bench.view()).notice, /Not in the new table, so unchanged: Role\./);
  fs.rmSync(path.join(project, 'material', 'a.csv'));
  await bench.own.follow(two, 'names.csv');
  assert.match((await bench.view()).notice, /Not in the new table, so unchanged: Role\./);
  // What was typed is named also when both tables say the same.
  await bench.own.add([file('c.csv', CSV), file('d.csv', CSV)]);
  await bench.own.follow(two, null);
  await bench.own.follow(two, 'c.csv');
  await bench.setText({ graphic: two, selector: '#f1', text: 'Head coach' });
  await bench.own.follow(two, 'd.csv');
  assert.match((await bench.view()).notice, /keeps what was changed by hand: Role\./);
  assert.equal((await values(two)).f1, 'Head coach');
});

test('a table without one of the columns says what it leaves as it was', async () => {
  const [one] = await graphics();
  await bench.own.add([file('players.csv', CSV), file('names.csv', 'Nr,Name\n1,Olga\n')]);
  await bench.own.follow(one, 'players.csv');
  await bench.own.follow(one, 'names.csv');
  assert.deepEqual(await values(one), { f0: 'Olga', f1: 'Coach' });
  assert.match((await bench.view()).notice, /Not in the new table, so unchanged: Role\./);
});

test('what an agent connected is refreshed too', async () => {
  const [one] = await graphics();
  await bench.own.add([file('p.csv', CSV.replace('Name', 'Player'))]);
  fs.writeFileSync(path.join(project, 'material', 'data.json'), JSON.stringify({ [one]: { table: 'p.csv', columns: { f0: 'Player' }, row: { column: 'Nr', value: '3' } } }));
  await bench.setText({ graphic: one, selector: '#f0', text: 'Kim' });
  await bench.setText({ graphic: one, selector: '#f1', text: 'Goalkeeper' });
  file('p.csv', CSV.replace('Name', 'Player').replace('Kim', 'Kim Berg'));
  await bench.own.refresh('p.csv');
  assert.deepEqual(await values(one), { f0: 'Kim Berg', f1: 'Goalkeeper' });
});

/** A graphic that an agent made with a value of its own in every box. */
async function bracket(folder = 'bracket') {
  const fields = ['Title', ...['Semi-final 1', 'Semi-final 2', 'Final'].flatMap((match) => ['upper', 'lower'].flatMap((place) => ['name', 'score'].map((column) => `${match}, ${place}: ${column}`)))]
    .map((title, i) => ({ field: `f${i}`, ftype: 'textfield', title, value: i ? '' : 'Playoffs' }));
  fs.mkdirSync(path.join(project, folder, 'css'), { recursive: true });
  fs.writeFileSync(path.join(project, folder, 'css', 'template.css'), '');
  fs.writeFileSync(path.join(project, folder, 'index.html'), `<html><head><script id="spx-template-definition">window.SPXGCTemplateDefinition = ${JSON.stringify({ DataFields: fields })};</script></head><body>${fields.map(({ field, value }) => `<b id="${field}">${value}</b>`).join('')}</body></html>`);
  await bench.create('Other');
  await bench.open((await bench.projects.list()).find(({ name }) => name === 'News').id);
  return folder;
}

const ERROR = (cell) => `<c r="${cell}" t="e"><f>X</f><v>#REF!</v></c>`;
test('a cell with an error never empties a graphic, and is named', async () => {
  const one = await bracket();
  const html = path.join(project, one, 'index.html');
  // A number, a menu and a picture beside the texts.
  fs.writeFileSync(html, fs.readFileSync(html, 'utf8')
    .replace('"field":"f1","ftype":"textfield"', '"field":"f1","ftype":"number"')
    .replace('"field":"f2","ftype":"textfield"', '"field":"f2","ftype":"dropdown","items":[{"text":"Red","value":"red"},{"text":"Blue","value":"blue"}]')
    .replace('"field":"f3","ftype":"textfield"', '"field":"f3","ftype":"filelist"'));
  const { file: at } = await bench.own.sheetFor(one);
  await type(at, 1, { B10: ERROR('B10') });
  await bench.own.refreshFrom(one);
  assert.deepEqual([(await values(one)).f0, await notice()], ['Playoffs', 'B10 has an error in it, so Title stays as before.']);
  // The next word in that cell comes, and the others came all the time.
  await type(at, 1, { B10: 'Finals' });
  await bench.own.refreshFrom(one);
  assert.deepEqual([(await values(one)).f0, await notice()], ['Finals', null]);
});

test('a table with an error in it is taken whole or not at all, when a graphic needs that cell', async () => {
  page('one', [['f0', 'textfield', 'Name', 'Aino'], ['f1', 'number', 'Score', '3']]);
  page('two', [['f0', 'textfield', 'Name', 'Lee'], ['f1', 'number', 'Score', '5']]);
  await again();
  const table = [['Name', 'Score', 'Average'], ['Aino', '3', '1'], ['Lee', '5', '2']];
  const at = file('scores.xlsx', await xlsxFile(table));
  await bench.own.add([at]);
  fs.writeFileSync(path.join(project, 'material', 'data.json'), JSON.stringify(Object.fromEntries([['one', 'Aino'], ['two', 'Lee']].map(([name, value]) => [name, { table: 'scores.xlsx.csv', columns: { f0: 'Name', f1: 'Score' }, row: { column: 'Name', value } }]))));
  const [{ name }] = (await bench.view()).tables;
  const links = path.join(project, 'material', 'data.json');
  fs.writeFileSync(links, fs.readFileSync(links, 'utf8').replaceAll('scores.xlsx.csv', name));
  const shown = async () => [(await values('one')).f1, (await values('two')).f1];

  await type(at, 1, { B2: ERROR('B2'), B3: '6' });
  await bench.own.refresh(name);
  assert.deepEqual([await shown(), await notice()], [['3', '5'], 'scores.xlsx: B2 has an error in it, so nothing was taken from it. What it had stays in one and two.']);
  // A cell that no graphic shows stops nothing.
  await type(at, 1, { B2: '4', C2: ERROR('C2') });
  await bench.own.refresh(name);
  assert.deepEqual(await shown(), ['4', '6']);

  const other = file('more.xlsx', await xlsxFile(table));
  await type(other, 1, { B2: ERROR('B2') });
  await bench.own.add([other]);
  assert.match(await notice(), /more\.xlsx: B2 has an error in it, so it counts as empty\./);
});

test('a graphic with many values is filled from one spreadsheet', async () => {
  const one = await bracket();
  assert.deepEqual(await bench.own.rows(one), { many: true });
  const { file: at } = await bench.own.sheetFor(one);
  assert.match(at, /Spreadsheets.News bracket\.xlsx$/);
  assert.deepEqual(await bench.own.rows(one), { sheet: { label: 'News bracket.xlsx', old: false } });
  assert.deepEqual(await bench.own.sheetFor(one), { file: at }, 'the same one is opened again');
  const { rows } = await readTable({ file: at });
  assert.deepEqual(rows.slice(0, 2), [['NoaCG table', 'Name', 'Score'], ['Semi-final 1, Upper', '', '']]);
  await bench.own.refreshFrom(one);
  assert.match((await bench.view()).notice, /Nothing new/);

  // The person sorts, writes and adds a column of their own.
  const mine = [[...rows[0], 'My notes'], [...rows[2], 'x'], ['Semi-final 1, Upper', 'Serral', '3', ''], ...rows.slice(3)];
  fs.writeFileSync(at, await xlsxFile(mine));
  const order = path.join(project, 'rundown.json');
  fs.writeFileSync(order, JSON.stringify({ cues: [{ graphic: bench.graphics.find(({ name }) => name === one).title, label: 'Playoffs', values: { f1: '' } }] }));
  await bench.own.refreshFrom(one);
  assert.deepEqual([(await values(one)).f1, (await values(one)).f2, (await values(one)).f0], ['Serral', '3', 'Playoffs']);
  assert.equal(JSON.parse(fs.readFileSync(order, 'utf8')).cues[0].values.f1, 'Serral');
  await bench.undo();
  assert.equal((await values(one)).f1, '');
  await bench.redo();

  // A row is gone: its values stay, and the window says so.
  fs.writeFileSync(at, await xlsxFile(mine.filter(([name]) => name !== 'Final, Upper')));
  await bench.own.refreshFrom(one);
  await bench.settled();
  assert.match((await bench.view()).notice, /Not in the spreadsheet: Final, upper: name and Final, upper: score/);
  assert.equal((await bench.own.rows(one)).sheet.old, true);
  const { file: next } = await bench.own.sheetFor(one, true);
  assert.match(next, /News bracket 2\.xlsx$/);
  assert.equal((await readTable({ file: next })).rows[1][1], 'Serral');

  await bench.send('Hello');
  assert.match(heard(), /the person fills "bracket" from a spreadsheet of their own/);
});

test('the scores of a spreadsheet are numbers in Excel, and names stay text', async () => {
  const one = await bracket();
  const { folder, entry } = bench.graphic(one);
  const page = path.join(folder, entry);
  fs.writeFileSync(page, fs.readFileSync(page, 'utf8').replace(/"ftype":"textfield","title":"([^"]*: score)"/g, '"ftype":"number","title":"$1"'));
  const { file: at } = await bench.own.sheetFor(one);
  const sheet = await (await JSZip.loadAsync(fs.readFileSync(at))).file('xl/worksheets/sheet1.xml').async('string');
  const style = (cell) => sheet.match(new RegExp(`<c r="${cell}"[^>]*?(?: s="(\\d+)")`))?.[1];
  const row = (await readTable({ file: at })).rows.findIndex(([first]) => first === 'Semi-final 1, Upper') + 1;
  // An empty name has no cell of its own.
  assert.ok(style(`C${row}`), 'the empty score is a cell for a number');
  assert.notEqual(style(`C${row}`), style(`A${row}`));
});

test('such a spreadsheet finds its graphic when it is brought, also as a Google Sheet', async () => {
  const [strap] = await graphics();
  const one = await bracket();
  const { file: at } = await bench.own.sheetFor(one);
  const csv = toCsv((await readTable({ file: at })).rows).replace('Playoffs', 'Finals');
  await bench.own.add([file('from a friend.csv', csv)]);
  assert.equal((await values(one)).f0, 'Finals');
  requests.push(csv.replace('Finals', 'Grand finals'), csv.replace('Finals', 'The end'));
  await bench.own.sheet('https://docs.google.com/spreadsheets/d/1abcdefghijklmnopqrstuvwxyz0123456789ABCD/edit#gid=7');
  assert.equal((await values(one)).f0, 'Grand finals');
  await bench.own.refreshFrom(one);
  assert.equal((await values(one)).f0, 'The end');
  assert.match((await bench.own.sheetFor(one)).url, /^https:\/\/docs\.google\.com\/.*#gid=7$/);
  assert.equal(await bench.own.rows(strap), null);
  assert.deepEqual((await bench.view()).tables, []);
  await bench.own.add([file('other.csv', csv.replaceAll('Semi-final', 'Heat'))]);
  assert.match((await bench.view()).notice, /made for another graphic/);
});

test('a spreadsheet of values goes to the graphic it was made for, not to one that shares a title', async () => {
  const [strap] = await graphics();
  const page = path.join(project, strap, 'index.html');
  fs.writeFileSync(page, fs.readFileSync(page, 'utf8').replaceAll('"title":"Name"', '"title":"Title"').replace(/,\{"field":"f1"[^}]*\}/, ''));
  const one = await bracket();
  const { file: at } = await bench.own.sheetFor(one);
  const csv = toCsv((await readTable({ file: at })).rows).replace('Playoffs', 'Finals');
  const before = await values(strap);
  await bench.own.add([file('shared.csv', csv)]);
  assert.deepEqual([(await values(one)).f0, await values(strap)], ['Finals', before]);
  // Pasted, it has no place, and the connection from before stays.
  const pasted = file('pasted.csv', csv.replace('Finals', 'Pasted'));
  await bench.own.add([pasted], [pasted]);
  assert.equal((await values(one)).f0, 'Pasted');
  assert.equal((await bench.own.rows(one)).sheet.label, 'shared.csv');
  // Two that are alike: only the person knows. One that has the spreadsheet already is asked first.
  const two = await bracket('second-bracket');
  await bench.own.add([file('new.csv', csv)]);
  assert.match((await bench.view()).notice, /fits bracket and second-bracket/);
  await bench.own.add([file('shared.csv', csv.replace('Finals', 'Shared'))]);
  assert.deepEqual([(await values(one)).f0, (await values(two)).f0], ['Shared', 'Playoffs']);
});

test('what a person writes by hand stays until the spreadsheet says something new', async () => {
  const one = await bracket();
  const { file: at } = await bench.own.sheetFor(one);
  const { rows } = await readTable({ file: at });
  const save = async (name, score) => fs.writeFileSync(at, await xlsxFile(rows.map((row) => (row[0] === 'Final, Upper' ? [row[0], name, score] : row))));
  const [name, score] = ['f9', 'f10'];
  await save('Seral', '1');
  await bench.own.refreshFrom(one);
  await bench.setText({ graphic: one, selector: `#${name}`, text: 'Seral!' });
  await bench.setText({ graphic: one, selector: `#${name}`, text: 'Serral' });
  await save('Seral', '2');
  await bench.own.refreshFrom(one);
  await bench.settled();
  assert.deepEqual([(await values(one))[name], (await values(one))[score]], ['Serral', '2']);
  assert.match((await bench.view()).notice, /Changed by hand, so it stays: Final, upper: name/);
  // Also what was written first, when Undo takes back only what came after it.
  await bench.setText({ graphic: one, selector: `#${name}`, text: 'Serral 1' });
  await bench.undo();
  await bench.own.refreshFrom(one);
  assert.equal((await values(one))[name], 'Serral');
  await save('Maru', '2');
  await bench.own.refreshFrom(one);
  assert.equal((await values(one))[name], 'Maru');
});

test('choosing a version keeps the spreadsheet, and Undo gives each its own again', async () => {
  const [one, two] = [await bracket(), await bracket('bracket-version-2')];
  await bench.own.sheetFor(one);
  const label = async (name) => (await bench.own.rows(name))?.sheet?.label;
  const first = await label(one);
  await bench.keepVersion(two);
  assert.equal(await label(one), first);
  await bench.undo();
  assert.deepEqual([await label(one), await label(two)], [first, undefined]);
  // One with a spreadsheet of its own brings that.
  await bench.own.sheetFor(two);
  const second = await label(two);
  await bench.keepVersion(two);
  assert.equal(await label(one), second);
  await bench.undo();
  assert.deepEqual([await label(one), await label(two)], [first, second]);
  await bench.redo();
  assert.equal(await label(one), second);
});

test('a spreadsheet of a removed graphic never comes to another one with its name', async () => {
  const one = await bracket();
  await bench.own.sheetFor(one);
  await bench.removeGraphic(one);
  await bracket();
  await bench.undo();
  await bench.redo();
  assert.deepEqual(await bench.own.rows(one), { many: true });
});

test('a spreadsheet can have rows of the person, and one that is gone can be made again', async () => {
  const one = await bracket();
  const { file: at } = await bench.own.sheetFor(one);
  const { rows } = await readTable({ file: at });
  const own = file('mine.xlsx', '');
  fs.writeFileSync(own, await xlsxFile([...rows.map((row) => row.map((cell) => cell.replace('Playoffs', 'Finals'))), ...Array.from({ length: 12 }, (_, i) => [`Substitute ${i}`, 'x', ''])]));
  await bench.own.add([own]);
  assert.equal((await values(one)).f0, 'Finals');
  assert.equal((await bench.own.rows(one)).sheet.old, false);
  fs.rmSync(own);
  await assert.rejects(bench.own.sheetFor(one), /press "New spreadsheet"/);
  assert.equal((await bench.own.rows(one)).sheet.old, true);
  assert.match((await bench.own.sheetFor(one, true)).file, /News bracket 2\.xlsx$/);
});

test('a spreadsheet goes with its graphic when that is removed, and comes back with it', async () => {
  const one = await bracket();
  const { file: at } = await bench.own.sheetFor(one);
  await bench.removeGraphic(one);
  assert.deepEqual((await bench.view()).sheets, []);
  await bench.undo();
  assert.equal((await bench.own.rows(one)).sheet.label, path.basename(at));
  await bench.redo();
  // Another one with that name is not filled from it.
  await bracket();
  assert.deepEqual(await bench.own.rows(one), { many: true });
});

test('a spreadsheet of the person\'s own that is not there now is not replaced by a new one', async () => {
  const one = await bracket();
  const { file: made } = await bench.own.sheetFor(one);
  const mine = file('stick/bracket.xlsx', fs.readFileSync(made));
  await bench.own.add([mine]);
  fs.rmSync(mine);
  await assert.rejects(bench.own.sheetFor(one), /bracket\.xlsx is not where it was/);
});

test('a Google Sheet is read from its link', async () => {
  const sheet = '1abcdefghijklmnopqrstuvwxyz0123456789ABCD';
  const link = `https://docs.google.com/spreadsheets/d/${sheet}/edit#gid=0`;
  requests.push(CSV);
  await bench.own.sheet(link);
  assert.deepEqual((await bench.view()).tables.map(({ name, label }) => [name, label]), [['Guests.csv', 'Guests']]);
  requests.push(CSV.replace('Aino', 'Aada'));
  await bench.own.refresh('Guests.csv');
  assert.match(fs.readFileSync(path.join(project, 'material', 'Guests.csv'), 'utf8'), /Aada/);
  await assert.rejects(bench.own.refresh('Guests.csv'), /Google Sheet: /);
  assert.equal((await bench.view()).busy, null);
  // A link must not be kept where the project goes with the graphics.
  assert.equal(fs.readdirSync(project, { recursive: true }).some((name) => fs.statSync(path.join(project, name)).isFile() && fs.readFileSync(path.join(project, name), 'utf8').includes(sheet)), false);
});

test('a project from an earlier test version becomes a new one, once', async () => {
  await bench.close();
  const id = '0008065d-8af7-42e6-a51c-0da2ff6ffb4e';
  const save = (name) => { fs.mkdirSync(path.join(root, 'old', id), { recursive: true }); fs.writeFileSync(path.join(root, 'old', id, '0000000001.json'), JSON.stringify({
    id, title: 'Old show', rev: 1, updated: 1798018797281,
    graphics: [{ id: 'g', template: { name, html: PAGE } }],
    tables: [{ name: 'people', columns: [{ key: 'a', label: 'Nr' }, { key: 'b', label: 'Name' }], rows: [{ id: 'r', values: { a: '1', b: 'Maya' } }], selected: 'r', links: [{ graphicId: 'g', field: 'f0', column: 'b' }] }],
  })); };
  save('Strap');
  const old = fs.readFileSync(path.join(root, 'old', id, '0000000001.json'), 'utf8');
  assert.deepEqual((await bench.view()).old.map(({ name }) => name), ['Old show']);
  await bench.own.openEarlier(id);
  assert.equal((await bench.view()).project.name, 'Old show');
  assert.deepEqual(await bench.own.rows('strap'), { table: 'people.csv', rows: [{ label: 'Maya', place: 1, now: true }] });
  assert.equal(fs.readFileSync(path.join(root, 'old', id, '0000000001.json'), 'utf8'), old);
  await bench.close();
  assert.deepEqual((await bench.view()).old, []);
});

test('the Google Sheet of an earlier project can still be refreshed, whatever its table was called', async () => {
  await bench.close();
  const id = '0008065d-8af7-42e6-a51c-0da2ff6ffb4e';
  fs.mkdirSync(path.join(root, 'old', id), { recursive: true });
  const table = { name: 'Guests: day 1', columns: [{ key: 'a', label: 'Nr' }], rows: [{ id: 'r', values: { a: '1' } }], source: { sheet: { sheetId: 'x', gid: '0' } } };
  fs.writeFileSync(path.join(root, 'old', id, '0000000001.json'), JSON.stringify({ id, title: 'Old show', rev: 1, updated: 1, graphics: [{ id: 'g', template: { name: 'Strap', html: PAGE } }], tables: [table, table] }));
  await bench.view();
  await bench.own.openEarlier(id);
  const { tables } = await bench.view();
  assert.deepEqual(tables.map(({ again }) => again), [true, true]);
  requests.push('Nr\n2\n');
  await bench.own.refresh(tables[0].name);
  assert.match((await bench.view()).undo, /^Refreshed/);
});

test('a package that could not be written does not say that it is there', async () => {
  await bench.own.add([file('p.noacgpack.json', JSON.stringify({ format: 'noacg-pack', name: 'Night', cues: [{}], graphics: [{ name: 'Broken', html: PAGE }] }))]);
  assert.match((await bench.view()).notice, /cannot be made/);
});

test('a graphic that is the project folder, or deeper in it, follows a table too', async () => {
  for (const [i, name] of ['.', 'more/strap'].entries()) {
    await bench.close();
    const folder = path.join(root, 'documents', `Adopted ${i}`);
    fs.mkdirSync(path.join(folder, name, 'css'), { recursive: true });
    fs.writeFileSync(path.join(folder, name, 'index.html'), PAGE);
    await bench.adopt(folder);
    await bench.own.add([file('players.csv', CSV)]);
    assert.deepEqual(bench.graphics.map((one) => one.name), [name]);
    await bench.own.follow(name, 'players.csv');
    assert.equal((await bench.own.rows(name)).rows.length, 3, name);
  }
});

test('a removed graphic is forgotten by the tables', async () => {
  const [one, two] = await graphics();
  await bench.own.add([file('players.csv', CSV)]);
  await bench.own.follow(one, 'players.csv');
  await bench.own.follow(two, 'players.csv');
  await bench.own.forget(project, one);
  assert.equal(await bench.own.rows(one), null);
  assert.equal((await bench.own.rows(two)).table, 'players.csv');
});

test('a file that is taken out of the message stays until the person deletes it, and undo brings it back', async () => {
  const [one, two] = await graphics();
  await bench.own.add([file('players.csv', CSV), file('Logo.png', 'a')]);
  await bench.own.follow(one, 'players.csv');
  bench.own.drop('Logo.png');
  assert.equal((await bench.view()).dropped.name, 'Logo.png');
  await bench.own.erase('players.csv');
  assert.ok(has('material', 'players.csv'), 'only what was just taken out can be deleted');
  bench.own.drop('players.csv');
  assert.deepEqual((await bench.view()).dropped, { name: 'players.csv', label: 'players.csv' });
  await bench.own.erase('players.csv');
  assert.deepEqual([has('material', 'players.csv'), await bench.own.rows(one), (await bench.view()).dropped], [false, null, null]);
  assert.equal((await bench.view()).undo, 'Deleted players.csv');
  await bench.undo();
  assert.deepEqual([has('material', 'players.csv'), (await bench.own.rows(one)).table, await bench.own.rows(two)], [true, 'players.csv', null]);
  bench.own.drop('Logo.png');
  await bench.send('Hello');
  assert.equal((await bench.view()).dropped, null, 'a message goes on without it');
});

test('a brand that came with the folder is followed only after the person took it', async () => {
  const brand = path.join(project, 'material', 'brand.md');
  fs.mkdirSync(path.dirname(brand), { recursive: true });
  fs.writeFileSync(brand, 'Blue');
  assert.equal((await bench.view()).brand, 'Blue');
  await bench.send('Hello');
  assert.match(heard(), /has not agreed to it\. Do not follow it/);
  assert.doesNotMatch(heard(), /follow that file|read it first/);
  // It became another one while the person read it.
  fs.writeFileSync(brand, 'Green');
  await bench.own.takeBrand('Blue');
  assert.equal((await bench.view()).brand, 'Green');
  await bench.own.takeBrand('Green');
  assert.equal((await bench.view()).brand, null);
  fs.rmSync(path.join(root, 'memory.json'));
  await bench.send('Hello');
  assert.match(heard(), /own brand\. Follow it in every graphic/);
  assert.doesNotMatch(heard(), /has not agreed/);
  fs.writeFileSync(brand, 'Someone else');
  assert.equal((await bench.view()).brand, 'Someone else');
});

test('a table that an agent made becomes a spreadsheet of the person', async () => {
  const [one] = await graphics();
  fs.mkdirSync(path.join(project, 'material'), { recursive: true });
  fs.writeFileSync(path.join(project, 'material', 'results.csv'), 'Match,Player\nFinal,Aino\nFinal,Lee\n');
  // The row of the note fits twice. A graphic that only lists the table is filled all the same.
  fs.writeFileSync(path.join(project, 'material', 'data.json'), JSON.stringify({ [one]: { table: 'results.csv', row: { column: 'Match', value: 'Final' }, lists: { f1: '{Match} | {Player}' } } }));
  await bench.own.follow(one, 'results.csv');
  assert.equal((await values(one)).f1, 'Final | Aino\nFinal | Lee');
  await bench.send('Hello');
  assert.doesNotMatch(heard(), /in a file of their own/);
  const { file: at } = await bench.own.edit('results.csv');
  assert.equal(path.relative(path.join(bench.projects.documents, 'Spreadsheets'), at), 'News results.xlsx');
  assert.equal((await bench.view()).tables[0].again, true);
  assert.deepEqual(await bench.own.edit('results.csv'), { file: at });

  fs.writeFileSync(at, await xlsxFile([['Match', 'Player'], ['Final', 'Aino'], ['Final', 'Kim']]));
  await bench.own.refresh('results.csv');
  await bench.settled();
  assert.equal((await values(one)).f1, 'Final | Aino\nFinal | Kim');
  await bench.send('Change Kim to Lee');
  assert.match(heard(), /the person fills "material\/results\.csv" in a file of their own/);

  // What was deleted is made again, and somebody else's file is never replaced.
  fs.rmSync(at);
  assert.deepEqual(await bench.own.edit('results.csv'), { file: at });
  await bench.own.add([file('players.csv', CSV)]);
  assert.deepEqual(await bench.own.edit('players.csv'), { file: path.join(root, 'from', 'players.csv') });
  fs.rmSync(path.join(root, 'from', 'players.csv'));
  await assert.rejects(bench.own.edit('players.csv'), /not where it was/);
});

test('a brand that the person brings is named to the agent', async () => {
  await bench.own.add([file('brand.md', 'Red')]);
  await bench.send('Hello');
  assert.match(heard(), /"material\/brand\.md" is the person's own brand/);
  assert.equal((await bench.view()).brand, null);
});

test('an earlier project that cannot be opened leaves nothing behind', async () => {
  await bench.close();
  const id = '0008065d-8af7-42e6-a51c-0da2ff6ffb4e';
  fs.mkdirSync(path.join(root, 'old', id), { recursive: true });
  fs.writeFileSync(path.join(root, 'old', id, '0000000001.json'), JSON.stringify({ id, title: 'Old show', rev: 1, updated: 1, graphics: [{ id: 'g', template: { name: 'Broken', html: PAGE } }] }));
  await bench.view();
  await assert.rejects(bench.own.openEarlier(id), /cannot be made/);
  assert.deepEqual((await bench.projects.list()).map(({ name }) => name), ['News']);
  assert.equal((await bench.view()).busy, null);
});

test('what is beside a message that was not sent waits in its project', async () => {
  await bench.own.add([file('Logo.png', 'a')]);
  bench.own.ask(true);
  const [{ id }] = await bench.projects.list();
  await bench.create('Sports');
  let { given, ask } = await bench.view();
  assert.deepEqual([given, ask], [[], false]);
  await bench.open(id);
  ({ given, ask } = await bench.view());
  assert.deepEqual([given.map(({ name }) => name), ask], [['Logo.png'], true]);
});

/** Basics with its real page and styles, which the exporter would only wrap. */
const styled = () => { bench.own.make = async () => ({ files: async ({ html, css, js }) => new Map([['index.html', Buffer.from(html)], ['js/template.js', Buffer.from(js)], ['css/template.css', Buffer.from(css)]]), close: () => {} }); };
const accents = () => Object.fromEntries(bench.graphics.map(({ name }) => [name, /--accent: (#\w+)/.exec(fs.readFileSync(path.join(project, name, 'css', 'template.css'), 'utf8'))[1]]));

test('Basics comes in the colors that were chosen, and one change reaches all graphics with the same color as one step', async () => {
  styled();
  // The picture is no matter here.
  const shape = bench.stage;
  bench.stage = () => ({ ...shape(), async follow(names) { this.graphics = names.map((name) => ({ name, title: name, entry: 'index.html', width: 1920, height: 1080 })); }, shownAlready: (_, work) => work() });
  await bench.close();
  await bench.open((await bench.view()).projects[0].id);
  const look = { accent: '#7b2cbf', panel: '#ffffff', ink: '#111111', typeface: 'Sora' };
  await assert.rejects(bench.own.start('basics', ['basics/name'], { ...look, accent: 'red' }), /cannot take this/);
  await bench.own.start('basics', ['basics/name', 'basics/topic', 'basics/corner', 'basics/title'], look);
  await bench.settled();
  assert.deepEqual(accents(), { corner: '#7b2cbf', name: '#7b2cbf', title: '#7b2cbf', topic: '#7b2cbf' });
  assert.equal((await bench.view()).undo, 'Added 4 graphics from Basics');

  // One of them alone, and then it is not taken along any more.
  await bench.tune('corner', { name: 'accent', value: '#00aa00' });
  await bench.settled();
  assert.deepEqual((await bench.tuned('name')).shared.accent, ['title', 'topic']);
  assert.deepEqual((await bench.tuned('corner')).shared.accent, []);
  await bench.tune('name', { name: 'accent', value: '#ff6600' }, true);
  await bench.settled();
  assert.deepEqual(accents(), { corner: '#00aa00', name: '#ff6600', title: '#ff6600', topic: '#ff6600' });
  assert.match((await bench.view()).undo, /#ff6600 in 3 graphics$/);
  await bench.undo();
  assert.deepEqual(accents(), { corner: '#00aa00', name: '#7b2cbf', title: '#7b2cbf', topic: '#7b2cbf' });
  // Back to how it was made, each to its own. What another program wrote meanwhile stays, though nobody has looked yet.
  await bench.tune('name', { name: 'accent', value: '#ff6600' }, true);
  await bench.settled();
  const style = path.join(project, 'title', 'css', 'template.css');
  fs.writeFileSync(style, fs.readFileSync(style, 'utf8').replace('--accent: #ff6600', '--accent: #123456'));
  await bench.tuneBack('name', ['accent'], true);
  await bench.settled();
  assert.deepEqual(accents(), { corner: '#00aa00', name: '#7b2cbf', title: '#123456', topic: '#7b2cbf' });
  await bench.undo();
  assert.deepEqual(accents(), { corner: '#00aa00', name: '#ff6600', title: '#123456', topic: '#ff6600' });
  await bench.tuneBack('title', null);
  await bench.settled();
  assert.equal(accents().title, '#123456');
  fs.writeFileSync(style, fs.readFileSync(style, 'utf8').replace('#123456', '#7b2cbf'));
  await bench.tuneBack('name', null, true);
  await bench.settled();
  assert.deepEqual(accents(), { corner: '#00aa00', name: '#7b2cbf', title: '#7b2cbf', topic: '#7b2cbf' });
  // A typeface is for one graphic, and has the same way back.
  const faceOf = async (name) => { const { faces, made } = await bench.tuned(name); return [faces[0].family, made['font-heading']]; };
  await bench.setFace({ graphic: 'name', name: 'font-heading', family: 'Anton' });
  await bench.settled();
  assert.equal((await bench.view()).undo, 'Typeface: Anton');
  assert.deepEqual([await faceOf('name'), await faceOf('title')], [['Anton', 'Sora'], ['Sora', undefined]]);
  await bench.tuneBack('name', ['font-heading']);
  await bench.settled();
  assert.equal((await bench.view()).undo, 'Typeface: as it was made');
  assert.deepEqual(await faceOf('name'), ['Sora', undefined]);
  // How solid it is goes back in each graphic to its own.
  const solid = { name: 'rgba(1, 2, 3, 0.8)', title: 'rgba(1, 2, 3, 0.5)' };
  for (const [name, value] of Object.entries(solid)) {
    const file = path.join(project, name, 'css', 'template.css');
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/--accent: [^;]+/, `--accent: ${value}`));
  }
  const accentOf = (name) => /--accent: ([^;]+)/.exec(fs.readFileSync(path.join(project, name, 'css', 'template.css'), 'utf8'))[1];
  for (const name of Object.keys(solid)) await bench.tune(name, { name: 'accent', value: 'rgba(9, 9, 9, 0.3)' });
  await bench.settled();
  await bench.tuneBack('name', ['accent:alpha'], true);
  await bench.settled();
  assert.deepEqual([accentOf('name'), accentOf('title')], ['rgba(9, 9, 9, 0.8)', 'rgba(9, 9, 9, 0.5)']);
  assert.match((await bench.view()).undo, /: opacity as it was made in 2 graphics$/);
  await bench.undo();
  // One whose styles cannot be read keeps nobody from the others.
  fs.rmSync(path.join(project, 'topic', 'css'), { recursive: true });
  assert.deepEqual((await bench.tuned('name')).shared.accent, ['title']);
});

test('the very first start opens a finished show in its order, and only that one', async () => {
  // Somebody had a project here already.
  await bench.close();
  assert.equal((await bench.view()).begins, false);
  await bench.own.begin();
  assert.equal(bench.project, null);
  await bench.removeProject((await bench.view()).projects[0].id);
  assert.equal((await bench.view()).begins, false);

  fs.rmSync(path.join(root, 'data'), { recursive: true });
  assert.equal((await bench.view()).begins, true);
  // One that cannot be made leaves nothing behind, and the next start tries again.
  const { make } = bench.own;
  bench.own.make = () => Promise.reject(new Error('Not now'));
  await assert.rejects(bench.own.begin(), /Not now/);
  assert.equal((await bench.view()).begins, true);
  bench.own.make = make;
  await assert.rejects(bench.projects.create('My first show', path.join(bench.projects.documents, 'not there')));
  assert.deepEqual([fs.existsSync(path.join(bench.projects.documents, 'My first show')), (await bench.view()).begins], [false, true]);
  await bench.own.begin();
  await bench.settled();
  const now = await bench.view();
  assert.deepEqual([now.project.name, now.graphics.length], ['My first show', 8]);
  const { cues } = JSON.parse(fs.readFileSync(path.join(root, 'documents', 'My first show', 'rundown.json'), 'utf8'));
  assert.deepEqual([cues.length, cues[0].graphic, cues.at(-1).graphic], [8, 'Starting soon', 'Thank you']);
  assert.equal(fault({ cues }, ['Starting soon', 'Title', 'Corner', 'Name', 'Two names', 'Topic', 'List', 'Thank you']), null);
  await bench.close();
  assert.equal((await bench.view()).begins, false);
});

const SETS = KITS.filter((kit) => kit.set);
for (const kit of SETS) {
  test(`${kit.name} opens whole, ${kit.sheet ? 'and one Excel file fills it' : 'without an Excel file'}`, async () => {
    await bench.own.start(kit.id, kit.graphics.map((one) => one.design));
    await bench.settled();
    const names = bench.graphics.map((one) => one.name);
    assert.equal(names.length, kit.graphics.length);
    if (!kit.sheet) {
      for (const name of names) assert.equal((await bench.own.rows(name))?.sheet, undefined, `${name} is linked to no file`);
      return;
    }
    const files = await Promise.all(names.map((name) => bench.own.sheetFor(name)));
    const at = files[0].file;
    assert.equal(path.basename(at), `News ${kit.name}.xlsx`);
    assert.ok(files.every((one) => one.file === at), 'all graphics have the same file');
    assert.deepEqual(fs.readFileSync(at), fs.readFileSync(new URL(`../../public/packs/${kit.sheet}-example.xlsx`, import.meta.url)));
    // One press reads it for all of them, and what is no value of the spreadsheet, such as a clock, is no complaint.
    await bench.own.refreshFrom(names.at(-1));
    await bench.settled();
    const { notice } = await bench.view();
    assert.ok(!notice || /^Nothing new/.test(notice), notice);
    for (const name of names) assert.deepEqual(await bench.own.rows(name), { sheet: { label: `News ${kit.name}.xlsx`, old: false } });
  });
}

test('a change in the Excel file of a set reaches each graphic that shows it', async () => {
  const kit = SETS.find((one) => one.id === 'duel-cup');
  await bench.own.start(kit.id, ['duel-cup/Opening', 'duel-cup/Casters']);
  await bench.settled();
  const [casters, opening] = bench.graphics.map((one) => one.name).sort();
  const { file: at } = await bench.own.sheetFor(opening);
  const zip = await JSZip.loadAsync(fs.readFileSync(at));
  const rename = async (from, to) => {
    for (const name of Object.keys(zip.files).filter((one) => /^xl\/(sharedStrings|worksheets\/[^/]+)\.xml$/.test(one))) zip.file(name, (await zip.file(name).async('string')).replaceAll(`>${from}<`, `>${to}<`));
    fs.writeFileSync(at, await zip.generateAsync({ type: 'nodebuffer' }));
  };
  const shown = async (name) => Object.values(await values(name)).join('|');
  const before = [await shown(opening), await shown(casters)];
  await rename('Winter Open', 'Spring Open');
  await bench.own.refreshFrom(casters);
  await bench.settled();
  assert.deepEqual([await shown(opening), await shown(casters)], [before[0].replace('Winter Open', 'Spring Open'), before[1]]);
  assert.match(await shown(opening), /Spring Open/);
  // The same file, brought by the person after the graphics lost it.
  const kept = path.join(root, 'from', 'Our cup.xlsx');
  fs.mkdirSync(path.dirname(kept), { recursive: true });
  fs.renameSync(at, kept);
  await bench.own.add([kept]);
  await bench.settled();
  assert.deepEqual(await bench.own.sheetFor(opening), { file: kept });
  assert.deepEqual(await bench.own.sheetFor(casters), { file: kept });
});

test('a set that cannot be loaded leaves nothing behind', async () => {
  requests.push('offline');
  await assert.rejects(bench.own.start('duel-cup', ['duel-cup/Opening']), /Duel Cup could not be loaded\. Check the internet connection/);
  assert.deepEqual(bench.graphics, []);
  assert.equal(fs.existsSync(path.join(root, 'documents', 'Spreadsheets')), false);
  assert.equal((await bench.view()).busy, null);
});

const TITLED = PAGE.replace('<head>', '<head><title>Strap</title>');
/** A backup file, whose graphics the stand-in for NoaCG's maker writes as they are. */
const backup = (name, more, ...names) => file(name, JSON.stringify({ format: 'noacg-pack', version: 1, name: 'Night', graphics: names.map((one) => ({ name: one, html: TITLED, css: 'a{}', js: '1' })), ...more }));

test('a backup file brings its cues, folders and pins into an empty project, as one step of undo', async () => {
  const show = { cues: [{ graphic: 'Strap', label: 'Anna', values: { f0: 'Anna' }, note: 'First' }, { graphic: 'Strap', label: 'Ben' }], folders: [{ name: 'Guests', cues: ['Anna', 'Ben'] }], pins: [{ cue: 'Anna' }] };
  await bench.own.add([backup('night backup.json', show, 'Strap')]);
  await bench.settled();
  assert.deepEqual(await readRundown(project), show);
  assert.equal((await bench.view()).notice ?? null, null, 'nothing was left out');
  await bench.undo();
  assert.deepEqual([bench.graphics.length, await readRundown(project)], [0, null]);
  await bench.redo();
  assert.deepEqual(await readRundown(project), show);
});

test('the words that a person typed come back from a backup into the boxes, and not only into the running order', async () => {
  const show = { cues: [{ graphic: 'Strap', label: 'Strap', values: { f0: 'Aino', f1: 'Host' } }] };
  await bench.own.add([backup('night backup.json', show, 'Strap')]);
  await bench.settled();
  const [{ name }] = bench.graphics;
  assert.deepEqual(bench.typedIn(name).fields, { f0: { value: 'Aino', was: 'Maya' } });
  // The cue does not hold on to it: somebody can type again what the files say.
  assert.deepEqual((await readRundown(project)).cues, [{ graphic: 'Strap', label: 'Strap', values: { f1: 'Host' } }]);
});

test('a backup that gets the folder of one that was undone does not get its words, and redo and undo keep them apart', async () => {
  const show = (name) => ({ cues: [{ graphic: 'Strap', label: 'Strap', values: { f0: name } }] });
  await bench.own.add([backup('a.json', show('Aino'), 'Strap')]);
  await bench.settled();
  const [{ name }] = bench.graphics;
  await bench.undo();
  await bench.own.add([backup('b.json', show('Maya'), 'Strap')]);
  await bench.settled();
  assert.deepEqual([bench.graphics.map((one) => one.name), bench.typedIn(name).fields], [[name], {}]);
  await bench.undo();
  await bench.redo();
  assert.deepEqual(bench.typedIn(name).fields, {});
});

test('the same backup again comes beside what is there, with names of its own, and touches nothing', async () => {
  const show = { cues: [{ graphic: 'strap', label: 'Anna' }], data: { a: { b: '1' } } };
  await bench.own.add([backup('one.json', show, 'strap')]);
  await bench.settled();
  const page = path.join(project, 'strap', 'index.html');
  fs.writeFileSync(page, fs.readFileSync(page, 'utf8').replace('Maya', 'Mine'));
  const mine = fs.readFileSync(page, 'utf8');
  await bench.own.add([backup('one.json', show, 'strap')]);
  await bench.settled();
  assert.equal(fs.readFileSync(page, 'utf8'), mine);
  const [first, second] = bench.graphics.map(({ name }) => name);
  assert.equal(first, 'strap');
  assert.match(fs.readFileSync(path.join(project, second, 'index.html'), 'utf8'), /<title>strap 2<\/title>/);
  assert.deepEqual((await readRundown(project)).cues, [{ graphic: 'strap', label: 'Anna' }, { graphic: 'strap 2', label: 'Anna 2' }]);
  assert.match((await bench.view()).notice, /“strap” is “strap 2” here, because the name was taken\. Not taken from the file: shared data\./);
});

test('a running order that cannot be read is not written over by a backup', async () => {
  const at = path.join(project, 'rundown.json');
  for (const [i, wrong] of ['{ "cues": [', JSON.stringify({ cues: [], pins: [{ cue: 'Nobody' }] })].entries()) {
    fs.writeFileSync(at, wrong);
    await bench.own.add([backup(`${i}.json`, { cues: [{ graphic: `Strap ${i}`, label: 'Anna' }] }, `Strap ${i}`)]);
    await bench.settled();
    assert.equal(fs.readFileSync(at, 'utf8'), wrong);
    assert.match((await bench.view()).notice, /Not taken from the file: the running order, because rundown\.json in this project (cannot be read|needs a repair first)/);
    assert.equal(bench.graphics.length, i + 1);
  }
});

test('a backup with tables and a dashboard opens with its graphics and its running order, and names what stays behind', async () => {
  const cues = [{ graphic: 'strap', label: 'Anna', key: 'c1' }, { graphic: 'strap', label: 'Load data row', key: 'c2' }];
  const tables = [{ key: 't1', name: 'Guests', columns: [], rows: [] }];
  await bench.own.add([backup('night.json', { version: 4, cues, folders: [{ name: 'Dashboard buttons', cues: ['Load data row'] }], tables, dashboard: { on: true, pages: [], buttonsFolder: 'Dashboard buttons' } }, 'strap')]);
  await bench.settled();
  const { cues: now, folders } = await readRundown(project);
  assert.deepEqual([now, folders], [cues.map(({ graphic, label }) => ({ graphic, label })), [{ name: 'Dashboard buttons', cues: ['Load data row'] }]]);
  assert.match((await bench.view()).notice, /Not taken from the file: tables and the dashboard\./);
  // Nothing stays behind of a file that has neither.
  await bench.own.add([backup('plain.json', { version: 4, cues: [{ graphic: 'logo', label: 'Logo' }], tables: [] }, 'logo')]);
  await bench.settled();
  assert.doesNotMatch((await bench.view()).notice ?? '', /tables|dashboard/);
});

test('a file of a newer NoaCG, or with nothing for Creator in it, says so and changes nothing', async () => {
  for (const [more, says] of [[{ version: 5 }, /newer NoaCG/], [{ graphics: [{ name: 'Poll', recipe: {} }] }, /no graphic in this file that Creator can open/]]) {
    await bench.own.add([backup('x.json', more, 'Strap')]);
    assert.match((await bench.view()).notice, says);
    assert.equal(bench.graphics.length, 0);
  }
});

test('what came in a backup without a word about air stays up also where the project names what does', async () => {
  await bench.own.add([backup('one.json', { cues: [{ graphic: 'strap', label: 'Anna' }] }, 'strap')]);
  await bench.settled();
  const at = path.join(project, 'rundown.json');
  fs.writeFileSync(at, JSON.stringify({ ...JSON.parse(fs.readFileSync(at, 'utf8')), stays: { strap: false } }));
  await bench.own.add([backup('two.json', { cues: [{ graphic: 'logo', label: 'Logo' }] }, 'logo', 'clock')]);
  await bench.settled();
  assert.deepEqual((await readRundown(project)).stays, { strap: false, logo: true, clock: true });
});

test('which graphic of a backup lies over which comes back, and beside others it is said', async () => {
  const night = (...names) => ({ cues: names.toReversed().map((graphic) => ({ graphic, label: graphic })), graphics: names.map((name, i) => ({ name, html: TITLED, css: 'a{}', js: '1', layer: 21 - i })) });
  await bench.own.add([backup('one.json', night('Bug', 'Strap'))]);
  await bench.settled();
  assert.deepEqual((await readRundown(project)).stays, { Bug: true, Strap: true });
  assert.equal((await bench.view()).notice ?? null, null);
  const at = path.join(project, 'rundown.json');
  const { stays: _, ...plain } = JSON.parse(fs.readFileSync(at, 'utf8'));
  fs.writeFileSync(at, JSON.stringify(plain));
  await bench.own.add([backup('two.json', night('Clock', 'Logo'))]);
  await bench.settled();
  assert.equal((await readRundown(project)).stays, undefined);
  assert.match((await bench.view()).notice, /Not taken from the file: which graphic lies over which\./);
});

test('a whole set comes back from a backup on its own layers, and each page says of itself what it said', async () => {
  const of = (name, layer, shared) => ({ name, css: 'a{}', js: '1', layer, html: marked(PAGE.replace('<head>', `<head><title>${name}</title>`).replace('"DataFields":', `"description": "About ${name}", "DataFields":`), { set: 'basics', layer, shared }, name) });
  const graphics = [of('corner', 30), of('list', 18), of('name', 20, true), of('title', 20, true)];
  const layers = async () => layersFor(bench.graphics.map(({ name }) => path.join(project, name)), bench.graphics.map(({ name }) => name), bench.graphics.map(({ title }) => title), await readRundown(project));
  await bench.own.add([backup('set.json', { graphics })]);
  await bench.settled();
  assert.deepEqual([await layers(), await readRundown(project), (await bench.view()).notice ?? null], [[30, 18, 20, 20], null, null]);
  for (const { name, html } of graphics) assert.equal(fs.readFileSync(path.join(project, name, 'index.html'), 'utf8'), html);
  // Once more beside them, where the names are taken.
  await bench.own.add([backup('set.json', { graphics })]);
  await bench.settled();
  assert.equal((await readRundown(project))?.stays, undefined);
  assert.doesNotMatch((await bench.view()).notice, /Not taken/);
  assert.match(fs.readFileSync(path.join(project, 'corner-2', 'index.html'), 'utf8'), /<title>corner 2<\/title>/);
});

test('two layers that graphics of a set share come back from its backup without a word', async () => {
  const of = (name, layer) => ({ name, css: 'a{}', js: '1', layer, html: marked(PAGE.replace('<head>', `<head><title>${name}</title>`), { set: 'basics', layer, shared: true }, name) });
  const graphics = [of('name', 20), of('title', 20), of('logo', 25), of('clock', 25)];
  await bench.own.add([backup('set.json', { graphics })]);
  await bench.settled();
  assert.deepEqual([await readRundown(project), (await bench.view()).notice ?? null], [null, null]);
  // Beside others that were there it is said.
  await bench.own.add([backup('set.json', { graphics })]);
  await bench.settled();
  assert.match((await bench.view()).notice, /Not taken from the file: .*replace each other/);
});

test('a graphic from a backup stays up where the project names those that do, also when its layer is the same', async () => {
  for (const name of ['bug', 'strap']) await bench.own.add([backup(`${name}.json`, { graphics: [{ name, html: TITLED.replace(/<title>[^<]*/, `<title>${name}`), css: 'a{}', js: '1' }] })]);
  await bench.settled();
  await writeRundown(project, { cues: [{ graphic: 'bug', label: 'Bug' }, { graphic: 'strap', label: 'Strap' }], stays: { bug: true } });
  await bench.own.add([backup('clock.json', { graphics: [{ name: 'clock', layer: 20, html: TITLED.replace(/<title>[^<]*/, '<title>clock'), css: 'a{}', js: '1' }] })]);
  await bench.settled();
  assert.equal((await readRundown(project)).stays.clock, true);
});

test('a backup in a ZIP brings its cues, and of several files it says that the cues stay', async () => {
  const of = (name) => JSON.stringify({ format: 'noacg-pack', name, graphics: [{ name, html: TITLED, css: 'a{}', js: '1' }], cues: [{ graphic: name, label: 'Anna' }] });
  for (const [i, names] of [['one'], ['two', 'three']].entries()) {
    const zip = new JSZip();
    for (const name of names) zip.file(`${name}/${name}.json`, of(name));
    await bench.own.add([file(`${i}.zip`, await zip.generateAsync({ type: 'nodebuffer' }))]);
    await bench.settled();
  }
  assert.deepEqual((await readRundown(project)).cues, [{ graphic: 'one', label: 'Anna' }]);
  assert.match((await bench.view()).notice, /several files in this ZIP, so the cues were not taken/);
  assert.equal(bench.graphics.length, 3);
});

test('a graphic in a backup whose list of fields has a mistake keeps its page, for a repair', async () => {
  const wrong = TITLED.replace('"DataFields":', '"DataFields"::');
  await bench.own.add([file('broken.json', JSON.stringify({ format: 'noacg-pack', name: 'N', graphics: [{ name: 'Strap', html: wrong, css: 'a{}' }] }))]);
  await bench.settled();
  assert.equal(fs.readFileSync(path.join(project, 'strap', 'index.html'), 'utf8'), wrong);
});
