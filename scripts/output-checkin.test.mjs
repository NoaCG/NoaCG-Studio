// guards: src/output/checkin.ts, src/control/livePath.ts
//
// THE OUTPUT'S CHECK-IN (migration 0140): which program renders the page, what OBS says, one
// session id per page, and the fall back to the old heartbeat. Above all: a host that is missing,
// refuses, throws or never answers changes nothing but what the check-in reports.

import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

const { ABSENT_RETRY_BEATS, BEAT_CAP_MS, FAILED_RETRY_BEATS, NORMAL_BEAT_MS, OBS_ANSWER_MS, PARKED_BEAT_MS, PARK_AFTER_MS, createCheckin, createCheckinPace, keptActivity, keptInstances, wakesOutput, outputProgram, outputSessionId, pageReloaded, uuidFrom, watchHost } = await import('../src/output/checkin.ts');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const OBS_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.7871.287 OBS/33.0.3 Safari/537.36';
const SLD_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/127.0.6533.120 OBS/31.1.3 SLD Safari/537.36';
const CHROME_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const CEF71_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/71.0.3578.141 Safari/537.36';
const VMIX_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/115.0.0.0 Safari/537.36';

test('a reload names the package instances it replaced; a duplicated tab names none', () => {
  const held = JSON.stringify({ Score: 'a1b2', Odd: 'not hex!' });
  const tab = (value) => ({ value, getItem() { return this.value; }, setItem(_, v) { this.value = v; } });
  assert.deepEqual(keptInstances('k', tab(held), true), { Score: 'a1b2' });
  // The first tab still has them on air: named as replaced, its reports would be refused.
  const copy = tab(held);
  assert.deepEqual(keptInstances('k', copy, false), {});
  assert.deepEqual(keptInstances('k', copy, true), {}, 'nor after the copy reloads itself');
  assert.deepEqual(keptInstances('k', tab('{'), true), {});
  assert.deepEqual(keptInstances('k', tab('["a1"]'), true), {});
  assert.deepEqual(keptInstances('k', { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } }, true), {});
  assert.deepEqual(keptInstances('k', null, true), {});
});

test('the program is read off the host: OBS, CasparCG, a named vMix, a browser tab, or unknown', () => {
  assert.deepEqual(outputProgram(OBS_UA, { obsstudio: {} }, ''), { program: 'obs', version: '33.0.3' });
  assert.deepEqual(outputProgram(SLD_UA, { obsstudio: {} }, ''), { program: 'obs', version: '31.1.3 SLD' });
  // OBS without a version in its user agent: its Chromium is what is known.
  assert.deepEqual(outputProgram(CHROME_UA, { obsstudio: {} }, ''), { program: 'obs', version: 'Chromium 140' });
  assert.deepEqual(outputProgram(CEF71_UA, { caspar: {} }, ''), { program: 'casparcg', version: 'Chromium 71' });
  // The output embed is a cross-origin frame in the page OBS loaded: OBS's object is out of reach
  // there, and its user agent still says so.
  assert.deepEqual(outputProgram(OBS_UA, {}, ''), { program: 'obs', version: '33.0.3' });
  // vMix puts no marker on the page: only the name on the output URL says so.
  assert.deepEqual(outputProgram(VMIX_UA, {}, '?production=x&name=vMix'), { program: 'vmix', version: 'Chromium 115' });
  assert.deepEqual(outputProgram(VMIX_UA, {}, '?production=x'), { program: 'browser', version: 'Chrome 115' });
  assert.deepEqual(outputProgram(CHROME_UA, {}, '?production=x&name=Studio%20A'), { program: 'browser', version: 'Chrome 140' });
  assert.deepEqual(outputProgram('', {}, ''), { program: 'unknown', version: null });
  assert.deepEqual(outputProgram('curl/8.1', {}, ''), { program: 'unknown', version: null });
});

test('a host that throws on every read is an unknown program, not an error', () => {
  const hostile = new Proxy({}, { get() { throw new Error('refused'); } });
  assert.deepEqual(outputProgram(CHROME_UA, hostile, '?name=%E0%A4%A'), { program: 'unknown', version: null });
});

