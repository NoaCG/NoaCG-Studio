// guards: src/control/bridgeWindow.ts, src/control/localNetwork.ts, src/control/playoutLink.ts, cli/src/playout/pageWindow.ts
// Safari's small window to NoaCG Bridge (issue #5250): both halves as they are, over a stand-in for the
// browser. What it lets in, what it sends, and that no action is late, sent twice or said wrongly.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { after } from 'node:test';
import vm from 'node:vm';
import './lib/tsResolve.mjs';

const { windowPage } = await import('../cli/src/playout/pageWindow.ts');
const link = await import('../src/control/playoutLink.ts');
const { createBridgeWindow, bridgeWindowAt, bridgeWindowMissing, WindowNotSent, WindowSilent } = await import('../src/control/bridgeWindow.ts');

const PAGE = 'https://noacg.studio';
const SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Safari/605.1.15';
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const script = windowPage([PAGE]).match(/<script>([^]*)<\/script>/i)[1];
const open = new Set();
after(() => { for (const pane of open) pane.end(); });

/** One small window: the Bridge's own script, with `page` as its opener. */
function pane(page, { origins = [PAGE], bridge, origin, alone = false }) {
  const listeners = [];
  const leaving = [];
  const ports = [];
  const said = { textContent: '' };
  const state = { frozen: false, held: [], elsewhere: false, tick: () => {}, asked: [], said, talked: 0, alone };
  const handle = {
    closed: false,
    close: () => { handle.closed = true; state.end(); },
    // As a browser: only a window that shows the address named hears it.
    postMessage: (data, target, transfer = []) => {
      if (handle.closed || (target !== '*' && (state.elsewhere || target !== origin))) return;
      if (state.elsewhere) return void (state.leaked = true);
      state.hear(data, page.origin, opener, transfer);
    },
  };
  const opener = {
    closed: false,
    postMessage: (data, target) => {
      if (target !== page.origin || handle.closed) return;
      queueMicrotask(() => page.hear({ data: structuredClone(data), origin, source: handle, ports: [] }));
    },
  };
  /** A port as the window has it: a frozen window hears nothing until it wakes. */
  const held = (real) => {
    ports.push(real);
    return {
      postMessage: (...a) => real.postMessage(...a),
      close: () => real.close(),
      set onmessage(run) { real.onmessage = (m) => { state.talked += 1; if (state.frozen) state.held.push(() => run(m)); else run(m); }; },
    };
  };
  const context = {
    document: { body: { dataset: { origins: JSON.stringify(origins) } }, getElementById: () => said },
    addEventListener: (type, run) => (type === 'message' ? listeners : leaving).push(run),
    Worker: class { set onmessage(run) { state.tick = run; } },
    Blob: class {}, URL: Object.assign(function (u) { return new URL(u); }, { createObjectURL: () => 'blob:' }),
    fetch: (route, init) => { state.asked.push({ route, ...init }); return bridge(route, init); },
    AbortController, Date, JSON, Map, String, Promise,
  };
  context.window = { get opener() { return state.alone ? null : opener; }, close: () => handle.close() };
  state.opener = opener;
  state.handle = handle;
  state.hear = (data, from, source, transfer = []) => {
    for (const run of listeners) run({ data, origin: from, source, ports: transfer.map(held) });
  };
  state.wake = () => { state.frozen = false; for (const run of state.held.splice(0)) run(); };
  // Closed too: the page looks at an open window twice a second, which would keep the process alive.
  state.end = () => { for (const port of ports) port.close(); clearInterval(clock); handle.closed = true; open.delete(state); };
  const clock = setInterval(() => state.frozen || handle.closed || state.elsewhere || state.tick(), 100);
  /** As a browser: the page goes away, its running requests fail, and then the rest of it goes. */
  state.reload = async (cancel = () => {}) => {
    state.tick = () => {};
    for (const run of leaving.splice(0)) run();
    cancel();
    await wait(5);
    for (const port of ports.splice(0)) port.close();
    listeners.length = 0;
    vm.runInNewContext(script, { ...context });
  };
  vm.runInNewContext(script, context);
  open.add(state);
  return state;
}

