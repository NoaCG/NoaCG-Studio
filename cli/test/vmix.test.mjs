// NoaCG Bridge's vMix adapter (cli/src/playout/adapters/vmix.ts, docs/work-specs/bridge-vmix-adapter):
// finding vMix on this computer (AC-1), putting the output on an overlay channel and taking it off
// (AC-3), and the failures that must never air anything (AC-6), against a fake vMix TCP API that
// answers the way vMix 29.0.0.49 did (./_fakeVmix.mjs). Run `npm run build` first.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { request as httpRequest } from 'node:http';
import { promises as fs, renameSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, realpath, rm, rmdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createVmixAdapter, functionLine, outputInputName, titleOf } from '../dist/playout/adapters/vmix.js';
import { casparcgAdapter } from '../dist/playout/adapters/casparcg.js';
import { createBridgeServer, readAction, readTarget } from '../dist/playout/server.js';
import { VMIX_OUTPUT_TOKEN_PREFIX, vmixOverlayCount } from '../dist/playout/protocol.js';
import { SlotMemoryBank } from '../dist/playout/slots.js';
import { parseVmixXml, VmixConnection } from '../dist/playout/vmixTcp.js';
import { vmixOutputId, vmixOutputStore } from '../dist/playout/vmixOutputs.js';
import { startFakeVmix } from './_fakeVmix.mjs';

const OUTPUT = 'https://noacg.studio/output?production=abc123&name=vMix';
const TITLE = 'Evening News';
const item = { kind: 'url', name: OUTPUT, label: TITLE };
const slot = (overlay = 8) => ({ adapter: 'vmix', overlay });
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Everything the adapter may ever ask of vMix: never Program, Preview, a transition or a setting. */
const ALLOWED = /^(AddInput|SetInputName|OverlayInput[1-8](In|Out|Off))$/;

const noServers = { list: async () => [], remember: async () => [], setStudio: async () => null };

async function withBridge(adapter, fn, { port = 0, memory } = {}) {
  const server = createBridgeServer({ token: 't', origins: ['https://noacg.studio'], adapters: [casparcgAdapter, adapter], version: '0.0.0-test', servers: noServers, memory }, () => {});
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = async (path, body, token = 't') =>
    (await fetch(`${base}${path}`, { method: 'POST', headers: { Connection: 'close', Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();
  try {
    await fn(post, base);
  } finally {
    adapter.close();
    await new Promise((r) => server.close(r));
  }
}

/** A port nothing listens on. */
async function freePort() {
  const s = createServer();
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const { port } = s.address();
  await new Promise((r) => s.close(r));
  return port;
}

const act = (post, action, port) => post('/act', { target: { adapter: 'vmix', ...(port ? { port } : {}) }, action });

const aliasDestination = input => new URL(input.url).searchParams.get('output');
const addedUrl = line => new URL(new URLSearchParams(line.slice('FUNCTION AddInput '.length)).get('Value').slice('Browser|'.length));
const directTestContext = { vmixBridgePort: 8899 };
/** With no Bridge server, a fake vMix Browser opens its address through the adapter itself. */
const opensThrough = adapter => url => adapter().outputRedirect(url.host, url.pathname + url.search, Number(url.port));

function aliasRequest(base, alias, { path = alias.pathname + alias.search, method = 'GET', host = alias.host, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = httpRequest(base + path, { method, agent: false, headers: { ...headers, host } }, res => {
      res.resume();
      res.once('end', () => resolve({ status: res.statusCode, headers: res.headers }));
    });
    req.once('error', reject);
    req.end();
  });
}

// ── The wire and the XML ──────────────────────────────────────────────────────────────────

test("vMix 29's own state XML reads as its version, edition, inputs by key and the overlay channels", async () => {
  // Saved off vMix 29.0.0.49 Trial on 2026-10-12, two transparent images on overlays 3 and 4.
  const xml = parseVmixXml(await readFile(new URL('./fixtures/vmix/29.0.0.49-two-on-overlays.xml', import.meta.url), 'utf8'));
  assert.equal(xml.version, '29.0.0.49');
  assert.equal(xml.edition, 'Trial');
  assert.deepEqual(xml.inputs, [
    { key: '133b54d3-5115-45a1-8711-9adfa7862847', number: 1, type: 'Image', title: 'NoaCG: Probe A & co' },
    { key: 'abc7d904-639e-40ac-b5bb-c2f9666f7409', number: 2, type: 'Image', title: 'NoaCG: Probe B' },
  ]);
  assert.deepEqual([...xml.overlays], [[3, 1], [4, 2]]);
  assert.equal(parseVmixXml('<html>no</html>'), undefined);
  assert.equal(parseVmixXml('<vmix><version>29.0.0.49</version></vmix>'), undefined);
  assert.ok(parseVmixXml('<vmix><version>29.0.0.49</version><edition>Trial</edition><inputs /><overlays /></vmix>'));
});

const XML_INPUT_KEY = '913caefe-1c82-4548-85c5-fecde6369290';
const XML_INPUT = `<input key="${XML_INPUT_KEY}" number="1" type="Browser" title="Browser marker">Input body</input>`;
const XML_STATE = '<vmix><version>29.0.0.49</version><edition>Trial</edition>' +
  `<inputs>${XML_INPUT}</inputs><overlays><overlay number="7" /><overlay number="8">1</overlay></overlays></vmix>`;

test('vMix state requires well-formed XML throughout the entire frame', () => {
  const invalid = {
    'bare ampersand in input text': XML_STATE.replace('Input body', 'Input & body'),
    'undefined entity in input text': XML_STATE.replace('Input body', 'Input &unknown;'),
    'invalid input comment': XML_STATE.replace('Input body', '<!-- body -- comment -->'),
    'invalid character in input text': XML_STATE.replace('Input body', 'Input\u0001body'),
    'invalid text delimiter': XML_STATE.replace('Input body', 'Input ]]> body'),
    'invalid reference in a nested layer': XML_STATE.replace('Input body', '<layer>&#xD800;</layer>'),
    'undefined entity in an ignored section': XML_STATE.replace('</vmix>', '<audio>&unknown;</audio></vmix>'),
    'invalid comment after the root': XML_STATE + '<!-- bad -- comment -->',
    'unfinished tail after the root': XML_STATE + '<tail',
    'second root': XML_STATE + '<vmix />',
    'missing root close': XML_STATE.replace('</vmix>', ''),
    'DTD': '<!DOCTYPE vmix [<!ELEMENT vmix ANY>]>' + XML_STATE,
    'external DTD': '<!DOCTYPE vmix SYSTEM "urn:vmix-test:doctype">' + XML_STATE,
    'other declared encoding': '<?xml version="1.0" encoding="UTF-16"?>' + XML_STATE,
    'other XML version': '<?xml version="1.1"?>' + XML_STATE,
    'unbound attribute prefix': XML_STATE.replace(' type=', ' type-prefix:label="extra" type='),
    'malformed attribute prefix': XML_STATE.replace(' type=', ' :label="extra" type='),
    'unbound element prefix in ignored data': XML_STATE.replace('Input body', '<extra:layer />'),
    'invalid bound attribute local name': XML_STATE.replace('Input body', '<layer xmlns:m="urn:meta" m:1label="extra" />'),
    'invalid bound element local name': XML_STATE.replace('Input body', '<m:1layer xmlns:m="urn:meta" />'),
    'duplicate expanded attributes': XML_STATE.replace('Input body', '<layer xmlns:a="urn:meta" xmlns:b="urn:meta" a:n="1" b:n="2" />'),
    'namespaced root': XML_STATE.replace('<vmix>', '<vmix xmlns="urn:meta">'),
    'namespaced state table': XML_STATE.replace('<inputs>', '<inputs xmlns="urn:meta">'),
    'namespaced input row': XML_STATE.replace('<input ', '<input xmlns="urn:meta" '),
    'namespaced overlay row': XML_STATE.replace('<overlay number="7"', '<overlay xmlns="urn:meta" number="7"'),
    'namespaced input key': XML_STATE.replace('<input key=', '<input xmlns:m="urn:meta" m:key='),
    'namespaced overlay number': XML_STATE.replace('<overlay number="7"', '<overlay xmlns:m="urn:meta" m:number="7"'),
    'duplicate input number': XML_STATE.replace(XML_INPUT, XML_INPUT + XML_INPUT.replace(XML_INPUT_KEY, 'a13caefe-1c82-4548-85c5-fecde6369290')),
    'CDATA overlay occupant': XML_STATE.replace('>1</overlay>', '><![CDATA[1]]></overlay>'),
    'comment in empty overlay': XML_STATE.replace('number="7" />', 'number="7"><!-- empty --></overlay>'),
    'processing instruction in overlay occupant': XML_STATE.replace('>1</overlay>', '><?mixer field?>1</overlay>'),
    'markup in version': XML_STATE.replace('29.0.0.49', '29.<!-- version -->0.0.49'),
    'child in edition': XML_STATE.replace('Trial', '<name>Trial</name>'),
    'excessive nesting': XML_STATE.replace('Input body', '<layer>'.repeat(128) + '</layer>'.repeat(128)),
  };
  for (const [description, xml] of Object.entries(invalid)) assert.equal(parseVmixXml(xml), undefined, description);
});

test('vMix state accepts real text and nested records without projecting lookalikes', () => {
  const xml = parseVmixXml('\uFEFF<?xml version="1.0" encoding="UTF-8"?><!-- vMix -->' + XML_STATE
    .replace('Browser marker', 'Mélange 🎬 &amp; &quot;screen&quot; &amp;lt;')
    .replace('Input body', 'Input &amp; body<overlay index="1" /><m:entrée xmlns:m="urn:meta" m:title="Nested"><inputs><input /></inputs></m:entrée>')
    .replace('</vmix>', '<metadata><overlays><overlay number="8" /></overlays><![CDATA[metadata]]></metadata></vmix>') + '<!-- done -->');
  assert.deepEqual(xml?.inputs, [{ key: XML_INPUT_KEY, number: 1, type: 'Browser', title: 'Mélange 🎬 & "screen" &lt;' }]);
  assert.deepEqual([...xml.reportedOverlays], [7, 8]);
  assert.deepEqual([...xml.overlays], [[8, 1]]);
});

test('the compiled Bridge rejects malformed XML frame headers and invalid UTF-8', async () => {
  const valid = Buffer.from(XML_STATE);
  const invalid = Buffer.concat([Buffer.from(XML_STATE.replace('</vmix>', '<audio>')), Buffer.from([0xc3]), Buffer.from('</audio></vmix>')]);
  let body = invalid;
  let headerSuffix = '';
  const fake = await startFakeVmix({
    hook(line, socket) {
      if (line !== 'XML') return false;
      socket.write(`XML ${body.length}${headerSuffix}\r\n`);
      socket.write(body);
      return true;
    },
  });
  try {
    await withBridge(createVmixAdapter({ port: fake.port }), async post => {
      const status = () => post('/status', { target: { adapter: 'vmix' } });
      assert.equal((await status()).ok, false, 'invalid UTF-8 in ignored XML');
      body = valid;
      headerSuffix = ' extra';
      assert.equal((await status()).ok, false, 'extra word in the XML success header');
      headerSuffix = '';
      assert.equal((await status()).vmix.version, '29.0.0.49');
      assert.deepEqual(fake.functions, []);
    });
  } finally {
    await fake.stop();
  }
});

test('the overlay channels a vMix offers come from its version and edition, not the XML', () => {
  assert.equal(vmixOverlayCount('29.0.0.49', 'Trial'), 8);
  assert.equal(vmixOverlayCount('29.0.0.49', '4K'), 8);
  assert.equal(vmixOverlayCount('28.0.0.42', 'Pro'), 4);
  assert.equal(vmixOverlayCount('29.0.0.49', 'Basic HD'), 1);
  assert.equal(vmixOverlayCount('27.0.0.88', 'Basic'), 1);
});

test('a function line URL-encodes its values, which vMix decodes', () => {
  assert.equal(functionLine('OverlayInput2Out'), 'FUNCTION OverlayInput2Out');
  assert.equal(functionLine('SetInputName', { Input: 'k', Value: 'NoaCG: A & co' }), 'FUNCTION SetInputName Input=k&Value=NoaCG%3A%20A%20%26%20co');
  assert.equal(outputInputName(TITLE), 'NoaCG Evening News');
  // A title is one line of at most 100 characters, never a half character that could not be encoded.
  assert.equal(titleOf({ kind: 'url', name: OUTPUT, label: ' Evening\nNews\u0000 ' }), 'Evening News');
  const long = titleOf({ kind: 'url', name: OUTPUT, label: `${'a'.repeat(99)}😀b` });
  assert.equal(long, `${'a'.repeat(99)}😀`);
  assert.equal(titleOf({ kind: 'url', name: OUTPUT, label: 'Lone \uD800 surrogate' }), 'Lone surrogate');
  assert.doesNotThrow(() => functionLine('SetInputName', { Value: long }));
  assert.equal(titleOf({ kind: 'url', name: OUTPUT, label: ' \n ' }), undefined);
});

test('the Bridge reads a vmix target and slot field by field', () => {
  const adapters = [casparcgAdapter, createVmixAdapter()];
  // No port is the Bridge's own, filled in, so one vMix is one target however a page names it.
  assert.deepEqual(readTarget({ target: { adapter: 'vmix' } }, adapters), { adapter: 'vmix', port: 8099 });
  assert.deepEqual(readTarget({ target: { adapter: 'vmix' } }, [createVmixAdapter({ port: 9100 })]), { adapter: 'vmix', port: 9100 });
  assert.deepEqual(readTarget({ target: { adapter: 'vmix', port: 9000, host: 'elsewhere' } }, adapters), { adapter: 'vmix', port: 9000 });
  assert.throws(() => readTarget({ target: { adapter: 'vmix', port: 70000 } }, adapters), /port is a whole number/);
  assert.throws(() => readTarget({ target: { adapter: 'vmix' } }, [casparcgAdapter]), /no adapter "vmix"/);
  assert.deepEqual(readAction({ action: { verb: 'take', item, slot: slot(4) } }).item, item);
  assert.deepEqual(readAction({ action: { verb: 'clear', slot: slot(4), item } }), { verb: 'clear', slot: slot(4), item });
  assert.throws(() => readAction({ action: { verb: 'out', slot: slot(9) } }), /overlay channel from 1 to 8/);
  assert.throws(() => readAction({ action: { verb: 'out', slot: { adapter: 'vmix', overlay: 0 } } }), /overlay channel from 1 to 8/);
});

// ── AC-1: the Bridge finds vMix on this computer ──────────────────────────────────────────

test('AC-1: /status reports the version, edition, overlay channels and inputs, and /health lists vmix', async () => {
  const fake = await startFakeVmix();
  fake.add('Colour', 'Colour');
  try {
    await withBridge(createVmixAdapter({ port: fake.port }), async (post, base) => {
      const health = await (await fetch(`${base}/health`)).json();
      assert.deepEqual(health.adapters, ['casparcg', 'vmix']);
      // The link routes are a later slice; until they exist the Bridge does not claim them.
      assert.ok(!health.features.includes('vmix-link'));
      const r = await post('/status', { target: { adapter: 'vmix' } });
      assert.equal(r.ok, true);
      assert.equal(r.version, '29.0.0.49');
      assert.deepEqual(r.vmix, { version: '29.0.0.49', edition: 'Trial', overlays: 8, inputs: 1 });
      assert.deepEqual(r.capabilities, ['state', 'end', 'fade', 'trim', 'level']);
      // Connect is the same reading, and Try again on the page.
      const c = await post('/connect', { target: { adapter: 'vmix' } });
      assert.deepEqual([c.ok, c.vmix.overlays, c.servers], [true, 8, []]);
      // Reading is the greeting and XML, and nothing else.
      assert.deepEqual(fake.lines, ['XML', 'XML']);
    });
  } finally {
    await fake.stop();
  }
});

test('AC-1: an older vMix offers four overlay channels and a Basic edition one', async () => {
  for (const [version, edition, overlays] of [
    ['28.0.0.42', '4K', 4],
    ['29.0.0.49', 'Basic HD', 1],
  ]) {
    const fake = await startFakeVmix({ version, edition });
    try {
      const r = await createVmixAdapter({ port: fake.port }).status({ adapter: 'vmix' });
      assert.deepEqual(r.value.vmix, { version, edition, overlays, inputs: 0 });
    } finally {
      await fake.stop();
    }
  }
});

test('AC-1: nothing listening is not-running', async () => {
  const port = await freePort();
  await withBridge(createVmixAdapter({ port }), async (post) => {
    const r = await post('/status', { target: { adapter: 'vmix' } });
    assert.equal(r.ok, false);
    assert.equal(r.error.setup, 'not-running');
    assert.equal(r.error.code, 'unreachable');
    assert.match(r.error.detail, /vMix is not running on this computer/);
  });
});

test('AC-1: a port that never greets is not-vmix within 3 s, and one that greets wrongly at once', async () => {
  const silent = await startFakeVmix({ greeting: null });
  const wrong = await startFakeVmix({ greeting: 'HTTP/1.1 400 Bad Request' });
  try {
    const t0 = Date.now();
    const r = await createVmixAdapter({ port: silent.port }).status({ adapter: 'vmix' });
    const took = Date.now() - t0;
    assert.equal(r.error.setup, 'not-vmix');
    // Three seconds of waiting, and a busy machine's timer slack on top.
    assert.ok(took >= 2900 && took < 4500, `took ${took} ms`);
    assert.deepEqual(silent.lines, [], 'nothing is sent to something that did not greet');
    const t1 = Date.now();
    const w = await createVmixAdapter({ port: wrong.port }).status({ adapter: 'vmix' });
    assert.equal(w.error.setup, 'not-vmix');
    assert.match(w.error.detail, new RegExp(`Something on port ${wrong.port} is not vMix's TCP API`));
    assert.ok(Date.now() - t1 < 1000);
  } finally {
    await silent.stop();
    await wrong.stop();
  }
});

test('AC-1: the port the Bridge was started with (--vmix-port) is used unless a target names another', async () => {
  const a = await startFakeVmix({ version: '29.0.0.49' });
  const b = await startFakeVmix({ version: '28.0.0.42' });
  try {
    const adapter = createVmixAdapter({ port: a.port });
    assert.equal((await adapter.status({ adapter: 'vmix' })).value.version, '29.0.0.49');
    assert.equal((await adapter.status({ adapter: 'vmix', port: b.port })).value.version, '28.0.0.42');
    adapter.close();
  } finally {
    await a.stop();
    await b.stop();
  }
});

test('AC-1: the CLI passes --vmix-port to a real Bridge process', async () => {
  const fake = await startFakeVmix({ version: '28.0.0.42' });
  const config = await mkdtemp(join(tmpdir(), 'noacg-vmix-detect-'));
  const port = await freePort();
  const child = spawn(process.execPath, [
    fileURLToPath(new URL('../dist/index.js', import.meta.url)), 'bridge', '--no-open', '--quiet',
    '--port', String(port), '--vmix-port', String(fake.port), '--token', 'fixture-vmix-port',
  ], { stdio: 'ignore', windowsHide: true, env: { ...process.env, APPDATA: config, XDG_CONFIG_HOME: config } });
  const exited = once(child, 'exit');
  const base = `http://127.0.0.1:${port}`;
  try {
    let health;
    for (let attempt = 0; attempt < 30 && !health && child.exitCode === null; attempt += 1) {
      health = await fetch(base + '/health').then(res => res.json()).catch(() => undefined);
      if (!health) await sleep(100);
    }
    assert.ok(health?.adapters.includes('vmix'));
    const status = await fetch(base + '/status', {
      method: 'POST', headers: { Connection: 'close', Authorization: 'Bearer fixture-vmix-port', 'Content-Type': 'application/json' },
      body: JSON.stringify({ target: { adapter: 'vmix' } }),
    }).then(res => res.json());
    assert.equal(status.vmix.version, '28.0.0.42');
    assert.equal(status.vmix.overlays, 4);
    assert.deepEqual(fake.lines, ['XML']);
  } finally {
    child.kill();
    await exited;
    await fake.stop();
    if (process.platform === 'win32') await rmdir(join(config, 'noacg'));
    await rmdir(config);
  }
});

test('AC-4: only one Windows Bridge per data folder can control vMix, even on other ports', {
  skip: process.platform !== 'win32', timeout: 20_000,
}, async () => {
  const config = await mkdtemp(join(tmpdir(), 'noacg-vmix-claim-'));
  const store = join(config, 'noacg', 'vmix-outputs.json');
  const fake = await startFakeVmix();
  const other = await startFakeVmix({ version: '28.0.0.42' });
  const children = new Map();
  const start = async (port) => {
    const child = spawn(process.execPath, [
      fileURLToPath(new URL('../dist/index.js', import.meta.url)), 'bridge', '--no-open', '--quiet', '--json',
      '--port', String(port), '--vmix-port', String(fake.port), '--token', 'fixture-vmix-claim',
    ], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, env: { ...process.env, APPDATA: config } });
    const exited = once(child, 'exit');
    children.set(child, exited);
    await once(child.stdout, 'data', { signal: AbortSignal.timeout(4000) });
    const base = 'http://127.0.0.1:' + port;
    const post = async (route, body) => (await fetch(base + route, {
      method: 'POST', headers: { Connection: 'close', Authorization: 'Bearer fixture-vmix-claim', 'Content-Type': 'application/json' },
      body: JSON.stringify(body), signal: AbortSignal.timeout(9000),
    })).json();
    return { base, post, child, exited };
  };
  const target = { adapter: 'vmix' };
  const take = { verb: 'take', item, slot: slot() };
  try {
    const port = await freePort();
    const owner = await start(port);
    const contender = await start(await freePort());
    const health = await fetch(contender.base + '/health').then(res => res.json());
    assert.deepEqual(health.adapters, ['casparcg', 'ograf', 'vmix']);
    assert.equal((await contender.post('/status', { target })).vmix.version, '29.0.0.49');
    assert.equal((await contender.post('/status', { target: { ...target, port: other.port } })).vmix.version, '28.0.0.42');
    assert.equal((await act(owner.post, take)).ok, true);
    const saved = await readFile(store, 'utf8');
    const input = fake.onChannel(8);
    const alias = new URL(input.url);
    const state = await contender.post('/state', { target, outputUrl: OUTPUT });
    assert.equal(state.overlays[7].input.key, input.key);
    assert.equal(state.overlays[7].ownsOutput, undefined);
    assert.match(state.loadProblem, /Another NoaCG Bridge/);
    const mark = fake.functions.length;
    for (const contenderPort of [undefined, other.port]) {
      for (const verb of ['take', 'out']) {
        assert.equal((await act(contender.post, { ...take, verb }, contenderPort)).error.detail, state.loadProblem);
      }
    }
    assert.equal(fake.functions.length, mark);
    assert.deepEqual(other.functions, []);
    assert.equal(await readFile(store, 'utf8'), saved);
    assert.equal((await aliasRequest(owner.base, alias)).headers.location, OUTPUT);

    owner.child.kill();
    await owner.exited;
    assert.equal((await act(contender.post, take)).error.detail, state.loadProblem, 'no automatic handover');
    const recovered = await start(port);
    assert.equal((await aliasRequest(recovered.base, alias)).headers.location, OUTPUT);
    assert.equal((await act(recovered.post, { ...take, verb: 'out' })).ok, true);
    assert.deepEqual(fake.functions.slice(mark).map(fn => fn.name), ['OverlayInput8Out']);
  } finally {
    for (const [child, exited] of children) {
      if (child.exitCode === null) child.kill();
      await exited;
    }
    await Promise.all([fake.stop(), other.stop()]);
    await rm(store, { force: true });
    await rmdir(join(config, 'noacg'));
    await rmdir(config);
  }
});

// ── AC-4: Put on air and Take off drive the output input ──────────────────────────────────

test('AC-4: Put on air adds the output as a Web Browser input, names it and puts it on the channel by key', async () => {
  const fake = await startFakeVmix();
  fake.add('Colour', 'Colour');
  try {
    await withBridge(createVmixAdapter({ port: fake.port }), async (post, base) => {
      const r = await act(post, { verb: 'take', item, slot: slot(8) });
      assert.equal(r.ok, true, JSON.stringify(r));
      const output = fake.onChannel(8);
      assert.equal(output.title, 'NoaCG Evening News');
      assert.equal(output.type, 'Browser');
      // The exact output address arrived through the alias, its `&name=` included.
      assert.equal(aliasDestination(output), OUTPUT);
      assert.deepEqual(
        fake.functions.map((f) => f.name),
        ['AddInput', 'SetInputName', 'OverlayInput8In'],
      );
      const alias = new URL(output.url);
      assert.match(alias.hostname, /^noacg-[0-9a-f]{32}\.localhost$/);
      assert.equal(alias.port, new URL(base).port);
      assert.deepEqual(fake.functions[0].params, { Value: 'Browser|' + alias.href });
      const allowed = await aliasRequest(base, alias);
      assert.equal(allowed.status, 302);
      assert.equal(allowed.headers.location, OUTPUT);
      assert.equal(allowed.headers['cache-control'], 'no-store');
      assert.equal(allowed.headers['referrer-policy'], 'no-referrer');
      assert.equal(allowed.headers['access-control-allow-origin'], undefined);
      assert.equal(allowed.headers['set-cookie'], undefined);
      const wrong = new URL(alias);
      wrong.search = '?output=' + encodeURIComponent(OUTPUT.replace('name=vMix', 'name=other'));
      for (const request of [
        { path: wrong.pathname + wrong.search },
        { path: '/health' },
        { path: '/act', method: 'POST' },
        { path: '/pair', method: 'POST' },
        { method: 'HEAD' },
        { headers: { origin: 'https://noacg.studio' } },
        { host: 'noacg-' + '0'.repeat(32) + '.localhost:' + alias.port },
        { host: alias.hostname + ':8899' },
        { host: '127.0.0.1:' + alias.port },
      ]) {
        const denied = await aliasRequest(base, alias, request);
        assert.ok(denied.status >= 400, JSON.stringify(request));
        assert.equal(denied.headers.location, undefined);
        assert.equal(denied.headers['access-control-allow-origin'], undefined);
      }
      assert.deepEqual(fake.functions[1].params, { Input: output.key, Value: 'NoaCG Evening News' });
      assert.deepEqual(fake.functions[2].params, { Input: output.key });
      const repeated = await act(post, { verb: 'take', item, slot: slot(8), expectedOverlayInput: output.key });
      assert.match(repeated.error?.detail, /cannot verify the current vMix Browser page/);
      assert.equal(fake.functions.length, 3, 'a second take of the live Browser sends no function');

      await act(post, { verb: 'out', item, slot: slot(8) });
      const again = await act(post, { verb: 'take', item, slot: slot(8) });
      assert.equal(again.error?.code, 'refused');
      assert.equal(fake.inputs.filter((i) => i.title === 'NoaCG Evening News').length, 1);
      assert.deepEqual(fake.functions.slice(3), [{ name: 'OverlayInput8Out', params: {} }]);

      for (const f of fake.functions) {
        assert.match(f.name, ALLOWED, `${f.name} is not a function the adapter may send`);
        if ('Input' in f.params) assert.match(f.params.Input, GUID, `${f.name} names its input by key`);
      }
    });
  } finally {
    await fake.stop();
  }
});

test('AC-4: Put on air waits for an input vMix adds a moment after its OK', async () => {
  const fake = await startFakeVmix({ addDelayMs: 400, navigate: opensThrough(() => vmix) });
  const vmix = createVmixAdapter({ port: fake.port });
  try {
    const r = await vmix.act({ adapter: 'vmix' }, { verb: 'take', item, slot: slot(2) }, directTestContext);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(fake.onChannel(2).title, 'NoaCG Evening News');
  } finally {
    await fake.stop();
  }
});

test('AC-4: delayed XML still supplies the complete final observation after AddInput', async () => {
  const fake = await startFakeVmix({ xmlDelayMs: 180 });
  try {
    await withBridge(createVmixAdapter({ port: fake.port }), async post => {
      const reply = await act(post, { verb: 'take', item, slot: slot(8), expectedOverlayInput: null });
      assert.equal(reply.ok, true, JSON.stringify(reply));
      assert.equal(fake.onChannel(8)?.title, 'NoaCG Evening News');
      assert.deepEqual(fake.functions.map(f => f.name), ['AddInput', 'SetInputName', 'OverlayInput8In']);
    });
  } finally {
    await fake.stop();
  }
});

test('AC-4: two productions put on air at once each get their own input, even when vMix adds them late', async () => {
  const fake = await startFakeVmix({ addDelayMs: 300 });
  try {
    await withBridge(createVmixAdapter({ port: fake.port }), async (post) => {
      const other = { ...item, name: 'https://noacg.studio/output?production=xyz&name=vMix' };
      const [a, b] = await Promise.all([act(post, { verb: 'take', item, slot: slot(1) }), act(post, { verb: 'take', item: other, slot: slot(2) })]);
      assert.deepEqual([a.ok, b.ok], [true, true], JSON.stringify([a, b]));
      assert.deepEqual([fake.onChannel(1).title, aliasDestination(fake.onChannel(1))], ['NoaCG Evening News', OUTPUT]);
      assert.deepEqual([fake.onChannel(2).title, aliasDestination(fake.onChannel(2))], ['NoaCG Evening News (2)', other.name]);
    });
  } finally {
    await fake.stop();
  }
});

test('#2292: a new Browser goes on the overlay only a settle time after it opened the output', async () => {
  let openedAt;
  let shownAt;
  const fake = await startFakeVmix({
    navigateDelayMs: 3_500,
    navigate: url => {
      openedAt = Date.now();
      return vmix.outputRedirect(url.host, url.pathname + url.search, Number(url.port));
    },
    hook(line) {
      if (line.startsWith('FUNCTION OverlayInput8In ')) shownAt = Date.now();
      return false;
    },
  });
  const vmix = createVmixAdapter({ port: fake.port });
  try {
    const r = await vmix.act({ adapter: 'vmix' }, { verb: 'take', item, slot: slot(8) }, directTestContext);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.ok(openedAt !== undefined && shownAt !== undefined);
    assert.ok(shownAt - openedAt >= 995, `shown ${shownAt - openedAt} ms after the Browser opened the output`);
    assert.equal(fake.onChannel(8).title, 'NoaCG Evening News');
  } finally {
    vmix.close();
    await fake.stop();
  }
});

test('#2292: a new Browser that never opens the output is not put on the overlay', async () => {
  const fake = await startFakeVmix({ navigate: false });
  try {
    await withBridge(createVmixAdapter({ port: fake.port }), async (post) => {
      const r = await act(post, { verb: 'take', item, slot: slot(8) });
      assert.equal(r.ok, false);
      assert.equal(r.error.code, 'refused');
      assert.equal(r.error.browserAdded, true);
      assert.match(r.error.detail, /did not put it on overlay 8\. vMix had not started loading the NoaCG output/);
      assert.equal(fake.onChannel(8), undefined);
      assert.deepEqual(fake.functions.map(fn => fn.name), ['AddInput', 'SetInputName']);
      const again = await act(post, { verb: 'take', item, slot: slot(8) });
      assert.match(again.error.detail, /cannot verify the current vMix Browser page/, 'the added Browser stays recorded');
    });
  } finally {
    await fake.stop();
  }
});

test('AC-4: an output added and then not read back is uncertain, never unreachable', async () => {
  const fake = await startFakeVmix({
    hook: (line, sock) => {
      if (line === 'XML' && fake.functions.some((f) => f.name === 'AddInput')) {
        sock.destroy();
        return true;
      }
      return false;
    },
  });
  try {
    const r = await createVmixAdapter({ port: fake.port }).act({ adapter: 'vmix' }, { verb: 'take', item, slot: slot(8) }, directTestContext);
    assert.equal(r.error.code, 'uncertain');
    assert.equal(r.error.browserAdded, undefined);
    assert.match(r.error.detail, /could not identify one new output input/);
  } finally {
    await fake.stop();
  }
});

test('AC-4: a concurrent foreign Browser is ignored while the exact marker is delayed', async () => {
  let manual;
  const addition = Promise.withResolvers();
  const fake = await startFakeVmix({
    addDelayMs: 400,
    hook(line) {
      if (line.startsWith('FUNCTION AddInput ')) {
        manual = fake.add('Browser', 'Browser noacg.studio');
        const alias = addedUrl(line);
        fake.add('Browser', 'Browser ' + alias.hostname + '.unrelated');
        addition.resolve(alias);
      }
      return false;
    },
  });
  try {
    await withBridge(createVmixAdapter({ port: fake.port }), async (post, base) => {
      const take = act(post, { verb: 'take', item, slot: slot() });
      const alias = await addition.promise;
      assert.equal((await aliasRequest(base, alias)).headers.location, OUTPUT, 'the Browser can navigate before readback');
      const reply = await take;
      assert.equal(reply.ok, true, JSON.stringify(reply));
      assert.notEqual(fake.onChannel(8).key, manual.key);
      assert.equal(manual.title, 'Browser noacg.studio');
      assert.equal(aliasDestination(fake.onChannel(8)), OUTPUT);
    });
  } finally {
    await fake.stop();
  }
});

test('AC-4: generic OK and a sole foreign Browser cannot grant ownership', async () => {
  let alias;
  let manual;
  const fake = await startFakeVmix({
    hook(line, socket) {
      if (!line.startsWith('FUNCTION AddInput ')) return false;
      alias = addedUrl(line);
      manual = fake.add('Browser', 'Browser noacg.studio');
      socket.write('FUNCTION OK Completed\r\n');
      return true;
    },
  });
  try {
    await withBridge(createVmixAdapter({ port: fake.port }), async (post, base) => {
      const result = await act(post, { verb: 'take', item, slot: slot() });
      assert.equal(result.error.code, 'uncertain');
      assert.equal(fake.inputs.length, 1);
      assert.equal(manual.title, 'Browser noacg.studio');
      assert.equal(fake.onChannel(8), undefined);
      assert.deepEqual(fake.functions, []);
      assert.equal((await aliasRequest(base, alias)).status, 403);
      fake.overlays.set(8, manual.key);
      const state = await post('/state', { target: { adapter: 'vmix' }, outputUrl: OUTPUT });
      assert.equal(state.overlays[7].ownsOutput, false);
    });
  } finally {
    await fake.stop();
  }
});

test('AC-4: malformed and duplicate input or overlay rows cannot authorize a command', async () => {
  const template = (rows, overlays) => '<vmix><version>29.0.0.49</version><edition>Trial</edition><inputs>' + rows + '</inputs><overlays>' + overlays + '</overlays></vmix>';
  const key = '913caefe-1c82-4548-85c5-fecde6369290';
  const input = (id, number) => '<input key="' + id + '" number="' + number + '" type="Browser" title="Browser marker" />';
  for (const bad of [
    input('bad', 1), input(key, '0x1'), 'stray' + input(key, 1), '<group>' + input(key, 1) + '</group>',
    '<![CDATA[stray]]>', input(key, 1).replace('Browser marker', '&#99999999;'),
    input(key, 1).replace('Browser marker', '&unknown;'), input(key, 1).replace('Browser marker', '&#0;'),
  ]) assert.equal(parseVmixXml(template(bad, '<overlay number="8" />')), undefined, bad);
  assert.equal(parseVmixXml(template(input(key, 1), '<overlay number="8" />').replace('<vmix>', '<vmix>stray')), undefined);
  assert.equal(parseVmixXml(template(input(key, 1) + input('', 2), '<overlay number="8" />')), undefined);
  assert.equal(parseVmixXml(template(input(key, 1) + input(key.toUpperCase(), 2), '<overlay number="8" />')), undefined);
  assert.equal(parseVmixXml(template(input(key, 1), '<overlay number="8" /><overlay number="8" />')), undefined);
  assert.equal(parseVmixXml(template(input(key, 1), '<overlay number="8">broken</overlay>')), undefined);
  assert.equal(parseVmixXml(template(input(key, 1), '<overlay number="8">')), undefined);
  assert.equal(parseVmixXml(template(input(key, 1).replace(' />', '>'), '<overlay number="8" />')), undefined);
  assert.equal(parseVmixXml(template(input(key, 1).replace(' key=', ' key="duplicate" key='), '<overlay number="8" />')), undefined);
  assert.equal(parseVmixXml(template(input(key, 1), '<overlay number="8" number="7" />')), undefined);
  assert.equal(parseVmixXml(template(input(key, 1), '<overlay number="8" />').replace('29.0.0.49', 'unknown')), undefined);
  const all = Array.from({ length: 8 }, (_, i) => '<overlay number="' + (i + 1) + '" />').join('');
  assert.equal(parseVmixXml(template(input(key, 1), all + '</overlays><overlays><overlay number="8">1</overlay>')), undefined);
  const nested = template(input(key, 1).replace(' />', '><overlays>' + all + '</overlays></input>'), '<overlay number="8">1</overlay>');
  assert.equal(parseVmixXml(nested).overlays.get(8), 1);
  const fake = await startFakeVmix({
    hook(line, socket) {
      if (line !== 'XML') return false;
      const body = template(input(key, 1), '<overlay number="1" />');
      socket.write('XML ' + Buffer.byteLength(body) + '\r\n' + body);
      return true;
    },
  });
  try {
    await withBridge(createVmixAdapter({ port: fake.port }), async post => {
      assert.equal((await post('/status', { target: { adapter: 'vmix' } })).vmix.overlays, 8);
      assert.equal((await post('/state', { target: { adapter: 'vmix' }, outputUrl: OUTPUT })).ok, false);
      const result = await act(post, { verb: 'take', item, slot: slot() });
      assert.match(result.error.detail, /did not identify the input on overlay 8/);
      assert.deepEqual(fake.functions, []);
    });
  } finally {
    await fake.stop();
  }
});

test('vMix input and overlay start tags consume attributes in order before a contiguous />', () => {
  const key = '913caefe-1c82-4548-85c5-fecde6369290';
  const input = '<input key="' + key + '" number="1" type="Browser" title="Browser marker" />';
  const overlay = '<overlay number="8">1</overlay>';
  const xml = (inputs = input, overlays = overlay) =>
    '<vmix><version>29.0.0.49</version><edition>Trial</edition><inputs>' + inputs + '</inputs><overlays>' + overlays + '</overlays></vmix>';
  for (const malformed of [
    input.replace('<input', '<input/').replace(' />', '></input>'),
    input.replace(' number=', ' / number=').replace(' />', '></input>'),
    input.replace('/>', '/ >'), input.replace('/>', '//>'),
    input.replace('" number=', '"number='), input.replace(' />', ' junk />'),
    input.replace(' key=', '\u00a0key='), input.replace('/>', '/\u00a0>'),
    input.replace(' />', '><layer unexpected junk /></input>'),
    input.replace(' />', '><layer /></input\u00a0>'),
    input.replace(' />', '><layer></input></layer>'),
  ]) assert.equal(parseVmixXml(xml(malformed)), undefined, malformed);
  for (const malformed of [
    overlay.replace('<overlay', '<overlay/'),
    overlay.replace('>1</overlay>', ' / >'),
    overlay.replace(' number=', '\u00a0number='),
    overlay.replace('>1</', '>\u00a01</'),
    overlay.replace('>1</', '>1<layer /></'),
  ]) assert.equal(parseVmixXml(xml(input, malformed)), undefined, malformed);
  assert.equal(parseVmixXml(xml().replace('</vmix>', '</vmix>\u00a0')), undefined);
  assert.equal(parseVmixXml(xml().replace('29.0.0.49', '\u00a029.0.0.49')), undefined);
  const formatted = xml(
    "<input \n\tkey = '" + key + "' type = 'Browser' number='1' title='Browser > / marker'>\n<layer index='1' />\n</input \t>",
    "<overlay \n number = '7'> \r\n</overlay \t><overlay number='8'> \n1\t </overlay>",
  );
  const parsed = parseVmixXml(formatted);
  assert.equal(parsed?.inputs[0].title, 'Browser > / marker');
  assert.deepEqual([...parsed.reportedOverlays], [7, 8]);
  assert.deepEqual([...parsed.overlays], [[8, 1]]);
});

for (const [fault, corrupt] of [
  ['missing overlay', xml => xml.replace('<overlay number="7" />', '')],
  ['changed edition', xml => xml.replace('<edition>Trial</edition>', '<edition>Basic HD</edition>')],
  ['malformed input start tag', xml => xml.replace('<input key=', '<input/ key=')],
]) {
  test('AC-4: AddInput cannot keep a key after ' + fault + ' during observation', async () => {
    const fake = await startFakeVmix({
      transformXml(xml) {
        if (!fake.functions.some(fn => fn.name === 'AddInput') || fake.functions.some(fn => fn.name === 'SetInputName')) return xml;
        return corrupt(xml);
      },
    });
    const outputs = vmixOutputStore();
    try {
      await withBridge(createVmixAdapter({ port: fake.port, outputs }), async (post, base) => {
        const result = await act(post, { verb: 'take', item, slot: slot() });
        assert.equal(result.error?.code, 'uncertain', JSON.stringify(result));
        assert.deepEqual(fake.functions.map(fn => fn.name), ['AddInput']);
        assert.deepEqual((await outputs.read(fake.port)).keys, {});
        const alias = addedUrl(fake.lines.find(line => line.startsWith('FUNCTION AddInput ')));
        assert.equal((await aliasRequest(base, alias)).status, 403);
        assert.equal(fake.onChannel(8), undefined);
      });
    } finally {
      await fake.stop();
    }
  });
}

test('AC-4: malformed XML after a valid marked observation leaves no durable ownership', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'noacg-vmix-xml-'));
  const file = join(folder, 'vmix-outputs.json');
  let observations = 0;
  const fake = await startFakeVmix({
    transformXml(xml) {
      if (!fake.functions.some(fn => fn.name === 'AddInput')) return xml;
      observations += 1;
      return observations === 1 ? xml : xml + '<!-- bad -- trailing comment -->';
    },
  });
  try {
    await withBridge(createVmixAdapter({ port: fake.port, outputs: vmixOutputStore(file) }), async (post, base) => {
      const result = await act(post, { verb: 'take', item, slot: slot() });
      assert.equal(result.error?.code, 'uncertain', JSON.stringify(result));
      assert.equal(observations, 2);
      assert.deepEqual(fake.functions.map(fn => fn.name), ['AddInput']);
      assert.equal(fake.onChannel(8), undefined);
      await assert.rejects(readFile(file), { code: 'ENOENT' });
      const alias = addedUrl(fake.lines.find(line => line.startsWith('FUNCTION AddInput ')));
      assert.equal((await aliasRequest(base, alias)).status, 403);
    });
  } finally {
    await fake.stop();
    await rm(folder, { recursive: true, force: true });
  }
});

