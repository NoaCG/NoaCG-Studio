// The download for dictation: whole, checked, and going on where it was.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { SpeechParts } from '../src/speech-parts.mjs';

const sum = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** A small engine and model, an address that serves them, and what it was asked for. `serve` takes a request over. */
async function made(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'creator-speech-'));
  const files = { 'weights.onnx': randomBytes(300_000), 'tokens.txt': Buffer.from('a b c') };
  const packed = Object.fromEntries(Object.entries(files).map(([name, bytes]) => [`/${name}.gz`, gzipSync(bytes)]));
  const program = path.join(root, 'package');
  fs.mkdirSync(program);
  const parts = { 'engine.node': Buffer.from('engine'), 'lib.dll': Buffer.from('lib') };
  for (const [name, bytes] of Object.entries({ ...parts, 'README.md': Buffer.from('read me') })) fs.writeFileSync(path.join(program, name), bytes);
  execFileSync('tar', ['-czf', 'engine.tgz', 'package'], { cwd: root });
  packed['/engine.tgz'] = fs.readFileSync(path.join(root, 'engine.tgz'));
  const asked = [];
  const it = { serve: null };
  const server = http.createServer((request, answer) => {
    asked.push([request.url, request.headers.range ?? null]);
    const bytes = packed[request.url];
    if (it.serve?.(request, answer, bytes)) return;
    const from = Number(/^bytes=(\d+)-$/.exec(request.headers.range ?? '')?.[1] ?? 0);
    answer.writeHead(from ? 206 : 200).end(bytes.subarray(from));
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  const at = `http://127.0.0.1:${server.address().port}/`;
  t.after(() => { server.closeAllConnections(); server.close(); fs.rmSync(root, { recursive: true, force: true }); });
  const list = {
    version: 'one',
    model: { from: at, files: Object.entries(files).map(([name, bytes]) => ({ name, bytes: bytes.length, packed: packed[`/${name}.gz`].length, sum: sum(packed[`/${name}.gz`]) })) },
    engine: { here: { url: `${at}engine.tgz`, packed: packed['/engine.tgz'].length, sum: sum(packed['/engine.tgz']), bytes: 9, files: Object.fromEntries(Object.entries(parts).map(([name, bytes]) => [name, sum(bytes)])) } },
  };
  const folder = path.join(root, 'speech');
  /** Until so much of the weights is on the disk: what is only in memory goes with its connection. */
  it.onDisk = async (bytes) => {
    const part = path.join(folder, 'one.new', 'model', 'weights.onnx.part');
    for (const end = Date.now() + 10_000; (fs.statSync(part, { throwIfNoEntry: false })?.size ?? 0) < bytes;) {
      assert.ok(Date.now() < end, `${bytes} bytes never came to the disk`);
      await new Promise((resolve) => { setTimeout(resolve, 5); });
    }
  };
  // The silence is long enough for a slow disk to take what came before it.
  return Object.assign(it, { root, folder, files, packed, asked, list, make: (more) => new SpeechParts({ folder, list, platform: 'here', free: () => 1e12, stall: 1500, pause: 1, ...more }) });
}

test('everything comes once, is checked and gets its name at the end', async (t) => {
  const { make, folder, files, asked } = await made(t);
  const parts = make();
  assert.deepEqual([parts.can, parts.has, make({ platform: 'elsewhere' }).can], [true, false, false]);
  fs.mkdirSync(path.join(folder, 'older'), { recursive: true });
  const told = [];
  const first = parts.get((done) => { told.push(done); assert.equal(parts.has, false); });
  assert.equal(parts.get(), first);
  await first;
  assert.deepEqual(fs.readdirSync(folder), ['one']);
  assert.deepEqual(fs.readFileSync(path.join(parts.model, 'weights.onnx')), files['weights.onnx']);
  assert.deepEqual(fs.readdirSync(parts.model).sort(), ['tokens.txt', 'weights.onnx']);
  // Only what the engine needs.
  assert.deepEqual(fs.readdirSync(parts.engine).sort(), ['engine.node', 'lib.dll']);
  assert.deepEqual([told.at(-1), told.toSorted((a, b) => a - b)], [parts.size, told]);
  await parts.checkEngine();
  await parts.get();
  assert.equal(asked.length, 3);
  await parts.remove();
  assert.equal(fs.existsSync(folder), false);
});

test('a lost connection, a silent one and a press on Stop lose nothing that came', async (t) => {
  const it = await made(t);
  const half = 100_000;
  let times = 0;
  it.serve = ({ url, headers }, answer, bytes) => {
    if (url !== '/weights.onnx.gz' || times > 1) return false;
    times += 1;
    const from = Number(/\d+/.exec(headers.range ?? '0')[0]);
    answer.writeHead(from ? 206 : 200, { 'content-length': bytes.length - from });
    // Once it breaks off, once nothing more comes.
    answer.write(bytes.subarray(from, from + half));
    if (times === 1) it.onDisk(half).then(() => answer.destroy());
    return true;
  };
  await it.make().get();
  assert.deepEqual(it.asked.filter(([url]) => url === '/weights.onnx.gz').map(([, range]) => range), [null, `bytes=${half}-`, `bytes=${2 * half}-`]);

  await it.make().remove();
  times = 0;
  it.serve = (_request, answer, bytes) => { answer.writeHead(200); answer.write(bytes.subarray(0, half)); return true; };
  const parts = it.make({ stall: 10_000 });
  const stopped = assert.rejects(parts.get(), { name: 'AbortError' });
  await it.onDisk(half);
  parts.stop();
  await stopped;
  assert.deepEqual([parts.has, parts.getting], [false, false]);
  it.serve = null;
  it.asked.length = 0;
  await it.make().get();
  assert.deepEqual(it.asked[0], ['/weights.onnx.gz', `bytes=${half}-`]);
});

test('an address that knows no parts of files sends the whole one again', async (t) => {
  const it = await made(t);
  let first = true;
  it.serve = (_request, answer, bytes) => {
    answer.writeHead(200);
    if (first) { first = false; answer.write(bytes.subarray(0, 1000), () => setTimeout(() => answer.destroy(), 50)); } else answer.end(bytes);
    return true;
  };
  const parts = it.make();
  await parts.get();
  assert.deepEqual(fs.readFileSync(path.join(parts.model, 'weights.onnx')), it.files['weights.onnx']);
});

test('without a connection it ends in plain words', async (t) => {
  const it = await made(t);
  it.serve = (_request, answer) => { answer.writeHead(503).end(); return true; };
  await assert.rejects(it.make().get(), /Check your internet connection and press the microphone again/);
  assert.equal(it.asked.length, 4);
});

test('a page that comes in place of the file ends it soon, and does no harm', async (t) => {
  for (const [status, page, headers] of [[200, 'Sign in to the network of the hotel'], [206, ''], [200, 'Sign in', { 'content-length': 7 }]]) {
    const it = await made(t);
    it.serve = (_request, answer) => { answer.writeHead(status, headers).end(page); return true; };
    const parts = it.make();
    await assert.rejects(parts.get(), /The download stopped/);
    assert.ok(it.asked.length < 7, String(it.asked.length));
    it.serve = null;
    await parts.get();
    await parts.checkEngine();
  }
});

test('such a page does not take away what came already', async (t) => {
  const it = await made(t);
  it.serve = (_request, answer, bytes) => { answer.writeHead(200); answer.write(bytes.subarray(0, 100_000)); return true; };
  const parts = it.make({ stall: 10_000 });
  const stopped = assert.rejects(parts.get(), { name: 'AbortError' });
  await it.onDisk(100_000);
  parts.stop();
  await stopped;
  it.serve = (_request, answer) => { answer.writeHead(200, { 'content-length': 7 }).end('Sign in'); return true; };
  await assert.rejects(parts.get(), /The download stopped/);
  it.serve = null;
  it.asked.length = 0;
  await parts.get();
  assert.deepEqual(it.asked[0], ['/weights.onnx.gz', 'bytes=100000-']);
});

test('a file that is not the one is never opened, and too much of it neither', async (t) => {
  const it = await made(t);
  const parts = it.make();
  it.serve = ({ url }, answer, bytes) => { if (url === '/engine.tgz') answer.end(Buffer.alloc(bytes.length)); return url === '/engine.tgz'; };
  await assert.rejects(parts.get(), /not the one Creator was tested with/);
  assert.equal(parts.has, false);
  assert.deepEqual(fs.readdirSync(path.join(it.folder, 'one.new')), ['model']);
  it.serve = ({ url }, answer, bytes) => { if (url === '/engine.tgz') answer.end(Buffer.concat([bytes, bytes])); return url === '/engine.tgz'; };
  await assert.rejects(parts.get(), /The download stopped/);
  assert.equal(parts.has, false);
});

test('too little room is told before anything comes', async (t) => {
  const it = await made(t);
  await assert.rejects(it.make({ free: () => 1000 }).get(), /needs 0\.2 GB on the disk, and 0\.0 GB is free/);
  assert.deepEqual(it.asked, []);
});

test('an engine that was changed, or has company, is not started', async (t) => {
  const it = await made(t);
  for (const change of [(engine) => fs.appendFileSync(path.join(engine, 'lib.dll'), '!'), (engine) => fs.writeFileSync(path.join(engine, 'version.dll'), ''), (engine) => fs.rmSync(path.join(engine, 'lib.dll'))]) {
    const parts = it.make();
    await parts.get();
    change(parts.engine);
    await assert.rejects(parts.checkEngine(), /was not started/);
    assert.equal(parts.has, false);
    // The model is large, and stays.
    it.asked.length = 0;
    await parts.get();
    assert.deepEqual(it.asked, [['/engine.tgz', null]]);
    await parts.checkEngine();
  }
});