const answer = (body, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }));
const HEALTH = { ok: true, agent: 'noacg-bridge', v: 2, version: '0.21.0', adapters: ['casparcg', 'obs', 'ograf'], features: ['osc', 'http', 'midi', 'companion', 'obs-scenes', 'ograf-cues', 'state', 'window', 'pair-link'] };

/** A Safari page on noacg.studio and one Bridge, each test at a port of its own. */
let port = 9000;
function safari(t, { blocked = false, noWindow = false, agent = SAFARI } = {}) {
  const at = `http://127.0.0.1:${(port += 1)}`;
  const hearers = [];
  const page = { origin: PAGE, hear: (event) => { for (const run of hearers) run(event); } };
  const routes = { '/health': () => answer(HEALTH) };
  const kept = new Map();
  const s = {
    at, page, routes, panes: [], direct: [], blocked,
    bridge: (route, init) => (routes[route] ?? (() => answer({ ok: false, error: { hop: 'agent', code: 'usage', detail: 'no' } }, 404)))(init),
    settings: { ...link.PLAYOUT_DEFAULTS, agentUrl: at, agentToken: 'tok' },
    get pane() { return s.panes.at(-1); },
    acts: () => s.panes.flatMap((p) => p.asked).filter((a) => a.route !== '/health'),
  };
  const stub = (name, value) => {
    const prior = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
    t.after(() => (prior ? Object.defineProperty(globalThis, name, prior) : delete globalThis[name]));
  };
  stub('window', {
    location: { origin: PAGE, host: 'noacg.studio', protocol: 'https:' },
    addEventListener: (_, run) => hearers.push(run),
    open: () => {
      if (s.blocked) return null;
      if (noWindow) { const dead = { closed: false, close: () => { dead.closed = true; }, postMessage: () => {} }; s.dead = dead; return dead; }
      s.panes.push(pane(page, { bridge: s.bridge, origin: at }));
      return s.pane.handle;
    },
  });
  stub('navigator', { userAgent: agent, permissions: { query: () => Promise.reject(new TypeError('not a name')) } });
  stub('sessionStorage', { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k) });
  stub('fetch', (url, init) => { s.direct.push(url); return s.bridge(new URL(url).pathname, init); });
  t.after(() => { for (const p of s.panes) p.end(); });
  s.window = bridgeWindowAt(at);
  return s;
}
const never = () => new Promise(() => {});

// ── Who the window answers ────────────────────────────────────────────────────────────────────

test('the window answers only its opener, and only on an origin the Bridge was started for', async () => {
  const bridge = () => answer(HEALTH);
  const ask = async (p, from, source, talk = { noacg: 'bridge-window', v: 1 }) => {
    const channel = new MessageChannel();
    const heard = [];
    channel.port1.onmessage = (m) => heard.push(m.data);
    p.hear(talk, from, source ?? p.opener, [channel.port2]);
    channel.port1.postMessage({ id: 'a', route: '/act', body: '{}', auth: 'Bearer tok', by: Date.now() + 1000 });
    await wait(30);
    channel.port1.close();
    return heard;
  };
  const page = { origin: PAGE, hear: () => {} };
  for (const from of ['https://evil.example', 'https://noacg.studio.evil.example', 'http://noacg.studio', 'null', 'http://localhost:5173']) {
    const p = pane(page, { bridge, origin: 'http://127.0.0.1:8899' });
    assert.deepEqual(await ask(p, from), [], from);
    assert.deepEqual(p.asked, [], from);
  }
  const p = pane(page, { bridge, origin: 'http://127.0.0.1:8899' });
  assert.deepEqual(await ask(p, PAGE, { frame: 'inside the page' }), []);
  assert.deepEqual(await ask(p, PAGE, undefined, { noacg: 'something else' }), []);
  assert.deepEqual(await ask(p, PAGE, undefined, { noacg: 'bridge-window', v: 2 }), [{ other: 1 }]);
  assert.deepEqual(p.asked, []);
  assert.deepEqual((await ask(p, PAGE)).map((m) => m.ready ?? m.started ?? m.status), [true, true, 200]);
});