test('AC-4: incomplete Out readback leaves the result uncertain and sends no other function', async () => {
  let afterOut = false;
  const fake = await startFakeVmix({
    hook(line) {
      if (line === 'FUNCTION OverlayInput8Out') afterOut = true;
      return false;
    },
    transformXml: xml => afterOut ? xml.replace('<overlay number="8" />', '') : xml,
  });
  try {
    await withBridge(createVmixAdapter({ port: fake.port }), async post => {
      assert.equal((await act(post, { verb: 'take', item, slot: slot() })).ok, true);
      const mark = fake.functions.length;
      const result = await act(post, { verb: 'out', item: { ...item, label: 'Renamed' }, slot: slot() });
      assert.equal(result.error?.code, 'uncertain', JSON.stringify(result));
      assert.deepEqual(fake.functions.slice(mark).map(fn => fn.name), ['OverlayInput8Out']);
    });
  } finally {
    await fake.stop();
  }
});

test('AC-4: overlay readback must still show the keyed Browser after In', async () => {
  const fake = await startFakeVmix({
    transformXml: xml => fake.functions.some(fn => fn.name === 'OverlayInput8In') ? xml.replace('type="Browser"', 'type="Image"') : xml,
  });
  try {
    await withBridge(createVmixAdapter({ port: fake.port }), async post => {
      const result = await act(post, { verb: 'take', item, slot: slot() });
      assert.equal(result.error?.code, 'uncertain', JSON.stringify(result));
      assert.equal(result.error.browserAdded, true);
      assert.match(result.error.detail, /added the Browser input.*could not confirm it/);
      assert.doesNotMatch(result.error.detail, /did not put it on overlay 8/);
      assert.deepEqual(fake.functions.map(fn => fn.name), ['AddInput', 'SetInputName', 'OverlayInput8In']);
    });
  } finally {
    await fake.stop();
  }
});

test('AC-4: an occupied overlay with unrecognized XML content cannot be replaced', async () => {
  const fake = await startFakeVmix({
    transformXml: xml => xml.replace(/(<overlay number="3">)(\d+)(<\/overlay>)/, '$1<![CDATA[$2]]>$3'),
  });
  const sponsor = fake.add('Image', 'Sponsor');
  fake.overlays.set(3, sponsor.key);
  try {
    await withBridge(createVmixAdapter({ port: fake.port }), async post => {
      const result = await act(post, { verb: 'take', item, slot: slot(3), expectedOverlayInput: null });
      assert.equal(result.ok, false);
      assert.equal(fake.onChannel(3), sponsor);
      assert.deepEqual(fake.functions, []);
    });
  } finally {
    await fake.stop();
  }
});

test('AC-4: an omitted other overlay cannot hide a Browser that went live during Load', async () => {
  let hide = false;
  const fake = await startFakeVmix({
    hook(line) {
      if (line.startsWith('FUNCTION SetInputName ')) {
        fake.overlays.set(8, fake.inputs.find(input => input.type === 'Browser').key);
        hide = true;
      }
      return false;
    },
    transformXml: xml => hide ? xml.replace(/<overlay number="8">[^<]+<\/overlay>/, '') : xml,
  });
  try {
    await withBridge(createVmixAdapter({ port: fake.port }), async post => {
      const result = await act(post, { verb: 'take', item, slot: slot(3), expectedOverlayInput: null });
      assert.equal(result.ok, false);
      assert.match(result.error.detail, /overlay 8/i);
      assert.equal(fake.onChannel(8), fake.inputs.find(input => input.type === 'Browser'));
      assert.equal(fake.onChannel(3), undefined);
      assert.deepEqual(fake.functions.map(fn => fn.name), ['AddInput', 'SetInputName']);
    });
  } finally {
    await fake.stop();
  }
});

test('AC-4: a kept key identifies overlay occupancy and cannot verify a Browser source', async () => {
  const fake = await startFakeVmix();
  try {
    await withBridge(createVmixAdapter({ port: fake.port }), async (post, base) => {
      const command = (verb, expectedOverlayInput) => act(post, {
        verb, item, slot: slot(), ...(verb === 'take' ? { expectedOverlayInput } : {}),
      });
      assert.equal((await command('take', null)).ok, true);
      const kept = fake.onChannel(8);
      const alias = new URL(kept.url);
      assert.equal((await aliasRequest(base, alias)).status, 302);
      kept.url = 'https://example.org/operator-page';
      const count = fake.inputs.length;

      const cases = [
        { verb: 'take', type: 'Browser', occupied: 8, functions: [], refusal: /cannot verify/ },
        { verb: 'take', type: 'Browser', occupied: 3, functions: [], refusal: /cannot verify/ },
        { verb: 'take', type: 'Browser', occupied: null, functions: [], refusal: /cannot verify/ },
        { verb: 'take', type: 'Image', occupied: 8, functions: [], refusal: /no longer a Browser/ },
        { verb: 'out', type: 'Browser', occupied: 8, functions: ['OverlayInput8Out'] },
        { verb: 'out', type: 'Browser', occupied: 3, functions: [] },
        { verb: 'out', type: 'Image', occupied: 8, functions: [] },
        { verb: 'clear', type: 'Browser', occupied: 8, functions: ['OverlayInput8Off'] },
        { verb: 'clear', type: 'Image', occupied: 8, functions: [] },
      ];
      for (const { verb, type, occupied, functions, refusal } of cases) {
        fake.overlays.clear();
        kept.type = type;
        if (occupied !== null) fake.overlays.set(occupied, kept.key);
        const mark = fake.functions.length;
        const state = await post('/state', { target: { adapter: 'vmix' }, outputUrl: OUTPUT });
        assert.equal(state.ok, true);
        assert.deepEqual(state.overlays.filter(row => row.ownsOutput).map(row => row.overlay),
          type === 'Browser' && occupied !== null ? [occupied] : []);
        const result = await command(verb, occupied === 8 ? kept.key : null);
        if (refusal) {
          assert.equal(result.error?.code, 'refused');
          assert.match(result.error.detail, refusal);
          assert.equal(state.loadProblem, result.error.detail);
        } else assert.equal(result.ok, true, JSON.stringify({ verb, type, occupied, result }));
        assert.deepEqual(fake.functions.slice(mark).map(fn => fn.name), functions);
        assert.equal(fake.inputs.length, count);
        assert.equal(kept.title, 'NoaCG Evening News');
        assert.equal(kept.url, 'https://example.org/operator-page');
        assert.equal(fake.onChannel(8), occupied === 8 && functions.length === 0 ? kept : undefined);
      }
    });
  } finally {
    await fake.stop();
  }
});

test('AC-4: a same-named input is never adopted, even when it is a Browser', async () => {
  const fake = await startFakeVmix();
  const manual = fake.add('Browser', 'NoaCG Evening News');
  const image = fake.add('Image', 'NoaCG Evening News (2)');
  try {
    await withBridge(createVmixAdapter({ port: fake.port }), async (post) => {
      fake.overlays.set(8, manual.key);
      assert.equal((await act(post, { verb: 'out', item, slot: slot() })).ok, true);
      assert.equal(fake.onChannel(8), manual);
      assert.deepEqual(fake.functions, []);
      const loaded = await act(post, { verb: 'take', item, slot: slot() });
      assert.equal(loaded.ok, true, JSON.stringify(loaded));
      const output = fake.onChannel(8);
      assert.equal(output.title, 'NoaCG Evening News (3)');
      assert.equal(aliasDestination(output), OUTPUT);
      assert.notEqual(output.key, manual.key);
      assert.notEqual(output.key, image.key);
      assert.ok(fake.functions.filter(f => f.params.Input).every(f => f.params.Input === output.key));
    });
  } finally {
    await fake.stop();
  }
});

test('AC-4: scoped state and Unload use the persisted key, and a missing key is replaced', async () => {
  const fake = await startFakeVmix();
  const dir = await mkdtemp(join(tmpdir(), 'noacg-vmix-output-'));
  const file = join(dir, 'vmix-outputs.json');
  const makeAdapter = () => createVmixAdapter({ port: fake.port, outputs: vmixOutputStore(file) });
  const renamed = { ...item, label: 'Morning News', name: OUTPUT.replace('name=vMix', 'name=Overlay%208') };
  let key;
  let alias;
  let bridgePort;
  try {
    await withBridge(makeAdapter(), async (post, base) => {
      assert.equal((await act(post, { verb: 'take', item, slot: slot() })).ok, true);
      key = fake.onChannel(8).key;
      alias = new URL(fake.onChannel(8).url);
      bridgePort = Number(new URL(base).port);
    });
    await withBridge(makeAdapter(), async (post, base) => {
      assert.equal((await aliasRequest(base, alias)).headers.location, OUTPUT);
      const reading = async outputUrl => (await post('/state', { target: { adapter: 'vmix' }, outputUrl })).overlays[7];
      assert.equal((await reading(renamed.name)).ownsOutput, true);
      assert.equal((await reading(OUTPUT.replace('abc123', 'someone-else'))).ownsOutput, false);
      assert.equal((await reading(OUTPUT.replace('noacg.studio', 'example.invalid'))).ownsOutput, false);
      const secondOverlay = await act(post, { verb: 'take', item: renamed, slot: slot(3) });
      assert.match(secondOverlay.error.detail, /cannot verify the current vMix Browser page/);
      assert.equal(fake.onChannel(3), undefined);
      assert.equal((await act(post, { verb: 'out', item: renamed, slot: slot() })).ok, true);
      assert.equal(fake.onChannel(8), undefined);
      assert.equal(fake.inputs.find(input => input.key === key).title, 'NoaCG Evening News');
      assert.equal(fake.functions.at(-1).name, 'OverlayInput8Out');
      assert.equal(fake.functions.filter(f => f.name === 'SetInputName').length, 1);

      fake.inputs.splice(fake.inputs.findIndex(input => input.key === key), 1);
      assert.equal((await act(post, { verb: 'take', item: renamed, slot: slot() })).ok, true);
      const replacement = fake.onChannel(8);
      assert.notEqual(replacement.key, key);
      assert.equal(replacement.title, 'NoaCG Morning News');
      const saved = await readFile(file, 'utf8');
      assert.ok(!saved.includes('abc123') && !saved.includes(key));
      assert.equal(JSON.parse(saved).ports[fake.port].keys[vmixOutputId(OUTPUT)], replacement.key);
      assert.equal((await aliasRequest(base, alias)).headers.location, OUTPUT, 'an older preset can still render');
      assert.equal((await aliasRequest(base, new URL(replacement.url))).headers.location, renamed.name);
    }, { port: bridgePort });
    await withBridge(makeAdapter(), async (_post, base) => {
      const otherPort = new URL(base).port;
      assert.equal((await aliasRequest(base, alias, { host: alias.hostname + ':' + otherPort })).status, 403);
    });
  } finally {
    await fake.stop();
    await rm(file, { force: true });
    await rmdir(dir);
  }
});


test('AC-4: a kept input that reappears during a replacement stops Load', async () => {
  let restored;
  let reappear;
  const fake = await startFakeVmix({
    hook(line) {
      if ((reappear === 'add' && line.startsWith('FUNCTION AddInput ')) ||
          (reappear === 'name' && line.startsWith('FUNCTION SetInputName '))) {
        fake.inputs.push(restored);
      }
      return false;
    },
  });
  const store = vmixOutputStore();
  const outputs = {
    ...store,
    async read(port) {
      if (reappear === 'read') fake.inputs.push(restored);
      return store.read(port);
    },
  };
  try {
    await withBridge(createVmixAdapter({ port: fake.port, outputs }), async post => {
      assert.equal((await act(post, { verb: 'take', item, slot: slot() })).ok, true);
      restored = fake.onChannel(8);
      assert.equal((await act(post, { verb: 'out', item, slot: slot() })).ok, true);
      const mark = fake.functions.length;
      fake.inputs.pop();
      reappear = 'read';
      const beforeAdd = await act(post, { verb: 'take', item, slot: slot() });
      assert.equal(beforeAdd.error?.code, 'refused');
      assert.equal(beforeAdd.error.browserAdded, undefined);
      assert.doesNotMatch(beforeAdd.error.detail, /added the Browser input/);
      assert.deepEqual(fake.functions.slice(mark), []);
      fake.inputs.pop();
      reappear = 'add';
      const beforeSave = await act(post, { verb: 'take', item, slot: slot() });
      assert.equal(beforeSave.error?.code, 'uncertain');
      assert.equal(beforeSave.error.browserAdded, true);
      assert.match(beforeSave.error.detail, /added the Browser input.*did not put it on overlay 8.*old input returned/);
      assert.deepEqual(fake.functions.slice(mark).map(fn => fn.name), ['AddInput']);
      assert.equal(fake.onChannel(8), undefined);
      assert.equal((await store.read(fake.port)).keys[vmixOutputId(OUTPUT)], restored.key);
      fake.inputs.length = 0;
      reappear = 'name';
      const afterSave = await act(post, { verb: 'take', item, slot: slot() });
      assert.equal(afterSave.error?.code, 'uncertain');
      assert.equal(afterSave.error.browserAdded, true);
      assert.match(afterSave.error.detail, /added the Browser input.*did not put it on overlay 8.*old input returned/);
      assert.deepEqual(fake.functions.slice(mark).map(fn => fn.name), ['AddInput', 'AddInput', 'SetInputName']);
      assert.equal(fake.onChannel(8), undefined);
      const current = fake.inputs.find(input => input.key !== restored.key);
      assert.equal((await store.read(fake.port)).keys[vmixOutputId(OUTPUT)], current.key);
    });
  } finally {
    await fake.stop();
  }
});

test('AC-4: a kept Browser on the old HTTP port refuses Load, but can still be unloaded', async () => {
  const fake = await startFakeVmix();
  const dir = await mkdtemp(join(tmpdir(), 'noacg-vmix-port-'));
  const file = join(dir, 'vmix-outputs.json');
  const makeAdapter = () => createVmixAdapter({ port: fake.port, outputs: vmixOutputStore(file) });
  const state = (post) => post('/state', { target: { adapter: 'vmix' }, outputUrl: OUTPUT });
  let oldPort;
  let newPort;
  let alias;
  try {
    await withBridge(makeAdapter(), async (post, base) => {
      assert.equal((await act(post, { verb: 'take', item, slot: slot() })).ok, true);
      oldPort = Number(new URL(base).port);
      newPort = await freePort();
      alias = new URL(fake.onChannel(8).url);
    });
    await withBridge(makeAdapter(), async (post, base) => {
      const alreadyOn = await state(post);
      const mark = fake.functions.length;
      const stillOn = await act(post, { verb: 'take', item, slot: slot() });
      assert.equal(stillOn.ok, false, JSON.stringify({ oldPort, newPort, stillOn }));
      assert.match(stillOn.error.detail, new RegExp('port ' + oldPort));
      assert.deepEqual(fake.functions.slice(mark), []);
      assert.equal(alreadyOn.overlays[7].ownsOutput, true);
      assert.equal(alreadyOn.loadProblem, stillOn.error.detail);
      assert.equal((await aliasRequest(base, alias, { host: alias.hostname + ':' + newPort })).status, 403);

      assert.equal((await act(post, { verb: 'out', item, slot: slot() })).ok, true);
      assert.deepEqual(fake.functions.slice(mark).map(f => f.name), ['OverlayInput8Out']);
      const foreign = fake.add('Browser', 'Another operator');
      fake.overlays.set(8, foreign.key);
      const take = await act(post, {
        verb: 'take', item: { ...item, label: 'Changed name' }, slot: slot(), expectedOverlayInput: foreign.key.toUpperCase(),
      });
      assert.equal(take.ok, false);
      assert.equal((await state(post)).loadProblem, take.error.detail);
      assert.equal(fake.onChannel(8).key, foreign.key);
      assert.deepEqual(fake.functions.slice(mark).map(f => f.name), ['OverlayInput8Out']);
    }, { port: newPort });
    await withBridge(makeAdapter(), async (post, base) => {
      const restored = await state(post);
      assert.match(restored.loadProblem, /cannot verify the current vMix Browser page/);
      assert.doesNotMatch(restored.loadProblem, /uses NoaCG Bridge port/);
      assert.equal((await aliasRequest(base, alias)).headers.location, OUTPUT);
      const mark = fake.functions.length;
      assert.equal((await act(post, { verb: 'take', item, slot: slot() })).error?.code, 'refused');
      assert.deepEqual(fake.functions.slice(mark), []);
    }, { port: oldPort });
  } finally {
    await fake.stop();
    await rm(file, { force: true });
    await rmdir(dir);
  }
});


test('AC-4: a dropped AddInput cannot grant ownership and retry uses a fresh address', async () => {
  let oldAlias;
  const fake = await startFakeVmix({
    hook(line, socket) {
      if (!oldAlias && line.startsWith('FUNCTION AddInput ')) {
        oldAlias = addedUrl(line);
        socket.destroy();
        return true;
      }
      return false;
    },
  });
  const dir = await mkdtemp(join(tmpdir(), 'noacg-vmix-orphan-'));
  const file = join(dir, 'vmix-outputs.json');
  const makeAdapter = () => createVmixAdapter({ port: fake.port, outputs: vmixOutputStore(file) });
  let bridgePort;
  try {
    await withBridge(makeAdapter(), async (post, base) => {
      assert.equal((await act(post, { verb: 'take', item, slot: slot() })).error.code, 'uncertain');
      assert.equal(fake.lines.filter(line => line.startsWith('FUNCTION AddInput ')).length, 1);
      assert.equal((await aliasRequest(base, oldAlias)).status, 403);
      bridgePort = Number(new URL(base).port);
    });
    const orphan = fake.add('Browser', 'Browser ' + oldAlias.hostname);
    await withBridge(makeAdapter(), async (post, base) => {
      assert.equal((await aliasRequest(base, oldAlias)).status, 403);
      assert.equal((await act(post, { verb: 'take', item, slot: slot() })).ok, true);
      assert.equal(fake.lines.filter(line => line.startsWith('FUNCTION AddInput ')).length, 2);
      const current = fake.onChannel(8);
      assert.notEqual(current.key, orphan.key);
      assert.notEqual(new URL(current.url).hostname, oldAlias.hostname);
      assert.equal(orphan.title, 'Browser ' + oldAlias.hostname);
      assert.equal((await aliasRequest(base, new URL(current.url))).headers.location, OUTPUT);
    }, { port: bridgePort });
  } finally {
    await fake.stop();
    await rm(file, { force: true });
    await rmdir(dir);
  }
});

test('AC-4: a take without time for complete input attribution sends no AddInput', async () => {
  const fake = await startFakeVmix();
  try {
    await withBridge(createVmixAdapter({ port: fake.port, timeoutMs: 3000 }), async post => {
      const result = await act(post, { verb: 'take', item, slot: slot() });
      assert.match(result.error.detail, /not enough time to add/);
      assert.deepEqual(fake.functions, []);
    });
  } finally {
    await fake.stop();
  }
});

for (const failedAt of ['naming', 'naming refusal', 'before Overlay In', 'In refusal', 'after Overlay In']) {
  test('AC-4: a failed Load reports the Browser already added ' + failedAt, async t => {
    const realNow = Date.now.bind(Date);
    let advance = 0;
    t.mock.method(Date, 'now', () => realNow() + advance);
    const fake = await startFakeVmix({
      transformXml(xml) {
        if (failedAt === 'before Overlay In' && fake.functions.some(f => f.name === 'SetInputName')) advance = 8000;
        return xml;
      },
      hook(line, socket) {
        if ((failedAt === 'naming refusal' && line.startsWith('FUNCTION SetInputName ')) ||
          (failedAt === 'In refusal' && line.startsWith('FUNCTION OverlayInput8In '))) {
          socket.write('FUNCTION ER Refused\r\n');
          return true;
        }
        if (failedAt === 'after Overlay In' && line.startsWith('FUNCTION OverlayInput8In ')) {
          socket.destroy();
          return true;
        }
        return false;
      },
    });
    const stored = vmixOutputStore();
    const outputs = {
      ...stored,
      async save(...args) {
        await stored.save(...args);
        if (failedAt === 'naming') advance = 8000;
      },
    };
    try {
      await withBridge(createVmixAdapter({ port: fake.port, outputs }), async post => {
        const reply = await act(post, { verb: 'take', item, slot: slot() });
        assert.equal(reply.ok, false);
        const refusal = failedAt.endsWith('refusal');
        assert.equal(reply.error.code, failedAt === 'after Overlay In' ? 'uncertain' : refusal ? 'refused' : 'unreachable');
        if (refusal) assert.equal(reply.error.raw, 'FUNCTION ER Refused');
        assert.equal(reply.error.browserAdded, true);
        assert.match(reply.error.detail, /added the Browser input/);
        assert.doesNotMatch(reply.error.detail, /Nothing changed/);
        assert.equal(fake.inputs.length, 1);
        assert.equal((await outputs.read(fake.port)).keys[vmixOutputId(OUTPUT)], fake.inputs[0].key);
        assert.equal(fake.onChannel(8), undefined);
        const sent = fake.lines.filter(line => line.startsWith('FUNCTION ')).map(line => line.split(' ')[1]);
        assert.deepEqual(sent, [
          'AddInput', ...(failedAt === 'naming' ? [] : ['SetInputName']),
          ...(['In refusal', 'after Overlay In'].includes(failedAt) ? ['OverlayInput8In'] : []),
        ]);
        if (failedAt === 'after Overlay In') {
          assert.match(reply.error.detail, /may have acted/);
          assert.doesNotMatch(reply.error.detail, /did not put it on overlay 8/);
        } else {
          assert.match(reply.error.detail, /did not put it on overlay 8/);
        }
      });
    } finally {
      await fake.stop();
    }
  });
}

test('AC-1 and AC-4: a missing or blank edition cannot authorize placeholder overlays', async () => {
  let edition = '';
  const fake = await startFakeVmix({
    edition: 'Basic HD',
    transformXml: xml => xml.replace('<edition>Basic HD</edition>', edition),
  });
  try {
    await withBridge(createVmixAdapter({ port: fake.port }), async post => {
      for (edition of ['', '<edition>   </edition>']) {
        assert.equal((await post('/status', { target: { adapter: 'vmix' } })).ok, false);
        assert.equal((await act(post, { verb: 'take', item, slot: slot(8) })).ok, false);
      }
      assert.deepEqual(fake.functions, []);
    });
  } finally {
    await fake.stop();
  }
});

test('the vMix greeting uses the remaining request budget without diagnosing a non-vMix port', async () => {
  const fake = await startFakeVmix({ greeting: null });
  try {
    const adapter = createVmixAdapter({ port: fake.port, timeoutMs: 50 });
    const result = await adapter.status({ adapter: 'vmix' });
    assert.equal(result.error.setup, undefined);
    assert.match(result.error.detail, /request deadline/);
    adapter.close();
  } finally {
    await fake.stop();
  }
});

test('a queued same-slot HTTP vMix action uses its original deadline', async t => {
  const command = Promise.withResolvers();
  const second = Promise.withResolvers();
  const fake = await startFakeVmix({
    hook(line, socket) {
      if (line !== 'FUNCTION OverlayInput8Out') return false;
      fake.overlays.delete(8);
      command.resolve(socket);
      return true;
    },
  });
  const output = fake.add('Browser', 'NoaCG Evening News');
  fake.overlays.set(8, output.key);
  const outputs = vmixOutputStore();
  await outputs.save(fake.port, { keys: { [vmixOutputId(OUTPUT)]: output.key } });
  const memory = new SlotMemoryBank();
  const serial = memory.serial.bind(memory);
  let arrivals = 0;
  t.mock.method(memory, 'serial', (...args) => {
    if (++arrivals === 2) second.resolve();
    return serial(...args);
  });
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  try {
    await withBridge(createVmixAdapter({ port: fake.port, outputs }), async post => {
      const action = { verb: 'out', item, slot: slot(8) };
      const first = act(post, action);
      const socket = await command.promise;
      const queued = act(post, action);
      await second.promise;
      now += 7001;
      socket.write('FUNCTION OK Completed\r\n');
      const [sent, expired] = await Promise.all([first, queued]);
      assert.equal(sent.error.code, 'uncertain', 'the first Out was sent without confirmed readback');
      assert.equal(expired.error.code, 'unreachable');
      assert.equal(expired.error.setup, undefined);
      assert.match(expired.error.detail, /request deadline/);
      assert.deepEqual(fake.lines, ['XML', 'XML', 'FUNCTION OverlayInput8Out']);
    }, { memory });
  } finally {
    await fake.stop();
  }
});

for (const verb of ['out', 'take']) {
  test('AC-4: a queued reading cannot interleave with the final ' + verb + ' check', async () => {
    let armed = false;
    let reads = 0;
    let finalReadAt;
    let queuedReading;
    const target = { adapter: 'vmix' };
    const fake = await startFakeVmix({
      hook(line) {
        if (!armed) return false;
        if (verb === 'take' && line.startsWith('FUNCTION SetInputName ')) finalReadAt = fake.lines.length;
        if (line !== 'XML' || (verb === 'take' && finalReadAt === undefined)) return false;
        const finalRead = verb === 'out' ? 2 : 1;
        if (++reads === finalRead) queuedReading = verb === 'out' ? adapter.status(target) : adapter.overlays(target, OUTPUT);
        if (reads === finalRead + 1) fake.overlays.set(8, foreign.key);
        return false;
      },
      navigate: opensThrough(() => adapter),
    });
    const foreign = fake.add('Image', 'Operator sponsor');
    const adapter = createVmixAdapter({ port: fake.port });
    const take = { verb: 'take', item, slot: slot(8) };
    try {
      if (verb === 'out') assert.equal((await adapter.act(target, take, directTestContext)).ok, true);
      const start = fake.lines.length;
      armed = true;
      const result = await adapter.act(target, verb === 'take' ? { ...take, expectedOverlayInput: null } : { ...take, verb }, directTestContext);
      assert.equal((await queuedReading).ok, true);
      assert.equal(fake.onChannel(8), foreign);
      assert.equal(result.ok, verb === 'out');
      if (verb === 'take') assert.equal(result.error.code, 'uncertain');
      if (verb === 'out') {
        assert.deepEqual(fake.lines.slice(start), ['XML', 'XML', 'FUNCTION OverlayInput8Out', 'XML', 'XML']);
      } else {
        const key = fake.inputs.find(input => input.type === 'Browser').key;
        assert.deepEqual(fake.lines.slice(finalReadAt), ['XML', 'FUNCTION OverlayInput8In Input=' + key, 'XML', 'XML']);
        assert.deepEqual(fake.functions.map(fn => fn.name), ['AddInput', 'SetInputName', 'OverlayInput8In']);
      }
    } finally {
      adapter.close();
      await fake.stop();
    }
  });
}

for (const [problem, cause, code] of [
  ['malformed XML', /XML with something that is not its state/, 'refused'],
  ['selected overlay changed', /overlay 8 changed/, 'refused'],
  ['Browser renamed', /did not confirm the name/, 'uncertain'],
  ['Browser removed', /did not confirm the name/, 'uncertain'],
  ['Browser on another overlay', /Unload the Browser from vMix overlay 7/, 'refused'],
]) {
  test('AC-4: a prepared Load reports the Browser and preserves recovery after ' + problem, async () => {
    let browser;
    const fake = await startFakeVmix({
      hook(line) {
        if (line.startsWith('FUNCTION SetInputName ')) browser = fake.inputs.find(input => input.type === 'Browser');
        if (line !== 'XML' || !browser) return false;
        if (problem === 'selected overlay changed') fake.overlays.set(8, operator.key);
        if (problem === 'Browser renamed') browser.title = 'Operator title';
        if (problem === 'Browser removed') fake.inputs.pop();
        if (problem === 'Browser on another overlay') fake.overlays.set(7, browser.key);
        return false;
      },
      transformXml: xml => browser && problem === 'malformed XML'
        ? xml.replace('</vmix>', '<audio>&unknown;</audio></vmix>')
        : xml,
    });
    const operator = fake.add('Image', 'Live bug');
    const dir = await mkdtemp(join(tmpdir(), 'noacg-vmix-partial-'));
    const file = join(dir, 'vmix-outputs.json');
    const outputs = vmixOutputStore(file);
    try {
      await withBridge(createVmixAdapter({ port: fake.port, outputs }), async (post, base) => {
        const result = await act(post, { verb: 'take', item, slot: slot(), expectedOverlayInput: null });
        assert.equal(result.error.hop, 'target');
        assert.equal(result.error.code, code);
        assert.equal(result.error.browserAdded, true);
        assert.match(result.error.detail, /vMix added the Browser input.*did not put it on overlay 8/);
        assert.match(result.error.detail, cause);
        if (problem === 'malformed XML') assert.match(result.error.raw, /^XML \d+$/);
        assert.equal(fake.onChannel(8), problem === 'selected overlay changed' ? operator : undefined);
        assert.deepEqual(fake.functions.map(f => f.name), ['AddInput', 'SetInputName']);
        assert.equal((await vmixOutputStore(file).read(fake.port)).keys[vmixOutputId(OUTPUT)], browser.key);
        assert.equal((await aliasRequest(base, new URL(browser.url))).headers.location, OUTPUT);
      });
    } finally {
      await fake.stop();
      await rm(file, { force: true });
      await rmdir(dir);
    }
  });
}

test('a version-marked token only authorizes vMix /act and still needs the paired secret', async () => {
  const fake = await startFakeVmix();
  try {
    await withBridge(createVmixAdapter({ port: fake.port }), async post => {
      const target = { adapter: 'vmix' };
      const request = { target, action: { verb: 'take', item, slot: slot(), expectedOverlayInput: null } };
      const marked = VMIX_OUTPUT_TOKEN_PREFIX + 't';
      assert.equal((await post('/status', { target }, marked)).ok, false);
      assert.equal((await post('/act', { ...request, target: { adapter: 'casparcg', host: '127.0.0.1' } }, marked)).ok, false);
      assert.equal((await post('/act', request, VMIX_OUTPUT_TOKEN_PREFIX + 'wrong')).ok, false);
      assert.deepEqual(fake.functions, []);
      assert.equal((await post('/act', request, marked)).ok, true);
    });
  } finally {
    await fake.stop();
  }
});

test('AC-4: failed storage cannot acquire or rename an output', async () => {
  const fake = await startFakeVmix();
  const dir = await mkdtemp(join(tmpdir(), 'noacg-vmix-corrupt-'));
  const file = join(dir, 'vmix-outputs.json');
  const newer = '{"v":99,"ports":{},"redirects":{}}';
  try {
    await writeFile(file, newer);
    await withBridge(createVmixAdapter({ port: fake.port, outputs: vmixOutputStore(file) }), async post => {
      const result = await act(post, { verb: 'take', item, slot: slot() });
      assert.match(result.error.detail, /could not read or keep/);
      assert.deepEqual(fake.functions, []);
      assert.equal(await readFile(file, 'utf8'), newer);
    });
    const memory = vmixOutputStore();
    await withBridge(createVmixAdapter({ port: fake.port, outputs: {
      ...memory,
      save() { throw Error('Disk write failed after AddInput'); },
    } }), async (post, base) => {
      const result = await act(post, { verb: 'take', item, slot: slot() });
      assert.equal(result.error.code, 'uncertain');
      assert.equal(result.error.browserAdded, true);
      assert.match(result.error.detail, /added the Browser input.*did not put it on overlay 8.*could not keep the new input key/);
      assert.deepEqual(fake.functions.map(f => f.name), ['AddInput']);
      assert.equal(fake.onChannel(8), undefined);
      assert.equal((await aliasRequest(base, new URL(fake.inputs[0].url))).status, 403);
    });
  } finally {
    await fake.stop();
    await rm(file, { force: true });
    await rmdir(dir);
  }
});

test("AC-4: Take off and Clear act only when the channel holds the output, with the channel's own Out or Off", async () => {
  const fake = await startFakeVmix({ outDelayMs: 200, navigate: opensThrough(() => vmix) });
  const other = fake.add('Image', 'Sponsor bug');
  const vmix = createVmixAdapter({ port: fake.port });
  try {
    const t = { adapter: 'vmix' };
    // Nothing on the channel: already off, nothing sent.
    let r = await vmix.act(t, { verb: 'out', item, slot: slot(8) });
    assert.deepEqual([r.ok, r.raw], [true, 'already off: overlay 8 holds nothing']);
    // The operator's own input on the channel: left alone.
    fake.overlays.set(8, other.key);
    r = await vmix.act(t, { verb: 'out', item, slot: slot(8) });
    assert.deepEqual([r.ok, r.raw], [true, 'already off: overlay 8 holds "Sponsor bug"']);
    r = await vmix.act(t, { verb: 'clear', item, slot: slot(8) });
    assert.equal(r.ok, true);
    assert.equal(fake.onChannel(8), other);
    assert.deepEqual(fake.functions, []);
    // The output on it: Out with the channel's transition, Clear at once.
    r = await vmix.act(t, { verb: 'take', item, slot: slot(8) }, directTestContext);
    assert.equal(r.ok, true);
    const output = fake.onChannel(8);
    fake.functions.length = 0;
    r = await vmix.act(t, { verb: 'out', item, slot: slot(8) });
    assert.equal(r.ok, true);
    fake.overlays.set(8, output.key);
    r = await vmix.act(t, { verb: 'clear', item, slot: slot(8) });
    assert.equal(r.ok, true);
    assert.deepEqual(
      fake.functions.map((f) => f.name),
      ['OverlayInput8Out', 'OverlayInput8Off'],
    );
    // A channel this vMix does not have is refused after the one read that says so.
    const v28 = await startFakeVmix({ version: '28.0.0.42', edition: '4K' });
    const r28 = await createVmixAdapter({ port: v28.port }).act(t, { verb: 'take', item, slot: slot(5) });
    assert.match(r28.error.detail, /overlay channels 1 to 4/);
    assert.deepEqual(v28.lines, ['XML']);
    await v28.stop();
    vmix.close();
  } finally {
    await fake.stop();
  }
});

test('AC-4: a keyed Unload stays bound to the displayed Browser and overlay', async () => {
  let moveOnRead = false;
  let reads = 0;
  let key;
  const fake = await startFakeVmix({
    hook(line) {
      if (moveOnRead && line === 'XML' && ++reads === 2) {
        fake.overlays.delete(8);
        fake.overlays.set(3, key);
      }
      return false;
    },
  });
  try {
    await withBridge(createVmixAdapter({ port: fake.port }), async post => {
      const selected = slot(8);
      assert.equal((await act(post, { verb: 'take', item, slot: selected })).ok, true);
      key = fake.onChannel(8).key;
      const action = { verb: 'out', item, slot: selected, expectedOverlayInput: key.toUpperCase() };
      const mark = fake.functions.length;
      const other = '1a111111-aaaa-41aa-8aaa-aaaaaaaaaaaa';
      assert.match((await act(post, { ...action, expectedOverlayInput: other })).error?.detail, /overlay 8 changed/);
      assert.equal((await act(post, { ...action, expectedOverlayInput: null })).error?.code, 'usage');
      moveOnRead = true;
      assert.match((await act(post, action)).error?.detail, /overlay 8 changed/);
      assert.equal(fake.onChannel(3)?.key, key);
      assert.deepEqual(fake.functions.slice(mark), []);
      moveOnRead = false;
      assert.equal((await act(post, { ...action, slot: slot(3) })).ok, true);
      assert.deepEqual(fake.functions.slice(mark).map(fn => fn.name), ['OverlayInput3Out']);
    });
  } finally {
    await fake.stop();
  }
});

test('AC-4: a take, Take off or Clear without the production title sends nothing', async () => {
  const fake = await startFakeVmix();
  try {
    const vmix = createVmixAdapter({ port: fake.port });
    for (const action of [
      { verb: 'take', item: { kind: 'url', name: OUTPUT }, slot: slot(8) },
      { verb: 'out', slot: slot(8) },
      { verb: 'clear', slot: slot(8) },
    ]) {
      const r = await vmix.act({ adapter: 'vmix' }, action);
      assert.equal(r.error.code, 'usage', action.verb);
    }
    const r = await vmix.act({ adapter: 'vmix' }, { verb: 'take', item: { ...item, name: 'file:///C:/x.html' }, slot: slot(8) });
    assert.match(r.error.detail, /http or https/);
    assert.equal(fake.connections, 0);
  } finally {
    await fake.stop();
  }
});

