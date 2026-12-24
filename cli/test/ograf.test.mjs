// NoaCG Bridge's OGraf adapter (cli/src/playout/adapters/ograf.ts): every verb's exact Server
// API request, and the honest results, against the fake OGraf server the Playwright spec uses
// too (e2e/fixtures/ograf-server/server.mjs). No network, no browser, no real OGraf server.
// Run `npm run build` first.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  clearRequest,
  createOgrafAdapter,
  graphicRequest,
  instanceRequest,
  loadRequest,
  ografApiBase,
  targetInfoRequest,
} from '../dist/playout/adapters/ograf.js';
import { createBridgeServer, readAction, readTarget } from '../dist/playout/server.js';
import { casparcgAdapter } from '../dist/playout/adapters/casparcg.js';
import { startFakeOgrafServer } from '../../e2e/fixtures/ograf-server/server.mjs';

const slot = { adapter: 'ograf', rendererId: 'renderer-0', renderTarget: { layerId: '1' } };
const graphic = { kind: 'template', name: 'hairline-l3' };

// ── The pure mapping ───────────────────────────────────────────────────────────────────────

test('the base URL gains the standard prefix unless it already ends in it, and refuses what is not an API root', () => {
  assert.equal(ografApiBase('http://gfx:8080'), 'http://gfx:8080/ograf/v1');
  assert.equal(ografApiBase('http://gfx:8080/'), 'http://gfx:8080/ograf/v1');
  assert.equal(ografApiBase('http://gfx:8080/ograf/v1/'), 'http://gfx:8080/ograf/v1');
  // SuperFly.tv's reference server mounts the standard under /api.
  assert.equal(ografApiBase('https://gfx.local/api/ograf/v1'), 'https://gfx.local/api/ograf/v1');
  assert.throws(() => ografApiBase('gfx:8080'), /http or https/);
  assert.throws(() => ografApiBase('not a url'), /not a URL/);
  assert.throws(() => ografApiBase('http://user:pw@gfx:8080'), /user name and password/);
  assert.throws(() => ografApiBase('http://gfx:8080/?x=1'), /no query/);
});

test('every verb is the standard route with the standard body', () => {
  assert.deepEqual(clearRequest(slot), {
    method: 'PUT',
    path: '/renderers/renderer-0/target/graphicInstance/clear',
    body: { filters: [{ renderTarget: { layerId: '1' } }] },
  });
  assert.deepEqual(loadRequest(slot, 'hairline-l3', { f0: 'Ada' }), {
    method: 'POST',
    path: '/renderers/renderer-0/target/graphicInstance/load',
    body: { renderTarget: { layerId: '1' }, graphicId: 'hairline-l3', params: { data: { f0: 'Ada' } } },
  });
  // Typed values go out as they came: a table's rows, a switch, a number.
  const typed = { rows: [{ name: 'Zed', points: 9 }], live: false, count: 12 };
  assert.deepEqual(loadRequest(slot, 'x', typed).body.params, { data: typed });
  assert.deepEqual(instanceRequest({ verb: 'update', slot, data: typed }, 'gi-7').body.params, { data: typed });
  // A take without data still sends the `data` the standard requires.
  assert.deepEqual(loadRequest(slot, 'x').body.params, { data: {} });
  const on = (verb, extra = {}) => instanceRequest({ verb, slot, ...extra }, 'gi-7');
  const body = (params) => ({ renderTarget: { layerId: '1' }, graphicInstanceId: 'gi-7', params });
  assert.deepEqual(on('take', { item: graphic }), { method: 'POST', path: '/renderers/renderer-0/target/graphicInstance/playAction', body: body({}) });
  assert.deepEqual(on('update', { data: { f0: 'B' } }), { method: 'POST', path: '/renderers/renderer-0/target/graphicInstance/updateAction', body: body({ data: { f0: 'B' } }) });
  assert.deepEqual(on('next'), { method: 'POST', path: '/renderers/renderer-0/target/graphicInstance/playAction', body: body({ delta: 1 }) });
  assert.deepEqual(on('out'), { method: 'POST', path: '/renderers/renderer-0/target/graphicInstance/stopAction', body: body({}) });
  assert.throws(() => on('pause'), /no "pause"/);
  assert.deepEqual(graphicRequest('a b/c'), { method: 'GET', path: '/graphics/a%20b%2Fc' });
  // The render target is read with its identifier JSON-stringified in the query, and a renderer
  // id is a path segment, escaped.
  assert.deepEqual(targetInfoRequest({ ...slot, rendererId: 'a b/c' }), {
    method: 'GET',
    path: `/renderers/a%20b%2Fc/target?renderTarget=${encodeURIComponent('{"layerId":"1"}')}`,
  });
});

