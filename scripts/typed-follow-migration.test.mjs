// guards: supabase/migrations/0139_typed_follow.sql
//
// THE SERVER FOLLOWS A TYPED OGRAF GRAPHIC THE PAGE MARKED (#3085). What 0139 does when called is
// its own self-check (a marked Take followed on a tree move, nothing for an output that did not
// read it, nothing after an Out, the newest tree, the grants), which runs wherever the migration
// applies, the configured suite's local stack included. Here its text is held to the page's rules:
// its value check answers as the page's `validateTyped` on every case the self-check names, it
// reads typed air by the page's `typedAfter` rule under the command head's lock, it only follows a
// marked command, and it can never fail the native write it rides on.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import './lib/tsResolve.mjs';

const { readJson, validateTyped, TYPED_MAX_VALUE_NODES, TYPED_MAX_DEPTH } = await import('../src/model/ografTyped.ts');
const { classifyMigration } = await import('./db-push.mjs');

const sql = readFileSync(new URL('../supabase/migrations/0139_typed_follow.sql', import.meta.url), 'utf8');

/** One function's whole definition, from its `create or replace` to the end of its `$$` block. */
function definition(name) {
  const start = sql.indexOf(`create or replace function public.${name}(`);
  assert.ok(start >= 0, `${name} is defined`);
  const open = sql.indexOf('$$', start);
  return sql.slice(start, sql.indexOf('$$', open + 2) + 2);
}

/** The self-check's value cases: `production_typed_fits('<node>', '<value>')`, split by the group
 *  that says they fit and the group that says they do not. */
function cases(fromText, toText) {
  const from = sql.indexOf(fromText);
  const part = sql.slice(from, sql.indexOf(toText, from));
  return [...part.matchAll(/production_typed_fits\('((?:[^']|'')*)', '((?:[^']|'')*)'\)/g)].map((m) => [JSON.parse(m[1]), JSON.parse(m[2])]);
}

test('the server\'s value check answers as the page\'s validateTyped on every case its self-check names', () => {
  const fits = cases('-- (a) The value check', "raise exception '0139 self-check failed: a value that fits its node was refused'");
  const refused = cases("raise exception '0139 self-check failed: a value that fits its node was refused'", "raise exception '0139 self-check failed: a value that does not fit its node was taken'");
  assert.ok(fits.length >= 8 && refused.length >= 14, `${fits.length} and ${refused.length} cases`);
  for (const [node, value] of fits) assert.deepEqual(validateTyped(node, value), [], `the page takes ${JSON.stringify(value)} for ${JSON.stringify(node)}`);
  for (const [node, value] of refused) {
    // A field's own `unsupported` node is taken by the validator and refused by the page's adapter
    // (`typedTargetValue`); below the field it takes anything, there as here.
    if (node.type === 'unsupported') continue;
    assert.notDeepEqual(validateTyped(node, value), [], `the page refuses ${JSON.stringify(value)} for ${JSON.stringify(node)}`);
  }
});

test('values past the reader\'s bounds write nothing, at the same edges the page\'s readJson draws', () => {
  const values = definition('control_typed_follow_values');
  assert.match(values, /if not public\.production_typed_bounded\(v_values\) then return null; end if;/);
  const bounded = definition('production_typed_bounded');
  assert.match(bounded, new RegExp(`count\\(\\*\\) <= ${TYPED_MAX_VALUE_NODES} and`));
  assert.match(bounded, new RegExp(`walk\\.d >= ${TYPED_MAX_DEPTH}\\)`));
  // The self-check's four cases, as the page reads them: two lists of 5000 and of 4998 beside each
  // other, and a list nested 16 and 15 deep under one field.
  const zeros = (n) => Array.from({ length: n }, () => 0);
  const nested = (n) => Array.from({ length: n }).reduce((inner) => [inner], 0);
  assert.ok(readJson({ a: zeros(5000), b: zeros(5000) }));
  assert.equal(readJson({ a: zeros(4998), b: zeros(4998) }), null);
  assert.ok(readJson({ a: nested(16) }));
  assert.equal(readJson({ a: nested(15) }), null);
  assert.match(sql, /generate_series\(1, 5000\)\), 'b', \(select jsonb_agg\(0\) from generate_series\(1, 5000\)\)/);
  assert.match(sql, /generate_series\(1, 4998\)\), 'b', \(select jsonb_agg\(0\) from generate_series\(1, 4998\)\)/);
  assert.ok(sql.includes(`'${JSON.stringify(nested(16))}'::jsonb`) && sql.includes(`'${JSON.stringify(nested(15))}'::jsonb`));
});

