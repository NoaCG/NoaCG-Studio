// guards: scripts/hosted-like.mjs, .github/workflows/hosted-latency.yml
//
// The hosted-like local mode (issue #2684, row E): the proxy adds the latency it says, in order,
// and the size cap's rule and SQL are what the workflow relies on. The cap against a real stack is
// proven on every hosted-latency run by `hosted-like.mjs cap-selfcheck`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { INSTALL_SQL, REFUSAL, UNINSTALL_SQL, flagSql, median, overCap, startDelayProxy, timeReads, PROBE_PATH, MB, FREE_PLAN_DB_MB } from './hosted-like.mjs';

/** A stand-in for PostgREST that answers at once. */
async function stand(status = 200) {
  const server = createServer((req, res) => res.writeHead(status, { 'content-type': 'application/json' }).end('[]'));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { port: server.address().port, close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) };
}

test('a request through the proxy gains twice the delay, and a direct one does not', async () => {
  const s = await stand();
  const proxy = await startDelayProxy({ target: { host: '127.0.0.1', port: s.port }, delayMs: 60 });
  try {
    const direct = await timeReads(`http://127.0.0.1:${s.port}`, {}, 5);
    const far = await timeReads(`http://127.0.0.1:${proxy.port}`, {}, 5);
    assert.ok(direct.median < far.median - 80, `direct ${direct.median} ms against proxied ${far.median} ms`);
    assert.ok(far.median >= 110 && far.median < 400, `proxied median ${far.median} ms, expected about 120`);
  } finally {
    await proxy.close();
    await s.close();
  }
});

test('the proxy keeps the order of many chunks and passes the end of the stream', async () => {
  const echo = net.createServer((socket) => socket.pipe(socket));
  await new Promise((r) => echo.listen(0, '127.0.0.1', r));
  const proxy = await startDelayProxy({ target: { host: '127.0.0.1', port: echo.address().port }, delayMs: 5 });
  try {
    const client = net.connect(proxy.port, '127.0.0.1');
    const sent = Array.from({ length: 200 }, (_, i) => `${i},`).join('');
    let got = '';
    client.on('data', (b) => { got += b; });
    for (const part of sent.match(/.{1,7}/g)) client.write(part);
    await new Promise((r) => setTimeout(r, 300));
    client.end();
    await new Promise((r) => client.on('close', r));
    assert.equal(got, sent);
  } finally {
    await proxy.close();
    await new Promise((r) => echo.close(r));
  }
});

test('a response the server closes the connection after still arrives whole', async () => {
  // Connection: close, as an error page or a websocket close frame followed by FIN: the server's
  // close must not throw away the bytes the proxy is still holding.
  const server = createServer((req, res) => res.writeHead(200, { connection: 'close', 'content-type': 'text/plain' }).end('hello'));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const proxy = await startDelayProxy({ target: { host: '127.0.0.1', port: server.address().port }, delayMs: 50 });
  try {
    const r = await fetch(`http://127.0.0.1:${proxy.port}/`);
    assert.equal(await r.text(), 'hello');
  } finally {
    await proxy.close();
    await new Promise((r) => server.close(r));
  }
});

test('the probe refuses to time a refusal', async () => {
  const s = await stand(401);
  try {
    await assert.rejects(timeReads(`http://127.0.0.1:${s.port}`, {}, 3), /answered 401/);
  } finally {
    await s.close();
  }
});

test('the cap is the free plan size, and only a database over it latches', () => {
  assert.equal(FREE_PLAN_DB_MB, 500);
  assert.equal(overCap(500 * MB, 500 * MB), false);
  assert.equal(overCap(500 * MB + 1, 500 * MB), true);
  assert.equal(median([5, 1, 3]), 3);
  assert.equal(median([4, 1, 3, 2]), 3);
});

test('the refusal is PostgREST pre-request SQL that raises 25006 on writes only, once flagged', () => {
  assert.match(INSTALL_SQL, /alter role authenticator set pgrst\.db_pre_request = 'hosted_like\.refuse_writes'/);
  assert.match(INSTALL_SQL, /notify pgrst, 'reload config'/);
  // A GET runs read-only in PostgREST, so reads pass over the cap, as on a read-only project.
  assert.match(INSTALL_SQL, /current_setting\('transaction_read_only'\) = 'off' and \(select over_cap from hosted_like\.cap\)/);
  assert.match(INSTALL_SQL, /errcode = '25006'/);
  // The message's apostrophe is doubled, or the function does not compile.
  assert.ok(INSTALL_SQL.includes(REFUSAL.replace(/'/g, "''")));
  assert.ok(!INSTALL_SQL.includes(`'${REFUSAL}'`));
  for (const role of ['anon', 'authenticated', 'service_role']) assert.match(INSTALL_SQL, new RegExp(`execute on function hosted_like\\.refuse_writes\\(\\) to [^;]*${role}`));
  assert.match(UNINSTALL_SQL, /reset pgrst\.db_pre_request/);
  assert.equal(flagSql(true), 'update hosted_like.cap set over_cap = true;');
  assert.equal(PROBE_PATH, '/rest/v1/documents?select=id&limit=1');
});

test('hosted-latency.yml runs the suite in this mode, with no staging secret', () => {
  const wf = readFileSync(new URL('../.github/workflows/hosted-latency.yml', import.meta.url), 'utf8');
  const order = ['./.github/actions/configured-stack', 'hosted-like.mjs up', 'hosted-like.mjs probe', 'hosted-like.mjs cap-selfcheck', 'npm run test:e2e:live', 'hosted-like.mjs verdict', 'hosted-like.mjs down', 'configured-stack.mjs down'];
  let at = -1;
  for (const step of order) {
    const i = wf.indexOf(step, at + 1);
    assert.ok(i > at, `${step} must follow ${order[order.indexOf(step) - 1] ?? 'the start'}`);
    at = i;
  }
  assert.doesNotMatch(wf, /secrets\.STAGING_/);
  assert.doesNotMatch(wf, /NOACG_CONFIGURED_TARGET/);
});