test('the Bridge reads an ograf target and slot field by field', () => {
  const adapters = [casparcgAdapter, createOgrafAdapter()];
  assert.deepEqual(readTarget({ target: { adapter: 'ograf', baseUrl: ' http://gfx:8080 ' } }, adapters), { adapter: 'ograf', baseUrl: 'http://gfx:8080/ograf/v1' });
  assert.throws(() => readTarget({ target: { adapter: 'ograf' } }, adapters), /no base URL/);
  assert.throws(() => readTarget({ target: { adapter: 'ograf', baseUrl: 'file:///etc/passwd' } }, adapters), /http or https/);
  assert.throws(() => readTarget({ target: { adapter: 'ograf', baseUrl: 'http://x' } }, [casparcgAdapter]), /no adapter "ograf"/);
  assert.deepEqual(readAction({ action: { verb: 'clear', slot } }), { verb: 'clear', slot });
  assert.deepEqual(readAction({ action: { verb: 'next', slot: { ...slot, renderTarget: { bank: 1, layer: 14, on: true } } } }).slot.renderTarget, { bank: 1, layer: 14, on: true });
  // Only a shallow object: the standard says so, and a nested one is no identifier.
  assert.throws(() => readAction({ action: { verb: 'next', slot: { ...slot, renderTarget: { layer: { id: 1 } } } } }), /only strings, numbers and booleans/);
  assert.throws(() => readAction({ action: { verb: 'next', slot: { ...slot, renderTarget: 3 } } }), /renderTarget object/);
  assert.throws(() => readAction({ action: { verb: 'next', slot: { ...slot, rendererId: ' ' } } }), /names its renderer/);
});

// ── The adapter against the fake server ────────────────────────────────────────────────────

async function withServer(fn, options) {
  const server = await startFakeOgrafServer(options);
  try {
    await fn(server, { adapter: 'ograf', baseUrl: server.url });
  } finally {
    await server.close();
  }
}

test('status reads the server, list reads its graphics and renderers', () =>
  withServer(async (server, target) => {
    const ograf = createOgrafAdapter();
    assert.deepEqual((await ograf.status(target)).value, { version: 'Fake OGraf Server 1.0.0' });
    const listed = await ograf.list(target, 'template');
    assert.deepEqual(listed.value, [
      { name: 'hairline-l3', kind: 'graphic', label: 'Hairline lower third' },
      { name: 'house-strap', kind: 'graphic', label: 'House strap' },
    ]);
    const renderers = await ograf.renderers(target);
    assert.equal(renderers.value.length, 1);
    assert.equal(renderers.value[0].id, 'renderer-0');
    assert.equal(renderers.value[0].targets.length, 5);
    assert.deepEqual(renderers.value[0].targets[0], { renderTarget: { layerId: '1' }, name: 'Layer 1' });
    assert.deepEqual(renderers.value[0].renderTargetSchema.required, ['layerId']);
    assert.deepEqual(
      server.requests.map((r) => `${r.method} ${r.path}`),
      ['GET /', 'GET /graphics', 'GET /renderers', 'GET /renderers/renderer-0'],
    );
    assert.equal((await ograf.list(target, 'media')).error.code, 'unsupported');
  }));

test('take replaces the target, loads and plays; update, next and out find the instance first', () =>
  withServer(async (server, target) => {
    const ograf = createOgrafAdapter();
    const take = await ograf.act(target, { verb: 'take', item: graphic, slot, data: { f0: 'Ada' } });
    assert.equal(take.ok, true, JSON.stringify(take));
    assert.equal(take.raw, 'load 200 Loaded OK (gi-1); playAction 200 Playing');
    const infoPath = targetInfoRequest(slot).path;
    const at = (route) => `/renderers/renderer-0/target/graphicInstance/${route}`;
    const instance = (params) => ({ renderTarget: { layerId: '1' }, graphicInstanceId: 'gi-1', params });
    assert.deepEqual(server.requests, [
      { method: 'GET', path: '/graphics/hairline-l3' },
      { method: 'PUT', path: at('clear'), body: { filters: [{ renderTarget: { layerId: '1' } }] }, contentType: 'application/json' },
      { method: 'POST', path: at('load'), body: { renderTarget: { layerId: '1' }, graphicId: 'hairline-l3', params: { data: { f0: 'Ada' } } }, contentType: 'application/json' },
      { method: 'POST', path: at('playAction'), body: instance({}), contentType: 'application/json' },
    ]);

    server.requests.length = 0;
    const held = { ograf: take.value.ograf };
    assert.equal((await ograf.act(target, { verb: 'update', slot, data: { f0: 'Grace' } }, held)).ok, true);
    assert.equal((await ograf.act(target, { verb: 'next', slot, item: graphic }, held)).ok, true);
    assert.equal((await ograf.act(target, { verb: 'out', slot, item: graphic }, held)).ok, true);
    assert.deepEqual(server.requests, [
      { method: 'GET', path: infoPath, renderTarget: { layerId: '1' } },
      { method: 'POST', path: at('updateAction'), body: instance({ data: { f0: 'Grace' } }), contentType: 'application/json' },
      { method: 'GET', path: infoPath, renderTarget: { layerId: '1' } },
      { method: 'POST', path: at('playAction'), body: instance({ delta: 1 }), contentType: 'application/json' },
      { method: 'GET', path: infoPath, renderTarget: { layerId: '1' } },
      { method: 'POST', path: at('stopAction'), body: instance({}), contentType: 'application/json' },
    ]);
    assert.deepEqual(server.instances[0].data, { f0: 'Grace' });

    // All out clears the render target.
    server.requests.length = 0;
    const clear = await ograf.act(target, { verb: 'clear', slot });
    assert.equal(clear.raw, 'clear 200 (1 cleared)');
    assert.deepEqual(server.requests, [
      { method: 'PUT', path: at('clear'), body: { filters: [{ renderTarget: { layerId: '1' } }] }, contentType: 'application/json' },
    ]);
    assert.equal(server.instances.length, 0);

    // With nothing loaded, out has nothing left to do and update has nothing to act on.
    assert.equal((await ograf.act(target, { verb: 'out', slot })).ok, true);
    assert.equal((await ograf.act(target, { verb: 'update', slot, data: { f0: 'x' } })).error.code, 'not-found');
  }));

