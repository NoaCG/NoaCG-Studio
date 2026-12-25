// THE CAPACITY SCRIPT (scripts/capacity-load.mjs), without a stack: what it says a number of shows
// asks for, the ids its seed and its requests must agree on, and that it refuses a hosted project.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { OUTPUT_READS, cpuSeconds, demand, ids, mintToken, pageReads, perMinute, phoneReads, seedSql, spread } from './capacity-load.mjs';

test('a show asks for what its pages, outputs, phones and presses add up to', () => {
  assert.equal(perMinute(phoneReads(true)), 12);
  assert.equal(perMinute(phoneReads(false)), 3);
  const quiet = demand({ shows: 60, pages: 2, outputs: 1, phones: 0, takeEvery: 0 });
  assert.equal(quiet.connections, 180);
  assert.equal(quiet.requestsPerSecond, 2 * perMinute(pageReads(false)) + perMinute(OUTPUT_READS));
  assert.equal(perMinute(pageReads(true)) - perMinute(pageReads(false)), 3.5);
  // A phone holds no socket, but makes both pages ask for messages; a press is one send and one
  // report from each output.
  const busy = demand({ shows: 60, pages: 2, outputs: 1, phones: 10, question: true, takeEvery: 10 });
  assert.equal(busy.connections, 180);
  assert.equal(busy.requestsPerSecond - quiet.requestsPerSecond, 10 * 12 + 2 * 3.5 + 6 * 2);
});

test('the seed writes the rows the requests name', () => {
  const sql = seedSql({ teams: 5, shows: 2 });
  const [prefix, n] = [ids.show(3).slice(0, -12), ids.show(3).slice(-12)];
  assert.equal(n, '000000000003');
  assert.ok(sql.includes(`'${prefix}' || k`));
  assert.ok(pageReads(true).find((r) => r.kind === 'control_shows').ask(3).path.endsWith(ids.show(3)));
  const tail = JSON.parse(pageReads(true).find((r) => r.kind === 'control_tail_seq').ask(3, { seq: 7 }).body);
  assert.deepEqual(tail, { p_slug: 'capctl3', p_after: 7, p_epoch: null });
  assert.ok(sql.includes("'capctl' || n"));
  // An open question only when asked for.
  assert.ok(!sql.includes('insert into public.audience_rounds'));
  assert.ok(seedSql({ teams: 1, question: true }).includes('insert into public.audience_rounds'));
});

test('the spread, a token and a container CPU reading', () => {
  assert.deepEqual(spread([4, 1, 3, 2]), { n: 4, p50: 2, p95: 4, p99: 4, max: 4 });
  assert.equal(spread([]).p50, null);
  const [head, body, mark] = mintToken('secret', ids.owner(1), 0).split('.');
  assert.equal(mark, createHmac('sha256', 'secret').update(`${head}.${body}`).digest('base64url'));
  assert.equal(JSON.parse(Buffer.from(body, 'base64url')).sub, ids.owner(1));
  const only = (want, text) => (path) => { if (!path.startsWith(want)) throw new Error('absent'); return text; };
  assert.equal(cpuSeconds('x', only('/sys/fs/cgroup/cpuacct', '2500000000')), 2.5);
  assert.equal(cpuSeconds('x', only('/sys/fs/cgroup/system.slice', 'usage_usec 1500000\nuser_usec 1')), 1.5);
});

test('it refuses a project that is not a stack on this machine', () => {
  const run = spawnSync(process.execPath, [fileURLToPath(new URL('./capacity-load.mjs', import.meta.url)), '--shows', '1'], {
    encoding: 'utf8',
    windowsHide: true,
    env: { PATH: process.env.PATH, VITE_SUPABASE_URL: 'https://example.supabase.co' },
  });
  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /must be a stack on this machine/);
});
