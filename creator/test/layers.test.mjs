// Which graphics of a new rundown replace each other: what the template sets say goes along, and nothing else does.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { BASICS } from '../src/basics.mjs';
import { asOriginal, handedOn, layersBy, layersFor as read, layersFrom, layersOf, marked, markedAs, markIn, partsNow, staying, stayingNow } from '../src/layers.mjs';
import { KITS, readBasics, readSet, write } from '../src/starts.mjs';

const of = (set, layer) => ({ set, layer });
const layersFor = (folders) => { const names = folders.map((one) => path.basename(one)); return read(folders, names, names, null); };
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
  assert.deepEqual(await read([name, corner, await copy(name, 'old/name')], ['name', 'corner', 'old/name'], ['name', 'corner', 'old/name'], null), [20, 30, 21], 'also one of the same name deeper in the project');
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
  assert.deepEqual(markIn(marked('<head>', { ...of('basics', 20), shared: true }, 'name'), 'name'), { ...of('basics', 20), shared: true });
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

/** Below zero: others of its set have the number too. */
const one = (title, layer, set = 'basics') => ({ title, mark: layer ? { set, layer: Math.abs(layer), ...(layer < 0 && { shared: true }) } : null, transition: title === 'Wipe' });
const numbers = (graphics, stays, together) => Object.fromEntries((layersBy(graphics, stays, together).layers ?? []).map((layer, i) => [graphics[i].title, layer]));

test('where the running order says which graphics stay, the others replace each other', () => {
  const all = ['Wipe', 'Bracket', 'Score', 'Strap', 'Backdrop', 'Winner', 'Logo'].map((title) => one(title));
  assert.deepEqual(numbers(all, { Logo: true, Score: true, Backdrop: 'behind', Winner: false }), { Wipe: 23, Bracket: 20, Score: 21, Strap: 20, Backdrop: 10, Winner: 20, Logo: 22 });
  assert.deepEqual(numbers([one('Bracket'), one('Winner')], {}), { Bracket: 20, Winner: 20 });
  assert.deepEqual(numbers([one('A'), one('Wipe')], { Wipe: false }), { A: 20, Wipe: 21 }, 'a transition lies on all, whatever is said');
  // A title that looks like a number does not change places with the others.
  assert.deepEqual(numbers([one('News'), one('2024')], { News: true, 2024: true }), { News: 20, 2024: 21 });
  const many = Array.from({ length: 12 }, (_, i) => one(`B${i}`));
  const behind = Object.fromEntries(many.map(({ title }) => [title, 'behind']));
  assert.deepEqual(layersBy([...many, one('Strap'), one('Score')], { ...behind, Score: true }).layers.slice(-3), [21, 22, 23]);
  assert.equal(layersBy(Array.from({ length: 82 }, (_, i) => one(`S${i}`)), Object.fromEntries(Array.from({ length: 82 }, (_, i) => [`S${i}`, true]))).layers, null, 'never one that Studio does not have');
});

test('a set keeps all its layers while nothing else takes the place of its graphics', () => {
  const set = [one('Title', -20), one('Name', -20), one('Corner', 30), one('List', 18)];
  const own = { List: 20, Title: 21, Name: 21, Corner: 22 };
  assert.deepEqual(numbers([...set, one('Score'), one('Sky')], { Score: true, Sky: 'behind' }), { ...own, Sky: 10, Score: 23 });
  assert.deepEqual(numbers([one('Left', -30), one('Right', -30)], {}), { Left: 20, Right: 20 });
  // Its two rows of graphics that take turns stay apart, so that a name can lie over a card as the set means it.
  assert.deepEqual(numbers([one('Card', -18), one('News', -18), one('Name', -20), one('Two', -20)], {}), { Card: 20, News: 20, Name: 21, Two: 21 });
  assert.deepEqual(numbers(set, { Corner: false }), { List: 10, Title: 20, Name: 20, Corner: 20 });
});

