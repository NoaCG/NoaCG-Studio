// A scene change in OBS for a cue made for it (docs/work-specs/obs-scene-cues/spec.md, AC-1 and AC-2),
// through the Bridge's own routes against a fake obs-websocket 5 server. That no other verb changes a
// scene is held by the guard in ./obs.test.mjs.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { createObsAdapter } from '../dist/playout/adapters/obs.js';
import { createBridgeServer } from '../dist/playout/server.js';
import { startFakeObs } from './_fakeObs.mjs';

const SCENES = ['Camera 1', 'Camera 2', 'Break'].map((name) => ({ name, items: [] }));
const CHANGING = /^(Set|Trigger)/;

async function bridge(t, options = {}, { adapters, now } = {}) {
  const obs = await startFakeObs({ scenes: SCENES, ...options });
  const adapter = createObsAdapter({ readSettings: () => ({ found: true, settings: { file: 'x', enabled: true, port: obs.port, authRequired: false } }), timings: { requestMs: 300, verbMs: 1500, reopenGapMs: 0 }, now });
  const lines = [];
  const server = createBridgeServer({ token: 'tok', origins: [], version: '0', adapters: adapters ?? [adapter], midi: null }, (line) => lines.push(line));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(async () => {
    adapter.close();
    await new Promise((r) => server.close(r));
    await obs.close();
  });
  const at = `http://127.0.0.1:${server.address().port}`;
  const ask = async (route, body) => {
    const r = await fetch(at + route, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer tok' }, body: JSON.stringify({ target: { adapter: 'obs' }, ...body }) });
    return { status: r.status, ...(await r.json()) };
  };
  let n = 0;
  const change = (scene, transition, sendId = `s${n++}`) => ask('/obs/scene', { sendId, scene, ...(transition ? { transition } : {}) });
  /** What was sent to OBS that changes something, since last asked. */
  const sent = () => obs.requests.splice(0).filter((r) => CHANGING.test(r.type)).map((r) => r.type);
  return { obs, ask, change, sent, lines, at };
}

test('one press changes the scene once with the named transition, and puts the scene back as it was', async (t) => {
  const { obs, change, sent } = await bridge(t, { own: { Break: { transitionName: 'Fade', transitionDuration: 700 } } });
  const r = await change('Camera 2', 'Goal');
  assert.deepEqual([r.ok, r.sent], [true, { to: 'Camera 2' }], JSON.stringify(r));
  assert.deepEqual(sent(), ['SetSceneSceneTransitionOverride', 'SetCurrentProgramScene', 'SetSceneSceneTransitionOverride']);
  assert.equal(obs.own.has('Camera 2'), false, 'it had no transition of its own and has none');
  await sleep(20);
  assert.equal((await change('Break', 'Goal')).ok, true);
  assert.deepEqual(obs.own.get('Break'), { transitionName: 'Fade', transitionDuration: 700 });
  assert.equal(obs.look.selected, 'Cut', "OBS's selected transition is the person's");
  assert.deepEqual(obs.changes.map((c) => [c.scene, c.transition]), [['Camera 2', 'Goal'], ['Break', 'Goal']]);
});

test("without a transition, and with the scene's own, only the scene is changed", async (t) => {
  const { obs, change, sent } = await bridge(t, { own: { Break: { transitionName: 'Goal', transitionDuration: 300 } } });
  assert.equal((await change('Camera 2')).ok, true);
  assert.deepEqual(sent(), ['SetCurrentProgramScene']);
  await sleep(20);
  assert.equal((await change('Break', 'Goal')).ok, true);
  assert.deepEqual(sent(), ['SetCurrentProgramScene']);
  assert.deepEqual(obs.changes.map((c) => c.transition), ['Cut', 'Goal']);
});

test('a fade takes the duration set in OBS, where OBS tells it', async (t) => {
  const { obs, change } = await bridge(t, { selected: 'Fade', duration: 900 });
  await change('Camera 2', 'Fade');
  assert.equal(obs.changes[0].duration, 900);
});

test('a repeated send id, and the scene already on program, change nothing', async (t) => {
  const { obs, change, sent } = await bridge(t);
  await change('Camera 2', 'Goal', 'same');
  const again = await change('Camera 2', 'Goal', 'same');
  assert.deepEqual([again.ok, again.repeat], [true, true]);
  sent();
  const there = await change('Camera 2', 'Goal');
  assert.deepEqual([there.ok, there.sent], [true, { to: 'Camera 2', already: true }]);
  assert.deepEqual(sent(), []);
  assert.equal(obs.changes.length, 1);
});

test('a missing scene or transition is named, and nothing is sent', async (t) => {
  const { change, sent } = await bridge(t);
  const scene = await change('Camera 9', 'Goal');
  assert.deepEqual([scene.error.code, scene.error.detail], ['not-found', 'OBS has no scene "Camera 9".']);
  const transition = await change('Camera 2', 'Gone');
  assert.deepEqual([transition.error.code, transition.error.detail], ['not-found', 'OBS has no transition "Gone".']);
  assert.deepEqual(sent(), []);
});

test('a press while OBS is still changing scenes is refused, whoever started the change', async (t) => {
  let now = 1_000_000;
  const { obs, change, sent } = await bridge(t, { transitionMs: 150 }, { now: () => now });
  assert.equal((await change('Camera 2', 'Goal')).ok, true);
  sent();
  const early = await change('Break', 'Goal');
  assert.deepEqual([early.error.code, early.error.detail], ['refused', 'OBS is still changing scenes. Nothing was changed.']);
  assert.deepEqual(sent(), []);
  await sleep(200);
  assert.equal((await change('Break', 'Goal')).ok, true);
  await sleep(200);

  // A hand on the transition bar, and a change made in OBS: its cursor says so.
  obs.look.cursor = 0.4;
  assert.equal((await change('Camera 1')).error.code, 'refused');
  obs.look.cursor = 1;

  // OBS can tell of a start and never of the end: its own cursor clears it, or time does.
  obs.say('SceneTransitionStarted', { transitionName: 'Cut' });
  assert.equal((await change('Camera 1')).ok, true, 'the selected transition has finished');
  await sleep(200);
  obs.say('SceneTransitionStarted', { transitionName: 'Goal' });
  assert.equal((await change('Camera 2')).error.code, 'refused');
  now += 20_000;
  assert.equal((await change('Camera 2')).ok, true, 'not held up for longer than that');
});

test('a transition that starts while the Bridge is looking is seen', async (t) => {
  const { obs, change, sent } = await bridge(t, { selected: 'Fade' });
  obs.setHook((r) => {
    if (r.type === 'GetCurrentSceneTransition') {
      obs.say('SceneTransitionStarted', { transitionName: 'Fade' });
      obs.look.cursor = 0.1;
    }
    return null;
  });
  assert.equal((await change('Camera 2', 'Goal')).error?.code, 'refused');
  assert.deepEqual(sent(), []);
});

test('two presses at once: the second sees the transition of the first', async (t) => {
  const { obs, change } = await bridge(t, { transitionMs: 100 });
  const [a, b] = await Promise.all([change('Camera 2', 'Goal'), change('Break', 'Goal')]);
  assert.deepEqual([a.ok, b.ok].sort(), [false, true]);
  assert.equal(obs.changes.length, 1);
});

test('a lost or refused change puts the transition back and is not sent again', async (t) => {
  const { obs, change, sent } = await bridge(t);
  obs.setHook((r) => (r.type === 'SetCurrentProgramScene' ? 'silence' : null));
  const lost = await change('Camera 2', 'Goal');
  assert.equal(lost.error.code, 'uncertain');
  assert.deepEqual(sent(), ['SetSceneSceneTransitionOverride', 'SetCurrentProgramScene', 'SetSceneSceneTransitionOverride']);
  assert.equal(obs.own.size, 0);
  obs.setHook((r) => (r.type === 'SetCurrentProgramScene' ? { code: 207, comment: 'busy' } : null));
  assert.match((await change('Camera 2', 'Goal')).error.detail, /switching scene collections/);
  assert.equal(obs.own.size, 0);
  sent();
  obs.setHook((r) => (r.type === 'SetSceneSceneTransitionOverride' && r.data.transitionName ? 'silence' : null));
  const unset = await change('Camera 2', 'Goal');
  assert.deepEqual([unset.error.code, unset.error.detail], ['refused', 'OBS did not take the transition. The scene was not changed.']);
  assert.deepEqual(sent(), ['SetSceneSceneTransitionOverride', 'SetSceneSceneTransitionOverride']);
});

test('a transition that could not be put back is named, for a person to set', async (t) => {
  const { obs, change } = await bridge(t, { own: { 'Camera 2': { transitionName: 'Fade', transitionDuration: 300 } } });
  obs.setHook((r) => (r.type === 'SetSceneSceneTransitionOverride' && r.data.transitionName === 'Fade' ? { code: 702 } : null));
  const r = await change('Camera 2', 'Goal');
  assert.equal(r.error.code, 'uncertain');
  assert.equal(r.error.detail, 'The scene was changed. "Camera 2" may still have "Goal" as its own transition in OBS. Before, it had "Fade".');
});

test('a scene whose own transition was removed from OBS ends with none, not with the cue\'s', async (t) => {
  const { obs, change } = await bridge(t, { own: { 'Camera 2': { transitionName: 'Removed', transitionDuration: 700 } } });
  const r = await change('Camera 2', 'Goal');
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(obs.changes[0].transition, 'Goal');
  assert.equal(obs.own.get('Camera 2')?.transitionName ?? null, null);
});

test('out of time before the scene change is sent: not changed, and said so', async (t) => {
  let now = 1_000_000;
  const { obs, change, sent } = await bridge(t, {}, { now: () => now });
  obs.setHook((r) => {
    if (r.type === 'SetSceneSceneTransitionOverride' && r.data.transitionName) now += 4_000;
    return null;
  });
  const r = await change('Camera 2', 'Goal');
  assert.equal(r.error.code, 'refused', JSON.stringify(r));
  assert.deepEqual(sent(), ['SetSceneSceneTransitionOverride', 'SetSceneSceneTransitionOverride']);
  assert.equal(obs.changes.length, 0);
});

test('OBS away, a request without its names, and a Bridge without OBS', async (t) => {
  const { obs, ask, change, at } = await bridge(t);
  assert.equal((await ask('/obs/scene', { scene: 'Camera 2' })).status, 400);
  assert.equal((await ask('/obs/scene', { sendId: 'x' })).status, 400);
  assert.equal((await ask('/obs/scene', { sendId: 'x', scene: 'Camera 2', transition: '' })).status, 400);
  assert.equal(obs.changes.length, 0);
  assert.ok((await (await fetch(`${at}/health`)).json()).features.includes('obs-scenes'));
  await obs.close();
  await sleep(20);
  const gone = await change('Camera 2');
  assert.deepEqual([gone.error.code, gone.error.setup], ['unreachable', 'not-running']);
  const without = await bridge(t, {}, { adapters: [] });
  assert.equal((await (await fetch(`${without.at}/health`)).json()).features.includes('obs-scenes'), false);
});

test('the list names what a cue can use, and is not logged', async (t) => {
  const { ask, lines } = await bridge(t);
  const before = lines.length;
  const r = await ask('/obs/scenes', {});
  assert.deepEqual(r.obsScenes, { program: 'Camera 1', scenes: ['Break', 'Camera 2', 'Camera 1'], transitions: [{ name: 'Cut' }, { name: 'Fade' }, { name: 'Goal', stinger: true }] });
  assert.equal(lines.length, before);
});
