// HTTP CUE OUT through NoaCG Bridge (issue #3151): `POST /http` against a real local HTTP server as
// the fake receiver. The receiver records every request it got, so each test asserts the exact
// method, path, headers and body that reached the device, and that a refused send reached nothing.

import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { casparcgAdapter } from '../dist/playout/adapters/casparcg.js';
import { HTTP_ANSWER_MS, HTTP_MAX_BODY_BYTES, HttpCueSender, bodyType, httpRequestProblem } from '../dist/playout/httpCue.js';
import { OSC_BURST, OscSender, SendBucket } from '../dist/playout/osc.js';
import { createBridgeServer } from '../dist/playout/server.js';

/** A device that answers HTTP: records each request, answers `answer(req)` or, with `silent`,
 *  never answers at all. */
async function receiver({ status = 200, silent = false } = {}) {
  const got = [];
  const server = createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      got.push({ method: req.method, url: req.url, headers: req.headers, body });
      if (silent) return;
      res.writeHead(status, status === 302 ? { Location: '/elsewhere' } : {});
      res.end('ok');
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return {
    port: server.address().port,
    got,
    close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }),
  };
}

async function withBridge(fn, extra = {}) {
  const server = createBridgeServer({ token: 'secret-token', origins: ['https://noacg.studio'], adapters: [casparcgAdapter], version: '0.0.0-test', ...extra }, () => {});
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    await fn(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((r) => server.close(r));
  }
}

