// guards: src/control/companionSend.ts, src/control/controlSend.ts, src/control/playoutLink.ts, src/model/controlCue.ts, cli/src/playout/companionRequest.ts
//
// A COMPANION CUE'S TAKE (docs/work-specs/companion-cues/spec.md), run in Node: what one press sends
// and why it would not, what the row warns of before, the page's address rule against the Bridge's own,
// a cue of a later version, and the page's call to the Bridge - none for an unpaired browser, one per
// press, never resent.

import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

const { controlBlocker, controlKindName, controlRowSummary } = await import('../src/control/controlSend.ts');
const { companionPlaces, companionTake, companionWarning } = await import('../src/control/companionSend.ts');
const { companionAddressProblem, controlFrozen, controlKeep, controlReadOnly, emptyCompanionControl, oscOutMessage, readControl } = await import('../src/model/controlCue.ts');
const { throughMisfit } = await import('../src/model/showFolders.ts');
const { togetherPlan } = await import('../src/control/serverPlayout.ts');
const { forgetBridges, lookAtCompanion, pressCompanion, readCompanionPage } = await import('../src/control/playoutLink.ts');
const { readCompanionPress } = await import('../cli/src/playout/companionRequest.ts');

const control = (extra = {}) => ({ ...emptyCompanionControl(), page: 2, row: 0, column: 3, name: 'Logo on', pageName: 'Mixer', ...extra });
const cue = (id, c = control()) => ({ id, sourceId: '', source: 'control', label: id, values: {}, control: c });

test('a Companion cue is read, and one this build cannot read is kept whole', () => {
  assert.equal(readControl(control()).kind, 'companion');
  assert.equal(readControl(control({ anyName: true })).anyName, true);
  assert.equal(oscOutMessage(readControl(control())), null);
  for (const bad of [{ v: 2 }, { page: '2' }, { row: -1 }, { column: 1.5 }, { name: 1 }, { pageName: undefined }, { anyName: 'yes' }]) {
    assert.equal(controlReadOnly(cue('x', control(bad))), true, JSON.stringify(bad));
  }
  const later = { cues: [cue('x', control({ v: 2, hold: true }))] };
  const kept = controlKeep(later);
  assert.equal(controlFrozen(kept, later), null);
  assert.notEqual(controlFrozen(kept, { cues: [cue('x')] }), null, 'its button cannot be replaced');
});

test("the page's address rule is the Bridge's", () => {
  for (const address of ['127.0.0.1:8000', ' studio-pc.local:8001 ', '10.0.0.5', '', 'http://10.0.0.5', 'a b', 'x:99999', 'me@x:1', 'x:', '[::1]:8000', 'x:0/', 'x:65535']) {
    let refused = false;
    try {
      readCompanionPress({ sendId: 's', address, page: 1, row: 0, column: 0, pageName: '' });
    } catch {
      refused = true;
    }
    assert.equal(!!companionAddressProblem(address), refused, JSON.stringify(address));
  }
});

test('the cue names its own problem before a Take, and is called what it is', () => {
  assert.equal(controlBlocker(cue('L'), [], true), null);
  assert.match(controlBlocker(cue('L', emptyCompanionControl()), [], true), /no Companion button/);
  assert.match(controlBlocker(cue('L', control({ address: 'http://x' })), [], true), /for example 192\.168\.1\.20:8000/);
  assert.match(controlBlocker(cue('L'), [], false), /Connect NoaCG Bridge in Playout settings to send Companion cues/);
  assert.equal(controlRowSummary(cue('L'), []), 'Logo on  2/0/3');
  assert.equal(controlRowSummary(cue('L', control({ name: '' })), []), '2/0/3');
  assert.equal(controlKindName(cue('L')), 'Companion cue');
  assert.equal(throughMisfit(cue('L'), []), 'a Companion cue');
});

test('one press is one request for the button as it was picked', async () => {
  const sent = [];
  const take = (c, outcome, which = 'take') => companionTake(cue('Logo', c), 'Take', which, { sendId: (id) => `p:${id}`, send: async (r) => (sent.push(r), outcome) });
  const ok = await take(control({ address: ' 10.0.0.5:8000 ' }), { state: 'sent', to: '10.0.0.5:8000', repeat: false });
  assert.deepEqual(sent, [{ sendId: 'p:Logo', address: '10.0.0.5:8000', page: 2, row: 0, column: 3, pageName: 'Mixer', name: 'Logo on' }]);
  assert.deepEqual(ok, { ok: true, note: '✓ Logo: Companion pressed Logo on', receipt: 'Companion pressed Logo on. It does not say whether the device obeyed.' });
  await take(control({ anyName: true }), { state: 'sent', to: 'x', repeat: false });
  assert.equal('name' in sent[1], false, 'a changing text is not compared');
  assert.deepEqual(await take(control(), { state: 'refused', detail: 'Moved.' }), { ok: false, note: 'Logo was not sent: Moved.' });
  assert.deepEqual(await take(control(), { state: 'uncertain', detail: 'Check.' }), { ok: false, note: 'Logo: Check.', uncertain: true });
  assert.equal(sent.length, 4);
  assert.equal((await take(control(), null, 'out')).ok, false);
  assert.equal((await take(emptyCompanionControl(), null)).ok, false);
  assert.equal(sent.length, 4, 'nothing is sent for a cue without a button, nor for Out');
});

