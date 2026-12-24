// guards: supabase/migrations/0185_audience_changes.sql
//
// Static guards on migration 0185, the inbox's read of what changed (issue #4150). Its self-check
// makes the calls; these hold what it cannot: every write to a message leaves a time the read finds
// it by, and the read answers the whole list's columns.

import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';
import { classifyMigration, livePathProblem } from './db-push.mjs';

const dir = new URL('../supabase/migrations/', import.meta.url);
const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
const all = await Promise.all(files.map((f) => readFile(new URL(f, dir), 'utf8')));
const sql = all[files.indexOf('0185_audience_changes.sql')];

/** Each function's body as the last migration that creates it leaves it. */
const latest = new Map();
for (const text of all)
  for (const [body, name] of text.matchAll(/create (?:or replace )?function public\.(\w+)\([\s\S]*?end \$\$;/g)) latest.set(name, body);

test('every function that changes a message stamps the time it changed', () => {
  const writers = [...latest].flatMap(([name, body]) =>
    [...body.matchAll(/update public\.audience_submissions[\s\S]*?;/g)].map(([statement]) => ({ name, statement })));
  assert.deepEqual([...new Set(writers.map((w) => w.name))].sort(), ['audience_operator_settle', 'audience_update']);
  for (const { name, statement } of writers) assert.match(statement, /moderated_at = now\(\)/, `${name}: ${statement}`);
});

test('it answers the columns of audience_list, and never the device', () => {
  const columns = [...latest.get('audience_list').matchAll(/(\w+) (?:uuid|timestamptz|text|boolean)[,\n]/g)].map((m) => m[1]);
  const body = latest.get('audience_changes');
  const answered = [...body.matchAll(/'(\w+)', m\.\1/g)].map((m) => m[1]);
  assert.equal(columns.length, 16);
  assert.deepEqual(answered, columns);
  assert.doesNotMatch(body.replace(/--.*$/gm, ''), /device_token/);
});

test('functions only: it passes the live-path gate', () => {
  const classified = classifyMigration('0185', 'audience_changes', sql);
  assert.equal(classified.blocked, false, JSON.stringify(classified.findings));
  assert.equal(classified.livePath.is, true);
  assert.equal(livePathProblem(classified), null);
});
