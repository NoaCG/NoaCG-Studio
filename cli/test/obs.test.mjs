// The OBS adapter against a fake obs-websocket 5 server (docs/work-specs/bridge-obs-adapter/spec.md,
// AC-1 at the adapter level, AC-3, the template half of AC-4, AC-5 and AC-6). A real OBS round is
// AC-7 and runs on a machine with OBS (docs/research/obs-bridge-proof/).

import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { createServer } from 'node:http';
import { createObsAdapter, graphicMarker, readPageHead } from '../dist/playout/adapters/obs.js';
import { obsConfigDirs, readObsSettings } from '../dist/playout/obsSettings.js';
import { startFakeObs } from './_fakeObs.mjs';

const PASSWORD = 'pw-that-must-never-leak';
const OUTPUT = 'https://noacg.studio/output?production=abc123';
const settingsFor = (port, extra = {}) => () => ({ found: true, settings: { file: 'config.json', enabled: true, port, authRequired: true, password: PASSWORD, ...extra } });
const FAST = { requestMs: 400, verbMs: 1500, listMs: 2000, pageMs: 200, reopenGapMs: 0 };
const slot = (source, scene = 'Scene') => ({ adapter: 'obs', scene, source });
const target = { adapter: 'obs' };
/** Requests that change what OBS shows or has; anything else the adapter sends is a read. */
const MUTATING = new Set(['CreateInput', 'SetInputSettings', 'CreateSceneItem', 'SetSceneItemEnabled', 'CallVendorRequest']);
const NEVER = /^(SetCurrentProgramScene|SetCurrentPreviewScene|TriggerStudioModeTransition|SetCurrentSceneTransition|SetCurrentSceneCollection|SetCurrentProfile|StartStream|StopStream|StartRecord|StopRecord|RemoveInput|RemoveScene|RemoveSceneItem|PressInputPropertiesButton)$/;

let lastObs = null;
async function withObs(options, run) {
  const obs = await startFakeObs({ password: PASSWORD, ...options });
  lastObs = obs;
  const adapter = createObsAdapter({ readSettings: settingsFor(obs.port), timings: { ...FAST, ...options.timings }, readPage: options.readPage, now: options.now });
  try {
    await run(obs, adapter);
  } finally {
    adapter.close();
    await obs.close();
  }
  for (const r of obs.requests) assert.doesNotMatch(r.type, NEVER, `the adapter never sends ${r.type}`);
}

/** The password, or an authentication string derived from it, anywhere in a reply. */
const leaks = (value, obs = lastObs) => {
  const text = JSON.stringify(value);
  return text.includes(PASSWORD) || (obs?.identifies ?? []).some((i) => i.authentication && text.includes(i.authentication));
};

// ── AC-1: settings ──────────────────────────────────────────────────────────────────────────

