// guards: src/model/pictureTrial.ts
//
// WHICH GRAPHICS OPEN WITH THEIR PICTURE (docs/work-specs/type-on-graphic/spec.md, "When the picture
// shows", rules 1 and 6): this browser's record, and what a press may change in it.

import test from 'node:test';
import assert from 'node:assert/strict';

const store = () => {
  const kept = new Map();
  return { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)), removeItem: (k) => kept.delete(k) };
};
const OPEN = 'noacg-picture-open';
globalThis.location = { search: '' };
let tabs = 0;
/** A tab of the browser, loaded now; `session` is its own memory, kept over a reload. */
const tab = async (browser, session = store()) => {
  globalThis.localStorage = browser;
  globalThis.sessionStorage = session;
  return import(`../src/model/pictureTrial.ts?tab=${++tabs}`);
};

test('a graphic is closed until it is opened, and is then remembered until it is closed', async () => {
  const browser = store();
  const page = await tab(browser);
  assert.equal(page.pictureOpen('score'), false);
  page.choosePicture('score', true);
  const later = await tab(browser);
  assert.equal(later.pictureOpen('score'), true);
  assert.equal(later.pictureOpen('table'), false);
  later.choosePicture('score', false);
  assert.equal((await tab(browser)).pictureOpen('score'), false);
});

test('a library graphic is one in every production, another is the production’s own', async () => {
  const { pictureKey } = await tab(store());
  assert.equal(pictureKey({ id: 'copy one', graphicId: 'score' }), pictureKey({ id: 'copy two', graphicId: 'score' }));
  assert.equal(pictureKey({ id: 'own', graphicId: null }), 'own');
  assert.equal(pictureKey({ id: 'own' }), 'own');
});

test('a press changes its own graphic alone, whatever another tab pressed meanwhile', async () => {
  const browser = store();
  (await tab(browser)).choosePicture('one', true);
  const first = await tab(browser);
  const second = await tab(browser);
  first.choosePicture('one', false);
  second.choosePicture('two', true);
  assert.equal(second.pictureOpen('one'), true, 'the page itself does not move');
  const later = await tab(browser);
  assert.deepEqual([later.pictureOpen('one'), later.pictureOpen('two')], [false, true]);
});

test('switched off nothing is open, and on again everything is as it was; Auto of the trial is on', async () => {
  const browser = store();
  browser.setItem('spx-gfx-prefs', JSON.stringify({ v: 2, picture: 'auto' }));
  const page = await tab(browser);
  assert.equal(page.pictureOffered(), true);
  page.choosePicture('score', true);
  page.offerPicture(false);
  assert.equal(page.pictureOpen('score'), false);
  const later = await tab(browser);
  assert.deepEqual([later.pictureOffered(), later.pictureOpen('score')], [false, false]);
  later.offerPicture(true);
  assert.equal(later.pictureOpen('score'), true);
});

test('a fault closes the picture in its tab until a press, and never changes the choice', async () => {
  const browser = store();
  const session = store();
  const page = await tab(browser, session);
  page.choosePicture('score', true);
  page.pictureStops('score');
  assert.equal(page.pictureOpen('score'), false);
  assert.equal((await tab(browser, session)).pictureOpen('score'), false, 'also over a reload');
  assert.equal((await tab(browser)).pictureOpen('score'), true, 'a new tab has the choice');
  const reloaded = await tab(browser, session);
  reloaded.offerPicture(false);
  reloaded.offerPicture(true);
  assert.equal(reloaded.pictureOpen('score'), false);
  reloaded.choosePicture('score', true);
  assert.equal((await tab(browser, session)).pictureOpen('score'), true);
});

test('a newer record is left alone, a broken one is empty, and without storage the page remembers', async () => {
  const browser = store();
  const newer = JSON.stringify({ v: 2, graphics: { score: 'open' } });
  browser.setItem(OPEN, newer);
  const old = await tab(browser);
  old.choosePicture('score', true);
  assert.equal(old.pictureOpen('score'), true);
  assert.equal(browser.getItem(OPEN), newer);

  const session = store();
  session.setItem('noacg-picture-stopped', newer);
  const after = await tab(store(), session);
  after.choosePicture('score', true);
  after.pictureStops('score');
  assert.equal(after.pictureOpen('score'), false);
  assert.equal(session.getItem('noacg-picture-stopped'), newer);

  browser.setItem(OPEN, '{"v":1,');
  const page = await tab(browser);
  assert.equal(page.pictureOpen('score'), false);
  page.choosePicture('score', true);
  assert.equal((await tab(browser)).pictureOpen('score'), true);

  const refuses = { getItem() { throw new Error('no'); }, setItem() { throw new Error('no'); }, removeItem() {} };
  const alone = await tab(refuses, refuses);
  alone.choosePicture('score', true);
  assert.equal(alone.pictureOpen('score'), true);
  alone.pictureStops('score');
  assert.equal(alone.pictureOpen('score'), false);
});

test('the record keeps the 500 graphics opened last', async () => {
  const browser = store();
  const page = await tab(browser);
  for (let i = 0; i <= 500; i += 1) page.choosePicture(`g${i}`, true);
  const { v, graphics } = JSON.parse(browser.getItem(OPEN));
  assert.deepEqual([v, graphics.length, graphics[0], graphics.at(-1)], [1, 500, 'g1', 'g500']);
});