const post = async (base, body, token = 'secret-token') => {
  const res = await fetch(`${base}/http`, { method: 'POST', headers: { Origin: 'https://noacg.studio', Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
};

test('POST /http sends the exact request once per send id, with no CasparCG anywhere', async () => {
  const device = await receiver();
  try {
    await withBridge(async (base) => {
      const health = await (await fetch(`${base}/health`)).json();
      assert.ok(health.features.includes('http'));

      const press = { sendId: 'press-1', method: 'POST', url: `http://127.0.0.1:${device.port}/api/scene/go?at=5`, body: '{"scene":"Goal"}' };
      const first = await post(base, press);
      assert.deepEqual(first.body, { ok: true, v: health.v, sent: { to: `127.0.0.1:${device.port}`, status: 200 } });
      assert.equal(device.got.length, 1);
      const [got] = device.got;
      assert.equal(got.method, 'POST');
      assert.equal(got.url, '/api/scene/go?at=5');
      assert.equal(got.body, '{"scene":"Goal"}');
      assert.equal(got.headers['content-type'], 'application/json');
      assert.equal(got.headers.host, `127.0.0.1:${device.port}`);

      const again = await post(base, press);
      assert.equal(again.body.repeat, true);
      assert.equal(device.got.length, 1, 'a repeated delivery of one press sends nothing');

      await post(base, { sendId: 'press-2', method: 'GET', url: `http://localhost:${device.port}/ping` });
      assert.equal(device.got.length, 2, 'a new press is a new send');
      assert.deepEqual([device.got[1].method, device.got[1].url, device.got[1].body], ['GET', '/ping', '']);
      assert.equal(device.got[1].headers.host, `localhost:${device.port}`, 'the device sees the name in the URL');
    });
  } finally {
    await device.close();
  }
});

test('refused before anything is sent: bad URLs, bodies, public, broadcast and metadata addresses', async () => {
  const device = await receiver();
  try {
    await withBridge(async (base) => {
      const url = `http://127.0.0.1:${device.port}/go`;
      assert.equal((await post(base, { sendId: 'x0', method: 'POST', url }, 'nope')).status, 401);
      for (const [i, bad] of [
        { method: 'POST', url: `ftp://127.0.0.1:${device.port}/go` },
        { method: 'POST', url: `http://user:pw@127.0.0.1:${device.port}/go` },
        { method: 'POST', url: 'not a url' },
        { method: 'TRACE', url },
        { method: 'GET', url, body: 'x' },
        { method: 'POST', url, body: 'x'.repeat(HTTP_MAX_BODY_BYTES + 1) },
      ].entries()) {
        assert.equal((await post(base, { sendId: `bad-${i}`, ...bad })).status, 400, JSON.stringify(bad).slice(0, 80));
      }
      const internet = await post(base, { sendId: 'x1', method: 'GET', url: 'http://8.8.8.8/' });
      assert.equal(internet.body.error.code, 'refused');
      assert.match(internet.body.error.detail, /on the internet\. This NoaCG Bridge sends HTTP/);
      const bcast = await post(base, { sendId: 'x2', method: 'GET', url: 'http://192.168.1.255/' });
      assert.match(bcast.body.error.detail, /broadcast/);
      for (const [i, ip] of ['169.254.169.254', '169.254.170.2', '100.100.100.200'].entries()) {
        const metadata = await post(base, { sendId: `x3-${i}`, method: 'GET', url: `http://${ip}/latest/meta-data/` });
        assert.match(metadata.body.error.detail, /metadata/, ip);
      }
      const v6 = await post(base, { sendId: 'x4', method: 'GET', url: `http://[::1]:${device.port}/` });
      assert.match(v6.body.error.detail, /IPv6/);
      assert.equal(device.got.length, 0, 'nothing reached the device');
    });
  } finally {
    await device.close();
  }
});

test('a device that answers an error is reported with its status; a redirect is not followed', async () => {
  for (const status of [404, 500, 302]) {
    const device = await receiver({ status });
    try {
      await withBridge(async (base) => {
        const r = await post(base, { sendId: `s${status}`, method: 'POST', url: `http://127.0.0.1:${device.port}/go`, body: 'go' });
        assert.equal(r.body.ok, false);
        assert.equal(r.body.error.hop, 'target');
        assert.equal(r.body.error.code, 'refused');
        assert.match(r.body.error.raw, new RegExp(`^${status} `));
        assert.match(r.body.error.detail, new RegExp(`answered ${status}`));
        assert.equal(device.got.length, 1, 'sent once, never followed or retried');
        assert.equal(device.got[0].headers['content-type'], 'text/plain; charset=utf-8');
      });
    } finally {
      await device.close();
    }
  }
});

test('an unreachable device is reported as not sent, never swallowed', async () => {
  const gone = await receiver();
  const port = gone.port;
  await gone.close();
  await withBridge(async (base) => {
    const r = await post(base, { sendId: 'closed', method: 'POST', url: `http://127.0.0.1:${port}/go` });
    assert.equal(r.body.ok, false);
    assert.equal(r.body.error.code, 'unreachable');
    assert.match(r.body.error.detail, /Nothing is listening/);
  });
});

test('a failed secure connection is not sent, and says why', async () => {
  const device = await receiver();
  try {
    await withBridge(async (base) => {
      // https to a plain HTTP device: the handshake fails before any request is written.
      const r = await post(base, { sendId: 'tls', method: 'GET', url: `https://127.0.0.1:${device.port}/` });
      assert.equal(r.body.ok, false);
      assert.notEqual(r.body.error.code, 'uncertain');
      assert.match(r.body.error.detail, /secure connection/);
    });
  } finally {
    await device.close();
  }
});

test('a device that takes the request and never answers is uncertain, not "not sent"', async () => {
  const device = await receiver({ silent: true });
  try {
    await withBridge(async (base) => {
      const started = Date.now();
      const r = await post(base, { sendId: 'silent', method: 'POST', url: `http://127.0.0.1:${device.port}/go`, body: 'go' });
      assert.equal(r.body.ok, false);
      assert.equal(r.body.error.code, 'uncertain');
      assert.match(r.body.error.detail, /may have acted/);
      assert.ok(Date.now() - started < HTTP_ANSWER_MS + 1000, 'the Bridge answers within its deadline');
      assert.equal(device.got.length, 1);
    });
  } finally {
    await device.close();
  }
});

test('OSC and HTTP cues share one flood limit', async () => {
  let now = 1_000;
  const bucket = new SendBucket(() => now);
  const osc = new OscSender(false, { now: () => now, resolve: async (h) => h, send: async () => {} }, bucket);
  const http = new HttpCueSender(false, { now: () => now, resolve: async (h) => h, send: async () => ({ status: 200, statusText: 'OK' }) }, bucket);
  const sends = [];
  for (let i = 0; i < OSC_BURST; i++) {
    sends.push(i % 2
      ? osc.send({ sendId: `o${i}`, host: '192.168.1.40', port: 8830, address: '/go', args: [] })
      : http.send({ sendId: `h${i}`, method: 'GET', url: 'http://192.168.1.40/go' }));
  }
  assert.ok((await Promise.all(sends)).every((r) => r.ok));
  const over = await http.send({ sendId: 'over', method: 'GET', url: 'http://192.168.1.40/go' });
  assert.match(over.error.message, /Too many/);
  now += 1000;
  assert.equal((await http.send({ sendId: 'later', method: 'GET', url: 'http://192.168.1.40/go' })).ok, true);
});

test('the request rules and the body type', () => {
  assert.equal(httpRequestProblem('POST', 'http://192.168.1.40:8080/go', '{}'), null);
  assert.match(httpRequestProblem('GET', 'http://x/', 'a'), /GET request has no body/);
  assert.match(httpRequestProblem('POST', `http://x/${'a'.repeat(2048)}`), /longer than/);
  assert.equal(bodyType(' {"a":1} '), 'application/json');
  assert.equal(bodyType('[1,2]'), 'application/json');
  assert.equal(bodyType('{not json'), 'text/plain; charset=utf-8');
  assert.equal(bodyType('go'), 'text/plain; charset=utf-8');
});