test('OBS settings are read from config.json, global.ini or nowhere, with obs-websocket defaults', async () => {
  const root = await mkdtemp(join(tmpdir(), 'noacg-obs-'));
  try {
    const json = join(root, 'a');
    await mkdir(join(json, 'plugin_config', 'obs-websocket'), { recursive: true });
    await writeFile(join(json, 'plugin_config', 'obs-websocket', 'config.json'), JSON.stringify({ server_enabled: true, server_port: 4460, auth_required: true, server_password: 'x' }));
    assert.deepEqual(readObsSettings([json]), { found: true, settings: { file: join(json, 'plugin_config', 'obs-websocket', 'config.json'), enabled: true, port: 4460, authRequired: true, password: 'x' } });

    const partial = join(root, 'b');
    await mkdir(join(partial, 'plugin_config', 'obs-websocket'), { recursive: true });
    await writeFile(join(partial, 'plugin_config', 'obs-websocket', 'config.json'), '{}');
    const p = readObsSettings([partial]);
    assert.equal(p.settings.enabled, false, 'server off by default');
    assert.equal(p.settings.port, 4455);
    assert.equal(p.settings.authRequired, true);

    const bad = join(root, 'c');
    await mkdir(join(bad, 'plugin_config', 'obs-websocket'), { recursive: true });
    await writeFile(join(bad, 'plugin_config', 'obs-websocket', 'config.json'), 'not json');
    assert.deepEqual(readObsSettings([bad]), { found: false, reason: 'unreadable' });

    const ini = join(root, 'd');
    await mkdir(ini, { recursive: true });
    await writeFile(join(ini, 'global.ini'), '[General]\r\nName=x\r\n[OBSWebSocket]\r\nServerEnabled=true\r\nServerPort=4470\r\nAuthRequired=true\r\nServerPassword=y\r\n[Other]\r\nA=b\r\n');
    const i = readObsSettings([ini]);
    assert.equal(i.settings.port, 4470);
    assert.equal(i.settings.enabled, true);
    assert.equal(i.settings.password, 'y');

    assert.deepEqual(readObsSettings([join(root, 'none')]), { found: false, reason: 'missing' });
    assert.equal(readObsSettings([bad, json]).settings?.port, 4460, 'a broken config does not hide a good one in the next folder');
    assert.deepEqual(readObsSettings([bad, join(root, 'none')]), { found: false, reason: 'unreadable' });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
  assert.deepEqual(obsConfigDirs('/portable/obs-studio'), ['/portable/obs-studio'], '--obs-config wins');
  assert.deepEqual(obsConfigDirs(undefined, { APPDATA: 'C:\\Users\\u\\AppData\\Roaming' }, 'win32', 'C:\\Users\\u'), [join('C:\\Users\\u\\AppData\\Roaming', 'obs-studio')]);
  assert.equal(obsConfigDirs(undefined, {}, 'linux', '/home/u').length, 2, 'Linux looks in the Flatpak too');
});

test('status connects with the password from the settings and never shows it', async () => {
  await withObs({ scenes: [{ name: 'Game', items: [] }, { name: 'BRB', items: [] }], program: 'Game', preview: 'BRB' }, async (obs, adapter) => {
    const r = await adapter.status(target);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.value.version, '32.2.1');
    assert.deepEqual(r.value.obs, { canvas: { width: 1920, height: 1080 }, programScene: 'Game', previewScene: 'BRB', scenes: ['Game', 'BRB'] });
    assert.equal(obs.identifies[0].eventSubscriptions, 3, 'General and Config only');
    assert.equal(typeof obs.identifies[0].authentication, 'string');
    assert.equal(leaks(r), false);
    assert.deepEqual(obs.requests.map((q) => q.type), ['GetVersion', 'GetVideoSettings', 'GetSceneList']);
  });
});

// ── AC-6: setup states, close codes, drops, the latch ───────────────────────────────────────

test('each setup state is named in its own sentence, and none carries the password', async () => {
  const closed = await startFakeObs();
  const port = closed.port;
  await closed.close();
  const off = createObsAdapter({ readSettings: settingsFor(port, { enabled: false }), timings: FAST });
  const notRunning = createObsAdapter({ readSettings: settingsFor(port), timings: FAST });
  const none = createObsAdapter({ readSettings: () => ({ found: false, reason: 'missing' }), timings: FAST });
  const states = [];
  for (const a of [off, notRunning]) states.push((await a.status(target)).error);
  states.push((await none.status({ adapter: 'obs', port })).error);
  assert.deepEqual(states.map((e) => e.setup), ['server-off', 'not-running', 'not-found']);
  assert.match(states[0].detail, /Tools > WebSocket Server Settings/);
  assert.match(states[1].detail, new RegExp(`port ${port}`));

  const obs = await startFakeObs({ password: 'another' });
  const wrong = createObsAdapter({ readSettings: settingsFor(obs.port), timings: FAST });
  const pw = await wrong.status(target);
  assert.equal(pw.error.setup, 'password');
  assert.equal(leaks(pw, obs), false);
  assert.equal(obs.identifies.length, 1);
  obs.closeOnIdentify(4010);
  const old = await createObsAdapter({ readSettings: settingsFor(obs.port), timings: FAST }).status(target);
  assert.equal(old.error.setup, 'old');
  obs.closeOnIdentify(null);
  obs.silenceHello();
  const notObs = await createObsAdapter({ readSettings: settingsFor(obs.port), timings: FAST }).status(target);
  assert.equal(notObs.error.setup, 'not-obs');
  for (const a of [off, notRunning, none, wrong]) a.close();
  await obs.close();
});

test('settings saying off do not stop a connect to a server that is listening', async () => {
  const obs = await startFakeObs({ password: PASSWORD });
  const adapter = createObsAdapter({ readSettings: settingsFor(obs.port, { enabled: false }), timings: FAST });
  assert.equal((await adapter.status(target)).ok, true);
  adapter.close();
  await obs.close();
});

