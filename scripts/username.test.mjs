// guards: src/backend/usernameRules.ts, src/backend/usernameWatch.ts, src/backend/username.ts, supabase/migrations/0141_usernames.sql, supabase/migrations/0148_usernames_live_path.sql
//
// A USERNAME EACH ACCOUNT CHOOSES (#798). The client's rules answer before a round trip; the
// database is the authority (0141's check constraint and case-insensitive unique index, called in
// its own self-check and walked as two accounts in e2e/configured/account.spec.ts). Here the two
// copies of the alphabet are held equal, the fallback order is pinned, and the file is held to the
// migration gate: additive, and off the live path as it shipped (no live page read the table then;
// 0148 declares it live once the production page reads it, #3283).
import test, { mock } from 'node:test';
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

const { watchUsernames, USERNAMES_EVERY_MS, USERNAMES_RETRY_MS } = await import('../src/backend/usernameWatch.ts');

test('the usernames watch re-asks on a schedule, retries a failed read and keeps the last answer', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const flush = () => new Promise((r) => setImmediate(r));
    const answers = [new Map([['a', 'ana']]), null, new Map([['a', 'ana']]), new Map([['a', 'ana_2']]), new Map()];
    let reads = 0;
    const seen = [];
    const { stop } = watchUsernames(async () => answers[reads++], (names) => seen.push([...names]));
    await flush();
    assert.equal(reads, 1);
    assert.deepEqual(seen, [[['a', 'ana']]]);
    // Nothing more until the interval.
    mock.timers.tick(USERNAMES_EVERY_MS - 1);
    await flush();
    assert.equal(reads, 1);
    mock.timers.tick(1);
    await flush();
    // The read failed: the last answer stays, and the retry comes sooner.
    assert.equal(reads, 2);
    assert.equal(seen.length, 1);
    mock.timers.tick(USERNAMES_RETRY_MS);
    await flush();
    // The same names again are not handed over a second time.
    assert.equal(reads, 3);
    assert.equal(seen.length, 1);
    // A name changed elsewhere arrives at the next interval, and a cleared one after it.
    mock.timers.tick(USERNAMES_EVERY_MS);
    await flush();
    assert.deepEqual(seen.at(-1), [['a', 'ana_2']]);
    mock.timers.tick(USERNAMES_EVERY_MS);
    await flush();
    assert.deepEqual(seen.at(-1), []);
    // Failures in a row wait twice as long each time, up to the interval.
    stop();
    reads = 0;
    const failing = watchUsernames(async () => { reads++; return null; }, () => assert.fail('no answer'));
    failing.poke();
    await flush();
    assert.equal(reads, 1, 'a poke during a read that fails asks nothing more');
    await flush();
    for (const [wait, total] of [[USERNAMES_RETRY_MS, 2], [USERNAMES_RETRY_MS * 2, 3], [USERNAMES_RETRY_MS * 4, 4], [USERNAMES_EVERY_MS, 5], [USERNAMES_EVERY_MS, 6]]) {
      mock.timers.tick(wait - 1);
      failing.poke();
      await flush();
      assert.equal(reads, total - 1, 'a poke while reads fail keeps the backoff');
      mock.timers.tick(1);
      await flush();
      assert.equal(reads, total);
    }
    failing.stop();
    reads = 5;
    // Stopped, it asks nothing more.
    stop();
    mock.timers.tick(USERNAMES_EVERY_MS * 3);
    await flush();
    assert.equal(reads, 5);
  } finally {
    mock.timers.reset();
  }
});

test('a poke asks at once and restarts the interval; the same answer is not handed over again', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const flush = () => new Promise((r) => setImmediate(r));
    const answers = [new Map([['a', 'ana']]), new Map([['a', 'ana']]), new Map([['a', 'ana_2']]), new Map([['a', 'ana_2']])];
    let reads = 0;
    const seen = [];
    const w = watchUsernames(async () => answers[reads++], (names) => seen.push([...names]));
    await flush();
    w.poke();
    await flush();
    assert.equal(reads, 2);
    assert.equal(seen.length, 1, 'an unchanged answer renders nothing');
    w.poke();
    await flush();
    assert.deepEqual(seen.at(-1), [['a', 'ana_2']]);
    // The interval runs from the poke's answer.
    mock.timers.tick(USERNAMES_EVERY_MS - 1);
    await flush();
    assert.equal(reads, 3);
    mock.timers.tick(1);
    await flush();
    assert.equal(reads, 4);
    w.stop();
    w.poke();
    await flush();
    assert.equal(reads, 4, 'a stopped watch ignores a poke');
  } finally {
    mock.timers.reset();
  }
});

test('a poke during a read asks once more when that read answers', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const flush = () => new Promise((r) => setImmediate(r));
    let release;
    let reads = 0;
    const seen = [];
    const w = watchUsernames(async () => {
      reads++;
      if (reads === 1) await new Promise((r) => { release = r; });
      return new Map([['a', reads === 1 ? 'old' : 'new']]);
    }, (names) => seen.push([...names]));
    await flush();
    w.poke();
    w.poke();
    release();
    await flush();
    await flush();
    assert.equal(reads, 2, 'one more read, however many pokes');
    assert.deepEqual(seen.at(-1), [['a', 'new']]);
    w.stop();
  } finally {
    mock.timers.reset();
  }
});