// ── failure never airs anything ─────────────────────────────────────────────────────

test('every verb vMix cannot honour is refused before anything is sent', async () => {
  const fake = await startFakeVmix();
  try {
    const vmix = createVmixAdapter({ port: fake.port });
    const t = { adapter: 'vmix' };
    for (const action of [
      { verb: 'update', slot: slot(), data: { f0: 'x' } },
      { verb: 'next', slot: slot() },
      { verb: 'pause', slot: slot() },
      { verb: 'resume', slot: slot() },
      { verb: 'take', item, slot: slot(), imageFit: 'fit' },
      { verb: 'take', item: { kind: 'template', name: 'lower-third', label: TITLE }, slot: slot() },
      { verb: 'take', item: { kind: 'media', name: 'clip', label: TITLE }, slot: slot() },
      { verb: 'sequence', slot: slot(), entries: [] },
      { verb: 'ending', slot: slot(), item: { kind: 'media', name: 'clip' } },
    ]) {
      const r = await vmix.act(t, action);
      assert.equal(r.error.code, 'unsupported', `${action.verb} ${action.item?.kind ?? ''}`);
    }
    assert.equal((await vmix.list(t, 'template')).error.code, 'unsupported');
    assert.equal((await vmix.thumbnail(t, 'x')).error.code, 'unsupported');
    assert.equal(fake.connections, 0);
  } finally {
    await fake.stop();
  }
});

test('a connection dropped mid-function answers uncertain, nothing is resent, and the next request reconnects', async () => {
  let dropped = 0;
  const fake = await startFakeVmix({
    hook: (line, sock) => {
      if (line.startsWith('FUNCTION OverlayInput') && dropped === 0) {
        dropped += 1;
        sock.destroy();
        return true;
      }
      return false;
    },
  });
  try {
    await withBridge(createVmixAdapter({ port: fake.port }), async (post, base) => {
      const r = await act(post, { verb: 'take', item, slot: slot(8) });
      assert.equal(r.ok, false);
      assert.equal(r.error.code, 'uncertain');
      assert.match(r.error.detail, /look at vMix before trying again/);
      const status = await post('/status', { target: { adapter: 'vmix' } });
      assert.equal(status.ok, true);
      assert.equal(fake.connections, 2);
      assert.equal(fake.lines.filter((l) => l.startsWith('FUNCTION OverlayInput')).length, 1, 'never sent twice');
    });
  } finally {
    await fake.stop();
  }
});

test('FUNCTION replies accept bare status and fragmented UTF-8 text among event lines', async () => {
  const refusal = 'FUNCTION ER Entrée introuvable';
  const reply = Buffer.from('ACTS OK Overlay8 1 1\r\nTALLY OK 0120\r\n' + refusal + '\r\n');
  const eventSplit = reply.indexOf(0x0a);
  const split = reply.indexOf(0xc3) + 1;
  const fake = await startFakeVmix({
    hook(line, socket) {
      if (line === 'FUNCTION BareStatus') {
        socket.write('ACTS OK\r\nFUNCTION OK\r\n');
      } else {
        socket.write(reply.subarray(0, eventSplit));
        setTimeout(() => socket.write(reply.subarray(eventSplit, split)), 10);
        setTimeout(() => socket.write(reply.subarray(split, -1)), 20);
        setTimeout(() => socket.write(reply.subarray(-1)), 30);
      }
      return true;
    },
  });
  const conn = new VmixConnection(fake.port);
  try {
    assert.deepEqual(await conn.open(), { ok: true });
    assert.deepEqual(await conn.command('FUNCTION BareStatus', Infinity), { ok: true, status: 'OK', line: 'FUNCTION OK' });
    assert.deepEqual(await conn.command('FUNCTION WithText', Infinity), { ok: true, status: 'ER', line: refusal });
    assert.equal(fake.connections, 1);
  } finally {
    conn.close();
    await fake.stop();
  }
});

const invalidFunctionReplies = [
  ['unknown status', Buffer.from('FUNCTION UNKNOWN Completed\r\n')],
  ['bare LF', Buffer.from('FUNCTION OK\n')],
  ['embedded CR', Buffer.from('FUNCTION OK Completed\r\r\n')],
  ['invalid UTF-8', Buffer.concat([Buffer.from('FUNCTION OK '), Buffer.from([0xff]), Buffer.from('\r\n')])],
  ['tab before status', Buffer.from('FUNCTION\tOK\r\n')],
  ['double space before status', Buffer.from('FUNCTION  OK\r\n')],
  ['leading space', Buffer.from(' FUNCTION OK Completed\r\n')],
  ['leading tab', Buffer.from('\tFUNCTION ER Refused\r\n')],
  ['unexpected length header', Buffer.from('XML 64\r\n')],
  ['malformed ACTS framing', Buffer.from('ACTS OK Overlay8 1 1\n')],
  ['malformed TALLY status', Buffer.from('TALLY ER No tally\r\n')],
  ['oversized event detail', Buffer.from('ACTS OK ' + 'x'.repeat(64 * 1024) + '\r\n')],
];

for (const [fault, invalidReply] of invalidFunctionReplies) {
  test('AC-4: Load leaves placement uncertain after a FUNCTION reply with ' + fault, async () => {
    const fake = await startFakeVmix({
      hook(line, socket) {
        if (!line.startsWith('FUNCTION OverlayInput8In ')) return false;
        const key = new URLSearchParams(line.slice('FUNCTION OverlayInput8In '.length)).get('Input');
        fake.overlays.set(8, key);
        socket.write(Buffer.concat([invalidReply, Buffer.from('FUNCTION OK Completed\r\n')]));
        return true;
      },
    });
    try {
      await withBridge(createVmixAdapter({ port: fake.port }), async post => {
        const reply = await act(post, { verb: 'take', item, slot: slot() });
        assert.equal(reply.ok, false);
        assert.equal(reply.error.code, 'uncertain');
        assert.equal(reply.error.browserAdded, true);
        assert.match(reply.error.detail, /added the Browser input/);
        assert.match(reply.error.detail, /may have acted on it: look at vMix before trying again/);
        assert.doesNotMatch(reply.error.detail, /did not put it on overlay/);
        const key = fake.inputs[0].key;
        assert.equal(fake.onChannel(8)?.key, key);
        const dispatch = 'FUNCTION OverlayInput8In Input=' + key;
        assert.equal(fake.lines.at(-1), dispatch);
        assert.equal(fake.connections, 1);

        const state = await post('/state', { target: { adapter: 'vmix' }, outputUrl: item.name });
        assert.equal(state.ok, true);
        assert.equal(state.overlays[7].input.key, key);
        assert.equal(state.overlays[7].ownsOutput, true);
        assert.equal(fake.connections, 2);
        assert.equal(fake.lines.filter(line => line === dispatch).length, 1);
      });
    } finally {
      await fake.stop();
    }
  });
}

test('a function vMix never answers is uncertain after the reply wait, and a refusal is refused', async () => {
  const fake = await startFakeVmix({
    hook: (line, sock) => {
      if (line.startsWith('FUNCTION OverlayInput8In')) return true; // silence
      if (line.startsWith('FUNCTION OverlayInput7In')) {
        sock.write('FUNCTION ER Input not found\r\n');
        return true;
      }
      return false;
    },
    navigate: opensThrough(() => vmix),
  });
  const vmix = createVmixAdapter({ port: fake.port, replyMs: 300 });
  try {
    const r = await vmix.act({ adapter: 'vmix' }, { verb: 'take', item, slot: slot(8) }, directTestContext);
    assert.equal(r.error.code, 'uncertain');
    const other = { ...item, name: item.name.replace('abc123', 'other-production') };
    const er = await vmix.act({ adapter: 'vmix' }, { verb: 'take', item: other, slot: slot(7) }, directTestContext);
    assert.equal(er.error.code, 'refused');
    assert.match(er.error.detail, /FUNCTION ER Input not found/);
    vmix.close();
  } finally {
    await fake.stop();
  }
});

test('vMix closing reads not-running until it is back', async () => {
  const fake = await startFakeVmix();
  const vmix = createVmixAdapter({ port: fake.port });
  assert.equal((await vmix.status({ adapter: 'vmix' })).ok, true);
  await fake.stop();
  const closed = await vmix.status({ adapter: 'vmix' });
  assert.equal(closed.error.setup, 'not-running');
  const back = await startFakeVmix({ port: fake.port });
  try {
    assert.equal((await vmix.status({ adapter: 'vmix' })).ok, true);
  } finally {
    vmix.close();
    await back.stop();
  }
});

test('one connection serves every reading and every action, with subscription lines between replies', async () => {
  // As measured: an overlay line arrives before the FUNCTION OK of the call that caused it.
  const fake = await startFakeVmix({ actsAlways: true });
  fake.add('Image', 'Sponsor bug');
  try {
    await withBridge(createVmixAdapter({ port: fake.port }), async (post) => {
      const loaded = await act(post, { verb: 'take', item, slot: slot(8) });
      assert.equal(loaded.ok, true);
      assert.equal(loaded.v, 2);
      assert.match(loaded.raw, /OverlayInput8In OK/);
      assert.ok(Number.isSafeInteger(loaded.generation));
      const state = await post('/state', { target: { adapter: 'vmix' }, outputUrl: item.name });
      assert.equal(state.ok, true);
      assert.equal(state.v, 2);
      assert.equal(state.session, loaded.session);
      assert.ok(Number.isSafeInteger(state.observedAt));
      assert.deepEqual(state.vmix, { version: '29.0.0.49', edition: 'Trial', overlays: 8, inputs: 2 });
      assert.equal(state.overlays.length, state.vmix.overlays);
      assert.equal(state.overlays[7].ownsOutput, true);
      assert.deepEqual(state.overlays[7].input, { key: fake.onChannel(8).key, number: 2, title: 'NoaCG Evening News', type: 'Browser' });
      assert.equal(state.overlays[0].input, undefined);
      assert.deepEqual(state.linked, []);
      await Promise.all([post('/state', { target: { adapter: 'vmix' } }), post('/status', { target: { adapter: 'vmix' } }), act(post, { verb: 'out', item, slot: slot(8) })]);
      assert.equal(fake.onChannel(8), undefined);
      assert.equal(fake.connections, 1);
    });
  } finally {
    await fake.stop();
  }
});

// V3's reference model is the operator's observable list: append the requested path, observe its
// selected occurrence running, then remove only the prefix. It never derives state from an ACK.
import { createVmixMedia } from '../dist/playout/vmixMedia.js';

async function playerFixture(t, fakeOptions = {}, adapterOptions = {}, mediaOptions = {}) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'noacg-vmix-player-')));
  for (const name of ['clip A.mp4', 'clip B.mp4', 'still.png', 'sting.wav']) await writeFile(join(root, name), 'fixture');
  const { persisted, ...options } = mediaOptions;
  const setupFile = persisted ? join(root, 'vmix-setup.json') : options.file;
  const media = createVmixMedia({ defaultFolder: async () => root, ...options, file: setupFile });
  const fake = await startFakeVmix(fakeOptions);
  const adapter = createVmixAdapter({ port: fake.port, media, ...adapterOptions });
  t.after(async () => { adapter.close(); await fake.stop(); await rm(root, { recursive: true, force: true }); });
  const target = { adapter: 'vmix', port: fake.port };
  const player = (name = 'clips') => ({ adapter: 'vmix', player: name });
  const take = (name, extra = {}) => adapter.act(target, { verb: 'take', slot: player(name === 'sting.wav' ? 'audio' : 'clips'), item: { kind: 'media', name }, cueId: 'cue:' + name, ...extra });
  return { root, fake, adapter, target, player, take, media, setupFile };
}

test('AC-8: Take configures one keyed player and its full list, then replaces without clearing it first', async t => {
  const selectedAtPlay = [];
  const loopAtSelect = [];
  const { fake, adapter, target, player, take, root } = await playerFixture(t, {
    selectDelayMs: 180,
    loopDelayMs: 180,
    afterFunction(name) {
      if (name === 'SelectIndex') loopAtSelect.push(fake.inputs[0].loop);
      if (name === 'Play') selectedAtPlay.push(fake.inputs[0].selectedIndex);
      return false;
    },
  });
  const first = await take('clip A.mp4', { loop: true });
  assert.equal(first.ok, true, JSON.stringify(first));
  const clips = fake.inputs.find(input => input.title === 'NoaCG Clips');
  assert.equal(clips.type, 'VideoList');
  for (const setting of ['autoPlay', 'autoPause', 'autoRestart', 'autoPlayNext']) assert.equal(clips[setting], false);
  assert.equal(clips.loop, true);
  assert.equal(clips.alpha, 255);
  const second = await take('clip B.mp4');
  assert.equal(second.ok, true, JSON.stringify(second));
  assert.notEqual(first.instance, second.instance);
  assert.deepEqual(selectedAtPlay, [1, 2]);
  assert.deepEqual(loopAtSelect, [true, false]);
  const settings = fake.functions.filter(fn => /^(AutoPlayNextOff|ListAdd|LoopOn|LoopOff|SetAlpha|SelectIndex|Play)$/.test(fn.name));
  assert.deepEqual(settings.map(fn => fn.name), [
    'AutoPlayNextOff',
    'AutoPlayNextOff', 'ListAdd', 'LoopOn', 'SetAlpha', 'SelectIndex', 'Play',
    'AutoPlayNextOff', 'ListAdd', 'LoopOff', 'SetAlpha', 'SelectIndex', 'Play',
  ]);
  assert.equal(fake.inputs.filter(input => input.type === 'VideoList').length, 1);
  assert.equal(clips.loop, false);
  assert.deepEqual(clips.list, [join(root, 'clip B.mp4')]);
  assert.equal(clips.selectedIndex, 1);
  assert.equal(clips.state, 'Running');
  assert.equal(fake.functions.some(fn => fn.name === 'ListRemoveAll'), false);
  assert.equal(fake.functions.filter(fn => fn.name === 'AddInput').length, 1);
  assert.equal(fake.functions.filter(fn => fn.name === 'SetAlpha').length, 2);
  assert.ok(fake.functions.filter(fn => fn.params.Input).every(fn => GUID.test(fn.params.Input)));
  assert.ok(fake.functions.every(fn => /^(AddInput|SetInputName|AutoPlayOff|AutoPauseOff|AutoRestartOff|AutoPlayNextOff|LoopOn|LoopOff|SetAlpha|SetVolume|SetGain|ListAdd|SelectIndex|Play|ListRemove)$/.test(fn.name)));
  const paused = await adapter.act(target, { verb: 'pause', slot: player() });
  assert.equal(paused.ok, true);
  const pausedState = await adapter.overlays(target);
  const state = pausedState.value.players.find(row => row.player === 'clips');
  assert.equal(state.file, 'clip B.mp4');
  assert.equal(state.position, 0);
  assert.equal(state.segment.length, 4);
  assert.equal(state.paused, true);
  assert.equal(state.loop, false);
  assert.equal(state.cueId, 'cue:clip B.mp4');
  assert.equal(state.instance, second.instance);
  assert.equal(state.generation, paused.generation);
  assert.equal((await adapter.act(target, { verb: 'resume', slot: player() })).ok, true);
  for (const ending of ['loop', 'hold']) {
    assert.equal((await adapter.act(target, { verb: 'ending', slot: player(), item: { kind: 'media', name: 'clip B.mp4' }, playback: { end: ending } })).ok, true);
    assert.equal(clips.loop, ending === 'loop');
  }
  const out = await adapter.act(target, { verb: 'out', slot: player() });
  assert.equal(out.ok, true);
  assert.deepEqual(fake.functions.slice(-2).map(fn => fn.name), ['Pause', 'ListRemoveAll']);
  assert.deepEqual(clips.list, []);
  assert.equal((await adapter.overlays(target)).value.players.find(row => row.player === 'clips').producer, 'empty');
  assert.equal(fake.connections, 1);
});

test('vMix player state attests an in-root alias and does not attest it after a retarget', async t => {
  let selectedFolder;
  const { adapter, fake, target, take, media, root } = await playerFixture(t, {}, {}, { picker: async () => selectedFolder });
  for (const dir of ['Original', 'Other']) {
    await mkdir(join(root, dir));
    await writeFile(join(root, dir, 'Reel.mp4'), 'fixture');
  }
  const alias = join(root, 'Alias');
  const link = dir => fs.symlink(join(root, dir), alias, process.platform === 'win32' ? 'junction' : 'dir');
  await link('Original');
  assert.ok((await media.list(fake.port, 'Alias')).some(item => item.name === 'Alias/Reel.mp4'));
  const playing = await take('Alias/Reel.mp4', { cueId: 'vmix:["show","cue"]' });
  assert.equal(playing.ok, true);
  const state = async () => (await adapter.overlays(target)).value.players?.find(row => row.player === 'clips');
  assert.deepEqual((({ file, playerSource, instance, cueId }) => ({ file, playerSource, instance, cueId }))(await state()), {
    file: 'Original/Reel.mp4', playerSource: 'Alias/Reel.mp4', instance: playing.instance, cueId: 'vmix:["show","cue"]',
  });
  const input = fake.inputs[0];
  const list = input.list;
  input.list = undefined;
  assert.equal(await state(), undefined, 'malformed selected list is unavailable');
  input.list = list;
  assert.equal((await state()).instance, playing.instance, 'an ambiguous reading did not erase the saved occurrence');
  selectedFolder = join(root, 'Other');
  await adapter.chooseFolder(target);
  assert.equal((await state()).instance, undefined);
  selectedFolder = root;
  await adapter.chooseFolder(target);
  assert.equal((await state()).instance, playing.instance, 'restoring the root reattests the unchanged native occurrence');
  await fs.unlink(alias);
  await link('Other');
  const foreign = await state();
  assert.equal(foreign.file, 'Original/Reel.mp4');
  assert.equal(foreign.playerSource, undefined);
  assert.equal(foreign.instance, undefined);
  assert.equal(foreign.cueId, undefined);
});

test('vMix V5 transport rechecks the occurrence between Pause and clearing the list', async t => {
  let replace;
  const { adapter, fake, target, player, take, root } = await playerFixture(t, { afterFunction(name) {
    if (name === 'Pause') replace?.();
  } });
  const playing = await take('clip A.mp4');
  assert.equal(playing.ok, true);
  replace = () => {
    fake.inputs[0].list = [join(root, 'clip B.mp4')];
    fake.inputs[0].selectedIndex = 1;
  };
  const result = await adapter.act(target, readAction({ action: {
    verb: 'out-player-held', slot: player(), expectedPlayerInstance: playing.instance,
  } }));
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'uncertain');
  assert.equal(fake.functions.at(-1).name, 'Pause');
  assert.deepEqual(fake.inputs[0].list, [join(root, 'clip B.mp4')]);
});

test('vMix V5 Pause and Resume require and check the exact selected instance', async t => {
  const { adapter, fake, target, player, take } = await playerFixture(t);
  const first = await take('clip A.mp4');
  const second = await take('clip A.mp4');
  assert.ok(first.ok && second.ok && first.instance !== second.instance);
  for (const verb of ['pause', 'resume']) {
    assert.throws(() => readAction({ action: { verb, slot: player(), expectedPlayerInstance: second.instance } }), /expected playback instance/);
    const called = fake.functions.length;
    for (const kind of ['template', 'url']) {
      const unsupported = await adapter.act(target, readAction({ action: {
        verb: verb + '-player-held', slot: player(), expectedPlayerInstance: second.instance, item: { kind, name: 'not media' },
      } }));
      assert.equal(unsupported.error.code, 'unsupported');
      assert.equal(fake.functions.length, called);
    }
    const stale = await adapter.act(target, readAction({ action: {
      verb: verb + '-player-held', slot: player(), expectedPlayerInstance: first.instance,
    } }));
    assert.equal(stale.ok, false);
    assert.equal(fake.functions.length, called);
    const current = await adapter.act(target, readAction({ action: {
      verb: verb + '-player-held', slot: player(), expectedPlayerInstance: second.instance,
    } }));
    assert.equal(current.ok, true);
    assert.equal(fake.functions.at(-1).name, verb === 'pause' ? 'Pause' : 'Play');
  }
});

test('vMix V5 guarded Pause and Resume cannot confirm an occurrence that restarted during the function', async t => {
  for (const verb of ['pause', 'resume']) await t.test(verb, async t => {
    let rewind = false;
    const { adapter, fake, target, player, take } = await playerFixture(t, { afterFunction(name) {
      if (rewind && name === (verb === 'pause' ? 'Pause' : 'Play')) fake.inputs[0].position = 1000;
    } });
    const playing = await take('clip A.mp4');
    assert.equal(playing.ok, true);
    fake.inputs[0].duration = 6000;
    fake.inputs[0].position = 5000;
    rewind = true;
    const result = await adapter.act(target, readAction({ action: {
      verb: verb + '-player-held', slot: player(), expectedPlayerInstance: playing.instance,
    } }));
    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'uncertain');
    const row = (await adapter.overlays(target)).value.players.find(row => row.player === 'clips');
    assert.equal(row.instance, undefined, 'a fresh read cannot revive the discontinuous instance');
    assert.equal(row.position, 1);
  });
});

test('native vMix duration gaps preserve the Studio cue and its first completed observation', async t => {
  await import('../../scripts/lib/tsResolve.mjs');
  const { PLAYOUT_DEFAULTS, readVmixPlayers, testVmix } = await import('../../src/control/playoutLink.ts');
  const { NO_OWNERSHIP, applyVmixReading, clipClock, vmixCueIdentity } = await import('../../src/control/serverState.ts');
  const { adapter, fake, target, player } = await playerFixture(t);
  const slot = player();
  const item = { id: 'media', kind: 'media', adapter: 'vmix', mediaKind: 'movie', name: 'clip A.mp4' };
  const cue = { id: 'opening', source: 'playout', sourceId: item.id, label: 'Opening' };
  const ctx = { showId: 'show-A', cues: [cue], items: [item], slotOf: () => slot };
  let parts = { ownership: NO_OWNERSHIP, timing: {} };
  await withBridge(adapter, async (post, base) => {
    const settings = { ...PLAYOUT_DEFAULTS, agentUrl: base, agentToken: 't' };
    assert.equal((await testVmix(settings)).result?.state, 'ok');
    const take = await act(post, { verb: 'take', slot, item, cueId: vmixCueIdentity(ctx.showId, cue.id, item.id) }, target.port);
    assert.equal(take.ok, true, JSON.stringify(take));
    const input = fake.inputs[0];
    async function apply(now) {
      const { reply, result } = await readVmixPlayers(settings, 'timed');
      assert.ok(reply, JSON.stringify(result));
      const row = reply.players.find(reading => reading.player === 'clips');
      parts = applyVmixReading(parts, row, reply.session, { ...ctx, now });
      return row;
    }
    input.position = 2500;
    assert.equal((await apply(10)).instance, take.instance);
    assert.equal(parts.ownership.onAir[item.id].instance, take.instance);
    const ownership = parts.ownership;
    Object.assign(input, { state: 'Completed', duration: 0, position: 0 });
    const first = await apply(100);
    assert.equal(first.instance, take.instance);
    assert.equal(first.playerCompleted, true);
    assert.equal(parts.ownership, ownership);
    assert.equal(clipClock(parts.ownership, parts.timing, [item], [cue], 100).remaining, null);
    Object.assign(input, { duration: 4000, position: 3900 });
    assert.equal((await apply(450)).instance, take.instance);
    const holding = clipClock(parts.ownership, parts.timing, [item], [cue], 1100);
    assert.deepEqual([holding.phase, holding.remaining, holding.over], ['holding', 0, 1]);
    Object.assign(input, { duration: 0, position: 0 });
    assert.equal((await apply(1250)).instance, take.instance);
    Object.assign(input, { duration: 4000, position: 3900 });
    assert.equal((await apply(1350)).instance, take.instance);
    assert.equal(parts.timing['NoaCG Clips'].endedAt, 100);
    assert.equal(parts.ownership, ownership);
    Object.assign(input, { duration: 0, position: 0 });
    assert.equal((await apply(1400)).instance, take.instance);
    Object.assign(input, { state: 'Running', duration: 4000, position: 0 });
    assert.equal((await apply(1450)).instance, undefined, 'a measured rewind still retires the take');
    assert.equal(parts.ownership.onAir[item.id], undefined);
    assert.equal(parts.ownership.replaced[item.id].cueId, cue.id);
  });
});

test('vMix V5 guarded transport refuses missing timed evidence before send or after dispatch', async t => {
  for (const verb of ['out', 'pause', 'resume']) await t.test(verb, async t => {
    let afterSend;
    const { adapter, fake, target, player, take } = await playerFixture(t, { afterFunction(name) {
      if (name === (verb === 'resume' ? 'Play' : 'Pause')) afterSend?.();
    } });
    const playing = await take('clip A.mp4');
    assert.equal(playing.ok, true);
    const input = fake.inputs[0];
    const pauseAt = 3100;
    const state = async () => (await adapter.overlays(target)).value.players.find(row => row.player === 'clips');
    input.position = pauseAt;
    assert.equal((await state()).instance, playing.instance);
    const guard = readAction({ action: {
      verb: verb + '-player-held', slot: player(), expectedPlayerInstance: playing.instance,
    } });
    const called = fake.functions.length;
    const gap = () => Object.assign(input, { duration: 0, position: 0 });
    gap();
    const refused = await adapter.act(target, guard);
    assert.equal(refused.error.code, 'refused');
    assert.match(refused.error.detail, /did not confirm playback timing/);
    assert.equal(fake.functions.length, called);
    assert.equal((await state()).instance, playing.instance);
    Object.assign(input, { duration: 4000, position: pauseAt });
    afterSend = gap;
    const uncertain = await adapter.act(target, guard);
    assert.equal(uncertain.error.code, 'uncertain');
    assert.deepEqual(fake.functions.slice(called).map(fn => fn.name), [verb === 'resume' ? 'Play' : 'Pause']);
    assert.equal((await state()).instance, playing.instance);
    Object.assign(input, { duration: 4000, position: 0 });
    assert.equal((await state()).instance, undefined, 'the unknown confirmation did not overwrite the measured checkpoint');
  });
});

test('vMix guarded Pause can resolve an initial duration gap on its fresh pre-command read', async t => {
  let onXml;
  const { adapter, fake, target, player, take } = await playerFixture(t, { hook(line) {
    if (line === 'XML') onXml?.();
    return false;
  } });
  const playing = await take('clip A.mp4');
  assert.equal(playing.ok, true);
  const input = fake.inputs[0];
  input.position = 3100;
  assert.equal((await adapter.overlays(target)).value.players[0].instance, playing.instance);
  Object.assign(input, { duration: 0, position: 0 });
  let reads = 0;
  onXml = () => {
    if (++reads === 2) Object.assign(input, { duration: 4000, position: 3100 });
  };
  const result = await adapter.act(target, readAction({ action: {
    verb: 'pause-player-held', slot: player(), expectedPlayerInstance: playing.instance,
  } }));
  assert.equal(result.instance, playing.instance);
  assert.equal(fake.functions.at(-1).name, 'Pause');
  assert.ok(reads >= 3, 'the command refreshed initial evidence and confirmed its result');
});

test('vMix guarded Out keeps the prior wire and allows an actual still without a duration', async t => {
  const { adapter, fake, target, player, take } = await playerFixture(t);
  for (const [name, verb] of [['clip A.mp4', 'out-player-instance'], ['still.png', 'out-player-held']]) {
    const playing = await take(name);
    assert.equal(playing.ok, true);
    Object.assign(fake.inputs[0], { duration: 0, position: 0 });
    const result = await adapter.act(target, readAction({ action: {
      verb, slot: player(), expectedPlayerInstance: playing.instance,
    } }));
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.deepEqual(fake.functions.slice(-2).map(fn => fn.name), ['Pause', 'ListRemoveAll']);
  }
});

test('vMix treats wrong-player media as occupied but withholds a snapshot with malformed list state', async t => {
  const { adapter, fake, target, player, take, root } = await playerFixture(t);
  const playing = await take('clip A.mp4');
  assert.equal(playing.ok, true);
  const audio = fake.add('VideoList', 'NoaCG Audio');
  audio.list = [join(root, 'still.png')];
  const first = (await adapter.overlays(target)).value.players;
  assert.equal(first.find(row => row.player === 'clips').instance, playing.instance);
  assert.deepEqual(first.find(row => row.player === 'audio'), {
    player: 'audio', layer: 0, generation: 0, producer: 'other', playerOccupied: true, paused: false, loop: false,
  });
  const clips = fake.inputs.find(input => input.title === 'NoaCG Clips');
  clips.state = 'unrecognized';
  const unavailable = (await adapter.overlays(target)).value;
  assert.equal(unavailable.players, undefined);
  const called = fake.functions.length;
  const mayNotPause = await adapter.act(target, readAction({ action: {
    verb: 'pause-player-held', slot: player(), expectedPlayerInstance: playing.instance,
  } }));
  assert.equal(mayNotPause.ok, false);
  assert.equal(fake.functions.length, called);
  clips.state = 'Completed';
  clips.loop = true;
  clips.position = clips.duration - 200;
  const completed = (await adapter.overlays(target)).value.players.find(row => row.player === 'clips');
  assert.equal(completed.instance, playing.instance, 'a malformed reading did not discard the prior selection');
  assert.equal(completed.playerCompleted, true);
  assert.equal(completed.position, (clips.duration - 200) / 1000);
  assert.equal(completed.loop, true, 'Bridge reports native Loop separately from completion');
  assert.equal(completed.paused, false);
});

test('vMix V5 guards permanently retire an occurrence on an initial conclusive loss', async t => {
  for (const loss of ['missing', 'wrong type']) await t.test(loss, async t => {
    const { adapter, fake, target, player, take } = await playerFixture(t);
    const playing = await take('clip A.mp4');
    assert.equal(playing.ok, true);
    const input = fake.inputs[0];
    if (loss === 'missing') fake.inputs.splice(0, 1);
    else input.type = 'Image';
    const pause = readAction({ action: {
      verb: 'pause-player-held', slot: player(), expectedPlayerInstance: playing.instance,
    } });
    const called = fake.functions.length;
    assert.equal((await adapter.act(target, pause)).ok, false);
    if (loss === 'missing') fake.inputs.push(input);
    else input.type = 'VideoList';
    const row = (await adapter.overlays(target)).value.players.find(row => row.player === 'clips');
    assert.equal(row.instance, undefined);
    assert.equal((await adapter.act(target, pause)).ok, false);
    assert.equal(fake.functions.length, called, 'restore is not a new Take');
  });
});

test('vMix rejects an impossible native position without corrupting continuity and normalizes empty loop settings', async t => {
  const { adapter, fake, target, player, take } = await playerFixture(t);
  const playing = await take('clip A.mp4', { loop: true });
  assert.equal(playing.ok, true);
  const input = fake.inputs[0];
  input.loop = false;
  input.position = 3900;
  const playerRow = async () => (await adapter.overlays(target)).value.players?.find(row => row.player === 'clips');
  assert.equal((await playerRow()).instance, playing.instance);
  input.position = 18000;
  assert.equal(await playerRow(), undefined);
  input.position = 3990;
  assert.equal((await playerRow()).instance, playing.instance, 'unavailable native position did not replace the saved anchor');
  const held = input.list;
  input.list = [];
  input.selectedIndex = 0;
  assert.equal(await playerRow(), undefined, 'a transient empty list with playback time is unavailable');
  input.list = held;
  input.selectedIndex = 1;
  assert.equal((await playerRow()).instance, playing.instance, 'unreadable empty XML does not retire ownership');
  input.loop = true;
  const cut = await adapter.act(target, readAction({ action: {
    verb: 'out-player-held', slot: player(), expectedPlayerInstance: playing.instance,
  } }));
  assert.equal(cut.ok, true);
  assert.equal(input.loop, true, 'native input retained its Loop setting after clearing');
  assert.deepEqual(await playerRow(), {
    player: 'clips', layer: 0, producer: 'empty', playerOccupied: false,
    generation: cut.generation, paused: false, loop: false,
  });
});

test('vMix conclusively empty native XML retires the previous occurrence', async t => {
  const { adapter, fake, target, take } = await playerFixture(t);
  const playing = await take('clip A.mp4');
  assert.equal(playing.ok, true);
  const input = fake.inputs[0];
  const held = { list: input.list, position: input.position, duration: input.duration, selectedIndex: input.selectedIndex };
  Object.assign(input, { list: [], position: 0, duration: 0, selectedIndex: 1 });
  const state = async () => (await adapter.overlays(target)).value.players.find(row => row.player === 'clips');
  assert.equal((await state()).playerOccupied, false);
  Object.assign(input, held);
  assert.equal((await state()).instance, undefined, 'native restore cannot mint a Bridge instance');
});

test('vMix guarded All out refuses a later Take of the same file before sending a mixer function', async t => {
  const { adapter, fake, target, player, take } = await playerFixture(t);
  const first = await take('clip A.mp4');
  assert.equal(first.ok, true);
  const replacement = take('clip A.mp4');
  const staleCut = adapter.act(target, readAction({ action: {
    verb: 'out-player-instance', slot: player(), expectedPlayerInstance: first.instance,
  } }));
  const second = await replacement;
  assert.equal(second.ok, true);
  assert.notEqual(second.instance, first.instance);
  const refused = await staleCut;
  assert.equal(refused.ok, false);
  assert.match(refused.error.detail, /no longer holds the playback instance/);
  assert.equal(fake.functions.some(fn => fn.name === 'Pause' || fn.name === 'ListRemoveAll'), false);
  const current = (await adapter.overlays(target)).value.players.find(slot => slot.player === 'clips');
  assert.equal(current.instance, second.instance);

  assert.throws(() => readAction({ action: { verb: 'out', slot: player(), expectedPlayerInstance: second.instance } }), /expected playback instance/);
  assert.throws(() => readAction({ action: { verb: 'out-player-instance', slot: player() } }), /expected playback instance/);
  assert.throws(() => readAction({ action: {
    verb: 'out-player-instance', slot: { adapter: 'vmix', overlay: 1 }, expectedPlayerInstance: second.instance,
  } }), /expected playback instance/);
  const cut = await adapter.act(target, readAction({ action: {
    verb: 'out-player-instance', slot: player(), expectedPlayerInstance: second.instance,
  } }));
  assert.equal(cut.ok, true);
  assert.deepEqual(fake.functions.slice(-2).map(fn => fn.name), ['Pause', 'ListRemoveAll']);
});

test('AC-8: same-path retake observes the appended occurrence and uses a new instance', async t => {
  const { fake, take, root } = await playerFixture(t, { selectDelayMs: 200 });
  const first = await take('clip A.mp4');
  const second = await take('clip A.mp4');
  assert.equal(first.ok, true);
  assert.equal(second.ok, true, JSON.stringify(second));
  assert.notEqual(first.instance, second.instance);
  assert.deepEqual(fake.inputs[0].list, [join(root, 'clip A.mp4')]);
  assert.deepEqual(fake.functions.filter(fn => fn.name === 'SelectIndex').map(fn => fn.params.Value), ['1', '2']);
});

test('AC-8: persisted player keys beat names and unique shortTitle is recovered on a new Bridge', async t => {
  const { fake, media, take, adapter, target } = await playerFixture(t);
  assert.equal((await take('clip A.mp4')).ok, true);
  const input = fake.inputs[0];
  input.title = 'Operator rename';
  assert.equal((await take('clip B.mp4')).ok, true);
  assert.equal(fake.inputs.length, 1);
  input.title = 'NoaCG Clips';
  const fresh = createVmixAdapter({ port: fake.port, media: createVmixMedia({ defaultFolder: async () => await media.folder(fake.port) }) });
  t.after(() => fresh.close());
  assert.equal((await fresh.act(target, { verb: 'take', slot: { adapter: 'vmix', player: 'clips' }, item: { kind: 'media', name: 'clip A.mp4' } })).ok, true);
  assert.equal(fake.functions.filter(fn => fn.name === 'AddInput').length, 1);
  adapter.close();
});

test('AC-8: audio and still use the separate intended players, and Clear leaves both lists empty', async t => {
  const { fake, adapter, target, player, take } = await playerFixture(t);
  assert.equal((await take('still.png')).ok, true);
  const clips = fake.inputs.find(input => input.title === 'NoaCG Clips');
  const untouched = structuredClone(clips);
  const before = fake.functions.length;
  assert.equal((await take('sting.wav')).ok, true);
  const audio = fake.inputs.find(input => input.title === 'NoaCG Audio');
  assert.equal(audio.audioAuto, false);
  assert.equal(audio.muted, false);
  assert.deepEqual(clips, untouched);
  assert.ok(fake.functions.slice(before).filter(fn => fn.params.Input).every(fn => fn.params.Input === audio.key));
  const reading = (await adapter.overlays(target)).value.players;
  assert.equal(reading.find(row => row.player === 'clips').producer, 'still');
  assert.equal(reading.find(row => row.player === 'audio').file, 'sting.wav');
  for (const name of ['clips', 'audio']) assert.equal((await adapter.act(target, { verb: 'clear', slot: player(name) })).ok, true);
  assert.ok(fake.inputs.every(input => !input.list.length));
});

test('AC-8: Basic HD names its edition and a missing file preserves vMix File Not Found with its path', async t => {
  const basic = await playerFixture(t, { edition: 'Basic HD' });
  const limited = await basic.take('clip A.mp4');
  assert.equal(limited.ok, false);
  assert.match(limited.error.detail, /Basic HD/);
  assert.equal(basic.fake.functions.length, 0);
  const full = await playerFixture(t);
  const missing = await full.take('missing.mp4');
  assert.equal(missing.ok, false);
  assert.equal(missing.error.code, 'refused');
  assert.ok(missing.error.detail.includes('File Not Found: ' + join(full.root, 'missing.mp4')));
  assert.equal(full.fake.functions.some(fn => fn.name === 'Play'), false);
});

test('AC-7: unsupported player actions, ambiguous slots and output-keyed tokens send no TCP command', async t => {
  const { adapter, target, player, fake } = await playerFixture(t);
  for (const action of [
    { verb: 'update', slot: player(), data: { title: 'x' } },
    { verb: 'next', slot: player() },
    { verb: 'take', slot: player(), item: { kind: 'template', name: 'x' } },
    { verb: 'take', slot: player(), item: { kind: 'media', name: 'clip A.mp4' }, imageFit: 'fit' },
    { verb: 'out', slot: player(), item: { kind: 'media', name: 'clip A.mp4' }, fadeOut: 0.5 },
    { verb: 'ending', slot: player(), item: { kind: 'media', name: 'clip A.mp4' }, playback: { end: 'clear' } },
    { verb: 'take', slot: player(), item: { kind: 'media', name: '../clip A.mp4' } },
  ]) assert.equal((await adapter.act(target, action)).ok, false);
  assert.equal((await adapter.thumbnail(target, 'clip A.mp4')).ok, false);
  assert.equal((await adapter.list(target, 'template')).ok, false);
  assert.deepEqual(fake.lines, []);
  await withBridge(adapter, async post => {
    for (const slot of [{ adapter: 'vmix', player: 'clips', overlay: 8 }, { adapter: 'vmix', player: 'wrong' }]) {
      const reply = await post('/act', { target, action: { verb: 'out', slot } });
      assert.equal(reply.ok, false);
    }
    const keyed = await post('/act', { target, action: { verb: 'out', slot: player() } }, VMIX_OUTPUT_TOKEN_PREFIX + 't');
    assert.equal(keyed.ok, false);
    const expect = await post('/act', { target, action: { verb: 'out', slot: player(), expectedOverlayInput: XML_INPUT_KEY } });
    assert.equal(expect.ok, false);
    assert.deepEqual(fake.lines, []);
  });
});

