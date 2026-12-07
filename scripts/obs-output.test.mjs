// guards: src/control/obsOutput.ts, src/control/playoutLink.ts
// The production output's OBS row (docs/work-specs/bridge-obs-adapter, Setup step 4): when it reads,
// what it sends, what it says, and that a saved OBS target is never replaced behind the operator.
import assert from 'node:assert/strict';
import test from 'node:test';
import './lib/tsResolve.mjs';

const { createObsOutput, obsOutputView, OBS_READ_MS } = await import('../src/control/obsOutput.ts');
const { rememberObs, PLAYOUT_DEFAULTS } = await import('../src/control/playoutLink.ts');

const URL_ = 'https://noacg.studio/output?production=demo';
const target = { scene: 'Game', source: 'NoaCG demo', url: URL_ };
const ok = { state: 'ok', detail: 'Connected.' };
const reading = (slot, onProgram = true) => ({ result: ok, reading: { onProgram, ...(slot ? { slot } : {}) } });
const ours = (shown) => ({ source: 'NoaCG demo', shown, producer: 'html', page: URL_, generation: 1 });

/** A Bridge and a clock the test drives: each read waits until the test answers it. */
function harness() {
  const reads = [];
  const acts = [];
  const timers = new Map();
  let next = 0;
  const io = {
    read: (scene, source) => new Promise((resolve) => reads.push({ scene, source, resolve })),
    act: (slot, verb, url) => new Promise((resolve) => acts.push({ slot, verb, url, resolve })),
    setTimeout: (run, ms) => {
      const id = ++next;
      timers.set(id, { run, ms });
      return id;
    },
    clearTimeout: (id) => timers.delete(id),
  };
  const fire = () => {
    const [[id, t]] = [...timers];
    timers.delete(id);
    assert.equal(t.ms, OBS_READ_MS);
    t.run();
  };
  return { io, reads, acts, timers, fire };
}
const settle = () => new Promise((r) => setImmediate(r));

test('reads at once and every few seconds, and stops with the row', async () => {
  const h = harness();
  const row = createObsOutput(target, h.io);
  assert.equal(h.reads.length, 1);
  assert.deepEqual([h.reads[0].scene, h.reads[0].source], ['Game', 'NoaCG demo']);
  h.reads[0].resolve(reading(undefined));
  await settle();
  assert.equal(obsOutputView(row.part.get(), URL_).state, 'Off');
  h.fire();
  assert.equal(h.reads.length, 2);
  row.stop();
  h.reads[1].resolve(reading(ours(true)));
  await settle();
  assert.equal(h.timers.size, 0, 'a stopped row schedules nothing');
  assert.equal(obsOutputView(row.part.get(), URL_).state, 'Off', 'a stopped row takes no reading');
});

test('Put on air sends one take of the output URL to the source, and reads again after it', async () => {
  const h = harness();
  const row = createObsOutput(target, h.io);
  h.reads[0].resolve(reading(undefined));
  await settle();
  const pressed = row.press('take');
  assert.equal(row.part.get().busy, true);
  assert.equal(h.timers.size, 0, 'no reading is scheduled while the press is on the wire');
  void row.press('take');
  assert.equal(h.acts.length, 1, 'a second press while busy sends nothing');
  assert.deepEqual(h.acts[0], { ...h.acts[0], slot: { adapter: 'obs', scene: 'Game', source: 'NoaCG demo' }, verb: 'take', url: URL_ });
  h.acts[0].resolve({ state: 'ok', detail: 'Connected.' });
  await pressed;
  assert.equal(h.reads.length, 2);
  h.reads[1].resolve(reading(ours(true), false));
  await settle();
  assert.deepEqual(obsOutputView(row.part.get(), URL_), { state: 'Scene not on program', tone: 'warn', shown: true });
  h.fire();
  h.reads[2].resolve(reading(ours(true), true));
  await settle();
  assert.deepEqual(obsOutputView(row.part.get(), URL_), { state: 'On air', tone: 'ok', shown: true });
});

