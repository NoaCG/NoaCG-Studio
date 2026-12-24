// guards: scripts/unused-files.sql
//
// The list of stored files nothing uses (#4047) is what a later cleanup is judged by, so a reference
// it misses costs a user their picture. Static assertions over the query text, like
// admin-report.test.mjs: offline, with no database.

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const sql = (await readFile(new URL('./unused-files.sql', import.meta.url), 'utf8')).replace(/--[^\n]*/g, '');

test('it is one statement that only reads', () => {
  assert.equal(sql.trim().split(';').filter((part) => part.trim()).length, 1);
  assert.match(sql.trim(), /^with /);
  assert.doesNotMatch(sql, /\b(insert|update|delete|truncate|drop|alter|create|grant|call|do)\s/i);
});

test('every public table is searched, never a list of names that a new table is missing from', () => {
  assert.match(sql, /where n\.nspname = 'public' and c\.relkind in \('r', 'p'\) and not c\.relispartition/);
  assert.match(sql, /regexp_matches\(t::text,/);
  assert.doesNotMatch(sql, /public\.(documents|control_|agent_|community_|team_productions)/);
});

test('a role that row security hides rows from is refused, not answered with too long a list', () => {
  assert.match(sql, /case when r\.rolsuper or r\.rolbypassrls then true\s+else \(r\.rolname \|\| '[^']+'\)::boolean end as sees_all/);
  assert.match(sql, /and reader\.sees_all\b/);
});

test('the name pattern finds every form of a stored name', () => {
  const pattern = new RegExp(sql.match(/regexp_matches\(t::text,\s*'([^']+)', 'g'\)/)[1], 'g');
  const id = '0f8fad5b-d9cb-469f-a165-70867728950e';
  const hash = 'ab'.repeat(32);
  const names = [`${id}/1a7c6dcf`, `${id}/s256-${hash}`, `${id}/audio-${hash}`, `${id}/doc-1/abc`, `team/${id}/1a7c6dcf-1200`];
  for (const name of names) {
    for (const form of [name, name.replaceAll('/', '\\/'), name.replaceAll('/', '\\\\/')]) {
      const found = [...`{"data": "spx-storage:${form}"}`.matchAll(pattern)].map((m) => m[1].replaceAll('\\', ''));
      assert.deepEqual(found, [name]);
    }
  }
  assert.deepEqual([...`{"hash": "${hash}"}`.matchAll(pattern)].map((m) => m[1]), [hash]);
});

test('the result carries no account or team id', () => {
  const report = sql.slice(sql.indexOf('select jsonb_pretty('));
  assert.ok(report.length > 100);
  assert.doesNotMatch(report, /\b(l\.name|f\.folder)\b|'folder'|select folder|\*(?!\))/);
});