test('a session id is a version 4 UUID, kept across a reload of the same page', () => {
  assert.equal(uuidFrom(new Array(16).fill(0)), '00000000-0000-4000-8000-000000000000');
  assert.equal(uuidFrom(new Array(16).fill(255)), 'ffffffff-ffff-4fff-bfff-ffffffffffff');
  const kept = new Map();
  const storage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => { kept.set(k, v); } };
  const first = outputSessionId(storage, true);
  assert.match(first, UUID);
  assert.equal(outputSessionId(storage, true), first);
  // A duplicated tab starts with a copy of this storage and is not a reload: its own session,
  // which its own reload then keeps.
  const copy = new Map(kept);
  const copied = { getItem: (k) => copy.get(k) ?? null, setItem: (k, v) => { copy.set(k, v); } };
  const second = outputSessionId(copied, false);
  assert.match(second, UUID);
  assert.notEqual(second, first);
  assert.equal(outputSessionId(copied, true), second);
  assert.equal(outputSessionId(storage, true), first);
  // Another tab or browser source has its own storage, so its own session.
  assert.notEqual(outputSessionId({ getItem: () => null, setItem() {} }), first);
  // Storage that throws, holds rubbish, or is not there at all still gives an id.
  assert.match(outputSessionId({ getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } }), UUID);
  assert.match(outputSessionId({ getItem: () => 'not-a-uuid', setItem() {} }), UUID);
  assert.match(outputSessionId(null), UUID);
});

test('only a reload carries the session on, and a browser that cannot say is taken as one', () => {
  assert.equal(pageReloaded({ getEntriesByType: () => [{ type: 'reload' }] }), true);
  assert.equal(pageReloaded({ getEntriesByType: () => [{ type: 'navigate' }] }), false);
  // A duplicated tab is restored from history.
  assert.equal(pageReloaded({ getEntriesByType: () => [{ type: 'back_forward' }] }), false);
  // Old Chromium: no navigation entry, the numbered field instead.
  assert.equal(pageReloaded({ getEntriesByType: () => [], navigation: { type: 1 } }), true);
  assert.equal(pageReloaded({ navigation: { type: 0 } }), false);
  assert.equal(pageReloaded({}), true);
  assert.equal(pageReloaded(null), true);
  assert.equal(pageReloaded({ getEntriesByType() { throw new Error('refused'); } }), true);
});

function obsWindow(getStatus) {
  const listeners = {};
  return {
    obsstudio: getStatus === undefined ? {} : { getStatus },
    addEventListener: (type, fn) => { listeners[type] = fn; },
    document: { visibilityState: 'visible' },
    fire: (type, detail) => listeners[type] && listeners[type]({ detail }),
  };
}
const noTimer = () => {};

test('OBS answers getStatus: streaming and recording are reported, and flip with it', async () => {
  let status = { streaming: false, recording: true, recordingPaused: false, replaybuffer: false, virtualcam: false };
  const win = obsWindow((cb) => cb(status));
  const watch = watchHost(win, noTimer);
  assert.deepEqual(await watch.read(), { streaming: false, recording: true, active: null, visible: true });
  status = { ...status, streaming: true, recording: false };
  assert.deepEqual(await watch.read(), { streaming: true, recording: false, active: null, visible: true });
});

test('OBS\'s virtual camera is reported as streaming, and only while it runs', async () => {
  let status = { streaming: false, recording: false, virtualcam: true };
  const watch = watchHost(obsWindow((cb) => cb(status)), noTimer);
  assert.deepEqual(await watch.read(), { streaming: true, recording: false, active: null, visible: true });
  status = { recording: false, virtualcam: true };
  assert.equal((await watch.read()).streaming, true);
  status = { streaming: false, recording: false, virtualcam: false };
  assert.equal((await watch.read()).streaming, false);
  // An OBS that does not report it, or answers nonsense, has not said that nothing leaves it.
  status = { streaming: false, recording: false };
  assert.equal((await watch.read()).streaming, null);
  status = { streaming: false, recording: false, virtualcam: 'yes' };
  assert.equal((await watch.read()).streaming, null);
  status = { recording: false, virtualcam: false };
  assert.equal((await watch.read()).streaming, null);
});

