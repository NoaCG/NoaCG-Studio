// guards: src/output/checkin.ts
//
// THE OUTPUT'S CHECK-IN (migration 0140): which program renders the page, what OBS says, one
// session id per page, and the fall back to the old heartbeat. Above all: a host that is missing,
// refuses, throws or never answers changes nothing but what the check-in reports.

import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

const { ABSENT_RETRY_BEATS, FAILED_RETRY_BEATS, NORMAL_BEAT_MS, OBS_ANSWER_MS, PARKED_BEAT_MS, PARK_AFTER_MS, createCheckin, createCheckinPace, outputProgram, outputSessionId, pageReloaded, uuidFrom, watchHost } = await import('../src/output/checkin.ts');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const OBS_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.7871.287 OBS/33.0.3 Safari/537.36';
const SLD_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/127.0.6533.120 OBS/31.1.3 SLD Safari/537.36';
const CHROME_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const CEF71_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/71.0.3578.141 Safari/537.36';
const VMIX_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/115.0.0.0 Safari/537.36';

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
  const status = (cb) => cb({ streaming: false, recording: false });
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

test('a check-in that fails falls back to the old heartbeat, and is tried again five beats on', async () => {
  const calls = [];
  const answers = ['failed', 'ok'];
  const beat = createCheckin({
    info: async () => INFO,
    checkin: async () => { calls.push('checkin'); return answers.shift() ?? 'ok'; },
    seen: async () => { calls.push('seen'); },
  });
  // A server in trouble is not asked twice a minute: one request a beat until the next try.
  for (let i = 0; i < FAILED_RETRY_BEATS; i++) await beat();
  assert.deepEqual(calls, ['checkin', ...new Array(FAILED_RETRY_BEATS).fill('seen')]);
  await beat();
  await beat();
  assert.deepEqual(calls.slice(-2), ['checkin', 'checkin']);
});

test('a beat never throws, whatever fails under it', async () => {
  const boom = async () => { throw new Error('network'); };
  await createCheckin({ info: boom, checkin: async () => 'ok', seen: async () => {} })();
  await createCheckin({ info: async () => INFO, checkin: boom, seen: async () => {} })();
  await createCheckin({ info: async () => INFO, checkin: async () => 'absent', seen: boom })();
  await createCheckin({ info: () => { throw new Error('sync'); }, checkin: boom, seen: boom })();
});

test('a beat says whether it reached the server', async () => {
  const io = (checkin, seen) => ({ info: async () => INFO, checkin: async () => checkin, seen: async () => seen });
  assert.equal(await createCheckin(io('ok', false))(), true);
  assert.equal(await createCheckin(io('absent', true))(), true);
  assert.equal(await createCheckin(io('failed', false))(), false);
  assert.equal(await createCheckin({ info: async () => INFO, checkin: async () => { throw new Error('x'); }, seen: async () => true })(), false);
});

/** A fake clock with one timer at a time, as the pace keeps. */
function fakeClock() {
  let now = 0;
  let timers = [];
  const clock = {
    now: () => now,
    setTimer: (ms, run) => {
      const t = { at: now + ms, run };
      timers.push(t);
      return () => { timers = timers.filter((x) => x !== t); };
    },
    /** Moves the clock on, firing each timer due on the way, and lets each beat settle. */
    async advance(ms) {
      const end = now + ms;
      for (;;) {
        await new Promise((r) => setImmediate(r));
        timers.sort((a, b) => a.at - b.at);
        const t = timers[0];
        if (!t || t.at > end) break;
        timers.shift();
        now = t.at;
        t.run();
      }
      now = end;
      await new Promise((r) => setImmediate(r));
    },
    pending: () => timers.length,
  };
  return clock;
}

const SHORT = { normalMs: 100, parkedMs: 500, parkAfterMs: 1_000 };

test('an output idle past the threshold checks in at the slow pace, and its first command puts it back at once', async () => {
  const clock = fakeClock();
  const beats = [];
  const pace = createCheckinPace({ ...SHORT, now: clock.now, setTimer: clock.setTimer, beat: async () => { beats.push(clock.now()); return true; } });
  await clock.advance(0);
  // One beat at load, then every normal interval while commands are recent.
  assert.deepEqual(beats, [0]);
  await clock.advance(1_000);
  assert.deepEqual(beats, [0, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1_000]);
  assert.equal(pace.parked(), true);
  // Parked: the slow pace.
  await clock.advance(1_000);
  assert.deepEqual(beats.slice(11), [1_500, 2_000]);
  // A command: a beat now, not at the next slow tick, and the normal pace after it.
  await clock.advance(120);
  pace.commanded();
  assert.equal(pace.parked(), false);
  await clock.advance(0);
  assert.deepEqual(beats.slice(13), [2_120]);
  await clock.advance(300);
  assert.deepEqual(beats.slice(14), [2_220, 2_320, 2_420]);
  // One timer at a time, whatever happened.
  assert.equal(clock.pending(), 1);
});

