// guards: supabase/migrations/0149_owner_path_writes.sql
//
// THE OWNER'S EDIT WITH ITS LIST LEAVES ADDRESSED (#885). Read off the migration's text, as
// scripts/list-presses-migration.test.mjs reads 0137. What it does when called (the issue's stale
// edit keeps the feed's figure, a write past the list end is skipped, another account is refused)
// is the migration's own self-check; the page's side is scripts/production-data.test.mjs,
// scripts/production-data-session.test.mjs and scripts/signed-out-reads.test.mjs.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const sql = readFileSync(new URL('../supabase/migrations/0149_owner_path_writes.sql', import.meta.url), 'utf8');
const owner = readFileSync(new URL('../supabase/migrations/0100_data_api_pause.sql', import.meta.url), 'utf8');

/** One function's body, between its `$$` marks. */
function body(source, name) {
  const start = source.indexOf(`create or replace function public.${name}(`);
  assert.ok(start >= 0, `${name} is defined`);
  const open = source.indexOf('$$', start);
  return source.slice(open + 2, source.indexOf('$$', open + 2));
}

test('the door asks who may write exactly as control_data_owner_patch does', () => {
  const check = (text) => text.slice(text.indexOf('if (select public.is_suspended())'), text.indexOf("using errcode = '42501';"));
  assert.equal(check(body(sql, 'control_data_owner_set')), check(body(owner, 'control_data_owner_patch')));
});

test('the lists are read under the row lock and written through control_data_apply as the operator', () => {
  const door = body(sql, 'control_data_owner_set');
  assert.match(door, /for no key update;/);
  assert.ok(door.indexOf('for no key update') < door.indexOf('production_data_set_path'), 'the tree is locked before it is folded');
  assert.match(door, /return public\.control_data_apply\(p_show, v_patch, 'operator'\);/);
});

test('the door is the owner\'s alone, and the file only adds', () => {
  assert.match(sql, /revoke execute on function public\.control_data_owner_set\(uuid, jsonb, jsonb\) from public, anon, authenticated;/);
  assert.match(sql, /grant execute on function public\.control_data_owner_set\(uuid, jsonb, jsonb\) to authenticated, service_role;/);
  assert.match(sql, /^-- live-path add: /);
  assert.doesNotMatch(sql.replace(/--[^\n]*/g, ''), /\b(drop|alter table|create trigger|create policy)\b/i);
});