test('OBS says whether the source is active and visible through its events', async () => {
  const win = obsWindow((cb) => cb({ streaming: true, recording: false }));
  const watch = watchHost(win, noTimer);
  // OBS sends nothing for the state a page loads in: shown is the document's, active is unknown.
  assert.deepEqual(await watch.read(), { streaming: true, recording: false, active: null, visible: true });
  win.fire('obsSourceActiveChanged', { active: true });
  assert.deepEqual(await watch.read(), { streaming: true, recording: false, active: true, visible: true });
  // Studio mode, program elsewhere and this scene on preview: shown, not active.
  win.fire('obsSourceActiveChanged', { active: false });
  win.fire('obsSourceVisibleChanged', {});
  win.fire('obsSourceActiveChanged', null);
  assert.deepEqual(await watch.read(), { streaming: true, recording: false, active: false, visible: true });
  // A source OBS is not showing is not on program, whatever was heard last.
  win.fire('obsSourceActiveChanged', { active: true });
  win.fire('obsSourceVisibleChanged', { visible: false });
  assert.deepEqual(await watch.read(), { streaming: true, recording: false, active: false, visible: false });
});

test('what OBS last said about active is kept across this page\'s reload, and only then', async () => {
  const kept = new Map();
  const storage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => { kept.set(k, v); } };
  const status = (cb) => cb({ streaming: false, recording: false, virtualcam: false });
  const first = obsWindow(status);
  watchHost(first, noTimer, storage, false);
  first.fire('obsSourceActiveChanged', { active: true });
  // The reload: OBS sends no event, and the page still knows.
  assert.equal((await watchHost(obsWindow(status), noTimer, storage, true).read()).active, true);
  // A fresh load with a copy of that storage knows nothing.
  assert.equal((await watchHost(obsWindow(status), noTimer, storage, false).read()).active, null);
  // A source that reloads while hidden is not active, whatever was kept.
  const hidden = obsWindow(status);
  hidden.document.visibilityState = 'hidden';
  assert.deepEqual(await watchHost(hidden, noTimer, storage, true).read(), { streaming: false, recording: false, active: false, visible: false });
  // Storage that throws costs the memory, never the read.
  const denied = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } };
  const win = obsWindow(status);
  const watch = watchHost(win, noTimer, denied, true);
  assert.deepEqual(await watch.read(), { streaming: false, recording: false, active: null, visible: true });
  win.fire('obsSourceActiveChanged', { active: true });
  assert.equal((await watch.read()).active, true);
});

test('framed in the page OBS loaded, the page listens where OBS speaks: on the top window', async () => {
  const top = obsWindow((cb) => cb({ streaming: true, recording: true }));
  const frame = { top, addEventListener() { throw new Error('the frame hears nothing'); }, document: { visibilityState: 'visible' } };
  const watch = watchHost(frame, noTimer, null, false);
  top.fire('obsSourceActiveChanged', { active: true });
  assert.deepEqual(await watch.read(), { streaming: true, recording: true, active: true, visible: true });
});

test('an OBS that never answers is given OBS_ANSWER_MS, then reported as unknown', async () => {
  let fire = null;
  let waited = 0;
  const watch = watchHost(obsWindow(() => {}), (ms, run) => { waited = ms; fire = run; });
  const reading = watch.read();
  assert.equal(waited, OBS_ANSWER_MS);
  fire();
  assert.deepEqual(await reading, { streaming: null, recording: null, active: null, visible: true });
});

