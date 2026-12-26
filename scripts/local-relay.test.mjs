// gate: factory
// guards: src/export/local-relay/**
//
// Conformance tests for the LOCAL RELAY protocol v1 (src/export/local-relay/) — the one
// protocol, two stdlib implementations (relay.ps1 for Windows, relay.py for macOS/Linux).
// Both are spawned for real against a temp package dir and must answer identically:
// ping/head/log/send, ordered monotonic ids, batch sends, stream defaulting, static files
// with a traversal guard, persistence across a relay restart (relay-log.jsonl), and a clean start
// when the relay was off for two hours. Only this computer and this package's
// own pages are answered.
// A second test per implementation runs the overlay's real relay block (localReceiver.ts) in
// several pages at once against it, starting from a long log, and counts every press.
//
// Run: npm run test:local-relay
// Each implementation runs only where its runtime exists (pwsh/powershell, python3/python/py)
// — a machine with neither skips with a note rather than passing vacuously.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import http from 'node:http';
import { mkdirSync, mkdtempSync, copyFileSync, writeFileSync, rmSync, existsSync, readFileSync, statSync, utimesSync } from 'node:fs';
import { networkInterfaces, tmpdir } from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { localReceiverJs } from '../src/control/localReceiver.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const relayDir = path.join(here, '..', 'src', 'export', 'local-relay');

function hasCommand(cmd, args = ['--version']) {
  try {
    const r = spawnSync(cmd, args, { stdio: 'ignore', timeout: 8000, windowsHide: true });
    return r.error === undefined && r.status === 0;
  } catch {
    return false;
  }
}

// On Windows the one the package's launcher starts.
const powershell = (process.platform === 'win32' ? ['powershell', 'pwsh'] : ['pwsh']).find((c) => hasCommand(c, ['-NoProfile', '-Command', 'exit 0']));
const python = ['python3', 'python', 'py'].find((c) => hasCommand(c));

async function fetchJson(url, init) {
  const res = await fetch(url, init);
  return { status: res.status, body: res.status === 200 ? await res.json() : null, res };
}

/** The port of the relay `startRelay` just started in `dir`, once it answers /relay/ping. Nothing asks
 *  before the relay has written its port: PowerShell off Windows can fail to open a port that is asked
 *  at that very moment, and keeps it open unanswered while the relay moves on to the next one. */