test('a connection dropped mid-take answers uncertain, is not resent, and the next request reconnects', async () => {
  await withObs({ inputs: {}, scenes: [{ name: 'Scene', items: [] }] }, async (obs, adapter) => {
    obs.setHook((q) => (q.type === 'CreateInput' ? 'drop' : undefined));
    const r = await adapter.act(target, { verb: 'take', item: { kind: 'url', name: OUTPUT }, slot: slot('NoaCG abc') });
    assert.equal(r.ok, false);
    assert.equal(r.error.code, 'uncertain');
    assert.equal(obs.requests.filter((q) => q.type === 'CreateInput').length, 1, 'never resent');
    obs.setHook(null);
    const s = await adapter.status(target);
    assert.equal(s.ok, true);
    assert.equal(obs.connections, 2, 'the next request opened a new session');
    assert.equal(obs.requests.filter((q) => q.type === 'CreateInput').length, 1, 'a reconnect airs nothing');
  });
});

test('a read with no answer is unreachable, a change with no answer is uncertain', async () => {
  await withObs({ inputs: { 'NoaCG abc': { settings: { url: OUTPUT } } }, scenes: [{ name: 'Scene', items: [{ source: 'NoaCG abc', enabled: false }] }] }, async (obs, adapter) => {
    obs.setHook((q) => (q.type === 'GetSceneList' ? 'silence' : undefined));
    const read = await adapter.state(target, 'Scene');
    assert.equal(read.error.code, 'unreachable');
    obs.setHook((q) => (q.type === 'SetSceneItemEnabled' ? 'silence' : undefined));
    const change = await adapter.act(target, { verb: 'take', item: { kind: 'url', name: OUTPUT }, slot: slot('NoaCG abc') });
    assert.equal(change.error.code, 'uncertain');
    assert.equal(obs.requests.filter((q) => q.type === 'SetSceneItemEnabled').length, 1);
  });
});

test('after OBS disconnects the Bridge (4011) nothing reconnects until connect', async () => {
  await withObs({}, async (obs, adapter) => {
    assert.equal((await adapter.status(target)).ok, true);
    obs.kick();
    await sleep(100);
    const after = await adapter.status(target);
    assert.equal(after.error.setup, 'kicked');
    assert.equal((await adapter.state(target, 'Scene')).error.setup, 'kicked');
    assert.equal(obs.connections, 1, 'latched: no new connection');
    const back = await adapter.connect(target);
    assert.equal(back.ok, true);
    assert.equal(obs.connections, 2);
  });
});

test('ExitStarted ends the session; the next request opens a new one', async () => {
  await withObs({}, async (obs, adapter) => {
    await adapter.status(target);
    obs.exitStarted();
    await sleep(100);
    assert.equal(obs.openPeers, 0, 'the Bridge closed the session on ExitStarted');
    assert.equal((await adapter.status(target)).ok, true);
    obs.exit();
    await sleep(100);
    assert.equal(obs.openPeers, 0);
    assert.equal((await adapter.status(target)).ok, true);
    assert.equal(obs.connections, 3);
  });
});

test('a lost session is reopened at most once per gap, and close() discards an open still in flight', async () => {
  let clock = 0;
  await withObs({ now: () => clock, timings: { reopenGapMs: 1000 } }, async (obs, adapter) => {
    assert.equal((await adapter.status(target)).ok, true);
    obs.setHook((q) => (q.type === 'GetSceneList' ? 'drop' : undefined));
    assert.equal((await adapter.state(target, 'Scene')).error.code, 'unreachable');
    obs.setHook(null);
    clock += 500;
    assert.equal((await adapter.status(target)).error.code, 'unreachable', 'too soon after the last open');
    assert.equal(obs.connections, 1);
    clock += 600;
    assert.equal((await adapter.status(target)).ok, true);
    assert.equal(obs.connections, 2);
  });
  await withObs({}, async (obs, adapter) => {
    const pending = adapter.status(target);
    adapter.close();
    await pending;
    await sleep(100);
    assert.equal(obs.openPeers, 0, 'no session is left attached to a closed adapter');
  });
});

test('a scene collection switch (207) is refused and not retried', async () => {
  await withObs({}, async (obs, adapter) => {
    obs.setHook((q) => (q.type === 'GetSceneList' ? { code: 207, comment: 'busy' } : undefined));
    const r = await adapter.state(target, 'Scene');
    assert.equal(r.error.code, 'refused');
    assert.match(r.error.detail, /switching scene collections/);
    assert.equal(obs.requests.filter((q) => q.type === 'GetSceneList').length, 1);
  });
});