test('what an OGraf server cannot do is refused before anything is sent', () =>
  withServer(async (server, target) => {
    const ograf = createOgrafAdapter();
    for (const action of [
      { verb: 'take', item: { kind: 'media', name: 'CLIP' }, slot },
      { verb: 'take', item: { kind: 'url', name: 'https://noacg.studio/output' }, slot },
      { verb: 'pause', slot },
      { verb: 'take', item: { kind: 'template', name: '..' }, slot },
      { verb: 'take', item: graphic, slot: { adapter: 'casparcg', channel: 1, layer: 20 } },
    ]) {
      const r = await ograf.act(target, action);
      assert.equal(r.ok, false);
      assert.equal(r.error.hop, 'agent', JSON.stringify(action));
      assert.equal(r.error.code, 'usage');
    }
    assert.equal(server.requests.length, 0);
  }));

test('a lost answer to a command is uncertain and never retried; a lost answer to a read is unreachable', () =>
  withServer(async (server, target) => {
    const ograf = createOgrafAdapter({ timeoutMs: 300 });
    server.fault('playAction', 'hang');
    const take = await ograf.act(target, { verb: 'take', item: graphic, slot });
    assert.equal(take.error.code, 'uncertain');
    assert.match(take.error.detail, /is loaded \(gi-1\) but did not play/);
    assert.equal(server.requests.filter((r) => r.path.endsWith('/playAction')).length, 1, 'never retried');

    server.clearFaults();
    server.fault('stopAction', 'drop');
    assert.equal((await ograf.act(target, { verb: 'out', slot, item: graphic })).error.code, 'uncertain');

    server.fault('graphics', 'hang');
    assert.equal((await ograf.list(target, 'template')).error.code, 'unreachable');

    // A 200 that does not say what the graphic did is not a success.
    server.clearFaults();
    server.fault('updateAction', { status: 200, body: {} });
    assert.equal((await ograf.act(target, { verb: 'update', slot, data: {} }, { ograf: take.ograf })).error.code, 'uncertain');
  }));

test('one verb shares one time budget across its requests, so the page never waits past it', () =>
  withServer(async (server, target) => {
    // Each request alone fits the 400 ms budget; the take's clear and load together do not.
    const ograf = createOgrafAdapter({ timeoutMs: 400 });
    server.fault('clear', { delayMs: 250 });
    server.fault('load', { delayMs: 250 });
    const began = Date.now();
    const take = await ograf.act(target, { verb: 'take', item: graphic, slot });
    assert.equal(take.error.code, 'uncertain');
    assert.match(take.error.detail, /cleared first/);
    assert.ok(Date.now() - began < 700, `took ${Date.now() - began} ms`);
  }));

test('a gateway timeout is uncertain, a redirect is refused and never followed, and a dot is no renderer id', () =>
  withServer(async (server, target) => {
    const ograf = createOgrafAdapter();
    server.fault('clear', { status: 504, body: { title: 'Gateway Timeout' } });
    assert.equal((await ograf.act(target, { verb: 'clear', slot })).error.code, 'uncertain');
    server.fault('clear', { status: 307, headers: { Location: 'http://127.0.0.1:1/elsewhere' } });
    const moved = await ograf.act(target, { verb: 'clear', slot });
    assert.equal(moved.error.code, 'refused');
    assert.equal(moved.error.raw, '307');
    server.clearFaults();
    server.requests.length = 0;
    for (const rendererId of ['.', '..']) {
      assert.equal((await ograf.act(target, { verb: 'clear', slot: { ...slot, rendererId } })).error.code, 'usage');
    }
    assert.equal(server.requests.length, 0);
  }));

test('a take of a graphic the server does not have leaves what is on air alone', () =>
  withServer(async (server, target) => {
    const ograf = createOgrafAdapter();
    assert.equal((await ograf.act(target, { verb: 'take', item: graphic, slot })).ok, true);
    server.requests.length = 0;
    const missing = await ograf.act(target, { verb: 'take', item: { kind: 'template', name: 'gone' }, slot });
    assert.match(missing.error.detail, /has no graphic "gone"\. Nothing was sent/);
    // Two reads: the graphic, and whether this address is the API's at all.
    assert.deepEqual(server.requests, [{ method: 'GET', path: '/graphics/gone' }, { method: 'GET', path: '/' }]);
    assert.equal(server.instances.length, 1);
    // A server too slow to say is not cleared either, and answers well inside the take's own time.
    server.fault('graphic', 'hang');
    server.requests.length = 0;
    const began = Date.now();
    assert.equal((await ograf.act(target, { verb: 'take', item: graphic, slot })).error.code, 'unreachable');
    assert.ok(Date.now() - began < 3_000, `took ${Date.now() - began} ms`);
    assert.equal(server.requests.length, 1);
    assert.equal(server.instances.length, 1);
  }));