async function findRelay(dir, deadlineMs = 20000) {
  const file = path.join(dir, 'relay-port.txt');
  const signal = AbortSignal.timeout(deadlineMs);
  while (!signal.aborted) {
    try {
      const port = statSync(file).mtimeMs > 0 && Number(readFileSync(file, 'utf8'));
      if (port) {
        const { status, body } = await fetchJson(`http://localhost:${port}/relay/ping`, { signal });
        if (status === 200 && body?.ok === true) return port;
      }
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  return null;
}

function startRelay(kind, dir, port, stdio = 'ignore', env = process.env) {
  // A port file of an earlier start keeps its port, and its time says it is not from this one.
  const portFile = path.join(dir, 'relay-port.txt');
  if (existsSync(portFile)) utimesSync(portFile, 0, 0);
  if (kind === 'ps1') {
    return spawn(powershell, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(dir, 'relay.ps1'), '-Port', String(port)], {
      stdio,
      windowsHide: true,
    });
  }
  return spawn(python, [path.join(dir, 'relay.py'), String(port)], { stdio, env, windowsHide: true });
}

async function runConformance(kind, basePort) {
  const dir = mkdtempSync(path.join(tmpdir(), `noacg-relay-${kind}-`));
  copyFileSync(path.join(relayDir, 'relay.ps1'), path.join(dir, 'relay.ps1'));
  copyFileSync(path.join(relayDir, 'relay.py'), path.join(dir, 'relay.py'));
  writeFileSync(path.join(dir, 'test.html'), '<!doctype html><title>relay test</title>ok');
  // In a graphic's folder, where a start opens no browser for it.
  mkdirSync(path.join(dir, 'strap'));
  writeFileSync(path.join(dir, 'strap', 'controlpanel.html'), 'operator');
  const beside = `${dir}-beside`;
  mkdirSync(beside);
  writeFileSync(path.join(beside, 'private.txt'), 'private');

  let proc = startRelay(kind, dir, basePort);
  try {
    const port = await findRelay(dir);
    assert.ok(port, `${kind}: relay did not answer /relay/ping`);
    const base = `http://localhost:${port}`;

    // ping + head start clean.
    const ping = await fetchJson(`${base}/relay/ping`);
    assert.equal(ping.body.v, 1);
    assert.equal(ping.body.head, 0);
    assert.equal(ping.body.log, 0, 'an empty log has no id yet');

    // Static serving from the package root, with a traversal guard.
    const page = await fetch(`${base}/test.html`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /relay test/);
    // An operator page is shown in no other page; a graphic may be.
    assert.equal(page.headers.get('x-frame-options'), null);
    assert.equal((await fetch(`${base}/strap/controlpanel.html`)).headers.get('x-frame-options'), 'SAMEORIGIN');
    const missing = await fetch(`${base}/nope.html`);
    assert.equal(missing.status, 404);
    // Sent raw, because fetch resolves the .. itself: a folder beside the package whose name
    // starts with the package's own is still outside it.
    const outside = await new Promise((resolve, reject) => {
      http.get({ host: 'localhost', port, path: `/../${path.basename(beside)}/private.txt` }, (r) => { r.resume(); resolve(r.statusCode); }).on('error', reject);
    });
    assert.notEqual(outside, 200);

    // Only this computer: its own network address gets nothing, whatever name the request carries.
    // Each on a connection of its own: after refusing another name, PowerShell on Linux can answer
    // the next request on that connection with an empty 200 the relay never saw.
    const ask = (host, headers, body) => new Promise((resolve) => {
      const req = http.request({ agent: false, host, port, path: body ? '/relay/send' : '/relay/log?after=0', method: body ? 'POST' : 'GET', headers, timeout: 4000 },
        (r) => { r.resume(); resolve(r.statusCode); });
      req.on('timeout', () => req.destroy()).on('error', () => resolve(0));
      req.end(body);
    });
    const press = JSON.stringify({ graphic: 'Strap', msg: { t: 'play' } });
    const own = { Host: `localhost:${port}` };
    const network = Object.values(networkInterfaces()).flat().find((a) => a.family === 'IPv4' && !a.internal)?.address;
    if (network) {
      assert.ok([0, 403].includes(await ask(network, own)), `${kind}: reading from the network address`);
      assert.ok([0, 403].includes(await ask(network, own, press)), `${kind}: sending to the network address`);
    }
    // A request under another name, and a press from a page that is not this package's.
    // (Windows, PowerShell elsewhere and Python each refuse another name with a number of their own.)
    assert.ok([400, 403, 404].includes(await ask('localhost', { Host: `example.com:${port}` })), `${kind}: another name`);
    for (const Origin of ['https://example.com', `http://localhost:${port + 1}`, 'null']) {
      assert.equal(await ask('localhost', { ...own, Origin }, press), 403, `${kind}: a press from ${Origin}`);
    }
    if (kind === 'py') assert.equal(await ask('127.0.0.1', { Host: `127.0.0.1:${port}`, Origin: `http://127.0.0.1:${port}` }, '{"items":[]}'), 200, 'opened by the number');
    assert.equal((await fetchJson(`${base}/relay/ping`)).body.head, 0, `${kind}: nothing refused reached the log`);

    // Sends append ordered rows; a batch keeps order; stream defaults to program.
    const sentFrom = Date.now();
    const one = await fetchJson(`${base}/relay/send`, {
      method: 'POST',
      // As the package's own pages send it.
      headers: { 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({ graphic: 'Strap', msg: { t: 'update', data: { f0: 'Anna' } } }),
    });
    assert.equal(one.body.head, 1);
    const batch = await fetchJson(`${base}/relay/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: [
          { graphic: 'Strap', msg: { t: 'play' } },
          { graphic: 'Ticker', stream: 'preview', msg: { t: 'update', data: { f0: 'PVW' } } },
        ],
      }),
    });
    assert.equal(batch.body.head, 3);

    const log = await fetchJson(`${base}/relay/log?after=1`);
    assert.equal(log.body.head, 3);
    assert.deepEqual(log.body.rows.map((r) => r.id), [2, 3]);
    assert.equal(log.body.rows[0].graphic, 'Strap');
    assert.equal(log.body.rows[0].stream, 'program');
    assert.equal(log.body.rows[1].stream, 'preview');
    assert.equal(log.body.rows[1].msg.data.f0, 'PVW');

    const headOnly = await fetchJson(`${base}/relay/head`);
    assert.equal(headOnly.body.head, 3);

    // Every row says when it was sent, and the first row's time is the log's id everywhere.
    const first = (await fetchJson(`${base}/relay/log?after=0`)).body;
    for (const row of first.rows) assert.ok(Number.isInteger(row.at) && row.at >= sentFrom - 1000 && row.at <= Date.now() + 1000, `${kind}: row time ${row.at}`);
    const id = first.rows[0].at;
    assert.deepEqual([first.log, log.body.log, headOnly.body.log, (await fetchJson(`${base}/relay/ping`)).body.log], [id, id, id, id]);

    // Persistence: kill, restart, the log survives (relay-log.jsonl beside the script).
    proc.kill();
    await new Promise((r) => setTimeout(r, 800));
    proc = startRelay(kind, dir, basePort);
    const port2 = await findRelay(dir);
    assert.ok(port2, `${kind}: relay did not come back after restart`);
    const after = await fetchJson(`http://localhost:${port2}/relay/log?after=0`);
    assert.equal(after.body.head, 3);
    assert.deepEqual(after.body.rows.map((r) => r.id), [1, 2, 3]);
    assert.equal(after.body.log, id, 'a restart is the same log');

    // Off for longer than a repair takes, but under two hours: still the same show, and the
    // running relay renews the log's time.
    const file = path.join(dir, 'relay-log.jsonl');
    // A time the relay sets is measured from its start, so a slow machine does not make it look old.
    let startedAt;
    const restartAfter = async (minutes) => {
      proc.kill();
      await new Promise((r) => setTimeout(r, 800));
      utimesSync(file, new Date(), new Date(Date.now() - minutes * 60_000));
      startedAt = Date.now();
      proc = startRelay(kind, dir, basePort);
      const p = await findRelay(dir);
      assert.ok(p, `${kind}: relay did not come back`);
      return `http://localhost:${p}`;
    };
    const same = await restartAfter(110);
    assert.equal((await fetchJson(`${same}/relay/ping`)).body.head, 3);
    await new Promise((r) => setTimeout(r, 1500));
    assert.ok(statSync(file).mtimeMs >= startedAt - 1000, `${kind}: a running relay renews the log's time`);

    // Off for over two hours: a new show, with the old log kept beside it.
    const kept = readFileSync(file, 'utf8');
    const clean = await restartAfter(125);
    const empty = (await fetchJson(`${clean}/relay/log?after=0`)).body;
    assert.deepEqual(empty.rows, []);
    assert.deepEqual([empty.head, empty.log], [0, 0]);
    assert.equal(readFileSync(path.join(dir, 'relay-log.previous.jsonl'), 'utf8'), kept);
    assert.ok(statSync(path.join(dir, 'relay-log.previous.jsonl')).mtimeMs >= startedAt - 1000, `${kind}: the old log can be put back`);
    const again = await fetchJson(`${clean}/relay/send`, { method: 'POST', body: JSON.stringify({ graphic: 'Strap', msg: { t: 'play' } }) });
    assert.equal(again.body.head, 1);
    assert.notEqual((await fetchJson(`${clean}/relay/ping`)).body.log, id);
  } finally {
    proc.kill();
    await new Promise((r) => setTimeout(r, 400));
    try {
      rmSync(beside, { recursive: true, force: true });
      rmSync(dir, { recursive: true, force: true });
    } catch {
      /* a straggling handle on Windows — the temp dir reaper gets it */
    }
  }
}

/** One page running the overlay's real relay block: `applied` is every press it acted on. */
function openPage(base, graphic) {
  const applied = [];
  const timers = new Set();
  let live;
  const following = new Promise((resolve) => (live = resolve));
  const page = {
    applied,
    following,
    close: () => timers.forEach(clearInterval),
    location: new URL(`${base}/graphic.html`),
    URLSearchParams,
    clearTimeout,
    document: { documentElement: { style: {} } },
    localStorage: { getItem: () => null, setItem: () => {} },
    fetch: (url) => fetch(base + url),
    setTimeout: (fn, ms) => { const t = setTimeout(fn, ms); timers.add(t); return t; },
    setInterval: (fn, ms) => { const t = setInterval(fn, ms); timers.add(t); live(); return t; },
    play: () => applied.push('play'),
    stop: () => applied.push('stop'),
    update: (json) => applied.push(JSON.parse(json).f0),
  };
  page.window = page;
  vm.runInNewContext(localReceiverJs(graphic), page);
  return page;
}

/** Every press reaches every open page once and in the relay's order, whatever the log holds. */
async function runPresses(kind, basePort, olderIds) {
  const dir = mkdtempSync(path.join(tmpdir(), `noacg-relay-press-${kind}-`));
  copyFileSync(path.join(relayDir, `relay.${kind}`), path.join(dir, `relay.${kind}`));
  writeFileSync(path.join(dir, 'relay-log.jsonl'), olderIds.map((id) => JSON.stringify({ id, graphic: 'Older', stream: 'program', msg: { t: 'play' } }) + '\n').join(''));
  const proc = startRelay(kind, dir, basePort);
  const pages = [];
  try {
    const port = await findRelay(dir);
    assert.ok(port, `${kind}: relay did not answer /relay/ping`);
    const base = `http://localhost:${port}`;
    const read = async (after) => (await fetchJson(`${base}/relay/log?after=${after}`)).body;

    // Reads into the older rows: the same rows, at most 500, as a scan of the whole log gives.
    const head = Math.max(...olderIds);
    for (const after of [0, 1, 499, 700, head - 1, head, head + 5]) {
      const got = await read(after);
      assert.deepEqual(got.rows.map((r) => r.id), olderIds.filter((id) => id > after).slice(0, 500), `${kind}: rows after ${after}`);
      assert.equal(got.head, head);
    }

    for (let i = 0; i < 8; i++) pages.push(openPage(base, 'Strap'));
    await Promise.all(pages.map((p) => p.following));

    // Two operators press at once, each as fast as the relay answers, with batches and another
    // graphic's presses in between.
    const send = (items) => fetch(`${base}/relay/send`, { method: 'POST', body: JSON.stringify({ items }) }).then((r) => assert.equal(r.status, 200));
    const update = (value) => ({ graphic: 'Strap', msg: { t: 'update', data: { f0: value } } });
    const operator = async (name) => {
      for (let i = 0; i < 60; i++) {
        await send(i % 3 === 0 ? [update(`${name}${i}`), { graphic: 'Strap', msg: { t: 'play' } }] : i % 3 === 1 ? [{ graphic: 'Strap', msg: { t: 'stop' } }] : [{ graphic: 'Other', msg: { t: 'play' } }, update(`${name}${i}`)]);
      }
    };
    await Promise.all([operator('a'), operator('b')]);

    const { rows } = await read(head);
    assert.equal(rows.length, 200);
    const pressed = rows.filter((r) => r.graphic === 'Strap').map((r) => (r.msg.t === 'update' ? r.msg.data.f0 : r.msg.t));
    for (const name of ['a', 'b']) {
      const own = pressed.filter((p) => p.startsWith(name));
      assert.deepEqual(own, Array.from({ length: 60 }, (_, i) => i).filter((i) => i % 3 !== 1).map((i) => `${name}${i}`));
    }
    const until = Date.now() + 10000;
    while (Date.now() < until && pages.some((p) => p.applied.length < pressed.length)) await new Promise((r) => setTimeout(r, 50));
    await new Promise((r) => setTimeout(r, 500)); // several more reads, so a doubled press would show
    for (const p of pages) assert.deepEqual(p.applied, pressed);
  } finally {
    pages.forEach((p) => p.close());
    proc.kill();
    await new Promise((r) => setTimeout(r, 400));
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      /* a straggling handle on Windows, as above */
    }
  }
}

/** The launcher's window and a second start. The window lists each graphic's address and says so
 *  when a saved source's port is not the one it got. Starting the same folder again finds the relay
 *  already running and ends, wherever that relay is; another folder gets a port of its own. */
async function runStarts(kind, basePort) {
  const dirs = [];
  const procs = [];
  const pack = () => {
    const dir = mkdtempSync(path.join(tmpdir(), `noacg-relay-starts-${kind}-`));
    dirs.push(dir);
    copyFileSync(path.join(relayDir, `relay.${kind}`), path.join(dir, `relay.${kind}`));
    writeFileSync(path.join(dir, 'payload.json'), JSON.stringify({ v: 1, graphics: [{ source: 'strap/strap.html?stream=program' }, { source: 'clock/clock.html', fallback: true }] }));
    return dir;
  };
  const start = (dir) => {
    const proc = startRelay(kind, dir, basePort, ['ignore', 'pipe', 'ignore']);
    procs.push(proc);
    const run = { proc, said: '', ended: new Promise((resolve) => proc.on('exit', resolve)) };
    proc.stdout.on('data', (d) => (run.said += d));
    return run;
  };
  const says = async (run, text) => {
    const until = Date.now() + 20000;
    while (Date.now() < until && !run.said.includes(text)) await new Promise((r) => setTimeout(r, 50));
    assert.ok(run.said.includes(text), `${kind}: "${text}" in: ${run.said}`);
  };
  const runsAlready = async (dir, port) => {
    const again = start(dir);
    assert.equal(await again.ended, 0);
    await says(again, `already running at http://localhost:${port}/`);
  };
  // Another program on the usual port.
  // Its answer never ends, as a camera stream's does not.
  // It holds both loopback addresses: PowerShell on Linux takes only the first that localhost names.
  const endless = (_, res) => { res.writeHead(200); const t = setInterval(() => res.write('.'), 200); res.on('close', () => clearInterval(t)); };
  const taken = [http.createServer(endless), http.createServer(endless)];
  const listening = (server, host) => new Promise((resolve, reject) => server.once('error', reject).listen(basePort, host, resolve));
  await listening(taken[0], '127.0.0.1');
  await listening(taken[1], '::1').catch((e) => assert.match(e.code, /EAFNOSUPPORT|EADDRNOTAVAIL/)); // a machine without IPv6
  try {
    const show = pack();
    const first = start(show);
    const port = basePort + 1;
    await says(first, `http://localhost:${port}/clock/clock.html`);
    assert.match(first.said, /clock\.html {2}\(OBS scene fallback/);
    assert.deepEqual(first.said.match(/http:\S+\.html\S*/g), [`http://localhost:${port}/strap/strap.html?stream=program`, `http://localhost:${port}/clock/clock.html`]);
    assert.match(first.said, new RegExp(`on port ${port}, not ${basePort}`));
    await runsAlready(show, port);

    // After the computer slept, the log looks old: it still belongs to the running relay, which is
    // found even when its port file is gone.
    const log = path.join(show, 'relay-log.jsonl');
    writeFileSync(log, '{"id":1,"graphic":"g","stream":"program","msg":{"t":"play"}}\n');
    utimesSync(log, new Date(), new Date(Date.now() - 3 * 3600_000));
    rmSync(path.join(show, 'relay-port.txt'));
    await runsAlready(show, port);
    assert.ok(existsSync(log), `${kind}: a second start leaves the running show's log`);
    writeFileSync(path.join(show, 'relay-port.txt'), String(port));

    // The usual port is free again: the running relay is still found, one port further on.
    await Promise.all(taken.map((server) => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); })));
    await runsAlready(show, port);

    // Another package is not the same one, and its first start on the usual port says nothing more.
    const other = start(pack());
    await says(other, `http://localhost:${basePort}/clock/clock.html`);
    assert.ok(!other.said.includes('NOTE'), other.said);

    // A relay that was closed is not running, whatever port it left behind.
    first.proc.kill();
    other.proc.kill();
    await Promise.all([first.ended, other.ended]);
    const back = start(show);
    await says(back, `http://localhost:${basePort}/clock/clock.html`);
    assert.match(back.said, new RegExp(`on port ${basePort}, not ${port}`));
  } finally {
    taken.forEach((server) => server.close());
    procs.forEach((proc) => proc.kill());
    await new Promise((r) => setTimeout(r, 400));
    try {
      dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true }));
    } catch {
      /* a straggling handle on Windows, as above */
    }
  }
}