test('opened by nobody, the window says so and does nothing', async () => {
  const p = pane({ origin: PAGE, hear: () => {} }, { bridge: never, origin: 'http://127.0.0.1:8899', alone: true });
  assert.match(p.said.textContent, /You can close it/);
  p.hear({ noacg: 'bridge-window', v: 1 }, PAGE, null, [new MessageChannel().port2]);
  assert.equal(p.talked, 0);
});

test('the greeting goes to the allowed origins alone, and a window with no page says so', async () => {
  const told = [];
  const page = { origin: 'https://evil.example', hear: (e) => told.push(e) };
  pane(page, { bridge: never, origin: 'http://127.0.0.1:8899' });
  await wait(250);
  assert.deepEqual(told, []);
});

test('the window sends to plain routes of its own Bridge, with the page it sends for and nothing the page adds', async (t) => {
  const s = safari(t);
  await s.window.open();
  const channel = new MessageChannel();
  const heard = [];
  channel.port1.onmessage = (m) => heard.push(m.data);
  s.pane.hear({ noacg: 'bridge-window', v: 1 }, PAGE, s.pane.opener, [channel.port2]);
  const by = Date.now() + 1000;
  const wrong = [
    { route: 'http://192.168.0.5/act', body: '{}' }, { route: '//evil.example/act', body: '{}' }, { route: '/../act', body: '{}' }, { route: '/act?x=1', body: '{}' },
    { route: '/act' }, { route: '/health', body: '{}' }, { route: 7, body: '{}' },
  ];
  wrong.forEach((ask, i) => channel.port1.postMessage({ id: i, by, ...ask }));
  channel.port1.postMessage({ id: 'late', route: '/act', body: '{}', by: Date.now() - 1 });
  channel.port1.postMessage({ id: 'no time', route: '/act', body: '{}' });
  channel.port1.postMessage({ id: 'good', route: '/act', body: '{}', auth: 'Bearer tok', by, headers: { 'x-more': '1' }, method: 'DELETE' });
  await wait(40);
  channel.port1.close();
  assert.equal(heard.filter((m) => m.unsent).length, wrong.length + 2);
  assert.equal(s.pane.asked.length, 1);
  const [{ route, method, headers, credentials, redirect }] = s.pane.asked;
  assert.deepEqual({ route, method, headers: { ...headers }, credentials, redirect }, {
    route: '/act', method: 'POST', credentials: 'omit', redirect: 'error',
    headers: { 'x-noacg-page': PAGE, 'content-type': 'application/json', authorization: 'Bearer tok' },
  });
});

test('the page takes a greeting only from its Bridge\'s own address, and no other window while it has one', async (t) => {
  const s = safari(t);
  const other = pane(s.page, { bridge: s.bridge, origin: 'http://127.0.0.1:1234' });
  await wait(250);
  assert.equal(s.window.state(), 'none');
  other.end();
  assert.equal(await s.window.open(), 'ready');
  const second = pane(s.page, { bridge: s.bridge, origin: s.at });
  await wait(250);
  await s.window.request(`${s.at}/health`, { method: 'GET', headers: {} });
  assert.equal(second.asked.length, 0);
  assert.equal(s.pane.asked.length, 1);
  assert.equal(second.handle.closed, true, 'one of ours from before a reload is not left behind');
  assert.equal(s.pane.handle.closed, false);
  second.end();
});

test('the window closes itself once its page is gone, and never for a page that is only silent', async (t) => {
  const s = safari(t);
  await s.window.open();
  await wait(500);
  assert.equal(s.pane.handle.closed, false);
  s.pane.opener.closed = true;
  await wait(150);
  assert.equal(s.pane.handle.closed, false, 'not at the first sign');
  await wait(400);
  assert.equal(s.pane.handle.closed, true);
});

// ── The page and the window ───────────────────────────────────────────────────────────────────