test("a renderer's targets are the ones its schema lists, then any others it reports", async () => {
  const layer = (layerId, name) => ({ renderTarget: { layerId }, name });
  const listed = (type, values, labels) => ({ type: 'object', properties: { layerId: { type, enum: values, ...(labels ? { gddOptions: { labels } } : {}) } } });
  const renderers = [
    { id: 'labelled', name: 'A', renderTargetSchema: listed('string', ['a', 'b'], { a: 'Lower' }), targets: [layer('b', 'Its own name'), layer('x', 'Not in the list')] },
    { id: 'numbers', name: 'B', renderTargetSchema: listed('number', [1, 2]), targets: [] },
    // Two things to choose: no list of targets says it, so only the reported ones are there.
    { id: 'two', name: 'C', renderTargetSchema: { type: 'object', properties: { bank: { enum: [1] }, layer: { enum: [1, 2] } } }, targets: [{ renderTarget: { bank: 1, layer: 2 }, name: 'Bank 1' }] },
    { id: 'none', name: 'D', targets: [] },
  ];
  await withServer(async (server, target) => {
    const ograf = createOgrafAdapter();
    for (const { id, targets } of renderers) {
      for (const { renderTarget } of targets) assert.equal((await ograf.act(target, { verb: 'take', item: graphic, slot: { ...slot, rendererId: id, renderTarget } })).ok, true);
    }
    const found = (await ograf.renderers(target)).value;
    assert.deepEqual(found.map((r) => r.targets), [
      [layer('a', 'Lower'), layer('b', 'Its own name'), layer('x', 'Not in the list')],
      [layer(1, '1'), layer(2, '2')],
      [{ renderTarget: { bank: 1, layer: 2 }, name: 'Bank 1' }],
      [],
    ]);
  }, { renderers });
});

test('renderers are read together, so a slow one does not cost the others their targets', () =>
  withServer(async (server, target) => {
    // Three reads of 250 ms fit the 600 ms budget side by side, and not one after another.
    server.fault('renderer', { delayMs: 250 });
    const found = (await createOgrafAdapter({ timeoutMs: 600 }).renderers(target)).value;
    assert.deepEqual(found.map((r) => r.targets?.length), [0, 0, 0]);
  }, { renderers: ['a', 'b', 'c'].map((id) => ({ id, name: id, targets: [] })) }));

test('silence says what to look at: the address, the path the API is under, or the renderer', () =>
  withServer(async (server, target) => {
    const ograf = createOgrafAdapter({ timeoutMs: 300 });
    server.fault('target', 'hang');
    assert.match((await ograf.act(target, { verb: 'out', slot })).error.detail, /is its renderer open and awake\?/);
    const other = { ...target, baseUrl: `${server.url}/other` };
    for (const elsewhere of [await ograf.status(other), await ograf.list(other, 'template'), await ograf.act(other, { verb: 'take', item: graphic, slot })]) {
      assert.equal(elsewhere.error.code, 'not-found');
      assert.match(elsewhere.error.detail, /no OGraf Server API at .*\/other\/ograf\/v1.*put that in the address/);
    }
  }));

test('the graphic refusing, the server refusing, and no server at all', () =>
  withServer(async (server, target) => {
    const ograf = createOgrafAdapter();
    server.fault('load', { status: 550, body: { title: 'GraphicError', detail: 'load() threw: no font' } });
    const threw = await ograf.act(target, { verb: 'take', item: graphic, slot });
    assert.equal(threw.error.code, 'refused');
    assert.match(threw.error.detail, /graphic itself failed POST .*\/load: GraphicError: load\(\) threw: no font/);
    // A 200 whose statusCode is not 2xx is the graphic refusing.
    server.fault('load', { status: 200, body: { graphicInstanceId: 'gi-9', statusCode: 400, statusMessage: 'Bad data' } });
    assert.match((await ograf.act(target, { verb: 'take', item: graphic, slot })).error.detail, /graphic refused load: 400 Bad data/);
    server.clearFaults();
    const missing = await ograf.act(target, { verb: 'take', item: { kind: 'template', name: 'nope' }, slot });
    assert.equal(missing.error.code, 'not-found');
    assert.equal(missing.error.raw, '404 Graphic not found');
    const elsewhere = await ograf.act(target, { verb: 'take', item: graphic, slot: { ...slot, rendererId: 'renderer-9' } });
    assert.equal(elsewhere.error.code, 'not-found');
    await server.close();
    const gone = await ograf.status(target);
    assert.equal(gone.error.code, 'unreachable');
    // Nothing was sent, so a command to a server that is not there is certain: unreachable.
    assert.equal((await ograf.act(target, { verb: 'clear', slot })).error.code, 'unreachable');
  }));

// ── What the Bridge knows of its own takes (docs/work-specs/bridge-ograf-cues, AC-2) ─────────

const strap = { kind: 'template', name: 'house-strap' };

/** The real Bridge over the fake server: `act`, `state` and any other route, and `restart`. */
async function withBridge(fn, options) {
  await withServer(async (server, target) => {
    let bridge;
    const start = async () => {
      bridge = createBridgeServer({ token: 't', origins: [], adapters: [casparcgAdapter, createOgrafAdapter({ timeoutMs: 400 })], version: 'test', audio: async () => null }, () => {});
      await new Promise((resolve) => bridge.listen(0, '127.0.0.1', resolve));
    };
    const stop = () => new Promise((resolve) => {
      bridge.closeAllConnections();
      bridge.close(resolve);
    });
    const call = async (route, body) => {
      const res = await fetch(`http://127.0.0.1:${bridge.address().port}${route}`, { method: 'POST', headers: { authorization: 'Bearer t' }, body: JSON.stringify({ target, ...body }) });
      const { v: _v, ...reply } = await res.json();
      return reply;
    };
    await start();
    try {
      await fn({
        server,
        target,
        call,
        act: (verb, extra = {}) => call('/act', { action: { verb, slot, ...extra } }),
        take: (item = graphic, extra = {}) => call('/act', { action: { verb: 'take', slot, item, cueId: 'cue-1', ...extra } }),
        /** One reading of the one place, without its slot. */
        place: async (slots = [slot]) => {
          const reply = await call('/state', { slots });
          assert.equal(reply.places.length, 1, JSON.stringify(reply));
          const { slot: _slot, ...place } = reply.places[0];
          return place;
        },
        restart: async () => {
          await stop();
          await start();
        },
      });
    } finally {
      await stop();
    }
  }, options);
}

