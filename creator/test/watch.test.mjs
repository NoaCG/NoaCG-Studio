// A graphic that never answers again is ended alone, and comes back when its files change.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { answerOf, Watch } from '../app/watch.mjs';

const forEver = () => new Promise(() => {});
const page = (origin, pid, answer) => ({ url: `${origin}/index.html`, osProcessId: pid, isDestroyed: () => false, executeJavaScript: answer });

test('only the graphic that is stuck is ended, and only after several tries', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const [good, stuck] = ['http://127.0.0.1:1', 'http://127.0.0.1:2'];
  const graphics = [{ name: 'a', origin: good, stamp: 0 }, { name: 'b', origin: stuck, stamp: 0 }];
  const ended = [];
  let told = 0;
  const watch = new Watch({
    graphics: () => graphics, onChange: () => { told += 1; }, end: (pid) => ended.push(pid),
    // A page that is just loading refuses, and that is an answer too.
    frames: () => [page(good, 10, async () => { throw new Error('gone'); }), page(stuck, 20, forEver), page(stuck, 20, forEver), page('http://127.0.0.1:20', 30, forEver)],
  });
  const look = async () => { const done = watch.look(); await new Promise(setImmediate); t.mock.timers.tick(2500); await done; };
  for (let i = 0; i < 3; i += 1) await look();
  assert.deepEqual([ended, told], [[], 0]);
  await look();
  assert.deepEqual([ended, told, graphics.map((one) => watch.stuck(one))], [[20], 1, [false, true]]);
  await look();
  assert.deepEqual(ended, [20]);
  graphics[1].stamp = 1;
  assert.equal(watch.stuck(graphics[1]), false);
});

test('a page that loads again is not waited for', { timeout: 5000 }, async () => {
  const one = (executeJavaScript) => ({ url: 'http://127.0.0.1:1/index.html?v=1', isDestroyed: () => false, executeJavaScript });
  assert.equal(await answerOf(one(async () => 7), ''), 7);
  assert.equal(await answerOf(one(async () => { throw new Error('gone'); }), ''), null);
  assert.equal(await answerOf(undefined, ''), null);
  const again = one(forEver);
  const answer = answerOf(again, '');
  again.url = 'http://127.0.0.1:1/index.html?v=2';
  assert.equal(await answer, null);
  assert.equal(await answerOf(one(forEver), '', 50), null);
  const closed = one(forEver);
  const last = answerOf(closed, '');
  closed.isDestroyed = () => true;
  assert.equal(await last, null);
});

test('a graphic whose process ended by itself is out too, and the others are still watched', async () => {
  const [gone, good] = ['http://127.0.0.1:1', 'http://127.0.0.1:2'];
  const graphics = [{ name: 'a', origin: gone, stamp: 0 }, { name: 'b', origin: good, stamp: 0 }];
  let alive = true;
  const dies = { ...page(gone, 10, async () => true), get url() { if (!alive) throw new Error('Render frame was disposed'); return `${gone}/index.html`; } };
  let frames = [page(good, 20, async () => true)];
  const watch = new Watch({ graphics: () => graphics, onChange: () => {}, end: () => assert.fail('it ended already'), frames: () => frames });
  await watch.look();
  // The good one was on the picture before, and is not now.
  frames = [dies];
  await watch.look();
  alive = false;
  for (let i = 0; i < 4; i += 1) await watch.look();
  assert.deepEqual(graphics.map((one) => watch.stuck(one)), [true, false]);
  // One that is not on the picture has no page either, and nothing is wrong with it.
  frames = [];
  for (let i = 0; i < 5; i += 1) await watch.look();
  assert.equal(watch.stuck(graphics[1]), false);
});