test('what takes turns in a set takes turns with the others too, whatever number the set gave it', () => {
  // As the sets for sports have them: full pictures, the score over or under them, and what comes and goes.
  const court = [one('Score', 12, 'court'), one('Opening', -14, 'court'), one('Player', -14, 'court')];
  assert.deepEqual(numbers([...court, one('Break')], {}), { Score: 10, Opening: 20, Player: 20, Break: 20 });
  const ground = [one('Line-ups', -5, 'ground'), one('Table', -5, 'ground'), one('Score', 12, 'ground'), one('Goal', -14, 'ground')];
  assert.deepEqual(numbers([...ground, one('Break')], {}), { 'Line-ups': 20, Table: 20, Score: 21, Goal: 20, Break: 20 });
  assert.deepEqual(numbers([one('Title', -20), one('Opening', -5, 'talk')], {}), { Title: 20, Opening: 20 }, 'two sets');
  const row = (title) => ({ graphic: title, label: title });
  const rundown = { cues: ['Goal', 'Table'].map(row), stays: {} };
  assert.deepEqual(staying(ground, rundown).filter(({ on }) => on).map(({ title }) => title), ['Score']);
  assert.deepEqual(staying(ground, null).filter(({ on }) => on).map(({ title }) => title), ['Score'], 'also before anybody said it');
  // One Take of both: Studio takes no two on one layer.
  const both = { ...rundown, cues: ['Table', 'Line-ups'].map(row), folders: [{ name: 'Both', mode: 'together', cues: ['Table', 'Line-ups'] }] };
  assert.deepEqual(layersFrom(ground, both), [21, 20, 22, 20]);
});

test('the order of the running order counts, not the one in which the graphics are handed over', () => {
  const rundown = { cues: ['Logo', 'Strap', 'Score'].map((title) => ({ graphic: title, label: title })), stays: { Score: true, Logo: true } };
  assert.deepEqual(layersFrom([one('Late'), one('Score'), one('Strap'), one('Logo')], rundown), [20, 22, 20, 21]);
});

test('graphics that go up together get layers that differ, below everything that stays', () => {
  const all = ['A', 'B', 'C', 'D', 'Score'].map((title) => one(title));
  assert.deepEqual(numbers(all, { Score: true }, [['A', 'B'], ['C', 'D']]), { A: 20, B: 21, C: 20, D: 21, Score: 22 });
  assert.deepEqual(numbers(all, { Score: true }, [['A', 'Score']]), { A: 20, B: 20, C: 20, D: 20, Score: 21 });
  assert.deepEqual(layersBy(all, { Score: true }, [['A', 'B', 'C']]).lifted, [{ title: 'B', with: ['A'] }, { title: 'C', with: ['A', 'B'] }]);
  const row = (graphic) => ({ graphic, label: `${graphic} now` });
  const rundown = { cues: ['A', 'B', 'C', 'D', 'Score'].map(row), folders: [{ name: 'Goal', cues: ['A now', 'B now'], mode: 'together' }, { name: 'Row', cues: ['C now', 'D now'] }], stays: { Score: true } };
  assert.deepEqual(layersFrom(all, rundown), [20, 21, 20, 20, 22]);
  assert.deepEqual(staying(all, rundown), [{ title: 'A', on: false }, { title: 'B', on: false, with: ['A'] }, { title: 'C', on: false }, { title: 'D', on: false }, { title: 'Score', on: true }]);
});

test('without a word about it everything is as before, and so it is where the word has a fault', () => {
  const all = [one('Title', -20), one('Score'), one('Corner', 30)];
  for (const rundown of [null, { cues: [] }, { cues: [], stays: { Score: 'yes' } }, { cues: [], stays: ['Score'] }]) {
    assert.deepEqual(layersFrom(all, rundown), [20, 21, 30]);
    assert.deepEqual(staying(all, rundown).map(({ on }) => on), [false, true, true]);
  }
  assert.equal(layersFrom([one('A'), one('B')], { cues: [] }), null);
});

test('the first press changes one graphic and no other', () => {
  const all = [one('Title', -20), one('Score'), one('Strap'), one('Corner', 30), one('Wipe')];
  const on = (rundown) => staying(all, rundown).filter((graphic) => graphic.on).map(({ title }) => title);
  const first = stayingNow(null, all, 'Strap', false);
  assert.deepEqual(first, { cues: [], stays: { Score: true, Strap: false } });
  assert.deepEqual([on(null), on(first)], [['Score', 'Strap', 'Corner'], ['Score', 'Corner']]);
  assert.deepEqual(on(stayingNow(first, all, 'Corner', false)), ['Score']);
  assert.deepEqual(on(stayingNow(first, all, 'Title', true)), ['Title', 'Score', 'Corner']);
  // Off and on again is where it was, also in a set.
  const list = [one('List', 18), one('Name', -20), one('Break')];
  const said = { cues: [], stays: {} };
  const off = stayingNow(said, list, 'List', false);
  assert.deepEqual([off.stays, stayingNow(off, list, 'List', true)], [{ List: false }, said]);
  const sky = { cues: [], stays: { Title: 'behind' } };
  assert.deepEqual(staying(all, sky).find(({ title }) => title === 'Title'), { title: 'Title', on: true, behind: true }, 'no press could give that back');
});

