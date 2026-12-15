// guards: supabase/migrations/0150_host_page.sql, supabase/migrations/0151_host_view_newest_fields.sql, supabase/migrations/0153_host_set_live_path.sql
//
// Static guards on migration 0150, the host page's server half (docs/work-specs/host-page/spec.md,
// AC-3). The migration's own self-check calls both functions against a throwaway production; these
// hold the shape a reviewer relies on: the quiz answer leaves the server only through
// host_view_by_slug, keyed by the private presenter slug, and the public join read never reads the
// host state.

import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';
import { classifyMigration } from './db-push.mjs';

const dir = new URL('../supabase/migrations/', import.meta.url);
const sql = await readFile(new URL('0150_host_page.sql', dir), 'utf8');
const code = sql.replace(/--[^\n]*/g, '');

const body = (text, name) => {
  const m = new RegExp(String.raw`create (?:or replace )?function public\.${name}\([\s\S]*?\$\$;`, 'i').exec(text);
  assert.ok(m, `${name} is not defined`);
  return m[0];
};

/** The body of the newest migration that defines `name`, comments stripped. */
async function latest(name) {
  const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
  for (const file of files.reverse()) {
    const text = (await readFile(new URL(file, dir), 'utf8')).replace(/--[^\n]*/g, '');
    if (new RegExp(String.raw`create (?:or replace )?function public\.${name}\(`, 'i').test(text)) return { file, fn: body(text, name) };
  }
  throw new Error(`no migration defines ${name}`);
}

test('the host read is keyed by the presenter slug alone and reaches no viewer or vote data', () => {
  const fn = body(code, 'host_view_by_slug');
  assert.match(fn, /security definer set search_path = ''/);
  assert.match(fn, /s\.presenter_slug = p_presenter_slug and p_presenter_slug is not null/);
  for (const forbidden of ['join_slug', 'device_token', 'audience_votes', 'audience_submissions', 'correct_option', 's.slug']) {
    assert.equal(fn.includes(forbidden), false, `host_view_by_slug names ${forbidden}`);
  }
  // Its answer names four keys and no id: the production's name, the note, its time, the items.
  assert.match(fn, /return jsonb_build_object\(\s*'name', [^;]*'note', [^;]*'noteAt', [^;]*'items', /);
  assert.equal(/'(id|show|slug|showId)',/.test(fn), false, 'host_view_by_slug answers an id or a slug');
  // It returns field values of the listed graphics only, never the merged data whole.
  assert.doesNotMatch(fn, /'data',\s*v_data/);
  assert.match(code, /revoke all on function public\.host_view_by_slug\(text\) from public, anon, authenticated;/);
  assert.match(code, /grant execute on function public\.host_view_by_slug\(text\) to anon, authenticated;/);
});

test('the public join read never reads the host state', async () => {
  const { file, fn } = await latest('audience_join_by_slug');
  assert.notEqual(file, '0150_host_page.sql', '0150 must not touch the join read');
  assert.equal(/host/i.test(fn), false, `${file}'s audience_join_by_slug names host`);
  assert.equal(fn.includes('correct_option'), false);
});

test('the host write is keyed by the control slug, checks every value, and moves no audience revision', () => {
  const fn = body(code, 'host_set');
  assert.match(fn, /security definer set search_path = ''/);
  assert.match(fn, /s\.slug = p_slug and p_slug is not null/);
  assert.match(fn, /v_key not in \('graphics', 'note'\)/);
  assert.match(fn, /left\(v_host->>'note', 200\)/);
  assert.match(fn, /not in \('message', 'quiz'\)/);
  assert.equal(/'rev'/.test(fn), false, 'host_set moves the audience revision');
  assert.match(code, /revoke all on function public\.host_set\(text, jsonb\) from public, anon, authenticated;/);
  assert.match(code, /grant execute on function public\.host_set\(text, jsonb\) to anon, authenticated;/);
});

test('nothing a running client calls changes: the old presenter read and the state patch stay', () => {
  assert.equal(/drop function/i.test(code), false);
  assert.equal(/function public\.(audience_presenter_by_slug|audience_set_join|audience_join_by_slug)\(/i.test(code), false);
});

test('0150 stays off the live path: host_set joined the surface later, by 0153', async () => {
  const classified = classifyMigration('0150', 'host_page', sql);
  assert.equal(classified.blocked, false, JSON.stringify(classified.findings));
  assert.equal(classified.livePath.is, false, JSON.stringify(classified.livePath));
  const join = await readFile(new URL('0153_host_set_live_path.sql', dir), 'utf8');
  const declared = classifyMigration('0153', 'host_set_live_path', join);
  assert.equal(declared.blocked, false, JSON.stringify(declared.findings));
  assert.equal(declared.livePath.kind, 'add');
  // It restates 0150's grant and does nothing else.
  assert.deepEqual(join.replace(/--[^\n]*/g, '').match(/^(grant|revoke|create|drop|alter|insert|update|delete)\b.*$/gim), [
    'grant execute on function public.host_set(text, jsonb) to anon, authenticated;',
  ]);
});

test('0151 reads each field at its newest, with no window that can drop a change, and applies unattended', async () => {
  const later = await readFile(new URL('0151_host_view_newest_fields.sql', dir), 'utf8');
  const fn = body(later.replace(/--[^\n]*/g, ''), 'host_view_by_slug');
  assert.equal(/limit 100\b/.test(fn), false);
  assert.match(fn, /u\.value->'d' \? k\.key/);
  assert.match(fn, /s\.presenter_slug = p_presenter_slug and p_presenter_slug is not null/);
  const classified = classifyMigration('0151', 'host_view_newest_fields', later);
  assert.equal(classified.blocked, false, JSON.stringify(classified.findings));
  assert.equal(classified.livePath.is, false, JSON.stringify(classified.livePath));
});
