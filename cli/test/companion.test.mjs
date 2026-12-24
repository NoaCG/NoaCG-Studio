// guards: cli/src/playout/companion.ts, cli/src/playout/companionRequest.ts
//
// COMPANION BUTTONS (docs/work-specs/companion-cues/spec.md AC-1): one press presses once, and only
// the button the cue was made for. Everything else - another button there, none, another page, no
// answer to the check - presses nothing and says why.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { Companion, rgbPicture } from '../dist/playout/companion.js';
import { readCompanionLook, readCompanionPress } from '../dist/playout/companionRequest.js';
import { runCompanion } from '../dist/commands/companion.js';
import { parseArgs } from '../dist/output.js';
import { createBridgeServer } from '../dist/playout/server.js';
import { startFakeCompanion } from './_fakeCompanion.mjs';

const mixer = () => ({ 1: { name: 'PAGE', buttons: {} }, 2: { name: 'Mixer', buttons: { '0/0': { text: 'Logo\non' }, '0/1': { text: 'Logo off', status: 'error' }, '1/0': {} } } });
const press = (fake, extra = {}) => ({ sendId: `s${Math.random()}`, address: fake.address, page: 2, row: 0, column: 0, name: 'Logo on', pageName: 'Mixer', ...extra });

async function withFake(t, options) {
  const fake = await startFakeCompanion({ pages: mixer(), ...options });
  const companion = new Companion(false, undefined, fake.satellitePort);
  t.after(() => {
    companion.close();
    fake.close();
  });
  return { fake, companion };
}

test('the same button on the same page is pressed once, and a repeated send id presses nothing', async (t) => {
  const { fake, companion } = await withFake(t);
  const request = press(fake);
  const [first, twin] = await Promise.all([companion.press(request), companion.press(request)]);
  assert.deepEqual(first, { ok: true, value: { to: fake.address } });
  assert.equal(twin.repeat, true);
  assert.equal((await companion.press(press(fake))).ok, true, 'a new press presses again');
  assert.deepEqual(fake.pressed, ['2/0/0', '2/0/0']);
});

test('a button that is not the one the cue was made for is not pressed, and the reason says what is there', async (t) => {
  const { fake, companion } = await withFake(t);
  const why = async (extra) => {
    const r = await companion.press(press(fake, extra));
    assert.equal(r.ok, false);
    assert.equal(r.error.code, 'refused');
    return r.error.message;
  };
  assert.equal(await why({ name: 'Camera 1' }), 'The button at page 2, row 0, column 0 in Companion is now “Logo on”, not “Camera 1”. Nothing was pressed.');
  assert.match(await why({ row: 1 }), /is now a button without text, not “Logo on”/);
  assert.match(await why({ row: 3 }), /has no button at page 2, row 3, column 0/);
  assert.match(await why({ pageName: 'Router' }), /Page 2 in Companion is now “Mixer”, not “Router”/);
  assert.match(await why({ page: 9 }), /has no page 9/);
  // Any name will do still means a button, on the same page.
  assert.match(await why({ name: undefined, row: 3 }), /has no button/);
  assert.match(await why({ name: undefined, pageName: 'Router' }), /not “Router”/);
  assert.deepEqual(fake.pressed, []);
  assert.equal((await companion.press(press(fake, { name: undefined }))).ok, true);
  // A page inserted in front moves every button on: the cue finds another page at its number.
  fake.pages = { 1: { name: 'PAGE' }, 2: { name: 'PAGE', buttons: { '0/0': {} } }, 3: mixer()[2] };
  assert.match(await why({}), /Page 2 in Companion is now “PAGE”/);
  assert.deepEqual(fake.pressed, ['2/0/0']);
});

test('a button that goes away between the look and the press is told by Companion’s 204', async (t) => {
  const { fake, companion } = await withFake(t);
  const pages = fake.pages;
  let left = 4;
  fake.onRead = (req, res) => {
    fake.onRead = --left ? fake.onRead : null;
    const value = req.url.includes('page_number') ? 'Mixer' : req.url.includes('b_text') ? 'Logo on' : '1';
    if (!left) fake.pages = {};
    res.writeHead(200).end(value);
  };
  const r = await companion.press(press(fake));
  assert.equal(r.error?.code, 'refused');
  assert.match(r.error.message, /no button at page 2, row 0, column 0/);
  fake.pages = pages;
});