const stepped = (stepCount) => ({ graphics: [{ id: 'hairline-l3', name: 'Hairline', stepCount, schema: { type: 'object' } }, { id: 'house-strap', name: 'House strap' }] });

test("the manifest is read from either property, and a missing graphic, a wrong address and another system's target say so", async () => {
  for (const manifestAs of ['graphic', 'manifest']) {
    await withBridge(async ({ server, target, call }) => {
      assert.deepEqual(await call('/graphic', { name: 'hairline-l3' }), { ok: true, manifest: stepped(2).graphics[0] });
      const missing = await call('/graphic', { name: 'nope' });
      assert.equal(missing.error.code, 'not-found');
      assert.match(missing.error.detail, /has no graphic "nope"/);
      assert.match((await call('/graphic', { name: 'x', target: { ...target, baseUrl: `${server.url}/other` } })).error.detail, /no OGraf Server API/);
      assert.equal((await call('/graphic', { name: ' ' })).error.code, 'usage');
      assert.equal((await call('/graphic', { name: 'x', target: { adapter: 'casparcg', host: '127.0.0.1' } })).error.code, 'unsupported');
      server.fault('graphic', { status: 200, body: {} });
      assert.equal((await call('/graphic', { name: 'hairline-l3' })).error.code, 'refused');
    }, { ...stepped(2), manifestAs });
  }
});

test('a place reads empty, loaded by this Bridge, stopped, cleared, replaced and after a renderer reload', () =>
  withBridge(async ({ server, target, act, take, place }) => {
    assert.deepEqual(await place(), { read: true, graphics: [], generation: 0 });

    const taken = await take();
    assert.equal(taken.step, 0);
    const mine = { graphicInstanceId: 'gi-1', graphic: 'hairline-l3' };
    const own = { instance: taken.instance, graphic: 'hairline-l3', cueId: 'cue-1' };
    assert.deepEqual(await place(), { read: true, graphics: [mine], generation: taken.generation, ...own, step: 0 });

    // Taken off, it stays loaded, and the reading says which it is.
    const out = await act('out', { item: graphic });
    assert.equal(out.ok, true);
    assert.deepEqual(await place(), { read: true, graphics: [mine], generation: out.generation, ...own, stopped: true });

    const clear = await act('clear');
    assert.deepEqual(await place(), { read: true, graphics: [], generation: clear.generation });

    // Another controller's graphic in its place is not this Bridge's.
    await take();
    const other = createOgrafAdapter();
    assert.equal((await other.act(target, { verb: 'take', item: strap, slot })).ok, true);
    const replaced = await place();
    assert.deepEqual(replaced.graphics, [{ graphicInstanceId: 'gi-3', graphic: 'house-strap' }]);
    assert.equal(replaced.instance, undefined);

    // A reloaded renderer page numbers its instances again: the same number with another graphic.
    await act('clear');
    server.reload();
    assert.equal((await take()).ok, true);
    server.reload();
    assert.equal((await other.act(target, { verb: 'take', item: strap, slot })).ok, true);
    assert.equal(server.instances[0].graphicInstanceId, 'gi-1');
    assert.equal((await act('update', { data: { f0: 'x' } })).error.code, 'not-found');
    assert.equal((await place()).instance, undefined);
    assert.equal(server.requests.some((r) => r.path.endsWith('/updateAction')), false);
  }));

test('update and next go only to the instance this Bridge loaded', () =>
  withBridge(async ({ server, target, act, take, place, restart }) => {
    const sent = () => server.requests.filter((r) => /updateAction|playAction|stopAction/.test(r.path)).length;
    await take();
    server.reload();
    let before = sent();
    for (const [verb, extra] of [['update', { data: {} }], ['next', { item: graphic }]]) {
      const gone = await act(verb, extra);
      assert.equal(gone.error.code, 'not-found');
      assert.match(gone.error.detail, /no longer on the server/);
    }
    // Somebody else's graphic, and this Bridge's own from before it was restarted.
    await createOgrafAdapter().act(target, { verb: 'take', item: strap, slot });
    before = sent();
    assert.match((await act('update', { data: {} })).error.detail, /did not load the graphic that is there/);
    await take();
    await restart();
    before = sent();
    assert.equal((await act('next', { item: graphic })).error.code, 'not-found');
    assert.equal((await act('update', { data: {} })).error.code, 'not-found');
    assert.equal(sent(), before);
    const read = await place();
    assert.deepEqual([read.graphics.length, read.instance], [1, undefined]);
  }));

test("out stops this Bridge's instance or, after a restart, the graphic it is given, and never another", () =>
  withBridge(async ({ server, target, act, take, restart }) => {
    const step = () => server.instances[0].step;
    await take();
    await restart();
    assert.equal((await act('out')).error.code, 'refused');
    assert.equal((await act('out', { item: strap })).ok, true);
    assert.equal(step(), 0, 'another graphic is left alone');
    assert.equal((await act('out', { item: graphic })).ok, true);
    assert.equal(step(), -1);

    // Held, and replaced by another controller: that one stays on air.
    await take();
    await createOgrafAdapter().act(target, { verb: 'take', item: strap, slot });
    assert.match((await act('out', { item: graphic })).raw, /nothing to stop/);
    assert.equal(step(), 0);
  }));

