// guards: src/control/obsSceneSend.ts, src/control/obsSceneLook.ts, src/control/controlSend.ts, src/control/playoutLink.ts, src/model/controlCue.ts
//
// AN OBS SCENE CUE'S TAKE (docs/work-specs/obs-scene-cues/spec.md), run in Node: what one press sends and
// why it would not, what the row warns of before, a cue of a later version, and the page's call to the
// Bridge - none for an unpaired browser or an older Bridge, one per press, never resent.

import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

const { controlBlocker, controlDetails, controlKindName, controlRowSummary } = await import('../src/control/controlSend.ts');
const { obsSceneTake, obsSceneWarning } = await import('../src/control/obsSceneSend.ts');
const { watchObsScenes } = await import('../src/control/obsSceneLook.ts');
const { storePart } = await import('../src/control/storePart.ts');
const { controlFrozen, controlKeep, controlReadOnly, emptyObsSceneControl, oscOutMessage, readControl } = await import('../src/model/controlCue.ts');
const { throughMisfit } = await import('../src/model/showFolders.ts');
const { togetherPlan } = await import('../src/control/serverPlayout.ts');
const { changeObsScene, forgetBridges, readObsScenes } = await import('../src/control/playoutLink.ts');

const control = (extra = {}) => ({ ...emptyObsSceneControl('Goal'), scene: 'Camera 2', ...extra });
const cue = (id, c = control()) => ({ id, sourceId: '', source: 'control', label: id, values: {}, control: c });

test('an OBS scene cue is read, and one this build cannot read is kept whole', () => {
  assert.equal(readControl(control()).kind, 'obs-scene');
  assert.equal(oscOutMessage(readControl(control())), null);
  for (const bad of [{ v: 2 }, { scene: 1 }, { transition: undefined }]) assert.equal(controlReadOnly(cue('x', control(bad))), true, JSON.stringify(bad));
  const later = { cues: [cue('x', control({ v: 2 }))] };
  assert.notEqual(controlFrozen(controlKeep(later), { cues: [cue('x')] }), null, 'a later one cannot be replaced');
});

test('the cue names its own problem before a Take, and is called what it is', () => {
  assert.equal(controlBlocker(cue('L'), [], true), null);
  assert.equal(controlBlocker(cue('L', emptyObsSceneControl()), [], true), 'L has no scene. Choose one.');
  assert.match(controlBlocker(cue('L'), [], false), /Connect NoaCG Bridge/);
  assert.equal(controlRowSummary(cue('L'), []), 'OBS  Camera 2  Goal');
  assert.equal(controlRowSummary(cue('Camera 2', control({ transition: '' })), []), 'OBS');
  assert.equal(controlKindName(cue('L')), 'OBS scene change');
  assert.equal(throughMisfit(cue('L'), []), 'an OBS scene change');
  assert.deepEqual(controlDetails(control({ transition: '' }), []), [{ when: 'Take', to: 'OBS on this computer', what: 'scene "Camera 2"' }]);
});

test('one press is one request, and says what came of it', async () => {
  const sent = [];
  const take = (c, outcome, which = 'take') => obsSceneTake(cue('Cut', c), 'Take', which, { sendId: (id) => `p:${id}`, send: async (r) => (sent.push(r), outcome) });
  assert.deepEqual(await take(control(), { state: 'sent', to: 'Camera 2', repeat: false }), { ok: true, note: '✓ Cut: OBS changed to “Camera 2”', receipt: 'OBS changed to “Camera 2”.' });
  assert.deepEqual(sent, [{ sendId: 'p:Cut', scene: 'Camera 2', transition: 'Goal' }]);
  assert.match((await take(control({ transition: '' }), { state: 'sent', to: 'Camera 2', repeat: false, already: true })).note, /was already on program/);
  assert.deepEqual(sent[1], { sendId: 'p:Cut', scene: 'Camera 2' });
  assert.deepEqual(await take(control(), { state: 'refused', detail: 'Busy.' }), { ok: false, note: 'Cut was not sent: Busy.' });
  assert.deepEqual(await take(control(), { state: 'uncertain', detail: 'Check.' }), { ok: false, note: 'Cut: Check.', uncertain: true });
  assert.equal((await take(control(), null, 'out')).ok, false);
  assert.equal((await take(emptyObsSceneControl(), null)).ok, false);
  assert.equal(sent.length, 4, 'nothing is sent for a cue without a scene, nor for Out');
});

