// guards: src/control/httpSend.ts, src/control/controlSend.ts, src/model/controlCue.ts, src/control/playoutLink.ts, src/control/takeBlockers.ts, src/control/oscMarks.ts
//
// AN HTTP CUE'S TAKE (issue #3151), run in Node: what one press sends and why it would not, the
// record an older or newer build keeps unchanged, the row's summary, and the page's call to the
// Bridge - nothing for an unpaired browser or an old Bridge, one request per press, and a device's
// error, a refusal and a timeout each reported as what they are, never swallowed.

import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

const { httpBlocker, httpNote, httpRequest, httpRowSummary, httpTake } = await import('../src/control/httpSend.ts');
const { controlBlocker, controlRowSummary } = await import('../src/control/controlSend.ts');
const { controlFrozen, controlKeep, controlReadOnly, httpControlProblem, readControl } = await import('../src/model/controlCue.ts');
const { takeBlockerFor } = await import('../src/control/takeBlockers.ts');
const { forgetBridges, sendHttp } = await import('../src/control/playoutLink.ts');
const { createOscMarks, oscTags } = await import('../src/control/oscMarks.ts');

const control = (extra = {}) => ({ v: 1, kind: 'http', method: 'POST', url: ' http://192.168.1.50:8080/api/scene?id=goal ', body: '{"go":true}', ...extra });
const http = (id, extra = {}) => ({ id, sourceId: '', source: 'control', label: id, values: {}, control: control(), ...extra });

test('a press sends the method, URL and body as they stand, under its own send id', () => {
  const built = httpRequest(http('Goal'), 'page-1:1:Goal');
  assert.deepEqual(built, { ok: true, device: '192.168.1.50:8080', request: { sendId: 'page-1:1:Goal', method: 'POST', url: 'http://192.168.1.50:8080/api/scene?id=goal', body: '{"go":true}' } });
  // A GET never carries the body it may still hold from an earlier method; an empty body is none.
  assert.deepEqual(httpRequest(http('G', { control: control({ method: 'GET' }) }), 's').request, { sendId: 's', method: 'GET', url: 'http://192.168.1.50:8080/api/scene?id=goal' });
  assert.equal('body' in httpRequest(http('E', { control: control({ body: '' }) }), 's').request, false);
});

