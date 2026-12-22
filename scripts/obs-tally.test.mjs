// guards: src/control/obsTally.ts, src/control/playoutLink.ts, src/control/serverState.ts, src/control/serverPlayout.ts, cli/src/playout/slots.ts
//
// ON AIR FOLLOWS OBS (issue #3194): the rundown's OBS cues against what OBS shows. The readings come
// from the Bridge's own memory (cli/src/playout/slots.ts), fed with what OBS would answer, so the page's
// rules are checked against the generations and instances the Bridge really reports. The poll is
// scripts/bridge-watch.test.mjs; the row on the page is e2e/playout-cues.spec.ts.

import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

const { applyObsScene, obsScenes } = await import('../src/control/obsTally.ts');
const { applyAccepted, NO_OWNERSHIP } = await import('../src/control/serverState.ts');
const { readObsCues, MIN_PLAYOUT_V, PLAYOUT_DEFAULTS } = await import('../src/control/playoutLink.ts');
const { SlotMemoryBank } = await import('../cli/src/playout/slots.ts');

const target = { adapter: 'obs' };
const slot = { adapter: 'obs', scene: 'Game', source: 'Lower' };
const PAGE = 'http://127.0.0.1:8000/lower.html';
const items = [{ id: 'o1', adapter: 'obs', kind: 'template', name: 'Lower third', layer: 0, obs: { scene: 'Game', source: 'Lower' } }];
const cues = [
  { id: 'c1', sourceId: 'o1', source: 'playout', label: 'Ana', values: {} },
  { id: 'c2', sourceId: 'o1', source: 'playout', label: 'Bo', values: {} },
];

/** OBS, the Bridge and one page. `obs.source` is the browser source, or null when OBS has none. */
function rig() {
  const obs = { source: { shown: true, page: PAGE } };
  let bridge = new SlotMemoryBank('b1');
  const newPage = () => {
    let parts = { ownership: NO_OWNERSHIP, timing: {} };
    const hidden = new Map();
    let clock = 0;
    const page = {
      up: () => parts.ownership.onAir.o1?.cueId ?? null,
      ownership: () => parts.ownership,
      act: (verb, cueId = 'c1', { answered = true } = {}) => {
        const generation = bridge.advance(target, slot);
        if (verb === 'take' && obs.source) obs.source.shown = true;
        const instance = answered ? bridge.acted(target, slot, { verb, slot, cueId, item: { kind: 'template', name: 'Lower third' } }, { ok: true, value: {}, raw: '' }) : undefined;
        bridge.settled(target, slot);
        parts = applyAccepted(parts, { verb, slot, itemId: 'o1', cueId, now: ++clock, readable: false, ...(answered ? { generation, session: bridge.session } : {}), ...(instance ? { instance } : {}) });
      },
      /** A reading goes out now; the answer is folded when the returned function runs. */
      ask: () => {
        const asked = parts.ownership.onAir;
        const before = bridge.obsBefore(target, 'Game');
        const rows = obs.source ? [{ source: 'Lower', shown: obs.source.shown, producer: obs.source.shown ? 'html' : 'empty', page: obs.source.page }] : [];
        return () => page.fold({ scene: 'Game', session: bridge.session, slots: bridge.annotateObs(target, 'Game', rows, before) }, asked);
      },
      fold: (answer, asked = parts.ownership.onAir) => {
        parts = applyObsScene(parts, answer, { cues, items, now: ++clock, asked, hidden });
      },
      read: () => page.ask()(),
      closed: () => page.fold({ scene: 'Game', closed: true }),
    };
    return page;
  };
  return { obs, page: newPage(), newPage, restartBridge: () => { bridge = new SlotMemoryBank('b2'); } };
}

test('a taken cue stays ON AIR while OBS shows it, and an unchanged reading changes nothing', () => {
  const { page } = rig();
  page.act('take');
  page.read();
  assert.equal(page.up(), 'c1');
  const before = page.ownership();
  page.read();
  assert.equal(page.ownership(), before);
});

test('hidden by hand in OBS it leaves ON AIR, and shown again it is back', () => {
  const { obs, page } = rig();
  page.act('take');
  page.read();
  obs.source.shown = false;
  page.read();
  assert.equal(page.up(), null);
  page.read();
  assert.equal(page.up(), null);
  obs.source.shown = true;
  page.read();
  assert.equal(page.up(), 'c1');
  page.act('out');
  page.read();
  assert.equal(page.up(), null, 'Out leaves the source shown, with nothing in it');
});

