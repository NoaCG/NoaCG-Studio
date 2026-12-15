// guards: supabase/migrations/0154_paused_list_presses.sql
//
// A LIST PRESS DURING A DATA PAUSE KEEPS THE LINES THE PAUSED FEED ADDED (#3662). Read off the
// migration's text, as scripts/paused-list-writes-migration.test.mjs reads 0152. What it does when
// called (#3662's case, a remove, a feed write after the press, a held /update, a list the feed
// removed, a list held as text) is the migration's own self-check, which runs Pause's whole
// conformance table (scripts/data-pause.test.mjs holds the embedded copy to the table).

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const sql = readFileSync(new URL('../supabase/migrations/0154_paused_list_presses.sql', import.meta.url), 'utf8');
const before = readFileSync(new URL('../supabase/migrations/0137_list_presses.sql', import.meta.url), 'utf8');

/** One function's body, between its `$$` marks. */
function body(source, name) {
  const start = source.indexOf(`create or replace function public.${name}(`);
  assert.ok(start >= 0, `${name} is defined`);
  const open = source.indexOf('$$', start);
  return source.slice(open + 2, source.indexOf('$$', open + 2));
}

/** The lines 0154 adds: its declarations, the select's two columns and step 5b. */
const STEP = /\n {2}-- 5b\. Another system paused[\s\S]*?\n {2}end if;\n/;
const DECLARED = /\n {2}v_paused boolean;[\s\S]*?\n {2}v_p text;/;

test('outside the lines it adds, control_data_adjust_by_slug is 0137\'s word for word', () => {
  const now = body(sql, 'control_data_adjust_by_slug');
  assert.match(now, STEP);
  assert.match(now, DECLARED);
  const rest = now.replace(STEP, '').replace(DECLARED, '').replace(
    "coalesce(s.data, '{}'::jsonb), s.data_paused, s.data_pending\n    into v_show, v_owner, v_tree, v_paused, v_pending",
    "coalesce(s.data, '{}'::jsonb) into v_show, v_owner, v_tree");
  assert.equal(rest, body(before, 'control_data_adjust_by_slug'));
});

test('while paused, each list the door wrote for an add or a remove folds those operations onto the held list', () => {
  const step = body(sql, 'control_data_adjust_by_slug').match(STEP)[0];
  assert.match(step, /if v_paused and v_result is not null then/, 'only after the door wrote, only while paused');
  assert.match(step, /and x\.value->>'path' = any \(v_units\);/,
    'only a list the door wrote (#3663 keeps a press that moved nothing)');
  assert.match(step, /v_fold := coalesce\(v_pending, v_stored\);/, 'onto the list the feed holds');
  assert.match(step, /v_new := public\.production_data_pressed\(v_new, v_press\);/, 'with 0137\'s own fold');
  assert.match(step, /production_data_patch_unit\(v_stored, v_at\) is distinct from v_at\s+or not public\.production_data_holds\(v_fold, v_at\)\s+or coalesce\(jsonb_typeof\(v_fold #> v_at\), 'null'\) not in \('array', 'string', 'null'\);/,
    'never for a list inside a list, where the held tree has no place for it, or onto a number, true or false');
  assert.match(step, /and not \(x\.value->>'path' = v_p\s+and \(coalesce\(jsonb_typeof\(x\.value #> '\{press,add\}'\)/,
    'never when another press in the batch is inside the list');
  assert.match(step, /update public\.control_shows s set data_pending = v_next/);
  assert.doesNotMatch(step, /data_held|data = /, 'a held /update and air are the door\'s, as before');
});

test('the function keeps its grants, and the file is a change that drops nothing', () => {
  assert.match(sql, /revoke execute on function public\.control_data_adjust_by_slug\(text, jsonb\) from public;\ngrant execute on function public\.control_data_adjust_by_slug\(text, jsonb\) to anon, authenticated, service_role;/);
  assert.match(sql, /^-- live-path change: /);
  assert.doesNotMatch(sql.replace(/--[^\n]*/g, ''), /\b(drop|alter table|create trigger|create policy)\b/i);
});

test('the self-check presses as a signed-out page, with #3662\'s case first among the list cases', () => {
  const check = sql.slice(sql.indexOf('-- ── 2. Prove it'));
  assert.match(check, /when 'list' then\s+set local role anon;[\s\S]*?v_ans := public\.control_data_adjust_by_slug\(v_slug, v_got\);\s+execute format\('set local role %I', v_role\);/);
  const cases = JSON.parse(/\$pause\$([\s\S]*?)\$pause\$/.exec(check)[1]);
  const first = cases.find((c) => c.steps.some((s) => s.op === 'list'));
  assert.deepEqual(first.steps, [{ op: 'pause' }, { op: 'patch', patch: { called: ['B1', 'B7'] } }, { op: 'list', path: 'called', add: 'G5' }, { op: 'resume' }]);
  assert.deepEqual(first.data_after, { called: ['B1', 'B7', 'G5'] });
  assert.ok(cases.some((c) => c.steps.some((s) => s.op === 'list' && 'remove' in s)), 'a remove');
  assert.ok(cases.some((c) => c.steps.some((s) => s.op === 'list' && s.presses?.length > 1)), 'an add and a remove in one batch');
  assert.match(check, /raise exception '0154 self-check passed';/);
});