test('AC-7: an applied Play with a dropped reply stays uncertain and is never resent', async t => {
  let drop = true;
  const { fake, take, adapter, target } = await playerFixture(t, {
    afterFunction(name, params, socket) {
      if (name !== 'Play' || !drop) return false;
      drop = false;
      socket.destroy();
      return true;
    },
  });
  const reply = await take('clip A.mp4');
  assert.equal(reply.ok, false);
  assert.equal(reply.error.code, 'uncertain');
  assert.equal(fake.inputs[0].state, 'Running');
  assert.equal(fake.functions.filter(fn => fn.name === 'Play').length, 1);
  const state = await adapter.overlays(target);
  assert.equal(state.ok, true);
  assert.equal(state.value.players[0].instance, undefined);
  assert.equal(fake.functions.filter(fn => fn.name === 'Play').length, 1);
  assert.equal(fake.connections, 2);
});

test('AC-7: cleanup ER reports refused after observed playback and retains that instance without retry', async t => {
  let refuseCleanup = false;
  const { fake, take, adapter, target } = await playerFixture(t, {
    hook(line, socket) {
      if (!refuseCleanup || !line.startsWith('FUNCTION ListRemove ')) return false;
      socket.write('FUNCTION ER Removal refused by vMix\r\n');
      return true;
    },
  });
  assert.equal((await take('clip A.mp4')).ok, true);
  refuseCleanup = true;
  const reply = await take('clip B.mp4');
  assert.equal(reply.ok, false);
  assert.equal(reply.error.code, 'refused');
  assert.match(reply.error.detail, /observed playing.*Removal refused by vMix/);
  const state = (await adapter.overlays(target)).value.players[0];
  assert.equal(state.file, 'clip B.mp4');
  assert.equal(state.cueId, 'cue:clip B.mp4');
  assert.ok(state.instance);
  assert.equal(fake.lines.filter(line => line.startsWith('FUNCTION ListRemove ')).length, 1);
  assert.equal(fake.inputs[0].list.length, 2);
});

test('AC-8: other writers invalidate ending authority and serialized takes keep their own instances', async t => {
  const { take, adapter, target, player, fake, root } = await playerFixture(t);
  const [first, second] = await Promise.all([take('clip A.mp4'), take('clip B.mp4')]);
  assert.equal(first.ok, true);
  assert.equal(second.ok, true, JSON.stringify(second));
  assert.equal(second.generation, first.generation + 1);
  const current = (await adapter.overlays(target)).value.players[0];
  assert.equal(current.instance, second.instance);
  fake.inputs[0].list[0] = join(root, 'clip A.mp4');
  const before = fake.functions.length;
  const ending = await adapter.act(target, { verb: 'ending', slot: player(), item: { kind: 'media', name: 'clip B.mp4' }, playback: { end: 'loop' } });
  assert.equal(ending.ok, false);
  assert.equal(fake.functions.length, before);
  assert.equal((await adapter.overlays(target)).value.players[0].instance, undefined);
});

test('AC-8: unfinished creation retains its GUID and an unknown Add is never automatically repeated', async t => {
  let stopAtName = true;
  const first = await playerFixture(t, {
    afterFunction(name, params, socket) {
      if (name !== 'SetInputName' || !stopAtName) return false;
      stopAtName = false;
      socket.destroy();
      return true;
    },
  });
  assert.equal((await first.take('clip A.mp4')).error.code, 'uncertain');
  assert.equal((await first.take('clip A.mp4')).ok, true);
  assert.equal(first.fake.functions.filter(fn => fn.name === 'AddInput').length, 1);
  const second = await playerFixture(t, {
    afterFunction(name, params, socket) {
      if (name !== 'AddInput') return false;
      socket.destroy();
      return true;
    },
  });
  assert.equal((await second.take('clip A.mp4')).error.code, 'uncertain');
  assert.equal((await second.take('clip A.mp4')).error.code, 'refused');
  assert.equal(second.fake.functions.filter(fn => fn.name === 'AddInput').length, 1);
});

test('AC-9: HTTP media reads and picker require pairing and never take a root path from the page', async t => {
  const { adapter, target, fake, media, root } = await playerFixture(t);
  await withBridge(adapter, async post => {
    assert.equal((await post('/studio', { target }, '')).ok, false);
    assert.equal((await post('/vmix/choose-folder', { target }, '')).ok, false);
    for (const field of ['path', 'mediaFolder', 'folder', 'studio']) {
      assert.equal((await post('/studio', { target, [field]: root })).ok, false);
      assert.equal((await post('/vmix/choose-folder', { target, [field]: root })).ok, false);
    }
    assert.equal((await post('/studio', { target })).mediaFolder, root);
    const list = await post('/list', { target, kind: 'media' });
    assert.equal(list.ok, true);
    assert.equal(list.items.length, 4);
    assert.ok(list.items.every(item => item.name === item.path && !item.path.includes(root)));
    assert.equal((await post('/list', { target, kind: 'media', path: '../' })).ok, false);
    const taken = await post('/act', { target, action: { verb: 'take', slot: { adapter: 'vmix', player: 'clips' }, item: { kind: 'media', name: 'clip A.mp4' }, cueId: 'http-cue' } });
    assert.equal(taken.ok, true, JSON.stringify(taken));
    const state = await post('/state', { target });
    assert.equal(state.players[0].instance, taken.instance);
    assert.equal(state.players[0].generation, taken.generation);
    assert.equal(state.players[0].cueId, 'http-cue');
    // The V2 overlay input wire shape never leaks the absolute paths present in the XML list.
    fake.overlays.set(3, fake.inputs[0].key);
    const overlays = await post('/state', { target });
    assert.deepEqual(Object.keys(overlays.overlays[2].input).sort(), ['key', 'number', 'title', 'type']);
    assert.equal(JSON.stringify(overlays.overlays).includes(root), false);
  });
});

test('AC-7: unanswered cleanup stops uncertain and a separate state read never resends it', async t => {
  const fixture = await playerFixture(t, {
    afterFunction(name, params, socket) {
      if (name !== 'ListRemove') return false;
      socket.destroy();
      return true;
    },
  });
  assert.equal((await fixture.take('clip A.mp4')).ok, true);
  const reply = await fixture.take('clip B.mp4');
  assert.equal(reply.ok, false);
  assert.equal(reply.error.code, 'uncertain');
  assert.equal(fixture.fake.functions.filter(fn => fn.name === 'ListRemove').length, 1);
  const state = await fixture.adapter.overlays(fixture.target);
  assert.equal(state.ok, true);
  assert.equal(state.value.players[0].file, 'clip B.mp4');
  assert.equal(fixture.fake.functions.filter(fn => fn.name === 'ListRemove').length, 1);
});

test('AC-8: foreign or ambiguous player identities refuse without adding or addressing an input', async t => {
  for (const inputs of [
    [{ type: 'Browser', title: 'NoaCG Clips' }],
    [{ type: 'VideoList', title: 'NoaCG Clips' }, { type: 'VideoList', title: 'NoaCG Clips' }],
  ]) {
    const fixture = await playerFixture(t, { inputs });
    const reply = await fixture.take('clip A.mp4');
    assert.equal(reply.ok, false);
    assert.equal(reply.error.code, 'refused');
    assert.equal(fixture.fake.functions.length, 0);
  }
});

test('AC-8: a simultaneous unmarked list creation grants no player ownership', async t => {
  let fake;
  const fixture = await playerFixture(t, {
    afterFunction(name) {
      if (name === 'AddInput') fake.add('VideoList', 'List');
      return false;
    },
  });
  fake = fixture.fake;
  const reply = await fixture.take('clip A.mp4');
  assert.equal(reply.ok, false);
  assert.equal(reply.error.code, 'uncertain');
  assert.deepEqual(fake.functions.map(fn => fn.name), ['AddInput']);
});

test('AC-8: an acknowledged AudioOn that leaves the list muted cannot make audio setup successful', async t => {
  const { fake, take } = await playerFixture(t, { ignore: ['AudioOn'] });
  const result = await take('sting.wav');
  assert.equal(result.ok, false, 'a muted audio list cannot satisfy successful setup');
  assert.equal(result.error.code, 'uncertain');
  assert.equal(fake.functions.filter(fn => fn.name === 'AudioOn').length, 1);
  assert.equal(fake.functions.some(fn => fn.name === 'Play'), false);
  assert.equal(fake.inputs[0].muted, true);
});

test('AC-8: missing or malformed mute readback after AudioOn remains uncertain without resend', async t => {
  for (const mute of [undefined, 'maybe']) {
    let afterAudioOn = false;
    const fixture = await playerFixture(t, {
      afterFunction(name) { if (name === 'AudioOn') afterAudioOn = true; return false; },
      transformXml(xml) {
        if (!afterAudioOn) return xml;
        return xml.replace(/ muted="[^"]*"/g, mute === undefined ? '' : ' muted="' + mute + '"');
      },
    });
    const reply = await fixture.take('sting.wav');
    assert.equal(reply.ok, false);
    assert.equal(reply.error.code, 'uncertain');
    assert.equal(fixture.fake.functions.filter(fn => fn.name === 'AudioOn').length, 1);
    assert.equal(fixture.fake.functions.some(fn => fn.name === 'Play'), false);
  }
});

const muteFaults = [
  { label: 'muted', value: 'True' },
  { label: 'missing', value: undefined },
  { label: 'malformed', value: 'unknown' },
];

function unreadableMute(xml, fault) {
  return xml.replace(/ muted="[^"]*"/g, fault.value === undefined ? '' : ' muted="' + fault.value + '"');
}

test('AC-8: a reused audio player with unconfirmed readiness refuses Take before another function', async t => {
  for (const fault of muteFaults) {
    let broken = false;
    const fixture = await playerFixture(t, {
      inputs: [{ type: 'VideoList', title: 'NoaCG Audio' }],
      transformXml: xml => broken ? unreadableMute(xml, fault) : xml,
    });
    assert.equal((await fixture.take('sting.wav')).ok, true);
    broken = true;
    const before = fixture.fake.functions.length;
    const reply = await fixture.take('sting.wav');
    assert.equal(reply.ok, false, fault.label);
    assert.equal(reply.error.code, 'refused', fault.label);
    assert.equal(fixture.fake.functions.length, before, fault.label);
  }
});

test('AC-8: audio Take stops at the first matching stage with unconfirmed readiness', async t => {
  for (const [command, absent, occurrence = 1] of [
    ['AudioOn', 'ListAdd'], ['AutoPlayNextOff', 'ListAdd', 2], ['ListAdd', 'LoopOff'],
    ['SetAlpha', 'SelectIndex'], ['SelectIndex', 'Play'], ['Play', 'ListRemove'],
  ]) {
    for (const fault of muteFaults) {
      let commands = 0;
      let broken = false;
      const fixture = await playerFixture(t, {
        inputs: [{ type: 'VideoList', title: 'NoaCG Audio', state: 'Running' }],
        afterFunction(name) {
          if (name === command && ++commands === occurrence) broken = true;
          return false;
        },
        transformXml: xml => broken ? unreadableMute(xml, fault) : xml,
      }, { timeoutMs: 600 });
      fixture.fake.inputs[0].list = [join(fixture.root, 'sting.wav')];
      const reply = await fixture.take('sting.wav');
      const label = command + ', ' + fault.label;
      assert.equal(reply.ok, false, label);
      assert.equal(reply.error.code, 'uncertain', label);
      assert.equal(fixture.fake.functions.filter(fn => fn.name === command).length, occurrence, label);
      assert.equal(fixture.fake.functions.some(fn => fn.name === absent), false, label);
      assert.equal((await fixture.adapter.overlays(fixture.target)).value.players[1].instance, undefined, label);
    }
  }
});

test('AC-8: a replacement of the same audio path checks each prefix removal and keeps observed identity', async t => {
  for (const removal of [1, 2]) {
    for (const fault of muteFaults) {
      let removed = 0;
      const fixture = await playerFixture(t, {
        inputs: [{ type: 'VideoList', title: 'NoaCG Audio', state: 'Running' }],
        afterFunction(name) { if (name === 'ListRemove') removed += 1; return false; },
        transformXml: xml => removed >= removal ? unreadableMute(xml, fault) : xml,
      }, { timeoutMs: 600 });
      const input = fixture.fake.inputs[0];
      input.list = [join(fixture.root, 'sting.wav'), join(fixture.root, 'sting.wav')];
      input.selectedIndex = 2;
      const reply = await fixture.take('sting.wav');
      const label = 'removal ' + removal + ', ' + fault.label;
      assert.equal(reply.ok, false, label);
      assert.equal(reply.error.code, 'uncertain', label);
      assert.equal(removed, removal, label);
      assert.equal(input.list.length, 3 - removal, label);
      const state = (await fixture.adapter.overlays(fixture.target)).value.players[1];
      assert.equal(state.file, 'sting.wav', label);
      assert.equal(state.cueId, 'cue:sting.wav', label);
      assert.ok(state.instance, label);
    }
  }
});

test('AC-8: audio Resume refuses before Play or stays uncertain afterward when readiness is unconfirmed', async t => {
  for (const phase of ['before', 'after']) {
    for (const fault of muteFaults) {
      let resuming = false;
      let resumed = false;
      const fixture = await playerFixture(t, {
        inputs: [{ type: 'VideoList', title: 'NoaCG Audio' }],
        afterFunction(name) { if (resuming && name === 'Play') resumed = true; return false; },
        transformXml: xml => resuming && (phase === 'before' || resumed) ? unreadableMute(xml, fault) : xml,
      }, { timeoutMs: 600 });
      const taken = await fixture.take('sting.wav');
      assert.equal(taken.ok, true);
      assert.equal((await fixture.adapter.act(fixture.target, { verb: 'pause', slot: fixture.player('audio') })).ok, true);
      resuming = true;
      const before = fixture.fake.functions.length;
      const reply = await fixture.adapter.act(fixture.target, { verb: 'resume', slot: fixture.player('audio') });
      const label = phase + ' Play, ' + fault.label;
      assert.equal(reply.ok, false, label);
      assert.equal(reply.error.code, phase === 'before' ? 'refused' : 'uncertain', label);
      assert.deepEqual(fixture.fake.functions.slice(before).map(fn => fn.name), phase === 'before' ? [] : ['Play'], label);
      assert.equal((await fixture.adapter.overlays(fixture.target)).value.players[1].instance, taken.instance, label);
    }
  }
});

test('AC-8: mute-only changes preserve the selected audio instance through state, Pause and ending', async t => {
  const fixture = await playerFixture(t, { inputs: [{ type: 'VideoList', title: 'NoaCG Audio' }] });
  const taken = await fixture.take('sting.wav');
  assert.equal(taken.ok, true);
  fixture.fake.inputs[0].muted = true;
  const slot = fixture.player('audio');
  const paused = await fixture.adapter.act(fixture.target, { verb: 'pause', slot });
  const ending = await fixture.adapter.act(fixture.target, {
    verb: 'ending', slot, item: { kind: 'media', name: 'sting.wav' }, playback: { end: 'loop' },
  });
  const current = (await fixture.adapter.overlays(fixture.target)).value.players[1];
  for (const result of [paused, ending]) {
    assert.equal(result.ok, true);
    assert.equal(result.instance, taken.instance);
  }
  assert.equal(current.instance, taken.instance);
  assert.equal(current.cueId, 'cue:sting.wav');
  assert.equal(current.paused, true);
  assert.equal(current.loop, true);
  assert.equal(fixture.fake.inputs[0].muted, true);
  assert.equal(fixture.fake.functions.filter(fn => fn.name === 'AudioOn').length, 1);
});

test('AC-8: Clips need no mute observation and a short held clip may complete during prefix cleanup', async t => {
  let fake;
  const fixture = await playerFixture(t, {
    inputs: [{ type: 'VideoList', title: 'NoaCG Clips' }],
    transformXml: xml => unreadableMute(xml, { value: undefined }),
    afterFunction(name) {
      if (name === 'ListRemove') {
        const input = fake.inputs[0];
        input.state = 'Completed';
        input.position = input.duration;
      }
      return false;
    },
  });
  fake = fixture.fake;
  assert.equal((await fixture.take('clip A.mp4')).ok, true);
  const replacement = await fixture.take('clip B.mp4');
  assert.equal(replacement.ok, true, JSON.stringify(replacement));
  const state = (await fixture.adapter.overlays(fixture.target)).value.players[0];
  assert.equal(state.file, 'clip B.mp4');
  assert.equal(state.position, state.segment.length);
  assert.equal(state.instance, replacement.instance);
});


test('AC-9: Take and Resume refuse an outside-root or wrong-kind selected file before any function', async t => {
  const outside = await realpath(await mkdtemp(join(tmpdir(), 'noacg-vmix-outside-')));
  t.after(() => rm(outside, { recursive: true, force: true }));
  const outsideFile = join(outside, 'outside.mp4');
  await writeFile(outsideFile, 'outside');
  for (const selected of ['outside', 'wrong kind']) {
    const fixture = await playerFixture(t, { inputs: [{ type: 'VideoList', title: 'NoaCG Clips', state: 'Paused' }] });
    const input = fixture.fake.inputs[0];
    const file = selected === 'outside' ? outsideFile : join(fixture.root, 'sting.wav');
    input.list = [file];
    input.selectedIndex = 1;
    input.duration = 4000;
    const slot = fixture.player();
    const resumed = await fixture.adapter.act(fixture.target, { verb: 'resume', slot });
    const taken = await fixture.take('clip A.mp4');
    for (const result of [resumed, taken]) {
      assert.equal(result.ok, false, selected);
      assert.equal(result.error.code, 'refused', selected);
      assert.match(result.error.detail, /Clear or Out/, selected);
    }
    assert.equal(fixture.fake.functions.length, 0, selected);
    assert.equal((await fixture.adapter.act(fixture.target, { verb: 'pause', slot })).ok, true, selected);
    assert.equal((await fixture.adapter.act(fixture.target, { verb: 'out', slot })).ok, true, selected);
    input.list = [file];
    input.selectedIndex = 1;
    input.state = 'Running';
    assert.equal((await fixture.adapter.act(fixture.target, { verb: 'clear', slot })).ok, true, selected);
    assert.deepEqual(fixture.fake.functions.map(fn => fn.name), ['Pause', 'Pause', 'ListRemoveAll', 'Pause', 'ListRemoveAll']);
    assert.equal(input.list.length, 0);
  }
});

test('AC-9: the picker waits without the mixer turn and publishes its choice after an active Take', async t => {
  const newRoot = await realpath(await mkdtemp(join(tmpdir(), 'noacg-vmix-new-media-')));
  await writeFile(join(newRoot, 'clip B.mp4'), 'new media');
  t.after(() => rm(newRoot, { recursive: true, force: true }));
  let releaseAlpha;
  let finishPicker;
  let pickerStarted;
  let takeStarted;
  let publishStarted;
  const inDialog = new Promise(resolve => { pickerStarted = resolve; });
  const inTake = new Promise(resolve => { takeStarted = resolve; });
  const publishing = new Promise(resolve => { publishStarted = resolve; });
  const fixture = await playerFixture(t, {
    inputs: [{ type: 'VideoList', title: 'NoaCG Clips' }],
    afterFunction(name, params, socket) {
      if (name !== 'SetAlpha' || releaseAlpha) return false;
      releaseAlpha = () => socket.write('FUNCTION OK Completed\r\n');
      takeStarted();
      return true;
    },
  }, {}, {
    picker: () => new Promise(resolve => { finishPicker = resolve; pickerStarted(); }),
  });
  const choose = fixture.media.chooseFolder;
  fixture.media.chooseFolder = (port, publish) => choose(port, save => {
    publishStarted();
    return publish(save);
  });
  const picker = fixture.adapter.chooseFolder(fixture.target);
  await inDialog;
  const take = fixture.take('clip A.mp4');
  await inTake;
  finishPicker(newRoot);
  try {
    await Promise.race([publishing, picker.then(() => { throw Error('The new root published while Take held the mixer turn.'); })]);
    assert.equal(await fixture.adapter.mediaFolder(fixture.target), fixture.root);
  } finally {
    releaseAlpha();
  }
  const taken = await take;
  assert.equal(taken.ok, true, JSON.stringify(taken));
  assert.equal((await picker).mediaFolder, newRoot);
  assert.equal(fixture.fake.functions.find(fn => fn.name === 'ListAdd').params.Value, join(fixture.root, 'clip A.mp4'));
  const count = fixture.fake.functions.length;
  assert.equal((await fixture.adapter.act(fixture.target, { verb: 'resume', slot: fixture.player() })).ok, false);
  assert.equal((await fixture.take('clip B.mp4')).ok, false);
  assert.equal(fixture.fake.functions.length, count);
  assert.equal((await fixture.adapter.act(fixture.target, { verb: 'clear', slot: fixture.player() })).ok, true);
  assert.equal((await fixture.take('clip B.mp4')).ok, true);
  assert.equal(fixture.fake.functions.findLast(fn => fn.name === 'ListAdd').params.Value, join(newRoot, 'clip B.mp4'));
});

test('AC-9: unreadable vMix setup cannot make V2 overlay state fail', async t => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'noacg-vmix-unreadable-')));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'vmix-setup.json');
  await writeFile(file, '{invalid json');
  const outputs = vmixOutputStore();
  const fixture = await playerFixture(t, {
    inputs: [{ type: 'Browser', title: 'NoaCG Evening News' }],
  }, { outputs }, { file });
  const key = fixture.fake.inputs[0].key;
  fixture.fake.overlays.set(8, key);
  await outputs.save(fixture.fake.port, { keys: { [vmixOutputId(OUTPUT)]: key } });
  await withBridge(fixture.adapter, async post => {
    const scoped = await post('/state', { target: fixture.target, outputUrl: OUTPUT });
    assert.equal(scoped.ok, true, JSON.stringify(scoped));
    assert.equal(scoped.overlays[7].input.key, key);
    assert.equal(scoped.overlays[7].ownsOutput, true);
    assert.equal(scoped.players, undefined);
    const generic = await post('/state', { target: fixture.target });
    assert.equal(generic.ok, true, JSON.stringify(generic));
    assert.equal(generic.overlays[7].input.key, key);
    assert.equal(generic.players, undefined);
    assert.match((await post('/studio', { target: fixture.target })).error.detail, /vmix-setup\.json/);
    assert.equal((await fixture.take('clip A.mp4')).ok, false);
    assert.equal(fixture.fake.functions.length, 0);
  });
});

test('AC-8: a reserved display-only title confers no fallback ownership and sends no function', async t => {
  for (const displayed of ['NoaCG Clips', 'NoaCG Clips - existing.mp4']) {
    const fixture = await playerFixture(t, {
      inputs: [{ type: 'VideoList', title: displayed }],
      transformXml: xml => xml.replace(/ shortTitle="[^"]*"/g, ''),
    });
    const result = await fixture.take('clip A.mp4');
    assert.equal(result.ok, false, displayed);
    assert.equal(result.error.code, 'refused', displayed);
    assert.deepEqual(fixture.fake.functions, [], displayed);
  }
});


test('AC-8: HTTP player instances belong to the Bridge session and disappear on restart', async t => {
  const fixture = await playerFixture(t);
  const slot = fixture.player();
  const request = { target: fixture.target };
  let session;
  await withBridge(fixture.adapter, async post => {
    const taken = await post('/act', {
      ...request, action: { verb: 'take', slot, item: { kind: 'media', name: 'clip A.mp4' }, cueId: 'wire-cue' },
    });
    assert.equal(taken.ok, true, JSON.stringify(taken));
    session = taken.session;
    assert.ok(taken.instance.startsWith(session + '.'));
    for (const verb of ['pause', 'resume']) {
      const result = await post('/act', { ...request, action: { verb, slot } });
      assert.equal(result.ok, true);
      assert.equal(result.session, session);
      assert.equal(result.instance, taken.instance);
      const reading = await post('/state', request);
      assert.equal(reading.session, session);
      assert.equal(reading.players[0].instance, taken.instance);
      assert.equal(reading.players[0].cueId, 'wire-cue');
    }
  });
  const restarted = createVmixAdapter({ port: fixture.fake.port, media: fixture.media });
  await withBridge(restarted, async post => {
    const reading = await post('/state', request);
    assert.equal(reading.ok, true);
    assert.notEqual(reading.session, session);
    assert.equal(reading.players[0].file, 'clip A.mp4');
    assert.equal(reading.players[0].instance, undefined);
    assert.equal(reading.players[0].cueId, undefined);
  });
});


test('AC-9: an unsafe retained predecessor or successor blocks Take and Resume while Out stays available', async t => {
  const outside = await realpath(await mkdtemp(join(tmpdir(), 'noacg-vmix-reachable-')));
  t.after(() => rm(outside, { recursive: true, force: true }));
  const forbidden = join(outside, 'unselected.mp4');
  await writeFile(forbidden, 'outside');
  for (const selectedIndex of [1, 2]) {
    const fixture = await playerFixture(t, { inputs: [{ type: 'VideoList', title: 'NoaCG Clips', state: 'Paused' }] });
    const allowed = join(fixture.root, 'clip A.mp4');
    const input = fixture.fake.inputs[0];
    input.list = selectedIndex === 1 ? [allowed, forbidden] : [forbidden, allowed];
    input.selectedIndex = selectedIndex;
    for (const result of [
      await fixture.adapter.act(fixture.target, { verb: 'resume', slot: fixture.player() }),
      await fixture.take('clip B.mp4'),
    ]) {
      assert.equal(result.ok, false, 'unsafe retained item');
      assert.equal(result.error.code, 'refused');
      assert.match(result.error.detail, /Clear or Out/);
    }
    assert.deepEqual(fixture.fake.functions, []);
    assert.equal((await fixture.adapter.act(fixture.target, { verb: 'out', slot: fixture.player() })).ok, true);
  }
});

test('AC-9: a later unsafe list reading stops a Take before appending or playing', async t => {
  let input;
  let outside;
  let autoNext = 0;
  const fixture = await playerFixture(t, {
    inputs: [{ type: 'VideoList', title: 'NoaCG Clips', state: 'Running' }],
    afterFunction(name) {
      if (name === 'AutoPlayNextOff' && ++autoNext === 2) input.list.push(outside);
      return false;
    },
  });
  const otherRoot = await realpath(await mkdtemp(join(tmpdir(), 'noacg-vmix-later-')));
  t.after(() => rm(otherRoot, { recursive: true, force: true }));
  outside = join(otherRoot, 'later.mp4');
  await writeFile(outside, 'outside');
  input = fixture.fake.inputs[0];
  input.list = [join(fixture.root, 'clip A.mp4')];
  input.selectedIndex = 1;
  const reply = await fixture.take('clip B.mp4');
  assert.equal(reply.ok, false);
  assert.match(reply.error.detail, /Clear or Out/);
  assert.equal(fixture.fake.functions.some(fn => /^(ListAdd|SelectIndex|Play)$/.test(fn.name)), false);
});

test('AC-7: a hung filesystem lookup releases the vMix port at its deadline and never sends late', async t => {
  let release;
  let started;
  const waiting = new Promise(resolve => { started = resolve; });
  const filesystem = new Promise(resolve => { release = resolve; });
  const fixture = await playerFixture(t, {
    inputs: [{ type: 'VideoList', title: 'NoaCG Clips', state: 'Paused' }],
  }, { timeoutMs: 240 });
  fixture.fake.inputs[0].list = [join(fixture.root, 'clip A.mp4')];
  fixture.fake.inputs[0].selectedIndex = 1;
  const relativeFile = fixture.media.relativeFile;
  fixture.media.relativeFile = async (...args) => {
    started();
    await filesystem;
    return relativeFile(...args);
  };
  const resume = fixture.adapter.act(fixture.target, { verb: 'resume', slot: fixture.player() });
  await waiting;
  try {
    const result = await Promise.race([resume, sleep(750).then(() => undefined)]);
    assert.equal(result?.ok, false, 'held media lookup cannot keep the port');
    assert.equal(result.error.code, 'unreachable');
    assert.equal((await fixture.adapter.status(fixture.target)).ok, true);
  } finally {
    release();
    await resume;
  }
  await sleep(20);
  assert.deepEqual(fixture.fake.functions, []);
  assert.equal(fixture.fake.connections, 1);
});

test('AC-8: the measured startup Blank replacement keeps only a stable new empty Video List', async t => {
  const fixture = await playerFixture(t, {
    inputs: [{ type: 'Blank', title: 'Blank' }, { type: 'Blank', title: 'Blank' }],
    replaceStartupBlanks: true,
  });
  const previous = fixture.fake.inputs.map(input => input.key);
  const result = await fixture.take('clip A.mp4');
  assert.equal(result.ok, true, JSON.stringify(result));
  const [clips, placeholder] = fixture.fake.inputs;
  assert.equal(clips.title, 'NoaCG Clips');
  assert.equal(placeholder.type, 'Blank');
  assert.ok(!previous.includes(clips.key));
  assert.ok(!previous.includes(placeholder.key));
  assert.equal(fixture.fake.functions.filter(fn => fn.name === 'AddInput').length, 1);
  assert.ok(fixture.fake.functions.filter(fn => fn.params.Input).every(fn => fn.params.Input === clips.key));
});

test('AC-8: a Blank or real input changing in an unmeasured way grants no new ownership', async t => {
  for (const kind of ['other Blank became real', 'existing real changed']) {
    let fake;
    const blank = kind === 'other Blank became real';
    const fixture = await playerFixture(t, {
      inputs: blank ? [{ type: 'Blank', title: 'Blank' }, { type: 'Blank', title: 'Blank' }] : [{ type: 'Colour', title: 'Camera' }],
      replaceStartupBlanks: blank,
      afterFunction(name) {
        if (name !== 'AddInput') return false;
        if (blank) fake.inputs[1].type = 'Colour';
        else fake.inputs[0].title = 'Changed Camera';
        return false;
      },
    });
    fake = fixture.fake;
    const reply = await fixture.take('clip A.mp4');
    assert.equal(reply.ok, false, kind);
    assert.equal(reply.error.code, 'uncertain', kind);
    assert.deepEqual(fake.functions.map(fn => fn.name), ['AddInput'], kind);
  }
});


test('AC-9: an owned Hold-to-Loop refuses when a retained predecessor falls outside the new root', async t => {
  let chosen;
  let refuseRemoval = false;
  const fixture = await playerFixture(t, {
    hook(line, socket) {
      if (!refuseRemoval || !line.startsWith('FUNCTION ListRemove ')) return false;
      socket.write('FUNCTION ER List removal refused\r\n');
      return true;
    },
  }, {}, { picker: async () => chosen });
  chosen = join(fixture.root, 'Selected');
  await mkdir(chosen);
  await writeFile(join(chosen, 'clip A.mp4'), 'inside narrower root');
  assert.equal((await fixture.take('clip B.mp4')).ok, true);
  refuseRemoval = true;
  const partial = await fixture.take('Selected/clip A.mp4');
  assert.equal(partial.ok, false);
  assert.equal(partial.error.code, 'refused');
  assert.ok((await fixture.adapter.overlays(fixture.target)).value.players[0].instance);
  assert.equal((await fixture.adapter.chooseFolder(fixture.target)).mediaFolder, chosen);
  const before = fixture.fake.functions.length;
  const result = await fixture.adapter.act(fixture.target, {
    verb: 'ending', slot: fixture.player(), item: { kind: 'media', name: 'clip A.mp4' }, playback: { end: 'loop' },
  });
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'refused');
  assert.match(result.error.detail, /Clear or Out/);
  assert.equal(fixture.fake.functions.length, before);
  assert.equal((await fixture.adapter.act(fixture.target, { verb: 'clear', slot: fixture.player() })).ok, true);
});


test('AC-9: the post-setup list is checked before Take playback settings', async t => {
  const fixture = await playerFixture(t, { inputs: [{ type: 'VideoList', title: 'NoaCG Clips', state: 'Paused' }] });
  fixture.fake.inputs[0].list = [join(fixture.root, 'clip A.mp4')];
  const keep = fixture.media.keepPlayer;
  fixture.media.keepPlayer = async (...args) => {
    await keep(...args);
    if (args[3]) fixture.fake.inputs[0].list.push(join(fixture.root, '..', 'unsafe.mp4'));
  };
  const result = await fixture.take('clip B.mp4');
  assert.equal(result.ok, false);
  assert.match(result.error.detail, /Clear or Out/);
  assert.equal(fixture.fake.functions.some(fn => /^(Loop|SetAlpha|ListAdd|Play)/.test(fn.name)), false);
});

test('AC-9: a readable unsafe intermediate list stops observation before a later clean list', async t => {
  let mismatch = false;
  const fixture = await playerFixture(t, {
    afterFunction(name) {
      if (name === 'ListAdd') mismatch = true;
      return false;
    },
    transformXml(xml) {
      if (!mismatch) return xml;
      mismatch = false;
      return xml.replace('</list>', '<item>unsafe.mp4</item></list>');
    },
  });
  const result = await fixture.take('clip A.mp4');
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'refused');
  assert.match(result.error.detail, /Clear or Out/);
  assert.equal(fixture.fake.functions.some(fn => /^(SelectIndex|Play)$/.test(fn.name)), false);
});

test('AC-7: an ignored SelectIndex ACK cannot Play the earlier paused occurrence', async t => {
  const { fake, root, take } = await playerFixture(t, {
    ignore: ['SelectIndex'], inputs: [{ type: 'VideoList', title: 'NoaCG Clips', state: 'Paused' }],
  }, { timeoutMs: 600 });
  const input = fake.inputs[0];
  input.list = [join(root, 'clip A.mp4')];
  const result = await take('clip B.mp4');
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'uncertain');
  assert.match(result.error.detail, /selecting the requested file/);
  assert.equal(fake.functions.filter(fn => fn.name === 'SelectIndex').length, 1);
  assert.equal(fake.functions.some(fn => /^(Play|ListRemove)$/.test(fn.name)), false);
  assert.equal(input.selectedIndex, 1);
  assert.equal(input.state, 'Paused');
});

test('AC-9: slow picked-folder verification leaves the mixer turn available', async t => {
  let chosen;
  const { promise: checking, resolve: checked } = Promise.withResolvers();
  const { promise: held, resolve: release } = Promise.withResolvers();
  const { root, adapter, target, take } = await playerFixture(t, {}, { timeoutMs: 700 }, { picker: async () => chosen });
  chosen = join(root, 'Chosen');
  await mkdir(chosen);
  const resolvePath = fs.realpath;
  t.mock.method(fs, 'realpath', async (file, ...args) => {
    if (file === chosen) {
      checked();
      await held;
    }
    return resolvePath(file, ...args);
  });
  const choosing = adapter.chooseFolder(target);
  await checking;
  try {
    assert.equal((await adapter.status(target)).ok, true);
    assert.equal((await take('clip A.mp4')).ok, true);
  } finally {
    release();
    assert.equal((await choosing).mediaFolder, chosen);
  }
});

test('AC-7: expired pre-rename setup work and queued writes cannot publish or dispatch late', async t => {
  let chosen;
  const { promise: writing, resolve: started } = Promise.withResolvers();
  const { promise: held, resolve: release } = Promise.withResolvers();
  const { adapter, target, fake, take, root, setupFile } = await playerFixture(t, {
    inputs: [{ type: 'VideoList', title: 'NoaCG Clips' }],
  }, { timeoutMs: 350 }, { persisted: true, picker: async () => chosen });
  chosen = join(root, 'Chosen');
  await mkdir(chosen);
  const write = fs.writeFile;
  const tempPaths = [];
  t.mock.method(fs, 'writeFile', async (file, ...args) => {
    if (String(file).startsWith(setupFile + '.')) {
      tempPaths.push(file);
      started();
      await held;
    }
    return write(file, ...args);
  });
  const taking = take('clip A.mp4');
  await writing;
  try {
    const result = await Promise.race([taking, sleep(1200).then(() => undefined)]);
    assert.equal(result?.ok, false, 'a stalled setup writer releases the caller and the mixer turn');
    assert.equal(result.error.code, 'unreachable');
    assert.equal((await adapter.status(target)).ok, true);
    await assert.rejects(adapter.chooseFolder(target), { name: 'Error', message: /publish the vMix setup within/ });
  } finally {
    release();
    await taking;
  }
  // Wait for actual writer settlement through the next legitimate update, on an unrelated port.
  await adapter.chooseFolder({ ...target, port: target.port === 65535 ? 1 : target.port + 1 });
  const kept = JSON.parse(await readFile(setupFile, 'utf8'));
  assert.equal(kept.ports[target.port], undefined);
  assert.equal(tempPaths.length, 2, 'expired queued save never opened a temporary file');
  assert.deepEqual(fake.functions, []);
});

test('AC-7: a pending key publication fences playback and allows only recovery with the same GUID', async t => {
  const { promise: renaming, resolve: started } = Promise.withResolvers();
  const { promise: held, resolve: release } = Promise.withResolvers();
  const { adapter, target, fake, player, take, root, media, setupFile } = await playerFixture(t, {
    inputs: [{ type: 'VideoList', title: 'NoaCG Clips', state: 'Running' }],
  }, { timeoutMs: 350 }, { persisted: true });
  const input = fake.inputs[0];
  input.list = [join(root, 'clip A.mp4')];
  const oldKey = 'c123c558-633c-4aa4-acd4-65b433f5dd2a';
  await media.keepPlayer(target.port, 'clips', oldKey, true);
  const rename = fs.rename;
  t.mock.method(fs, 'rename', async (from, to) => {
    if (to === setupFile) {
      started();
      await held;
    }
    return rename(from, to);
  });
  const taking = take('clip B.mp4');
  await renaming;
  try {
    const result = await Promise.race([taking, sleep(1200).then(() => undefined)]);
    assert.equal(result?.ok, false);
    assert.equal(result.error.code, 'uncertain');
    assert.equal((await adapter.status(target)).ok, true);
    const overlay = await adapter.overlays(target);
    assert.equal(overlay.ok, true);
    assert.equal(overlay.value.players, undefined);
    assert.equal((await take('clip B.mp4')).error.code, 'uncertain');
    assert.equal((await adapter.act(target, { verb: 'pause', slot: player() })).ok, true);
    assert.deepEqual(fake.functions.map(fn => [fn.name, fn.params.Input]), [['Pause', input.key]]);
    fake.inputs.push({ ...input, key: oldKey, title: 'Previous player', list: [...input.list] });
    assert.equal((await adapter.act(target, { verb: 'clear', slot: player() })).error.code, 'uncertain');
    assert.deepEqual(fake.functions.map(fn => fn.name), ['Pause']);
  } finally {
    release();
    await taking;
  }
  // Drain the writer through an unrelated field update and then take an explicit fresh reading.
  await media.keepPlayer(target.port, 'audio', 'b123c558-633c-4aa4-acd4-65b433f5dd2a', true);
  assert.equal((await adapter.act(target, { verb: 'clear', slot: player() })).ok, true);
  assert.ok(fake.functions.every(fn => fn.params.Input === input.key));
  assert.equal(fake.inputs[1].list.length, 1);
});