test('pause, resume, sequence, media and thumbnails are refused before anything is sent', async () => {
  await withObs({}, async (obs, adapter) => {
    for (const action of [
      { verb: 'pause', slot: slot('x') },
      { verb: 'resume', slot: slot('x') },
      { verb: 'sequence', slot: slot('x'), entries: [] },
      { verb: 'take', item: { kind: 'media', name: 'clip.mp4' }, slot: slot('x') },
    ]) {
      const r = await adapter.act(target, action);
      assert.equal(r.error.code, 'unsupported', action.verb);
    }
    assert.equal((await adapter.list(target, 'media')).error.code, 'unsupported');
    assert.equal((await adapter.act(target, { verb: 'take', slot: slot('x') })).error.code, 'usage', 'a take with no item');
    assert.equal((await adapter.act(target, { verb: 'take', item: { kind: 'url', name: '' }, slot: slot('x') })).error.code, 'usage');
    assert.equal(adapter.capabilities().thumbnails, false);
    assert.equal(obs.connections, 0, 'nothing reached OBS');
  });
});

test('one session serves repeated state reads', async () => {
  await withObs({}, async (obs, adapter) => {
    for (let i = 0; i < 5; i++) assert.equal((await adapter.state(target, 'Scene')).ok, true);
    assert.equal(obs.connections, 1);
  });
});

// ── AC-3: Put on air and Take off ───────────────────────────────────────────────────────────

test('Put on air creates the browser source at the canvas size, Take off hides it, and again shows it without reloading', async () => {
  await withObs({ scenes: [{ name: 'Game', items: [] }, { name: 'Scene', items: [] }], program: 'Game', preview: 'Game', video: { baseWidth: 2560, baseHeight: 1440 } }, async (obs, adapter) => {
    const take = { verb: 'take', item: { kind: 'url', name: OUTPUT }, slot: slot('NoaCG abc') };
    assert.equal((await adapter.act(target, take)).ok, true);
    const create = obs.requests.find((q) => q.type === 'CreateInput');
    assert.deepEqual(create.data, { sceneName: 'Scene', inputName: 'NoaCG abc', inputKind: 'browser_source', inputSettings: { url: OUTPUT, width: 2560, height: 1440, shutdown: false, restart_when_active: false }, sceneItemEnabled: true });

    assert.equal((await adapter.act(target, { verb: 'out', slot: slot('NoaCG abc') })).ok, true);
    assert.equal(obs.scenes[1].items[0].enabled, false);

    obs.requests.length = 0;
    assert.equal((await adapter.act(target, take)).ok, true);
    assert.deepEqual(obs.requests.map((q) => q.type), ['GetSceneList', 'GetVideoSettings', 'GetInputSettings', 'GetSceneItemId', 'SetSceneItemEnabled'], 'same URL: no SetInputSettings, so no reload');
    assert.equal(obs.scenes[1].items[0].enabled, true);

    obs.requests.length = 0;
    const other = 'https://noacg.studio/output?production=def456';
    assert.equal((await adapter.act(target, { ...take, item: { kind: 'url', name: other } })).ok, true);
    assert.deepEqual(obs.requests.find((q) => q.type === 'SetInputSettings').data, { inputName: 'NoaCG abc', inputSettings: { is_local_file: false, url: other, width: 2560, height: 1440 } });
    assert.equal(obs.program, 'Game');
    assert.equal(obs.preview, 'Game');
  });
});

test('Put on air adds an existing source to the scene, and switches a local-file source to the URL', async () => {
  await withObs({ inputs: { 'NoaCG abc': { settings: { is_local_file: true, local_file: 'C:/g.html', url: OUTPUT } } }, scenes: [{ name: 'Scene', items: [] }] }, async (obs, adapter) => {
    assert.equal((await adapter.act(target, { verb: 'take', item: { kind: 'url', name: OUTPUT }, slot: slot('NoaCG abc') })).ok, true);
    assert.equal(obs.requests.filter((q) => q.type === 'SetInputSettings').length, 1, 'a local file is not the URL');
    assert.deepEqual(obs.requests.at(-1), { type: 'CreateSceneItem', data: { sceneName: 'Scene', sourceName: 'NoaCG abc', sceneItemEnabled: true } });
  });
});

