// guards: src/control/playoutLink.ts
//
// THE NAMES ON A CASPARCG OUT ON THEIR WAY TO THE BRIDGE (#4863,
// docs/work-specs/live-publishing/evidence/fix-4863.md C2): only a Bridge that lists `out-guard` gets
// them, since an older one refuses the whole Out, and one started meanwhile gets the Out again without.

import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

const { act, actAtOnce, actObsCue, forgetBridges } = await import('../src/control/playoutLink.ts');
const { sentNow } = await import('../src/control/answerOrder.ts');

const paired = { host: '127.0.0.1', amcpPort: 5250, channel: 2, agentUrl: 'http://127.0.0.1:8899', agentToken: 'tok' };
const plain = { verb: 'out', slot: { adapter: 'casparcg', channel: 2, layer: 10 }, item: { kind: 'media', name: 'A' }, playback: { fadeOut: 0.5 } };
const named = { ...plain, expectedInstance: 's.1', expectedCue: 'a' };
const REFUSED = { ok: false, v: 2, error: { hop: 'agent', code: 'usage', detail: '`expectedInstance` is only for vMix and OGraf.' } };

/** `features` as the Bridge there lists them at each `/health`, and its answer to each `/act`. */
function fakeBridge(t, features, answer = () => ({ ok: true, v: 2, generation: 1, session: 's' })) {
  const acts = [];
  const real = globalThis.fetch;
  t.after(() => (globalThis.fetch = real));
  globalThis.fetch = async (url, init = {}) => {
    if (String(url).endsWith('/health')) return new Response(JSON.stringify({ ok: true, agent: 'noacg-bridge', v: 2, version: '0.19.0', adapters: ['casparcg', 'obs'], features }));
    assert.ok(String(url).endsWith('/act'), String(url));
    acts.push(JSON.parse(init.body).action);
    return new Response(JSON.stringify(answer(acts.at(-1))));
  };
  forgetBridges();
  return acts;
}

test('a Bridge that reads the names gets them; an older one gets exactly what it always got', async (t) => {
  const newer = fakeBridge(t, ['state', 'playback', 'out-guard']);
  assert.equal((await act(paired, named)).state, 'ok');
  assert.deepEqual(newer, [named]);
  const older = fakeBridge(t, ['state', 'playback']);
  assert.equal((await act(paired, named)).state, 'ok');
  assert.equal(JSON.stringify(older), JSON.stringify([plain]));
});

test('an older Bridge started since gets the Out again at once, without the names', async (t) => {
  const acts = fakeBridge(t, ['out-guard'], (a) => (a.expectedCue ? REFUSED : { ok: true, v: 2 }));
  assert.equal((await act(paired, named)).state, 'ok');
  assert.deepEqual(acts, [named, plain]);
  // An Out without names that is refused is refused once.
  const once = fakeBridge(t, ['out-guard'], () => REFUSED);
  assert.equal((await act(paired, plain)).state, 'bridge');
  assert.equal(once.length, 1);
});

test('a press that may no longer send is not sent a second time either', async (t) => {
  let may = true;
  const acts = fakeBridge(t, ['out-guard'], () => ((may = false), REFUSED));
  assert.equal(await act(paired, named, () => may), null);
  assert.equal(acts.length, 1);
});

test('the answer that another clip is there is told apart from a failure, and not sent again', async (t) => {
  const acts = fakeBridge(t, ['out-guard'], () => ({ ok: false, v: 2, error: { hop: 'agent', code: 'replaced', detail: 'Another clip is on 2-10 now.' } }));
  const { sent, ...result } = await act(paired, named);
  assert.deepEqual(result, { state: 'server', detail: 'Another clip is on 2-10 now.', replaced: true });
  assert.ok(sent.order > 0);
  assert.equal(acts.length, 1);
});

test('every CasparCG and OBS answer says when its action left the page and where it went (#4996)', async (t) => {
  const cut = { verb: 'clear', slot: plain.slot };
  const strap = { verb: 'out', slot: { adapter: 'obs', scene: 'Main', source: 'Strap' } };
  fakeBridge(t, ['out-guard'], () => ({ ok: true, v: 2, raw: 'done', generation: 1, session: 's' }));
  const first = (await act(paired, named)).sent;
  // The cut has its number before the call returns, so whatever is pressed next is newer.
  const cutting = actAtOnce(paired, cut);
  const next = (await act(paired, plain, () => true)).sent;
  const atOnce = (await cutting).sent;
  const onObs = (await actObsCue(paired, strap, () => true)).sent;
  assert.deepEqual([atOnce, next, onObs].map((sent) => sent.order - first.order), [1, 2, 3]);
  assert.deepEqual([atOnce.to, next.to], [first.to, first.to]);
  assert.equal(new Set([first.to, onObs.to, (await act({ ...paired, host: '10.0.0.2' }, plain)).sent.to, (await act({ ...paired, agentUrl: 'http://127.0.0.1:8890' }, plain)).sent.to]).size, 4);
});

test('an Out sent again without its names is as new as its second sending (#4996)', async (t) => {
  let between;
  fakeBridge(t, ['out-guard'], (a) => {
    if (!a.expectedCue) return { ok: true, v: 2 };
    between = sentNow('elsewhere');
    return REFUSED;
  });
  assert.ok((await act(paired, named)).sent.order > between.order);
});