test('AC-9: an unanswered folder publication fences media until rename settles, while recovery stays available', async t => {
  let chosen;
  const { promise: renaming, resolve: started } = Promise.withResolvers();
  const { promise: held, resolve: release } = Promise.withResolvers();
  const { adapter, target, fake, player, take, root, media, setupFile } = await playerFixture(t, {
    inputs: [{ type: 'VideoList', title: 'NoaCG Clips', state: 'Running' }],
  }, { timeoutMs: 350 }, { persisted: true, picker: async () => chosen });
  const input = fake.inputs[0];
  input.list = [join(root, 'clip A.mp4')];
  await media.keepPlayer(target.port, 'clips', input.key, true);
  chosen = join(root, 'Chosen');
  await mkdir(chosen);
  await writeFile(join(chosen, 'clip B.mp4'), 'inside');
  const rename = fs.rename;
  t.mock.method(fs, 'rename', async (from, to) => {
    if (to === setupFile) {
      started();
      await held;
    }
    return rename(from, to);
  });
  await withBridge(adapter, async post => {
    const choosing = post('/vmix/choose-folder', { target });
    await renaming;
    try {
      const result = await Promise.race([choosing, sleep(1200).then(() => undefined)]);
      assert.equal(result?.ok, false);
      assert.equal(result.error.code, 'uncertain');
      assert.equal((await post('/studio', { target })).error.code, 'uncertain');
      assert.equal((await adapter.list(target, 'media')).error.code, 'uncertain');
      assert.equal((await take('clip B.mp4')).error.code, 'uncertain');
      assert.equal((await adapter.status(target)).ok, true);
      assert.equal((await adapter.act(target, { verb: 'pause', slot: player() })).ok, true);
      assert.deepEqual(fake.functions.map(fn => fn.name), ['Pause']);
    } finally {
      release();
      await choosing;
    }
    await media.keepPlayer(target.port, 'clips', input.key, true);
    assert.equal((await post('/studio', { target })).mediaFolder, chosen);
    assert.equal((await take('clip B.mp4')).error.code, 'refused');
    assert.equal((await adapter.act(target, { verb: 'clear', slot: player() })).ok, true);
    assert.equal((await take('clip B.mp4')).ok, true);
  });
});


test('AC-7: a late creation marker is a barrier and never dispatches AddInput', async t => {
  const { promise: renaming, resolve: started } = Promise.withResolvers();
  const { promise: held, resolve: release } = Promise.withResolvers();
  const { adapter, target, fake, take, media, setupFile } = await playerFixture(t, {}, { timeoutMs: 350 }, { persisted: true });
  const rename = fs.rename;
  t.mock.method(fs, 'rename', async (from, to) => {
    if (to === setupFile) {
      started();
      await held;
    }
    return rename(from, to);
  });
  const taking = take('clip A.mp4');
  await renaming;
  try {
    const result = await Promise.race([taking, sleep(1200).then(() => undefined)]);
    assert.equal(result?.ok, false);
    assert.equal(result.error.code, 'uncertain');
    assert.equal((await take('clip A.mp4')).error.code, 'uncertain');
    assert.equal((await adapter.status(target)).ok, true);
  } finally {
    release();
    await taking;
  }
  await media.keepPlayer(target.port, 'audio', 'b123c558-633c-4aa4-acd4-65b433f5dd2a', true);
  assert.match((await media.setup(target.port)).adding.clips, GUID);
  const retry = await take('clip A.mp4');
  assert.equal(retry.error.code, 'refused');
  assert.match(retry.error.detail, /previous NoaCG Clips creation/);
  assert.deepEqual(fake.functions, []);
});

test('AC-7: a refused Add clears only its matching settled creation attempt', async t => {
  const { fake, take, media, target } = await playerFixture(t, {
    hook(line, socket) {
      if (!line.startsWith('FUNCTION AddInput ')) return false;
      socket.write('FUNCTION ER Video List unavailable\r\n');
      return true;
    },
  }, {}, { persisted: true });
  const result = await take('clip A.mp4');
  assert.equal(result.error.code, 'refused');
  assert.equal(result.error.raw, 'FUNCTION ER Video List unavailable');
  assert.equal((await media.setup(target.port)).adding.clips, undefined);
  assert.equal(fake.lines.filter(line => line.startsWith('FUNCTION AddInput ')).length, 1);
});

test('AC-7: loss of writer claim after the temporary file prevents publication', async t => {
  let ownership;
  const { fake, take, setupFile } = await playerFixture(t, {
    inputs: [{ type: 'VideoList', title: 'NoaCG Clips' }],
  }, {}, { persisted: true, ownershipProblem: () => ownership });
  const write = fs.writeFile;
  const rename = fs.rename;
  t.mock.method(fs, 'writeFile', async (file, ...args) => {
    await write(file, ...args);
    if (String(file).startsWith(setupFile + '.')) ownership = 'Another Bridge owns this setup.';
  });
  const publishing = t.mock.method(fs, 'rename', rename);
  const result = await take('clip A.mp4');
  assert.equal(result.error.code, 'refused');
  assert.equal(result.error.detail, ownership);
  assert.equal(publishing.mock.callCount(), 0);
  await assert.rejects(readFile(setupFile), { code: 'ENOENT' });
  assert.deepEqual(fake.functions, []);
});


test('AC-7: a missed selection observation after ACK stays uncertain and never sends Play', async t => {
  let selected = false;
  const { promise: checking, resolve: started } = Promise.withResolvers();
  const { promise: held, resolve: release } = Promise.withResolvers();
  const { take, adapter, fake, target, media } = await playerFixture(t, {
    inputs: [{ type: 'VideoList', title: 'NoaCG Clips', state: 'Paused' }],
    afterFunction(name) {
      if (name === 'SelectIndex') selected = true;
      return false;
    },
  }, { timeoutMs: 450 });
  const relativeFile = media.relativeFile;
  media.relativeFile = async (...args) => {
    if (selected) {
      started();
      await held;
    }
    return relativeFile(...args);
  };
  const taking = take('clip A.mp4');
  await checking;
  try {
    const result = await Promise.race([taking, sleep(1200).then(() => undefined)]);
    assert.equal(result?.error?.code, 'uncertain');
    assert.match(result.error.detail, /selecting the requested file/);
    assert.equal((await adapter.status(target)).ok, true);
  } finally {
    release();
    await taking;
  }
  assert.equal(fake.functions.at(-1).name, 'SelectIndex');
  assert.equal(fake.inputs[0].state, 'Paused');
});

test('AC-8: a known new GUID survives an unsaved setup until the next explicit Take', { timeout: 5000 }, async t => {
  const { promise: writing, resolve: started } = Promise.withResolvers();
  const { promise: held, resolve: release } = Promise.withResolvers();
  const { target, fake, take, media, setupFile } = await playerFixture(t, {}, { timeoutMs: 950 }, { persisted: true });
  const write = fs.writeFile;
  t.mock.method(fs, 'writeFile', async (file, data, ...args) => {
    if (String(file).startsWith(setupFile + '.') && String(data).includes('"ready":false')) {
      started();
      await held;
    }
    return write(file, data, ...args);
  });
  const taking = take('clip A.mp4');
  await writing;
  try {
    assert.equal((await taking).error.code, 'unreachable');
    assert.deepEqual(fake.functions.map(fn => fn.name), ['AddInput']);
  } finally {
    release();
    await taking;
  }
  await media.keepPlayer(target.port, 'audio', 'b123c558-633c-4aa4-acd4-65b433f5dd2a', true);
  assert.match((await media.setup(target.port)).adding.clips, GUID);
  const input = fake.inputs[0];
  assert.equal(input.title, 'List');
  assert.equal((await take('clip A.mp4')).ok, true);
  assert.equal(fake.functions.filter(fn => fn.name === 'AddInput').length, 1);
  assert.ok(fake.functions.slice(1).every(fn => fn.params.Input === input.key));
  assert.equal((await media.setup(target.port)).adding.clips, undefined);
});


test('AC-8: native empty-list Loop ACK leaves loop false, so Take applies it after the append', async t => {
  const { fake, take } = await playerFixture(t, { inputs: [{ type: 'VideoList', title: 'NoaCG Clips' }] });
  const [input] = fake.inputs;
  const conn = new VmixConnection(fake.port);
  try {
    assert.equal((await conn.open(Date.now() + 1000)).ok, true);
    const reply = await conn.command(functionLine('LoopOn', { Input: input.key }), Date.now() + 1000);
    assert.equal(reply.status, 'OK');
    const read = await conn.command('XML', Date.now() + 1000);
    assert.equal(parseVmixXml(read.body).lists.get(input.key).loop, false);
  } finally {
    conn.close();
  }

  const result = await take('clip A.mp4', { loop: true });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(input.loop, true);
  assert.deepEqual(fake.functions.slice(-7).map(fn => fn.name), ['ListAdd', 'LoopOn', 'SetAlpha', 'SelectIndex', 'SetVolume', 'SetGain', 'Play']);
});

test('AC-8: an acknowledged populated Loop no-op never selects or plays the replacement', async t => {
  const { fake, root, take } = await playerFixture(t, {
    ignore: ['LoopOn'], inputs: [{ type: 'VideoList', title: 'NoaCG Clips', state: 'Running' }],
  }, { timeoutMs: 650 });
  const input = fake.inputs[0];
  input.list = [join(root, 'clip A.mp4')];
  const result = await take('clip B.mp4', { loop: true });
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'uncertain');
  assert.match(result.error.detail, /setting the Take loop/);
  assert.deepEqual(input.list, [join(root, 'clip A.mp4'), join(root, 'clip B.mp4')]);
  assert.equal(input.selectedIndex, 1);
  assert.equal(input.state, 'Running');
  assert.equal(input.loop, false);
  const append = fake.functions.findIndex(fn => fn.name === 'ListAdd');
  assert.deepEqual(fake.functions.slice(append).map(fn => fn.name), ['ListAdd', 'LoopOn']);
});

/** The fake media and Bridge timers share a controllable clock. An explicit read joins each port turn. */
async function timedFixture(t, fakeOptions, mediaOptions, adapterOptions) {
  let now = 0;
  const callbacks = new Map();
  const clock = {
    now: () => now,
    schedule(delay, callback) {
      const at = now + delay;
      callbacks.set(callback, at);
      return () => callbacks.delete(callback);
    },
  };
  const fixture = await playerFixture(t, { now: clock.now, ...fakeOptions }, { ...adapterOptions, clipClock: clock }, mediaOptions);
  const { adapter, target, fake, player } = fixture;
  const joinTurn = () => adapter.overlays(target);
  async function advance(ms) {
    const end = now + ms;
    for (let i = 0; callbacks.size && i < 500; i++) {
      const [callback, at] = [...callbacks].sort((left, right) => left[1] - right[1])[0];
      if (at > end) break;
      now = at;
      callbacks.delete(callback);
      callback();
      await joinTurn();
    }
    now = end;
  }
  const row = () => fake.inputs.find(input => input.title === 'NoaCG Clips');
  const read = async () => (await joinTurn()).value.players.find(input => input.player === 'clips');
  const expected = (instance, verb, settings = {}) => adapter.act(target, {
    verb, slot: player(), item: { kind: 'media', name: 'clip B.mp4' }, expectedPlayerInstance: instance,
    requireMeasuredPlayer: true, ...settings,
  });
  return { ...fixture, row, read, expected, advance, joinTurn, callbacks, now: clock.now };
}

test('AC-12: trimmed Take covers a stopped selection, confirms the seek, and holds the measured segment', async t => {
  const selected = [];
  const plays = [];
  const fixture = await timedFixture(t, {
    selectDelayMs: 90,
    afterFunction(name) {
      const input = fixture.row();
      if (name === 'SelectIndex') selected.push({ selected: input.selectedIndex, state: input.state, alpha: input.alpha, fader: input.fader });
      if (name === 'Play') plays.push({ file: input.list[input.selectedIndex - 1], position: input.position, alpha: input.alpha });
      return false;
    },
  });
  assert.equal((await fixture.take('clip A.mp4')).ok, true);
  const then = fixture.fake.functions.length;
  const held = await fixture.take('clip B.mp4', { playback: { trim: { in: 0.25, out: 0.85 }, gain: 0.0625 } });
  assert.equal(held.ok, true, JSON.stringify(held));
  const names = fixture.fake.functions.slice(then).map(fn => fn.name);
  assert.ok(names.indexOf('Pause') < names.indexOf('ListAdd'));
  assert.ok(names.indexOf('SelectIndex') < names.indexOf('SetPosition'));
  assert.ok(names.indexOf('SetPosition') < names.indexOf('Play'));
  assert.deepEqual(selected.at(-1), { selected: 1, state: 'Paused', alpha: 0, fader: 0 });
  assert.deepEqual(plays.at(-1), { file: join(fixture.root, 'clip B.mp4'), position: 250, alpha: 0 });
  assert.deepEqual((await fixture.read()).segment, { start: 0.25, length: 0.6 });
  assert.equal((await fixture.read()).position, 0);
  assert.equal(fixture.row().fader, 50);
  assert.equal(fixture.row().gain, 0);
  await fixture.advance(1100);
  assert.equal(fixture.row().state, 'Paused');
  assert.ok(fixture.row().position >= 850 && fixture.row().position <= 890);
  assert.equal((await fixture.read()).instance, held.instance);
  assert.ok(fixture.fake.functions.slice(then).every(fn => ['Pause', 'AutoPlayNextOff', 'ListAdd', 'LoopOff', 'SetAlpha', 'SetVolume', 'SetGain', 'SelectIndex', 'SetPosition', 'Play', 'ListRemove'].includes(fn.name)));
});

test('AC-12: a transient vMix seek sample and a still trim cannot reveal or play the replacement', async t => {
  const fixture = await timedFixture(t, {
    afterFunction(name) {
      if (name === 'SetPosition') setTimeout(() => { fixture.row().position = 0; }, 35);
      return false;
    },
  });
  assert.equal((await fixture.take('clip A.mp4')).ok, true);
  const then = fixture.fake.functions.length;
  const result = await fixture.take('clip B.mp4', { playback: { trim: { in: 0.5, out: 1.5 } } });
  assert.equal(result.ok, false);
  assert.equal(fixture.row().alpha, 0);
  assert.equal(fixture.row().fader, 0);
  assert.equal(fixture.fake.functions.slice(then).some(fn => fn.name === 'Play'), false);
  const end = fixture.fake.lines.length;
  const still = await fixture.take('still.png', { playback: { trim: { out: 1 } } });
  assert.equal(still.ok, false);
  assert.equal(fixture.fake.lines.length, end);
  const before = fixture.fake.functions.length;
  assert.equal((await fixture.take('clip A.mp4')).ok, true);
  const replacement = fixture.fake.functions.slice(before);
  const playing = replacement.findIndex(fn => fn.name === 'Play');
  const reveal = replacement.findIndex(fn => ['SetAlpha', 'SetVolume'].includes(fn.name) && Number(fn.params.Value) > 0);
  assert.ok(playing >= 0 && reveal > playing);
});

test('AC-12: a guarded Loop rewinds within its segment, and changing it to Clear disarms Loop', async t => {
  const fixture = await timedFixture(t);
  const current = await fixture.take('clip B.mp4', { playback: { end: 'loop', trim: { in: 0.5, out: 1.1 } } });
  assert.equal(current.ok, true, JSON.stringify(current));
  assert.equal(fixture.row().loop, false);
  assert.equal((await fixture.read()).loop, true);
  await fixture.advance(625);
  assert.equal(fixture.row().state, 'Running');
  assert.equal((await fixture.read()).instance, current.instance);
  assert.deepEqual(fixture.fake.functions.filter(fn => fn.name === 'SetPosition').map(fn => fn.params.Value), ['500', '500']);
  assert.equal((await fixture.expected(current.instance, 'ending', { playback: { end: 'clear' } })).ok, true);
  await fixture.advance(750);
  assert.equal((await fixture.read()).producer, 'empty');
  assert.equal(fixture.fake.functions.filter(fn => fn.name === 'ListRemoveAll').length, 1);
});

test('AC-12: one audio ramp and one alpha step per control frame, then faded Out confirms removal', async t => {
  const fixture = await timedFixture(t);
  const take = await fixture.take('clip B.mp4', { playback: { fadeIn: 0.2, gain: 10 ** (6 / 20) } });
  assert.equal(take.ok, true, JSON.stringify(take));
  assert.equal(fixture.row().alpha, 0);
  assert.equal(fixture.row().fader, 0);
  assert.ok(Math.abs(fixture.row().gain - 6) < 0.0001);
  await fixture.advance(200);
  assert.equal(fixture.row().alpha, 255);
  assert.equal(fixture.row().fader, 100);
  assert.deepEqual(fixture.fake.functions.filter(fn => fn.name === 'SetAlpha').map(fn => Number(fn.params.Value)), [0, 51, 102, 153, 204, 255]);
  assert.deepEqual(fixture.fake.functions.filter(fn => fn.name === 'SetVolumeFade').map(fn => fn.params.Value), ['100,200']);
  const out = fixture.expected(take.instance, 'out', { fadeOut: 0.2 });
  await fixture.joinTurn();
  await fixture.advance(199);
  assert.equal(fixture.row().list.length, 1);
  await fixture.advance(41);
  assert.equal((await out).ok, true);
  assert.equal(fixture.row().fader, 0);
  assert.equal(fixture.row().alpha, 0);
  assert.deepEqual(fixture.fake.functions.filter(fn => fn.name === 'SetVolumeFade').map(fn => fn.params.Value), ['100,200', '0,200']);
  const next = await fixture.take('clip B.mp4');
  assert.equal(next.ok, true);
  assert.equal(fixture.row().gain, 0);
  assert.equal(fixture.row().fader, 100);
});

test('AC-12: a late Clear settles a conflicting audio ramp without airing past the trimmed boundary', async t => {
  const fixture = await timedFixture(t);
  const take = await fixture.take('clip B.mp4', { playback: { trim: { out: 0.1 }, fadeIn: 0.5 } });
  assert.equal(take.ok, true, JSON.stringify(take));
  await fixture.advance(80);
  const ending = await fixture.expected(take.instance, 'ending', { playback: { end: 'clear', fadeOut: 0.2 } });
  assert.equal(ending.ok, true, JSON.stringify(ending));
  await fixture.advance(45);
  assert.equal(fixture.row().alpha, 0);
  assert.equal(fixture.row().state, 'Paused');
  assert.equal(fixture.row().list.length, 1);
  assert.deepEqual(fixture.fake.functions.filter(fn => fn.name === 'SetVolumeFade').map(fn => fn.params.Value), ['100,500', '0,40']);
  await fixture.advance(60);
  assert.equal(fixture.row().fader, 0);
  assert.equal((await fixture.read()).producer, 'empty');
});

test('AC-12: an untrimmed clip can arm or disarm Clear, and stale same-file commands send nothing', async t => {
  const fixture = await timedFixture(t);
  const first = await fixture.take('clip B.mp4');
  assert.equal((await fixture.expected(first.instance, 'ending', { playback: { end: 'clear' } })).ok, true);
  assert.equal((await fixture.expected(first.instance, 'ending', { playback: { end: 'hold' } })).ok, true);
  await fixture.advance(4100);
  assert.equal((await fixture.read()).playerCompleted, true);
  assert.equal(fixture.row().state, 'Completed');
  assert.equal(fixture.row().list.length, 1);
  const next = await fixture.take('clip B.mp4');
  assert.notEqual(next.instance, first.instance);
  const before = fixture.fake.functions.length;
  const stale = await fixture.expected(first.instance, 'ending', { playback: { end: 'clear' } });
  assert.equal(stale.ok, false);
  assert.equal(fixture.fake.functions.length, before);
  assert.equal((await fixture.expected(next.instance, 'ending', { playback: { end: 'clear' } })).ok, true);
  await fixture.advance(4200);
  assert.equal((await fixture.read()).producer, 'empty');
});

test('AC-12: an applied unknown automatic write disarms without sending later frames', async t => {
  let lost = false;
  const fixture = await timedFixture(t, {
    afterFunction(name, params, socket) {
      if (name === 'SetAlpha' && Number(params.Value) > 0 && Number(params.Value) < 255) {
        lost = true;
        socket.destroy();
        return true;
      }
      return false;
    },
  });
  const initial = await fixture.take('clip B.mp4', { playback: { fadeIn: 0.5, end: 'clear' } });
  assert.equal(initial.ok, true);
  await fixture.advance(50);
  await fixture.joinTurn();
  assert.equal(lost, true);
  const count = fixture.fake.functions.length;
  await fixture.advance(5000);
  assert.equal(fixture.fake.functions.length, count);
  assert.equal(fixture.row().list.length, 1);
});

test('AC-12: work queued before a later Take does not read or write the later generation', async t => {
  const fixture = await timedFixture(t);
  const first = await fixture.take('clip B.mp4', { playback: { trim: { out: 0.25 } } });
  assert.equal(first.ok, true);
  const [stale] = fixture.callbacks.keys();
  assert.equal(typeof stale, 'function');
  const next = fixture.take('clip A.mp4');
  stale();
  const replaced = await next;
  assert.equal(replaced.ok, true);
  const stop = fixture.fake.lines.length;
  await fixture.advance(1000);
  assert.equal((await fixture.read()).instance, replaced.instance);
  assert.ok(!fixture.fake.lines.slice(stop).some(line => line.startsWith('FUNCTION ') || line.startsWith('XMLTEXT ')));
  assert.equal(fixture.row().state, 'Running');
});

test('AC-12: pausing a guarded clip holds its trim clock and Resume uses fresh media time', async t => {
  const fixture = await timedFixture(t);
  const result = await fixture.take('clip B.mp4', { playback: { trim: { in: 0.5, out: 1.1 } } });
  assert.equal(result.ok, true);
  await fixture.advance(250);
  assert.equal((await fixture.expected(result.instance, 'pause')).ok, true);
  const paused = await fixture.read();
  await fixture.advance(2000);
  assert.equal((await fixture.read()).position, paused.position);
  assert.equal((await fixture.expected(result.instance, 'resume')).ok, true);
  await fixture.advance(420);
  assert.equal((await fixture.read()).paused, true);
  assert.equal((await fixture.read()).position, 0.6);
});

test('AC-12: HTTP advertises timed playback and binds new verbs to the exact held instance', async t => {
  const fixture = await timedFixture(t);
  await withBridge(fixture.adapter, async (post, base) => {
    const { target, player, fake } = fixture;
    const health = await (await fetch(base + '/health')).json();
    assert.ok(health.features.includes('vmix-player-timed'));
    assert.ok(health.features.includes('media-copy'));
    const status = await post('/status', { target });
    assert.deepEqual(status.capabilities, ['state', 'end', 'fade', 'trim', 'level']);
    const action = { slot: player(), item: { kind: 'media', name: 'clip B.mp4' } };
    const tooLoud = await post('/act', { target, action: { ...action, verb: 'take', playback: { gain: 10 ** (6.1 / 20) } } });
    assert.equal(tooLoud.ok, false);
    assert.match(tooLoud.error.detail, /above \+6 dB/);
    assert.deepEqual(fake.functions, []);
    const current = await post('/act', { target, action: { ...action, verb: 'take', playback: { gain: 10 ** (6 / 20) } } });
    assert.equal(current.ok, true, JSON.stringify(current));
    assert.equal(fixture.row().gain, 6);
    const previous = fake.functions.length;
    for (const refused of [
      { ...action, verb: 'ending-player-held', expectedPlayerInstance: 'stale', playback: { end: 'clear' } },
      { ...action, verb: 'out-player-held', expectedPlayerInstance: current.instance, fadeOut: 0.5 },
      { ...action, verb: 'out-player-fade-held', expectedPlayerInstance: current.instance },
    ]) {
      assert.equal((await post('/act', { target, action: refused })).ok, false);
    }
    assert.equal(fake.functions.length, previous);
    const updated = await post('/act', {
      target, action: { ...action, verb: 'ending-player-held', expectedPlayerInstance: current.instance, playback: { end: 'clear' } },
    });
    assert.equal(updated.ok, true, JSON.stringify(updated));
    assert.equal(updated.instance, current.instance);
    assert.ok(updated.generation > current.generation);
    await fixture.advance(4300);
    assert.equal((await fixture.read()).producer, 'empty');
  });
});

test('AC-12: an unreadable full snapshot disarms Clear while preserving the held instance', async t => {
  let unreadable = false;
  const fixture = await timedFixture(t, {
    hook(line, socket) {
      if (!unreadable || line !== 'XML') return false;
      const malformed = '<vmix>\r\n';
      socket.write(`XML ${Buffer.byteLength(malformed)}\r\n${malformed}`);
      return true;
    },
  });
  const take = await fixture.take('clip B.mp4', { playback: { end: 'clear' } });
  assert.equal(take.ok, true, JSON.stringify(take));
  unreadable = true;
  assert.equal((await fixture.adapter.status(fixture.target)).ok, false);
  unreadable = false;
  assert.equal((await fixture.read()).instance, take.instance);
  const previous = fixture.fake.functions.length;
  await fixture.advance(4300);
  assert.equal((await fixture.read()).instance, take.instance);
  assert.equal(fixture.fake.functions.length, previous);

  const armed = await fixture.expected(take.instance, 'ending', { playback: { end: 'clear' } });
  assert.equal(armed.ok, true, JSON.stringify(armed));
  await fixture.advance(600);
  assert.equal((await fixture.read()).producer, 'empty');
});

test('AC-12: an unreadable compact position before faded Out also disarms the earlier Clear', async t => {
  for (const [label, response] of [['malformed', 'XMLTEXT OK unreadable'], ['missing', 'XMLTEXT ER XML Entry Not Found']]) {
    await t.test(label, async t => {
      let unreadable = false;
      const fixture = await timedFixture(t, {
        hook(line, socket) {
          if (!unreadable || !line.startsWith('XMLTEXT ') || !line.endsWith('/@position')) return false;
          socket.write(response + '\r\n');
          return true;
        },
      });
      const take = await fixture.take('clip B.mp4', { playback: { end: 'clear' } });
      assert.equal(take.ok, true, JSON.stringify(take));
      const previous = fixture.fake.functions.length;
      unreadable = true;
      const out = await fixture.expected(take.instance, 'out', { fadeOut: 0.2 });
      assert.equal(out.ok, false);
      assert.match(out.error.detail, /confirm the current playback phase/);
      assert.equal(fixture.fake.functions.length, previous);

      unreadable = false;
      await fixture.advance(4300);
      assert.equal((await fixture.read()).instance, take.instance);
      assert.equal(fixture.fake.functions.length, previous);
    });
  }
});

test('AC-12: short Loop keeps measuring each lap and a rebounding rewind stays covered', async t => {
  let seeks = 0;
  let rebounds = false;
  const reveals = [];
  const fixture = await timedFixture(t, {
    afterFunction(name, params) {
      if (name === 'SetPosition' && ++seeks > 1 && rebounds) {
        setTimeout(() => { fixture.row().position = 0; }, 35);
      }
      if ((name === 'SetAlpha' || name === 'SetVolume') && Number(params.Value) > 0) {
        const row = fixture.row();
        reveals.push({ function: name, path: row.list[row.selectedIndex - 1], at: fixture.now() });
      }
      return false;
    },
  });
  const result = await fixture.take('clip B.mp4', { playback: { trim: { in: 0.5, out: 0.6 }, end: 'loop' } });
  assert.equal(result.ok, true);
  await fixture.advance(235);
  assert.ok(seeks >= 3, 'short loops must re-measure inside one segment after each rewind');
  rebounds = true;
  await fixture.advance(100);
  assert.equal(fixture.row().state, 'Paused');
  assert.equal(fixture.row().alpha, 0);
  assert.equal(fixture.row().muted, true, 'the failed seek stays silent without restarting the native fader');
  const earlier = reveals.length;
  assert.equal((await fixture.expected(result.instance, 'resume')).ok, false);
  await fixture.expected(result.instance, 'pause');
  assert.equal((await fixture.expected(result.instance, 'ending', { playback: { end: 'hold' } })).ok, false);
  assert.equal(reveals.length, earlier);
  assert.equal((await fixture.take('clip A.mp4')).ok, true);
  assert.equal(reveals.length, earlier + 2);
  assert.ok(reveals.slice(earlier).every(event => event.path === join(fixture.root, 'clip A.mp4')));
});



test('AC-12: both Resume wire forms reject a stopped clip outside the half-open trim without writing', async t => {
  const fixture = await timedFixture(t);
  await withBridge(fixture.adapter, async post => {
    const { target, player, fake } = fixture;
    const slot = player();
    const action = action => post('/act', { target, action: { slot, ...action } });
    const take = await action({ verb: 'take', item: { kind: 'media', name: 'clip B.mp4' }, playback: { trim: { in: 0.5, out: 1 } } });
    assert.equal(take.ok, true);
    assert.equal((await action({ verb: 'pause-player-held', expectedPlayerInstance: take.instance })).ok, true);
    const count = fake.functions.length;
    fixture.row().position = 499;
    assert.equal((await action({ verb: 'resume-player-held', expectedPlayerInstance: take.instance })).ok, false);
    fixture.row().position = 1000;
    assert.equal((await action({ verb: 'resume' })).ok, false);
    assert.equal(fake.functions.length, count);
    assert.equal(fixture.row().state, 'Paused');
  });
});

test('AC-12: trimmed Resume keeps the player covered when the native Play rebounds below in', async t => {
  let resuming = false;
  const fixture = await timedFixture(t, {
    afterFunction(name) {
      if (resuming && name === 'Play') fixture.row().position = 470;
      return false;
    },
  });
  const take = await fixture.take('clip B.mp4', { playback: { trim: { in: 0.5, out: 1 } } });
  assert.equal(take.ok, true);
  assert.equal((await fixture.expected(take.instance, 'pause')).ok, true);
  fixture.row().muted = false;
  resuming = true;
  const start = fixture.fake.functions.length;
  assert.equal((await fixture.expected(take.instance, 'resume')).ok, false);
  assert.deepEqual(fixture.fake.functions.slice(start).map(fn => fn.name), ['SetAlpha', 'AudioOff', 'Play']);
  assert.equal(fixture.row().alpha, 0);
  assert.equal(fixture.row().muted, true);
});

test('AC-12: Clear rechecks stopped state and exact zero in the same final scalar as the trim boundary', async t => {
  for (const changed of ['volume', 'state']) {
    await t.test(changed, async t => {
      let injected = false;
      let fixture;
      fixture = await timedFixture(t, {
        hook(line) {
          if (line.startsWith('XMLTEXT ') && line.includes("[@state='Paused']") &&
              line.includes('@position >= 500 or') && /\[@position=\d+\]/.test(line) && line.includes('number(@volume)=0')) {
            injected = true;
            if (changed === 'volume') fixture.row().fader = 25;
            else fixture.row().state = 'Running';
          }
          return false;
        },
      });
      assert.equal((await fixture.take('clip B.mp4', { playback: { trim: { out: 0.5 }, end: 'clear', fadeOut: 0.1 } })).ok, true);
      await fixture.advance(600);
      assert.equal(injected, true);
      assert.ok(fixture.row().list.length);
      assert.equal(fixture.row().alpha, 0);
      assert.equal(fixture.fake.functions.some(fn => fn.name === 'ListRemoveAll'), false);
    });
  }
});

test('AC-12: the scalar guard rejects a duplicate GUID before checking its list or state', async t => {
  const fixture = await timedFixture(t, {
    inputs: [{ key: '101010af-1111-4222-a333-123456abcdef', title: 'NoaCG Clips', type: 'VideoList' }],
  });
  const take = await fixture.take('clip B.mp4', { playback: { trim: { out: 0.3 } } });
  assert.equal(take.ok, true);
  const count = fixture.fake.functions.length;
  const original = fixture.row();
  const duplicate = original.key.toUpperCase();
  assert.notEqual(duplicate, original.key);
  fixture.fake.inputs.push({ key: duplicate, title: 'Different input', type: 'Blank' });
  await fixture.advance(600);
  assert.equal(fixture.fake.functions.length, count);
  assert.ok(fixture.fake.lines.some(line => line.startsWith('XMLTEXT ') && line.includes("inputs[count(input[translate(@key,")));
  assert.equal(original.state, 'Running');
});

test('AC-12: a trimmed Loop keeps its cover when the exact occurrence has the wrong steady level', async t => {
  const fixture = await timedFixture(t);
  const taken = await fixture.take('clip B.mp4', {
    playback: { end: 'loop', trim: { in: 0.5, out: 2 }, gain: 0.0625 },
  });
  assert.equal(taken.ok, true, JSON.stringify(taken));
  assert.equal(fixture.row().fader, 50);
  fixture.row().fader = 90;
  const previous = fixture.fake.functions.length;
  await fixture.advance(2000);
  const writes = fixture.fake.functions.slice(previous);
  assert.ok(writes.some(fn => fn.name === 'SetPosition'), 'the owned rewind reached its reveal check');
  assert.ok(writes.every(fn => fn.name !== 'AudioOn' && !(fn.name === 'SetAlpha' && Number(fn.params.Value) > 0)));
  assert.equal(fixture.row().alpha, 0);
  assert.equal(fixture.row().muted, true);
});

test('AC-12: Loop and Resume require the steady fader once an entrance has elapsed', async t => {
  for (const mode of ['Loop', 'Resume']) {
    await t.test(mode, async t => {
      let fault = false;
      let beforeReveal;
      const fixture = await timedFixture(t, {
        inputs: [{ type: 'VideoList', title: 'NoaCG Clips', muted: false }],
        afterFunction(name) {
          if (!fault || name !== 'Play') return false;
          beforeReveal = fixture.fake.functions.length;
          delete fixture.row().volumeRamp;
          fixture.row().fader = 90;
          return false;
        },
      });
      const take = await fixture.take('clip B.mp4', {
        playback: { trim: { in: 0.5, out: mode === 'Loop' ? 1.5 : 3 }, end: mode === 'Loop' ? 'loop' : 'hold', fadeIn: 1 },
      });
      assert.equal(take.ok, true, JSON.stringify(take));
      if (mode === 'Resume') {
        await fixture.advance(120);
        assert.equal((await fixture.expected(take.instance, 'pause')).ok, true);
        // Keep the native ramp unsettled when the Bridge reaches the entrance endpoint.
        fixture.row().volumeRamp.duration = 1500;
        await fixture.advance(1000);
      }
      fault = true;
      if (mode === 'Loop') await fixture.advance(1100);
      else assert.equal((await fixture.expected(take.instance, 'resume')).ok, false);
      assert.notEqual(beforeReveal, undefined, 'the replacement playback was confirmed under cover');
      const writes = fixture.fake.functions.slice(beforeReveal);
      assert.ok(writes.every(fn => fn.name !== 'AudioOn' && !(fn.name === 'SetAlpha' && Number(fn.params.Value) > 0)));
      assert.equal(fixture.row().alpha, 0);
      assert.equal(fixture.row().muted, true);
    });
  }
});

test('AC-12: a short Loop restarts under cover without restarting or jumping its entrance', async t => {
  const fixture = await timedFixture(t);
  const take = await fixture.take('clip B.mp4', { playback: { trim: { in: 0.5, out: 0.6 }, end: 'loop', fadeIn: 1 } });
  assert.equal(take.ok, true);
  fixture.row().muted = false;
  const start = fixture.fake.functions.length;
  await fixture.advance(235);
  const calls = fixture.fake.functions.slice(start);
  assert.ok(calls.filter(fn => fn.name === 'SetPosition').length >= 2);
  assert.equal(calls.filter(fn => fn.name === 'AudioOn').length, calls.filter(fn => fn.name === 'AudioOff').length);
  assert.ok(calls.some(fn => fn.name === 'AudioOff'));
  assert.equal(fixture.row().muted, false);
  assert.ok(fixture.row().alpha > 0 && fixture.row().alpha < 65, 'each lap resumes the elapsed entrance frame');
  assert.ok(fixture.row().fader > 0 && fixture.row().fader < 25);
  assert.equal(fixture.fake.functions.filter(fn => fn.name === 'SetVolumeFade').length, 1);
  assert.equal(calls.some(fn => fn.name === 'SetVolume'), false);
});

test('AC-12: a live ending change keeps the entrance moving on a held trim', async t => {
  const fixture = await timedFixture(t);
  const take = await fixture.take('clip B.mp4', { playback: { trim: { out: 0.18 }, fadeIn: 1 } });
  assert.equal(take.ok, true);
  await fixture.advance(240);
  assert.equal(fixture.row().state, 'Paused');
  assert.ok(fixture.row().alpha > 0 && fixture.row().alpha < 255);
  const hold = fixture.row().position;
  const calls = fixture.fake.functions.length;
  const changed = await fixture.expected(take.instance, 'ending', { playback: { end: 'loop' } });
  assert.equal(changed.ok, true);
  await fixture.advance(900);
  assert.equal(fixture.row().alpha, 255);
  assert.equal(fixture.row().fader, 100);
  assert.equal(fixture.row().state, 'Paused');
  assert.equal(fixture.row().position, hold);
  assert.ok(fixture.fake.functions.slice(calls).every(fn => ['LoopOff', 'SetAlpha'].includes(fn.name)));
});

test('AC-12: a replacement Take during an entrance never reveals the previous occurrence', async t => {
  let replacing = false;
  const seen = [];
  const fixture = await timedFixture(t, {
    afterFunction(name, params) {
      if (!replacing) return false;
      const row = fixture.row();
      seen.push({ name, value: params.Value, selected: row.list[row.selectedIndex - 1], muted: row.muted });
      if (name === 'SetVolumeFade' && params.Value === '0,40') void fixture.advance(90);
      return false;
    },
  });
  assert.equal((await fixture.take('clip B.mp4', { playback: { fadeIn: 1 } })).ok, true);
  fixture.row().muted = false;
  await fixture.advance(200);
  replacing = true;
  assert.equal((await fixture.take('clip A.mp4')).ok, true);
  assert.ok(seen.some(entry => entry.name === 'AudioOff'));
  assert.ok(seen.some(entry => entry.name === 'AudioOn'));
  const reveals = seen.filter(entry => entry.name === 'AudioOn' || ['SetAlpha', 'SetVolume'].includes(entry.name) && Number(entry.value) > 0);
  assert.ok(reveals.length >= 3);
  assert.ok(reveals.every(entry => entry.selected === join(fixture.root, 'clip A.mp4')));
  assert.equal(fixture.row().muted, false);
});