test('an OBS that throws, answers nonsense, or has no getStatus reports unknown and never rejects', async () => {
  const none = { streaming: null, recording: null, active: null, visible: true };
  assert.deepEqual(await watchHost(obsWindow(() => { throw new Error('no permission'); }), noTimer).read(), none);
  assert.deepEqual(await watchHost(obsWindow((cb) => cb(null)), noTimer).read(), none);
  assert.deepEqual(await watchHost(obsWindow((cb) => cb({ streaming: 'yes', recording: 1 })), noTimer).read(), none);
  assert.deepEqual(await watchHost(obsWindow(undefined), noTimer).read(), none);
  // A late answer after the timer has settled the read changes nothing.
  let answer = null;
  let fire = null;
  const watch = watchHost(obsWindow((cb) => { answer = cb; }), (_ms, run) => { fire = run; });
  const reading = watch.read();
  fire();
  answer({ streaming: true, recording: true });
  assert.deepEqual(await reading, none);
});

test('outside OBS nothing is asked: a tab reports its own visibility and no OBS state', async () => {
  let added = 0;
  const tab = { addEventListener: () => { added += 1; }, document: { visibilityState: 'hidden' } };
  assert.deepEqual(await watchHost(tab, noTimer).read(), { streaming: null, recording: null, active: null, visible: false });
  assert.equal(added, 0);
  assert.deepEqual(await watchHost({}, noTimer).read(), { streaming: null, recording: null, active: null, visible: null });
  const hostile = new Proxy({}, { get() { throw new Error('refused'); } });
  assert.deepEqual(await watchHost(hostile, noTimer).read(), { streaming: null, recording: null, active: null, visible: null });
});

const INFO = { program: 'obs', version: '33.0.3', build: 'abc', streaming: true, recording: false, active: true, visible: true };

test('a beat is one call: the check-in, and nothing else while it is answered', async () => {
  const calls = [];
  const beat = createCheckin({
    info: async () => INFO,
    checkin: async (info) => { calls.push(['checkin', info]); return 'ok'; },
    seen: async () => { calls.push(['seen']); },
  });
  await beat();
  await beat();
  assert.deepEqual(calls, [['checkin', INFO], ['checkin', INFO]]);
});

test('a server without the function gets the old heartbeat, and is asked again once an hour', async () => {
  const calls = [];
  let server = 'absent';
  const beat = createCheckin({
    info: async () => INFO,
    checkin: async () => { calls.push('checkin'); return server; },
    seen: async () => { calls.push('seen'); },
  });
  await beat();
  await beat();
  await beat();
  assert.deepEqual(calls, ['checkin', 'seen', 'seen', 'seen']);
  // Every beat of the hour is one request, the old one; the next asks for the new call again.
  for (let i = 3; i < ABSENT_RETRY_BEATS; i++) await beat();
  assert.equal(calls.filter((c) => c === 'checkin').length, 1);
  assert.equal(calls.length, ABSENT_RETRY_BEATS + 1);
  await beat();
  assert.deepEqual(calls.slice(-2), ['checkin', 'seen']);
  // The migration lands: the page finds the function without a reload and stays on it.
  for (let i = 1; i < ABSENT_RETRY_BEATS; i++) await beat();
  server = 'ok';
  calls.length = 0;
  await beat();
  await beat();
  assert.deepEqual(calls, ['checkin', 'checkin']);
});

test('a check-in that fails once is asked again in the same beat, and no old heartbeat is sent', async () => {
  const calls = [];
  const answers = ['failed', 'ok', 'ok', 'failed', 'ok'];
  const beat = createCheckin({
    info: async () => INFO,
    checkin: async (info) => { calls.push(['checkin', info]); return answers.shift(); },
    seen: async () => { calls.push(['seen']); return true; },
  });
  // The old heartbeat would put an output of unknown build on record beside this one.
  assert.equal(await beat(), true);
  assert.equal(calls.length, 2);
  assert.equal(await beat(), true);
  assert.equal(calls.length, 3);
  assert.equal(await beat(), true);
  assert.deepEqual(calls, new Array(5).fill(['checkin', INFO]));
});