test('a press meant for another take than the one held sends nothing, and out still works after a restart', () =>
  withBridge(async ({ server, act, take, restart, place }) => {
    const first = await take();
    const second = await take();
    const before = server.requests.length;
    for (const [verb, extra] of [['update', { data: {} }], ['next', { item: graphic }], ['out', { item: graphic }]]) {
      assert.equal((await act(verb, { ...extra, expectedInstance: first.instance })).error.code, 'not-found');
    }
    assert.equal(server.requests.length, before);
    assert.equal((await place()).instance, second.instance);
    assert.equal((await act('update', { data: { f0: 'B' }, expectedInstance: second.instance })).ok, true);
    await restart();
    assert.equal((await act('update', { data: {}, expectedInstance: second.instance })).error.code, 'not-found');
    assert.equal((await act('out', { item: graphic, expectedInstance: second.instance })).ok, true);
    assert.equal(server.instances[0].step, -1);
    assert.equal((await act('out', { item: graphic, expectedInstance: 3 })).error.code, 'usage');
    assert.equal((await act('clear', { expectedInstance: 'x' })).error.code, 'usage');
  }));

test('out reaches the graphic when the place cannot be read, held or not', () =>
  withBridge(async ({ server, act, take, restart }) => {
    await take();
    server.fault('target', { status: 500, body: {} });
    assert.equal((await act('out', { item: graphic })).ok, true);
    assert.equal(server.instances[0].step, -1);
    assert.equal((await act('update', { data: {} })).error.code, 'refused', 'an update waits for an answer');

    server.clearFaults();
    await take();
    await restart();
    server.fault('target', { status: 500, body: {} });
    assert.equal((await act('out', { item: strap })).ok, true);
    assert.equal(server.instances.length, 1, 'only the graphic it names is removed');
    assert.equal((await act('out', { item: graphic })).ok, true);
    assert.equal(server.instances.length, 0);

    // The same when the server does not say which graphic it holds.
    server.clearFaults();
    await take();
    await restart();
    server.fault('target', { status: 200, body: { graphicInstances: [{ graphicInstanceId: 'gi-1' }] } });
    assert.equal((await act('out', { item: graphic })).ok, true);
    assert.equal(server.instances.length, 0);
  }));

test('a renderer that sleeps does not hide that another is gone', async () => {
  const renderers = ['asleep', 'closed'].map((id) => ({ id, name: id, targets: [{ renderTarget: { layerId: '1' }, name: 'Layer 1' }] }));
  await withBridge(async ({ server, call, take }) => {
    const [asleep, closed] = renderers.map(({ id }) => ({ ...slot, rendererId: id }));
    const { instance } = await take(graphic, { slot: asleep });
    await take(graphic, { slot: closed });
    renderers.pop();
    server.fault('target', { hangFor: 'asleep' });
    const { places } = await call('/state', { slots: [asleep, closed] });
    assert.deepEqual(places.map((p) => [p.read, p.instance]), [[false, instance], [true, undefined]]);
  }, { renderers });
});

test('a take is in the reading whether or not its place was asked for, under any spelling of the address', () =>
  withBridge(async ({ server, target, call, act, take }) => {
    const { instance } = await take();
    const elsewhere = { ...slot, renderTarget: { layerId: '2' } };
    const { places } = await call('/state', { slots: [elsewhere, elsewhere], target: { ...target, baseUrl: `${server.url}/ograf/v1/` } });
    assert.deepEqual(places.map((p) => [p.slot, p.instance]), [[elsewhere, undefined], [slot, instance]]);
    assert.equal((await call('/state', { slots: [] })).places.length, 1);
    await act('clear');
    assert.deepEqual((await call('/state', { slots: [] })).places, []);
    assert.equal((await call('/state', { slots: Array(51).fill(slot) })).error.code, 'usage');
    assert.equal((await call('/state', { slots: [{ adapter: 'casparcg', channel: 1, layer: 1 }] })).error.code, 'usage');
    assert.equal((await call('/state', {})).error.code, 'usage');
  }));

test('a renderer that is gone is an answer; silence, a server error and a wrong address are not', () =>
  withBridge(async ({ server, target, call, take, place }) => {
    const { instance } = await take();
    server.fault('target', 'hang');
    const silent = await place();
    assert.deepEqual([silent.read, silent.graphics, silent.error.code, silent.instance], [false, undefined, 'unreachable', instance]);
    server.fault('target', { status: 500, body: {} });
    assert.deepEqual([(await place()).read, (await place()).instance], [false, instance]);
    // Everything is a 404 at an address that is not the API's, the server itself included.
    const wrong = await call('/state', { slots: [slot], target: { ...target, baseUrl: `${server.url}/other` } });
    assert.equal(wrong.places[0].read, false);
    assert.match(wrong.places[0].error.detail, /no OGraf Server API/);
    server.clearFaults();
    assert.equal((await place()).instance, instance);

    // One place that is gone leaves the others as they are.
    const gone = { ...slot, rendererId: 'closed' };
    const { places } = await call('/state', { slots: [gone, slot] });
    assert.deepEqual(places.map((p) => [p.read, p.graphics.length, p.instance]), [[true, 0, undefined], [true, 1, instance]]);
    server.fault('target', { status: 404, body: { error: 'Renderer not found' } });
    assert.deepEqual([(await place()).read, (await place()).instance], [true, undefined]);
  }));