test('hidden and shown again between two readings, which only another page saw, it stays ON AIR', () => {
  const { obs, page, newPage } = rig();
  page.act('take');
  page.read();
  obs.source.shown = false;
  newPage().read();
  obs.source.shown = true;
  page.read();
  assert.equal(page.up(), 'c1');
});

test('removed in OBS, or switched to another page, it leaves ON AIR and is not brought back', () => {
  for (const change of ['removed', 'another page']) {
    const { obs, page } = rig();
    page.act('take');
    page.read();
    if (change === 'removed') obs.source = null;
    else obs.source.page = 'http://127.0.0.1:8000/other.html';
    page.read();
    assert.equal(page.up(), null, change);
    obs.source = { shown: true, page: 'http://127.0.0.1:8000/other.html' };
    page.read();
    assert.equal(page.up(), null, change);
  }
});

test('OBS closed: nothing is ON AIR; reopened with the source shown, the cue is', () => {
  const { page } = rig();
  page.act('take');
  page.read();
  page.closed();
  assert.equal(page.up(), null);
  page.read();
  assert.equal(page.up(), 'c1');
});

test('an Out or a Take in another browser is followed, also while hidden', () => {
  const { obs, page, newPage } = rig();
  const other = newPage();
  page.act('take', 'c1');
  page.read();
  other.read();
  assert.equal(other.up(), 'c1', 'a page opened later finds the cue');
  other.act('take', 'c2');
  page.read();
  assert.equal(page.up(), 'c2');
  other.act('out', 'c2');
  page.read();
  assert.equal(page.up(), null);

  page.act('take', 'c1');
  page.read();
  obs.source.shown = false;
  page.read();
  other.act('out', 'c1');
  obs.source.shown = true;
  page.read();
  assert.equal(page.up(), null, 'taken out while hidden, it does not come back');
});

test('a reading sent before a Take or an Out never undoes it', () => {
  const { obs, page } = rig();
  obs.source.shown = false;
  const beforeTake = page.ask();
  page.act('take');
  beforeTake();
  assert.equal(page.up(), 'c1');
  page.read();
  const beforeOut = page.ask();
  page.act('out');
  beforeOut();
  assert.equal(page.up(), null);
  // Nor does "OBS is not running", sent before the Take that proves otherwise.
  const asked = page.ownership().onAir;
  page.act('take');
  page.fold({ scene: 'Game', closed: true }, asked);
  assert.equal(page.up(), 'c1');
});

test('a Take OBS did not confirm stands while its source is shown', () => {
  const { obs, page } = rig();
  page.act('take', 'c1');
  page.read();
  page.act('take', 'c2', { answered: false });
  page.read();
  assert.equal(page.up(), 'c2');
  obs.source.shown = false;
  page.read();
  assert.equal(page.up(), null);
});

test('after a Bridge restart a cue OBS still shows stays ON AIR, and one it hides leaves', () => {
  const { obs, page, restartBridge } = rig();
  page.act('take');
  page.read();
  restartBridge();
  page.read();
  assert.equal(page.up(), 'c1');
  obs.source.shown = false;
  page.read();
  assert.equal(page.up(), null);
});

test('a source no Take put up is never ON AIR, and only scenes with an OBS cue are read', () => {
  const { page } = rig();
  page.read();
  assert.equal(page.up(), null);
  assert.deepEqual(obsScenes(cues, items, {}, new Map()), ['Game']);
  assert.deepEqual(obsScenes([], items, {}, new Map()), []);
  assert.deepEqual(obsScenes([], items, { o1: { cueId: 'c1', slot } }, new Map()), ['Game'], 'a cue removed while up is still read');
});

test('only OBS not running says nothing is shown; any other failure says nothing', async (t) => {
  const settings = { ...PLAYOUT_DEFAULTS, agentUrl: 'http://127.0.0.1:7357', agentToken: 'fixture-token' };
  let body;
  t.mock.method(globalThis, 'fetch', async () => Response.json(body));
  const failure = (setup) => ({ ok: false, v: MIN_PLAYOUT_V, error: { hop: 'target', code: 'unreachable', detail: 'OBS is not answering.', setup } });
  body = failure('not-running');
  assert.deepEqual((await readObsCues(settings, 'Game')).reply, { scene: 'Game', closed: true });
  for (const setup of ['server-off', 'kicked', 'password', 'not-obs']) {
    body = failure(setup);
    const { result, reply } = await readObsCues(settings, 'Game');
    assert.equal(reply, undefined, setup);
    assert.notEqual(result.state, 'ok');
  }
});
