// guards: supabase/migrations/0211_two_decimals_kept.sql, src/control/adjustedValue.ts
//
// A SHARED NUMBER KEEPS TWO WRITTEN DECIMALS AS THE PAGE'S OWN SUM DOES (#5383). Read off the
// migration's text, as scripts/half-point-presses-migration.test.mjs reads 0180. The migration's own
// self-check calls the function; its cases are run through the page's sum here.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { adjustedValue } from '../src/control/adjustedValue.ts';

const read = (name) => readFileSync(new URL(`../supabase/migrations/${name}.sql`, import.meta.url), 'utf8');
const sql = read('0211_two_decimals_kept');
const moved = (source) => {
  const start = source.indexOf('create or replace function public.production_data_moved(');
  return source.slice(start, source.indexOf('end $$;', start)).split('\n');
};

test("production_data_moved is 0180's, line for line, but for the two decimals", () => {
  const now = moved(sql);
  const old = moved(read('0180_half_point_presses'));
  assert.deepEqual(old.filter((l) => !now.includes(l)), []);
  assert.deepEqual(now.filter((l) => !old.includes(l)).map((l) => l.trim()).filter((l) => !l.startsWith('--')), [
    'if length(coalesce(v_read[2], v_read[3])) = 2 and v_read[4] is null and scale(v_to) < 2 then',
    'v_to := round(v_to, 2);',
    'end if;',
  ]);
});

test('every case the migration checks gives the same on the page', () => {
  const cases = [...sql.matchAll(/^ {6}\((?:'(.*?)'(?:::jsonb)?|(null)),\s+'(\{"by".*?\})'(?:::jsonb)?,\s+'(.*?)'(?:::jsonb)?\),?$/gm)];
  assert.ok(cases.length >= 28, `${cases.length} cases read`);
  for (const [, old, , press, want] of cases) {
    const { by, min } = JSON.parse(press);
    assert.equal(adjustedValue(old === undefined ? undefined : JSON.parse(old), by, min), String(JSON.parse(want)), `${old} by ${press}`);
  }
});