test('only a public https page in Safari uses it: every other page asks as it always did', async (t) => {
  for (const agent of ['Mozilla/5.0 (Macintosh) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0 Safari/537.36', 'Mozilla/5.0 (Macintosh; rv:153.0) Gecko/20100101 Firefox/153.0']) {
    const s = safari(t, { agent });
    assert.equal(await link.reachBridge(s.at), null);
    assert.deepEqual(s.direct, [`${s.at}/health`]);
    assert.equal(bridgeWindowMissing(s.at), false);
  }
  const s = safari(t);
  window.location = { origin: 'http://localhost:5173', host: 'localhost:5173', protocol: 'http:' };
  assert.equal(await link.reachBridge(s.at), null);
  assert.equal(s.direct.length, 1);
});

test('blocked, silent and working: what a press comes to', async (t) => {
  const s = safari(t, { blocked: true });
  assert.equal(await s.window.open(), 'blocked');
  assert.match((await link.reachBridge(s.at)).detail, /small NoaCG Bridge window/);
  s.blocked = false;
  assert.equal(await s.window.open(), 'ready');
  assert.equal(await link.reachBridge(s.at), null);
  assert.deepEqual(s.direct, [], 'nothing past the window');

  const old = safari(t, { noWindow: true });
  assert.equal(await old.window.open(), 'silent');
  assert.equal(old.dead.closed, true, 'a window that is of no use is closed');
});

test('a Bridge that is stopped is said as that, and answers again through the same window', async (t) => {
  const s = safari(t);
  await s.window.open();
  s.routes['/health'] = () => Promise.reject(new TypeError('Load failed'));
  const stopped = await link.reachBridge(s.at);
  assert.equal(stopped.state, 'bridge');
  assert.match(stopped.detail, /Start NoaCG Bridge/);
  s.routes['/health'] = () => answer(HEALTH);
  assert.equal(await link.reachBridge(s.at), null);
});

test('a page that was reloaded finds its window by itself, and never hears an answer to the page before', async (t) => {
  const s = safari(t);
  await s.window.open();
  let late;
  s.routes['/act'] = () => new Promise((resolve) => { late = resolve; });
  const before = s.window.request(`${s.at}/act`, { method: 'POST', headers: {}, body: '{}' }).then(() => 'answered', (e) => e.constructor);
  await wait(20);
  // The page after the reload: a new half over the same window.
  const hearers = [];
  s.page.hear = (event) => { for (const run of hearers) run(event); };
  const next = createBridgeWindow(s.at, { open: () => null, listen: (run) => hearers.push(run), remembered: () => true, remember: () => {} });
  assert.equal(next.state(), 'connecting');
  s.routes['/health'] = () => answer(HEALTH);
  const health = await next.request(`${s.at}/health`, { method: 'GET', headers: {} });
  assert.equal(health.status, 200);
  assert.equal(next.state(), 'ready');
  assert.equal(s.pane.asked.find((a) => a.route === '/act').signal.aborted, true, 'the old page\'s request is given up');
  late(new Response('{"ok":true}'));
  await wait(30);
  s.window.open(); // lets the old half go, so its promise settles
  assert.equal(await before, WindowSilent);
});

test('a window that was reloaded is joined again, and what it held is unknown', async (t) => {
  const s = safari(t);
  await s.window.open();
  await link.reachBridge(s.at);
  s.routes['/act'] = never;
  const held = link.act(s.settings, act);
  await wait(600);
  await s.pane.reload();
  assert.ok(uncertain(await held));
  s.routes['/act'] = () => answer({ ok: true });
  assert.equal(s.window.state(), 'ready');
  assert.equal((await link.act(s.settings, act)).state, 'ok');
  assert.equal(s.acts().length, 2);
});

// ── Actions: never late, never twice, never said wrongly ──────────────────────────────────────

