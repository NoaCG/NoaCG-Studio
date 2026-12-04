// The Bridge copying a server file to a CasparCG-safe name beside it (issue #2798,
// src/playout/mediaCopy.ts): a copy, never a rename; refused when the name is taken (any extension,
// any letter case), the folder is not linked, or the folder leads out of the share; progress while
// a large file copies; and through the Bridge, the server listing the new name once it is done.
// Against a fake share (a temporary folder) and a fake CasparCG that lists what is in it.
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { casparcgAdapter } from '../dist/playout/adapters/casparcg.js';
import { resolveMediaFile } from '../dist/playout/audio/mediaFiles.js';
import { copyMediaFile, MediaCopies, MediaCopyError, PART_SUFFIX, partName, safeCopyName } from '../dist/playout/mediaCopy.js';
import { createBridgeServer } from '../dist/playout/server.js';
import { fileServerMemory } from '../dist/playout/servers.js';
import { fakeCaspar } from './_fakeCaspar.mjs';

const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'noacg-copy-')));
test.after(() => fs.rm(base, { recursive: true, force: true }));

async function share(name, files) {
  const root = path.join(base, name);
  await fs.mkdir(root, { recursive: true });
  for (const [rel, content] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(root, rel)), { recursive: true });
    await fs.writeFile(path.join(root, rel), content);
  }
  return root;
}

const code = (c) => (e) => e instanceof MediaCopyError && e.code === c;

test('a copy lands beside the file under the safe name with its own extension, and the original stays', async () => {
  const root = await share('happy', { 'Kväll/mål replay.mov': 'abcdefghij' });
  const source = await resolveMediaFile(root, 'KVÄLL/MÅL REPLAY', 10);
  const target = await copyMediaFile(root, source, 'mal_replay');
  assert.equal(target, path.join(root, 'Kväll', 'mal_replay.mov'));
  assert.equal(await fs.readFile(target, 'utf8'), 'abcdefghij');
  assert.equal(await fs.readFile(source.file, 'utf8'), 'abcdefghij', 'the original is untouched');
  assert.deepEqual((await fs.readdir(path.join(root, 'Kväll'))).sort(), ['mal_replay.mov', 'mål replay.mov'], 'no part file is left');
});

test('a taken name is refused, whatever its extension or letter case, and nothing is written', async () => {
  const root = await share('exists', { 'mål.mov': '1234', 'MAL.wav': 'other', 'GOAL': 'bare' });
  const source = await resolveMediaFile(root, 'MÅL', 4);
  await assert.rejects(copyMediaFile(root, source, 'mal'), code('exists'), 'CasparCG would list MAL.wav and mal.mov as one name');
  await assert.rejects(copyMediaFile(root, source, 'goal'), code('exists'));
  assert.equal((await fs.readdir(root)).length, 3);
});

test('a name that is not one plain file name is refused', async () => {
  const root = await share('unsafe', { 'a b.mov': '1' });
  const source = await resolveMediaFile(root, 'A B');
  for (const to of ['../escape', 'x/y', 'x\\y', 'a b', 'ä', 'con', 'Nul', 'com1', 'end.', '.hidden', '', 'a..b']) {
    assert.equal(safeCopyName(to), false, to);
    await assert.rejects(copyMediaFile(root, source, to), code('unsafe-name'), to);
  }
  for (const to of ['a_b', 'MAL_REPLAY_2', 'clip-1', 'v1.2', 'console']) assert.equal(safeCopyName(to), true, to);
  assert.deepEqual(await fs.readdir(root), ['a b.mov']);
});

test('a folder inside the share whose name starts with two dots is inside', async () => {
  const root = await share('dots', { '..archive/a b.mov': 'old' });
  const source = await resolveMediaFile(root, '..archive/A B');
  await copyMediaFile(root, source, 'a_b');
  assert.deepEqual((await fs.readdir(path.join(root, '..archive'))).sort(), ['a b.mov', 'a_b.mov']);
});

test('a folder that leads out of the share is refused', async () => {
  const outside = await share('elsewhere', { 'a b.mov': 'secret' });
  const root = await share('linkedout', {});
  await fs.symlink(outside, path.join(root, 'Away'));
  // Found by hand, as a resolve could be in a folder a link turned into somewhere else.
  const source = { file: path.join(root, 'Away', 'a b.mov'), bytes: 6, mtimeMs: (await fs.stat(path.join(outside, 'a b.mov'))).mtimeMs };
  await assert.rejects(copyMediaFile(root, source, 'a_b'), code('outside'));
  assert.deepEqual(await fs.readdir(outside), ['a b.mov']);
});

test('a large file reports its progress as it copies, ending at 1', async () => {
  const big = Buffer.alloc(5 * 1024 * 1024, 7);
  const root = await share('large', { 'big clip.mov': big });
  const source = await resolveMediaFile(root, 'BIG CLIP', big.length);
  const seen = [];
  const target = await copyMediaFile(root, source, 'big_clip', { chunk: 256 * 1024, onProgress: (f) => seen.push(f) });
  assert.ok(seen.length >= 10, `progress was reported ${seen.length} times`);
  assert.ok(seen.every((f, i) => i === 0 || f >= seen[i - 1]), 'it only moves forward');
  assert.ok(seen.some((f) => f > 0 && f < 1), 'with steps between');
  assert.equal(seen.at(-1), 1);
  assert.equal((await fs.stat(target)).size, big.length);
});

test('a source that changes while copied leaves nothing behind', async () => {
  const root = await share('changing', { 'a b.mov': 'x'.repeat(1024 * 1024) });
  const source = await resolveMediaFile(root, 'A B');
  let touched = false;
  await assert.rejects(copyMediaFile(root, source, 'a_b', {
    chunk: 64 * 1024,
    onProgress: () => {
      if (!touched) { touched = true; void fs.utimes(source.file, new Date(), new Date(2001, 1, 1)); }
    },
  }), code('changed'));
  assert.deepEqual(await fs.readdir(root), ['a b.mov']);
});

