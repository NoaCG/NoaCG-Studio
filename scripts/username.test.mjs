// guards: src/backend/usernameRules.ts, supabase/migrations/0141_usernames.sql, supabase/migrations/0148_usernames_live_path.sql
//
// A USERNAME EACH ACCOUNT CHOOSES (#798). The client's rules answer before a round trip; the
// database is the authority (0141's check constraint and case-insensitive unique index, called in
// its own self-check and walked as two accounts in e2e/configured/account.spec.ts). Here the two
// copies of the alphabet are held equal, the fallback order is pinned, and the file is held to the
// migration gate: additive, and off the live path as it shipped (no live page read the table then;
// 0148 declares it live once the production page reads it, #3283).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { USERNAME_PATTERN, usernameProblem, shownName } from '../src/backend/usernameRules.ts';

const { classifyMigration } = await import('./db-push.mjs');
const sql = readFileSync(new URL('../supabase/migrations/0141_usernames.sql', import.meta.url), 'utf8');

test('a username is 3 to 20 letters, digits or underscore', () => {
  for (const ok of ['ana', 'Ana_1', 'a'.repeat(20), '___', 'ABC123']) assert.equal(usernameProblem(ok), null, ok);
  for (const bad of ['', 'ab', 'a'.repeat(21), 'a b', 'ana!', 'ana.b', 'ana-b', 'äni', 'a@b.c']) {
    assert.match(usernameProblem(bad) ?? '', /3 to 20 letters, digits or _/, bad);
  }
});

test('the database check says exactly what the client pattern says', () => {
  const check = sql.match(/check \(username ~ '([^']+)'\)/);
  assert.ok(check, 'the table has a shape check');
  assert.equal(check[1], USERNAME_PATTERN.source);
});

test('names are unique ignoring case, and only the owner writes their own row', () => {
  assert.match(sql, /create unique index if not exists usernames_lower_key on public\.usernames \(lower\(username\)\);/);
  assert.match(sql, /revoke all on table public\.usernames from public, anon, authenticated;/);
  for (const verb of ['insert', 'update', 'delete']) {
    assert.match(sql, new RegExp(`create policy usernames_${verb}_own on public\\.usernames for ${verb} to authenticated`));
  }
  assert.match(sql, /0141 self-check failed: a second spelling of a name was accepted/);
});

test('the username is shown first, then the name given to that surface', () => {
  assert.equal(shownName('ana_1', 'Ana Karlsson'), 'ana_1');
  assert.equal(shownName(null, 'Ana Karlsson'), 'Ana Karlsson');
  assert.equal(shownName(undefined, 'Ana'), 'Ana');
  assert.equal(shownName('  ', 'Ana'), 'Ana');
});

test('the migration is additive and off the live path, which 0148 joins later', () => {
  const verdict = classifyMigration('0141', 'usernames', sql);
  assert.deepEqual(verdict.findings, []);
  assert.equal(verdict.livePath.is, false);
});

test('0148 declares usernames live-path as an add, and passes every gate', () => {
  const declared = readFileSync(new URL('../supabase/migrations/0148_usernames_live_path.sql', import.meta.url), 'utf8');
  const verdict = classifyMigration('0148', 'usernames_live_path', declared);
  assert.deepEqual(verdict.findings, []);
  assert.equal(verdict.livePath.kind, 'add');
  assert.deepEqual(verdict.livePath.statements.flatMap((s) => s.names), ['usernames']);
});
