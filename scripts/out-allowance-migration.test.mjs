// guards: supabase/migrations/0207_out_allowance.sql
//
// EARLIER TAKES DO NOT HOLD BACK AN OUT (#4912; docs/work-specs/live-publishing/evidence/fix-4912.md).
// Read off the migration's text, as scripts/all-out-once-migration.test.mjs reads 0130: both functions
// keep every line of the bodies they replace but for the count. What they do when called is the
// migration's own self-check and e2e/configured/out-allowance.spec.ts.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

// A Windows checkout may hold a file with CRLF endings.
const read = (file) => readFileSync(new URL(`../supabase/migrations/${file}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const files = readdirSync(new URL('../supabase/migrations/', import.meta.url)).filter((f) => f.endsWith('.sql')).sort();
const FILE = files.find((f) => f.endsWith('_out_allowance.sql'));
const sql = read(FILE);

const defines = (source, name) => source.search(new RegExp(`^create or replace function public\\.${name}\\(`, 'm'));
function definition(source, name) {
  const start = defines(source, name);
  assert.ok(start >= 0, `${name} is defined`);
  const open = source.indexOf('$$', start);
  return source.slice(start, source.indexOf('$$', open + 2) + 2);
}
/** The body this file replaced: the newest one before it. */
const before = (name) => definition(read(files.filter((f) => f < FILE && defines(read(f), name) >= 0).at(-1)), name);
/** A definition with what stands from `from` up to `to` cut out. */
const without = (text, from, to) => {
  const [start, end] = [text.indexOf(from), text.indexOf(to)];
  assert.ok(start >= 0 && end > start, `${from} ... ${to}`);
  return text.slice(0, start) + text.slice(end);
};
const OUT_ROW = "e.msg->>'t' = 'stop' or (e.msg->>'t' = 'cue' and e.msg->>'cue' is null)";

test('control_send_seq keeps every line but step 7 and its two variables', () => {
  const step = ['  -- 7. The burst cap', '  -- 8. The numbers'];
  const now = definition(sql, 'control_send_seq');
  assert.equal(without(now, ...step).replace('  v_outs int;\n  v_recent_outs int;\n', ''), without(before('control_send_seq'), ...step));
  assert.ok(now.includes(OUT_ROW));
  assert.ok(now.includes('if (v_n > v_outs and v_recent + v_n - v_outs > 50) or (v_outs > 0 and v_recent_outs + v_outs > 100) then'));
});

test('control_cue_arm keeps every line but its count, which leaves the Outs out', () => {
  const step = ['  -- 5. The row every follower sees', '    v_seq := v_head.seq + 1;'];
  const now = definition(sql, 'control_cue_arm');
  assert.equal(without(now, ...step), without(before('control_cue_arm'), ...step));
  assert.ok(now.includes(OUT_ROW));
  assert.ok(now.includes('if v_recent + 1 > 50 then'));
});

test('both counts read a bounded piece of the log: both allowances and one row more', () => {
  assert.equal(sql.match(/order by e\.id desc limit 151\) t/g)?.length, 2);
});