test('a part left by an interrupted copy is written over, and never blocks the name', async () => {
  const root = await share('leftover', { 'a b.mov': 'whole', [partName('a_b')]: 'half' });
  const source = await resolveMediaFile(root, 'A B');
  await copyMediaFile(root, source, 'a_b');
  assert.deepEqual((await fs.readdir(root)).sort(), ['a b.mov', 'a_b.mov']);
  assert.equal(await fs.readFile(path.join(root, 'a_b.mov'), 'utf8'), 'whole');
});

test('two copies to one name: the second is refused, the first is kept', async () => {
  const root = await share('twice', { 'a b.mov': 'first' });
  const copies = new MediaCopies();
  const plan = async () => ({ folder: root, source: await resolveMediaFile(root, 'A B'), to: 'a_b' });
  const deps = { listed: async () => 'A_B', listWaitMs: 0 };
  const one = copies.start(plan, deps);
  const two = copies.start(plan, deps);
  await copies.idle();
  assert.equal(copies.get(one.id).state, 'done');
  assert.equal(copies.get(two.id).state, 'failed');
  assert.equal(copies.get(two.id).problem.code, 'exists');
});

// --- Through the Bridge ---------------------------------------------------------------------------

/** A CasparCG whose CLS lists what is in `root` now, the way it names files: upper case, folders
 *  kept, no extension. Part files are not media and are not listed. */
async function casparOver(root) {
  const list = async (dir, prefix = '') => {
    const rows = [];
    for (const d of await fs.readdir(dir, { withFileTypes: true })) {
      if (d.isDirectory()) rows.push(...(await list(path.join(dir, d.name), `${prefix}${d.name}/`)));
      else if (!d.name.endsWith(PART_SUFFIX)) rows.push([`${prefix}${d.name.replace(/\.[^.]+$/, '')}`.toUpperCase(), (await fs.stat(path.join(dir, d.name))).size]);
    }
    return rows;
  };
  const caspar = await fakeCaspar((line, socket) => {
    if (line.startsWith('VERSION')) return '201 VERSION OK\r\n2.5.0.0 abc Stable\r\n';
    if (line.startsWith('CLS')) {
      void list(root).then((rows) => socket.write(`200 CLS OK\r\n${rows.map(([n, b]) => `"${n}"  MOVIE  ${b} 20261120120000 250 1/25`).join('\r\n')}\r\n\r\n`));
      return undefined;
    }
    return '400 ERROR\r\n';
  });
  return caspar;
}

async function withBridge(fn) {
  const dir = await fs.mkdtemp(path.join(base, 'bridge-'));
  const server = createBridgeServer(
    { token: 't', origins: ['https://noacg.studio'], adapters: [casparcgAdapter], version: '0.0.0-test', servers: fileServerMemory(path.join(dir, 'servers.json')), audio: async () => null },
    () => {},
  );
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    await fn(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((r) => server.close(r));
  }
}

const post = async (url, route, body) => (await fetch(`${url}${route}`, { method: 'POST', headers: { Origin: 'https://noacg.studio', Authorization: 'Bearer t', 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();

async function finished(url, target, id) {
  for (let i = 0; i < 200; i++) {
    const r = await post(url, '/media/copy-job', { target, id });
    if (r.state !== 'running') return r;
    await new Promise((res) => setTimeout(res, 25));
  }
  throw new Error('the copy never finished');
}

test('/health lists media-copy with a CasparCG adapter', async () => {
  await withBridge(async (url) => {
    const health = await (await fetch(`${url}/health`)).json();
    assert.ok(health.features.includes('media-copy'), health.features.join());
  });
});

test('through the Bridge: refused while no folder is linked, then copied and listed by the server', async () => {
  const root = await share('bridge', { 'Kväll/mål replay.mov': 'abcdefghij' });
  const caspar = await casparOver(root);
  try {
    await withBridge(async (url) => {
      const target = { adapter: 'casparcg', host: '127.0.0.1', port: caspar.port };
      await post(url, '/connect', { target });
      const copy = { name: 'KVÄLL/MÅL REPLAY', to: 'mal_replay' };

      const unlinked = await finished(url, target, (await post(url, '/media/copy', { target, copy })).id);
      assert.equal(unlinked.state, 'failed');
      assert.equal(unlinked.problem.code, 'not-linked', JSON.stringify(unlinked));

      assert.equal((await post(url, '/media-folder', { target, folder: root })).check.state, 'linked');
      const started = await post(url, '/media/copy', { target, copy });
      assert.equal(started.ok, true, JSON.stringify(started));
      const done = await finished(url, target, started.id);
      assert.equal(done.state, 'done', JSON.stringify(done));
      assert.equal(done.progress, 1);
      assert.equal(done.listed, true);
      assert.equal(done.copied, 'KVÄLL/MAL_REPLAY', 'the name as the server lists it');
      assert.deepEqual((await fs.readdir(path.join(root, 'Kväll'))).sort(), ['mal_replay.mov', 'mål replay.mov']);

      const again = await finished(url, target, (await post(url, '/media/copy', { target, copy })).id);
      assert.equal(again.problem.code, 'exists');
      const escape = await finished(url, target, (await post(url, '/media/copy', { target, copy: { name: 'KVÄLL/MÅL REPLAY', to: '../../out' } })).id);
      assert.equal(escape.problem.code, 'unsafe-name');
      const unknown = await post(url, '/media/copy-job', { target, id: 'nope' });
      assert.equal(unknown.ok, false);
    });
  } finally {
    await caspar.close();
  }
});