test('it reads typed air by the page\'s typedAfter rule, under the command head\'s lock, and follows only a marked values envelope', () => {
  const write = definition('control_typed_follow_write');
  const lock = write.indexOf('from public.control_heads h where h.show_id = p_show for update');
  const base = write.indexOf('from public.control_events e');
  assert.ok(lock > 0 && base > lock, 'the head is locked before the base row is read');
  assert.match(write, /\(e\.msg->>'t' = 'stop' or \(e\.msg->>'t' = 'update' and \(e\.msg \? 'typed' or not e\.msg \? 'src'\)\)\)/);
  assert.match(write, /v_base\.msg->'follow'->'v' is distinct from '1'::jsonb or v_base\.msg->'typed'->>'kind' is distinct from 'values'/);
  const values = definition('control_typed_follow_values');
  assert.match(values, /p_msg->'follow'->'v' is distinct from '1'::jsonb/);
  assert.match(values, /if v_value is null then continue; end if;/, 'a path holding nothing keeps the value on air');
  assert.match(values, /if not public\.production_typed_fits\(v_node, v_value\) then return null; end if;/, 'one refused value writes nothing for the graphic');
  assert.match(values, /octet_length\(v_env::text\) > 65536/);
});

test('its rows are a data road\'s, marked, numbered from the head it holds, and never more than the log\'s cap leaves', () => {
  const write = definition('control_typed_follow_write');
  // control_events_seq would lock the show row after the head: a Take holds the head and never the show row.
  assert.match(write, /insert into public\.control_events \(show_id, graphic, msg, seq, created_at\)\s+values \(p_show, v_follow\.graphic, v_msg, v_seq, clock_timestamp\(\)\)/);
  assert.match(write, /graphics = public\.control_head_effect\(h\.graphics, v_follow\.graphic, v_msg, 'legacy', 0\)/);
  assert.match(write, /v_msg := jsonb_build_object\('t', 'update', 'data', '\{\}'::jsonb, 'typed', v_env, 'follow', v_base\.msg->'follow', 'src', 'follow'\);/);
  assert.match(write, /if v_recent \+ 1 > 50 then exit; end if;/);
  assert.match(write, /v_recent := v_recent \+ \(select count\(\*\)::integer from jsonb_object_keys\(public\.production_data_changes\(v_tree, p_before, v_bindings\)\)\);/, 'the writer\'s own native rows come first');
});

test('a native write never fails for it: every error is caught, the lock wait is short, and a production with nothing listed does one lookup', () => {
  const write = definition('control_typed_follow_write');
  assert.match(write, /exception when others then\s+-- The subtransaction's writes and its lock_timeout are undone with it\.\s+return 0;/);
  assert.match(write, /perform set_config\('lock_timeout', '250ms', true\);/);
  assert.ok(write.indexOf('if not exists (select 1 from public.production_typed_follows') < write.indexOf('begin\n    -- The head first'), 'the lookup comes before any lock');
  assert.match(definition('control_typed_follow_tree'), /perform public\.control_typed_follow_write\(new\.id, old\.data\);/);
  const commands = definition('control_typed_follow_commands');
  assert.match(commands, /where f\.msg->>'t' = 'update' and f\.msg \? 'follow' and f\.msg \? 'typed' and not f\.msg \? 'src'/, 'its own rows never list a graphic');
  assert.match(commands, /where f\.msg->>'src' is distinct from 'follow' loop/, 'a statement of its own rows asks nothing');
  assert.match(commands, /exception when others then\s+null;/);
});

test('the triggers: after a write that moves the tree, and after a statement of commands, sorting after the frame', () => {
  assert.match(sql, /create trigger control_shows_typed_follow\s+after update of data, bindings on public\.control_shows\s+for each row when \(old\.data is distinct from new\.data or old\.bindings is distinct from new\.bindings\)\s+execute function public\.control_typed_follow_tree\(\);/);
  assert.match(sql, /create trigger control_events_typed_follow\s+after insert on public\.control_events\s+referencing new table as fresh\s+for each statement execute function public\.control_typed_follow_commands\(\);/);
  // The self-check runs both functions through the same triggers on temporary tables.
  assert.match(sql, /create trigger typed_follow_check_tree after update of data, bindings on pg_temp\.typed_follow_check_shows\s+for each row when \(old\.data is distinct from new\.data or old\.bindings is distinct from new\.bindings\)\s+execute function public\.control_typed_follow_tree\(\);/);
  assert.match(sql, /create trigger typed_follow_check_commands after insert on pg_temp\.typed_follow_check_events\s+referencing new table as fresh for each statement execute function public\.control_typed_follow_commands\(\);/);
  // Postgres fires same-event triggers in name order: the command's frame goes out before a follow row of it.
  assert.ok('control_events_frame' < 'control_events_typed_follow');
});

test('the grants: the probe is a client\'s, nothing else is, and the self-check says so', () => {
  assert.match(sql, /grant execute on function public\.control_typed_follow_ready\(\) to anon, authenticated, service_role;/);
  for (const fn of ['production_typed_fits(jsonb, jsonb, integer)', 'production_typed_bounded(jsonb)', 'control_typed_follow_values(jsonb, jsonb, jsonb)', 'control_typed_follow_write(uuid, jsonb)']) {
    assert.ok(sql.includes(`revoke execute on function public.${fn} from public, anon, authenticated;`), fn);
  }
  assert.match(sql, /revoke all on table public\.production_typed_follows from public, anon, authenticated;/);
  assert.match(sql, /0139 self-check failed: the grants are not as declared/);
});

test('it passes the live-path gate as a change', () => {
  const verdict = classifyMigration('0139', 'typed_follow', sql);
  assert.deepEqual(verdict.findings, []);
  assert.equal(verdict.livePath?.kind, 'change');
});
