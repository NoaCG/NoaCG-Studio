// guards: supabase/migrations/0142_typed_follow_retry.sql
//
// THE TYPED FOLLOW RETRIES, AND TAKES WHAT THE PAGE TAKES (#3278 items 1 and 2). What 0142 does when
// called is its own self-check (a capped burst's last value landed by the next beat, numbers, the
// size measure, the grants), which runs wherever the migration applies, the configured suite's
// local stack included. Here its cases are held to the page's own rules: every number case answers
// as the page's `validateTyped`, every size case as the page's measure (UTF-8 of JSON.stringify),
// and the 64 KiB fixture sits exactly on the page's limit while jsonb's text is over it.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import './lib/tsResolve.mjs';

const { validateTyped, TYPED_MAX_SEND_BYTES } = await import('../src/model/ografTyped.ts');
const { classifyMigration } = await import('./db-push.mjs');

const sql = readFileSync(new URL('../supabase/migrations/0142_typed_follow_retry.sql', import.meta.url), 'utf8');
const pageSource = readFileSync(new URL('../src/model/ografTyped.ts', import.meta.url), 'utf8');
const unquote = (s) => s.replace(/''/g, "'");
const pageBytes = (value) => new TextEncoder().encode(JSON.stringify(value)).length;

/** One function's whole definition, from its `create or replace` to the end of its `$$` block. */
function definition(name) {
  const start = sql.indexOf(`create or replace function public.${name}(`);
  assert.ok(start >= 0, `${name} is defined`);
  const open = sql.indexOf('$$', start);
  return sql.slice(start, sql.indexOf('$$', open + 2) + 2);
}

/** The self-check's `production_typed_fits('<node>', '<value>')` cases between two markers. */
function cases(fromText, toText) {
  const from = sql.indexOf(fromText);
  assert.ok(from >= 0, fromText);
  const part = sql.slice(from, sql.indexOf(toText, from));
  return [...part.matchAll(/production_typed_fits\('((?:[^']|'')*)', '((?:[^']|'')*)'\)/g)].map((m) => [JSON.parse(unquote(m[1])), JSON.parse(unquote(m[2]))]);
}

test('every number case answers as the page\'s validateTyped, multipleOf\'s rounding tolerance included', () => {
  const fits = cases('-- (a) Numbers as the page reads them', "'0142 self-check failed: a number the page takes was refused'");
  const refused = cases("'0142 self-check failed: a number the page takes was refused'", "'0142 self-check failed: a number the page refuses was taken'");
  assert.ok(fits.length >= 9 && refused.length >= 8, `${fits.length} and ${refused.length} cases`);
  for (const [node, value] of fits) assert.deepEqual(validateTyped(node, value), [], `the page takes ${JSON.stringify(value)} for ${JSON.stringify(node)}`);
  for (const [node, value] of refused) assert.notDeepEqual(validateTyped(node, value), [], `the page refuses ${JSON.stringify(value)} for ${JSON.stringify(node)}`);
  // The tolerance is the page's: 4 units of Number.EPSILON, scaled by the quotient.
  assert.match(pageSource, /return Math\.abs\(q - Math\.round\(q\)\) <= 4 \* Number\.EPSILON \* Math\.max\(1, Math\.abs\(q\)\);/);
  assert.equal(Number.EPSILON, 2.220446049250313e-16);
  assert.match(definition('production_typed_fits'), /if abs\(v_q - round\(v_q\)\) > 4 \* 2\.220446049250313e-16 \* greatest\(1, abs\(v_q\)\) then return false; end if;/);
  // The exact quotient is built from each float's shortest text, never a float8 cast (15 digits).
  assert.match(sql, /create or replace function public\.production_typed_fits\(p_node jsonb, p_value jsonb, p_depth integer default 0\)\nreturns boolean language plpgsql immutable set search_path = '' set extra_float_digits = 1 as \$\$/);
  assert.match(definition('production_typed_fits'), /v_exact := v_num::text::numeric \/ v_bound::text::numeric;/);
  assert.doesNotMatch(definition('production_typed_fits'), /v_(?:num|bound)::numeric/);
});

test('JSON.parse\'s rounding edges: past the largest float is Infinity, half the smallest denormal is 0', () => {
  const float = definition('production_typed_float');
  const [, max] = float.match(/when abs\(n\) >= (\d+)\n/);
  const [, min] = float.match(/when abs\(n\) <= (0\.\d+)\n/);
  // 2^1024 - 2^970, halfway from the largest float to 2^1024, and 2^-1075, half the smallest denormal.
  assert.equal(BigInt(max), 2n ** 1024n - 2n ** 970n);
  assert.equal(JSON.parse(max), Infinity);
  assert.equal(JSON.parse('1.7976931348623158e308'), Number.MAX_VALUE, 'just below it reads as the largest float');
  assert.equal(min, `0.${(5n ** 1075n).toString().padStart(1075, '0')}`);
  assert.equal(JSON.parse(min), 0, 'half the smallest denormal reads as 0');
  assert.equal(JSON.parse('2.4703282292062328e-324'), 5e-324, 'just above it reads as the smallest denormal');
});