test('a take to a renderer that is not connected says so, and nothing was sent', () =>
  withBridge(async ({ server, act }) => {
    server.fault('clear', { status: 404, body: { error: 'Renderer not found' } });
    const { error } = await act('take', { item: graphic, data: {} });
    assert.equal(error.code, 'not-found');
    assert.equal(error.cleared, undefined);
    assert.match(error.detail, /not connected .* nothing was sent/);
  }));

test('a renderer that lost its connection for a moment comes back with the take still known', () =>
  withBridge(async ({ server, call, act, take, place }) => {
    const { instance } = await take();
    server.fault('target', { status: 404, body: { error: 'Renderer not found' } });
    assert.deepEqual((await place()).graphics, []);
    // Also when no page asked for the place.
    assert.deepEqual((await call('/state', { slots: [] })).places.map((p) => p.graphics), [[]]);
    const before = server.requests.filter((r) => r.method === 'POST').length;
    for (const [verb, extra] of [['out', { item: graphic }], ['update', { data: {} }], ['next', { item: graphic }]]) {
      const { error } = await act(verb, extra);
      assert.equal(error.code, 'not-found');
      assert.match(error.detail, /not connected .* nothing was sent/);
    }
    assert.equal(server.requests.filter((r) => r.method === 'POST').length, before);
    server.clearFaults();
    const back = await place();
    assert.deepEqual([back.instance, back.cueId, back.step], [instance, 'cue-1', 0]);
    assert.equal((await act('update', { data: { f0: 'B' } })).ok, true);
    assert.equal((await act('out', { item: graphic })).ok, true);
    assert.equal(server.instances[0].step, -1);
  }));

test('a stepped graphic says its step, ends past the last one, and next never puts it back on air', () =>
  withBridge(async ({ server, act, take, place }) => {
    assert.equal((await take()).step, 0);
    const second = await act('next', { item: graphic });
    assert.deepEqual([second.step, second.ended], [1, undefined]);
    assert.deepEqual([(await place()).step, (await place()).generation], [1, second.generation]);
    const past = await act('next', { item: graphic });
    assert.deepEqual([past.ok, past.step, past.ended], [true, undefined, true]);
    assert.equal((await place()).ended, true);
    const plays = () => server.requests.filter((r) => r.path.endsWith('/playAction')).length;
    const before = plays();
    assert.equal((await act('next', { item: graphic })).error.code, 'refused');
    await take();
    await act('out', { item: graphic });
    assert.equal((await act('next', { item: graphic })).error.code, 'refused');
    assert.equal(plays(), before + 1, 'only the take played');
  }, stepped(2)));

test('a missing or impossible step number ends nothing but the last press of a fixed count', async () => {
  const answer = (currentStep) => ({ status: 200, body: { graphicInstanceId: 'gi-1', statusCode: 200, ...(currentStep === undefined ? {} : { currentStep }) } });
  /** What a take and then each next say, on a server that always names this step. */
  const walk = async (stepCount, currentStep, presses) => {
    const said = [];
    await withBridge(async ({ server, act, take }) => {
      server.fault('playAction', answer(currentStep));
      for (let i = 0; i <= presses; i++) {
        const r = i ? await act('next', { item: graphic }) : await take();
        said.push(r.ended ? 'ended' : r.step ?? 'unknown');
      }
    }, stepped(stepCount));
    return said;
  };
  assert.deepEqual(await walk(3, undefined, 3), ['unknown', 'unknown', 'unknown', 'ended']);
  assert.deepEqual(await walk(3, null, 1), ['unknown', 'unknown']);
  // No stepCount is one step; below zero the graphic decides, and never ends by counting.
  assert.deepEqual(await walk(undefined, undefined, 1), ['unknown', 'ended']);
  assert.deepEqual(await walk(-1, undefined, 2), ['unknown', 'unknown', 'unknown']);
  // ograf-server answers 1 for a graphic that returned nothing. A first step is 0, so that is no step.
  assert.deepEqual(await walk(1, 1, 1), ['unknown', 'ended']);
  assert.deepEqual(await walk(3, 1, 3), ['unknown', 'unknown', 'unknown', 'ended']);
  // A manifest that cannot be read says nothing about how many steps there are.
  await withBridge(async ({ server, act, take }) => {
    server.fault('graphic', { status: 200, body: {} });
    server.fault('playAction', answer(undefined));
    await take();
    assert.equal((await act('next', { item: graphic })).ended, undefined);
  });
  // A Next with no clear answer may have acted, so nothing is counted from there.
  await withBridge(async ({ server, act, take }) => {
    server.fault('playAction', answer(undefined));
    await take();
    server.fault('playAction', 'drop');
    await act('next', { item: graphic });
    server.fault('playAction', answer(undefined));
    for (let i = 0; i < 3; i++) assert.equal((await act('next', { item: graphic })).ended, undefined);
  }, stepped(3));
  // After a first play with no answer, a made-up step 1 cannot be told from a real one.
  await withBridge(async ({ server, act, take }) => {
    server.fault('playAction', 'drop');
    await take();
    server.fault('playAction', answer(1));
    assert.equal((await act('next', { item: graphic })).step, undefined);
  }, stepped(2));
});

