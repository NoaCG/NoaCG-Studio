// guards: src/output/payloadReader.ts, src/backend/supabase.ts
//
// THE OUTPUT'S WORKER READ ENDS ON SILENCE, NOT ON A CLOCK (#3551). The page asks its worker for the
// published copy, 6 to 20 MB. The read gives up as the main thread's own client does
// (`answeredFetch`): no headers within the first-byte bound, or no body bytes for the silence
// bound. A body still arriving is read once, however long it takes; an ask the page ends stops its
// fetch, and what that ask read is never kept. A parts read the cloud went quiet on goes straight to
// the main-thread read, without a whole read through the worker first (#3557). The page's `ask()` runs here against a worker that
// runs the real worker body in this process, on a clock the test moves.

import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

const { NO_ANSWER_MS, RESOLVE_FIRST_BYTE_MS } = await import('../src/backend/supabase.ts');

/** Lets the worker's messages and the stream's reads run: they wait on real turns, not the clock. */
const settle = async () => {
  for (let i = 0; i < 10; i += 1) await new Promise((r) => setImmediate(r));
};

/** Moves the clock a second at a time, letting each second's messages arrive. */
const pass = async (t, ms) => {
  for (; ms > 0; ms -= 1000) {
    t.mock.timers.tick(Math.min(ms, 1000));
    await settle();
  }
};

/**
 * A fresh reader module with a Worker that runs `readerMain` here, and a cloud the test answers by
 * hand: each request is kept with its signal, and answered with headers and a body sent in chunks.
 */
async function page(t, { deadWorker = false } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const kept = { self: globalThis.self, fetch: globalThis.fetch, Worker: globalThis.Worker, window: globalThis.window };
  t.after(() => Object.assign(globalThis, kept));
  const asked = [];
  globalThis.fetch = (url, init) =>
    new Promise((resolve, reject) => {
      const request = { fn: url.split('/rpc/')[1], args: JSON.parse(init.body), signal: init.signal };
      let controller;
      request.headers = (status = 200) => resolve(new Response(new ReadableStream({ start: (c) => (controller = c) }), { status }));
      request.send = (text) => controller.enqueue(new TextEncoder().encode(text));
      request.end = () => controller.close();
      // A reply already on its way when the ask ended: it ignores the abort and still arrives.
      request.late = (body) => resolve(new Response(JSON.stringify(body), { status: 200 }));
      request.ignoresAbort = false;
      init.signal.addEventListener('abort', () => {
        if (request.ignoresAbort) return;
        reject(new Error('aborted'));
        try {
          controller?.error(new Error('aborted'));
        } catch {
          /* already closed */
        }
      });
      asked.push(request);
    });
  const workers = [];
  globalThis.Worker = class {
    constructor() {
      workers.push(this);
      this.onmessage = null;
      if (deadWorker) return;
      this.scope = { onmessage: null, postMessage: (m) => setImmediate(() => !this.dead && this.onmessage?.({ data: structuredClone(m) })) };
      globalThis.self = this.scope;
      reader.readerMain();
    }
    postMessage(m) {
      if (this.scope) setImmediate(() => !this.dead && this.scope.onmessage({ data: structuredClone(m) }));
    }
    terminate() {
      this.dead = true;
    }
  };
  globalThis.window = globalThis;
  delete globalThis.__noacgWorkerReads;
  const reader = await import(`../src/output/payloadReader.ts?page=${Math.random()}`);
  return { reader, asked, workers };
}

const OUTPUT = { ver: { n: 3, h: 'v3' }, graphics: [{ key: 'A', html: '<p>A</p>' }] };

test('a slow body that keeps arriving past the minute is read once, and not started again', async (t) => {
  const { reader, asked } = await page(t);
  let answer = 'pending';
  reader.readPublishedOffThread('http://x', 'k', 's').then((a) => (answer = a));
  await settle();
  assert.equal(asked.length, 1);
  asked[0].headers();
  await settle();
  // Two minutes and more, a chunk every 20 s: well past the old 60 s for the whole read.
  const text = JSON.stringify({ output: OUTPUT });
  const chunks = text.match(/.{1,8}/g);
  for (const chunk of chunks) {
    await pass(t, 20_000);
    asked[0].send(chunk);
    await settle();
  }
  assert.ok(chunks.length * 20_000 > 120_000);
  assert.equal(answer, 'pending', 'still reading while the body arrives');
  asked[0].end();
  await settle();
  assert.deepEqual(answer, OUTPUT);
  assert.equal(asked.length, 1, 'read once: nobody started it again');
  assert.equal(globalThis.__noacgWorkerReads, 1, 'the worker answered, not the main thread');
});

test('a body that goes silent is given up at the silence bound, and not asked again', async (t) => {
  const { reader, asked } = await page(t);
  let answer = 'pending';
  reader.readPublishedOffThread('http://x', 'k', 's').then((a) => (answer = a));
  await settle();
  asked[0].headers();
  await settle();
  asked[0].send('{"output":');
  await settle();
  await pass(t, NO_ANSWER_MS - 1);
  assert.equal(answer, 'pending', 'a silence shorter than the bound is waited out');
  t.mock.timers.tick(2);
  await settle();
  assert.equal(answer, undefined, 'given up: the page reads on its own thread next');
  assert.ok(asked[0].signal.aborted, 'the request itself was ended');
  assert.equal(asked.length, 1, 'a cloud that went quiet is not asked again by the worker');
  // The worker gave a real answer (it went quiet), so it is still asked next time.
  reader.readPublishedOffThread('http://x', 'k', 's');
  await settle();
  assert.equal(asked.length, 2);
});