test('every size case answers as the page\'s measure: UTF-8 bytes of JSON.stringify of JSON.parse', () => {
  const found = [...sql.matchAll(/production_typed_json_length\('((?:[^']|'')*)', true\) <> (\d+)/g)];
  assert.ok(found.length >= 3);
  for (const [, text, bytes] of found) assert.equal(pageBytes(JSON.parse(unquote(text))), Number(bytes), unquote(text));
});

test('the 64 KiB fixture is the page\'s limit to the byte, and over it by jsonb\'s text, so 0139 refused it', () => {
  const [, fill] = sql.match(/'b', repeat\('x', (\d+)\)\);\n\s+if public\.control_typed_follow_values\(v_big, v_tree, '\{"a":"a","b":"b"\}'\) is null then/);
  assert.match(sql, new RegExp(`repeat\\('x', ${Number(fill) + 1}\\)\\);\\n\\s+if public\\.control_typed_follow_values\\(v_big, v_tree, '\\{"a":"a","b":"b"\\}'\\) is not null then`));
  assert.match(sql, /v_big jsonb := '\{"t":"update","data":\{\},"typed":\{"v":1,"kind":"values","standard":"c","schema":"s","values":\{\}\}/);
  assert.match(sql, /'a', \(select jsonb_agg\(0\) from generate_series\(1, 9000\)\)/);
  const envelope = (b) => ({ v: 1, kind: 'values', standard: 'c', schema: 's', values: { a: Array(9000).fill(0), b } });
  assert.equal(pageBytes(envelope('x'.repeat(Number(fill)))), TYPED_MAX_SEND_BYTES);
  assert.equal(pageBytes(envelope('x'.repeat(Number(fill) + 1))), TYPED_MAX_SEND_BYTES + 1);
  // jsonb's text puts a space after every ':' and ','.
  const jsonbText = JSON.stringify(envelope('x'.repeat(Number(fill)))).replace(/,/g, ', ').replace(/":/g, '": ');
  assert.ok(jsonbText.length > TYPED_MAX_SEND_BYTES);
  // It measures the five members the page sends, never the row's other members.
  const values = definition('control_typed_follow_values');
  assert.match(values, /v_page := jsonb_build_object\('v', v_env->'v', 'kind', v_env->'kind', 'standard', v_env->'standard',\s+'schema', v_env->'schema', 'values', v_values\);/);
  assert.match(values, /if public\.production_typed_json_length\(v_page, false\) > 65536\s+and public\.production_typed_json_length\(v_page, true\) > 65536 then\s+return null;/);
  // The reader's bounds come first, and their walk stops past the bound.
  assert.ok(values.indexOf('production_typed_bounded(v_values)') < values.indexOf('octet_length(v_env::text) > 65536'));
  assert.match(definition('production_typed_bounded'), /from \(select walk\.v, walk\.d from walk limit 10001\) seen;/);
  assert.match(pageSource, /const typed: TypedValues = \{ v: TYPED_VERSION, kind: 'values', standard: OGRAF_STANDARD\.commit, schema: envelope\.schema, values \};/);
});

test('the retry: an output\'s beat follows again, never waiting on the head, and only a production with something listed', () => {
  assert.match(sql, /create trigger control_shows_typed_follow_beat\s+after update of output_seen_at on public\.control_shows\s+for each row when \(new\.output_seen_at is not null\)\s+execute function public\.control_typed_follow_beat\(\);/);
  const beat = definition('control_typed_follow_beat');
  assert.ok(beat.indexOf('production_typed_follows f where f.show_id = new.id') < beat.indexOf('for update nowait'), 'the lookup comes before any lock');
  assert.match(beat, /perform 1 from public\.control_heads h where h\.show_id = new\.id for update nowait;\n\s+exception when others then\n\s+return null;/);
  assert.match(beat, /perform public\.control_typed_follow_write\(new\.id, null\);/);
  // The self-check's burst: fifty commands fill the cap, the tree moves, nothing is written; the
  // cap's window passes and one beat writes the final value.
  assert.match(sql, /for v_i in 1\.\.50 loop\n\s+insert into public\.control_events \(show_id, graphic, msg\) values \(v_show, 'Other', '\{"t":"update","data":\{\}\}'\);/);
  assert.match(sql, /0142 self-check failed: a follow wrote past the cap/);
  assert.match(sql, /0142 self-check failed: the beat did not land the final value/);
  // Its own trigger on the temporary table is the real one's twin.
  assert.match(sql, /create trigger typed_follow_beat_check after update of output_seen_at on pg_temp\.typed_follow_beat_check\s+for each row when \(new\.output_seen_at is not null\)\s+execute function public\.control_typed_follow_beat\(\);/);
});

test('no new function is a client\'s', () => {
  for (const fn of ['production_typed_float(jsonb)', 'production_typed_fits(jsonb, jsonb, integer)', 'production_typed_number_length(double precision)', 'production_typed_json_length(jsonb, boolean)', 'production_typed_bounded(jsonb)', 'control_typed_follow_values(jsonb, jsonb, jsonb)', 'control_typed_follow_beat()']) {
    assert.ok(sql.includes(`revoke execute on function public.${fn} from public, anon, authenticated;`), fn);
  }
  assert.doesNotMatch(sql, /to anon|to authenticated/);
});

test('it passes the live-path gate as a change', () => {
  const verdict = classifyMigration('0142', 'typed_follow_retry', sql);
  assert.deepEqual(verdict.findings, []);
  assert.equal(verdict.livePath?.kind, 'change');
});
