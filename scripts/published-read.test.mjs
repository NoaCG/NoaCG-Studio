// guards: src/control/publishedRead.ts, src/control/publishNewGraphics.ts, src/control/publishRevision.ts
//
// A PAGE READS THE PUBLICATION FROM THE HEAD (#2670, fix plan step 2). With partial writes on and
// the head the publication's (its `ver` is the row's `published_ver`, 0120), a page reads keys of
// the payload from it and never names `output`; a stale head (a whole publish moved the stamp)
// reads the stamp and the keys again from `output` in one statement. The whole payload is the head
// with its parts composed by the server. Since 0134 a publish in parts no longer writes `output`, so
// with partial writes off a page still answers a current head (the switch says how publishes are
// written, the stamp which copy is current); it reads the head and `output` in one statement, so a
// row without a current head costs one round trip, as before.
//
// A recording client stands in for supabase-js: each request is the chain of calls made on it.

import assert from 'node:assert/strict';
import test from 'node:test';
import './lib/tsResolve.mjs';

const { readPublishedKeys, readPublishedOutput } = await import('../src/control/publishedRead.ts');
const ON = { inParts: true };

/** Answers each request with the next of `answers` ({ data, error }) and records its calls. */
function client(answers) {
  const requests = [];
  const answer = () => answers.shift() ?? { data: null, error: null };
  return {
    requests,
    rpc: async (name, args) => {
      requests.push([['rpc', name, args]]);
      return answer();
    },
    from(table) {
      const calls = [['from', table]];
      requests.push(calls);
      const chain = new Proxy({}, {
        get(_, name) {
          if (name === 'then') return (resolve) => resolve(answer());
          return (...args) => { calls.push([name, ...args]); return chain; };
        },
      });
      return chain;
    },
  };
}

const selected = (calls) => calls.find(([m]) => m === 'select')?.[1] ?? '';
const VER = { n: 3, at: 't', h: 'h3', g: { G: 'dg' } };

test('keys come from a current head in one read that never names output', async () => {
  const sb = client([{ data: { ver: VER, hver: { ...VER }, scenes: [{ id: 's' }], published_rev: 7 }, error: null }]);
  const { data } = await readPublishedKeys(sb, 'p', ['scenes'], { ...ON, columns: 'published_rev' });
  assert.deepEqual(data, { ver: VER, scenes: [{ id: 's' }], published_rev: 7 });
  assert.equal(sb.requests.length, 1);
  assert.equal(selected(sb.requests[0]), 'ver:published_ver, hver:published_head->ver, scenes:published_head->scenes, published_rev');
});

test('a stale head reads the stamp, keys and columns again from output in one statement', async () => {
  const newer = { ...VER, n: 4 };
  const sb = client([
    { data: { ver: VER, hver: { n: 2 }, scenes: [{ id: 'head' }], published_rev: 7 }, error: null },
    { data: { ver: newer, scenes: [{ id: 'output' }], published_rev: 8 }, error: null },
  ]);
  const { data } = await readPublishedKeys(sb, 'p', ['scenes'], { ...ON, columns: 'published_rev' });
  // One publication: what the second statement read, not the first read's stamp with its keys.
  assert.deepEqual(data, { ver: newer, scenes: [{ id: 'output' }], published_rev: 8 });
  assert.equal(selected(sb.requests[1]), 'ver:published_ver, scenes:output->scenes, published_rev');
  // No stamp at all is not current either; a row gone by the second read is no row.
  const sb2 = client([{ data: { ver: null, hver: null, cues: [] }, error: null }, { data: null, error: null }]);
  assert.equal((await readPublishedKeys(sb2, 'p', ['cues'], ON)).data, null);
});

