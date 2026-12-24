// guards: scripts/agent-review.mjs
// guards: supabase/migrations/0175_agent_review_outcomes.sql
// guards: supabase/migrations/0176_agent_review_feedback.sql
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

import { judgement, listLine, outcomeLines, outcomeOf, outsideCheckout, withAssets } from './agent-review.mjs';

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

test('the list says what an item is and what waits, and never its content', () => {
  const item = { id: 'i', createdAt: saved, types: ['lower-third', 'deleted'], outcomes: { g: { firstAiredAt: saved } }, feedback: 2, unanswered: 1, brief: 'SECRET' };
  assert.equal(listLine(item), 'i  2026-12-01 10:00 UTC  lower-third, deleted, aired, feedback 2 (1 without a change)');
  assert.equal(listLine({ ...item, outcomes: {}, feedback: 0, unanswered: 0 }), 'i  2026-12-01 10:00 UTC  lower-third, deleted, no feedback');
  assert.equal(listLine({ ...item, types: ['bug'], shared: true, outcomes: {}, feedback: 0 }), 'i  2026-12-01 10:00 UTC  bug, shared by its owner, no feedback');
});

test('feedback has both verdicts and a note that fits', () => {
  assert.deepEqual(judgement({ look: 'good', use: 'poor' }, ' hard to reach \n'), { p_look: 'good', p_use: 'poor', p_note: 'hard to reach' });
  assert.throws(() => judgement({ look: 'good' }), /--use is one of/);
  assert.throws(() => judgement({ look: 'nice', use: 'good' }), /--look is one of/);
  assert.throws(() => judgement({ look: 'good', use: 'good' }, 'x'.repeat(2001)), /2000/);
});

test('the reviewer check and the log are in front of every read and write, and the command has no other way in', async () => {
  const sql = (await readFile(new URL('../supabase/migrations/0176_agent_review_feedback.sql', import.meta.url), 'utf8')).replace(/--[^\n]*/g, '');
  for (const name of ['agent_review_item', 'agent_review_list', 'agent_review_judge', 'agent_review_answer']) {
    const body = new RegExp(`create or replace function public\\.${name}\\([\\s\\S]*?\\$\\$;`).exec(sql)[0];
    assert.match(body, /declare\s+v_role text := public\.agent_review_role\(p_reviewer\);/, name);
    assert.match(body, /insert into public\.admin_audit_log/, name);
  }
  assert.match(sql, /revoke all on table public\.agent_review_feedback from public, anon, authenticated, service_role;/);
  const script = await readFile(new URL('./agent-review.mjs', import.meta.url), 'utf8');
  assert.deepEqual([...script.matchAll(/sb\.from\('([a-z_]+)'\)/g)].map((m) => m[1]), ['admin_users']);
});