test('a check-in that fails twice falls back to the old heartbeat, and is tried again five beats on', async () => {
  const calls = [];
  const answers = ['failed', 'failed', 'ok'];
  const beat = createCheckin({
    info: async () => INFO,
    checkin: async () => { calls.push('checkin'); return answers.shift() ?? 'ok'; },
    seen: async () => { calls.push('seen'); },
  });
  // A server in trouble is not asked twice a minute: one request a beat until the next try.
  for (let i = 0; i < FAILED_RETRY_BEATS; i++) await beat();
  assert.deepEqual(calls, ['checkin', 'checkin', ...new Array(FAILED_RETRY_BEATS).fill('seen')]);
  await beat();
  await beat();
  assert.deepEqual(calls.slice(-2), ['checkin', 'checkin']);
});

test('a server that loses the function between the two asks gets the old heartbeat, as one without it', async () => {
  const calls = [];
  const answers = ['failed', 'absent'];
  const beat = createCheckin({
    info: async () => INFO,
    checkin: async () => { calls.push('checkin'); return answers.shift(); },
    seen: async () => { calls.push('seen'); return true; },
  });
  assert.equal(await beat(), true);
  for (let i = 1; i < ABSENT_RETRY_BEATS; i++) await beat();
  assert.deepEqual(calls, ['checkin', 'checkin', ...new Array(ABSENT_RETRY_BEATS).fill('seen')]);
});

test('a beat never throws, whatever fails under it', async () => {
  const boom = async () => { throw new Error('network'); };
  await createCheckin({ info: boom, checkin: async () => 'ok', seen: async () => {} })();
  await createCheckin({ info: async () => INFO, checkin: boom, seen: async () => {} })();
  await createCheckin({ info: async () => INFO, checkin: async () => 'absent', seen: boom })();
  await createCheckin({ info: () => { throw new Error('sync'); }, checkin: boom, seen: boom })();
});

test('a beat says whether it did a check-in\'s whole work', async () => {
  const io = (checkin, seen) => ({ info: async () => INFO, checkin: async () => checkin, seen: async () => seen });
  assert.equal(await createCheckin(io('ok', false))(), true);
  // A server without the new call has no session row to keep: the old heartbeat is the whole work.
  assert.equal(await createCheckin(io('absent', true))(), true);
  assert.equal(await createCheckin(io('absent', false))(), false);
  // The old heartbeat standing in after a failure leaves the session row unwritten: a miss.
  const failing = createCheckin(io('failed', true));
  assert.equal(await failing(), false);
  assert.equal(await failing(), false);
  assert.equal(await createCheckin({ info: async () => INFO, checkin: async () => { throw new Error('x'); }, seen: async () => true })(), false);
});

/** A fake clock: timers fire in order as it moves on, and each beat settles in between. */
function fakeClock() {
  let now = 0;
  let timers = [];
  let order = 0;
  return {
    now: () => now,
    setTimer: (ms, run) => {
      const t = { at: now + ms, n: order++, run };
      timers.push(t);
      return () => { timers = timers.filter((x) => x !== t); };
    },
    async advance(ms) {
      const end = now + ms;
      for (;;) {
        for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
        timers.sort((a, b) => a.at - b.at || a.n - b.n);
        const t = timers[0];
        if (!t || t.at > end) break;
        timers.shift();
        now = t.at;
        t.run();
      }
      now = end;
      for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
    },
    /** Timers other than the beat's cap. */
    pending: () => timers.length,
  };
}

const SHORT = { normalMs: 100, parkedMs: 500, parkAfterMs: 1_000, capMs: 40 };
const paced = (clock, extra = {}) => {
  const beats = [];
  const pace = createCheckinPace({ ...SHORT, now: clock.now, setTimer: clock.setTimer, beat: async () => { beats.push(clock.now()); return true; }, ...extra });
  return { beats, pace };
};

