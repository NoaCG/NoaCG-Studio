// guards: src/control/publishedRead.ts, src/control/publishNewGraphics.ts, src/control/publishRevision.ts
//
// A PAGE READS THE PUBLICATION FROM THE HEAD (#2670, fix plan step 2). With partial writes on and
// the head the publication's (its `ver` is the row's `published_ver`, 0120), a page reads keys of
// the payload from it and never names `output`; a stale head (a whole publish moved the stamp)
// reads the stamp and the keys again from `output` in one statement. The whole payload is the head
// with its parts composed by the server. With partial writes off a page reads `output` in one
// statement, as before (the switch is the head's kill switch).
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

test('with partial writes off the keys come from output in one statement, as before', async () => {
  const sb = client([{ data: { ver: VER, cues: [] }, error: null }]);
  await readPublishedKeys(sb, 'p', ['cues'], { inParts: false });
  assert.deepEqual(sb.requests.map(selected), ['ver:published_ver, cues:output->cues']);
  const sb2 = client([{ data: { output: {}, panel: [] }, error: null }]);
  await readPublishedOutput(sb2, 'p', false);
  assert.deepEqual(sb2.requests.map(selected), ['output, panel']);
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

  // Stale, or the server could not compose (a part gone, an older server): output as stored.
  for (const answers of [
    [{ data: { ver: VER, head: { ...head, ver: { n: 2 } }, panel: [] }, error: null }],
    [{ data: { ver: VER, head, panel: [] }, error: null }, { data: null, error: null }],
    [{ data: { ver: VER, head, panel: [] }, error: null }, { data: null, error: { code: 'PGRST202', message: 'no function' } }],
  ]) {
    const whole = { output: { v: 1, graphics: [] }, panel: [] };
    const sb2 = client([...answers, { data: whole, error: null }]);
    assert.deepEqual((await readPublishedOutput(sb2, 'p', true)).data, whole);
    assert.equal(selected(sb2.requests.at(-1)), 'output, panel');
  }
});
