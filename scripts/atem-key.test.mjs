// guards: src/control/atemKey.ts, src/control/polledSwitch.ts, src/control/playoutLink.ts
// The ATEM's graphics key on the page (docs/work-specs/bridge-atem-key AC-5): what it says for each
// reading, what a press sends, and what it says when the Bridge gives no clear answer.
import assert from 'node:assert/strict';
import test from 'node:test';
import './lib/tsResolve.mjs';

const { atemKeyView, createAtemKey, readAtemSetup, setupOf } = await import('../src/control/atemKey.ts');
const { readAtem, switchAtemKey, PLAYOUT_DEFAULTS } = await import('../src/control/playoutLink.ts');

const input = (id, name) => ({ id, name });
const keyer = (patch = {}) => ({ keyer: 1, onAir: true, inTransition: false, tie: false, fill: input(5, 'NoaCG fill'), key: input(6, 'NoaCG key'), ...patch });
const info = (patch = {}, key = {}) => ({ model: 'ATEM TVS HD8', protocol: '2.30', switchable: true, fadedToBlack: false, keyers: [keyer(key)], ...patch });
const { dsk } = setupOf('10.0.0.5', info(), keyer());
const ok = { state: 'ok', detail: 'Connected.' };
const seen = (reading) => atemKeyView({ busy: false, read: { at: 1, result: ok, reading } }, dsk);

test('the badge shows only while viewers may not see NoaCG, or nobody knows', () => {
  assert.deepEqual(seen(info()), { state: 'On', tone: 'ok', press: 'off', notes: [] });
  assert.deepEqual(seen(info({}, { onAir: false })), { state: 'Off', tone: 'warn', badge: 'Key off', press: 'on', notes: [] });
  assert.deepEqual(seen(info({ fadedToBlack: true })), { state: 'Faded to black', tone: 'warn', badge: 'Black', press: 'off', notes: [] });
  assert.equal(seen(info({ fadedToBlack: true }, { onAir: false })).badge, 'Key off');
  const away = atemKeyView({ busy: false, read: { at: 1, result: { state: 'server', detail: 'No ATEM answers at 10.0.0.5.' } } }, dsk);
  assert.deepEqual(away, { state: 'Not answering', tone: 'bad', badge: 'Key?', notes: ['No ATEM answers at 10.0.0.5.'] });
  assert.deepEqual(atemKeyView({ busy: false }, dsk), { state: '…', tone: 'idle', notes: [] });
});

test('nothing to press while the key is fading, changed at the mixer, or on an unknown ATEM', () => {
  assert.equal(seen(info({}, { inTransition: true })).press, undefined);
  for (const [reading, note] of [
    [info({ model: 'ATEM Mini' }), /This is ATEM Mini now, not ATEM TVS HD8\. Choose the key again/],
    [info({}, { fill: input(7, 'Laptop') }), /DSK 1 carries Laptop now/],
    [info({}, { key: input(7, 'Laptop') }), /DSK 1 carries NoaCG fill now/],
    [info({}, { keyer: 2 }), /has no DSK 1/],
  ]) {
    const view = seen(reading);
    assert.equal(view.press, undefined);
    assert.equal(view.badge, 'Key?');
    assert.match(view.notes[0], note);
  }
  const unknown = seen(info({ switchable: false }, { onAir: false }));
  assert.equal(unknown.press, undefined);
  assert.equal(unknown.badge, 'Key off', 'an ATEM that is only read still warns');
});

test('TIE is said, and does not take the button away', () => {
  const view = seen(info({}, { tie: true }));
  assert.equal(view.press, 'off');
  assert.match(view.notes[0], /TIE is on/);
});

test('an unclear press is said until a later reading shows the key there, is sent once, and a reading from before it is dropped', async () => {
  const reads = [];
  const sent = [];
  const key = createAtemKey({
    read: () => new Promise((resolve) => reads.push(resolve)),
    send: async (on) => { sent.push(on); return { state: 'bridge', detail: 'unclear', uncertain: true }; },
    setTimeout: () => 0,
    clearTimeout: () => {},
  });
  await key.press(true);
  reads[0]({ result: ok, reading: info({}, { onAir: false }) });
  await new Promise((r) => setImmediate(r));
  assert.equal(key.part.get().read, undefined, 'asked before the press');
  assert.deepEqual(atemKeyView(key.part.get(), dsk).notes, ['unclear']);
  // The mixer ignored it: the warning stays with the key still off.
  const ignored = { ...key.part.get(), read: { at: 9, result: ok, reading: info({}, { onAir: false }) } };
  assert.deepEqual([atemKeyView(ignored, dsk).state, atemKeyView(ignored, dsk).notes], ['Off', ['unclear']]);
  reads[1]({ result: ok, reading: info() });
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(atemKeyView(key.part.get(), dsk), { state: 'On', tone: 'ok', press: 'off', notes: [] });
  assert.deepEqual(sent, [true]);
  key.stop();
});