const act = { verb: 'take', slot: { adapter: 'casparcg', channel: 1, layer: 10 }, item: { kind: 'media', name: 'A' } };
const obsAct = { verb: 'take', slot: { adapter: 'obs', scene: 'S', source: 'X' }, item: { kind: 'template', name: 'G' } };
const ografAct = { verb: 'take', slot: { adapter: 'ograf', rendererId: 'r', renderTarget: { layer: 1 } }, item: { kind: 'template', name: 'g' } };
/** Every caller of rule 17: how it sends, and how it says "may have happened" and "was not sent". */
const uncertain = (r) => r.uncertain === true;
const stayed = (r) => !r.uncertain && r.state === 'permission' && /^Not sent\.|small NoaCG Bridge window/.test(r.detail);
const cueUncertain = (r) => r.state === 'uncertain';
const cueStayed = (r) => r.state === 'no-bridge';
const callers = {
  'a CasparCG action': [(s) => link.act(s.settings, act), uncertain, stayed],
  'All out': [(s) => link.actAtOnce(s.settings, { verb: 'out', slot: act.slot }), uncertain, stayed],
  'the OBS output': [(s) => link.actObs(s.settings, obsAct.slot, 'take', 'https://x'), uncertain, stayed],
  'an OBS cue': [(s) => link.actObsCue(s.settings, obsAct, () => true), uncertain, stayed],
  'an OBS scene': [(s) => link.changeObsScene(s.settings, { sendId: '1', scene: 'S' }), cueUncertain, cueStayed],
  'an OGraf graphic': [(s) => link.actOgraf(s.settings, 'http://gfx:8080', ografAct), uncertain, stayed],
  OSC: [(s) => link.sendOsc(s.settings, { sendId: '1', host: 'desk', port: 1, address: '/a', args: [] }), cueUncertain, cueStayed],
  HTTP: [(s) => link.sendHttp(s.settings, { sendId: '1', method: 'GET', url: 'http://desk/' }), cueUncertain, cueStayed],
  MIDI: [(s) => link.sendMidi(s.settings, { sendId: '1', port: 'P', message: { type: 'note-on', channel: 1, data1: 1, data2: 1 } }), cueUncertain, cueStayed],
  Companion: [(s) => link.pressCompanion(s.settings, { sendId: '1', address: 'x:8000', page: 1, row: 0, column: 0, pageName: 'P' }), cueUncertain, cueStayed],
};
const ROUTES = ['/act', '/osc', '/http', '/midi', '/companion/press', '/obs/scene'];

for (const [name, [send, unknown, unsent]] of Object.entries(callers)) {
  test(`${name}: the window closed after it was handed over is "may have happened"`, async (t) => {
    const s = safari(t);
    await s.window.open();
    await link.reachBridge(s.at); // heard as current, as on a page in use
    for (const route of ROUTES) s.routes[route] = never;
    const sent = send(s);
    await wait(60);
    assert.equal(s.acts().length, 1);
    s.pane.handle.close();
    const said = await sent;
    assert.ok(unknown(said), JSON.stringify(said));
    assert.equal(s.acts().length, 1, 'never sent again');
  });

  test(`${name}: with the window closed before it, it was not sent, and says so at once`, async (t) => {
    const s = safari(t);
    await s.window.open();
    await link.reachBridge(s.at);
    s.pane.handle.close();
    const started = Date.now();
    const said = await send(s);
    assert.ok(unsent(said), JSON.stringify(said));
    assert.ok(Date.now() - started < 300);
    assert.equal(s.acts().length, 0);
  });
}

for (const name of ['a CasparCG action', 'All out', 'an OBS cue', 'an OGraf graphic', 'the OBS output']) {
  test(`${name}: failed under way in a window that then went is "may have happened", whatever /health says`, async (t) => {
    const s = safari(t);
    await s.window.open();
    await link.reachBridge(s.at);
    let fail;
    s.routes['/act'] = () => new Promise((_, reject) => { fail = reject; });
    const sent = callers[name][0](s);
    await wait(40);
    // The page hears of the failure, and finds no window when it asks what became of the Bridge.
    s.routes['/health'] = () => { s.pane.handle.close(); return never(); };
    fail(new TypeError('Load failed'));
    const said = await sent;
    assert.ok(uncertain(said), JSON.stringify(said));
    assert.equal(s.acts().length, 1);
  });
}