test('no headers within the first-byte bound ends the read', async (t) => {
  const { reader, asked } = await page(t);
  let answer = 'pending';
  reader.readPublishedOffThread('http://x', 'k', 's').then((a) => (answer = a));
  await settle();
  await pass(t, RESOLVE_FIRST_BYTE_MS - 1);
  assert.equal(answer, 'pending', 'a live worker waiting on a quiet cloud is not taken for dead');
  await pass(t, 2);
  assert.equal(answer, undefined);
  assert.ok(asked[0].signal.aborted);
  assert.equal(asked.length, 1);
});

test("an ended ask's fetch is stopped, and its late reply keeps nothing", async (t) => {
  const { reader, asked } = await page(t);
  const head = { ver: { n: 1, h: 'v1' }, graphics: [{ key: 'A', p: 'pa' }] };
  let first = 'pending';
  reader.readPublishedInParts('http://x', 'k', 's').then((a) => (first = a));
  await settle();
  asked[0].late({ head });
  await settle();
  assert.equal(asked[1].fn, 'control_output_parts');
  asked[1].ignoresAbort = true;
  // A new ask ends the one waiting: the page reads whole, and the worker stops the parts read.
  reader.readPublishedOffThread('http://x', 'k', 's');
  await settle();
  assert.equal(first, undefined, 'the ended ask answers nothing');
  assert.ok(asked[1].signal.aborted, "the ended ask's fetch was stopped");
  // Its reply arrives all the same, after the ask ended: the part must not be kept.
  asked[1].late({ pa: { key: 'A', html: '<p>A</p>' } });
  await settle();
  const whole = asked.find((r) => r.fn === 'control_output_resolve');
  whole.late({ output: OUTPUT });
  await settle();
  // The next parts read asks for the part again: the late reply wrote nothing the worker keeps.
  reader.readPublishedInParts('http://x', 'k', 's');
  await settle();
  asked.at(-1).late({ head });
  await settle();
  const again = asked.at(-1);
  assert.equal(again.fn, 'control_output_parts');
  assert.deepEqual(again.args.p_digests, ['pa']);
});

test('a worker that shows no sign of life is dropped, and the page reads on its own thread from then on', async (t) => {
  const { reader, workers } = await page(t, { deadWorker: true });
  let answer = 'pending';
  reader.readPublishedOffThread('http://x', 'k', 's').then((a) => (answer = a));
  await settle();
  await pass(t, 14_000);
  assert.equal(answer, 'pending', 'a few missed beats are not enough');
  await pass(t, 1_001);
  assert.equal(answer, undefined);
  assert.ok(workers[0].dead, 'the worker was ended');
  assert.equal(await reader.readPublishedOffThread('http://x', 'k', 's'), undefined);
  assert.equal(workers.length, 1, 'never started again');
});

test('#3557: a parts read the cloud went quiet on goes to the main-thread read after one bound, not two', async (t) => {
  const { reader, asked } = await page(t);
  let answer = 'pending';
  reader.readPublishedViaWorker('http://x', 'k', 's', true).then((a) => (answer = a));
  await settle();
  assert.equal(asked[0].fn, 'control_output_head');
  await pass(t, RESOLVE_FIRST_BYTE_MS - 1);
  assert.equal(answer, 'pending');
  await pass(t, 2);
  assert.equal(answer, undefined, 'given up at one bound: the page reads on its own thread next');
  assert.deepEqual(asked.map((r) => r.fn), ['control_output_head'], 'the whole copy is not asked of the worker');
  assert.equal(globalThis.__noacgWorkerReads, undefined, 'a failed read is not counted as a worker answer');
});

test('#3557: a parts read that failed otherwise still asks the worker for the whole copy', async (t) => {
  const { reader, asked } = await page(t);
  let answer = 'pending';
  reader.readPublishedViaWorker('http://x', 'k', 's', true).then((a) => (answer = a));
  await settle();
  // Two refused answers to the head: the parts read fails, not for silence.
  asked[0].headers(503);
  await settle();
  asked[1].headers(503);
  await settle();
  assert.deepEqual(asked.map((r) => r.fn), ['control_output_head', 'control_output_head', 'control_output_resolve']);
  asked[2].late({ output: OUTPUT });
  await settle();
  assert.deepEqual(answer, OUTPUT);
  assert.equal(globalThis.__noacgWorkerReads, 1);
});

test('#3557: a cloud that answered the head and then went quiet still asks the worker for the whole copy', async (t) => {
  const { reader, asked } = await page(t);
  let answer = 'pending';
  reader.readPublishedViaWorker('http://x', 'k', 's', true).then((a) => (answer = a));
  await settle();
  asked[0].late({ head: { ver: { n: 1, h: 'v1' }, graphics: [{ key: 'A', p: 'pa' }] } });
  await settle();
  assert.equal(asked[1].fn, 'control_output_parts');
  await pass(t, RESOLVE_FIRST_BYTE_MS + 1);
  // A blip, not a dead cloud: read whole off the main thread rather than parse it there.
  assert.equal(asked[2]?.fn, 'control_output_resolve');
  asked[2].late({ output: OUTPUT });
  await settle();
  assert.deepEqual(answer, OUTPUT);
});