test('the row warns of what Companion shows, and a warning never refuses a folder', () => {
  const at = { page: 2, row: 0, column: 3 };
  const found = (buttons, pages = [{ page: 2, name: 'Mixer' }], asked = [at]) => ({ '127.0.0.1:8000': { found: { buttons, pages }, asked } });
  const says = (looks, c) => companionWarning(cue('L', c), looks)?.text ?? null;
  assert.equal(says({}), null, 'nothing is said before Companion was asked');
  assert.equal(says(found([{ ...at, text: 'Logo on' }])), null);
  assert.equal(says(found([{ ...at, text: 'Logo off' }])), 'RENAMED');
  assert.equal(says(found([{ ...at, text: 'Logo off' }]), control({ anyName: true })), null);
  assert.equal(says(found([{ ...at, text: 'Logo on' }], [{ page: 2, name: 'PAGE' }]), control({ anyName: true })), 'RENAMED');
  assert.equal(says(found([])), 'NO BUTTON');
  assert.equal(says(found([], undefined, [{ ...at, column: 1 }])), null, 'nothing is said of a button not asked about yet');
  assert.equal(says(found([], [])), 'NO BUTTON');
  assert.equal(says(found([{ ...at, text: 'Logo on', fault: true }])), 'DEVICE FAULT');
  assert.equal(says({ '127.0.0.1:8000': { detail: 'gone' } }), 'NO COMPANION');
  assert.equal(says(found([]), emptyCompanionControl()), null);
  // The folder's check before a Take reads the cue, not the look: its graphic goes up either way.
  const r = { items: [], addressOf: () => '', graphicOf: (c) => ({ name: c.sourceId, layer: 20 }), ability: null, blockerOf: () => null, controlBlockerOf: (c) => controlBlocker(c, [], true) };
  const plan = togetherPlan([{ id: 'A', sourceId: 'g', label: 'A', values: {} }, cue('L')], r);
  assert.equal(plan.ok, true);
});

test('the page asks about each button once per Companion', () => {
  const other = control({ address: '10.0.0.5:8000' });
  assert.deepEqual(companionPlaces([cue('a'), cue('b'), cue('c', control({ row: 1 })), cue('d', other), cue('e', emptyCompanionControl()), cue('f', control({ address: '//' })), { id: 'g', sourceId: 'x' }]), {
    '127.0.0.1:8000': [{ page: 2, row: 0, column: 3 }, { page: 2, row: 1, column: 3 }],
    '10.0.0.5:8000': [{ page: 2, row: 0, column: 3 }],
  });
});

function fakeBridge(reply, features = ['osc', 'companion']) {
  const calls = [];
  const old = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), body: init.body ? JSON.parse(init.body) : null });
    if (String(url).endsWith('/health')) return new Response(JSON.stringify({ ok: true, agent: 'noacg-bridge', v: 2, version: '0.18.0', adapters: ['casparcg'], features }));
    return reply(String(url));
  };
  forgetBridges();
  return { calls, restore: () => (globalThis.fetch = old) };
}
const paired = { agentUrl: 'http://127.0.0.1:8899', agentToken: 'tok' };
const request = { sendId: 's', address: '127.0.0.1:8000', page: 2, row: 0, column: 3, pageName: 'Mixer', name: 'Logo on' };

test('the page calls the Bridge once per press, and an unpaired browser or an old Bridge not at all', async (t) => {
  const answers = { '/companion/press': { ok: true, v: 2, sent: { to: 'x' } }, '/companion/look': { ok: true, v: 2, look: { buttons: [], pages: [] } }, '/companion/page': { ok: false, v: 2, error: { hop: 'agent', code: 'refused', detail: 'Companion has no page 9.' } } };
  let fake = fakeBridge((url) => new Response(JSON.stringify(answers[new URL(url).pathname])));
  t.after(() => fake.restore());
  assert.deepEqual(await pressCompanion(paired, request), { state: 'sent', to: 'x', repeat: false });
  assert.deepEqual(fake.calls.filter((c) => c.url.endsWith('/press')).map((c) => c.body), [request]);
  assert.deepEqual(await lookAtCompanion(paired, request.address, []), { found: { buttons: [], pages: [] } });
  assert.deepEqual(await readCompanionPage(paired, request.address, 9), { detail: 'Companion has no page 9.' });
  answers['/companion/press'] = { ok: false, v: 2, error: { hop: 'agent', code: 'uncertain', detail: 'It may have acted.' } };
  assert.deepEqual(await pressCompanion(paired, request), { state: 'uncertain', detail: 'It may have acted.' });
  const before = fake.calls.length;
  assert.equal((await pressCompanion({ agentUrl: '', agentToken: '' }, request)).state, 'no-bridge');
  assert.match((await lookAtCompanion({ agentUrl: '', agentToken: '' }, request.address, [])).detail, /Connect NoaCG Bridge/);
  assert.equal(fake.calls.length, before);
  fake.restore();
  fake = fakeBridge(() => assert.fail('an old Bridge is sent nothing'), ['osc', 'http', 'midi']);
  assert.match((await pressCompanion(paired, request)).detail, /too old to send Companion cues/);
  assert.match((await readCompanionPage(paired, request.address, 1)).detail, /too old/);
});
