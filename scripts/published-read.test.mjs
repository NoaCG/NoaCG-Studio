// guards: src/control/publishedRead.ts, src/control/publishNewGraphics.ts, src/control/publishRevision.ts
//
// A PAGE READS THE PUBLICATION FROM THE HEAD (#2670, fix plan step 2). While the head is the
// publication's (its `ver` is the row's `published_ver`, 0120), a page reads keys of the payload
// from it and never names `output`; a stale head (a whole publish moved the stamp) reads `output`.
// The whole payload is the head with its parts composed by the server. An instance with no head
// column (behind 0120) reads `output`, from then on without asking for the head again.
//
// A recording client stands in for supabase-js: each request is the chain of calls made on it.

import assert from 'node:assert/strict';
import test from 'node:test';
import './lib/tsResolve.mjs';

let copy = 0;
/** A fresh copy of the module, so the per-page fallback starts unset in each test. */
const load = () => import(`../src/control/publishedRead.ts?copy=${copy++}`);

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
  const { readPublishedKeys } = await load();
  const sb = client([{ data: { ver: VER, hver: { ...VER }, scenes: [{ id: 's' }], published_rev: 7 }, error: null }]);
  const { data } = await readPublishedKeys(sb, 'p', ['scenes'], { columns: 'published_rev' });
  assert.deepEqual(data, { ver: VER, scenes: [{ id: 's' }], published_rev: 7 });
  assert.equal(sb.requests.length, 1);
  assert.equal(selected(sb.requests[0]), 'ver:published_ver, hver:published_head->ver, scenes:published_head->scenes, published_rev');
});

test('a stale head reads the keys from output, and keeps the stamp and columns of the first read', async () => {
  const { readPublishedKeys } = await load();
  const sb = client([
    { data: { ver: VER, hver: { n: 2 }, scenes: [{ id: 'head' }], published_rev: 7 }, error: null },
    { data: { scenes: [{ id: 'output' }] }, error: null },
  ]);
  const { data } = await readPublishedKeys(sb, 'p', ['scenes'], { columns: 'published_rev' });
  assert.deepEqual(data, { ver: VER, scenes: [{ id: 'output' }], published_rev: 7 });
  assert.equal(selected(sb.requests[1]), 'scenes:output->scenes');
  // No stamp at all is not current either.
  const sb2 = client([{ data: { ver: null, hver: null, cues: [] }, error: null }, { data: { cues: [{ id: 'c' }] }, error: null }]);
  assert.deepEqual((await readPublishedKeys(sb2, 'p', ['cues'])).data.cues, [{ id: 'c' }]);
});

test('an instance with no head column reads output, once asked and never again', async () => {
  const { readPublishedKeys } = await load();
  const missing = { data: null, error: { code: '42703', message: 'column control_shows.published_head does not exist' } };
  const sb = client([missing, { data: { ver: VER, cues: [] }, error: null }, { data: { ver: VER, cues: [] }, error: null }]);
  await readPublishedKeys(sb, 'p', ['cues']);
  await readPublishedKeys(sb, 'p', ['cues']);
  assert.deepEqual(sb.requests.map(selected), ['ver:published_ver, hver:published_head->ver, cues:published_head->cues', 'ver:published_ver, cues:output->cues', 'ver:published_ver, cues:output->cues']);
});

test('any other error is answered as it is, so a caller\'s own fallback sees it', async () => {
  const { readPublishedKeys } = await load();
  const behind = { code: '42703', message: 'column control_shows.published_ver does not exist' };
  const sb = client([{ data: null, error: behind }]);
  assert.deepEqual((await readPublishedKeys(sb, 'p', ['scenes'])).error, behind);
  assert.equal(sb.requests.length, 1);
  // The payload's own stamp, as such a caller then asks.
  const sb2 = client([{ data: { ver: VER, scenes: [] }, error: null }]);
  await readPublishedKeys(sb2, 'p', ['scenes'], { stamp: 'output->ver' });
  assert.equal(selected(sb2.requests[0]), 'ver:output->ver, scenes:output->scenes');
});

test('the whole payload is a current head with its parts composed by the server, else output', async () => {
  const { readPublishedOutput } = await load();
  const head = { v: 1, cues: [{ id: 'c' }], graphics: [{ key: 'G', p: 'dG', g: 'dg' }], ver: VER };
  const inline = [{ key: 'G', assets: [{ path: 'a.png', data: 'data:image/png;base64,AAAA' }] }];
  const sb = client([{ data: { ver: VER, head, panel: [{ key: 'G' }] }, error: null }, { data: inline, error: null }]);
  const { data } = await readPublishedOutput(sb, 'p');
  assert.deepEqual(data, { output: { ...head, graphics: inline }, panel: [{ key: 'G' }] });
  assert.equal(selected(sb.requests[0]), 'ver:published_ver, head:published_head, panel');
  assert.deepEqual(sb.requests[1][0], ['rpc', 'control_compose_graphics', { p_show: 'p', p_refs: head.graphics }]);

  // Stale, or the server could not compose (a part gone, an older server): output as stored.
  for (const answers of [
    [{ data: { ver: VER, head: { ...head, ver: { n: 2 } }, panel: [] }, error: null }],
    [{ data: { ver: VER, head, panel: [] }, error: null }, { data: null, error: null }],
    [{ data: { ver: VER, head, panel: [] }, error: null }, { data: null, error: { code: 'PGRST202', message: 'no function' } }],
  ]) {
    const whole = { output: { v: 1, graphics: [] }, panel: [] };
    const sb2 = client([...answers, { data: whole, error: null }]);
    assert.deepEqual((await readPublishedOutput(sb2, 'p')).data, whole);
    assert.equal(selected(sb2.requests.at(-1)), 'output, panel');
  }
});
