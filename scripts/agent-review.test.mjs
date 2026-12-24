// guards: scripts/agent-review.mjs
// guards: supabase/migrations/0175_agent_review_outcomes.sql
//
// What a reviewer reads of a graphic (consent-and-review AC-4), over rows as `agent_review_item`
// answers them, and the two promises around it: nothing lands in this public checkout, and the
// database is the only way to an item. The stamping itself is proven where there is a database:
// 0175's self-check and e2e/configured/account.spec.ts.

import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import { outcomeLines, outcomeOf, outsideCheckout, withAssets } from './agent-review.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const saved = '2026-12-01T10:00:00.000Z';
const row = (over = {}) => ({
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Strap',
  record: { type: 'lower-third', createdAt: saved, updatedAt: saved, template: {} },
  outcome: {},
  delivery: { state: 'saved', productionId: null, at: saved },
  ...over,
});

test('a graphic nobody touched is kept, not edited, not installed and not aired', () => {
  assert.deepEqual(outcomeOf(row()), {
    kept: { yes: true, at: null }, edited: { yes: false, at: null }, installed: { yes: false, at: null }, aired: { yes: false, at: null },
  });
});

test('each fact comes with its time', () => {
  const edited = '2026-12-02T08:30:00.000Z';
  const aired = '2026-12-03T18:00:00+00:00';
  const o = outcomeOf(row({
    record: { type: 'lower-third', createdAt: saved, updatedAt: edited, template: {} },
    outcome: { firstAiredAt: aired },
    delivery: { state: 'saved', productionId: '22222222-2222-4222-8222-222222222222', at: saved },
  }));
  assert.deepEqual(o, { kept: { yes: true, at: null }, edited: { yes: true, at: edited }, installed: { yes: true, at: saved }, aired: { yes: true, at: aired } });
});

test('a graphic aired and then left for 15 days still reads as aired: the item remembers it, not the log', () => {
  // The log is pruned after 14 days (0039), so by now the item's own stamp is all there is.
  assert.ok(outcomeLines(row({ outcome: { firstAiredAt: '2026-12-03T18:00:00+00:00' } })).includes('Aired: yes, first 2026-12-03 18:00 UTC'));
});

test('a deleted graphic says when, and does not guess whether it was edited', () => {
  const lines = outcomeLines(row({ record: null, outcome: { removedAt: '2026-12-05T09:15:00+00:00', firstAiredAt: '2026-12-03T18:00:00+00:00' } }));
  assert.deepEqual(lines.slice(0, 2), ['Kept: no, deleted 2026-12-05 09:15 UTC', 'Edited: not known, the graphic is deleted']);
  assert.match(lines[3], /^Aired: yes/);
});

test('an item is never written into this checkout, a link to it included', async () => {
  for (const inside of [ROOT, join(ROOT, 'review'), join(ROOT, 'docs', 'a', 'b')]) assert.throws(() => outsideCheckout(inside), /public/);
  const dir = await mkdtemp(join(tmpdir(), 'agent-review-'));
  try {
    assert.doesNotThrow(() => outsideCheckout(join(dir, 'new')));
    await symlink(ROOT, join(dir, 'link'), 'junction');
    assert.throws(() => outsideCheckout(join(dir, 'link', 'review')), /public/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('stored files come back into the template, and a missing one is said rather than drawn without', async () => {
  const template = { html: '', assets: [{ path: 'a.png', data: 'spx-storage:me/1' }, { path: 'b.svg', data: 'data:image/svg+xml,x' }] };
  const filled = await withAssets(template, 'me', async (key) => (key === 'me/1' ? 'data:image/png;base64,AA' : null));
  assert.deepEqual(filled.assets.map((a) => a.data), ['data:image/png;base64,AA', 'data:image/svg+xml,x']);
  await assert.rejects(withAssets(template, 'me', async () => null), /not in storage/);
  // A record naming another account's file: refused without asking for it.
  await assert.rejects(withAssets(template, 'someone', async () => assert.fail('asked')), /not in storage/);
  const climbing = { assets: [{ path: 'a', data: 'spx-storage:someone/../me/1' }] };
  await assert.rejects(withAssets(climbing, 'someone', async () => assert.fail('asked')), /not in storage/);
});

test('the reviewer check and the log are in front of every read, and the command has no other way in', async () => {
  const sql = (await readFile(new URL('../supabase/migrations/0175_agent_review_outcomes.sql', import.meta.url), 'utf8')).replace(/--[^\n]*/g, '');
  const body = /create or replace function public\.agent_review_item\([\s\S]*?\$\$;/.exec(sql)[0];
  assert.ok(body.indexOf('not a listed reviewer') < body.indexOf('agent_review_stamp'));
  assert.match(body, /insert into public\.admin_audit_log/);
  const script = await readFile(new URL('./agent-review.mjs', import.meta.url), 'utf8');
  assert.deepEqual([...script.matchAll(/sb\.from\('([a-z_]+)'\)/g)].map((m) => m[1]), ['admin_users']);
});