test('a reading already on its way when a press goes is dropped', async () => {
  const h = harness();
  const row = createObsOutput(target, h.io);
  const pressed = row.press('out');
  h.acts[0].resolve(ok);
  await pressed;
  // The first reading, asked before the press, answers last: it describes OBS before the press.
  h.reads[0].resolve(reading(ours(true)));
  await settle();
  assert.equal(row.part.get().read, undefined);
  h.reads[1].resolve(reading(ours(false)));
  await settle();
  assert.equal(obsOutputView(row.part.get(), URL_).state, 'Off');
});

test('a refused press stays said; one with no clear answer is not sent again and gives way to the next reading', async () => {
  const h = harness();
  const row = createObsOutput(target, h.io);
  h.reads[0].resolve(reading(undefined));
  await settle();
  let pressed = row.press('take');
  h.acts[0].resolve({ state: 'server', detail: '"Game" is the name of a scene in OBS, not of a source.' });
  await pressed;
  h.reads[1].resolve(reading(undefined));
  await settle();
  assert.deepEqual(obsOutputView(row.part.get(), URL_), { state: 'Off', tone: 'bad', problem: '"Game" is the name of a scene in OBS, not of a source.', shown: false });

  pressed = row.press('take');
  h.acts[1].resolve({ state: 'bridge', detail: 'NoaCG Bridge gave no clear answer. Look at OBS before trying again.', uncertain: true });
  await pressed;
  assert.equal(obsOutputView(row.part.get(), URL_).problem, 'NoaCG Bridge gave no clear answer. Look at OBS before trying again.');
  h.reads[2].resolve(reading(ours(true)));
  await settle();
  assert.deepEqual(obsOutputView(row.part.get(), URL_), { state: 'On air', tone: 'ok', shown: true });
  assert.equal(h.acts.length, 2, 'the unclear take was not sent again');
});

test('another page in the source is never this production on air', () => {
  const other = { ...ours(true), page: 'https://example.com/other' };
  assert.deepEqual(obsOutputView({ busy: false, read: { at: 1, ...reading(other) } }, URL_), { state: 'Another page', tone: 'warn', shown: false });
  assert.equal(obsOutputView({ busy: false }, null).state, 'Available after publishing');
});

test('a saved OBS scene is kept when this OBS no longer lists it; a first connect saves the program scene', (t) => {
  let stored = JSON.stringify({ ...PLAYOUT_DEFAULTS, agentToken: 'tok', obs: { scene: 'Old', source: 'Overlay' }, v: 1 });
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: () => stored, setItem: (_k, v) => { stored = v; } },
  });
  t.after(() => (prior ? Object.defineProperty(globalThis, 'localStorage', prior) : delete globalThis.localStorage));
  const asked = { ...PLAYOUT_DEFAULTS, agentToken: 'tok' };
  const info = { canvas: { width: 1920, height: 1080 }, programScene: 'Scene', scenes: ['Scene', 'Game'] };
  rememberObs(asked, info);
  assert.deepEqual(JSON.parse(stored).obs, { scene: 'Old', source: 'Overlay' });
  stored = JSON.stringify({ ...PLAYOUT_DEFAULTS, agentToken: 'tok', v: 1 });
  rememberObs(asked, info);
  assert.deepEqual(JSON.parse(stored).obs, { scene: 'Scene' });
});

test('a press or a reading that throws leaves the row working', async () => {
  const h = harness();
  h.io.act = () => Promise.reject(new Error('boom'));
  const row = createObsOutput(target, h.io);
  h.reads[0].resolve(reading(undefined));
  await settle();
  await row.press('take');
  assert.equal(row.part.get().busy, false);
  assert.equal(row.part.get().sent.result.uncertain, true);
  h.reads[1].resolve(reading(undefined));
  await settle();
  h.io.read = () => Promise.reject(new Error('gone'));
  h.fire();
  await settle();
  assert.equal(obsOutputView(row.part.get(), URL_).state, 'Not answering');
  assert.equal(h.timers.size, 1, 'reading goes on after a reading that threw');
  row.stop();
});