test('an output idle past the threshold checks in at the slow pace, and its first command puts it back at once', async () => {
  const clock = fakeClock();
  const { beats, pace } = paced(clock);
  await clock.advance(0);
  // One beat at load, then every normal interval while the load is recent.
  assert.deepEqual(beats, [0]);
  await clock.advance(1_000);
  assert.deepEqual(beats, [0, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1_000]);
  assert.equal(pace.parked(), true);
  // Parked: the slow pace.
  await clock.advance(1_000);
  assert.deepEqual(beats.slice(11), [1_500, 2_000]);
  // A command: no beat inside the command's own call, one in the next task, then the normal pace.
  await clock.advance(120);
  pace.commanded();
  assert.equal(beats.length, 13, 'the wake beat never runs inside the command');
  assert.equal(pace.parked(), false);
  await clock.advance(0);
  assert.deepEqual(beats.slice(13), [2_120]);
  await clock.advance(300);
  assert.deepEqual(beats.slice(14), [2_220, 2_320, 2_420]);
  // One beat timer at a time, whatever happened.
  assert.equal(clock.pending(), 1);
});

test('commands while the output is awake add no beats, and keep it awake', async () => {
  const clock = fakeClock();
  const { beats, pace } = paced(clock);
  for (let i = 0; i < 30; i++) {
    await clock.advance(90);
    pace.commanded();
  }
  // 2,700 ms with a command every 90 ms: the normal pace only, never parked.
  assert.equal(beats.length, 28);
  assert.ok(beats.every((at, i) => at === i * 100));
  assert.equal(pace.parked(), false);
});

test('a parked beat that misses, throws or never answers is tried again at the normal pace', async () => {
  const clock = fakeClock();
  const beats = [];
  const answers = new Map([[1_500, 'miss'], [2_100, 'throw'], [2_700, 'hang']]);
  createCheckinPace({
    ...SHORT, now: clock.now, setTimer: clock.setTimer,
    beat: () => {
      beats.push(clock.now());
      const a = answers.get(clock.now());
      if (a === 'throw') throw new Error('sync');
      if (a === 'hang') return new Promise(() => {});
      return Promise.resolve(a !== 'miss');
    },
  });
  await clock.advance(1_000);
  assert.equal(beats.at(-1), 1_000);
  await clock.advance(2_400);
  // 1,500 misses: 1,600. 2,100 throws: 2,200. 2,700 never answers: counted missed at the cap (2,740),
  // tried again a normal interval on (2,840), then slow again.
  assert.deepEqual(beats.slice(11), [1_500, 1_600, 2_100, 2_200, 2_700, 2_840, 3_340]);
});

test('a parked output whose check-in fails asks the check-in again a normal interval on, so its session row continues', async () => {
  const clock = fakeClock();
  const calls = [];
  const answers = new Map([[1_500, 'failed'], [1_600, 'failed']]);
  const beat = createCheckin({
    info: async () => INFO,
    checkin: async () => { calls.push(['checkin', clock.now()]); return answers.get(clock.now()) || 'ok'; },
    seen: async () => { calls.push(['seen', clock.now()]); return true; },
  });
  createCheckinPace({ ...SHORT, now: clock.now, setTimer: clock.setTimer, beat });
  await clock.advance(1_000);
  calls.length = 0;
  await clock.advance(1_300);
  // The session row is written only by the check-in. After the failure at 1,500 (the old heartbeat
  // stands in) the check-in itself is asked at 1,600, and again at 1,700 after a second failure,
  // instead of FAILED_RETRY_BEATS beats later; then the slow pace again.
  assert.deepEqual(calls, [
    ['checkin', 1_500], ['checkin', 1_500], ['seen', 1_500],
    ['checkin', 1_600], ['checkin', 1_600], ['seen', 1_600],
    ['checkin', 1_700],
    ['checkin', 2_200],
  ]);
  // Awake, a failure keeps today's spacing: a server in trouble is not asked twice a minute.
  const awake = fakeClock();
  const awakeCalls = [];
  const awakeBeat = createCheckin({
    info: async () => INFO,
    checkin: async () => { awakeCalls.push('checkin'); return awake.now() === 200 ? 'failed' : 'ok'; },
    seen: async () => { awakeCalls.push('seen'); return true; },
  });
  createCheckinPace({ ...SHORT, now: awake.now, setTimer: awake.setTimer, beat: awakeBeat });
  await awake.advance(800);
  assert.deepEqual(awakeCalls, ['checkin', 'checkin', 'checkin', 'checkin', 'seen', 'seen', 'seen', 'seen', 'seen', 'checkin', 'checkin']);
});