test('no answer to the look presses nothing; no answer to the press is uncertain', async (t) => {
  const { fake, companion } = await withFake(t);
  fake.onRead = () => undefined;
  const started = Date.now();
  const silent = await companion.press(press(fake));
  assert.equal(silent.error.code, 'unreachable');
  assert.ok(Date.now() - started < 1500, 'and it gives up soon');
  assert.deepEqual(fake.pressed, []);
  fake.onRead = null;
  fake.onPress = (req) => req.socket.destroy();
  const lost = await companion.press(press(fake));
  assert.equal(lost.error.code, 'uncertain');
  assert.deepEqual(fake.pressed, ['2/0/0'], 'pressed once, never again');
  const nobody = await companion.press(press(fake, { address: '127.0.0.1:1' }));
  assert.equal(nobody.error.code, 'unreachable');
  assert.equal((await companion.press(press(fake, { address: '8.8.8.8:8000' }))).error.code, 'refused');
});

test('a Companion that stops answering ends in an answer, on kept connections too', async (t) => {
  const { fake, companion } = await withFake(t);
  const places = [{ page: 2, row: 0, column: 0 }];
  let stray = null;
  const note = (e) => (stray = e);
  process.on('unhandledRejection', note);
  t.after(() => process.off('unhandledRejection', note));
  await companion.look({ address: fake.address, places });
  fake.onRead = () => undefined;
  await assert.rejects(companion.look({ address: fake.address, places }), /did not answer in time/);
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(stray, null, 'nothing is left behind that would end the Bridge');
});

test('a page being read does not hold up a press', async (t) => {
  const { fake, companion } = await withFake(t);
  fake.onRead = (req, res) => setTimeout(() => fake.answer(req, res), 40);
  const reading = companion.page({ address: fake.address, page: 2, pictures: false });
  assert.equal((await companion.press(press(fake))).ok, true);
  assert.equal((await reading).buttons.length, 3);
});

test('one lookup of a name serves the look, the check and the press', async (t) => {
  const { fake } = await withFake(t);
  const port = fake.address.split(':')[1];
  let asked = 0;
  let answer = null;
  const companion = new Companion(false, undefined, fake.satellitePort, () => (asked++, answer ?? new Promise(() => undefined)));
  t.after(() => companion.close());
  const at = { address: `studio.local:${port}`, places: [] };
  await Promise.all([assert.rejects(companion.look(at), /too long/), assert.rejects(companion.look(at), /too long/)]);
  await assert.rejects(companion.look(at), /too long/);
  assert.equal(asked, 1, 'a name that is not found is looked up once at a time');
  asked = 0;
  answer = Promise.resolve('127.0.0.1');
  const fresh = new Companion(false, undefined, fake.satellitePort, () => (asked++, answer));
  t.after(() => fresh.close());
  assert.equal((await fresh.press(press(fake, { address: at.address }))).ok, true);
  assert.equal(asked, 1, 'the press goes to the address that was checked');
});

test('an error answered to the press is uncertain, because the press had arrived', async (t) => {
  const { fake, companion } = await withFake(t);
  fake.onPress = (req, res) => res.writeHead(500).end();
  const r = await companion.press(press(fake));
  assert.equal(r.error.code, 'uncertain');
  assert.match(r.error.message, /answered 500/);
});

test('another program at the address is not read as an empty Companion', async (t) => {
  const { fake, companion } = await withFake(t);
  fake.onRead = (req, res) => res.writeHead(404).end('<h1>404</h1>');
  await assert.rejects(companion.look({ address: fake.address, places: [{ page: 1, row: 0, column: 0 }] }), /is not Companion \(404\)/);
});

test('a look names the buttons and pages that are there, and a device fault', async (t) => {
  const { fake, companion } = await withFake(t);
  const at = (page, row, column) => ({ page, row, column });
  assert.deepEqual(await companion.look({ address: fake.address, places: [at(2, 0, 0), at(2, 0, 1), at(2, 3, 3), at(7, 0, 0)] }), {
    buttons: [{ ...at(2, 0, 0), text: 'Logo on' }, { ...at(2, 0, 1), text: 'Logo off', fault: true }],
    pages: [{ page: 2, name: 'Mixer' }],
  });
});

test('a page comes with its pictures, and without them it says why', async (t) => {
  const { fake, companion } = await withFake(t);
  const page = await companion.page({ address: fake.address, page: 2 });
  assert.deepEqual([page.name, page.last, page.rows, page.columns, page.pictures], ['Mixer', true, 4, 8, 'shown']);
  assert.deepEqual(page.buttons.map((b) => [b.row, b.column, b.text, b.image]), [
    [0, 0, 'Logo on', 'data:image/png;base64,AAAA'], [0, 1, 'Logo off', 'data:image/png;base64,AAAA'], [1, 0, '', 'data:image/png;base64,AAAA'],
  ]);
  fake.formats = '';
  assert.match((await companion.page({ address: fake.address, page: 2 })).buttons[0].image, /^data:image\/bmp;base64,/);
  fake.subscriptions = false;
  const plain = await companion.page({ address: fake.address, page: 2 });
  assert.deepEqual([plain.pictures, plain.buttons.length, 'image' in plain.buttons[0]], ['setting', 3, false]);
  fake.api = '1.7.0';
  assert.equal((await companion.page({ address: fake.address, page: 2 })).pictures, 'old');
  fake.pages[2].buttons['5/9'] = { text: 'Far' };
  const wide = await companion.page({ address: fake.address, page: 2 });
  assert.deepEqual([wide.rows, wide.columns], [6, 10]);
  assert.equal((await companion.page({ address: fake.address, page: 1 })).last, false);
  await assert.rejects(companion.page({ address: fake.address, page: 5 }), /no page 5/);
  const deaf = createServer(() => undefined);
  await new Promise((r) => deaf.listen(0, '127.0.0.1', r));
  const noSatellite = new Companion(false, undefined, deaf.address().port);
  assert.equal((await noSatellite.page({ address: fake.address, page: 2 })).pictures, 'none');
  noSatellite.close();
  deaf.close();
});