test('the cue names its own problem before a Take', () => {
  assert.equal(httpBlocker(http('L'), true), null);
  assert.match(httpBlocker(http('L', { control: control({ url: '' }) }), true), /Enter the URL/);
  assert.match(httpBlocker(http('L', { control: control({ url: '192.168.1.50/go' }) }), true), /http:\/\//);
  assert.match(httpBlocker(http('L', { control: control({ url: 'ftp://192.168.1.50/' }) }), true), /http:\/\//);
  assert.match(httpBlocker(http('L', { control: control({ url: 'http://me:pw@192.168.1.50/' }) }), true), /user name or password/);
  assert.match(httpBlocker(http('L', { control: control({ url: 'http://[fe80::1]:8080/go' }) }), true), /IPv6/);
  assert.match(httpBlocker(http('L', { control: control({ body: 'x'.repeat(8193) }) }), true), /longer than 8192 bytes/);
  assert.equal(httpControlProblem(control({ method: 'GET', body: 'x'.repeat(9000) })), null, 'a GET sends no body, so its size does not matter');
  assert.match(httpBlocker(http('L'), false), /Connect NoaCG Bridge in Playout settings to send HTTP cues/);
  assert.equal(httpRequest(http('L', { control: control({ url: '' }) }), 'x').ok, false);
  // The page's one blocker picks the rules by kind, and a Take refusal carries it.
  assert.equal(controlBlocker(http('L'), [], true), null);
  assert.match(controlBlocker(http('L', { control: control({ url: '' }) }), [], true), /Enter the URL/);
  const ctx = { cues: [], members: new Map(), graphicOf: () => null, itemOf: () => null, controlBlocker: (c) => controlBlocker(c, [], true) };
  assert.match(takeBlockerFor(http('L', { control: control({ url: '' }) }), ctx), /Enter the URL/);
});

test('an HTTP record is read here; one this build cannot read is kept whole and never sent', () => {
  assert.equal(readControl(control()).kind, 'http');
  assert.equal(readControl(control({ method: 'TRACE' })), null);
  assert.equal(readControl(control({ body: 5 })), null);
  const later = http('L', { control: { v: 1, kind: 'midi', note: 60 } });
  assert.equal(controlReadOnly(later), true);
  assert.match(controlBlocker(later, [], true), /newer version/);
  // The write gate: an HTTP cue's request changes only through its writer.
  const show = { cues: [http('L')] };
  const kept = controlKeep(show);
  assert.equal(controlFrozen(kept, show), null);
  assert.match(controlFrozen(kept, { cues: [http('L', { control: control({ url: 'http://10.0.0.1/' }) })] }), /not saved/);
  const next = control({ url: 'http://10.0.0.1/' });
  assert.equal(controlFrozen(kept, { cues: [http('L', { control: next })] }, new Set(), new Map([['L', JSON.stringify(next)]])), null);
});

test('the row and the note say what was sent and what the device answered', () => {
  assert.equal(httpRowSummary(http('L')), 'POST 192.168.1.50:8080/api/scene?id=goal');
  assert.equal(controlRowSummary(http('L', { control: control({ url: '' }) }), []), 'POST no URL');
  assert.equal(httpNote('Goal', '192.168.1.50:8080', { state: 'sent', to: '192.168.1.50:8080', status: 204, repeat: false }), '✓ Goal: 192.168.1.50:8080 answered 204');
  assert.equal(httpNote('Goal', 'd', { state: 'answered', detail: '192.168.1.50:8080 answered 404 Not Found.' }), 'Goal: 192.168.1.50:8080 answered 404 Not Found.');
  assert.equal(httpNote('Goal', 'd', { state: 'refused', detail: '8.8.8.8 is on the internet.' }), 'Goal was not sent: 8.8.8.8 is on the internet.');
});

test('a device error marks the row FAILED, and a sent mark says what the device answered', async () => {
  const marks = createOscMarks(() => 0, () => {});
  await marks.send('L', 'take', async () => ({ ok: false, failed: true, note: 'answered 404' }));
  const [failed] = oscTags(marks.part.get().L, false);
  assert.equal(failed.text, 'FAILED');
  assert.match(failed.title, /: answered 404$/);
  assert.equal(failed.testid, 'cue-osc-failed');
  await marks.send('L', 'take', async () => ({ ok: true, note: '✓', receipt: '192.168.1.50 answered 200.' }));
  assert.match(oscTags(marks.part.get().L, false)[0].title, /answered 200\.$/);
});

test('one press is one send under a fresh id, and each outcome becomes the mark it should', async () => {
  const sent = [];
  let n = 0;
  const io = (result) => ({ sendId: (cueId) => `p:${++n}:${cueId}`, send: async (request) => (sent.push(request), result) });
  assert.deepEqual(await httpTake(http('Goal'), 'Take', 'take', io({ state: 'sent', to: '192.168.1.50:8080', status: 200, repeat: false })),
    { ok: true, note: '✓ Goal: 192.168.1.50:8080 answered 200', receipt: '192.168.1.50:8080 answered 200.' });
  assert.deepEqual(sent.map((r) => [r.sendId, r.method, r.url, r.body]), [['p:1:Goal', 'POST', 'http://192.168.1.50:8080/api/scene?id=goal', '{"go":true}']]);
  assert.deepEqual(await httpTake(http('Goal'), 'Take', 'take', io({ state: 'answered', detail: '192.168.1.50:8080 answered 404.' })),
    { ok: false, note: 'Goal: 192.168.1.50:8080 answered 404.', failed: true });
  assert.deepEqual(await httpTake(http('Goal'), 'Take', 'take', io({ state: 'uncertain', detail: 'Send uncertain. Check the device.' })),
    { ok: false, note: 'Goal: Send uncertain. Check the device.', uncertain: true });
  assert.deepEqual(await httpTake(http('Goal'), 'Take', 'take', io({ state: 'refused', detail: 'Nothing is listening at 192.168.1.50:8080.' })),
    { ok: false, note: 'Goal was not sent: Nothing is listening at 192.168.1.50:8080.' });
  assert.equal(sent.length, 4, 'one request per press, never a retry');
  // Nothing is sent for a cue that cannot go, nor for Out: an HTTP cue has no On Out request.
  assert.match((await httpTake(http('B', { control: control({ url: '' }) }), 'Take', 'take', io({ state: 'sent' }))).note, /^Take was not sent: B: Enter the URL/);
  assert.match((await httpTake(http('Goal'), 'Out', 'out', io({ state: 'sent' }))).note, /no On Out request/);
  assert.equal(sent.length, 4);
});

test("Companion's 204 (no button there) is a failed press; 204 from any other address is success", async () => {
  const take = (url, method = 'POST', status = 204) =>
    httpTake(http('Key', { control: { v: 1, kind: 'http', method, url } }), 'Take', 'take', { sendId: () => 's', send: async () => ({ state: 'sent', to: '127.0.0.1:8000', status, repeat: false }) });
  const place = 'http://127.0.0.1:8000/api/location/2/0/-1';
  assert.deepEqual(await take(`${place}/press`), { ok: false, failed: true, note: 'Key: Companion has no button at page 2, row 0, column -1. Nothing was pressed.' });
  assert.equal((await take(`${place}/down/?x=1`)).failed, true);
  assert.equal((await take(`${place}/press`, 'POST', 200)).ok, true);
  for (const other of ['http://127.0.0.1:8000/api/custom-variable/a/value', 'http://192.168.1.50/api/go', 'http://192.168.1.50/x/api/location/1/0/0/press', `${place}/step`]) assert.equal((await take(other)).ok, true, other);
  assert.equal((await take(`${place}/press`, 'PUT')).ok, true);
});

// ── The page's call to the Bridge ──────────────────────────────────────────────────────────────

function fakeBridge(reply, { features = ['osc', 'http'] } = {}) {
  const calls = [];
  const old = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url, body: init.body ? JSON.parse(init.body) : null });
    if (url.endsWith('/health')) return new Response(JSON.stringify({ ok: true, agent: 'noacg-bridge', v: 2, version: '0.14.0', adapters: ['casparcg'], features }));
    return reply(init);
  };
  return { calls, restore: () => (globalThis.fetch = old) };
}

