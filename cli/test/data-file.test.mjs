// A production's data file (docs/work-specs/file-and-excel-sources AC-7): the Bridge reads only what
// was chosen on this computer, and never says where it is.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rename, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createDataFiles } from '../dist/playout/dataFile.js';
import { createBridgeServer } from '../dist/playout/server.js';

const ref = { production: 'show-1', source: 'src-1' };
const copy = { production: 'show-2', source: 'src-1' };

async function folder(t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'noacg-secret-folder-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function setup(t, options = {}) {
  const dir = await folder(t);
  const store = path.join(dir, 'config', 'data-files.json');
  const next = { path: undefined };
  const files = createDataFiles({ file: store, picker: async () => next.path, ...options });
  const make = async (name, text) => {
    const file = path.join(dir, name);
    await writeFile(file, text);
    return file;
  };
  return { dir, store, next, files, make };
}

const text = (bytes) => Buffer.from(bytes, 'base64').toString('utf8');

test('a chosen file is read, sends no bytes while unchanged, and is found again after a restart', async (t) => {
  const { store, next, files, make } = await setup(t);
  next.path = await make('Scores.csv', 'a,b\n1,2');
  const { file } = await files.choose(ref, {});
  assert.deepEqual([file.name, file.size], ['Scores.csv', 7]);

  const first = await files.read(ref);
  assert.equal(text(first.bytes), 'a,b\n1,2');
  const again = await createDataFiles({ file: store }).read(ref, first.file);
  assert.deepEqual(again, { file: first.file });

  await writeFile(next.path, 'a,b\n3,4');
  await utimes(next.path, new Date(), new Date(Date.now() + 5000));
  assert.equal(text((await files.read(ref, first.file)).bytes), 'a,b\n3,4');
});

test('an id nobody chose for, another kind, a large file and a missing one are refused without the path', async (t) => {
  const { dir, next, files, make } = await setup(t);
  const code = async (answer) => {
    const said = await answer;
    assert.ok(!JSON.stringify(said).includes(path.basename(dir)), 'the folder is never named');
    return said.problem?.code;
  };
  assert.equal(await code(files.read(ref)), 'not-chosen');
  next.path = await make('token.pem', 'secret');
  assert.equal(await code(files.choose(ref, {})), 'kind');
  assert.equal(await code(files.read(ref)), 'not-chosen');
  next.path = await make('big.csv', 'x'.repeat(1_000_001));
  assert.equal(await code(files.choose(ref, {})), 'too-large');
  next.path = await make('ok.csv', 'x');
  assert.equal(await code(files.choose(ref, {})), undefined);
  await writeFile(next.path, 'x'.repeat(1_000_001));
  assert.equal(await code(files.read(ref)), 'too-large');
  await rm(next.path);
  assert.equal(await code(files.read(ref)), 'missing');
});

test('a copied production has its own choice, and forgetting one leaves the other', async (t) => {
  const { store, next, files, make } = await setup(t);
  next.path = await make('one.csv', 'one');
  await files.choose(ref, {});
  next.path = await make('two.csv', 'two');
  await files.choose(copy, {});
  assert.equal(text((await files.read(ref)).bytes), 'one');
  assert.equal(text((await files.read(copy)).bytes), 'two');
  await files.forget(copy);
  assert.equal((await files.read(copy)).problem.code, 'not-chosen');
  assert.equal(text((await files.read(ref)).bytes), 'one');
  assert.ok(!(await readFile(store, 'utf8')).includes('two.csv'));
});

test('closing the window or picking a file of another name keeps the earlier choice', async (t) => {
  const { next, files, make } = await setup(t);
  next.path = await make('one.csv', 'one');
  await files.choose(ref, {});
  next.path = undefined;
  assert.deepEqual(await files.choose(ref, {}), { cancelled: true });
  next.path = await make('two.csv', 'two');
  assert.equal((await files.choose(ref, { name: 'one.csv' })).problem.code, 'other-name');
  assert.equal(text((await files.read(ref)).bytes), 'one');
});

test('one window at a time, offering only known kinds, and closed when the page or the Bridge goes', async (t) => {
  const seen = [];
  const { files } = await setup(t, {
    picker: (kinds, signal) => {
      seen.push([...kinds]);
      return new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }));
    },
  });
  const page = new AbortController();
  const open = files.choose(ref, { kinds: ['csv', 'exe', 'txt'] }, page.signal);
  assert.equal((await files.choose(copy, {})).problem.code, 'busy');
  page.abort();
  assert.deepEqual(await open, { cancelled: true });
  const stopped = files.choose(ref, { kinds: ['exe'] });
  files.close();
  assert.deepEqual(await stopped, { cancelled: true });
  assert.deepEqual(seen, [['csv', 'txt'], ['xlsx', 'csv', 'tsv', 'txt', 'json']]);
});

