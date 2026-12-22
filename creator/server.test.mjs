import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { serve } from './server.mjs';
import { storage } from './storage.mjs';

async function localFolder(t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'creator-drafts-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}
const project = () => ({ id: randomUUID(), title: 'Tennis', graphics: [], messages: [], tables: [], rev: 0 });
test('Concurrent edits cannot overwrite an accepted draft and interrupted writes are ignored', async (t) => {
  const dir = await localFolder(t);
  const one = storage(dir),
    two = storage(dir);
  const v1 = await one.save(project());
  const attempts = await Promise.allSettled([
    one.save({ ...v1, title: 'Tennis A' }),
    two.save({ ...v1, title: 'Tennis B' }),
  ]);
  assert.equal(attempts.filter((x) => x.status === 'fulfilled').length, 1);
  assert.equal(attempts.find((x) => x.status === 'rejected').reason.status, 409);
  await writeFile(path.join(dir, v1.id, 'unfinished.writing'), '{');
  const restored = storage(dir);
  assert.equal((await restored.load(v1.id)).rev, 2);
  assert.equal((await restored.load(v1.id, 1)).title, 'Tennis');
  assert.equal((await restored.list()).length, 1);
  await assert.rejects(restored.load('..'), /Invalid project/);
});
test('Loopback API rejects foreign requests, stale tokens and ambiguous billing consent', async (t) => {
  const { server, origin } = await serve({ dir: await localFolder(t) });
  t.after(() => server.close());
  const html = await (await fetch(origin)).text();
  const token = html.match(/creator-token" content="([a-f0-9]{64})"/)[1];
  const call = (route, body = {}, headers = {}) =>
    fetch(origin + '/' + route, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json', 'X-Creator': token, ...headers },
      body: JSON.stringify(body),
    });
  assert.equal((await call('list')).status, 200);
  assert.equal((await call('list', {}, { 'X-Creator': 'old' })).status, 403);
  assert.equal((await call('save', project(), { Origin: 'http://example.test' })).status, 403);
  for (const allowApi of [undefined, false, 'false', 1]) {
    const response = await call('ask', { provider: 'codex-api', allowApi });
    assert.match((await response.json()).error, /billing/);
    assert.equal(response.status, 400);
  }
  for (const payload of [
    { provider: 'codex-api', consent: true, allowApi: true },
    { provider: 'agy' },
    { provider: 'claude', consent: 'true' },
  ]) {
    assert.equal((await call('test-agent', payload)).status, 400);
  }
  assert.equal((await call('transcribe', { consent: 'true' })).status, 422);
  assert.equal((await fetch(origin + '/server.mjs')).status, 404);
  const saved = await (await call('save', project())).json();
  assert.deepEqual(await (await call('load', { id: saved.id })).json(), saved);
});

test('Agent responses with unsupported operations cannot partially change a draft', async () => {
  const { readPlan } = await import('./guidance.mjs');
  const response = (change) => JSON.stringify({ message: 'proposal', changes: [change] });
  for (const change of [
    { create: 'custom', js: '...' },
    { id: 'x', pinned: 'false' },
    { id: 'y', create: 'lower-third' },
    { publish: true },
  ]) {
    assert.throws(() => readPlan(response(change)), /unsupported/);
  }
  assert.equal(readPlan(response({ id: 'x', pinned: true })).changes[0].pinned, true);
});