test('the row warns of what OBS has, and a warning never refuses a folder', () => {
  const found = (scenes, transitions) => ({ found: { program: scenes[0], scenes, transitions } });
  const says = (look, c) => obsSceneWarning(cue('L', c), look)?.text ?? null;
  assert.equal(says(null), null, 'nothing is said before OBS was asked');
  assert.equal(says(found(['Camera 2'], [{ name: 'Goal', stinger: true }])), null);
  assert.equal(says(found(['Camera 1'], [{ name: 'Goal' }])), 'NO SCENE');
  assert.equal(says(found(['Camera 2'], [{ name: 'Cut' }])), 'NO TRANSITION');
  assert.equal(says(found(['Camera 2'], []), control({ transition: '' })), null);
  assert.equal(says({ detail: 'gone' }), 'NO OBS');
  assert.equal(says({ detail: 'gone' }, emptyObsSceneControl()), null);
  const r = { items: [], addressOf: () => '', graphicOf: (c) => ({ name: c.sourceId, layer: 20 }), ability: null, blockerOf: () => null, controlBlockerOf: (c) => controlBlocker(c, [], true) };
  assert.equal(togetherPlan([{ id: 'A', sourceId: 'g', label: 'A', values: {} }, cue('L')], r).ok, true);
  assert.deepEqual(togetherPlan([cue('L'), cue('M')], r), { ok: false, reason: 'L and M both change the scene in OBS, which shows one at a time. Keep one of them in this folder.' });
});

function fakeBridge(reply, features = ['osc', 'obs-scenes']) {
  const calls = [];
  const old = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), body: init.body ? JSON.parse(init.body) : null });
    if (String(url).endsWith('/health')) return new Response(JSON.stringify({ ok: true, agent: 'noacg-bridge', v: 2, version: '0.19.0', adapters: ['obs'], features }));
    return reply(String(url));
  };
  forgetBridges();
  return { calls, restore: () => (globalThis.fetch = old) };
}
const paired = { agentUrl: 'http://127.0.0.1:8899', agentToken: 'tok' };
const request = { sendId: 's', scene: 'Camera 2', transition: 'Goal' };

test('the page calls the Bridge once per press, and an unpaired browser or an old Bridge not at all', async (t) => {
  const obsScenes = { program: 'A', scenes: ['A'], transitions: [{ name: 'Cut' }] };
  const answers = { '/obs/scene': { ok: true, v: 2, sent: { to: 'Camera 2', already: true } }, '/obs/scenes': { ok: true, v: 2, obsScenes } };
  let fake = fakeBridge((url) => new Response(JSON.stringify(answers[new URL(url).pathname])));
  t.after(() => fake.restore());
  assert.deepEqual(await changeObsScene(paired, request), { state: 'sent', to: 'Camera 2', repeat: false, already: true });
  assert.deepEqual(fake.calls.filter((c) => c.url.endsWith('/obs/scene')).map((c) => c.body), [{ target: { adapter: 'obs' }, ...request }]);
  assert.deepEqual(await readObsScenes(paired), { found: obsScenes });
  answers['/obs/scene'] = { ok: false, v: 2, error: { hop: 'target', code: 'uncertain', detail: 'Look at OBS.' } };
  assert.deepEqual(await changeObsScene(paired, request), { state: 'uncertain', detail: 'Look at OBS.' });
  answers['/obs/scenes'] = { ok: false, v: 2, error: { hop: 'target', code: 'unreachable', detail: 'Start OBS.' } };
  assert.deepEqual(await readObsScenes(paired), { detail: 'Start OBS.' });
  const before = fake.calls.length;
  assert.equal((await changeObsScene({ agentUrl: '', agentToken: '' }, request)).state, 'no-bridge');
  assert.match((await readObsScenes({ agentUrl: '', agentToken: '' })).detail, /Connect NoaCG Bridge/);
  assert.equal(fake.calls.length, before);
  fake.restore();
  fake = fakeBridge(() => assert.fail('an old Bridge is sent nothing'), ['osc', 'companion']);
  assert.match((await changeObsScene(paired, request)).detail, /too old to send OBS scene change cues/);
  assert.match((await readObsScenes(paired)).detail, /too old/);
});

test('the page looks at OBS every three seconds while it is visible, one question at a time, until stopped', async () => {
  const look = storePart(null);
  const timers = new Set();
  const visible = new Set();
  let hidden = false;
  let answers = [];
  let asked = 0;
  const has = (program) => ({ found: { program, scenes: ['Camera 1'], transitions: [] } });
  const watch = watchObsScenes(look, {
    every: (ms, run) => (assert.equal(ms, 3000), timers.add(run), () => timers.delete(run)),
    onVisible: (run) => (visible.add(run), () => visible.delete(run)),
    hidden: () => hidden,
    read: () => new Promise((r) => (asked++, answers.push(r))),
  });
  const tick = () => { for (const run of timers) run(); };
  const answer = async (value) => { answers.shift()(value); await new Promise((r) => setImmediate(r)); };
  assert.equal(asked, 1, 'at once');
  tick();
  watch.again();
  assert.equal(asked, 1, 'not again while a question is out');
  await answer(has('Camera 1'));
  const first = look.get();
  assert.deepEqual(first, has('Camera 1'));
  tick();
  await answer(has('Camera 1'));
  assert.equal(look.get(), first, 'the same answer changes nothing');
  hidden = true;
  tick();
  assert.equal(asked, 2, 'a hidden page asks nothing');
  hidden = false;
  for (const run of visible) run();
  assert.equal(asked, 3, 'and asks at once when it is seen again');
  watch.stop();
  await answer(has('Late'));
  assert.equal(look.get(), null, 'an answer after the stop is dropped');
  assert.deepEqual([timers.size, visible.size], [0, 0]);
  watch.again();
  assert.equal(asked, 3);
});