test('a Bridge that hangs behind a good window is what is named, as in any other browser', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const s = safari(t);
  const turns = async () => { for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setImmediate(resolve)); };
  const opened = s.window.open();
  await turns();
  assert.equal(await opened, 'ready');
  s.routes['/health'] = never;
  s.routes['/state'] = never;
  const health = link.reachBridge(s.at);
  const state = link.readState(s.settings, 1);
  await turns();
  t.mock.timers.tick(20_000);
  const said = await health;
  assert.equal(said.state, 'bridge');
  assert.match(said.detail, /^No answer from /);
  assert.equal(said.noWindow, undefined);
  assert.equal((await state).result.noWindow, undefined);
  assert.equal(s.window.state(), 'ready');
});

test('a window that is reloaded says nothing more of what was running in it', async (t) => {
  const s = safari(t);
  await s.window.open();
  let fail;
  s.routes['/act'] = () => new Promise((_, reject) => { fail = reject; });
  const held = assert.rejects(s.window.request(`${s.at}/act`, { method: 'POST', headers: {}, body: '{}' }), WindowSilent);
  await wait(600);
  await s.pane.reload(() => fail(new TypeError('Load failed')));
  await held;
});

test('a missing window is told apart from a Bridge or a server that does not answer', async (t) => {
  const s = safari(t);
  assert.equal((await link.reachBridge(s.at)).noWindow, true);
  await s.window.open();
  assert.equal(await link.reachBridge(s.at), null);
  s.routes['/health'] = () => Promise.reject(new TypeError('Load failed'));
  assert.equal((await link.reachBridge(s.at)).noWindow, undefined);
  s.routes['/health'] = () => answer(HEALTH);
  s.routes['/state'] = never;
  const asked = link.readState(s.settings, 1);
  await wait(30);
  s.pane.handle.close();
  assert.equal((await asked).result.noWindow, true);
});

test('a frozen window sends nothing once it wakes, and the page does not claim that it knew', async (t) => {
  const s = safari(t);
  await s.window.open();
  await link.reachBridge(s.at);
  s.routes['/act'] = () => answer({ ok: true });
  s.pane.frozen = true;
  const started = Date.now();
  const said = await link.act(s.settings, act);
  assert.ok(uncertain(said));
  assert.ok(Date.now() - started < 1700, 'not after the nine seconds an action has');
  await wait(Math.max(0, 3000 - (Date.now() - started)));
  s.pane.wake();
  await wait(100);
  assert.equal(s.acts().length, 0);
  // And the window, awake, is found again.
  await wait(200);
  assert.equal(s.window.state(), 'ready');
});

test('a window that wakes within the second sends what it holds, in the order it was asked', async (t) => {
  const s = safari(t);
  await s.window.open();
  await link.reachBridge(s.at);
  s.routes['/act'] = () => answer({ ok: true });
  s.pane.frozen = true;
  const take = link.act(s.settings, act);
  const out = link.act(s.settings, { verb: 'out', slot: act.slot });
  await wait(300);
  s.pane.wake();
  assert.deepEqual((await Promise.all([take, out])).map((r) => r.state), ['ok', 'ok']);
  assert.deepEqual(s.acts().map((a) => JSON.parse(a.body).action.verb), ['take', 'out']);
});

test('a request that started and then hears nothing is unknown when the page gives up, and the window gives up too', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const s = safari(t);
  const opening = s.window.open();
  const turn = () => new Promise((resolve) => setImmediate(resolve));
  for (let i = 0; i < 20; i += 1) await turn();
  assert.equal(await opening, 'ready');
  const reached = link.reachBridge(s.at);
  assert.equal(await reached, null);
  s.routes['/act'] = never;
  for (const send of [() => link.act(s.settings, act), () => link.actObsCue(s.settings, obsAct, () => true)]) {
    const sent = send();
    for (let i = 0; i < 20; i += 1) await turn();
    s.pane.asked.at(-1).signal.throwIfAborted();
    // The window itself is stuck from here on: no question after it is answered.
    s.pane.frozen = true;
    t.mock.timers.tick(9001);
    const said = await sent;
    assert.ok(uncertain(said), JSON.stringify(said));
    s.pane.wake();
    for (let i = 0; i < 20; i += 1) await turn();
    assert.equal(s.pane.asked.at(-1).signal.aborted, true);
  }
});

