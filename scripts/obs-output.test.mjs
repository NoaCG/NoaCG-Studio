// guards: src/control/obsOutput.ts, src/control/playoutLink.ts
// The production output's OBS row (docs/work-specs/bridge-obs-adapter, Setup step 4): when it reads,
// what it sends, what it says, and that a saved OBS target is never replaced behind the operator.
import assert from 'node:assert/strict';
import test from 'node:test';
import './lib/tsResolve.mjs';

const { createObsOutput, obsOutputsSeen, obsOutputView, OBS_LOAD_MS, OBS_READ_MS } = await import('../src/control/obsOutput.ts');
const { readObsScene, rememberObs, PLAYOUT_DEFAULTS } = await import('../src/control/playoutLink.ts');

const URL_ = 'https://noacg.studio/output?production=demo';
const target = { id: 'demo', scene: 'Game', source: 'NoaCG demo', url: URL_ };
const ok = { state: 'ok', detail: 'Connected.' };
const reading = (slot, onProgram = true) => ({ result: ok, reading: { onProgram, ...(slot ? { slot } : {}) } });
const ours = (shown) => ({ source: 'NoaCG demo', shown, producer: 'html', page: URL_, generation: 1 });

/** A Bridge and a clock the test drives: each read waits until the test answers it. */
function harness() {
  const reads = [];
  const acts = [];
  const timers = new Map();
  let next = 0;
  /** Not known unless a test says what the page hears. */
  const heard = { seen: null, now: 1_000_000 };
  const io = {
    held: new Set(),
    outputs: () => heard.seen,
    now: () => heard.now,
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
  return { io, reads, acts, timers, fire, heard };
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
  assert.deepEqual(obsOutputView({ busy: false, read: reading(other) }, URL_), { state: 'Another page', tone: 'warn', shown: false });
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
  assert.equal(row.part.get().sent.uncertain, true);
  h.reads[1].resolve(reading(undefined));
  await settle();
  h.io.read = () => Promise.reject(new Error('gone'));
  h.fire();
  await settle();
  assert.equal(obsOutputView(row.part.get(), URL_).state, 'Not answering');
  assert.equal(h.timers.size, 1, 'reading goes on after a reading that threw');
  row.stop();
});

// ── A Bridge that is not running (#5170) ────────────────────────────────────────────────────────

const gone = { result: { state: 'bridge', detail: 'NoaCG Bridge stopped answering: Failed to fetch' }, noBridge: true };
const quiet = { state: 'Bridge not running', tone: 'idle', shown: false };
const lost = { state: 'Not answering', tone: 'bad', problem: gone.result.detail, shown: false };

test('a Bridge that is not running is said quietly while this output is not in OBS', async () => {
  const { row, step } = await followed();
  assert.deepEqual(await step(null, gone), quiet);
  assert.equal((await step(null, reading(ours(false)))).state, 'Off', 'the row recovers by itself');
  assert.deepEqual(await step(null, gone), quiet);
  // A Bridge that runs and refuses is a fault as before.
  assert.equal((await step(null, { result: gone.result })).tone, 'bad');
  assert.equal(obsOutputView(row.part.get(), null).state, 'Available after publishing');
  row.stop();
});

test('a Bridge that stops while the output is shown stays a fault, also for a row made later', async () => {
  const { h, row, step } = await followed();
  await step(null);
  assert.deepEqual(await step(null, gone), lost);
  row.stop();
  const later = createObsOutput(target, h.io);
  h.reads.at(-1).resolve(gone);
  await settle();
  assert.deepEqual(obsOutputView(later.part.get(), URL_), lost);
  later.stop();
  const other = createObsOutput({ ...target, id: 'other' }, h.io);
  h.reads.at(-1).resolve(gone);
  await settle();
  assert.deepEqual(obsOutputView(other.part.get(), URL_), quiet, 'another output holds nothing');
  other.stop();
});

test('a Bridge that stops right after a press stays a fault until OBS is read again', async () => {
  for (const answer of [ok, { state: 'bridge', detail: 'Look at OBS.', uncertain: true }, { state: 'server', detail: 'OBS refused.' }]) {
    const { h, row, step } = await followed();
    await step(null, gone);
    const pressed = row.press('take');
    h.acts[0].resolve(answer);
    await pressed;
    h.reads[1].resolve(gone);
    await settle();
    const view = obsOutputView(row.part.get(), URL_);
    assert.deepEqual([view.state, view.tone, view.problem], ['Not answering', 'bad', answer === ok ? gone.result.detail : answer.detail]);
    h.fire();
    h.reads[2].resolve(reading(undefined));
    await settle();
    h.fire();
    h.reads[3].resolve(gone);
    await settle();
    // The good reading ends it, but a refusal stays said until the next press.
    if (answer.state === 'server') assert.equal(obsOutputView(row.part.get(), URL_).problem, 'OBS refused.');
    else assert.deepEqual(obsOutputView(row.part.get(), URL_), quiet);
    row.stop();
  }
});

