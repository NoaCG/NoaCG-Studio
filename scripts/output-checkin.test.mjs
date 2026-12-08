// guards: src/output/checkin.ts
//
// THE OUTPUT'S CHECK-IN (migration 0140): which program renders the page, what OBS says, one
// session id per page, and the fall back to the old heartbeat. Above all: a host that is missing,
// refuses, throws or never answers changes nothing but what the check-in reports.

import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

const { ABSENT_RETRY_BEATS, OBS_ANSWER_MS, createCheckin, outputProgram, outputSessionId, uuidFrom, watchHost } = await import('../src/output/checkin.ts');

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
  const first = outputSessionId(storage);
  assert.match(first, UUID);
  assert.equal(outputSessionId(storage), first);
  // Another tab or browser source has its own storage, so its own session.
  assert.notEqual(outputSessionId({ getItem: () => null, setItem() {} }), first);
  // Storage that throws, holds rubbish, or is not there at all still gives an id.
  assert.match(outputSessionId({ getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } }), UUID);
  assert.match(outputSessionId({ getItem: () => 'not-a-uuid', setItem() {} }), UUID);
  assert.match(outputSessionId(null), UUID);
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
  win.fire('obsSourceActiveChanged', { active: true });
  win.fire('obsSourceVisibleChanged', { visible: false });
  assert.deepEqual(await watch.read(), { streaming: true, recording: false, active: true, visible: false });
  win.fire('obsSourceActiveChanged', { active: false });
  win.fire('obsSourceVisibleChanged', {});
  win.fire('obsSourceActiveChanged', null);
  assert.deepEqual(await watch.read(), { streaming: true, recording: false, active: false, visible: false });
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

test('a check-in that fails falls back for that beat and is tried again on the next', async () => {
  const calls = [];
  const answers = ['failed', 'ok'];
  const beat = createCheckin({
    info: async () => INFO,
    checkin: async () => { calls.push('checkin'); return answers.shift(); },
    seen: async () => { calls.push('seen'); },
  });
  await beat();
  await beat();
  assert.deepEqual(calls, ['checkin', 'seen', 'checkin']);
});

test('a beat never throws, whatever fails under it', async () => {
  const boom = async () => { throw new Error('network'); };
  await createCheckin({ info: boom, checkin: async () => 'ok', seen: async () => {} })();
  await createCheckin({ info: async () => INFO, checkin: boom, seen: async () => {} })();
  await createCheckin({ info: async () => INFO, checkin: async () => 'absent', seen: boom })();
  await createCheckin({ info: () => { throw new Error('sync'); }, checkin: boom, seen: boom })();
});