test('a name held by another kind of source or by a scene is refused with nothing changed; a missing scene is not-found', async () => {
  await withObs({ inputs: { Cam: { kind: 'dshow_input' } }, scenes: [{ name: 'Scene', items: [] }, { name: 'Intro', items: [] }] }, async (obs, adapter) => {
    const take = (source, scene) => adapter.act(target, { verb: 'take', item: { kind: 'url', name: OUTPUT }, slot: slot(source, scene) });
    assert.equal((await take('Cam')).error.code, 'refused');
    const scene = await take('Intro');
    assert.equal(scene.error.code, 'refused');
    assert.match(scene.error.detail, /name of a scene/);
    const missing = await take('NoaCG abc', 'Nope');
    assert.equal(missing.error.code, 'not-found');
    assert.match(missing.error.detail, /"Nope"/);
    assert.equal(obs.requests.filter((q) => MUTATING.has(q.type)).length, 0);
    assert.deepEqual(obs.requests.filter((q) => q.data?.sceneName === 'Nope' || q.data?.inputName === 'NoaCG abc'), [], 'nothing after the missing scene');
  });
});

test('Take off on a source not in the scene is already off', async () => {
  await withObs({ inputs: { 'NoaCG abc': { settings: { url: OUTPUT } } } }, async (obs, adapter) => {
    const r = await adapter.act(target, { verb: 'out', slot: slot('NoaCG abc') });
    assert.equal(r.ok, true);
    assert.equal(r.raw, 'already off');
    assert.equal(obs.requests.filter((q) => MUTATING.has(q.type)).length, 0);
  });
});

// ── AC-4 (adapter half): templates by their marker ──────────────────────────────────────────

const PAGE = 'http://127.0.0.1:8899/house_strap.html';
const pages = { [PAGE]: '<!doctype html><html><head><meta name="noacg-graphic" content="House &amp; strap"></head><body>…</body></html>' };
const templateObs = (enabled) => ({
  inputs: { Strap: { settings: { url: PAGE } }, 'NoaCG abc': { settings: { url: OUTPUT } } },
  scenes: [{ name: 'Scene', items: [{ source: 'Strap', enabled }, { source: 'NoaCG abc', enabled: true }] }],
  readPage: async (where) => pages[where] ?? null,
});
const emits = (obs) => obs.requests.filter((q) => q.type === 'CallVendorRequest').map((q) => q.data);

test('a template take emits its data and play in one event, then shows a hidden source', async () => {
  await withObs(templateObs(false), async (obs, adapter) => {
    const r = await adapter.act(target, { verb: 'take', item: { kind: 'template', name: 'House & strap' }, slot: slot('Strap'), data: { f0: 'Ana' } });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual(emits(obs), [{ vendorName: 'obs-browser', requestType: 'emit_event', requestData: { event_name: 'noacg', event_data: { v: 1, graphic: 'House & strap', msgs: [{ t: 'update', data: { f0: 'Ana' } }, { t: 'play' }] } } }]);
    const types = obs.requests.map((q) => q.type);
    assert.ok(types.indexOf('CallVendorRequest') < types.indexOf('SetSceneItemEnabled'), 'emit before show');
  });
});

test('update, next and a bare out on a template slot emit; clear stops and hides; out on a url slot hides', async () => {
  await withObs(templateObs(true), async (obs, adapter) => {
    await adapter.act(target, { verb: 'update', slot: slot('Strap'), data: { f0: 'Bo' } });
    await adapter.act(target, { verb: 'next', slot: slot('Strap') });
    await adapter.act(target, { verb: 'out', slot: slot('Strap') });
    assert.deepEqual(emits(obs).map((e) => e.requestData.event_data.msgs), [[{ t: 'update', data: { f0: 'Bo' } }], [{ t: 'next' }], [{ t: 'stop' }]]);
    assert.equal(obs.scenes[0].items[0].enabled, true, 'a bare out plays the exit rather than hiding');
    await adapter.act(target, { verb: 'clear', slot: slot('Strap') });
    assert.equal(obs.scenes[0].items[0].enabled, false);
    const before = emits(obs).length;
    await adapter.act(target, { verb: 'out', slot: slot('NoaCG abc') });
    assert.equal(emits(obs).length, before, 'no event for a page');
    assert.equal(obs.scenes[0].items[1].enabled, false);
    const upd = await adapter.act(target, { verb: 'update', slot: slot('NoaCG abc'), data: {} });
    assert.equal(upd.error.code, 'unsupported');
  });
});

test('a source OBS fails to read is a refused Take off, never "already off"', async () => {
  await withObs(templateObs(true), async (obs, adapter) => {
    obs.setHook((q) => (q.type === 'GetInputSettings' ? { code: 500, comment: 'boom' } : undefined));
    for (const verb of ['out', 'clear']) {
      const r = await adapter.act(target, { verb, slot: slot('NoaCG abc') });
      assert.equal(r.ok, false, verb);
      assert.equal(r.error.code, 'refused');
      assert.equal(r.error.raw, '500 boom');
    }
    assert.equal(obs.scenes[0].items[1].enabled, true);
    assert.equal(obs.requests.filter((q) => MUTATING.has(q.type)).length, 0);
  });
});