test('a panel opened again while a press is on the wire does not forget what the press may have shown', async () => {
  const h = harness();
  const first = createObsOutput(target, h.io);
  const pressed = first.press('take');
  first.stop();
  const second = createObsOutput(target, h.io);
  h.reads.at(-1).resolve(reading(undefined));
  await settle();
  h.acts[0].resolve(ok);
  await pressed;
  h.fire();
  h.reads.at(-1).resolve(gone);
  await settle();
  assert.deepEqual(obsOutputView(second.part.get(), URL_), lost);
  second.stop();
});

test('an output still shown under the address it had before is not forgotten', async () => {
  const { h, row, step } = await followed();
  await step(null);
  row.stop();
  const moved = `${URL_}&destination=browser`;
  const later = createObsOutput({ ...target, url: moved }, h.io);
  h.reads.at(-1).resolve(reading(ours(true)));
  await settle();
  assert.equal(obsOutputView(later.part.get(), moved).state, 'Another page');
  h.fire();
  h.reads.at(-1).resolve(gone);
  await settle();
  assert.equal(obsOutputView(later.part.get(), moved).tone, 'bad');
  later.stop();
});

test('only a Bridge neither /state nor /health can connect to is not running', async (t) => {
  const stub = (name, value) => {
    const prior = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
    t.after(() => (prior ? Object.defineProperty(globalThis, name, prior) : delete globalThis[name]));
  };
  let permission = 'granted';
  stub('window', { location: { origin: 'https://noacg.studio', host: 'noacg.studio' } });
  stub('navigator', { userAgent: 'Chrome/150', permissions: { query: async () => ({ state: permission }) } });
  const asked = [];
  const refused = () => Promise.reject(new TypeError('Failed to fetch'));
  const silent = (init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted'))));
  const health = () => Promise.resolve(new Response(JSON.stringify({ ok: true, agent: 'noacg-bridge', v: 2, adapters: ['obs'] })));
  const answers = {};
  stub('fetch', (url, init) => {
    const path = new globalThis.URL(url).pathname;
    asked.push(path);
    return answers[path](init);
  });
  const read = () => readObsScene({ ...PLAYOUT_DEFAULTS, agentToken: 'tok' }, 'Game', 'NoaCG demo');

  Object.assign(answers, { '/state': refused, '/health': refused });
  assert.equal((await read()).noBridge, true);
  answers['/health'] = health;
  const site = await read();
  assert.equal(site.noBridge, undefined);
  assert.match(site.result.detail, /stopped answering/);
  answers['/health'] = refused;
  permission = 'denied';
  const blocked = await read();
  assert.deepEqual([blocked.noBridge, blocked.result.state], [undefined, 'permission']);

  // One that connects and says nothing is a fault at once, with no second question to wait for.
  asked.length = 0;
  answers['/state'] = silent;
  const hung = await read();
  assert.equal(hung.noBridge, undefined);
  assert.notEqual(hung.result.state, 'ok');
  assert.deepEqual(asked, ['/state']);
});

// ── Has OBS loaded the page? (#4618) ──────────────────────────────────────────────────────────

/** A row whose every reading the test answers: `step` lets time pass, sets what is heard, and reads. */
async function followed() {
  const h = harness();
  const row = createObsOutput(target, h.io);
  let n = 0;
  const step = async (seen, answer = reading(ours(true)), ms = OBS_READ_MS) => {
    if (n) h.fire();
    h.heard.now += ms;
    h.heard.seen = seen;
    h.reads[n++].resolve(answer);
    await settle();
    return obsOutputView(row.part.get(), URL_);
  };
  return { h, row, step };
}
const none = { ids: [], unsure: false };
const inObs = (...ids) => ({ ids, unsure: false });

test('a page OBS never loads is Loading…, then Not loaded with what to do, and can still be taken off', async () => {
  const { row, step } = await followed();
  assert.deepEqual(await step(none), { state: 'Loading…', tone: 'idle', shown: true });
  assert.equal((await step(none, undefined, OBS_LOAD_MS - 1)).state, 'Loading…');
  const late = await step(none);
  assert.equal(late.state, 'Not loaded');
  assert.equal(late.tone, 'warn');
  assert.match(late.advice, /restart OBS when you are not streaming/);
  assert.equal(late.shown, true, 'Take off stays');
  // OBS was restarted, or the network was only slow.
  assert.deepEqual(await step(inObs('a')), { state: 'On air', tone: 'ok', shown: true });
  // Its connection drops: what is on screen stays there.
  assert.equal((await step(none, undefined, OBS_LOAD_MS * 2)).state, 'On air');
  assert.equal((await step(null)).state, 'On air');
  row.stop();
});

test('pressing Take off on a page that never loaded does not say On air on the way', async () => {
  const { h, row, step } = await followed();
  await step(none);
  await step(none, undefined, OBS_LOAD_MS);
  const pressed = row.press('out');
  assert.equal(obsOutputView(row.part.get(), URL_).state, 'Not loaded');
  h.acts[0].resolve({ state: 'server', detail: 'OBS refused.' });
  await pressed;
  const refused = obsOutputView(row.part.get(), URL_);
  assert.deepEqual([refused.state, refused.tone, refused.problem, refused.advice], ['Not loaded', 'bad', 'OBS refused.', undefined]);
  row.stop();
});

test('a page that cannot know says On air as before, and waits from nothing afterwards', async () => {
  const { step } = await followed();
  await step(none);
  assert.deepEqual(await step(null, undefined, OBS_LOAD_MS), { state: 'On air', tone: 'ok', shown: true });
  assert.equal((await step(none, undefined, OBS_LOAD_MS)).state, 'Loading…');
  // Something may be there that cannot be told: never Not loaded.
  for (let i = 0; i < 3; i++) assert.equal((await step({ ids: [], unsure: true }, undefined, OBS_LOAD_MS)).state, 'Loading…');
  assert.equal((await step(none)).state, 'Loading…');
});

test('an entry left over from before OBS was restarted does not count, until it has outlived one', async () => {
  const { step } = await followed();
  assert.equal((await step(inObs('old'))).state, 'On air');
  const closed = { result: { state: 'server', detail: 'OBS is not running.' } };
  assert.equal((await step(inObs('old'), closed)).state, 'Not answering');
  assert.equal((await step(inObs('old'))).state, 'Loading…');
  assert.equal((await step(none)).state, 'Loading…', 'the wait starts when the old entry goes');
  assert.equal((await step(none, undefined, OBS_LOAD_MS)).state, 'Not loaded');
  // A Bridge that only missed one reading: the page is the same one, and is believed after 90 s.
  assert.equal((await step(inObs('same'), closed)).state, 'Not answering');
  assert.equal((await step(inObs('same'), undefined, 90_000)).state, 'On air');
});

test('a source that is not there takes no other source for its own, and one hidden and shown is the same page', async () => {
  const { step } = await followed();
  assert.equal((await step(inObs('other'), reading(undefined))).state, 'Off');
  assert.equal((await step(inObs('other'))).state, 'Loading…');
  assert.equal((await step(inObs('other', 'mine'))).state, 'On air');
  assert.equal((await step(inObs('mine'), reading(ours(false)))).state, 'Off');
  assert.equal((await step(inObs('mine'))).state, 'On air');
  assert.equal((await step(none, reading(ours(true), false))).state, 'Scene not on program');
});

test('which outputs count as this one in OBS', () => {
  const now = Date.parse('2026-12-27T12:00:00Z');
  const peer = (id, engine, more = {}) => ({ kind: 'output', id, engine, ...more });
  const heard = (more) => ({ joined: true, peers: [], destination: 'browser', seenAt: null, leftAt: null, ...more });
  const obs = 'OBS · Chromium 127';
  assert.equal(obsOutputsSeen(heard({ joined: false }), now), null);
  assert.deepEqual(obsOutputsSeen(heard({ peers: [peer('a', obs, { destinationId: 'browser' })] }), now), inObs('a'));
  assert.deepEqual(obsOutputsSeen(heard({ peers: [peer('s', obs, { scene: { id: 'x' } }), peer('o', obs, { destinationId: 'other' })] }), now), none);
  // From before destinations: it may be this one.
  assert.deepEqual(obsOutputsSeen(heard({ peers: [peer('old', obs)] }), now), { ids: [], unsure: true });
  assert.deepEqual(obsOutputsSeen(heard({ destination: undefined, peers: [peer('old', obs)] }), now), inObs('old'));
  // A heartbeat speaks for an output only while the channel lists none, and not for one that just left.
  const seenAt = '2026-12-27T11:58:00Z';
  assert.deepEqual(obsOutputsSeen(heard({ seenAt }), now), { ids: [], unsure: true });
  assert.deepEqual(obsOutputsSeen(heard({ seenAt, peers: [peer('c', 'Chrome 140')] }), now), none);
  assert.deepEqual(obsOutputsSeen(heard({ seenAt, leftAt: Date.parse(seenAt) }), now), none);
  // Its connection may be what went, and its next beat is up to a minute and a half away.
  assert.deepEqual(obsOutputsSeen(heard({ seenAt, leftAt: now - 60_000 }), now), { ids: [], unsure: true });
  assert.deepEqual(obsOutputsSeen(heard({ seenAt: '2026-12-27T11:50:00Z' }), now), none);
});
