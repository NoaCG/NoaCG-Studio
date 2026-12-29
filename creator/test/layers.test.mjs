// Which graphics of a new rundown replace each other: what the template sets say goes along, and nothing else does.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { BASICS } from '../src/basics.mjs';
import { handedOn, layersFor as read, layersOf, marked, markIn } from '../src/layers.mjs';
import { KITS, readBasics, readSet, write } from '../src/starts.mjs';

const of = (set, layer) => ({ set, layer });
const layersFor = (folders) => read(folders, folders.map((one) => path.basename(one)));
const packs = path.join(import.meta.dirname, '..', '..', 'public', 'packs');
const site = async (address) => ({ ok: true, arrayBuffer: () => fs.readFile(path.join(packs, address.split('/packs/')[1])) });
/** A maker that writes each page as it gets it. */
const make = async () => ({ files: async ({ html }) => new Map([['page.html', Buffer.from(html)], ['controlpanel.html', Buffer.from('<p>')]]), scaffold: async ({ name }) => ({ name, html: '<html><head></head></html>' }), close() {} });
async function project(t, graphics) {
  const at = await fs.mkdtemp(path.join(os.tmpdir(), 'creator-layers-'));
  t.after(() => fs.rm(at, { recursive: true, force: true }));
  return { at, folders: (await write(at, graphics, { make })).map((name) => path.join(at, name)) };
}
const show = () => { const all = readBasics(BASICS.graphics.map(({ design }) => design)); return BASICS.show.map((name) => all.find((one) => one.name === name)); };

test('in the sample show each graphic takes the place of the one before it, and the corner stays', async (t) => {
  const { folders } = await project(t, show());
  assert.deepEqual(Object.fromEntries((await layersFor(folders)).map((layer, i) => [BASICS.show[i], layer])), { 'Starting soon': 20, Title: 20, Corner: 30, Name: 20, 'Two names': 20, Topic: 20, List: 18, 'Thank you': 20 });
});

test('a graphic that an agent made has a layer of its own, whatever its page says', async (t) => {
  const { at, folders } = await project(t, show());
  const made = async (name, layer) => { await fs.mkdir(path.join(at, name)); await fs.writeFile(path.join(at, name, 'index.html'), `<html><head></head><script>window.SPXGCTemplateDefinition = { "playlayer": "${layer}" };</script></html>`); return path.join(at, name); };
  const layers = await layersFor([await made('score', 20), ...folders, await made('ticker', 30)]);
  assert.deepEqual([layers[0], layers.at(-1)], [21, 22]);
  assert.equal(new Set(layers).size, 5);
  assert.equal(await layersFor([await made('one', 20), await made('two', 20)]), null, 'without a set Studio counts as ever');
});

test('the place goes with the files, and a copy or a graphic made anew has none', async (t) => {
  const { at, folders: [name, corner] } = await project(t, show().filter((one) => ['Name', 'Corner'].includes(one.name)).reverse());
  const copy = async (from, to) => { await fs.cp(from, path.join(at, to), { recursive: true }); return path.join(at, to); };
  assert.deepEqual(await layersFor([name, corner]), [20, 30]);
  assert.deepEqual(await layersFor([name, corner, await copy(corner, 'corner-left')]), [20, 30, 21]);
  await fs.mkdir(path.join(at, 'old'));
  assert.deepEqual(await read([name, corner, await copy(name, 'old/name')], ['name', 'corner', 'old/name']), [20, 30, 21], 'also one of the same name deeper in the project');
  // A version of it, and that version in its place.
  const version = await copy(name, 'name-version-2');
  assert.deepEqual(await layersFor([version, corner]), [20, 30]);
  await fs.rm(name, { recursive: true });
  assert.deepEqual(await layersFor([await copy(version, 'name'), corner]), [20, 30]);
  await fs.writeFile(path.join(name, 'page.html'), '<html><head></head><script>window.SPXGCTemplateDefinition = { "playlayer": "20" };</script></html>');
  assert.deepEqual(await layersFor([name, corner]), [20, 30]);
  assert.deepEqual(await layersFor([corner, name]), [30, 20], 'the next free one from 20 up');
  assert.equal(await layersFor([name]), null);
});

test('two sets do not share a layer, and the second one keeps its order', () => {
  const [opening, card, name, corner] = [5, 18, 20, 30].map((layer) => of('talk', layer));
  assert.deepEqual(layersOf([opening, card, name, corner, of('basics', 20), of('basics', 30), null, of('basics', 18), of('basics', 20)]), [5, 18, 20, 30, 32, 33, 21, 31, 32]);
  assert.deepEqual(layersOf([of('a', 5), of('b', 30), of('b', 20)]), [5, 30, 20], 'nothing meets, so nothing moves');
  assert.deepEqual(layersOf([name, name, corner]), [20, 20, 30], 'the same set twice is one set');
  assert.deepEqual(layersOf([corner]), [30]);
  assert.equal(layersOf([null, null]), null);
  assert.equal(layersOf([]), null);
  assert.equal(layersOf([of('a', 99), of('a', 100), of('b', 99)]), null, 'never one that Studio does not have');
});

test('the mark of a page is read only as it was written', () => {
  const page = marked('<!DOCTYPE html>\n<html lang="en">\n<head>\n</head>', of('basics', 20), 'name');
  assert.deepEqual(markIn(page, 'name'), of('basics', 20));
  assert.equal(markIn(page, 'other'), null);
  assert.deepEqual(markIn(marked('<div>No head</div>', of('duel-cup', 5), 'opening'), 'opening'), of('duel-cup', 5));
  for (const wrong of ['<meta name="noacg-set" content="basics name 0" />', '<meta name="noacg-set" content="basics name 101" />', '<meta name="noacg-set" content="name 20" />', '']) assert.equal(markIn(wrong, 'name'), null);
});

test('every set of NoaCG goes along with its own layers', async (t) => {
  const sets = KITS.filter(({ set }) => set);
  assert.ok(sets.length > 9);
  for (const kit of sets) {
    const { graphics } = await readSet({ ...kit, sheet: undefined }, kit.graphics.map(({ name }) => name), site);
    const own = JSON.parse(await fs.readFile(path.join(packs, `${kit.set}.noacgpack.json`), 'utf8')).graphics;
    const { folders } = await project(t, graphics);
    assert.deepEqual(await layersFor(folders), kit.graphics.map(({ name }) => own.find((one) => one.name === name).layer), kit.name);
  }
});

test('a version that an agent made anew keeps the layer of the graphic whose place it takes', async (t) => {
  const { folders: [name] } = await project(t, show().filter((one) => one.name === 'Name'));
  for (const [html, expected] of [['<html><head></head>anew</html>', [20]], [marked('<head></head>', of('talk', 18), 'name'), [18]]]) {
    const put = await handedOn(name, 'name');
    await fs.writeFile(path.join(name, 'page.html'), html);
    await put('page.html');
    assert.deepEqual(await layersFor([name]), expected);
  }
  const none = await handedOn(path.join(name, 'nothing'), 'nothing');
  await none('page.html');
});