test('a failed take says what it left: nothing changed, an empty place, or a loaded graphic', () =>
  withBridge(async ({ server, act, take, place }) => {
    const first = await take();
    const left = ({ error }) => [error.code, error.cleared, error.loaded];

    // Refused before the clear, or at it: the graphic on air is still this Bridge's.
    const missing = await take({ kind: 'template', name: 'nope' });
    assert.deepEqual(left(missing), ['not-found', undefined, undefined]);
    assert.ok(missing.generation > first.generation && missing.session, 'a failed press says its generation');
    server.fault('clear', { status: 400, body: {} });
    assert.deepEqual(left(await take(strap)), ['refused', undefined, undefined]);
    for (const fault of [{ status: 500, body: {} }, 'drop']) {
      server.fault('clear', fault);
      assert.deepEqual(left(await take(strap)), ['uncertain', undefined, undefined]);
    }
    assert.equal((await place()).instance, first.instance);

    // Failed at the load: the place is empty.
    server.clearFaults();
    server.fault('load', { status: 550, body: { title: 'GraphicError' } });
    assert.deepEqual(left(await take(strap)), ['refused', true, undefined]);
    assert.deepEqual([(await place()).graphics, (await place()).instance], [[], undefined]);

    // Loaded, and not known to be on air: the reading says so, and out still reaches it.
    server.clearFaults();
    for (const [fault, code] of [[{ status: 550, body: {} }, 'refused'], ['drop', 'uncertain']]) {
      server.fault('playAction', fault);
      const unplayed = await take(strap);
      assert.deepEqual(left(unplayed), [code, true, true]);
      const read = await place();
      assert.deepEqual([read.instance, read.graphic, read.unconfirmed], [unplayed.instance, 'house-strap', true]);
    }
    server.clearFaults();
    assert.equal((await act('out', { item: strap })).ok, true);
    const off = await place();
    assert.deepEqual([off.stopped, off.unconfirmed], [true, undefined]);
  }));

test('an out or a next with no clear answer leaves the graphic unconfirmed until one is accepted', () =>
  withBridge(async ({ server, act, take, place }) => {
    await take();
    server.fault('playAction', 'drop');
    assert.equal((await act('next', { item: graphic })).error.code, 'uncertain');
    assert.deepEqual([(await place()).unconfirmed, (await place()).step], [true, undefined]);
    server.clearFaults();
    assert.equal((await act('next', { item: graphic })).step, 1);
    assert.equal((await place()).unconfirmed, undefined);
    // ograf-server answers 500 when the renderer's connection closes in the middle of a command.
    for (const fault of ['drop', { status: 500, body: {} }]) {
      server.clearFaults();
      await take();
      server.fault('stopAction', fault);
      assert.equal((await act('out', { item: graphic })).error.code, 'uncertain');
      assert.deepEqual([(await place()).unconfirmed, (await place()).stopped], [true, undefined]);
      // It may be off air already, and Next would put it back on.
      assert.equal((await act('next', { item: graphic })).error.code, 'refused');
    }
    // A graphic that refuses to stop is still on air, and nothing about it is in doubt.
    await act('clear');
    server.clearFaults();
    await take();
    server.fault('stopAction', { status: 550, body: {} });
    assert.equal((await act('out', { item: graphic })).error.code, 'refused');
    assert.equal((await place()).unconfirmed, undefined);
  }, stepped(5)));

test('a place is the same whatever order its keys come in', async () => {
  const place = (renderTarget) => ({ ...slot, renderTarget });
  await withBridge(async ({ call, act, take }) => {
    const { instance } = await take(graphic, { slot: place({ bank: 1, layer: 2 }) });
    const { places } = await call('/state', { slots: [place({ layer: 2, bank: 1 })] });
    assert.deepEqual(places.map((p) => p.instance), [instance]);
    assert.equal((await act('update', { slot: place({ layer: 2, bank: 1 }), data: { f0: 'B' } })).ok, true);
    // A number and a text are two different places.
    const other = await call('/state', { slots: [place({ layer: '2', bank: 1 })] });
    assert.deepEqual(other.places.map((p) => p.instance), [undefined, instance]);
  }, { renderers: [{ id: 'renderer-0', name: 'A', targets: [{ renderTarget: { bank: 1, layer: 2 }, name: 'Bank 1' }] }] });
});

test('a reading that began before a press never overrules it, and presses on one place wait their turn', () =>
  withBridge(async ({ server, act, take, place }) => {
    server.fault('target', { delayMs: 150 });
    const early = place();
    await new Promise((resolve) => setTimeout(resolve, 40));
    const taken = await take();
    // What the early reading finds: nothing there.
    server.reload();
    const late = await early;
    assert.deepEqual([late.graphics, late.instance], [[], undefined]);
    assert.ok(late.generation < taken.generation);
    server.fault('target', { status: 500, body: {} });
    assert.equal((await place()).instance, taken.instance, 'the early reading forgot nothing');
    server.clearFaults();

    server.fault('load', { delayMs: 100 });
    const [retake, clear] = await Promise.all([take(), new Promise((resolve) => setTimeout(resolve, 20)).then(() => act('clear'))]);
    assert.deepEqual([retake.ok, clear.ok, server.instances.length], [true, true, 0]);
  }));

test('a renderer in the list says whether it answered', () =>
  withBridge(async ({ server, call }) => {
    assert.equal((await call('/list', { kind: 'template' })).renderers[0].answered, true);
    server.fault('renderer', { status: 500, body: {} });
    const [silent] = (await call('/list', { kind: 'template' })).renderers;
    assert.deepEqual([silent.id, silent.answered, silent.targets], ['renderer-0', false, undefined]);
  }));
