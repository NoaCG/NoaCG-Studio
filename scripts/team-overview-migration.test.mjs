// guards: supabase/migrations/0192_team_overview.sql, src/backend/teams.ts, src/backend/teamProductions.ts
//
// Static guards on migration 0192, a page's teams in one read (issue #4318). It must answer what the
// page's three plain selects answer and leave the deciding to their policies; that it does, for every
// kind of account, is walked in e2e/configured/teams.spec.ts.

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { classifyMigration, livePathProblem } from './db-push.mjs';

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');
const sql = await read('supabase/migrations/0192_team_overview.sql');
const code = sql.replace(/--[^\n]*/g, '');

test('it runs with the caller\'s rights, so the policies decide every row', () => {
  assert.match(code, /language sql security invoker set search_path = '' stable/);
  assert.doesNotMatch(code, /security definer/);
  assert.match(code, /revoke all on function public\.team_overview\(\) from public, anon;/);
  assert.match(code, /grant execute on function public\.team_overview\(\) to authenticated;/);
});

test('it answers the columns and the order of the page\'s own selects', async () => {
  const client = `${await read('src/backend/teams.ts')}\n${await read('src/backend/teamProductions.ts')}`;
  for (const table of ['teams', 'team_members', 'team_productions']) {
    const [, columns, order] = client.match(new RegExp(`\\.from\\('${table}'\\)\\s*\\.select\\('([^'(]+)'\\)\\s*\\.order\\('(\\w+)', \\{ ascending: true \\}\\)`));
    const [, built, alias, by] = code.match(new RegExp(`jsonb_agg\\(jsonb_build_object\\(([^)]*)\\) order by (\\w)\\.(\\w+)\\)(?:(?!jsonb_agg)[^;])*?from public\\.${table} \\w\\s+where`));
    const answered = [...built.matchAll(/'(\w+)', (\w)\.(\w+)/g)].map(([, key, from, column]) => { assert.equal(from, alias); assert.equal(column, key); return key; });
    assert.deepEqual(answered, columns.split(', '), table);
    assert.equal(by, order, table);
  }
});

test('one new name: it passes the live-path gate', () => {
  const classified = classifyMigration('0192', 'team_overview', sql);
  assert.equal(classified.blocked, false, JSON.stringify(classified.findings));
  assert.equal(livePathProblem(classified), null);
});