const paired = { agentUrl: 'http://127.0.0.1:8899', agentToken: 'tok' };
const request = { sendId: 'p:1:L', method: 'POST', url: 'http://192.168.1.50/go', body: 'go' };
const sends = (f) => f.calls.filter((c) => c.url.endsWith('/http'));

test('an unpaired browser asks nothing; an old Bridge is named and sent nothing', async () => {
  forgetBridges();
  const none = fakeBridge(() => new Response('{}'));
  try {
    assert.equal((await sendHttp({ agentUrl: '', agentToken: '' }, request)).state, 'no-bridge');
    assert.equal(none.calls.length, 0);
  } finally {
    none.restore();
  }
  forgetBridges();
  const old = fakeBridge(() => new Response('{}'), { features: ['osc'] });
  try {
    const r = await sendHttp(paired, request);
    assert.equal(r.state, 'no-bridge');
    assert.match(r.detail, /too old to send HTTP cues/);
    assert.equal(sends(old).length, 0);
  } finally {
    old.restore();
  }
});

test('one press is one /http request, and each answer is reported as what it is', async () => {
  const cases = [
    [{ ok: true, v: 2, sent: { to: '192.168.1.50:80', status: 200 } }, { state: 'sent', to: '192.168.1.50:80', status: 200, repeat: false }],
    [{ ok: false, v: 2, error: { hop: 'target', code: 'refused', detail: '192.168.1.50:80 answered 500.', raw: '500' } }, { state: 'answered', detail: '192.168.1.50:80 answered 500.' }],
    [{ ok: false, v: 2, error: { hop: 'agent', code: 'refused', detail: '8.8.8.8 is on the internet.' } }, { state: 'refused', detail: '8.8.8.8 is on the internet.' }],
    [{ ok: false, v: 2, error: { hop: 'target', code: 'unreachable', detail: 'Nothing is listening at 192.168.1.50:80.' } }, { state: 'refused', detail: 'Nothing is listening at 192.168.1.50:80.' }],
    [{ ok: false, v: 2, error: { hop: 'agent', code: 'uncertain', detail: 'The device may have acted.' } }, { state: 'uncertain', detail: 'The device may have acted.' }],
  ];
  for (const [reply, outcome] of cases) {
    forgetBridges();
    const f = fakeBridge(() => new Response(JSON.stringify(reply)));
    try {
      assert.deepEqual(await sendHttp(paired, request), outcome);
      assert.deepEqual(sends(f).map((c) => c.body), [request]);
    } finally {
      f.restore();
    }
  }
});

test('a page timeout is uncertain and is never resent', async () => {
  forgetBridges();
  const slow = fakeBridge((init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))));
  try {
    assert.deepEqual(await sendHttp(paired, request), { state: 'uncertain', detail: 'Send uncertain. Check the device.' });
    assert.equal(sends(slow).length, 1);
  } finally {
    slow.restore();
  }
});