test('a share that never answers takes one place, and files elsewhere are read on', async (t) => {
  const stamp = { name: 'x.csv', size: 0, modified: 0 };
  const picked = {};
  const release = [];
  let started = 0;
  const { files } = await setup(t, {
    readMs: 40,
    diskOf: (file) => path.basename(path.dirname(file)),
    picker: async () => picked.path,
    open: (file) => {
      if (!picked.dead || !file.includes('dead')) return Promise.resolve({ stamp });
      started += 1;
      return new Promise((resolve) => release.push(() => resolve({ stamp })));
    },
  });
  for (const [source, dir] of [['gone', 'dead'], ['gone too', 'dead'], ['here', 'local']]) {
    picked.path = path.resolve(dir, 'x.csv');
    assert.ok((await files.choose({ production: 'p', source }, {})).file);
  }
  picked.dead = true;
  const read = async (source) => (await files.read({ production: 'p', source })).problem?.code;
  for (let poll = 0; poll < 3; poll += 1) {
    assert.deepEqual(await Promise.all([read('gone'), read('gone too'), read('here')]), ['slow', 'slow', undefined]);
  }
  assert.equal(started, 1);
  assert.equal(files.waiting(), true);
  picked.dead = false;
  release[0]();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(files.waiting(), false);
  assert.equal(await read('gone'), undefined);
});

test('a file window that cannot open says so', async (t) => {
  const { files } = await setup(t, { picker: async () => { throw new Error('secret'); } });
  const { problem } = await files.choose(ref, {});
  assert.equal(problem.code, 'no-window');
  assert.ok(!problem.detail.includes('secret'));
});

test('a list of choices that cannot be read is an answer, and is never written over', async (t) => {
  const { dir, next, make } = await setup(t);
  const files = createDataFiles({ file: dir, picker: async () => next.path });
  next.path = await make('one.csv', 'one');
  assert.equal((await files.choose(ref, {})).problem.code, 'unreadable');
  assert.equal((await files.read(ref)).problem.code, 'unreadable');
});

test('a file saved by writing another and renaming it is followed', async (t) => {
  const { dir, next, files, make } = await setup(t);
  next.path = await make('one.csv', 'one');
  const { file } = await files.choose(ref, {});
  await rename(await make('one.tmp', 'three'), path.join(dir, 'one.csv'));
  assert.equal(text((await files.read(ref, file)).bytes), 'three');
});

test('over HTTP: token and origin are wanted, a path is refused, and the log never names the folder', async (t) => {
  const { dir, next, files, make } = await setup(t);
  const lines = [];
  const serve = async (extra) => {
    const server = createBridgeServer({ token: 'secret-token', origins: ['https://noacg.studio'], adapters: [], version: '0', audio: async () => null, midi: null, ...extra }, (line) => lines.push(line));
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => server.close());
    const base = `http://127.0.0.1:${server.address().port}`;
    return {
      health: async () => (await (await fetch(`${base}/health`)).json()).features,
      post: (route, body, headers = {}) => fetch(base + route, {
        method: 'POST', body: JSON.stringify(body),
        headers: { Origin: 'https://noacg.studio', Authorization: 'Bearer secret-token', 'Content-Type': 'application/json', ...headers },
      }),
    };
  };
  const bridge = await serve({ dataFiles: files });
  assert.ok((await bridge.health()).includes('data-file'));
  next.path = await make('Tulokset ä.csv', 'ä');

  for (const route of ['/data-file/choose', '/data-file/read', '/data-file/forget']) {
    assert.equal((await bridge.post(route, ref, { Authorization: 'Bearer nope' })).status, 401);
    assert.equal((await bridge.post(route, ref, { Origin: 'https://elsewhere.example' })).status, 403);
    assert.equal((await bridge.post(route, { source: 'src-1' })).status, 400);
    assert.equal((await bridge.post(route, { ...ref, path: next.path })).status, 400);
  }
  const chosen = await (await bridge.post('/data-file/choose', ref)).json();
  assert.equal(chosen.file.name, 'Tulokset ä.csv');
  const read = await (await bridge.post('/data-file/read', ref)).json();
  assert.equal(text(read.bytes), 'ä');
  assert.equal((await (await bridge.post('/data-file/read', { ...ref, ...read.file })).json()).bytes, undefined);
  assert.equal((await (await bridge.post('/data-file/forget', ref)).json()).ok, true);
  assert.equal((await (await bridge.post('/data-file/read', ref)).json()).problem.code, 'not-chosen');
  assert.ok(!(JSON.stringify([chosen, read]) + lines.join('\n')).includes(path.basename(dir)));

  const without = await serve({});
  assert.ok(!(await without.health()).includes('data-file'));
  assert.equal((await without.post('/data-file/read', ref)).status, 400);
});

test('over HTTP: a page that leaves closes the file window', async (t) => {
  let closed;
  const gone = new Promise((resolve) => { closed = resolve; });
  let opened;
  const shown = new Promise((resolve) => { opened = resolve; });
  const { files } = await setup(t, {
    picker: (_kinds, signal) => {
      opened();
      return new Promise((resolve) => signal.addEventListener('abort', () => { closed(); resolve(undefined); }, { once: true }));
    },
  });
  const server = createBridgeServer({ token: 'secret-token', origins: [], adapters: [], version: '0', audio: async () => null, midi: null, dataFiles: files }, () => {});
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const page = new AbortController();
  const asking = fetch(`http://127.0.0.1:${server.address().port}/data-file/choose`, { method: 'POST', signal: page.signal, headers: { Authorization: 'Bearer secret-token' }, body: JSON.stringify(ref) });
  await shown;
  page.abort();
  await assert.rejects(asking);
  await gone;
});