test('no take of a show lands unseen under an older full picture', () => {
  // The order of a tournament evening that an agent made. All but the score fill the same place.
  const order = ['Opening', 'Bracket', 'Maps', 'Player', 'Score', 'Break', 'Bracket', 'Winner', 'Break', 'Bracket'];
  const titles = [...new Set(order)];
  const under = (layers) => {
    const layer = Object.fromEntries(titles.map((title, i) => [title, layers[i]]));
    let up = [];
    return order.filter((title) => {
      up = [...up.filter((other) => other !== title && layer[other] !== layer[title]), title];
      return up.some((other) => other !== 'Score' && layer[other] > layer[title]);
    });
  };
  assert.deepEqual(under(titles.map((_, i) => 20 + i)), ['Bracket', 'Break', 'Bracket']);
  assert.deepEqual(under(layersFrom(titles.map((title) => one(title)), { cues: [], stays: { Score: true } })), []);
});

test('a copy does on air what its original does, and the others stay as they are among themselves', () => {
  const shows = [
    [one('Name', -20), one('Title', -20), one('Corner', 30), one('List', 18), one('Own', 0), one('Wipe', 0)],
    // Two sets with the same numbers, which keep apart.
    [one('Name', -20), one('List', 18), one('Guest', -20, 'talk'), one('Topic', -20, 'talk'), one('Under', 17, 'talk')],
    [one('Back', 21), one('Name', -22), one('Own'), one('Corner', 23), one('Other')],
  ];
  for (const show of shows) for (const rundown of [null, { cues: [], stays: {} }, { cues: [], stays: { Own: true } }, { cues: [], stays: { Name: true, Corner: false, List: 'behind' } }]) for (const [at, { title, transition }] of show.entries()) {
    const { mark, stays } = asOriginal(show, at, rundown);
    const all = [...show, { title: 'Copy', mark, transition }];
    const now = stays === undefined ? rundown : { ...rundown, stays: { ...rundown.stays, Copy: stays } };
    assert.deepEqual(partsNow(all, now), [...partsNow(show, rundown), partsNow(show, rundown)[at]], title);
    const [before, after] = [layersFrom(show, rundown), layersFrom(all, now)];
    for (const [i, a] of show.entries()) for (const [j, b] of show.entries()) assert.equal(Math.sign(after[i] - after[j]), Math.sign(before[i] - before[j]), `a copy of ${title}: ${a.title} and ${b.title}`);
    // Two replace each other only when both take turns.
    assert.equal(after[at] === after.at(-1), before.some((layer, i) => i !== at && layer === before[at]) || (stays ?? partsNow(show, rundown)[at]) === false, `${title} and its copy`);
  }
});

test('a copy stays on its side of those that take turns, also at the end of the range', () => {
  const one = (title, layer) => ({ title, mark: { set: 'basics', layer: Math.abs(layer), shared: layer < 0 }, transition: false });
  const copyOf = (graphics, at, rundown) => { const { mark } = asOriginal(graphics, at, rundown); return layersFrom([...graphics, { title: 'Copy', mark, transition: false }], rundown); };
  assert.deepEqual(copyOf([one('Back', 1), one('Name', -20)], 0, null), [1, 20, 2]);
  assert.deepEqual(copyOf([one('Back', 1), one('Under', 2), one('Name', -20)], 0, null), [1, 2, 20, 3]);
  assert.deepEqual(copyOf([one('Name', -20), one('Corner', 100)], 1, null), [20, 100, 99]);
  const [back, name, copy] = copyOf([one('Back', 1), one('Name', -20)], 0, { cues: [], stays: {} });
  assert.ok(back < name && copy < name && back !== copy, `${[back, name, copy]}`);
  // One without a number has the free 20, and keeps it.
  assert.deepEqual(copyOf([one('Back', 21), one('Name', -22), { title: 'Own', mark: null, transition: false }], 0, null), [21, 22, 20, 19]);
  const full = [one('Back', 1), one('Name', -3), one('Under', 2)];
  assert.throws(() => asOriginal(full, 0, null), /no free layer for a copy of Back/);
});

test('the page of a copy gets the mark of its own, or none', () => {
  const page = marked('<html><head><title>A</title></head></html>', of('basics', 18), 'list');
  assert.deepEqual(markIn(markedAs(page, 'list-2', of('basics', 17)), 'list-2'), of('basics', 17));
  assert.equal(markedAs(page, 'list-2', null), '<html><head><title>A</title></head></html>');
});