test('commands while the output is awake add no beats, and keep it awake', async () => {
  const clock = fakeClock();
  const beats = [];
  const pace = createCheckinPace({ ...SHORT, now: clock.now, setTimer: clock.setTimer, beat: async () => { beats.push(clock.now()); return true; } });
  for (let i = 0; i < 30; i++) {
    await clock.advance(90);
    pace.commanded();
  }
  // 2,700 ms of commands every 90 ms: the normal pace only, never parked.
  assert.equal(beats.length, 28);
  assert.ok(beats.every((at, i) => at === i * 100));
  assert.equal(pace.parked(), false);
});

test('a parked beat that does not land is tried again at the normal pace', async () => {
  const clock = fakeClock();
  const beats = [];
  const answers = [];
  createCheckinPace({ ...SHORT, now: clock.now, setTimer: clock.setTimer, beat: async () => { beats.push(clock.now()); return answers.length ? answers.shift() : true; } });
  await clock.advance(1_000);
  assert.equal(beats.at(-1), 1_000);
  // The next slow beat (1,500) misses: the one after comes a normal interval later, then slow again.
  answers.push(false);
  await clock.advance(1_200);
  assert.deepEqual(beats.slice(-3), [1_500, 1_600, 2_100]);
  // A beat that throws is a miss too.
  const thrown = [];
  const c2 = fakeClock();
  createCheckinPace({ ...SHORT, now: c2.now, setTimer: c2.setTimer, beat: () => { thrown.push(c2.now()); if (c2.now() === 1_500) throw new Error('sync'); return Promise.resolve(true); } });
  await c2.advance(1_700);
  assert.deepEqual(thrown.slice(-3), [1_000, 1_500, 1_600]);
});

test('a command during a parked beat beats again as soon as that one ends', async () => {
  const clock = fakeClock();
  const beats = [];
  let release = null;
  const pace = createCheckinPace({
    ...SHORT, now: clock.now, setTimer: clock.setTimer,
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

test('the slow pace, with one missed call, stays inside every 10-minute window that reads the beat', async () => {
  const { QUIET_MINUTES } = await import('./db-push.mjs');
  const { PARKED_FRESH_MS } = await import('../src/control/livePath.ts');
  const worstSilence = PARKED_BEAT_MS + NORMAL_BEAT_MS;
  // The quiet window for migrations and the session row (0140) both allow 10 minutes.
  assert.equal(QUIET_MINUTES, 10);
  assert.ok(worstSilence < QUIET_MINUTES * 60_000);
  assert.ok(worstSilence < 10 * 60_000, 'a session row continues across one missed call');
  // The production page's line calls a slowed output connected across one slow interval.
  assert.ok(PARKED_FRESH_MS > PARKED_BEAT_MS);
  assert.equal(PARK_AFTER_MS, 24 * 60 * 60_000);
});

test('the production page allows the slow pace until it has heard a command, and only then the minute', async () => {
  const { heartbeatFreshMs, describeOutputHealth, OUTPUT_FRESH_MS, PARKED_FRESH_MS, OUTPUT_PARK_AFTER_MS } = await import('../src/control/livePath.ts');
  assert.equal(OUTPUT_PARK_AFTER_MS, PARK_AFTER_MS, 'the page and the output agree when an output parks');
  const now = Date.parse('2026-12-14T12:00:00Z');
  assert.equal(heartbeatFreshMs(null, now), PARKED_FRESH_MS);
  // Just heard: its wake beat may not have been read yet.
  assert.equal(heartbeatFreshMs(now - 10_000, now), PARKED_FRESH_MS);
  assert.equal(heartbeatFreshMs(now - OUTPUT_FRESH_MS, now), OUTPUT_FRESH_MS);
  assert.equal(heartbeatFreshMs(now - PARK_AFTER_MS + 1, now), OUTPUT_FRESH_MS);
  assert.equal(heartbeatFreshMs(now - PARK_AFTER_MS, now), PARKED_FRESH_MS);
  // A parked output last seen 4 minutes ago, on a page whose own Presence is down: connected, not
  // flickering to "not answering" between its 5-minute beats.
  const line = (seenAgo, heardAgo) => describeOutputHealth({
    presence: 'down', peers: [], seenAt: new Date(now - seenAgo).toISOString(), heartbeatLive: true,
    freshMs: heartbeatFreshMs(heardAgo === null ? null : now - heardAgo, now), now,
  }).label;
  assert.equal(line(4 * 60_000, null), '● output connected');
  assert.equal(line(PARKED_BEAT_MS + NORMAL_BEAT_MS, null), '● output connected', 'one missed slow call still counts as connected');
  assert.equal(line(8 * 60_000, null), '○ output not answering');
  // A command heard two minutes ago: the output beats every minute, so 4 minutes is silence.
  assert.equal(line(4 * 60_000, 2 * 60_000), '○ output not answering');
  assert.equal(line(30_000, 2 * 60_000), '● output connected');
  // Left out, the threshold is the minute's, as before.
  assert.equal(describeOutputHealth({ presence: 'down', peers: [], seenAt: new Date(now - 4 * 60_000).toISOString(), heartbeatLive: true, now }).label, '○ output not answering');
});