test('a command during a parked beat beats again as soon as that one ends', async () => {
  const clock = fakeClock();
  const beats = [];
  let release = null;
  const pace = createCheckinPace({
    ...SHORT, capMs: 1_000, now: clock.now, setTimer: clock.setTimer,
    beat: () => { beats.push(clock.now()); return clock.now() === 1_500 ? new Promise((r) => { release = r; }) : Promise.resolve(true); },
  });
  await clock.advance(1_500);
  assert.equal(beats.at(-1), 1_500);
  await clock.advance(10);
  pace.commanded();
  await clock.advance(0);
  assert.equal(beats.length, 12, 'no second request while one is out');
  release(true);
  await clock.advance(0);
  assert.deepEqual(beats.slice(-2), [1_500, 1_510]);
});

test('the time of the last command is carried across the page\'s own reload, never into another page', async () => {
  const store = new Map();
  const storage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) };
  // A new page counts from its load and keeps that.
  assert.equal(keptActivity(1_000, storage, true), 1_000);
  // A command two minutes later is kept.
  const clock = fakeClock();
  await clock.advance(121_000);
  const pace = createCheckinPace({ now: clock.now, setTimer: clock.setTimer, beat: async () => true, storage, since: 1_000 });
  pace.commanded();
  // Its reload, a day on: still counted from that command, so it is parked at once.
  assert.equal(keptActivity(PARK_AFTER_MS + 200_000, storage, true), 121_000);
  const reloaded = fakeClock();
  await reloaded.advance(PARK_AFTER_MS + 200_000);
  const after = createCheckinPace({ now: reloaded.now, setTimer: reloaded.setTimer, beat: async () => true, since: keptActivity(reloaded.now(), storage, true) });
  assert.equal(after.parked(), true);
  // A stream of commands a few seconds apart keeps the stored time moving, about once a minute.
  const writes = [];
  const counting = { getItem: storage.getItem, setItem: (k, v) => { writes.push(Number(v)); storage.setItem(k, v); } };
  const streamClock = fakeClock();
  const stream = createCheckinPace({ now: streamClock.now, setTimer: streamClock.setTimer, beat: async () => true, storage: counting, since: 0 });
  for (let i = 0; i < 60; i++) {
    await streamClock.advance(20_000);
    stream.commanded();
  }
  assert.equal(writes.length, 20, 'one write a minute over 20 minutes');
  assert.equal(writes.at(-1), 1_200_000);
  // A duplicated tab is no reload: it counts from its own load.
  assert.equal(keptActivity(PARK_AFTER_MS + 300_000, storage, false), PARK_AFTER_MS + 300_000);
  // A value from the future (a clock set back) or garbage is not believed.
  store.set('noacg-output-activity', String(9e15));
  assert.equal(keptActivity(5_000, storage, true), 5_000);
  store.set('noacg-output-activity', 'x');
  assert.equal(keptActivity(6_000, storage, true), 6_000);
  // Storage that throws costs only the memory.
  assert.equal(keptActivity(7_000, { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } }, true), 7_000);
});

test('what counts as a command: what operators, panels and data feeds send, not reports, status rows or pings', () => {
  for (const t of ['play', 'stop', 'update', 'next', 'step', 'event', 'snap']) assert.equal(wakesOutput(t), true, t);
  // A feed's row carries `src` and is an update like any other: it counts (the typed follow's retry
  // rides the beat, migration 0142, and a feed's rows keep the output awake).
  for (const t of ['live', 'cue', 'staged', 'ping', undefined, null, 'x']) assert.equal(wakesOutput(t), false, String(t));
});