test('AC-12: a confirmed prefix removal waits only for its own compact publication, still under cover', async t => {
  for (const outcome of ['settled', 'trim expired', 'contradictory state', 'malformed', 'different refusal', 'transport lost', 'LF not-found', 'LF success']) {
    await t.test(outcome, async t => {
      let removed = false;
      let samples = 0;
      const fixture = await timedFixture(t, {
        inputs: [{ type: 'VideoList', title: 'NoaCG Clips', muted: false }],
        afterFunction(name) {
          if (name === 'ListRemove') removed = true;
          return false;
        },
        hook(line, socket) {
          if (!removed || !line.startsWith('XMLTEXT ') || !line.endsWith('/@position') ||
              !line.includes("[@selectedIndex='1']") || !line.includes('count(list/item)=1')) return false;
          samples += 1;
          if (samples === 1) {
            if (outcome === 'trim expired') fixture.row().position = 1000;
            if (outcome === 'contradictory state') fixture.row().state = 'Paused';
            if (outcome === 'transport lost') socket.destroy();
            else if (outcome === 'malformed') socket.write('XMLTEXT OK decoder-pending\r\n');
            else if (outcome === 'different refusal') socket.write('XMLTEXT ER Invalid XPath\r\n');
            else if (outcome === 'LF not-found') socket.write('XMLTEXT ER XML Entry Not Found\n');
            else if (outcome === 'LF success') socket.write('XMLTEXT OK 500\n');
            else socket.write('XMLTEXT ER XML Entry Not Found\r\n');
            return true;
          }
          if (samples === 2 && ['settled', 'trim expired'].includes(outcome)) {
            socket.write('XMLTEXT ER XML Entry Not Found\r\n');
            return true;
          }
          return false;
        },
      });
      assert.equal((await fixture.take('clip A.mp4')).ok, true);
      const start = fixture.fake.functions.length;
      const take = await fixture.take('clip B.mp4', { playback: { trim: { in: 0.5, out: 1 } } });
      assert.ok(samples >= 1);
      const sent = fixture.fake.functions.slice(start);
      const open = sent.findIndex(fn => fn.name === 'AudioOn');
      if (outcome === 'settled') {
        assert.ok(samples >= 3, 'both strict bindings can miss before a valid successor');
        assert.equal(take.ok, true, JSON.stringify(take));
        assert.ok(open > sent.findIndex(fn => fn.name === 'ListRemove'));
        await fixture.advance(600);
        assert.equal(fixture.row().state, 'Paused');
      } else {
        assert.equal(take.ok, false);
        assert.equal(open, -1);
        assert.equal(fixture.row().alpha, 0);
        assert.equal(fixture.row().muted, true);
        if (['malformed', 'different refusal', 'transport lost', 'LF not-found', 'LF success'].includes(outcome)) assert.equal(samples, 1);
        const current = fixture.fake.functions.length;
        await fixture.advance(600);
        assert.equal(fixture.fake.functions.length, current);
      }
    });
  }
});

test('AC-12: own stopped SelectIndex waits for the compact successor before seeking, within its local limit', async t => {
  for (const outcome of ['settled', 'withheld scalar']) {
    await t.test(outcome, async t => {
      let selected = false;
      let firstSample;
      let attempts = 0;
      const fixture = await timedFixture(t, {
        afterFunction(name) {
          if (name === 'SelectIndex') selected = true;
          return false;
        },
        hook(line, socket) {
          if (!selected || !line.startsWith('XMLTEXT ') || !line.endsWith('/@position')) return false;
          attempts += 1;
          firstSample ??= Date.now();
          if (outcome === 'withheld scalar') return true;
          if (attempts > 2) return false;
          assert.equal(fixture.fake.functions.some(fn => fn.name === 'SetPosition' || fn.name === 'Play'), false);
          socket.write('XMLTEXT ER XML Entry Not Found\r\n');
          return true;
        },
      });
      const take = await fixture.take('clip B.mp4', { playback: { trim: { in: 0.5, out: 1 } } });
      assert.ok(firstSample);
      if (outcome === 'settled') assert.equal(take.ok, true, JSON.stringify(take));
      else {
        assert.equal(take.ok, false);
        assert.equal(attempts, 1);
        assert.ok(Date.now() - firstSample < 650, 'the native read itself uses the handoff deadline');
        assert.equal(fixture.fake.functions.some(fn => fn.name === 'SetPosition' || fn.name === 'Play'), false);
        assert.equal(fixture.row().alpha, 0);
      }
    });
  }
});

test('AC-12: an automatic Loop revalidates the boundary before alpha and separate mute writes', async t => {
  for (const change of ['before alpha', 'before mute']) {
    await t.test(change, async t => {
      let checking = false;
      let rewound = false;
      const fixture = await timedFixture(t, {
        inputs: [{ type: 'VideoList', title: 'NoaCG Clips', muted: false }],
        hook(line) {
          if (checking && change === 'before alpha' && line.endsWith('/@muted') && line.includes('@position >= 700')) {
            fixture.row().position = 540;
            rewound = true;
          }
          return false;
        },
        afterFunction(name, params) {
          if (checking && change === 'before mute' && name === 'SetAlpha' && params.Value === '0') {
            fixture.row().position = 540;
            rewound = true;
          }
          return false;
        },
      });
      const take = await fixture.take('clip B.mp4', { playback: { trim: { in: 0.5, out: 0.7 }, end: 'loop' } });
      assert.equal(take.ok, true, JSON.stringify(take));
      checking = true;
      const start = fixture.fake.functions.length;
      await fixture.advance(260);
      assert.equal(rewound, true);
      assert.deepEqual(fixture.fake.functions.slice(start).map(fn => fn.name), change === 'before mute' ? ['SetAlpha'] : []);
    });
  }
});

test('AC-12: a live ending change finishes a natural Completed clip entrance without another ramp', async t => {
  const fixture = await timedFixture(t);
  const take = await fixture.take('clip B.mp4', { playback: { fadeIn: 1 } });
  assert.equal(take.ok, true);
  fixture.row().position = fixture.row().duration - 50;
  await fixture.advance(240);
  assert.equal(fixture.row().state, 'Completed');
  assert.ok(fixture.row().alpha > 0 && fixture.row().alpha < 255);
  const start = fixture.fake.functions.length;
  const ending = await fixture.expected(take.instance, 'ending', { playback: { end: 'hold' } });
  assert.equal(ending.ok, true, JSON.stringify(ending));
  await fixture.advance(850);
  assert.equal(fixture.row().alpha, 255);
  assert.equal(fixture.row().fader, 100);
  assert.equal(fixture.row().state, 'Completed');
  assert.ok(fixture.fake.functions.slice(start).every(fn => ['LoopOff', 'SetAlpha'].includes(fn.name)));
  assert.equal(fixture.fake.functions.filter(fn => fn.name === 'SetVolumeFade').length, 1);
});

test('AC-12: a refused alpha restoration cannot expose the earlier item on the next Take', async t => {
  let refuseAlpha = false;
  let priorAlpha;
  let replacing = false;
  const reveals = [];
  const fixture = await timedFixture(t, {
    inputs: [{ type: 'VideoList', title: 'NoaCG Clips', muted: false }],
    afterFunction(name, params, socket) {
      const row = fixture.row();
      if (refuseAlpha && name === 'SetVolumeFade' && params.Value === '100,40') void fixture.advance(90);
      if (refuseAlpha && name === 'SetAlpha' && params.Value === '255') {
        refuseAlpha = false;
        row.alpha = 0;
        socket.write('FUNCTION ER Refused alpha\r\n');
        return true;
      }
      if (replacing && (name === 'AudioOn' || ['SetAlpha', 'SetVolume'].includes(name) && Number(params.Value) > 0)) {
        reveals.push(row.list[row.selectedIndex - 1]);
      }
      return false;
    },
  });
  const take = await fixture.take('clip B.mp4');
  assert.equal(take.ok, true);
  const exiting = fixture.expected(take.instance, 'out', { fadeOut: 1 });
  await fixture.joinTurn();
  await fixture.advance(240);
  priorAlpha = fixture.row().alpha;
  assert.ok(priorAlpha > 0 && priorAlpha < 255);
  refuseAlpha = true;
  assert.equal((await fixture.expected(take.instance, 'ending', { playback: { end: 'hold' } })).ok, false);
  assert.equal((await exiting).ok, false);
  assert.equal(fixture.row().alpha, 0);
  assert.equal(fixture.row().fader, 100);
  replacing = true;
  assert.equal((await fixture.take('clip A.mp4')).ok, true);
  assert.equal(reveals.length, 3);
  assert.ok(reveals.every(file => file === join(fixture.root, 'clip A.mp4')));
});

test('AC-12: malformed or expired native trim observations cannot release black or silence', async t => {
  for (const outcome of ['malformed', 'expired during fader prep', 'expired after AudioOn']) {
    await t.test(outcome, async t => {
      let defect = false;
      const fixture = await timedFixture(t, {
        inputs: [{ type: 'VideoList', title: 'NoaCG Clips', muted: false }],
        hook(line, socket) {
          if (!defect && outcome === 'malformed' && line.endsWith('/@position') && line.includes("[@state='Running']") &&
              line.includes('@position >= 500 and @position < 570')) {
            defect = true;
            socket.write('XMLTEXT OK not-a-position\r\n');
            return true;
          }
          return false;
        },
        afterFunction(name, params) {
          if (!defect && (outcome === 'expired during fader prep' && name === 'SetVolume' && params.Value === '100' ||
              outcome === 'expired after AudioOn' && name === 'AudioOn')) {
            defect = true;
            fixture.row().position = 570;
          }
          return false;
        },
      });
      const take = await fixture.take('clip B.mp4', { playback: { trim: { in: 0.5, out: 0.57 } } });
      assert.equal(defect, true);
      assert.equal(take.ok, false);
      assert.equal(fixture.row().alpha, 0);
      assert.equal(fixture.row().muted, true);
      const routing = fixture.fake.functions.filter(fn => /AudioO(?:n|ff)/.test(fn.name)).map(fn => fn.name);
      assert.deepEqual(routing, outcome === 'expired after AudioOn' ? ['AudioOff', 'AudioOn', 'AudioOff'] : ['AudioOff']);
    });
  }
});


test('AC-12: a deep rewind after an acknowledged reveal step only recloses its exact occurrence', async t => {
  for (const [mode, step, replacement, operatorMuted = false, changeMute = false] of [
    ['Take', 'AudioOn', false], ['Take', 'SetAlpha', false],
    ['Loop', 'AudioOn', false], ['Loop', 'SetAlpha', false],
    ['Loop', 'SetAlpha', true],
    ['Take', 'SetAlpha', false, true],
    ['Loop', 'SetAlpha', false, false, true],
    ['Take', 'SetAlpha', false, true, true],
    ['Resume', 'AudioOn', false], ['Resume', 'SetAlpha', false],
  ]) {
    const route = replacement ? ' with a foreign selection' : changeMute ? ` with an operator ${operatorMuted ? 'unmute' : 'mute'}`
      : operatorMuted ? ' on an operator-muted Clip' : '';
    await t.test(`${mode} after ${step}${route}`, async t => {
      let armed = false;
      let beforeRepair;
      const fixture = await timedFixture(t, {
        inputs: [{ type: 'VideoList', title: 'NoaCG Clips', muted: operatorMuted }],
        afterFunction(name, params) {
          if (!armed || beforeRepair !== undefined || name !== step || (step === 'SetAlpha' && params.Value !== '255')) return false;
          beforeRepair = fixture.fake.functions.length;
          fixture.row().position = 200;
          if (replacement) fixture.row().list = [join(fixture.root, 'clip A.mp4')];
          if (changeMute) fixture.row().muted = !operatorMuted;
          return false;
        },
      });
      armed = mode === 'Take';
      const take = await fixture.take('clip B.mp4', {
        playback: { trim: { in: 1.5, out: 2 }, end: mode === 'Loop' ? 'loop' : 'hold' },
      });
      assert.equal(take.ok, mode !== 'Take', JSON.stringify(take));
      if (mode === 'Loop') {
        armed = true;
        await fixture.advance(600);
      }
      if (mode === 'Resume') {
        assert.equal((await fixture.expected(take.instance, 'pause')).ok, true);
        armed = true;
        assert.equal((await fixture.expected(take.instance, 'resume')).ok, false);
      }
      assert.notEqual(beforeRepair, undefined, 'the selected reveal step ran and was acknowledged');
      const expected = replacement ? [] : [
        ...(step === 'SetAlpha' ? ['SetAlpha'] : []),
        ...(operatorMuted || changeMute ? [] : ['AudioOff']),
      ];
      assert.deepEqual(fixture.fake.functions.slice(beforeRepair).map(write => write.name), expected);
      assert.equal(fixture.row().alpha, replacement ? 255 : 0);
      assert.equal(fixture.row().muted, changeMute ? !operatorMuted : !replacement);
      await fixture.advance(2400);
      assert.deepEqual(fixture.fake.functions.slice(beforeRepair).map(write => write.name), expected);
    });
  }
});

test('AC-12: stopped Out restoration only reveals the admitted trim frame', async t => {
  for (const [verb, fault] of [
    ['pause', 'AudioOn'], ['ending', 'AudioOn'], ['pause', 'SetAlpha'], ['ending', 'SetAlpha'],
    ['ending', 'unchanged'], ['ending', 'foreign'], ['pause', 'running'], ['pause', 'pre-in stop'], ['legacy pause', 'SetAlpha'],
  ]) {
    await t.test(`${verb}, ${fault}`, async t => {
      let restoring = false;
      let changedAt;
      const fixture = await timedFixture(t, {
        inputs: [{ type: 'VideoList', title: 'NoaCG Clips', muted: false }],
        afterFunction(name, params) {
          const row = fixture.row();
          if (name === 'SetVolumeFade' && params.Value === '0,100') row.volumeRamp.duration = 300;
          if (!restoring && fault === 'pre-in stop' && name === 'SetAlpha' && params.Value === '0' && row.position >= 1600) {
            row.position = 1490;
          }
          if (!restoring || changedAt !== undefined) return false;
          if (name === 'SetVolumeFade' && params.Value === '100,40') void fixture.advance(90);
          if (name === 'AudioOn' && fault === 'AudioOn' ||
              name === 'SetAlpha' && params.Value === '255' && ['SetAlpha', 'foreign', 'running'].includes(fault)) {
            changedAt = fixture.fake.functions.length;
            if (fault === 'running') row.state = 'Running';
            else row.position = 1490;
            if (fault === 'foreign') row.list = [join(fixture.root, 'clip A.mp4')];
          }
          return false;
        },
      });
      const take = await fixture.take('clip B.mp4', { playback: { trim: { in: 1.5, out: 1.6 } } });
      assert.equal(take.ok, true, JSON.stringify(take));
      const out = fixture.expected(take.instance, 'out', { fadeOut: 0.1 });
      await fixture.joinTurn();
      await fixture.advance(104);
      const row = fixture.row();
      assert.equal(row.state, 'Paused');
      assert.equal(row.alpha, 0);
      assert.equal(row.position >= 1600, fault !== 'pre-in stop');
      const frozen = row.position;
      const before = fixture.fake.functions.length;
      restoring = true;
      const restore = verb === 'legacy pause' ? await fixture.adapter.act(fixture.target, { verb: 'pause', slot: fixture.player() })
        : await fixture.expected(take.instance, verb, verb === 'ending' ? { playback: { end: 'hold' } } : {});
      assert.equal(restore.ok, fault === 'unchanged', JSON.stringify(restore));
      if (fault === 'unchanged') {
        assert.equal(row.position, frozen);
        assert.equal(row.alpha, 255);
        assert.equal(row.muted, false);
      } else if (fault === 'pre-in stop') {
        assert.equal(fixture.fake.functions.length, before);
      } else {
        assert.notEqual(changedAt, undefined);
        const repair = fault === 'foreign' ? [] : fault === 'AudioOn' ? ['AudioOff'] : ['SetAlpha', 'AudioOff'];
        assert.deepEqual(fixture.fake.functions.slice(changedAt).map(write => write.name), repair);
        assert.equal(row.alpha, fault === 'foreign' ? 255 : 0);
        assert.equal(row.muted, fault !== 'foreign');
        if (fault !== 'foreign') {
          Object.assign(row, { state: 'Paused', position: frozen });
          const after = fixture.fake.functions.length;
          assert.equal((await fixture.expected(take.instance, 'pause')).ok, false);
          assert.equal(fixture.fake.functions.length, after);
        }
      }
      await fixture.advance(600);
      assert.equal((await out).ok, false);
      assert.equal(row.list.length, 1);
    });
  }
});

test('AC-12: a different paused frame inside trim recloses only acknowledged restore writes', async t => {
  const traces = [
    { event: 'move after AudioOn', at: 'AudioOn', writes: ['AudioOff'] },
    { event: 'move after AudioOn', verb: 'ending', at: 'AudioOn', writes: ['AudioOff'] },
    { event: 'move after alpha', writes: ['SetAlpha', 'AudioOff'] },
    { event: 'move after alpha', verb: 'ending', writes: ['SetAlpha', 'AudioOff'] },
    { event: 'operator muted', operatorMuted: true, writes: ['SetAlpha'] },
    { event: 'foreign reveal witness', writes: [], alpha: 255, muted: false },
    { event: 'unreadable reveal witness', writes: [], alpha: 255, muted: false },
    { event: 'in-trim Running witness', writes: [], alpha: 255, muted: false },
    { event: 'original frame before black', writes: [], alpha: 255, muted: false },
    { event: 'original frame after black', writes: ['SetAlpha'], muted: false },
    { event: 'another paused frame after black', writes: ['SetAlpha'], muted: false },
    { event: 'state change after black', writes: ['SetAlpha'], muted: false },
    { event: 'operator mute after black', writes: ['SetAlpha'] },
    { event: 'foreign selection after black', writes: ['SetAlpha'], muted: false },
    { event: 'unreadable position after black', writes: ['SetAlpha'], muted: false },
    { event: 'black refused', writes: ['SetAlpha'], alpha: 255, muted: false },
    { event: 'black uncertain', writes: ['SetAlpha'], muted: false },
    { event: 'alpha reveal uncertain', writes: [], alpha: 255, muted: false },
  ];
  for (const { event, verb = 'pause', at = 'SetAlpha', operatorMuted = false, writes, alpha = 0, muted = true } of traces) {
    await t.test(`${verb}, ${event}`, async t => {
      let restoring = false;
      let revealedAt;
      let frozen;
      const fixture = await timedFixture(t, {
        inputs: [{ type: 'VideoList', title: 'NoaCG Clips', muted: operatorMuted }],
        hook(line, socket) {
          if (revealedAt === undefined || !line.endsWith('/@position') || !line.includes("[not(@state='Paused'")) return false;
          const afterBlack = fixture.fake.functions.length > revealedAt;
          if (event === 'original frame before black' && line.includes('[@position=1550]')) {
            fixture.row().position = frozen;
          }
          if (event !== (afterBlack ? 'unreadable position after black' : 'unreadable reveal witness')) return false;
          socket.write('XMLTEXT OK malformed\r\n');
          return true;
        },
        afterFunction(name, params, socket) {
          const row = fixture.row();
          if (name === 'SetVolumeFade' && params.Value === '0,100') row.volumeRamp.duration = 300;
          if (!restoring) return false;
          if (name === 'SetVolumeFade' && params.Value === '100,40') void fixture.advance(90);
          if (revealedAt === undefined && name === at && (name !== 'SetAlpha' || params.Value === '255')) {
            revealedAt = fixture.fake.functions.length;
            row.position = 1550;
            if (event === 'foreign reveal witness') row.list = [join(fixture.root, 'clip A.mp4')];
            if (event === 'in-trim Running witness') row.state = 'Running';
            if (event !== 'alpha reveal uncertain') return false;
            socket.destroy();
            return true;
          }
          if (revealedAt === undefined || name !== 'SetAlpha' || params.Value !== '0') return false;
          if (event === 'original frame after black') row.position = frozen;
          if (event === 'another paused frame after black') row.position = 1570;
          if (event === 'state change after black') row.state = 'Running';
          if (event === 'operator mute after black') row.muted = true;
          if (event === 'foreign selection after black') row.list = [join(fixture.root, 'clip A.mp4')];
          if (event === 'black refused') {
            row.alpha = 255;
            socket.write('FUNCTION ER Refused black\r\n');
            return true;
          }
          if (event !== 'black uncertain') return false;
          socket.destroy();
          return true;
        },
      });
      const take = await fixture.take('clip B.mp4', { playback: { trim: { in: 1.5, out: 1.6 } } });
      assert.equal(take.ok, true, JSON.stringify(take));
      const out = fixture.expected(take.instance, 'out', { fadeOut: 0.1 });
      await fixture.joinTurn();
      await fixture.advance(104);
      const row = fixture.row();
      frozen = row.position;
      assert.equal(row.state, 'Paused');
      assert.ok(frozen >= 1600);
      assert.equal(row.alpha, 0);
      restoring = true;
      const restore = await fixture.expected(take.instance, verb, verb === 'ending' ? { playback: { end: 'hold' } } : {});
      assert.equal(restore.ok, false);
      assert.equal(restore.error.code, 'uncertain');
      assert.notEqual(revealedAt, undefined);
      const corrections = fixture.fake.functions.slice(revealedAt);
      assert.deepEqual(corrections.map(write => write.name), writes);
      for (const { name, params } of corrections) {
        assert.equal(params.Input, row.key);
        if (name === 'SetAlpha') assert.equal(params.Value, '0');
      }
      assert.equal(row.alpha, alpha);
      assert.equal(row.muted, muted);
      assert.equal(row.fader, 100);
      assert.equal((await out).ok, false);
      await fixture.advance(600);
      assert.equal(fixture.fake.functions.length, revealedAt + writes.length);
      assert.equal(row.list.length, 1);
      if (event === 'move after alpha') {
        assert.equal((await fixture.read()).instance, take.instance);
        row.position = frozen;
        assert.equal((await fixture.expected(take.instance, 'pause')).ok, false);
        assert.equal(fixture.fake.functions.length, revealedAt + writes.length);
      }
    });
  }
});

test('AC-12: a rewind during the first entrance audio or picture exposure recloses that write', async t => {
  for (const step of ['SetVolumeFade', 'SetAlpha']) {
    await t.test(step, async t => {
      let exposure;
      const fixture = await timedFixture(t, {
        inputs: [{ type: 'VideoList', title: 'NoaCG Clips', muted: false }],
        afterFunction(name, params) {
          if (name !== step || exposure !== undefined || name === 'SetAlpha' && Number(params.Value) === 0) return false;
          fixture.row().position = 200;
          exposure = fixture.fake.functions.length;
          return false;
        },
      });
      const take = await fixture.take('clip B.mp4', { playback: { trim: { in: 1.5, out: 2 }, fadeIn: 1 } });
      assert.equal(take.ok, step === 'SetAlpha', JSON.stringify(take));
      await fixture.advance(120);
      assert.notEqual(exposure, undefined);
      const writes = fixture.fake.functions.slice(exposure);
      assert.deepEqual(writes.map(write => write.name), [step === 'SetAlpha' ? 'SetAlpha' : 'AudioOff']);
      assert.equal(fixture.row().alpha, 0);
      assert.equal(fixture.row().muted, step === 'SetVolumeFade');
    });
  }
});

test('AC-12: a trimmed entrance keeps hard zero if the temporary mute is lifted before reveal', async t => {
  for (const [label, player, routing] of [
    ['Clip cover lifted', 'clips', 'lifted'],
    ['Audio cover lifted', 'audio', 'lifted'],
    ['Bridge cover retained', 'clips', 'covered'],
    ['operator mute retained', 'clips', 'muted'],
    ['exact mute unreadable', 'clips', 'unreadable'],
  ]) {
    await t.test(label, async t => {
      const title = player === 'clips' ? 'NoaCG Clips' : 'NoaCG Audio';
      const file = player === 'clips' ? 'clip B.mp4' : 'sting.wav';
      let beforeReveal;
      const row = () => fixture.fake.inputs.find(input => input.title === title);
      const fixture = await timedFixture(t, {
        inputs: [{ type: 'VideoList', title, muted: routing === 'muted' }],
        hook(line, socket) {
          if (beforeReveal !== undefined || !line.endsWith('/@muted') || !line.includes("[@state='Running']") ||
              !line.includes('[@position >= 1500 and @position < 2000]') || !line.includes('number(@volume)=0')) return false;
          assert.equal(row().fader, 0);
          assert.equal(row().muted, true);
          beforeReveal = fixture.fake.functions.length;
          if (routing === 'lifted') row().muted = false;
          if (routing !== 'unreadable') return false;
          socket.write('XMLTEXT OK ambiguous\r\n');
          return true;
        },
        afterFunction(name) {
          if (routing === 'lifted' && beforeReveal !== undefined && name === 'SetVolumeFade') row().position = 200;
          return false;
        },
      });
      const take = await fixture.take(file, { playback: { trim: { in: 1.5, out: 2 }, fadeIn: 1 } });
      const accepted = routing === 'covered' || routing === 'muted';
      assert.equal(take.ok, accepted, JSON.stringify(take));
      assert.notEqual(beforeReveal, undefined, 'the exact hard-zero mute read ran');
      await fixture.advance(120);
      const writes = fixture.fake.functions.slice(beforeReveal);
      if (accepted) {
        assert.ok(take.instance);
        assert.equal(writes.filter(write => write.name === 'SetVolumeFade').length, 1);
        assert.deepEqual(writes.filter(write => /^AudioO/.test(write.name)).map(write => write.name),
          routing === 'covered' ? ['AudioOn'] : []);
        assert.equal(row().muted, routing === 'muted');
        assert.ok(row().fader > 0);
        assert.ok(row().alpha > 0);
        return;
      }
      assert.deepEqual(writes.map(write => write.name), []);
      assert.equal(take.instance, undefined);
      assert.equal(row().muted, routing !== 'lifted');
      assert.equal(row().alpha, 0);
      assert.equal(row().fader, 0);
      assert.equal(fixture.callbacks.size, 0);
      const observed = await fixture.adapter.overlays(fixture.target);
      assert.equal(observed.ok, true);
      assert.equal(observed.value.players.find(input => input.player === player)?.instance, undefined);
    });
  }
});

test('AC-12: fade-in needs hard zero on the exact still-muted occurrence before opening audio', async t => {
  let played = false;
  const fixture = await timedFixture(t, {
    inputs: [{ type: 'VideoList', title: 'NoaCG Clips', muted: false }],
    afterFunction(name) {
      if (name === 'Play') {
        played = true;
        fixture.row().fader = 80;
      }
      return false;
    },
  });
  assert.equal((await fixture.take('clip B.mp4', { playback: { fadeIn: 1 } })).ok, false);
  assert.equal(played, true);
  assert.ok(fixture.fake.functions.some(fn => fn.name === 'AudioOff'));
  assert.ok(!fixture.fake.functions.some(fn => fn.name === 'AudioOn' || fn.name === 'SetVolumeFade'));
  assert.equal(fixture.row().muted, true);
  assert.equal(fixture.row().alpha, 0);
});

test('AC-12: exit cancellation cannot restore a different frozen position', async t => {
  let checking = false;
  let changed = false;
  const fixture = await timedFixture(t, {
    hook(line) {
      if (checking && !changed && line.endsWith('/@muted') &&
          line.includes("[@state='Paused']") && line.includes('[@position=')) {
        changed = true;
        fixture.row().position -= 40;
      }
      return false;
    },
  });
  const take = await fixture.take('clip B.mp4');
  assert.equal(take.ok, true);
  const exiting = fixture.expected(take.instance, 'out', { fadeOut: 1 });
  await fixture.joinTurn();
  await fixture.advance(240);
  const count = fixture.fake.functions.length;
  checking = true;
  assert.equal((await fixture.expected(take.instance, 'pause')).ok, false);
  assert.equal(changed, true);
  assert.equal((await exiting).ok, false);
  assert.deepEqual(fixture.fake.functions.slice(count).map(fn => fn.name), ['Pause']);
});

test('AC-12: an unproved predecessor grants no V6 cover, while plain V5 Take still works', async t => {
  const fixture = await timedFixture(t, {
    inputs: [{ type: 'VideoList', title: 'NoaCG Clips', muted: false }],
    hook(line, socket) {
      if (!line.startsWith('XMLTEXT ')) return false;
      socket.write('XMLTEXT ER XML Entry Not Found\r\n');
      return true;
    },
  });
  Object.assign(fixture.row(), {
    list: [join(fixture.root, 'clip A.mp4')], selectedIndex: 1, duration: 4000, state: 'Running',
  });
  assert.equal((await fixture.take('clip B.mp4', { playback: { trim: { in: 0.5, out: 1 } } })).ok, false);
  assert.ok(!fixture.fake.functions.some(fn => /^(SetAlpha|AudioOff|Pause)$/.test(fn.name)));
  const start = fixture.fake.lines.length;
  assert.equal((await fixture.take('clip B.mp4')).ok, true);
  assert.ok(!fixture.fake.lines.slice(start).some(line => line.startsWith('XMLTEXT ')));
});

test('AC-12: an impossible faded Out duration leaves the currently armed trim and generation intact', async t => {
  const fixture = await timedFixture(t);
  await withBridge(fixture.adapter, async post => {
    const { player, target, fake } = fixture;
    const slot = player();
    const take = await post('/act', { target, action: {
      verb: 'take', slot, item: { kind: 'media', name: 'clip B.mp4' }, playback: { trim: { out: 0.5 } },
    } });
    assert.equal(take.ok, true);
    const count = fake.functions.length;
    const refused = await post('/act', { target, action: {
      verb: 'out-player-fade-held', slot, expectedPlayerInstance: take.instance, fadeOut: 10,
    } });
    assert.equal(refused.ok, false);
    assert.match(refused.error.detail, /request deadline/);
    assert.equal(fake.functions.length, count);
    await fixture.advance(580);
    assert.equal(fixture.row().state, 'Paused');
    assert.equal((await fixture.read()).generation, take.generation);
    const normal = fixture.expected(take.instance, 'out', { fadeOut: 0.5 });
    await fixture.joinTurn();
    assert.ok(fake.functions.some(fn => fn.name === 'SetVolumeFade' && fn.params.Value === '0,500'));
    await fixture.advance(550);
    assert.equal((await normal).ok, true);
  });
});

test('AC-12: the faded Out waiter expires even when its deferred turn never starts', async t => {
  const scheduled = [];
  const fixture = await playerFixture(t, {}, {
    timeoutMs: 780,
    clipClock: {
      now: () => 0,
      schedule(_delay, run) {
        scheduled.push(run);
        return () => {};
      },
    },
  });
  await withBridge(fixture.adapter, async post => {
    const { target, player, fake } = fixture;
    const take = await fixture.take('clip B.mp4');
    assert.equal(take.ok, true);
    const before = Date.now();
    const out = await post('/act', { target, action: {
      verb: 'out-player-fade-held', slot: player(), expectedPlayerInstance: take.instance, fadeOut: 0.1,
    } });
    assert.equal(out.ok, false);
    assert.match(out.error.detail, /request deadline/);
    assert.ok(Date.now() - before < 1200);
    assert.equal(scheduled.length, 1);
    assert.ok(fake.functions.some(fn => fn.name === 'SetVolumeFade' && fn.params.Value === '0,100'));
    const count = fake.functions.length;
    scheduled[0]();
    await fixture.adapter.overlays(target);
    assert.equal(fake.functions.length, count);
    assert.equal(fake.inputs[0].list.length, 1);
  });
});


test('AC-12: replacement Take applies level only after proving the new selection', async t => {
  for (const outcome of ['refused', 'uncertain', 'unconfirmed', 'accepted']) {
    await t.test(outcome, async t => {
      let prior;
      let selectionIndex;
      const levels = [];
      const fixture = await timedFixture(t, {
        inputs: [{ type: 'VideoList', title: 'NoaCG Clips', muted: false }],
        afterFunction(name, params, socket) {
          if (!prior) return false;
          const row = fixture.row();
          if (['SetVolume', 'SetVolumeFade', 'SetGain'].includes(name)) {
            levels.push({ name, file: row.list[row.selectedIndex - 1], key: params.Input });
          }
          if (name !== 'SelectIndex') return false;
          selectionIndex = fixture.fake.functions.length - 1;
          if (outcome === 'accepted') return false;
          Object.assign(row, prior);
          if (outcome === 'uncertain') socket.destroy();
          else if (outcome === 'refused') socket.write('FUNCTION ER Selection refused\r\n');
          else return false;
          return true;
        },
      }, undefined, { timeoutMs: 1800 });
      const original = await fixture.take('clip A.mp4', { playback: { gain: 0.25 } });
      assert.equal(original.ok, true, JSON.stringify(original));
      const row = fixture.row();
      const { selectedIndex, duration, position, state, gain, fader } = row;
      prior = { selectedIndex, duration, position, state };
      const replacement = await fixture.take('clip B.mp4', { playback: { gain: 10 ** (6 / 20) } });
      assert.equal(replacement.ok, outcome === 'accepted', JSON.stringify(replacement));
      assert.notEqual(selectionIndex, undefined);
      if (outcome === 'accepted') {
        assert.deepEqual(levels.map(({ name }) => name), ['SetVolume', 'SetGain']);
        assert.ok(levels.every(({ file, key }) => file === join(fixture.root, 'clip B.mp4') && key === row.key));
        assert.equal(row.gain, 6);
        assert.equal(row.fader, 100);
        assert.equal((await fixture.read()).instance, replacement.instance);
      } else {
        assert.deepEqual(levels, []);
        assert.deepEqual(fixture.fake.functions.slice(selectionIndex + 1), []);
        assert.equal(row.list[row.selectedIndex - 1], join(fixture.root, 'clip A.mp4'));
        assert.equal(row.gain, gain);
        assert.equal(row.fader, fader);
        assert.equal(row.state, 'Running');
        assert.equal(row.alpha, 255);
        assert.equal(row.muted, false);
      }
      const count = fixture.fake.functions.length;
      await fixture.advance(600);
      assert.equal(fixture.fake.functions.length, count);
    });
  }
});

test('AC-12: covered untrimmed Take proves the selected occurrence and cover after checking files', async t => {
  for (const evidence of ['foreign selection', 'mute lifted', 'fader raised', 'missing', 'malformed', 'intact', 'operator muted']) {
    await t.test(evidence, async t => {
      let selected = false;
      let afterFileCheck;
      const fixture = await timedFixture(t, {
        inputs: [{ type: 'VideoList', title: 'NoaCG Clips', muted: evidence === 'operator muted' }],
        afterFunction(name) {
          if (name === 'SelectIndex') selected = true;
          return false;
        },
        hook(line, socket) {
          if (afterFileCheck === undefined || !line.startsWith('XMLTEXT ') || !line.endsWith('/@position')) return false;
          if (evidence === 'missing') socket.write('XMLTEXT ER XML Entry Not Found\r\n');
          else if (evidence === 'malformed') socket.write('XMLTEXT OK malformed\r\n');
          else return false;
          return true;
        },
      });
      const relativeFile = fixture.media.relativeFile;
      fixture.media.relativeFile = async (...args) => {
        const result = await relativeFile(...args);
        if (selected && afterFileCheck === undefined) {
          afterFileCheck = fixture.fake.functions.length;
          const row = fixture.row();
          if (evidence === 'foreign selection') Object.assign(row, {
            list: [join(fixture.root, 'clip A.mp4')], state: 'Paused',
          });
          if (evidence === 'mute lifted') row.muted = false;
          if (evidence === 'fader raised') row.fader = 40;
        }
        return result;
      };
      const result = await fixture.take('clip B.mp4', { playback: { fadeIn: 1 } });
      const accepted = evidence === 'intact' || evidence === 'operator muted';
      assert.notEqual(afterFileCheck, undefined);
      assert.equal(result.ok, accepted, JSON.stringify(result));
      const row = fixture.row();
      if (accepted) {
        const writes = fixture.fake.functions.slice(afterFileCheck);
        assert.ok(writes.every(write => write.params.Input === row.key));
        assert.equal(writes.filter(write => write.name === 'Play').length, 1);
        assert.equal(writes.filter(write => write.name === 'SetVolumeFade').length, 1);
        assert.equal(row.muted, evidence === 'operator muted');
        assert.equal(row.list[row.selectedIndex - 1], join(fixture.root, 'clip B.mp4'));
      } else {
        await fixture.advance(600);
        assert.deepEqual(fixture.fake.functions.slice(afterFileCheck), []);
        assert.equal(row.alpha, 0);
        assert.equal(row.muted, evidence !== 'mute lifted');
        assert.equal(fixture.callbacks.size, 0);
        assert.equal((await fixture.read())?.instance, undefined);
      }
    });
  }
});

test('AC-12: selected Take keeps its position witness through media verification', async t => {
  for (const [mode, position, loop] of [
    ['nonloop rewind', 100, false], ['within tolerance', 1250, false],
    ['progression', 2200, false], ['native Loop wrap', 100, true], ['Bridge seek', 2000, false],
    ['rewind after Play', 100, false],
  ]) {
    await t.test(mode, async t => {
      let selected = false;
      let played = false;
      let checkedAt;
      const afterPlay = mode === 'rewind after Play';
      const fixture = await timedFixture(t, {
        inputs: [{ type: 'VideoList', title: 'NoaCG Clips', muted: false }],
        afterFunction(name) {
          if (name === 'SelectIndex') {
            selected = true;
            fixture.row().position = afterPlay ? 100 : 2000;
          }
          if (afterPlay && name === 'Play') {
            played = true;
            fixture.row().position = 2000;
          }
          return false;
        },
      });
      const relativeFile = fixture.media.relativeFile;
      fixture.media.relativeFile = async (...args) => {
        const verified = await relativeFile(...args);
        if (selected && (!afterPlay || played) && checkedAt === undefined) {
          checkedAt = fixture.fake.functions.length;
          fixture.row().position = position;
        }
        return verified;
      };
      const trim = mode === 'Bridge seek' ? { in: 0.5, out: 2 } : undefined;
      const take = await fixture.take('clip B.mp4', { playback: { fadeIn: 1, end: loop ? 'loop' : 'hold', trim } });
      assert.notEqual(checkedAt, undefined);
      const row = fixture.row();
      if (mode === 'nonloop rewind' || afterPlay) {
        assert.deepEqual(fixture.fake.functions.slice(checkedAt), []);
        assert.equal(take.ok, false);
        assert.equal(take.instance, undefined);
        await fixture.advance(600);
        assert.equal((await fixture.read())?.instance, undefined);
        assert.equal(fixture.fake.functions.length, checkedAt);
        assert.equal(fixture.callbacks.size, 0);
        assert.equal(row.alpha, 0);
        assert.equal(row.muted, true);
        assert.equal(row.fader, 0);
      } else {
        assert.equal(take.ok, true, JSON.stringify(take));
        assert.ok(take.instance);
        assert.equal((await fixture.read()).instance, take.instance);
        assert.equal(row.position, trim ? 500 : position);
        assert.ok(fixture.callbacks.size > 0);
      }
    });
  }
});

test('AC-12: prefix rereads must preserve continuity before each removal', async t => {
  for (const mode of ['first rewind', 'later rewind', 'ambiguous', 'progression']) {
    await t.test(mode, async t => {
      let replacing = false;
      let played = false;
      let removed = 0;
      let readsAfterRemoval = 0;
      let witnessedAt;
      const fixture = await timedFixture(t, {
        inputs: [{ type: 'VideoList', title: 'NoaCG Clips', muted: false }],
        afterFunction(name) {
          if (replacing && name === 'Play') played = true;
          if (replacing && name === 'ListRemove') removed++;
          return false;
        },
        hook(line) {
          if (!played || line !== 'XML' || witnessedAt !== undefined) return false;
          if (mode === 'later rewind' && (removed !== 1 || ++readsAfterRemoval !== 2)) return false;
          witnessedAt = fixture.fake.functions.length;
          const row = fixture.row();
          if (mode === 'ambiguous') Object.assign(row, { position: 0, duration: 0 });
          else row.position = mode === 'progression' ? 1600 : 200;
          return false;
        },
      });
      assert.equal((await fixture.take('clip A.mp4')).ok, true);
      if (mode === 'later rewind') fixture.row().list.push(join(fixture.root, 'clip A.mp4'));
      replacing = true;
      const take = await fixture.take('clip B.mp4', { playback: { trim: { in: 1.5, out: 2 } } });
      assert.notEqual(witnessedAt, undefined);
      assert.equal(take.ok, mode === 'progression', JSON.stringify(take));
      if (mode !== 'progression') {
        assert.deepEqual(fixture.fake.functions.slice(witnessedAt), []);
        assert.equal(take.instance, undefined);
        assert.equal(fixture.row().list.length, 2);
        assert.equal(fixture.row().alpha, 0);
        assert.equal(fixture.row().muted, true);
        assert.equal((await fixture.read())?.instance, undefined);
        assert.equal(fixture.callbacks.size, 0);
      } else {
        assert.equal(fixture.row().list.length, 1);
        assert.equal((await fixture.read()).instance, take.instance);
      }
    });
  }
});

