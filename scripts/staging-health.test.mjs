// guards: scripts/staging-health.mjs
//
// The staging health check a phase 9 soak runs first (issue #2684 step 4): a fast staging passes,
// a slow one is refused in plain words, and a refusal from the server is never timed as health.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { HEALTHY_MEDIAN_MS, measureStaging, median, requireHealthyStaging, verdict } from './staging-health.mjs';
import { measured } from './measured.mjs';

/** A stand-in for PostgREST that answers each request after `delayMs` with `status`. */
async function stand(delayMs, status = 200) {
  const seen = [];
  const server = createServer((req, res) => {
    seen.push({ url: req.url, key: req.headers.apikey });
    setTimeout(() => res.writeHead(status, { 'content-type': 'application/json' }).end('[]'), delayMs);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  return { url: `http://127.0.0.1:${port}`, seen, close: () => new Promise((r) => server.close(r)) };
}

test('median of odd and even lists', () => {
  assert.equal(median([5, 1, 3]), 3);
  assert.equal(median([4, 1, 3, 2]), 3);
});

test('a fast staging passes and every probe reads team_productions with the key', async () => {
  const s = await stand(5);
  try {
    const r = await requireHealthyStaging({ url: s.url, key: 'k', tries: 5 });
    assert.equal(r.samples.length, 5);
    assert.ok(r.median < HEALTHY_MEDIAN_MS);
    assert.equal(s.seen.length, 6); // one warm-up, five timed
    assert.ok(s.seen.every((x) => x.url === '/rest/v1/team_productions?select=id&limit=1' && x.key === 'k'));
    measured(s.seen.length, 'probe requests');
  } finally {
    await s.close();
  }
});

test('a slow staging is refused with the plain message', async () => {
  const s = await stand(150);
  try {
    await assert.rejects(requireHealthyStaging({ url: s.url, key: 'k', tries: 3, limitMs: 100 }), (e) => {
      assert.match(e.message, /^Staging is not healthy enough to soak: a small request took \d+ ms \(the median of 3\), above 100 ms\./);
      assert.match(e.message, /Let staging rest/);
      return true;
    });
  } finally {
    await s.close();
  }
});

test('a request past the timeout counts as the timeout, not as an error', async () => {
  const s = await stand(300);
  try {
    const r = await measureStaging({ url: s.url, key: 'k', tries: 2, timeoutMs: 50 });
    assert.deepEqual(r.samples, [50, 50]);
  } finally {
    await s.close();
  }
});

test('a server error or a closed port counts as the slowest answer, so it is refused in plain words', async () => {
  const s = await stand(1, 503);
  try {
    const r = await measureStaging({ url: s.url, key: 'k', tries: 2, timeoutMs: 700 });
    assert.deepEqual(r.samples, [700, 700]);
  } finally {
    await s.close();
  }
  const closed = await stand(1);
  await closed.close();
  await assert.rejects(requireHealthyStaging({ url: closed.url, key: 'k', tries: 2, timeoutMs: 700 }), /^Error: Staging is not healthy enough to soak/);
});

test('a refused probe throws instead of reading as healthy', async () => {
  const s = await stand(1, 401);
  try {
    await assert.rejects(measureStaging({ url: s.url, key: 'k', tries: 2 }), /probe was refused \(401\)/);
  } finally {
    await s.close();
  }
});

test('no URL or key is an error, not a pass', async () => {
  await assert.rejects(measureStaging({ url: '', key: 'k' }), /not set/);
});

test('verdict: at the limit passes, above it refuses', () => {
  assert.equal(verdict(HEALTHY_MEDIAN_MS, 15), null);
  assert.match(verdict(HEALTHY_MEDIAN_MS + 1, 15) ?? '', /above 400 ms/);
});