test('the slow pace, with one missed call, stays inside every 10-minute window that reads the beat', async () => {
  const { QUIET_MINUTES } = await import('./db-push.mjs');
  const { OUTPUT_FRESH_MS, describeOutputHealth } = await import('../src/control/livePath.ts');
  // A parked beat that misses is asked again, as a check-in, a normal interval later.
  const worstSilence = PARKED_BEAT_MS + BEAT_CAP_MS + NORMAL_BEAT_MS;
  // The quiet window for migrations and the session row (0140) both allow 10 minutes.
  assert.equal(QUIET_MINUTES, 10);
  assert.ok(worstSilence < QUIET_MINUTES * 60_000);
  // The production page calls a slowed output connected across one slow interval, never flickering.
  assert.ok(OUTPUT_FRESH_MS > PARKED_BEAT_MS);
  assert.ok(OUTPUT_FRESH_MS < 10 * 60_000);
  const now = Date.parse('2026-12-14T12:00:00Z');
  const line = (ago) => describeOutputHealth({ presence: 'down', peers: [], seenAt: new Date(now - ago).toISOString(), heartbeatLive: true, now }).label;
  assert.equal(line(PARKED_BEAT_MS - 1_000), '● output connected');
  assert.equal(line(OUTPUT_FRESH_MS + 1_000), '○ output not answering');
});

test('an output off the live channel answers by its check-ins, and a closed one does not (#4740)', async () => {
  const { LEFT_MARGIN_MS, OFF_CHANNEL_FRESH_MS, checksInOffChannel } = await import('../src/control/livePath.ts');
  const { SEEN_EVERY_MS } = await import('../src/control/sessionWire.ts');
  const now = Date.parse('2026-12-28T12:00:00Z');
  const answers = (over = {}) => {
    const { seen = now - 30_000, ...rest } = over;
    return checksInOffChannel({ presence: 'joined', peers: [], outputLeftAt: now - 90_000, now, readAt: now - 10_000, seenAt: seen === null ? null : new Date(seen).toISOString(), ...rest });
  };
  const peer = (kind) => ({ kind, id: 'abcdefabcdef', engine: 'OBS', build: '1a2b3c4', proto: 2, surface: 'output', log: true, cmd: true, at: now });
  assert.equal(answers(), true, 'a check-in after it left');
  assert.equal(answers({ peers: [peer('operator')] }), true, 'other operators are not outputs');
  // One missed beat, read on this page's own interval, does not make the marks flip.
  assert.ok(OFF_CHANNEL_FRESH_MS >= NORMAL_BEAT_MS + BEAT_CAP_MS + NORMAL_BEAT_MS + SEEN_EVERY_MS);
  // Closed: its last check-in is from before it left, or so close to it that the clocks may differ.
  assert.equal(answers({ seen: now - 95_000 }), false);
  assert.equal(answers({ seen: now - 90_000 + LEFT_MARGIN_MS }), false);
  // Closed later, off the channel: the last check-in runs out.
  const longAgo = { outputLeftAt: now - 3_600_000, seen: now - OFF_CHANNEL_FRESH_MS };
  assert.equal(answers({ ...longAgo, readAt: now - OFF_CHANNEL_FRESH_MS }), true);
  assert.equal(answers({ ...longAgo, readAt: now - OFF_CHANNEL_FRESH_MS - 1 }), false);
  // An old check-in this page could only read now, after an hour without the server, is old.
  assert.equal(answers({ ...longAgo, seen: now - OFF_CHANNEL_FRESH_MS - 1 }), false);
  // A page clock 10 minutes slow takes the last check-in for a new one, and that ends just the same.
  assert.equal(answers({ seen: now + 510_000, readAt: now - OFF_CHANNEL_FRESH_MS - 1 }), false);
  assert.equal(answers({ seen: null }), false);
  // The channel answers for itself where it can, and a page that saw no output leave asks nothing here.
  assert.equal(answers({ peers: [peer('output')] }), false);
  assert.equal(answers({ outputLeftAt: null }), false);
  for (const presence of ['off', 'joining', 'down']) assert.equal(answers({ presence }), false);
});