test('AC-12: the last prefix file check cannot publish a retired visible Take', async t => {
  let replacing = false;
  let removed = false;
  let checkedAt;
  const fixture = await timedFixture(t, {
    inputs: [{ type: 'VideoList', title: 'NoaCG Clips', muted: false }],
    afterFunction(name) {
      if (replacing && name === 'Play') fixture.row().position = 2000;
      if (replacing && name === 'ListRemove') removed = true;
      return false;
    },
  });
  const relativeFile = fixture.media.relativeFile;
  fixture.media.relativeFile = async (...args) => {
    const verified = await relativeFile(...args);
    if (removed && checkedAt === undefined) {
      checkedAt = fixture.fake.functions.length;
      fixture.row().position = 100;
    }
    return verified;
  };
  const predecessor = await fixture.take('clip A.mp4');
  assert.equal(predecessor.ok, true);
  replacing = true;
  const take = await fixture.take('clip B.mp4', { playback: { gain: 0.25 } });
  assert.notEqual(checkedAt, undefined);
  assert.equal(take.ok, false);
  assert.equal(take.instance, undefined);
  assert.equal((await fixture.read()).instance, undefined);
  assert.equal(fixture.fake.functions.length, checkedAt);
  assert.equal(fixture.callbacks.size, 0);
});

test('AC-12: covered gain-only Take waits for its post-removal occurrence before reveal', async t => {
  for (const measured of [true, false]) {
    await t.test(measured ? 'measured' : '0/0 presentation', async t => {
      let removed = false;
      let misses = 0;
      const fixture = await timedFixture(t, {
        inputs: [{ type: 'VideoList', title: 'NoaCG Clips', muted: false }],
        afterFunction(name) {
          if (name === 'Play' && !measured) Object.assign(fixture.row(), { duration: 0, position: 0 });
          if (name === 'ListRemove') removed = true;
          return false;
        },
        hook(line, socket) {
          if (!removed || misses >= 2 || !line.endsWith('/@position') || !line.includes('count(list/item)=1')) return false;
          misses += 1;
          assert.equal(fixture.row().alpha, 0);
          assert.equal(fixture.row().muted, true);
          socket.write('XMLTEXT ER XML Entry Not Found\r\n');
          return true;
        },
      });
      Object.assign(fixture.row(), {
        list: [join(fixture.root, 'clip A.mp4')], selectedIndex: 1, duration: 4000, state: 'Running',
      });
      const take = await fixture.take('clip B.mp4', { playback: { gain: 10 ** (-12 / 20) } });
      assert.equal(take.ok, true, JSON.stringify(take));
      assert.equal(misses, 2);
      assert.equal(fixture.row().list[0], join(fixture.root, 'clip B.mp4'));
      assert.equal(fixture.row().muted, false);
      assert.equal(fixture.row().alpha, 255);
      assert.equal(fixture.row().fader, 71);
      assert.equal(fixture.callbacks.size, 0);
    });
  }
});

test('AC-12: both trimmed Resume forms keep a paused exit muted through the exact level reset', async t => {
  for (const [verb, originallyMuted] of [['resume-player-held', false], ['resume', false], ['resume', true]]) {
    await t.test(verb + (originallyMuted ? ' already muted' : ' audible'), async t => {
      let resuming = false;
      const openings = [];
      const fixture = await timedFixture(t, {
        inputs: [{ type: 'VideoList', title: 'NoaCG Clips', muted: originallyMuted }],
        afterFunction(name, params) {
          if (!resuming) return false;
          const input = fixture.row();
          if (name === 'SetVolumeFade' && params.Value === '100,40') {
            assert.equal(input.muted, true);
            void fixture.advance(90);
          }
          if (name === 'AudioOn') openings.push({ fader: input.fader, state: input.state, at: input.position });
          return false;
        },
      });
      await withBridge(fixture.adapter, async post => {
        const { player, target, fake } = fixture;
        const slot = player();
        const act = action => post('/act', { target, action: { slot, ...action } });
        const take = await act({ verb: 'take', item: { kind: 'media', name: 'clip B.mp4' }, playback: { trim: { in: 0.5, out: 2 } } });
        assert.equal(take.ok, true, JSON.stringify(take));
        assert.equal((await act({ verb: 'pause-player-held', expectedPlayerInstance: take.instance })).ok, true);
        const exiting = fixture.expected(take.instance, 'out', { fadeOut: 1 });
        await fixture.joinTurn();
        await fixture.advance(240);
        assert.equal(fixture.row().state, 'Paused');
        assert.ok(fixture.row().fader > 0 && fixture.row().fader < 100);
        const start = fake.functions.length;
        resuming = true;
        const resumed = await act(verb === 'resume' ? { verb } : { verb, expectedPlayerInstance: take.instance });
        assert.equal(resumed.ok, true, JSON.stringify(resumed));
        assert.equal((await exiting).ok, false);
        assert.equal(openings.length, originallyMuted ? 0 : 1);
        if (openings.length) {
          assert.equal(openings[0].fader, 100);
          assert.equal(openings[0].state, 'Running');
          assert.ok(openings[0].at >= 500 && openings[0].at < 2000);
        }
        assert.equal(fixture.row().muted, originallyMuted);
        assert.equal(fixture.row().fader, 100);
        assert.equal(fake.functions.slice(start).filter(fn => fn.name === 'SetAlpha' && Number(fn.params.Value) > 0).length, 1);
      });
    });
  }
});

test('AC-12: legacy Pause can restore a proven V6 exit and leaves an unproved exit running', async t => {
  for (const deny of [false, true]) {
    await t.test(deny ? 'unproved' : 'proven', async t => {
      let pausing = false;
      let checked = false;
      const fixture = await timedFixture(t, {
        inputs: [{ type: 'VideoList', title: 'NoaCG Clips', muted: false }],
        hook(line, socket) {
          if (!pausing || !deny || !line.startsWith('XMLTEXT ')) return false;
          checked = true;
          socket.write('XMLTEXT ER XML Entry Not Found\r\n');
          return true;
        },
        afterFunction(name, params) {
          if (pausing && name === 'SetVolumeFade' && params.Value === '100,40') {
            assert.equal(fixture.row().muted, true);
            void fixture.advance(90);
          }
          return false;
        },
      });
      await withBridge(fixture.adapter, async post => {
        const { player, target, fake } = fixture;
        const slot = player();
        const act = action => post('/act', { target, action: { slot, ...action } });
        const take = await act({ verb: 'take', item: { kind: 'media', name: 'clip B.mp4' } });
        assert.equal(take.ok, true);
        const exiting = fixture.expected(take.instance, 'out', { fadeOut: 1 });
        await fixture.joinTurn();
        await fixture.advance(240);
        const start = fake.functions.length;
        pausing = true;
        const paused = await act({ verb: 'pause' });
        assert.equal(paused.ok, !deny, JSON.stringify(paused));
        if (deny) {
          assert.equal(checked, true);
          assert.equal(fake.functions.length, start);
          assert.equal(fixture.row().state, 'Running');
          pausing = false;
          await fixture.advance(850);
          assert.equal((await exiting).ok, true);
        } else {
          assert.equal((await exiting).ok, false);
          assert.equal(fixture.row().state, 'Paused');
          assert.equal(fixture.row().fader, 100);
          assert.equal(fixture.row().alpha, 255);
        }
      });
    });
  }
});

test('AC-12: qualifying a resumed trimmed entrance preserves its original native ramp', async t => {
  const fixture = await timedFixture(t, {
    inputs: [{ type: 'VideoList', title: 'NoaCG Clips', muted: false }],
  });
  const take = await fixture.take('clip B.mp4', { playback: { trim: { in: 0.5, out: 2 }, fadeIn: 1 } });
  assert.equal(take.ok, true);
  await fixture.advance(240);
  assert.equal((await fixture.expected(take.instance, 'pause')).ok, true);
  const before = fixture.row().fader;
  assert.ok(before > 0 && before < 100);
  assert.equal((await fixture.expected(take.instance, 'resume')).ok, true);
  assert.equal(fixture.row().state, 'Running');
  assert.equal(fixture.row().fader, before);
  assert.ok(fixture.row().alpha > 0 && fixture.row().alpha < 255);
  assert.equal(fixture.fake.functions.filter(fn => fn.name === 'SetVolumeFade').length, 1);
  await fixture.advance(900);
  assert.equal(fixture.row().fader, 100);
  assert.equal(fixture.row().alpha, 255);
});


test('AC-12: the first compact read waits for own empty-list SelectIndex in untrimmed V6 modes', async t => {
  for (const mode of ['entrance', 'Clear', 'inherited ramp']) {
    await t.test(mode, async t => {
      let checking = false;
      let selected = false;
      let misses = 0;
      const fixture = await timedFixture(t, {
        afterFunction(name, params) {
          if (!checking) return false;
          if (name === 'SelectIndex') selected = true;
          if (name === 'SetVolumeFade' && params.Value === '0,40') void fixture.advance(90);
          return false;
        },
        hook(line, socket) {
          if (!selected || misses >= 2 || !line.endsWith('/@position') || !line.includes('count(list/item)=1')) return false;
          misses += 1;
          socket.write('XMLTEXT ER XML Entry Not Found\r\n');
          return true;
        },
      });
      if (mode === 'inherited ramp') {
        const previous = await fixture.take('clip A.mp4', { playback: { fadeIn: 1 } });
        assert.equal(previous.ok, true);
        assert.equal((await fixture.expected(previous.instance, 'out')).ok, true);
      }
      checking = true;
      const playback = mode === 'entrance' ? { fadeIn: 1 } : mode === 'Clear' ? { end: 'clear' } : { gain: 0.25 };
      const next = await fixture.take('clip B.mp4', { playback });
      assert.equal(next.ok, true, JSON.stringify(next));
      assert.equal(misses, 2);
      if (mode === 'Clear') {
        await fixture.advance(4500);
        assert.equal(fixture.row().list.length, 0);
      } else if (mode === 'entrance') {
        await fixture.advance(1100);
        assert.equal(fixture.row().alpha, 255);
      } else {
        assert.equal(fixture.row().fader, 71);
        assert.equal(fixture.row().alpha, 255);
        assert.equal(fixture.callbacks.size, 0);
      }
    });
  }
});

test('AC-12: an exactly stopped settling Out can transfer to Pause or ending without risking removal', async t => {
  for (const mode of ['guarded pause', 'legacy pause', 'guarded ending', 'completed stop', 'moved stop', 'restored position', 'restored state', 'moved after Ending']) {
    await t.test(mode, async t => {
      let restoring = false;
      const fixture = await timedFixture(t, {
        inputs: [{ type: 'VideoList', title: 'NoaCG Clips', muted: false }],
        afterFunction(name, params) {
          if (name === 'SetVolumeFade' && params.Value === '0,1000') fixture.row().volumeRamp.duration = 1250;
          if (restoring && mode === 'moved after Ending' && name === 'LoopOff') fixture.row().position += 80;
          if (restoring && name === 'SetVolumeFade' && params.Value === '100,40') {
            assert.equal(fixture.row().muted, true);
            assert.equal(fixture.row().alpha, 0);
            void fixture.advance(90);
          }
          return false;
        },
      });
      await withBridge(fixture.adapter, async post => {
        const { player, target, fake } = fixture;
        const slot = player();
        const act = action => post('/act', { target, action: { slot, ...action } });
        const item = { kind: 'media', name: 'clip B.mp4' };
        const take = await act({ verb: 'take', item });
        assert.equal(take.ok, true);
        const expectedPlayerInstance = take.instance;
        const out = fixture.expected(expectedPlayerInstance, 'out', { fadeOut: 1 });
        await fixture.joinTurn();
        if (mode === 'completed stop') fixture.row().position = fixture.row().duration - 50;
        await fixture.advance(1005);
        assert.equal(fixture.row().state, mode === 'completed stop' ? 'Completed' : 'Paused');
        assert.equal(fixture.row().alpha, 0);
        assert.ok(fixture.row().fader > 0);
        if (mode === 'moved stop') fixture.row().position += 80;
        const restored = mode === 'restored state' || mode === 'restored position';
        if (restored) {
          const row = fixture.row();
          const { state, position } = row;
          if (mode === 'restored state') row.state = 'Running';
          else row.position += 80;
          assert.equal((await fixture.adapter.status(target)).ok, true);
          Object.assign(row, { state, position });
        }
        const start = fake.functions.length;
        restoring = true;
        const result = await act(mode === 'guarded pause' || restored ? { verb: 'pause-player-held', expectedPlayerInstance }
          : mode === 'guarded ending' || mode === 'moved after Ending'
            ? { verb: 'ending-player-held', item, expectedPlayerInstance, playback: { end: 'hold' } }
            : { verb: 'pause' });
        const shouldRestore = mode !== 'moved stop' && mode !== 'moved after Ending' && !restored;
        assert.equal(result.ok, shouldRestore, JSON.stringify(result));
        if (!shouldRestore) {
          assert.deepEqual(fake.functions.slice(start).map(fn => fn.name), mode === 'moved after Ending' ? ['LoopOff'] : []);
        } else {
          assert.equal(fixture.row().state, mode === 'completed stop' ? 'Completed' : 'Paused');
          assert.equal(fixture.row().fader, 100);
          assert.equal(fixture.row().alpha, 255);
          assert.equal(fixture.row().muted, false);
        }
        await fixture.advance(600);
        assert.equal((await out).ok, false);
        assert.equal(fixture.row().list.length, 1);
        assert.ok(!fake.functions.some(fn => fn.name === 'ListRemoveAll'));
      });
    });
  }
});


test('AC-12: a proved stopped exit can be restored after the outgoing waiter expires', async t => {
  let restoring = false;
  const fixture = await timedFixture(t, {
    inputs: [{ type: 'VideoList', title: 'NoaCG Clips', muted: false }],
    afterFunction(name, params) {
      if (name === 'SetVolumeFade' && params.Value === '0,100') fixture.row().volumeRamp.duration = 300;
      if (restoring && name === 'SetVolumeFade' && params.Value === '100,40') {
        assert.equal(fixture.row().muted, true);
        void fixture.advance(90);
      }
      return false;
    },
  }, undefined, { timeoutMs: 800 });
  const take = await fixture.take('clip B.mp4');
  assert.equal(take.ok, true);
  const out = fixture.expected(take.instance, 'out', { fadeOut: 0.1 });
  await fixture.joinTurn();
  await fixture.advance(104);
  assert.equal(fixture.row().state, 'Paused');
  assert.equal(fixture.row().alpha, 0);
  assert.ok(fixture.row().fader > 0);
  const expired = await out;
  assert.equal(expired.ok, false);
  assert.match(expired.error.detail, /request deadline/);
  assert.equal(fixture.callbacks.size, 0);
  restoring = true;
  const paused = await fixture.expected(take.instance, 'pause');
  assert.equal(paused.ok, true, JSON.stringify(paused));
  assert.equal(fixture.row().state, 'Paused');
  assert.equal(fixture.row().alpha, 255);
  assert.equal(fixture.row().fader, 100);
  assert.equal(fixture.row().muted, false);
  assert.ok(!fixture.fake.functions.some(fn => fn.name === 'ListRemoveAll'));
});

test('AC-12: a trimmed Resume cannot cancel a settling Out at its stopped out point', async t => {
  const fixture = await timedFixture(t, {
    afterFunction(name, params) {
      if (name === 'SetVolumeFade' && params.Value === '0,1000') fixture.row().volumeRamp.duration = 1250;
      return false;
    },
  });
  const take = await fixture.take('clip B.mp4', { playback: { trim: { out: 0.4 } } });
  assert.equal(take.ok, true);
  const out = fixture.expected(take.instance, 'out', { fadeOut: 1 });
  await fixture.joinTurn();
  await fixture.advance(1005);
  assert.equal(fixture.row().state, 'Paused');
  assert.equal(fixture.row().position, 400);
  assert.ok(fixture.row().fader > 0);
  const sent = fixture.fake.functions.length;
  assert.equal((await fixture.expected(take.instance, 'resume')).ok, false);
  assert.equal(fixture.fake.functions.length, sent);
  await fixture.advance(300);
  assert.equal((await out).ok, true);
});

test('AC-12: either untrimmed Resume keeps a V6 exit covered at its Play command', async t => {
  for (const verb of ['resume-player-held', 'resume']) {
    await t.test(verb, async t => {
      let resuming = false;
      const plays = [];
      const fixture = await timedFixture(t, {
        inputs: [{ type: 'VideoList', title: 'NoaCG Clips', muted: false }],
        afterFunction(name, params) {
          if (!resuming) return false;
          if (name === 'SetVolumeFade' && params.Value === '100,40') void fixture.advance(90);
          if (name === 'Play') {
            const { alpha, muted, fader } = fixture.row();
            plays.push({ alpha, muted, fader });
          }
          return false;
        },
      });
      await withBridge(fixture.adapter, async post => {
        const slot = fixture.player();
        const act = action => post('/act', { target: fixture.target, action: { slot, ...action } });
        const take = await act({ verb: 'take', item: { kind: 'media', name: 'clip B.mp4' } });
        assert.equal(take.ok, true);
        assert.equal((await act({ verb: 'pause' })).ok, true);
        const out = fixture.expected(take.instance, 'out', { fadeOut: 1 });
        await fixture.joinTurn();
        await fixture.advance(240);
        resuming = true;
        const resumed = await act(verb === 'resume' ? { verb } : { verb, expectedPlayerInstance: take.instance });
        assert.equal(resumed.ok, true, JSON.stringify(resumed));
        assert.equal((await out).ok, false);
        assert.deepEqual(plays, [{ alpha: 0, muted: true, fader: 100 }]);
        assert.equal(fixture.row().alpha, 255);
        assert.equal(fixture.row().muted, false);
      });
    });
  }
});

test('AC-12: a required Running phase cannot fall back to Completed during level restore', async t => {
  let restoring = false;
  let sawState = false;
  let completed = false;
  const fixture = await timedFixture(t, {
    hook(line) {
      if (!restoring || !line.startsWith('XMLTEXT ') || !line.includes("[@state='Running']")) return false;
      if (line.endsWith('/@state')) sawState = true;
      if (sawState && !completed && line.endsWith('/@position')) {
        fixture.row().state = 'Completed';
        fixture.row().position = fixture.row().duration;
        completed = true;
      }
      return false;
    },
  });
  const take = await fixture.take('clip B.mp4');
  assert.equal(take.ok, true);
  const out = fixture.expected(take.instance, 'out', { fadeOut: 1 });
  await fixture.joinTurn();
  await fixture.advance(240);
  const start = fixture.fake.functions.length;
  restoring = true;
  const changed = await fixture.expected(take.instance, 'ending', { playback: { end: 'hold' } });
  assert.equal(changed.ok, false);
  assert.equal(completed, true);
  assert.equal((await out).ok, false);
  assert.ok(!fixture.fake.functions.slice(start).some(fn => fn.name === 'SetVolumeFade' || fn.name === 'AudioOn'));
});


test('AC-12: both Audio Resume wire forms return the exact unmuted continuation and rearm the trim', async t => {
  for (const verb of ['resume-player-held', 'resume']) {
    await t.test(verb, async t => {
      const fixture = await timedFixture(t);
      await withBridge(fixture.adapter, async post => {
        const slot = fixture.player('audio');
        const act = action => post('/act', { target: fixture.target, action: { slot, ...action } });
        const take = await act({ verb: 'take', item: { kind: 'media', name: 'sting.wav' }, playback: { trim: { in: 0.5, out: 1.5 } } });
        assert.equal(take.ok, true, JSON.stringify(take));
        const input = fixture.fake.inputs.find(row => row.title === 'NoaCG Audio');
        await fixture.advance(200);
        assert.equal((await act({ verb: 'pause-player-held', expectedPlayerInstance: take.instance })).ok, true);
        const resumed = await act(verb === 'resume' ? { verb } : { verb, expectedPlayerInstance: take.instance });
        assert.equal(resumed.ok, true, JSON.stringify(resumed));
        assert.equal(resumed.instance, take.instance);
        assert.equal(input.muted, false);
        assert.equal(input.state, 'Running');
        await fixture.advance(900);
        assert.equal(input.state, 'Paused');
        assert.equal(input.position, 1500);
      });
    });
  }
});

test('AC-12: a confirmed Bridge mute after a refused Audio exit restore remains recoverable by either Resume', async t => {
  for (const verb of ['resume-player-held', 'resume']) {
    await t.test(verb, async t => {
      let input;
      let refuse = true;
      let outgoingRamp;
      const fixture = await timedFixture(t, {
        afterFunction(name, params, socket) {
          if (name === 'SetVolumeFade' && params.Value === '0,1000') {
            input.volumeRamp.duration = 1250;
            outgoingRamp = input.volumeRamp;
          }
          if (name === 'SetVolumeFade' && params.Value === '100,40') {
            assert.equal(input.muted, true);
            if (refuse) {
              input.volumeRamp = outgoingRamp;
              socket.write('FUNCTION ER Restore refused\r\n');
              return true;
            }
            void fixture.advance(90);
          }
          return false;
        },
      });
      await withBridge(fixture.adapter, async post => {
        const slot = fixture.player('audio');
        const act = action => post('/act', { target: fixture.target, action: { slot, ...action } });
        const item = { kind: 'media', name: 'sting.wav' };
        const take = await act({ verb: 'take', item });
        assert.equal(take.ok, true);
        input = fixture.fake.inputs.find(row => row.title === 'NoaCG Audio');
        const expectedPlayerInstance = take.instance;
        const out = fixture.adapter.act(fixture.target, { verb: 'out', slot, expectedPlayerInstance, fadeOut: 1, requireMeasuredPlayer: true });
        await fixture.joinTurn();
        await fixture.advance(1005);
        assert.equal(input.state, 'Paused');
        assert.equal((await act({ verb: 'pause-player-held', expectedPlayerInstance })).ok, false);
        assert.equal((await out).ok, false);
        assert.equal(input.muted, true);
        assert.equal(input.alpha, 0);
        refuse = false;
        const resume = await act(verb === 'resume' ? { verb } : { verb, expectedPlayerInstance });
        assert.equal(resume.ok, true, JSON.stringify(resume));
        assert.equal(resume.instance, take.instance);
        assert.equal(input.muted, false);
        assert.equal(input.state, 'Running');
        assert.equal(input.fader, 100);
      });
    });
  }
});

test('AC-12: external Audio mute grants neither current nor legacy Resume a write', async t => {
  const fixture = await timedFixture(t);
  await withBridge(fixture.adapter, async post => {
    const { target, fake } = fixture;
    const slot = fixture.player('audio');
    const act = action => post('/act', { target, action: { slot, ...action } });
    const take = await act({ verb: 'take', item: { kind: 'media', name: 'sting.wav' }, playback: { trim: { out: 1.5 } } });
    assert.equal(take.ok, true);
    assert.equal((await act({ verb: 'pause-player-held', expectedPlayerInstance: take.instance })).ok, true);
    const input = fake.inputs.find(row => row.title === 'NoaCG Audio');
    input.muted = true;
    const before = fake.functions.length;
    for (const action of [{ verb: 'resume' }, { verb: 'resume-player-held', expectedPlayerInstance: take.instance }]) {
      assert.equal((await act(action)).ok, false);
    }
    assert.equal(fake.functions.length, before);
    assert.equal(input.muted, true);
  });
});

test('AC-12: empty retirement restores only affirmatively Bridge-muted Audio', async t => {
  for (const mode of ['already unmuted', 'Bridge mute', 'unproved external mute']) {
    await t.test(mode, async t => {
      let blocking = false;
      let input;
      let refused = false;
      const fixture = await timedFixture(t, {
        afterFunction(name, params, socket) {
          if (!blocking || refused) return false;
          if (mode === 'already unmuted' && name === 'SetAlpha' && params.Value === '255') {
            input.alpha = 0;
          } else if (mode === 'Bridge mute' && name === 'SetVolume' && params.Value === '100') {
            input.fader = 0;
          } else if (mode === 'unproved external mute' && name === 'AudioOff') {
            input.muted = false;
          } else return false;
          refused = true;
          socket.write('FUNCTION ER Fixture refusal\r\n');
          return true;
        },
      });
      await withBridge(fixture.adapter, async post => {
        const { target, fake, adapter } = fixture;
        const slot = fixture.player('audio');
        const act = action => post('/act', { target, action: { slot, ...action } });
        const item = { kind: 'media', name: 'sting.wav' };
        const first = await act({ verb: 'take', item });
        assert.equal(first.ok, true);
        input = fake.inputs.find(row => row.title === 'NoaCG Audio');
        blocking = true;
        const attempt = await act({ verb: 'take', item, playback: { trim: { in: 0.5, out: 2 } } });
        assert.equal(attempt.ok, false);
        assert.equal(refused, true);
        if (mode === 'unproved external mute') input.muted = true;
        const current = (await adapter.overlays(target)).value.players.find(row => row.player === 'audio');
        const before = fake.functions.length;
        const cut = await act(current.instance ? { verb: 'out-player-held', expectedPlayerInstance: current.instance } : { verb: 'out' });
        assert.equal(cut.ok, true, JSON.stringify(cut));
        assert.equal(input.list.length, 0);
        assert.equal(input.muted, mode === 'unproved external mute');
        assert.equal(fake.functions.slice(before).filter(fn => fn.name === 'AudioOn').length, mode === 'Bridge mute' ? 1 : 0);
      });
    });
  }
});

test('AC-12: a positively accepted alpha still needs a fresh safe committed playback sample', async t => {
  let moved = false;
  const fixture = await timedFixture(t, {
    inputs: [{ type: 'VideoList', title: 'NoaCG Clips', muted: false }],
    afterFunction(name, params) {
      if (!moved && name === 'SetAlpha' && params.Value === '255') {
        fixture.row().position = 900;
        moved = true;
      }
      return false;
    },
  });
  const result = await fixture.take('clip B.mp4', { playback: { trim: { in: 0.5, out: 0.9 } } });
  assert.equal(result.ok, false);
  assert.equal(moved, true);
  assert.equal(fixture.row().alpha, 0);
  assert.equal(fixture.row().muted, true);
  assert.equal(fixture.callbacks.size, 0);
});


test('AC-12: a faded Audio Take stops when its latest exact mute differs from full evidence', async t => {
  for (const [setup, mode] of [['fresh', 'muted'], ['reused', 'muted'], ['reused', 'missing'], ['reused', 'malformed'], ['reused', 'after alpha']]) {
    await t.test(setup + ' ' + mode, async t => {
      let checking = false;
      let intervened = false;
      let at;
      const fixture = await timedFixture(t, {
        hook(line, socket) {
          if (!checking || intervened || mode === 'after alpha' || !line.endsWith('/@muted')) return false;
          at = fixture.fake.functions.length;
          intervened = true;
          if (mode === 'muted') {
            fixture.fake.inputs.find(input => input.title === 'NoaCG Audio').muted = true;
            return false;
          }
          socket.write(mode === 'missing' ? 'XMLTEXT ER XML Entry Not Found\r\n' : 'XMLTEXT OK ambiguous\r\n');
          return true;
        },
        afterFunction(name, params) {
          if (!checking || intervened || mode !== 'after alpha' || name !== 'SetAlpha' || params.Value !== '0') return false;
          at = fixture.fake.functions.length;
          intervened = true;
          fixture.fake.inputs.find(input => input.title === 'NoaCG Audio').muted = true;
          return false;
        },
      });
      if (setup === 'reused') assert.equal((await fixture.take('sting.wav')).ok, true);
      checking = true;
      const result = await fixture.take('sting.wav', { playback: { fadeIn: 1 } });
      assert.equal(result.ok, false);
      assert.equal(intervened, true);
      assert.equal(fixture.fake.functions.length, at);
      const input = fixture.fake.inputs.find(row => row.title === 'NoaCG Audio');
      assert.equal(input.muted, mode === 'muted' || mode === 'after alpha');
      assert.equal(fixture.callbacks.size, 0);
    });
  }
});

test('AC-12: either Audio Resume or a trimmed Loop stops on external mute before its cover writes', async t => {
  for (const mode of ['resume-player-held', 'resume', 'loop']) {
    await t.test(mode, async t => {
      let checking = false;
      let applied = false;
      let before;
      const fixture = await timedFixture(t, {
        hook(line) {
          if (checking && !applied && line.endsWith('/@muted')) {
            applied = true;
            before = fixture.fake.functions.length;
            fixture.fake.inputs.find(row => row.title === 'NoaCG Audio').muted = true;
          }
          return false;
        },
      });
      await withBridge(fixture.adapter, async post => {
        const slot = fixture.player('audio');
        const act = action => post('/act', { target: fixture.target, action: { slot, ...action } });
        const take = await act({ verb: 'take', item: { kind: 'media', name: 'sting.wav' }, playback: {
          trim: { in: 0.5, out: 0.9 }, end: mode === 'loop' ? 'loop' : 'hold',
        } });
        assert.equal(take.ok, true, JSON.stringify(take));
        if (mode === 'loop') {
          checking = true;
          await fixture.advance(470);
        } else {
          assert.equal((await act({ verb: 'pause-player-held', expectedPlayerInstance: take.instance })).ok, true);
          checking = true;
          assert.equal((await act(mode === 'resume' ? { verb: mode } : { verb: mode, expectedPlayerInstance: take.instance })).ok, false);
        }
        assert.equal(applied, true);
        assert.equal(fixture.fake.functions.length, before);
        const input = fixture.fake.inputs.find(row => row.title === 'NoaCG Audio');
        assert.equal(input.muted, true);
        assert.equal(input.alpha, 255);
      });
    });
  }
});

test('AC-12: repeated Takes do not reuse an unproved or superseded mute route', async t => {
  for (const [file, mode] of [
    ['sting.wav', 'unproved'], ['clip B.mp4', 'unproved'], ['sting.wav', 'superseded'],
    ['clip B.mp4', 'superseded'], ['clip B.mp4', 'newly unmuted'],
  ]) {
    await t.test(file + ' ' + mode, async t => {
      const playerTitle = file === 'sting.wav' ? 'NoaCG Audio' : 'NoaCG Clips';
      let failing = true;
      let takeover = false;
      let intervened = false;
      let before;
      const fixture = await timedFixture(t, {
        inputs: [{ type: 'VideoList', title: playerTitle, muted: mode === 'newly unmuted' }],
        hook(line) {
          if (takeover && mode === 'superseded' && !intervened && line.endsWith('/@muted')) {
            intervened = true;
            before = fixture.fake.functions.length;
            fixture.fake.inputs[0].muted = true;
          }
          return false;
        },
        afterFunction(name, params, socket) {
          if (!failing) return false;
          const input = fixture.fake.inputs[0];
          if (mode === 'unproved' && name === 'AudioOff') input.muted = false;
          else if (mode !== 'unproved' && name === 'SetVolume' && params.Value === '100') input.fader = 0;
          else return false;
          failing = false;
          socket.write('FUNCTION ER Fixture refusal\r\n');
          return true;
        },
      });
      const playback = { trim: { in: 0.5, out: 1.5 } };
      const first = await fixture.take(file, { playback });
      assert.equal(first.ok, false);
      assert.equal(failing, false);
      const input = fixture.fake.inputs[0];
      input.muted = mode === 'unproved';
      takeover = true;
      const start = fixture.fake.functions.length;
      const second = await fixture.take(file, { playback });
      const open = fixture.fake.functions.slice(start).filter(fn => fn.name === 'AudioOn');
      if (mode === 'superseded') {
        assert.equal(intervened, true);
        assert.equal(second.ok, false);
        assert.equal(fixture.fake.functions.length, before);
        assert.equal(input.muted, true);
      } else if (mode === 'newly unmuted') {
        assert.equal(second.ok, true, JSON.stringify(second));
        assert.equal(input.muted, false);
        assert.equal(open.length, 1);
      } else {
        assert.equal(second.ok, file !== 'sting.wav', JSON.stringify(second));
        assert.equal(input.muted, true);
        assert.equal(open.length, 0);
      }
    });
  }
});

test('AC-12: a later mute after cut or on a foreign occurrence has no retirement authority', async t => {
  for (const mode of ['new external mute', 'foreign occurrence', 'changed root', 'reconnected']) {
    await t.test(mode, async t => {
      let input;
      let refused = false;
      let cutting = false;
      let disconnect = false;
      const fixture = await timedFixture(t, {
        hook(line, socket) {
          if (disconnect && line === 'XML') {
            disconnect = false;
            socket.destroy();
            return true;
          }
          return false;
        },
        afterFunction(name, params, socket) {
          if (!refused && name === 'SetVolume' && params.Value === '100' && input?.muted) {
            refused = true;
            input.fader = 0;
            socket.write('FUNCTION ER Fader restore refused\r\n');
            return true;
          }
          if (cutting && name === 'ListRemoveAll' && mode === 'new external mute') input.muted = true;
          return false;
        },
      }, { persisted: true });
      const first = await fixture.take('sting.wav');
      assert.equal(first.ok, true);
      input = fixture.fake.inputs.find(row => row.title === 'NoaCG Audio');
      assert.equal((await fixture.take('sting.wav', { playback: { trim: { in: 0.5, out: 1.5 } } })).ok, false);
      assert.equal(refused, true);
      assert.equal(input.muted, true);
      if (mode === 'new external mute') input.muted = false;
      if (mode === 'foreign occurrence') {
        const foreign = join(fixture.root, 'foreign.wav');
        await writeFile(foreign, 'fixture');
        input.list = [foreign];
        input.selectedIndex = 1;
      }
      if (mode === 'changed root') {
        const document = JSON.parse(await readFile(fixture.setupFile, 'utf8'));
        document.ports[fixture.target.port].root = join(fixture.root, '..');
        await writeFile(fixture.setupFile, JSON.stringify(document));
      }
      if (mode === 'reconnected') {
        disconnect = true;
        await fixture.adapter.overlays(fixture.target);
      }
      cutting = true;
      const before = fixture.fake.functions.length;
      const cut = await fixture.adapter.act(fixture.target, { verb: 'out', slot: fixture.player('audio') });
      assert.equal(cut.ok, true, JSON.stringify(cut));
      assert.equal(input.list.length, 0);
      assert.equal(input.muted, true);
      assert.deepEqual(fixture.fake.functions.slice(before).map(fn => fn.name), ['Pause', 'ListRemoveAll']);
    });
  }
});


test('AC-12: a readable foreign list ends the covered pause, append, select, prefix or empty transition', async t => {
  for (const mutation of ['Pause', 'ListAdd', 'SelectIndex', 'ListRemove', 'ListRemoveAll']) {
    await t.test(mutation, async t => {
      let fault = false;
      let checking = false;
      let injectedAt;
      let input;
      let refusedFader = false;
      const fixture = await timedFixture(t, {
        afterFunction(name, params, socket) {
          if (checking && name === mutation) fault = true;
          if (mutation === 'ListRemoveAll' && !checking && input?.muted && name === 'SetVolume' && params.Value === '100') {
            input.fader = 0;
            refusedFader = true;
            socket.write('FUNCTION ER Fader refused\r\n');
            return true;
          }
          return false;
        },
        transformXml(body) {
          if (!fault || injectedAt !== undefined) return body;
          injectedAt = fixture.fake.functions.length;
          return body.replace(/selectedIndex="\d+"/, 'selectedIndex="1"').replace(/duration="\d+"/, 'duration="4000"')
            .replace(/<list>[\s\S]*?<\/list>/, '<list><item selected="true">' + join(fixture.root, 'foreign.wav') + '</item></list>');
        },
      });
      await writeFile(join(fixture.root, 'foreign.wav'), 'fixture');
      const first = await fixture.take('sting.wav');
      assert.equal(first.ok, true);
      input = fixture.fake.inputs.find(row => row.title === 'NoaCG Audio');
      const playback = { trim: { in: 0.5, out: 2 } };
      if (mutation === 'ListRemoveAll') {
        assert.equal((await fixture.take('sting.wav', { playback })).ok, false);
        assert.equal(refusedFader, true);
      }
      checking = true;
      const failed = mutation === 'ListRemoveAll'
        ? await fixture.adapter.act(fixture.target, { verb: 'out', slot: fixture.player('audio') })
        : await fixture.take('sting.wav', { playback });
      assert.equal(failed.ok, false);
      assert.ok(injectedAt);
      assert.equal(fixture.fake.functions.length, injectedAt);
      assert.equal(input.muted, true);
      const count = fixture.fake.functions.length;
      assert.equal((await fixture.take('sting.wav', { playback })).ok, false);
      assert.equal(fixture.fake.functions.length, count);
    });
  }
});

test('AC-12: a conclusive readiness refusal retires an earlier own mute before retry', async t => {
  for (const mode of ['retyped', 'unavailable']) {
    await t.test(mode, async t => {
      let input;
      let refusedFader = false;
      let fault = false;
      let reads = 0;
      let unavailable;
      const fixture = await timedFixture(t, {
        afterFunction(name, params, socket) {
          if (refusedFader || !input?.muted || name !== 'SetVolume' || params.Value !== '100') return false;
          refusedFader = true;
          input.fader = 0;
          socket.write('FUNCTION ER Fader refused\r\n');
          return true;
        },
        transformXml(body) {
          if (!fault || ++reads !== 2) return body;
          if (mode === 'retyped') return body.replace('type="VideoList"', 'type="Image"');
          renameSync(join(fixture.root, 'sting.wav'), unavailable);
          return body;
        },
      }, { persisted: true });
      assert.equal((await fixture.take('sting.wav')).ok, true);
      input = fixture.fake.inputs.find(row => row.title === 'NoaCG Audio');
      const playback = { trim: { in: 0.5, out: 2 } };
      assert.equal((await fixture.take('sting.wav', { playback })).ok, false);
      assert.equal(refusedFader, true);
      assert.equal(input.muted, true);
      unavailable = join(fixture.root, 'sting-unavailable.wav');
      fault = true;
      const before = fixture.fake.functions.length;
      try {
        const refused = await fixture.take('sting.wav', { playback });
        assert.equal(refused.ok, false);
        assert.match(refused.error.detail, mode === 'retyped' ? /could not confirm the selected Video List/ : /unavailable in its media folder/);
        assert.equal(fixture.fake.functions.length, before);
        assert.equal(reads, 2);
      } finally {
        fault = false;
        if (mode === 'unavailable' && reads >= 2) renameSync(unavailable, join(fixture.root, 'sting.wav'));
      }
      assert.equal((await fixture.take('sting.wav', { playback })).ok, false);
      assert.equal(fixture.fake.functions.length, before);
      assert.equal(input.muted, true);
    });
  }
});

