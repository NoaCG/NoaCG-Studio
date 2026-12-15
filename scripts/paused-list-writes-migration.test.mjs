// guards: supabase/migrations/0150_paused_list_writes.sql
//
// A WRITE ON A LIST DURING A DATA PAUSE KEEPS THE PAUSED FEED'S VALUES (#3648). Read off the
// migration's text, as scripts/owner-path-writes-migration.test.mjs reads 0149. What it does when
// called (the issue's case through the hosted press and the owner's Data view, a list the feed
// removed, an unpaused write) is the migration's own self-check.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const sql = readFileSync(new URL('../supabase/migrations/0150_paused_list_writes.sql', import.meta.url), 'utf8');
const before = readFileSync(new URL('../supabase/migrations/0100_data_api_pause.sql', import.meta.url), 'utf8');

/** One function's body, between its `$$` marks. */
function body(source, name) {
  const start = source.indexOf(`create or replace function public.${name}(`);
  assert.ok(start >= 0, `${name} is defined`);
  const open = source.indexOf('$$', start);
  return source.slice(open + 2, source.indexOf('$$', open + 2));
}

/** The paused branch for a write that airs: from `if v_paused then` to the unpaused `elsif`. */
const PAUSED = /\n {2}if v_paused then\n[\s\S]*?\n {2}elsif /;

test('outside the paused branch for a write that airs, control_data_apply is 0100\'s word for word', () => {
  const now = body(sql, 'control_data_apply');
  const was = body(before, 'control_data_apply');
  assert.match(now, PAUSED);
  assert.match(was, PAUSED);
  const rest = (text) => text.replace(PAUSED, '\n  if v_paused then <paused>\n  elsif ').replace('\n  v_list record;\n  v_bound text[];', '');
  assert.equal(rest(now), rest(was));
});

test('the paused branch lays a list on the held tree by the leaves the write moved, where the tree still holds them', () => {
  const branch = body(sql, 'control_data_apply').match(PAUSED)[0];
  assert.match(branch, /jsonb_merge_patch\(v_pending_tree, public\.production_data_without_lists\(p_patch\)\)/);
  assert.match(branch, /production_data_list_writes\(v_before, p_patch, v_bound\)/);
  assert.match(branch, /elsif public\.production_data_holds\(v_next_pending, v_list\.w_at\) then\s+v_next_pending := public\.production_data_set_path\(/);
  assert.doesNotMatch(branch, /production_data_addressed\(p_patch,/, 'a held /update is no longer superseded by the whole list');
});

test('production_data_holds is 0149\'s walk', () => {
  const walk = (text) => text.slice(text.indexOf('if jsonb_typeof(v_node) = \'array\' then'), text.indexOf('exit when not v_held;'))
    .replace(/p_at/g, 'v_at').replace(/\s+/g, ' ');
  assert.equal(walk(body(sql, 'production_data_holds')),
    walk(body(readFileSync(new URL('../supabase/migrations/0149_owner_path_writes.sql', import.meta.url), 'utf8'), 'control_data_owner_set')));
});

test('the helpers are no client\'s, the apply keeps its grants, and the file is a change that drops nothing', () => {
  for (const fn of ['production_data_leaf_writes(jsonb, jsonb, text[], text[])', 'production_data_list_writes(jsonb, jsonb, text[], text[])',
    'production_data_holds(jsonb, text[])', 'production_data_without_lists(jsonb)']) {
    assert.ok(sql.includes(`revoke execute on function public.${fn} from public, anon, authenticated;`), fn);
    assert.ok(!sql.includes(`grant execute on function public.${fn}`), fn);
  }
  assert.match(sql, /revoke execute on function public\.control_data_apply\(uuid, jsonb, text\) from public, anon, authenticated;\ngrant execute on function public\.control_data_apply\(uuid, jsonb, text\) to service_role;/);
  assert.match(sql, /^-- live-path change: /);
  assert.doesNotMatch(sql.replace(/--[^\n]*/g, ''), /\b(drop|alter table|create trigger|create policy)\b/i);
});

test('the self-check calls both doors with the issue\'s case and asserts what Resume airs', () => {
  const check = sql.slice(sql.indexOf('-- ── 3. Prove it'));
  assert.match(check, /public\.control_data_adjust_by_slug\(v_slug, jsonb_build_array\(\s*jsonb_build_object\('id', gen_random_uuid\(\), 'path', 'drivers\.0\.gap', 'text', '\+0\.2'\)\)\)/);
  assert.match(check, /public\.control_data_owner_set\(v_show, '\{\}'::jsonb, '\[\{"path":"drivers\.0\.gap","value":"\+0\.3"\}\]'::jsonb\)/);
  assert.match(check, /v_ans #> '\{writes,0,applied\}' is distinct from '\{"f2":"\+1\.5"\}'::jsonb/);
  assert.match(check, /raise exception '0150 self-check passed';/);
});