test('with partial writes off one statement reads both, and a current head wins over output', async () => {
  const OFF = { inParts: false };
  const select = 'ver:published_ver, hver:published_head->ver, h_cues:published_head->cues, cues:output->cues, panel';
  // The head is current (publishes in parts, then the switch turned off): its keys, never the stale output's.
  const sb = client([{ data: { ver: VER, hver: { ...VER }, h_cues: [{ id: 'head' }], cues: [{ id: 'stale' }], panel: [] }, error: null }]);
  assert.deepEqual((await readPublishedKeys(sb, 'p', ['cues'], { ...OFF, columns: 'panel' })).data, { ver: VER, cues: [{ id: 'head' }], panel: [] });
  assert.deepEqual(sb.requests.map(selected), [select]);
  // A whole publish wrote last: output's keys.
  const sb2 = client([{ data: { ver: VER, hver: { n: 2 }, h_cues: [{ id: 'head' }], cues: [{ id: 'output' }], panel: [] }, error: null }]);
  assert.deepEqual((await readPublishedKeys(sb2, 'p', ['cues'], { ...OFF, columns: 'panel' })).data, { ver: VER, cues: [{ id: 'output' }], panel: [] });
  assert.equal(sb2.requests.length, 1);
  // An instance before 0120 (no head): output alone, as before.
  const noHead = { code: '42703', message: 'column control_shows.published_head does not exist' };
  const sb3 = client([{ data: null, error: noHead }, { data: { ver: VER, cues: [] }, error: null }]);
  assert.deepEqual((await readPublishedKeys(sb3, 'p', ['cues'], OFF)).data, { ver: VER, cues: [] });
  assert.equal(selected(sb3.requests[1]), 'ver:published_ver, cues:output->cues');
  // Behind 0118 (no published_ver): the error as it is, for the caller's own fallback.
  const behind = { code: '42703', message: 'column control_shows.published_ver does not exist' };
  assert.deepEqual((await readPublishedKeys(client([{ data: null, error: behind }]), 'p', ['cues'], OFF)).error, behind);
});

test('with partial writes off the whole payload is composed from a current head, else output from the same read', async () => {
  const head = { v: 1, graphics: [{ key: 'G', p: 'dG', g: 'dg' }], ver: VER };
  const inline = [{ key: 'G', html: '<p></p>' }];
  const sb = client([{ data: { ver: VER, head, panel: [], output: { v: 1, stale: true } }, error: null }, { data: inline, error: null }]);
  assert.deepEqual((await readPublishedOutput(sb, 'p', false)).data, { output: { ...head, graphics: inline }, panel: [] });
  assert.equal(selected(sb.requests[0]), 'ver:published_ver, head:published_head, panel, output');
  const whole = { v: 1, graphics: [] };
  const sb2 = client([{ data: { ver: VER, head: null, panel: [], output: whole }, error: null }]);
  assert.deepEqual((await readPublishedOutput(sb2, 'p', false)).data, { output: whole, panel: [] });
  assert.equal(sb2.requests.length, 1);
});

test('an error is answered as it is, so a caller\'s own fallback sees it', async () => {
  const behind = { code: '42703', message: 'column control_shows.published_ver does not exist' };
  const sb = client([{ data: null, error: behind }]);
  assert.deepEqual((await readPublishedKeys(sb, 'p', ['scenes'], ON)).error, behind);
  assert.equal(sb.requests.length, 1);
  // The payload's own stamp, as such a caller then asks.
  const sb2 = client([{ data: { ver: VER, scenes: [] }, error: null }]);
  await readPublishedKeys(sb2, 'p', ['scenes'], { ...ON, stamp: 'output->ver' });
  assert.equal(selected(sb2.requests[0]), 'ver:output->ver, scenes:output->scenes');
});

test('the whole payload is a current head with its parts composed by the server, else output', async () => {
  const head = { v: 1, cues: [{ id: 'c' }], graphics: [{ key: 'G', p: 'dG', g: 'dg' }], ver: VER };
  const inline = [{ key: 'G', assets: [{ path: 'a.png', data: 'data:image/png;base64,AAAA' }] }];
  const sb = client([{ data: { ver: VER, head, panel: [{ key: 'G' }] }, error: null }, { data: inline, error: null }]);
  const { data } = await readPublishedOutput(sb, 'p', true);
  assert.deepEqual(data, { output: { ...head, graphics: inline }, panel: [{ key: 'G' }] });
  assert.equal(selected(sb.requests[0]), 'ver:published_ver, head:published_head, panel');
  assert.deepEqual(sb.requests[1][0], ['rpc', 'control_compose_graphics', { p_show: 'p', p_refs: head.graphics }]);

  // Stale: output as stored.
  const whole = { output: { v: 1, graphics: [] }, panel: [] };
  const stale = client([{ data: { ver: VER, head: { ...head, ver: { n: 2 } }, panel: [] }, error: null }, { data: whole, error: null }]);
  assert.deepEqual((await readPublishedOutput(stale, 'p', true)).data, whole);
  assert.equal(selected(stale.requests.at(-1)), 'output, panel');
  // Current but not composed (a part gone, the call refused): an error, never the older output (0134).
  for (const answer of [{ data: null, error: null }, { data: null, error: { code: 'PGRST202', message: 'no function' } }]) {
    const sb2 = client([{ data: { ver: VER, head, panel: [] }, error: null }, answer, { data: whole, error: null }]);
    const got = await readPublishedOutput(sb2, 'p', true);
    assert.equal(got.data, null);
    assert.ok(got.error);
    assert.equal(sb2.requests.length, 2);
  }
});