test('list finds NoaCG graphics by their marker, and the marker is read once per page per session', async () => {
  let reads = 0;
  await withObs({ ...templateObs(true), readPage: async (where) => (where === PAGE && reads++, pages[where] ?? null) }, async (_obs, adapter) => {
    const r = await adapter.list(target, 'template');
    assert.deepEqual(r.value, [{ name: 'House & strap', label: 'Strap', kind: 'template' }]);
    await adapter.list(target, 'template');
    assert.equal(reads, 1, 'a page that was read is cached for the session');
  });
});

test('a page that could not be read is tried again, not remembered as a plain page', async () => {
  let up = false;
  await withObs({ ...templateObs(true), readPage: async (where) => (up ? pages[where] ?? null : null) }, async (_obs, adapter) => {
    assert.deepEqual((await adapter.list(target, 'template')).value, []);
    up = true;
    assert.deepEqual((await adapter.list(target, 'template')).value, [{ name: 'House & strap', label: 'Strap', kind: 'template' }]);
  });
});

test('a page head is read from a loopback address up to </head> without the rest, from a local file, and never from elsewhere', async () => {
  const head = '<html><head><meta name="noacg-graphic" content="Big"></head>';
  let sentAll = false;
  const server = createServer((_req, res) => {
    res.write(head);
    // Megabytes of inlined fonts follow in a real export; the reader must not wait for them.
    const timer = setTimeout(() => {
      sentAll = true;
      res.end('x'.repeat(4_000_000));
    }, 800);
    res.on('close', () => clearTimeout(timer));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const text = await readPageHead(`http://127.0.0.1:${server.address().port}/g.html`, false, 500);
    assert.equal(graphicMarker(text), 'Big');
    assert.equal(sentAll, false);
  } finally {
    server.closeAllConnections();
    server.close();
  }
  const root = await mkdtemp(join(tmpdir(), 'noacg-obs-page-'));
  try {
    await writeFile(join(root, 'g.html'), head + 'y'.repeat(200_000));
    const local = await readPageHead(join(root, 'g.html'), true, 500);
    assert.equal(local.length, 64 * 1024);
    assert.equal(graphicMarker(local), 'Big');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
  assert.equal(await readPageHead('https://example.com/g.html', false, 500), null);
});

test('the marker is read from the head only and its entities decoded', () => {
  assert.equal(graphicMarker(`<head><meta name='noacg-graphic' content='A &quot;B&quot; &lt;C&gt;'></head>`), 'A "B" <C>');
  assert.equal(graphicMarker('<head></head><body><meta name="noacg-graphic" content="late"></body>'), null);
  assert.equal(graphicMarker(null), null);
});

// ── AC-5: state ─────────────────────────────────────────────────────────────────────────────

test('state reports each browser source in the scene, shown or hidden, its page, and program/preview', async () => {
  await withObs(
    {
      inputs: { A: { settings: { url: OUTPUT } }, B: { settings: { is_local_file: true, local_file: 'C:/g.html' } }, C: { settings: { is_local_file: false, local_file: 'C:/old.html', url: PAGE } }, Cam: { kind: 'dshow_input' } },
      scenes: [{ name: 'Scene', items: [{ source: 'A', enabled: true }, { source: 'B', enabled: false }, { source: 'C', enabled: true }, { source: 'Cam', enabled: true }] }, { name: 'Other', items: [] }],
      program: 'Scene',
      preview: 'Other',
    },
    async (obs, adapter) => {
      const r = await adapter.state(target, 'Scene');
      assert.equal(r.ok, true);
      assert.equal(r.value.onProgram, true);
      assert.equal(r.value.onPreview, false);
      assert.deepEqual(r.value.slots, [
        { source: 'A', shown: true, producer: 'html', page: OUTPUT },
        { source: 'B', shown: false, producer: 'empty', page: 'C:/g.html' },
        { source: 'C', shown: true, producer: 'html', page: PAGE },
      ]);
      obs.scenes[0].items[0].enabled = false;
      assert.equal((await adapter.state(target, 'Scene')).value.slots[0].shown, false, 'hidden by hand reads hidden on the next poll');
    },
  );
});
