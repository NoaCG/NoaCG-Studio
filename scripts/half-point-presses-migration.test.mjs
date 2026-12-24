// guards: supabase/migrations/0180_half_point_presses.sql, src/control/adjustedValue.ts
//
// A PRESS ON A SHARED NUMBER IS ADDED UP AS THE PAGE ADDS IT (#4151, #4083). Read off the
// migration's text, as scripts/list-presses-migration.test.mjs reads 0137. The migration's own
// self-check calls the functions; here its cases are run through the page's sum too, so the two
// cannot disagree on one of them.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { adjustedValue } from '../src/control/adjustedValue.ts';

const read = (name) => readFileSync(new URL(`../supabase/migrations/${name}.sql`, import.meta.url), 'utf8');
const sql = read('0180_half_point_presses');
const definition = (source, name) => {
  const start = source.indexOf(`create or replace function public.${name}(`);
  assert.ok(start >= 0, `${name} is defined`);
  return source.slice(start, source.indexOf('end $$;', start));
};

test("production_data_pressed is 0137's, line for line, but for the number press", () => {
  const now = definition(sql, 'production_data_pressed').split('\n');
  const old = definition(read('0137_list_presses'), 'production_data_pressed').split('\n');
  assert.deepEqual(old.filter((l) => !now.includes(l)).map((l) => l.trim()), ["return public.production_data_adjusted(p_old, (p_press->>'by')::numeric);"]);
  assert.equal(now.filter((l) => !old.includes(l)).length, 2);
});

test('every number case the migration checks gives the same on the page', () => {
  const cases = [...sql.matchAll(/^ {6}\((?:'(.*?)'(?:::jsonb)?|(null)),\s+'(\{"by".*?\})'(?:::jsonb)?,\s+'(.*?)'(?:::jsonb)?\),?$/gm)];
  assert.ok(cases.length >= 17, `${cases.length} cases read`);
  for (const [, old, , press, want] of cases) {
    const { by, min } = JSON.parse(press);
    assert.equal(adjustedValue(old === undefined ? undefined : JSON.parse(old), by, min ?? undefined), String(JSON.parse(want)), `${old} by ${press}`);
  }
});