const upTo = (n) => Array.from({ length: n }, (_, i) => i + 1);
// What two relays on one folder leave behind: ids that repeat and step back.
const twoWriters = [...upTo(600), ...upTo(620).slice(590), 621];

test('relay.ps1 answers the v1 protocol (Windows PowerShell)', { skip: !powershell && 'no powershell on PATH' }, async () => {
  assert.ok(existsSync(path.join(relayDir, 'relay.ps1')));
  await runConformance('ps1', 18787);
});

test('relay.py answers the v1 protocol (python3)', { skip: !python && 'no python on PATH' }, async () => {
  assert.ok(existsSync(path.join(relayDir, 'relay.py')));
  await runConformance('py', 18887);
});

test('relay.ps1 gives every open page each press once, in order', { skip: !powershell && 'no powershell on PATH' }, async () => {
  await runPresses('ps1', 18797, upTo(1200));
  await runPresses('ps1', 18807, twoWriters);
});

test('relay.py gives every open page each press once, in order', { skip: !python && 'no python on PATH' }, async () => {
  await runPresses('py', 18897, upTo(1200));
  await runPresses('py', 18907, twoWriters);
});

test('relay.ps1 lists the addresses, and a second start opens the relay already running', { skip: !powershell && 'no powershell on PATH' }, () => runStarts('ps1', 18817));