test('raw picture bytes become a bitmap a browser reads, first row at the top', () => {
  const bmp = Buffer.from(rgbPicture(Buffer.from([255, 0, 0, 0, 255, 0, 0, 0, 255, 9, 9, 9]), 2).split(',')[1], 'base64');
  assert.equal(bmp.toString('latin1', 0, 2), 'BM');
  assert.deepEqual([bmp.readInt32LE(18), bmp.readInt32LE(22), bmp.length], [2, -2, 70]);
  assert.deepEqual([...bmp.subarray(54, 60)], [0, 0, 255, 0, 255, 0]);
  assert.equal(rgbPicture(Buffer.alloc(5), 2), undefined);
});

test('a malformed request is refused before anything is read', () => {
  const ok = { sendId: 's', address: '127.0.0.1:8000', page: 1, row: 0, column: 0, name: 'A', pageName: 'P' };
  assert.deepEqual(readCompanionPress(ok), ok);
  for (const bad of [{ sendId: '' }, { address: 'http://x/' }, { address: 'a@b' }, { address: '' }, { page: 0 }, { row: -1 }, { column: 1.5 }, { name: 5 }, { pageName: undefined }]) {
    assert.throws(() => readCompanionPress({ ...ok, ...bad }), (e) => e.code === 'usage', JSON.stringify(bad));
  }
  assert.throws(() => readCompanionLook({ address: ok.address, places: Array(201).fill(ok) }), (e) => e.code === 'usage');
});

test('the Bridge serves the three routes to a paired page only, and looks spend no send', async (t) => {
  const { fake, companion } = await withFake(t);
  const log = [];
  const server = createBridgeServer({ adapters: [], token: 'tok', origins: ['https://noacg.studio'], version: 't', companion }, (line) => log.push(line));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const call = async (route, body, token = 'tok') => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://noacg.studio', Authorization: `Bearer ${token}` }, body: JSON.stringify({ v: 2, ...body }) });
    return { status: res.status, body: await res.json() };
  };
  assert.equal((await call('/companion/press', press(fake), 'wrong')).status, 401);
  for (let i = 0; i < 30; i++) assert.equal((await call('/companion/look', { address: fake.address, places: [{ page: 2, row: 0, column: 0 }] })).body.look.buttons[0].text, 'Logo on');
  assert.equal((await call('/companion/page', { address: fake.address, page: 2 })).body.companionPage.name, 'Mixer');
  assert.deepEqual((await call('/companion/press', press(fake))).body.sent, { to: fake.address });
  assert.deepEqual((await call('/companion/press', press(fake, { name: 'X' }))).body.error.code, 'refused');
  assert.equal((await call('/companion/press', { ...press(fake), page: 'two' })).status, 400);
  assert.equal(log.filter((l) => l.startsWith('companion ')).length, 2);
});

test('the command lists every button with the names a cue uses, and presses nothing', async (t) => {
  const { fake } = await withFake(t);
  const run = async (...args) => {
    const out = [];
    const code = await runCompanion(parseArgs(['companion', '--address', fake.address, ...args]), { result: (v) => out.push(v), say: () => undefined, log: () => undefined });
    return { code, ...out[0] };
  };
  const all = await run();
  assert.equal(all.code, 0);
  assert.deepEqual(all.buttons, [
    { page: 2, row: 0, column: 0, name: 'Logo on', pageName: 'Mixer' },
    { page: 2, row: 0, column: 1, name: 'Logo off', pageName: 'Mixer', fault: true },
    { page: 2, row: 1, column: 0, name: '', pageName: 'Mixer' },
  ]);
  assert.deepEqual((await run('--page', '1')).buttons, []);
  const gone = await run('--page', '9');
  assert.deepEqual([gone.code, gone.ok, gone.error], [1, false, 'Companion has no page 9.']);
  await assert.rejects(run('--page', '0'), /page number from 1/);
  assert.deepEqual(fake.pressed, []);
});