test('AC-12: a diagnostic full read retires an armed Hold on a foreign occurrence', async t => {
  for (const mode of ['healthy status', 'foreign status', 'foreign status with unknown state',
    'foreign status without duration', 'foreign state with malformed peer']) {
    await t.test(mode, async t => {
      let fault = false;
      const fixture = await timedFixture(t, {
        transformXml: body => fault && mode === 'foreign status without duration' ? body.replace(/ duration="[^"]*"/, '') : body,
      });
      const result = await fixture.take('clip B.mp4', { playback: { trim: { in: 0.5, out: 0.9 } } });
      assert.equal(result.ok, true);
      const clips = fixture.row();
      const list = clips.list;
      const before = fixture.fake.functions.length;
      if (mode !== 'healthy status') clips.list = [join(fixture.root, 'clip A.mp4')];
      const originalState = clips.state;
      if (mode === 'foreign status with unknown state') clips.state = 'Buffering';
      fault = true;
      if (mode === 'foreign state with malformed peer') {
        const peer = fixture.fake.add('VideoList', 'NoaCG Audio');
        peer.state = 'InvalidPlaybackState';
        const state = await fixture.joinTurn();
        assert.equal(state.ok, true);
        assert.equal(state.value.players, undefined);
        peer.state = 'Completed';
      } else {
        assert.equal((await fixture.adapter.status(fixture.target)).ok, true);
      }
      fault = false;
      clips.state = originalState;
      clips.list = list;
      await fixture.advance(470);
      const healthy = mode === 'healthy status';
      assert.deepEqual(fixture.fake.functions.slice(before).map(fn => fn.name), healthy ? ['Pause'] : []);
      assert.equal(clips.state, healthy ? 'Paused' : 'Running');
      if (!healthy) {
        assert.equal((await fixture.read()).instance, undefined);
        assert.equal((await fixture.expected(result.instance, 'out')).ok, false);
        assert.equal(fixture.fake.functions.length, before);
      }
    });
  }
});

test('AC-12: an own covered list change still observes the other player', async t => {
  let clips;
  let audio;
  let changePending = false;
  let observed = false;
  const fixture = await timedFixture(t, {
    afterFunction(name, params) {
      if (name === 'ListAdd' && params.Input === audio?.key) changePending = true;
      return false;
    },
    transformXml(body) {
      if (!changePending || observed) return body;
      observed = true;
      return body.replace(join(fixture.root, 'clip B.mp4'), join(fixture.root, 'clip A.mp4'));
    },
  });
  const held = await fixture.take('clip B.mp4', { playback: { trim: { in: 0.5, out: 0.9 } } });
  assert.equal(held.ok, true);
  clips = fixture.row();
  assert.equal((await fixture.take('sting.wav')).ok, true);
  audio = fixture.fake.inputs.find(row => row.title === 'NoaCG Audio');
  const replacement = await fixture.take('sting.wav', { playback: { trim: { in: 0.5, out: 2 } } });
  assert.equal(observed, true);
  assert.equal(replacement.ok, true, JSON.stringify(replacement));
  const before = fixture.fake.functions.length;
  await fixture.advance(470);
  assert.equal(clips.state, 'Running');
  assert.equal(fixture.fake.functions.slice(before).some(fn => fn.params.Input === clips.key), false);
});

test('AC-12: a positive timed contradiction retires the instance before state or guarded Out can adopt it', async t => {
  for (const mode of ['loop', 'duration', 'rewind after jitter', 'compact rewind']) {
    await t.test(mode, async t => {
      let rewound = false;
      const fixture = await timedFixture(t, {
        hook(line) {
          if (mode !== 'compact rewind' || rewound || !line.endsWith('/@state') || fixture.now() < 20) return false;
          fixture.row().position = 600;
          rewound = true;
          return false;
        },
      });
      const take = await fixture.take('clip B.mp4', { playback: { trim: { in: 0.5, out: 2.5 } } });
      assert.equal(take.ok, true);
      const clips = fixture.row();
      clips.position = 1800;
      assert.equal((await fixture.adapter.status(fixture.target)).ok, true);
      const before = fixture.fake.functions.length;
      if (mode === 'compact rewind') {
        await fixture.advance(300);
        assert.equal(rewound, true);
      } else if (mode === 'rewind after jitter') {
        clips.position = 1300;
        assert.equal((await fixture.read()).instance, take.instance);
        clips.position = 900;
        assert.equal((await fixture.adapter.status(fixture.target)).ok, true);
      } else {
        if (mode === 'loop') clips.loop = true;
        else clips.duration = 3900;
        assert.equal((await fixture.read()).instance, undefined);
      }
      Object.assign(clips, { position: 1800, duration: 4000, loop: false });
      assert.equal((await fixture.read()).instance, undefined);
      assert.equal((await fixture.expected(take.instance, 'out')).ok, false);
      await fixture.advance(800);
      assert.equal(clips.state, 'Running');
      assert.equal(fixture.fake.functions.length, before);
    });
  }
});

test('AC-12: missing timing or a diagnostic Audio mute disarms without discarding passive ownership', async t => {
  for (const mode of ['Audio mute', '0/0', 'unreadable']) {
    await t.test(mode, async t => {
      const fixture = await timedFixture(t);
      const audio = mode === 'Audio mute';
      const take = await fixture.take(audio ? 'sting.wav' : 'clip B.mp4', { playback: { trim: { in: 0.5, out: 1 } } });
      assert.equal(take.ok, true);
      const input = audio ? fixture.fake.inputs.find(row => row.title === 'NoaCG Audio') : fixture.row();
      const previous = { muted: input.muted, position: input.position, duration: input.duration, state: input.state };
      if (audio) input.muted = true;
      else if (mode === '0/0') Object.assign(input, { position: 0, duration: 0 });
      else input.state = 'InvalidPlaybackState';
      assert.equal((await fixture.adapter.status(fixture.target)).ok, true);
      Object.assign(input, previous);
      const before = fixture.fake.functions.length;
      await fixture.advance(600);
      assert.equal(input.state, 'Running');
      assert.equal(fixture.fake.functions.length, before);
      const current = (await fixture.joinTurn()).value.players.find(row => row.player === (audio ? 'audio' : 'clips'));
      assert.equal(current.instance, take.instance);
    });
  }
});

test('AC-12: guarded Ending and Resume publish only after a fresh post-file witness', async t => {
  for (const verb of ['ending', 'resume']) {
    for (const fault of ['rewind', 'replacement', 'timing', 'phase', 'routing', 'folder rewind', 'folder changed', 'folder failed', 'current']) {
      await t.test(`${verb}, ${fault}`, async t => {
        const player = fault === 'routing' ? 'audio' : 'clips';
        const file = player === 'audio' ? 'sting.wav' : 'clip B.mp4';
        const title = player === 'audio' ? 'NoaCG Audio' : 'NoaCG Clips';
        const command = verb === 'ending' ? 'LoopOff' : 'Play';
        let changing = false;
        let acknowledged = false;
        let checked = false;
        let changedFolder = false;
        const fixture = await timedFixture(t, {
          inputs: [{ type: 'VideoList', title, muted: false }],
          afterFunction(name) {
            if (changing && name === command) acknowledged = true;
            return false;
          },
        });
        const take = await fixture.take(file, { playback: { end: verb === 'resume' ? 'clear' : 'hold' } });
        assert.equal(take.ok, true, JSON.stringify(take));
        const row = fixture.fake.inputs.find(input => input.title === title);
        const slot = fixture.player(player);
        const act = (verb, playback) => fixture.adapter.act(fixture.target, {
          verb, slot, item: { kind: 'media', name: file }, expectedPlayerInstance: take.instance,
          requireMeasuredPlayer: true, ...(playback && { playback }),
        });
        row.position = 2000;
        const state = async () => (await fixture.adapter.overlays(fixture.target)).value.players?.find(input => input.player === player);
        assert.equal((await state()).instance, take.instance);
        if (verb === 'resume') assert.equal((await act('pause')).ok, true);
        const relativeFile = fixture.media.relativeFile;
        fixture.media.relativeFile = async (...args) => {
          const verified = await relativeFile(...args);
          if (!acknowledged || checked) return verified;
          checked = true;
          if (fault === 'rewind') row.position = 100;
          if (fault === 'replacement') row.list = [join(fixture.root, 'clip A.mp4')];
          if (fault === 'timing') Object.assign(row, { position: 0, duration: 0 });
          if (fault === 'phase') row.state = 'Paused';
          if (fault === 'routing') row.muted = true;
          if (fault === 'current') row.position = 2200;
          return verified;
        };
        const folder = fixture.media.folder;
        fixture.media.folder = async (...args) => {
          const root = await folder(...args);
          if (checked && !changedFolder && fault.startsWith('folder')) {
            changedFolder = true;
            if (fault === 'folder changed') return join(root, 'different');
            if (fault === 'folder failed') throw new Error('Folder lookup failed');
            row.position = 100;
          }
          return root;
        };
        const before = fixture.fake.functions.length;
        changing = true;
        const result = await act(verb, verb === 'ending' ? { end: 'clear' } : undefined);
        assert.equal(checked, true);
        if (fault.startsWith('folder')) assert.equal(changedFolder, true);
        assert.deepEqual(fixture.fake.functions.slice(before).map(write => [write.name, write.params.Input]), [[command, row.key]]);
        if (fault === 'current') {
          assert.equal(result.ok, true, JSON.stringify(result));
          assert.equal(result.instance, take.instance);
          assert.equal((await state()).position, 2.2);
          assert.equal(fixture.callbacks.size, 1);
        } else {
          assert.equal(result.ok, false, JSON.stringify(result));
          assert.equal(result.error.code, 'uncertain');
          assert.equal(result.instance, undefined);
          assert.equal(fixture.callbacks.size, 0);
          if (['rewind', 'replacement', 'folder rewind'].includes(fault)) assert.equal((await state())?.instance, undefined);
          await fixture.advance(5000);
          assert.equal(fixture.fake.functions.length, before + 1);
          assert.equal(row.list.length, 1);
        }
      });
    }
  }
});

test('AC-12: final Ending proof preserves an established native Loop wrap', async t => {
  let ending = false;
  const fixture = await timedFixture(t, {
    afterFunction(name) {
      if (ending && name === 'LoopOff') fixture.row().position = 100;
      return false;
    },
  });
  const take = await fixture.take('clip B.mp4', { playback: { end: 'loop' } });
  assert.equal(take.ok, true);
  fixture.row().position = 3800;
  assert.equal((await fixture.read()).instance, take.instance);
  ending = true;
  const clear = await fixture.expected(take.instance, 'ending', { playback: { end: 'clear' } });
  assert.equal(clear.ok, true, JSON.stringify(clear));
  assert.equal(clear.instance, take.instance);
  assert.equal(fixture.row().loop, false);
  assert.equal(fixture.callbacks.size, 1);
});

test('vMix plain Resume keeps passive V5 identity when native timing is 0/0', async t => {
  const fixture = await timedFixture(t);
  const take = await fixture.take('clip B.mp4');
  assert.equal(take.ok, true);
  const act = verb => fixture.adapter.act(fixture.target, { verb, slot: fixture.player() });
  assert.equal((await act('pause')).ok, true);
  Object.assign(fixture.row(), { duration: 0, position: 0 });
  const before = fixture.fake.functions.length;
  const resume = await act('resume');
  assert.equal(resume.ok, true, JSON.stringify(resume));
  assert.equal(resume.instance, take.instance);
  assert.deepEqual(fixture.fake.functions.slice(before).map(write => write.name), ['Play']);
  assert.equal(fixture.callbacks.size, 0);
});

test('AC-12: an acknowledged live ending may change the measured Loop mode', async t => {
  const fixture = await timedFixture(t, { loopDelayMs: 70 });
  const take = await fixture.take('clip B.mp4', { playback: { end: 'clear' } });
  assert.equal(take.ok, true);
  const ending = await fixture.expected(take.instance, 'ending', { playback: { end: 'loop' } });
  assert.equal(ending.ok, true, JSON.stringify(ending));
  assert.equal((await fixture.read()).instance, take.instance);
  assert.equal(fixture.row().loop, true);
  await fixture.advance(4200);
  assert.equal((await fixture.read()).instance, take.instance);
  assert.equal(fixture.row().state, 'Running');
});

test('AC-12: acknowledged Ending does not exempt a confirmed same-list rewind', async t => {
  let checking = false;
  const fixture = await timedFixture(t, {
    afterFunction(name) {
      if (checking && name === 'LoopOff') fixture.row().position = 900;
      return false;
    },
  });
  const take = await fixture.take('clip B.mp4', { playback: { trim: { in: 0.5, out: 2.5 } } });
  assert.equal(take.ok, true);
  fixture.row().position = 1800;
  assert.equal((await fixture.adapter.status(fixture.target)).ok, true);
  checking = true;
  const before = fixture.fake.functions.length;
  assert.equal((await fixture.expected(take.instance, 'ending', { playback: { end: 'clear' } })).ok, false);
  assert.deepEqual(fixture.fake.functions.slice(before).map(fn => fn.name), ['LoopOff']);
  fixture.row().position = 1800;
  assert.equal((await fixture.read()).instance, undefined);
  assert.equal((await fixture.expected(take.instance, 'out')).ok, false);
  assert.equal(fixture.fake.functions.length, before + 1);
});

test('AC-12: LoopOn cannot change the rewind basis before its continuing sample is verified', async t => {
  for (const mode of ['plain Hold', 'timed Hold', 'delayed prior Off']) {
    await t.test(mode, async t => {
      let checking = false;
      let priorOff = false;
      const fixture = await timedFixture(t, {
        afterFunction(name) {
          if (checking && name === 'LoopOn') fixture.row().position = 900;
          return false;
        },
        transformXml(body) {
          if (!checking || mode !== 'delayed prior Off' || priorOff || !fixture.row().loop) return body;
          priorOff = true;
          return body.replace('loop="True"', 'loop="False"').replace('position="900"', 'position="1900"');
        },
      });
      const take = await fixture.take('clip B.mp4', mode === 'plain Hold' ? {} : { playback: { end: 'clear' } });
      assert.equal(take.ok, true);
      fixture.row().position = mode === 'delayed prior Off' ? 1000 : 1900;
      assert.equal((await fixture.adapter.status(fixture.target)).ok, true);
      const before = fixture.fake.functions.length;
      checking = true;
      assert.equal((await fixture.expected(take.instance, 'ending', { playback: { end: 'loop' } })).ok, false);
      assert.equal(priorOff, mode === 'delayed prior Off');
      assert.deepEqual(fixture.fake.functions.slice(before).map(fn => fn.name), ['LoopOn']);
      assert.equal((await fixture.read()).instance, undefined);
      assert.equal((await fixture.expected(take.instance, 'out')).ok, false);
      assert.equal(fixture.fake.functions.length, before + 1);
    });
  }
});

test('AC-12: LoopOff accepts an observed wrap from the prior verified Loop and starts a new nonloop checkpoint', async t => {
  let changing = false;
  const fixture = await timedFixture(t, {
    afterFunction(name) {
      if (changing && name === 'LoopOff') fixture.row().position = 40;
      return false;
    },
  });
  const take = await fixture.take('clip B.mp4', { playback: { end: 'loop' } });
  assert.equal(take.ok, true);
  fixture.row().position = 3950;
  assert.equal((await fixture.adapter.status(fixture.target)).ok, true);
  changing = true;
  assert.equal((await fixture.expected(take.instance, 'ending', { playback: { end: 'hold' } })).ok, true);
  const after = await fixture.read();
  assert.equal(after.instance, take.instance);
  assert.equal(after.loop, false);
  assert.equal(after.position, 0.04);
  assert.equal((await fixture.expected(take.instance, 'out')).ok, true);
});

test('AC-12: an acknowledged append or prefix cleanup must retain the selected duration and continuity', async t => {
  for (const mode of ['append duration', 'prefix duration', 'prefix rewind']) {
    await t.test(mode, async t => {
      let checking = false;
      let pending = false;
      let observed;
      const fixture = await timedFixture(t, {
        afterFunction(name) {
          if (!checking) return false;
          if (name === 'Play') fixture.row().position = 1600;
          if (name === (mode === 'append duration' ? 'ListAdd' : 'ListRemove')) pending = true;
          return false;
        },
        transformXml(body) {
          if (!pending || observed !== undefined) return body;
          observed = fixture.fake.functions.length;
          return mode === 'prefix rewind' ? body.replace('position="1600"', 'position="650"')
            : body.replace('duration="4000"', 'duration="3900"');
        },
      });
      assert.equal((await fixture.take('clip A.mp4', { playback: { trim: { in: 0.25, out: 3 } } })).ok, true);
      const before = fixture.fake.functions.length;
      checking = true;
      const replacement = await fixture.take('clip B.mp4', { playback: { trim: { in: 0.5, out: 2.8 } } });
      assert.equal(replacement.ok, false);
      assert.ok(observed > before);
      assert.equal(fixture.fake.functions.length, observed);
      assert.equal(fixture.row().alpha, 0);
      assert.equal(fixture.row().muted, true);
      assert.equal(fixture.fake.functions.slice(before).some(fn => fn.name === 'AudioOn'), false);
    });
  }
});

test('AC-12: the optional muted cut sample cannot clear an instance it has just retired', async t => {
  let resuming = false;
  let cutting = false;
  let rewind = false;
  const fixture = await timedFixture(t, {
    inputs: [{ type: 'VideoList', title: 'NoaCG Clips', muted: false }],
    afterFunction(name, params, socket) {
      if (resuming && name === 'Play') fixture.row().fader = 0;
      if (resuming && name === 'SetVolume' && params.Value === '100') {
        fixture.row().fader = 0;
        socket.write('FUNCTION ER Fader restore refused\r\n');
        return true;
      }
      return false;
    },
    hook(line) {
      if (cutting && !rewind && line.endsWith('/@position') && line.includes("'true']")) {
        fixture.row().position = 900;
        rewind = true;
      }
      return false;
    },
  });
  const take = await fixture.take('clip B.mp4', { playback: { trim: { in: 0.5, out: 2.5 } } });
  assert.equal(take.ok, true);
  assert.equal((await fixture.expected(take.instance, 'pause')).ok, true);
  fixture.row().position = 1900;
  assert.equal((await fixture.adapter.status(fixture.target)).ok, true);
  resuming = true;
  assert.equal((await fixture.expected(take.instance, 'resume')).ok, false);
  resuming = false;
  assert.equal(fixture.row().muted, true);
  const before = fixture.fake.functions.length;
  cutting = true;
  assert.equal((await fixture.expected(take.instance, 'out')).ok, false);
  assert.equal(rewind, true);
  assert.deepEqual(fixture.fake.functions.slice(before).map(fn => fn.name), ['Pause']);
  assert.equal(fixture.row().list.length, 1);
  assert.equal((await fixture.adapter.act(fixture.target, { verb: 'out', slot: fixture.player() })).ok, true);
  assert.deepEqual(fixture.fake.functions.slice(before + 1).map(fn => fn.name), ['Pause', 'ListRemoveAll']);
  assert.equal(fixture.row().muted, true);
});

test('AC-12: guarded Out needs the exact stopped clip after its optional mute read', async t => {
  const traces = [
    { event: 'foreign clip during mute read', writes: ['Pause'], remaining: 1, muted: true, foreign: true },
    { event: 'foreign clip at final read', writes: ['Pause'], remaining: 1, muted: true, foreign: true },
    { event: 'final read missing', writes: ['Pause'], remaining: 1, muted: true },
    { event: 'final read malformed', writes: ['Pause'], remaining: 1, muted: true },
    { event: 'clip running again at final read', writes: ['Pause'], remaining: 1, muted: true },
    { event: 'stale instance', writes: [], remaining: 1, muted: true },
    { event: 'exact muted clip', writes: ['Pause', 'ListRemoveAll', 'AudioOn'], ok: true },
    { event: 'mute read missing', writes: ['Pause', 'ListRemoveAll'], ok: true, muted: true },
    { event: 'operator unmute at final read', writes: ['Pause', 'ListRemoveAll'], ok: true },
    { event: 'empty state unconfirmed', writes: ['Pause', 'ListRemoveAll'], remaining: 1, muted: true },
    { event: 'removal refused', writes: ['Pause', 'ListRemoveAll'], remaining: 1, muted: true },
    { event: 'removal uncertain', writes: ['Pause', 'ListRemoveAll'], muted: true },
  ];
  for (const { event, writes, ok = false, remaining = 0, muted = false, foreign = false } of traces) {
    await t.test(event, async t => {
      let resuming = false;
      let cutting = false;
      let sawMuteRead = false;
      let intervened = false;
      let removalLine;
      let pausedRow;
      const fixture = await timedFixture(t, {
        inputs: [{ type: 'VideoList', title: 'NoaCG Clips', muted: false }],
        hook(line, socket) {
          if (!cutting || !pausedRow) return false;
          if (line.endsWith('/@position') && line.includes("'true']") && !sawMuteRead) {
            sawMuteRead = true;
            if (event === 'foreign clip during mute read') {
              fixture.row().list = [join(fixture.root, 'clip A.mp4')];
              intervened = true;
            }
            if (event === 'mute read missing') {
              socket.write('XMLTEXT ER XML Entry Not Found\r\n');
              intervened = true;
              return true;
            }
          }
          if (line !== 'XML' || !sawMuteRead || intervened) return false;
          const row = fixture.row();
          if (event === 'foreign clip at final read') row.list = [join(fixture.root, 'clip A.mp4')];
          else if (event === 'operator unmute at final read') row.muted = false;
          else if (event === 'clip running again at final read') row.state = 'Running';
          else if (event === 'final read missing') {
            intervened = true;
            socket.destroy();
            return true;
          } else if (event === 'final read malformed') {
            intervened = true;
            const body = '<invalid/>\r\n';
            socket.write(`XML ${Buffer.byteLength(body)}\r\n${body}`);
            return true;
          } else return false;
          intervened = true;
          return false;
        },
        afterFunction(name, params, socket) {
          const row = fixture.row();
          if (resuming && name === 'Play') row.fader = 0;
          if (resuming && name === 'SetVolume' && params.Value === '100') {
            row.fader = 0;
            socket.write('FUNCTION ER Fader restore refused\r\n');
            return true;
          }
          if (!cutting) return false;
          if (name === 'Pause') pausedRow = { ...row };
          if (name !== 'ListRemoveAll') return false;
          removalLine = fixture.fake.lines.length;
          if (event === 'removal uncertain') {
            socket.destroy();
            return true;
          }
          if (event === 'removal refused' || event === 'empty state unconfirmed') Object.assign(row, pausedRow);
          if (event !== 'removal refused') return false;
          socket.write('FUNCTION ER Removal refused\r\n');
          return true;
        },
      }, undefined, { timeoutMs: 1800 });
      const take = await fixture.take('clip B.mp4', { playback: { trim: { in: 0.5, out: 2.5 } } });
      assert.equal(take.ok, true);
      assert.equal((await fixture.expected(take.instance, 'pause')).ok, true);
      resuming = true;
      assert.equal((await fixture.expected(take.instance, 'resume')).ok, false);
      resuming = false;
      assert.equal(fixture.row().muted, true);
      const before = fixture.fake.functions.length;
      cutting = true;
      const cut = await fixture.expected(event === 'stale instance' ? take.instance + '.old' : take.instance, 'out');
      assert.equal(cut.ok, ok, JSON.stringify(cut));
      assert.equal(sawMuteRead, event !== 'stale instance');
      const sent = fixture.fake.functions.slice(before);
      assert.deepEqual(sent.map(fn => fn.name), writes);
      assert.ok(sent.every(fn => fn.params.Input === fixture.row().key));
      assert.equal(fixture.row().list.length, remaining);
      assert.equal(fixture.row().muted, muted);
      if (foreign) {
        assert.deepEqual(fixture.row().list, [join(fixture.root, 'clip A.mp4')]);
        assert.equal((await fixture.read()).instance, undefined);
      }
      if (event === 'exact muted clip') {
        const afterRemoval = fixture.fake.lines.slice(removalLine);
        assert.equal(afterRemoval[0], 'XML');
        assert.ok(afterRemoval.some(line => line.startsWith('XMLTEXT ') && line.includes('[count(list/*)=0]')));
      }
      if (event === 'removal refused' || event === 'removal uncertain') {
        assert.deepEqual(fixture.fake.lines.slice(removalLine), []);
      }
      await fixture.advance(600);
      assert.equal(fixture.fake.functions.length, before + writes.length);
    });
  }
});

test('AC-12: an exact compact rewind grants no faded Out ramp or covered Resume command', async t => {
  for (const mode of ['faded Out', 'guarded Resume', 'legacy Resume']) {
    await t.test(mode, async t => {
      let checking = false;
      let hit = false;
      const fixture = await timedFixture(t, {
        hook(line) {
          if (checking && !hit && line.endsWith('/@position')) {
            hit = true;
            fixture.row().position = 900;
          }
          return false;
        },
      });
      const take = await fixture.take('clip B.mp4', { playback: { trim: { in: 0.5, out: 2.5 } } });
      assert.equal(take.ok, true);
      if (mode !== 'faded Out') assert.equal((await fixture.expected(take.instance, 'pause')).ok, true);
      fixture.row().position = 1800;
      assert.equal((await fixture.adapter.status(fixture.target)).ok, true);
      const before = fixture.fake.functions.length;
      checking = true;
      const result = mode === 'faded Out' ? await fixture.expected(take.instance, 'out', { fadeOut: 0.5 })
        : mode === 'guarded Resume' ? await fixture.expected(take.instance, 'resume')
          : await fixture.adapter.act(fixture.target, { verb: 'resume', slot: fixture.player() });
      assert.equal(hit, true);
      assert.equal(result.ok, false);
      assert.equal(fixture.fake.functions.length, before);
      fixture.row().position = 1800;
      assert.equal((await fixture.read()).instance, undefined);
    });
  }
});

test('AC-12: hard-zero removal requires the exact measured stopped position', async t => {
  for (const mode of ['Out rewind', 'Clear moved past boundary']) {
    await t.test(mode, async t => {
      let checking = false;
      let hit = false;
      const fixture = await timedFixture(t, {
        hook(line) {
          if (checking && !hit && line.endsWith('/@position') && line.includes('number(@volume)=0')) {
            hit = true;
            fixture.row().position += mode === 'Out rewind' ? -40 : 40;
          }
          return false;
        },
      });
      const outMode = mode === 'Out rewind';
      const playback = { trim: { in: 0.5, out: 1 }, ...(outMode ? {} : { end: 'clear', fadeOut: 0.1 }) };
      const take = await fixture.take('clip B.mp4', { playback });
      assert.equal(take.ok, true);
      const out = outMode ? fixture.expected(take.instance, 'out', { fadeOut: 0.1 }) : undefined;
      await fixture.joinTurn();
      checking = true;
      await fixture.advance(650);
      assert.equal(hit, true);
      assert.equal(fixture.row().alpha, 0);
      assert.equal(fixture.row().state, 'Paused');
      assert.equal(fixture.row().fader, 0);
      assert.equal(fixture.row().list.length, 1);
      assert.equal(fixture.fake.functions.some(fn => fn.name === 'ListRemoveAll'), false);
      if (out) assert.equal((await out).ok, false);
    });
  }
});

test('AC-12: an own index handoff cannot regress to its predecessor after first successor evidence', async t => {
  let step = 0;
  let input;
  let checking = false;
  let interrupted;
  const fixture = await timedFixture(t, {
    hook(line) {
      if (!checking || step === 0 || line !== 'XML') return false;
      if (step === 1) {
        input.duration = 0;
        input.position = 0;
      } else if (step === 2) {
        interrupted = fixture.fake.functions.length;
        input.selectedIndex = 1;
        input.duration = 4000;
        input.position = 0;
      }
      step += 1;
      return false;
    },
    afterFunction(name) {
      if (checking && name === 'SelectIndex') step = 1;
      return false;
    },
  });
  assert.equal((await fixture.take('sting.wav')).ok, true);
  input = fixture.fake.inputs.find(row => row.title === 'NoaCG Audio');
  checking = true;
  const result = await fixture.take('sting.wav', { playback: { trim: { in: 0.5, out: 2 } } });
  assert.equal(result.ok, false);
  assert.ok(interrupted);
  assert.equal(fixture.fake.functions.length, interrupted);
  assert.equal(input.muted, true);
});

test('AC-12: positive unmute during compact publication fallback retires the previous mute proof', async t => {
  let input;
  let removed = false;
  let missing = false;
  let observedOpen = false;
  const fixture = await timedFixture(t, {
    afterFunction(name) {
      if (name === 'ListRemove') removed = true;
      return false;
    },
    hook(line, socket) {
      if (!removed || observedOpen) return false;
      if (missing && line === 'XML') {
        input.muted = false;
        observedOpen = true;
        return false;
      }
      if (line.startsWith('XMLTEXT ') && line.endsWith('/@position') && line.includes('count(list/item)=1')) {
        missing = true;
        socket.write('XMLTEXT ER XML Entry Not Found\r\n');
        return true;
      }
      return false;
    },
  });
  assert.equal((await fixture.take('sting.wav')).ok, true);
  input = fixture.fake.inputs.find(row => row.title === 'NoaCG Audio');
  const playback = { trim: { in: 0.5, out: 2 } };
  assert.equal((await fixture.take('sting.wav', { playback })).ok, false);
  assert.equal(observedOpen, true);
  input.muted = true;
  const start = fixture.fake.functions.length;
  const later = await fixture.take('sting.wav', { playback });
  assert.equal(later.ok, false);
  assert.equal(fixture.fake.functions.length, start);
  assert.equal(input.muted, true);
});

test('AC-12: a state batch records observed unmute before a malformed peer blocks the report', async t => {
  let input;
  let blockRestore = true;
  const fixture = await timedFixture(t, {
    afterFunction(name, params, socket) {
      if (blockRestore && input?.muted && name === 'SetVolume' && params.Value === '100') {
        input.fader = 0;
        socket.write('FUNCTION ER Fader refused\r\n');
        return true;
      }
      return false;
    },
  });
  assert.equal((await fixture.take('sting.wav')).ok, true);
  input = fixture.fake.inputs.find(row => row.title === 'NoaCG Audio');
  const playback = { trim: { in: 0.5, out: 2 } };
  assert.equal((await fixture.take('sting.wav', { playback })).ok, false);
  assert.equal(input.muted, true);
  const peer = fixture.fake.add('VideoList', 'NoaCG Clips');
  peer.state = 'InvalidPlaybackState';
  input.muted = false;
  const read = await fixture.adapter.overlays(fixture.target);
  assert.equal(read.ok, true);
  assert.equal(read.value.players, undefined);
  input.muted = true;
  peer.state = 'Completed';
  blockRestore = false;
  const before = fixture.fake.functions.length;
  assert.equal((await fixture.take('sting.wav', { playback })).ok, false);
  assert.equal(fixture.fake.functions.length, before);
});

test('AC-12: a failed hidden fader or entrance stays private until a verified presentation', async t => {
  for (const failure of ['fader', 'entrance']) {
    await t.test(failure, async t => {
      let reject = false;
      let input;
      const fixture = await timedFixture(t, {
        afterFunction(name, params, socket) {
          if (!reject || !(failure === 'fader' && name === 'SetVolume' && params.Value === '100' ||
              failure === 'entrance' && name === 'SetVolumeFade' && params.Value === '100,1000')) return false;
          if (failure === 'fader') input.fader = 0;
          else delete input.volumeRamp;
          socket.write('FUNCTION ER Fixture refusal\r\n');
          return true;
        },
      });
      const prior = await fixture.take('clip A.mp4');
      assert.equal(prior.ok, true);
      input = fixture.row();
      reject = true;
      const playback = failure === 'fader' ? { trim: { in: 0.5, out: 2 } } : { fadeIn: 1 };
      const result = await fixture.take('clip B.mp4', { playback });
      assert.equal(result.ok, false);
      assert.equal(input.alpha, 0);
      assert.equal(fixture.callbacks.size, 0);
      const hidden = await fixture.read();
      assert.equal(hidden.producer, 'other');
      assert.equal(hidden.playerOccupied, true);
      for (const field of ['file', 'playerSource', 'instance', 'cueId', 'segment']) assert.equal(hidden[field], undefined);
      assert.equal((await fixture.expected(prior.instance, 'pause')).ok, false);
      const plain = await fixture.adapter.act(fixture.target, { verb: 'pause', slot: fixture.player() });
      assert.equal(plain.ok, true);
      assert.equal(plain.instance, undefined);
      assert.equal((await fixture.adapter.act(fixture.target, { verb: 'out', slot: fixture.player() })).ok, true);
      reject = false;
      const visible = await fixture.take('clip B.mp4', { playback });
      assert.equal(visible.ok, true, JSON.stringify(visible));
      assert.equal((await fixture.read()).instance, visible.instance);
      assert.equal((await fixture.read()).playerSource, 'clip B.mp4');
    });
  }
});

test('AC-12: a changed containing media folder disarms work even when the old absolute file remains legal', async t => {
  const fixture = await timedFixture(t, undefined, { persisted: true });
  const result = await fixture.take('clip B.mp4', { playback: { trim: { out: 0.3 } } });
  assert.equal(result.ok, true);
  await fixture.advance(100);
  const settings = JSON.parse(await readFile(fixture.setupFile, 'utf8'));
  settings.ports[fixture.target.port].root = join(fixture.root, '..');
  await writeFile(fixture.setupFile, JSON.stringify(settings));
  assert.ok(await fixture.media.relativeFile(fixture.target.port, join(fixture.root, 'clip B.mp4')));
  const calls = fixture.fake.functions.length;
  await fixture.advance(450);
  assert.equal(fixture.fake.functions.length, calls);
  assert.equal(fixture.row().state, 'Running');
});

test('AC-12: an inter-scalar rewind cannot make the previous position authorize an early Pause', async t => {
  let rewound = false;
  const fixture = await timedFixture(t, {
    hook(line) {
      if (!rewound && line.startsWith('XMLTEXT ') && line.endsWith('/@state') && fixture.now() >= 500) {
        fixture.row().position = 100;
        rewound = true;
      }
      return false;
    },
  });
  const result = await fixture.take('clip B.mp4', { playback: { trim: { out: 0.5 } } });
  assert.equal(result.ok, true);
  const then = fixture.fake.functions.length;
  await fixture.advance(570);
  assert.equal(rewound, true);
  assert.equal(fixture.fake.functions.slice(then).some(fn => fn.name === 'Pause'), false);
  await fixture.advance(440);
  assert.equal(fixture.row().state, 'Paused');
  assert.ok(fixture.row().position >= 500);
});

test('AC-12: native selected markers must agree and the peer setup cannot claim the same GUID', async t => {
  const fixture = await timedFixture(t);
  const audioTake = await fixture.take('sting.wav', { playback: { trim: { out: 0.2 } } });
  assert.equal(audioTake.ok, true);
  const audio = fixture.fake.inputs.find(input => input.title === 'NoaCG Audio');
  const real = fixture.media.playerSetups;
  let aliases = false;
  fixture.media.playerSetups = async (port, player, recovery) => {
    const [setup] = await real(port, player, recovery);
    if (player !== 'audio') return [setup];
    const peer = aliases ? audio.key : XML_INPUT_KEY;
    return [setup, { ...setup, players: { ...setup.players, clips: { key: peer, ready: false } } }];
  };
  await fixture.advance(260);
  assert.equal(audio.state, 'Paused', 'unrelated Clips publication cannot cancel current Audio');
  const another = await fixture.take('sting.wav', { playback: { trim: { out: 0.2 } } });
  assert.equal(another.ok, true);
  aliases = true;
  const then = fixture.fake.functions.length;
  await fixture.advance(300);
  assert.equal(fixture.fake.functions.length, then);
  aliases = false;
  const clips = await fixture.take('clip B.mp4', { playback: { trim: { out: 0.3 } } });
  assert.equal(clips.ok, true);
  fixture.row().badSelectedMarker = 'unknown';
  const tracked = fixture.fake.functions.length;
  await fixture.advance(400);
  assert.equal(fixture.fake.functions.length, tracked);
});

test('AC-12: 0/0 remains a presentation reading and cannot run or arm timed work', async t => {
  const fixture = await timedFixture(t);
  const current = await fixture.take('clip B.mp4', { playback: { end: 'clear' } });
  assert.equal(current.ok, true);
  Object.assign(fixture.row(), { duration: 0, position: 0, state: 'Running' });
  assert.equal((await fixture.read()).instance, current.instance);
  const then = fixture.fake.lines.length;
  await fixture.advance(1000);
  const lines = fixture.fake.lines.slice(then);
  assert.ok(lines.filter(line => line.startsWith('XMLTEXT ')).length <= 3);
  assert.ok(!lines.some(line => line.startsWith('FUNCTION ')));
  const armed = await fixture.expected(current.instance, 'ending', { playback: { end: 'clear' } });
  assert.equal(armed.ok, false);
  assert.equal(fixture.row().list.length, 1);
});

test('AC-12: Hold stops the short trim while its long fade in still reaches the endpoint', async t => {
  const fixture = await timedFixture(t);
  const current = await fixture.take('clip B.mp4', { playback: { trim: { out: 0.1 }, fadeIn: 0.5 } });
  assert.equal(current.ok, true);
  await fixture.advance(120);
  assert.equal(fixture.row().state, 'Paused');
  assert.ok(fixture.row().alpha < 255);
  const heldAt = fixture.row().position;
  await fixture.advance(400);
  assert.equal(fixture.row().position, heldAt);
  assert.equal(fixture.row().alpha, 255);
  assert.equal(fixture.row().fader, 100);
});

test('AC-12: a normal Out fade holds the trim at its out point until the fade can clear', async t => {
  const fixture = await timedFixture(t);
  const current = await fixture.take('clip B.mp4', { playback: { trim: { out: 0.1 } } });
  assert.equal(current.ok, true);
  const out = fixture.expected(current.instance, 'out', { fadeOut: 0.3 });
  await fixture.joinTurn();
  await fixture.advance(160);
  assert.equal(fixture.row().state, 'Paused');
  assert.ok(fixture.row().position >= 100 && fixture.row().position < 140);
  assert.equal(fixture.row().list.length, 1);
  await fixture.advance(170);
  assert.equal((await out).ok, true);
  assert.equal(fixture.row().list.length, 0);
});

test('AC-12: the measured integer fader preserves an ordinary 20 ms fade and +6 dB is one integer operand', async t => {
  const fixture = await timedFixture(t);
  const short = await fixture.take('clip B.mp4', { playback: { fadeIn: 0.02, gain: 10 ** (-12 / 20) } });
  assert.equal(short.ok, true);
  assert.equal(fixture.fake.functions.find(fn => fn.name === 'SetVolumeFade').params.Value, '71,20');
  await fixture.advance(25);
  assert.equal(fixture.row().fader, 71);
  assert.equal(fixture.row().alpha, 255);
  const boosted = await fixture.take('clip B.mp4', { playback: { gain: 10 ** (6 / 20) } });
  assert.equal(boosted.ok, true);
  assert.equal(fixture.fake.functions.findLast(fn => fn.name === 'SetGain').params.Value, '6');
  assert.equal(fixture.row().fader, 100);
});