test('relay.py lists the addresses, and a second start opens the relay already running', { skip: !python && 'no python on PATH' }, () => runStarts('py', 18917));

// Hours of presses take PowerShell seconds to read, and it answers nothing meanwhile.
for (const [kind, runs, port] of [['ps1', powershell, 18837], ['py', python, 18937]]) {
  test(`relay.${kind} is found by a second start while it still reads a long log`, { skip: !runs && `nothing here runs relay.${kind}` }, async () => {
    const dir = mkdtempSync(path.join(tmpdir(), `noacg-relay-long-log-${kind}-`));
    copyFileSync(path.join(relayDir, `relay.${kind}`), path.join(dir, `relay.${kind}`));
    writeFileSync(path.join(dir, 'relay-log.jsonl'), upTo(60000).map((id) => `{"id":${id},"at":${id},"graphic":"g","stream":"program","msg":{"t":"play"}}\n`).join(''));
    const first = startRelay(kind, dir, port, 'ignore');
    let again;
    try {
      const until = Date.now() + 20000;
      while (Date.now() < until && !existsSync(path.join(dir, 'relay-port.txt'))) await new Promise((r) => setTimeout(r, 20));
      again = startRelay(kind, dir, port, 'ignore');
      assert.equal(await Promise.race([new Promise((resolve) => again.on('exit', resolve)), new Promise((r) => setTimeout(r, 40000, 'a second relay'))]), 0);
      assert.equal((await fetchJson(`http://localhost:${port}/relay/ping`)).body.head, 60000);
      assert.equal(readFileSync(path.join(dir, 'relay-port.txt'), 'utf8'), String(port));
    } finally {
      first.kill();
      again?.kill();
      await new Promise((r) => setTimeout(r, 400));
      rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    }
  });
}

test('relay.py answers a second start while the browser is still opening', { skip: (!python || process.platform === 'win32') && 'needs python and a POSIX shell' }, async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'noacg-relay-slow-browser-'));
  copyFileSync(path.join(relayDir, 'relay.py'), path.join(dir, 'relay.py'));
  writeFileSync(path.join(dir, 'controlpanel.html'), 'panel');
  const slow = path.join(dir, 'slow-browser');
  writeFileSync(slow, '#!/bin/sh\necho "$1" >> "$(dirname "$0")/opened"\nsleep 6\n', { mode: 0o755 });
  const env = { ...process.env, BROWSER: `${slow} %s` };
  const first = startRelay('py', dir, 18927, 'ignore', env);
  const again = await new Promise((resolve) => setTimeout(resolve, 700)).then(() => startRelay('py', dir, 18927, 'ignore', env));
  try {
    assert.equal(await new Promise((resolve) => again.on('exit', resolve)), 0);
    assert.deepEqual(readFileSync(path.join(dir, 'opened'), 'utf8').trim().split('\n'), Array(2).fill('http://localhost:18927/controlpanel.html'));
  } finally {
    first.kill();
    again.kill();
    rmSync(dir, { recursive: true, force: true });
  }
});