test('a refused press is said for a few readings, and no longer than it is true', () => {
  const sent = { at: 1, result: { state: 'server', detail: 'DSK 1 is fading.' }, press: true };
  const at = (n, key) => atemKeyView({ busy: false, sent, read: { at: n, result: ok, reading: info({}, key) } }, dsk);
  assert.deepEqual(at(2, { onAir: false }).notes, ['DSK 1 is fading.']);
  assert.deepEqual(at(4, { onAir: false }).notes, []);
  assert.deepEqual(at(2, { onAir: true }), { state: 'On', tone: 'ok', press: 'off', notes: [] });
});

test('the second click of a double-click never switches the key back', async () => {
  let time = 1000;
  const sent = [];
  const key = createAtemKey({
    read: async () => ({ result: ok, reading: info() }),
    send: async (on) => { sent.push(on); return ok; },
    setTimeout: () => 0,
    clearTimeout: () => {},
  }, () => time);
  await key.press(true);
  time += 150;
  await key.press(false);
  assert.deepEqual(sent, [true]);
  time += 400;
  await key.press(false);
  assert.deepEqual(sent, [true, false]);
  key.stop();
});

test('a stored setup is read whole or not at all', () => {
  assert.deepEqual(readAtemSetup({ host: ' 10.0.0.5 ', dsk }), { host: '10.0.0.5', dsk });
  assert.deepEqual(readAtemSetup({ host: '10.0.0.5', dsk: { ...dsk, fill: '5' } }), { host: '10.0.0.5' });
  for (const bad of [null, 'x', {}, { host: '' }, { host: 5 }]) assert.equal(readAtemSetup(bad), undefined);
});

test('the page sends the state wanted with what was set up, and takes only a whole answer for one', async (t) => {
  const settings = { ...PLAYOUT_DEFAULTS, agentToken: 'tok' };
  const calls = [];
  let answer;
  const real = globalThis.fetch;
  t.after(() => { globalThis.fetch = real; });
  globalThis.fetch = async (url, init) => {
    calls.push([new URL(url).pathname, JSON.parse(init.body)]);
    if (answer instanceof Error) throw answer;
    return new Response(answer.text ?? JSON.stringify(answer.body), { status: answer.http ?? 200 });
  };
  const press = async (a) => { answer = a; return switchAtemKey(settings, { host: '10.0.0.5', dsk }, true); };

  assert.equal((await press({ body: { ok: true, v: 2, raw: 'DSK 1 on', session: 's' } })).state, 'ok');
  assert.deepEqual(calls[0], ['/act', {
    target: { adapter: 'atem', host: '10.0.0.5' },
    action: { verb: 'key', slot: { adapter: 'atem', keyer: 1 }, on: true, expected: { model: 'ATEM TVS HD8', fill: 5, key: 6 } },
  }]);
  const refused = await press({ body: { ok: false, v: 2, error: { hop: 'target', code: 'refused', detail: 'DSK 1 is fading.' } } });
  assert.deepEqual([refused.state, refused.detail, refused.uncertain], ['server', 'DSK 1 is fading.', undefined]);
  for (const a of [new Error('gone'), { text: 'not json' }, { text: '' }, { body: { ok: true, v: 2 } }, { body: { ok: false, v: 2 } },
    { body: { ok: false, v: 2, error: { hop: 'target', code: 'uncertain', detail: 'Look at the mixer.' } } }]) {
    assert.equal((await press(a)).uncertain, true, JSON.stringify(a));
  }

  const read = async (a) => { answer = a; return readAtem(settings, '10.0.0.5'); };
  assert.deepEqual((await read({ body: { ok: true, v: 2, version: 'x', raw: 'x', atem: info() } })).reading, info());
  for (const atem of [undefined, {}, info({ keyers: undefined }), info({}, { onAir: 'yes' }), info({}, { fill: undefined })]) {
    const got = await read({ body: { ok: true, v: 2, version: 'x', raw: 'x', atem } });
    assert.equal(got.reading, undefined);
    assert.equal(got.result.state, 'bridge');
  }
  assert.match((await read({ http: 400, body: { ok: false, v: 2, error: { hop: 'agent', code: 'usage', detail: 'This Bridge has no adapter "atem".' } } })).result.detail, /started without the ATEM/);
});
