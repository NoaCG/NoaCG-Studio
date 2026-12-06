// guards: supabase/migrations/0130_all_out_once.sql, supabase/migrations/0131_all_out_once_resolve.sql
//
// AN ALL OUT IS APPLIED ONCE (#2656). Read off the migration's text, as
// scripts/relative-presses-migration.test.mjs reads 0125: control_send_seq keeps every line of 0125's
// but for the four stated changes, and 0131's control_show_resolve keeps 0071's but for the key it
// adds (#2905). What they do when called is each migration's own self-check (it calls each path on
// a throwaway production) and e2e/configured/all-out-once.spec.ts.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

// A Windows checkout may hold either file with CRLF endings.
const read = (file) => readFileSync(new URL(`../supabase/migrations/${file}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const sql = read('0130_all_out_once.sql');
const before = read('0125_relative_presses.sql');

/** Where a statement (not a comment) defines `name`, or -1. */
const defines = (source, name) => source.search(new RegExp(`^create or replace function public\\.${name}\\(`, 'm'));

/** One function's whole definition, from its `create or replace` to the end of its `$$` block. */
function definition(source, name) {
  const start = defines(source, name);
  assert.ok(start >= 0, `${name} is defined`);
  const open = source.indexOf('$$', start);
  const close = source.indexOf('$$', open + 2);
  return source.slice(start, close + 2);
}

test('control_send_seq keeps every line of 0125\'s but the conditions of steps 3, 4 and 5, its `held` and the answers\' all_out_once', () => {
  const now = definition(sql, 'control_send_seq');
  const undo = now
    .replaceAll(", 'all_out_once', true", '')
    .replace('  v_held boolean;\n', '')
    .replace("  v_held := coalesce(p_sender->'held' = 'true'::jsonb, false);\n", '');
  const expected = definition(before, 'control_send_seq');
  // Only the lines that carry the change differ; every other line is 0125's.
  const lines = (text) => text.split('\n');
  const was = new Set(lines(expected));
  const changed = lines(undo).filter((line) => !was.has(line));
  const gone = lines(expected).filter((line) => !new Set(lines(undo)).has(line));
  assert.deepEqual(
    changed.filter((line) => !line.trim().startsWith('--') && line.trim() !== ''),
    [
      "  if v_head.recent ? v_key or (v_all_out and v_wall = v_press) or (",
      "  if v_epoch is not null and v_epoch <> v_head.epoch and (not v_all_out or v_held) then",
      '  if v_wall is not null and v_press < v_wall then',
    ],
  );
  assert.deepEqual(
    gone.filter((line) => !line.trim().startsWith('--') && line.trim() !== ''),
    [
      '  if v_head.recent ? v_key or (',
      '  if v_epoch is not null and v_epoch <> v_head.epoch and not v_all_out then',
      '  if not v_all_out and v_wall is not null and v_press < v_wall then',
    ],
  );
  // The panic mark is read once, before step 3, and nowhere else.
  assert.equal(now.match(/select max\(\(p->>'p'\)::bigint\) into v_wall/g)?.length, 1);
  assert.ok(now.indexOf('into v_wall') < now.indexOf('-- 3. A press already applied'));
});

test('every answer says all_out_once, so a page learns it before it holds an All out', () => {
  const now = definition(sql, 'control_send_seq');
  const answers = now.match(/return jsonb_build_object\(/g)?.length;
  assert.equal(answers, 6);
  assert.equal(now.match(/return jsonb_build_object\([^;]*'all_out_once', true/gs)?.length, answers);
});

test('the file is a live-path migration with its own timeouts, grants unchanged, and calls what it changed', () => {
  assert.match(sql, /^-- live-path: /);
  assert.ok(sql.indexOf("set lock_timeout = '2s';") < sql.indexOf('create or replace function'));
  assert.ok(sql.indexOf("set statement_timeout = '30s';") < sql.indexOf('create or replace function'));
  assert.match(sql, /grant execute on function public\.control_send_seq\(text, jsonb, jsonb\) to anon, authenticated;/);
  assert.doesNotMatch(sql, /\brevoke\b|\bdrop\b/i);
  // The self-check calls the late copy, the earlier All out and the republish, and asserts each.
  for (const said of ['took the other screen', 'an earlier All out applied after a later one', 'against another head was not refused', 'older page']) {
    assert.ok(sql.includes(said), said);
  }
});

// 0131 (#2905): the resolve says all_out_once too, so a page's first press may be an All out sent
// until it lands.
const resolveSql = read('0131_all_out_once_resolve.sql');

test('0131\'s control_show_resolve is 0071\'s with all_out_once added to its answer, and nothing else', () => {
  const now = definition(resolveSql, 'control_show_resolve');
  assert.equal(now.replace("'{}'::jsonb),\n    'all_out_once', true);", "'{}'::jsonb));"), definition(read('0071_command_sequence.sql'), 'control_show_resolve'));
  assert.match(resolveSql, /^-- live-path: /);
  assert.ok(resolveSql.indexOf("set lock_timeout = '2s';") < resolveSql.indexOf('create or replace function'));
  assert.ok(resolveSql.indexOf("set statement_timeout = '30s';") < resolveSql.indexOf('create or replace function'));
  assert.match(resolveSql, /grant execute on function public\.control_show_resolve\(text\) to anon, authenticated;/);
  assert.doesNotMatch(resolveSql, /\brevoke\b|\bdrop\b/i);
  assert.ok(resolveSql.includes('the resolve does not say all_out_once'), 'the self-check calls the resolve');
});

test('the newest control_show_resolve says all_out_once only while the newest control_send_seq does', () => {
  // A resolve that says it on a server whose sends no longer apply an All out once would let a page
  // mark an All out copy held: 0130 and 0131 are reverted together.
  const files = readdirSync(new URL('../supabase/migrations/', import.meta.url)).filter((f) => f.endsWith('.sql')).sort();
  const newest = (name) => definition(read(files.filter((f) => defines(read(f), name) >= 0).at(-1)), name);
  const says = (def) => def.includes("'all_out_once', true");
  assert.equal(says(newest('control_show_resolve')), says(newest('control_send_seq')));
});
