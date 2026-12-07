// guards: supabase/migrations/0137_list_presses.sql
//
// A BOUND LIST PRESS AS THE LIST OPERATION (#2631). Read off the migration's text, as
// scripts/relative-presses-migration.test.mjs reads 0125: control_data_adjust_by_slug is 0125's
// but for the list operation, and the helpers stay out of a client's reach. What it does when
// called is the migration's own self-check (a duplicate add, a remove of a repeated line, a resend
// of one press id, the types) and the page's side is scripts/production-data-session.test.mjs.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const sql = readFileSync(new URL('../supabase/migrations/0137_list_presses.sql', import.meta.url), 'utf8');
const before = readFileSync(new URL('../supabase/migrations/0125_relative_presses.sql', import.meta.url), 'utf8');

/** One function's whole definition, from its `create or replace` to the end of its `$$` block. */
function definition(source, name) {
  const start = source.indexOf(`create or replace function public.${name}(`);
  assert.ok(start >= 0, `${name} is defined`);
  const open = source.indexOf('$$', start);
  const close = source.indexOf('$$', open + 2);
  return source.slice(start, close + 2);
}

test('control_data_adjust_by_slug is 0125\'s, line for line, but for the list operation', () => {
  const now = definition(sql, 'control_data_adjust_by_slug').split('\n');
  const old = definition(before, 'control_data_adjust_by_slug').split('\n');
  const removed = old.filter((line) => !now.includes(line)).map((line) => line.trim());
  // Only 0125's two folds, its refusal sentences and its answer are replaced: each fold now reads
  // production_data_pressed, its validation takes an add or a remove beside a by or a text, a list
  // press is never refused as "not a press" (the page reads that as 0125's answer), the placed tree
  // is built once per press, and the answer says `lists`.
  assert.deepEqual(removed, [
    "or not (jsonb_typeof(v_press->'by') = 'number' or jsonb_typeof(v_press->'text') = 'string') then",
    "v_new := case when jsonb_typeof(v_press->'by') = 'number'",
    "then public.production_data_adjusted(v_tree #> v_at, (v_press->>'by')::numeric)",
    "else public.production_data_set_text(v_tree #> v_at, v_press->>'text') end;",
    "v_refused := v_refused || jsonb_build_object('id', v_id, 'reason', 'not a number: ' || v_path);",
    "if public.production_data_set_path(v_tree, v_at, v_new) #> v_at is distinct from v_new then",
    "v_tree := public.production_data_set_path(v_tree, v_at, v_new);",
    "v_new := case when jsonb_typeof(v_press->'by') = 'number'",
    "then public.production_data_adjusted(v_tree #> v_at, (v_press->>'by')::numeric)",
    "else public.production_data_set_text(v_tree #> v_at, v_press->>'text') end;",
    "'landed', v_landed, 'refused', v_refused);",
  ]);
  const body = now.join('\n');
  assert.equal(body.split('public.production_data_pressed(v_tree #> v_at, v_press)').length - 1, 2, 'both folds read one rule');
  assert.equal(body.split("v_new is not distinct from coalesce(v_tree #> v_at, 'null'::jsonb)").length - 1, 2, 'a list press that changes nothing takes no patch unit in either fold');
});

test('a list press is refused as "not a list", never "not a press", and the answer says lists', () => {
  const body = definition(sql, 'control_data_adjust_by_slug');
  assert.equal(body.split("case when v_list then 'not a list: '").length - 1, 3);
  assert.match(body, /'landed', v_landed, 'refused', v_refused, 'lists', true\);/);
});

test('the operation is read before a by or a text, so a list press is never a figure', () => {
  const pressed = definition(sql, 'production_data_pressed');
  const at = (text) => pressed.indexOf(text);
  assert.ok(at("p_press->'add'") > 0 && at("p_press->'add'") < at("p_press->'remove'"));
  assert.ok(at("p_press->'remove'") < at("p_press->'by'") && at("p_press->'by'") < at("p_press->'text'"));
});

test('the helpers are no client\'s, and the door keeps its signature and grants', () => {
  assert.match(sql, /revoke execute on function public\.production_data_listed\(jsonb, text, boolean\) from public, anon, authenticated;/);
  assert.match(sql, /revoke execute on function public\.production_data_pressed\(jsonb, jsonb\) from public, anon, authenticated;/);
  assert.match(sql, /create or replace function public\.control_data_adjust_by_slug\(p_slug text, p_presses jsonb\)\nreturns jsonb language plpgsql security definer set search_path = ''/);
  assert.match(sql, /grant execute on function public\.control_data_adjust_by_slug\(text, jsonb\) to anon, authenticated, service_role;/);
  assert.match(sql, /^-- live-path change: /);
});

test('a list is read as the page reads it: its lines trimmed, blanks dropped, the last equal line removed', () => {
  const listed = definition(sql, 'production_data_listed');
  assert.match(listed, /public\.production_data_format\(p_old\)/);
  assert.match(listed, /where t\.l <> ''/);
  assert.match(listed, /for i in reverse coalesce\(array_length\(v_lines, 1\), 0\) \.\. 1 loop/);
  assert.match(listed, /if v_out = v_lines then return coalesce\(p_old, 'null'::jsonb\); end if;/);
});