test('an answer that comes twice, or to nothing asked, changes nothing', async (t) => {
  const hearers = [];
  let far;
  const win = { closed: false, close: () => {}, postMessage: (_, __, [p]) => { far = p; p.onmessage = ({ data }) => {
    if (!data.id) return;
    p.postMessage({ id: 'someone else', status: 500, bytes: new ArrayBuffer(0) });
    p.postMessage({ id: data.id, started: true });
    p.postMessage({ id: data.id, status: 200, bytes: new TextEncoder().encode('one').buffer });
    p.postMessage({ id: data.id, status: 200, bytes: new TextEncoder().encode('two').buffer });
  }; p.postMessage({ ready: true }); } };
  const page = createBridgeWindow('http://127.0.0.1:8899', { open: () => win, listen: (run) => hearers.push(run), remembered: () => false, remember: () => {} });
  const opened = page.open();
  hearers[0]({ data: { noacg: 'bridge-window', v: 1 }, origin: 'http://127.0.0.1:8899', source: win, ports: [] });
  assert.equal(await opened, 'ready');
  t.after(() => { win.closed = true; far.close(); });
  const reply = await page.request('http://127.0.0.1:8899/act', { method: 'POST', headers: {}, body: '{}' });
  assert.equal(await reply.text(), 'one');
  await wait(20);
});

test('a window on another site hears nothing, and a press replaces it', async (t) => {
  const s = safari(t);
  await s.window.open();
  await link.reachBridge(s.at);
  const lost = s.pane;
  lost.elsewhere = true;
  lost.frozen = true;
  assert.ok(uncertain(await link.act(s.settings, act)));
  // The page asks for a channel once more, and only the Bridge's own address may hear that.
  s.page.hear({ data: { noacg: 'bridge-window', v: 1, page: true }, origin: s.at, source: lost.handle, ports: [] });
  assert.equal(lost.leaked, undefined);
  assert.equal(await s.window.open(), 'ready');
  assert.equal(lost.handle.closed, true);
  s.routes['/act'] = () => answer({ ok: true });
  assert.equal((await link.act(s.settings, act)).state, 'ok');
  assert.equal(s.panes.length, 2);
  assert.equal(s.acts().length, 1);
});

test('the page gives up while it waits for the window: not sent', async () => {
  const page = createBridgeWindow('http://127.0.0.1:8899', { open: () => null, listen: () => {}, remembered: () => true, remember: () => {} });
  const leave = new AbortController();
  const asked = page.request('http://127.0.0.1:8899/act', { method: 'POST', headers: {}, body: '{}', signal: leave.signal });
  leave.abort();
  await assert.rejects(asked, WindowNotSent);
});

test('the pairing link says that the Bridge has the window, and a page reads it', async (t) => {
  const s = safari(t);
  await s.window.open();
  s.routes['/pair-link'] = () => answer({ ok: true, code: 'a'.repeat(32) });
  const made = await link.pairingLinkForAnotherBrowser(s.settings);
  assert.match(made, /&window=1$/);
  assert.equal(link.parseBridgePair(new URL(made).searchParams).window, true);
  assert.equal(link.parseBridgePair(new URLSearchParams(`bridge=8899&code=${'a'.repeat(32)}`)).window, false);
  s.routes['/health'] = () => answer({ ...HEALTH, features: ['pair-link'] });
  assert.doesNotMatch(await link.pairingLinkForAnotherBrowser(s.settings), /window/);
});

test('nothing Studio serves or opens parts the window from its page', async (t) => {
  assert.doesNotMatch(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'), /cross-origin-opener-policy/i);
  const s = safari(t);
  const { open: through } = window;
  let how;
  window.open = (...args) => { how = args; return through(...args); };
  await s.window.open();
  assert.equal(how[0], `${s.at}/window`);
  assert.doesNotMatch(how[2], /noopener|noreferrer/);
});
