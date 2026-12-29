// guards: src/control/latePress.ts, src/control/hostedControl.ts, src/control/failedSends.ts, src/control/seqSend.ts, src/backend/reachable.ts
//
// A PINNED PLAY PRESSED WITHOUT A CONNECTION DOES NOT AIR LATER BY ITSELF (#4830,
// docs/work-specs/live-publishing/evidence/fix-4830.md). The failure cases of its table, on the real
// send module bundled with a stand-in backend (as scripts/held-press-busy.test.mjs does) and a
// mocked clock. The server here applies a press as control_send_seq does: step 6 skips a graphic a
// later press of the same page holds, and a press it already applied is a duplicate.

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after, afterEach, beforeEach, mock } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { rolldown } from 'rolldown';
import { rawSuffix } from './rolldown-raw.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(path.join(tmpdir(), 'late-press-'));
after(() => rmSync(dir, { recursive: true, force: true }));

const standIns = {
  name: 'stand-ins',
  resolveId(source) {
    if (/(^|\/)backend\/supabase(\.ts)?$/.test(source)) return '\0supabase';
    return /(^|\/)config$/.test(source) ? '\0config' : null;
  },
  load(id) {
    if (id === '\0supabase') return { code: 'export const getSupabase = async () => globalThis.__late.client; export const getSignedInSupabase = getSupabase;', moduleType: 'js' };
    return id === '\0config' ? { code: "export const loadBackendConfig = () => ({ url: 'https://backend.test', anonKey: 'k' }); export const isBackendConfigured = () => true;", moduleType: 'js' } : null;
  },
};
const entry = path.join(dir, 'entry.ts');
writeFileSync(entry, `export { controlShowBySlug, sendControlVerb, sendControlVerbs, stopSending } from ${JSON.stringify(path.join(root, 'src/control/hostedControl.ts'))};`);
const bundle = await rolldown({ input: entry, platform: 'node', plugins: [rawSuffix, standIns], logLevel: 'silent' });
const { output } = await bundle.generate({ format: 'esm', codeSplitting: false });
await bundle.close();
writeFileSync(`${entry}.mjs`, output[0].code);

const EPOCH = '00000000-0000-4000-8000-000000004830';
const SLUG = 'late-press';
const flush = async () => {
  for (let i = 0; i < 12; i += 1) await new Promise((r) => setImmediate(r));
};
/** Let `ms` pass, a tenth of a second at a time. */
const pass = async (ms) => {
  for (let t = 0; t < ms; t += 100) {
    mock.timers.tick(100);
    await flush();
  }
};
const listeners = new Map();
let net;
let loads = 0;
const realFetch = globalThis.fetch;

/** `answer`: what the server does with a send: 'apply', 'hang', 'lost' (applied, its answer lost),
 *  or an error row. `health`: 'yes', 'no-cors' (an opaque error page), 'hang' or 'fail'. */
beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  net = { online: true, wire: true, answer: 'apply', health: 'yes', asked: 0, copies: [], air: {}, log: [] };
  listeners.clear();
  globalThis.addEventListener = (type, run) => listeners.set(type, [...(listeners.get(type) ?? []), run]);
  globalThis.removeEventListener = (type, run) => listeners.set(type, (listeners.get(type) ?? []).filter((r) => r !== run));
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { get onLine() { return net.online; } } });
  const until = (signal) => new Promise((_, reject) => signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true }));
  globalThis.fetch = async (url, init) => {
    assert.match(String(url), /^https:\/\/backend\.test\/auth\/v1\/health$/);
    assert.deepEqual([init.mode, init.cache, init.credentials], ['no-cors', 'no-store', 'omit']);
    net.asked += 1;
    if (!net.online || net.health === 'fail') throw new TypeError('Failed to fetch');
    if (!net.wire || net.health === 'hang') return until(init.signal);
    return { type: 'opaque', status: 0 };
  };
  const heads = {};
  let rev = 1;
  const apply = ({ p_items: items, p_sender: s }) => {
    const touched = [...new Set(items.map((i) => i.graphic))];
    const summary = () => Object.fromEntries(touched.map((g) => [g, heads[g] ?? { rev: 1, on: false }]));
    if (touched.every((g) => heads[g]?.by === s.id && heads[g].press === s.press)) return { ok: true, duplicate: true, epoch: EPOCH, head: { graphics: summary() }, skipped: [] };
    const skipped = touched.filter((g) => heads[g]?.by === s.id && heads[g].press > s.press);
    for (const { graphic, msg } of items) {
      if (skipped.includes(graphic) || msg.t === 'cue') continue;
      if (msg.t === 'play') net.air[graphic] = true;
      if (msg.t === 'stop') net.air[graphic] = false;
      heads[graphic] = { rev: (rev += 1), on: !!net.air[graphic], by: s.id, press: s.press };
      net.log.push(`${msg.t} ${graphic}`);
    }
    return { ok: true, duplicate: false, epoch: EPOCH, head: { graphics: summary() }, skipped };
  };
  const send = async (args, signal) => {
    net.copies.push({ at: Date.now() - 1_000_000, t: args.p_items[0].msg.t });
    const lost = { data: null, error: { message: 'TypeError: Failed to fetch' }, status: 0 };
    if (!net.online) return lost;
    if (!net.wire || net.answer === 'hang' || net.hangs?.(args.p_items)) return until(signal);
    if (net.answer === 'lost') return apply(args), until(signal);
    if (net.answer !== 'apply') return net.answer;
    return { data: apply(args), error: null, status: 200 };
  };
  globalThis.__late = {
    client: {
      rpc(name, args) {
        let signal;
        const run = async () =>
          name === 'control_show_resolve' ? { data: { id: 'p', title: 'P', epoch: EPOCH, seq: 0, graphics: {} }, error: null, status: 200 }
          : name === 'control_send_seq' ? send(args, signal)
          : { data: null, error: { message: 'none', code: 'PGRST202' }, status: 404 };
        return { abortSignal(s) { signal = s; return this; }, then: (a, b) => run().then(a, b) };
      },
    },
  };
});
afterEach(() => {
  mock.timers.reset();
  globalThis.fetch = realFetch;
});

const offline = () => {
  net.online = false;
  for (const run of listeners.get('offline') ?? []) run();
};
const online = () => {
  net.online = true;
  for (const run of listeners.get('online') ?? []) run();
};
const page = async () => {
  const m = await import(`${pathToFileURL(`${entry}.mjs`).href}?page=${(loads += 1)}`);
  assert.equal((await m.controlShowBySlug(SLUG)).ok, true);
  const press = (items, more = {}) => {
    const p = { state: 'out' };
    m.sendControlVerb({ slug: SLUG, showId: null, items, ...more }).then(
      (sent) => Object.assign(p, { state: 'landed', sent }),
      (error) => Object.assign(p, { state: 'failed', error }),
    );
    return p;
  };
  const of = (t, ...graphics) => graphics.map((graphic) => ({ graphic, msg: { t } }));
  return {
    m,
    press,
    pinned: (graphic, more = {}) => press(of('play', graphic), { dropLate: 'play', ...more }),
    take: (graphic) => press(of('play', graphic)),
    out: (...graphics) => press(of('stop', ...graphics)),
    next: (graphic) => press(of('next', graphic)),
  };
};
const dropped = (p, sure) => {
  assert.equal(p.state, 'failed');
  assert.equal(p.error.dropped, true, p.error.message);
  assert.equal(p.error.unanswered === true, !sure, `sure: ${sure}`);
};

test('no network from before the press: dropped at about 4 s, surely not sent, and nothing airs when it returns', async () => {
  const p = await page();
  offline();
  const play = p.pinned('A');
  await pass(3900);
  assert.equal(play.state, 'out');
  await pass(300);
  dropped(play, true);
  assert.equal(net.asked, 0, 'a browser with no network is not asked to ask');
  await pass(18_000);
  online();
  await pass(20_000);
  assert.deepEqual(net.log, []);
  const again = p.pinned('A');
  await pass(200);
  assert.equal(again.state, 'landed');
  assert.deepEqual(net.log, ['play A']);
});

test('a drop shorter than 4 s loses nothing, and one that ends just before 4 s airs the press then', async () => {
  const p = await page();
  offline();
  const short = p.pinned('A');
  await pass(2000);
  online();
  await pass(1600);
  assert.equal(short.state, 'landed');
  offline();
  const late = p.pinned('B');
  await pass(3700);
  online();
  await pass(600);
  assert.equal(late.state, 'landed', 'the copy leaves at the 4 s check, not at 7.4 s');
  assert.deepEqual(net.log, ['play A', 'play B']);
});

test('requests that hang while the browser believes it is online: dropped by about 7 s, outcome unknown', async () => {
  const p = await page();
  net.wire = false;
  const play = p.pinned('A');
  await pass(6800);
  assert.equal(play.state, 'out');
  await pass(500);
  dropped(play, false);
  net.wire = true;
  await pass(20_000);
  assert.deepEqual(net.log, []);
});

test('a slow server that can be reached keeps the press: unanswered, a busy head, a gateway page without CORS headers', async () => {
  const p = await page();
  for (const [graphic, answer] of [
    ['A', 'hang'],
    ['B', { data: null, error: { message: 'lock timeout', code: '55P03' }, status: 500 }],
    ['C', { data: null, error: { message: 'TypeError: Failed to fetch' }, status: 0 }],
  ]) {
    net.answer = answer;
    const play = p.pinned(graphic);
    await pass(20_000);
    assert.equal(play.state, 'out', graphic);
    net.answer = 'apply';
    await pass(13_000);
    assert.equal(play.state, 'landed', graphic);
  }
  assert.deepEqual(net.log, ['play A', 'play B', 'play C'], 'each aired once');
});

test('a slow server at first, then the connection is lost: dropped at once when the browser says so, else at the next check', async () => {
  const p = await page();
  net.answer = 'hang';
  const told = p.pinned('A');
  await pass(10_000);
  offline();
  await pass(100);
  dropped(told, false);
  online();
  const silent = p.pinned('B');
  await pass(10_000);
  net.wire = false;
  await pass(7200);
  dropped(silent, false);
});

test('an attempt that started without network and ended after it returned proves nothing', async () => {
  const p = await page();
  const rpc = globalThis.__late.client.rpc;
  let end;
  globalThis.__late.client.rpc = (name, args) => (name !== 'control_send_seq' ? rpc(name, args) : { abortSignal() { return this; }, then: (a) => (end = () => a({ data: null, error: { message: 'Failed to fetch' }, status: 0 })) });
  offline();
  const play = p.pinned('A');
  await pass(1000);
  online();
  offline();
  end();
  globalThis.__late.client.rpc = rpc;
  await pass(3500);
  dropped(play, false);
});

test('a page that slept drops the press, whichever timer runs first, and sends nothing', async () => {
  const p = await page();
  offline();
  const play = p.pinned('A');
  await pass(1500);
  const before = net.copies.length;
  online();
  mock.timers.setTime(1_000_000 + 600_000);
  await flush();
  await pass(200);
  dropped(play, true);
  assert.equal(net.copies.length, before);
});

test('a press held back past 4 s before its first copy is checked first', async () => {
  const p = await page();
  net.health = 'hang';
  const play = p.pinned('A', { pressedAt: Date.now() - 6000 });
  await pass(3200);
  dropped(play, true);
  assert.equal(net.copies.length, 0);
  net.health = 'yes';
  const good = p.pinned('A', { pressedAt: Date.now() - 6000 });
  await pass(300);
  assert.equal(good.state, 'landed');
});

test('an Out before a dropped Play still lands, and a Next after them lands behind it', async () => {
  const p = await page();
  p.take('A');
  await pass(200);
  offline();
  const out = p.out('A');
  await pass(200);
  const play = p.pinned('A');
  await pass(200);
  const next = p.next('A');
  await pass(4500);
  dropped(play, true);
  assert.deepEqual([out.state, next.state], ['out', 'out']);
  // The Next's own copies would leave about 1 s from now, the Out's next one after 2.5 s.
  online();
  await pass(10_000);
  assert.deepEqual([out.state, next.state], ['landed', 'landed']);
  assert.deepEqual(net.log, ['play A', 'stop A', 'next A']);
  assert.equal(net.air.A, false);
});

test('a Play that lands before a stuck Out stands, the Out is skipped, and a Next does not wait for that Out', async () => {
  const p = await page();
  net.answer = 'hang';
  const out = p.out('A', 'B');
  await pass(500);
  net.answer = 'apply';
  const play = p.pinned('A');
  const next = p.next('A');
  await pass(2000);
  assert.deepEqual([out.state, play.state, next.state], ['out', 'landed', 'landed']);
  await pass(12_000);
  assert.equal(out.state, 'landed');
  assert.deepEqual(out.sent.skipped, ['A']);
  assert.deepEqual(net.log, ['play A', 'next A', 'stop B'], 'the other graphic of the Out still goes off');
});

test('a pinned Play pressed twice behind an unanswered Out leaves at once: the first one does not hold it', async () => {
  const p = await page();
  net.answer = 'hang';
  const out = p.out('A');
  await pass(200);
  net.answer = 'apply';
  const first = p.pinned('A');
  await pass(200);
  const second = p.pinned('A');
  await pass(1600);
  assert.deepEqual([out.state, first.state, second.state], ['out', 'failed', 'landed']);
  assert.notEqual(first.error.dropped, true);
  await pass(13_000);
  assert.deepEqual([out.state, net.log], ['landed', ['play A']]);
});

test('a Play whose answer was lost stands over the Out, and is reported as unknown', async () => {
  const p = await page();
  net.answer = 'hang';
  const out = p.out('A');
  await pass(200);
  net.answer = 'lost';
  const play = p.pinned('A');
  await pass(1800);
  net.wire = false;
  await pass(6000);
  dropped(play, false);
  net.wire = true;
  net.answer = 'apply';
  await pass(14_000);
  assert.equal(out.state, 'landed');
  assert.deepEqual(net.log, ['play A']);
});

test('a dropped Play leaves the graphic it would have replaced on its layer', async () => {
  const p = await page();
  p.take('A');
  await pass(200);
  offline();
  const play = p.press([{ graphic: 'B', msg: { t: 'play' } }, { graphic: 'A', msg: { t: 'stop' } }], { dropLate: 'play' });
  await pass(4300);
  dropped(play, true);
  online();
  await pass(15_000);
  assert.deepEqual(net.log, ['play A']);
});

test('a press that nobody asked to drop is unchanged: a Take and an Out made without network land on return, and ask nothing', async () => {
  const p = await page();
  offline();
  const take = p.take('A');
  const out = p.out('B');
  const batchOut = p.press([{ graphic: 'C', msg: { t: 'stop' } }], { dropLate: 'play' });
  await pass(22_000);
  assert.deepEqual([take.state, out.state, batchOut.state], ['out', 'out', 'out']);
  online();
  await pass(6000);
  assert.deepEqual([take.state, out.state, batchOut.state], ['landed', 'landed', 'landed']);
  assert.equal(net.asked, 0);
});

test('a rundown Take, then a pinned Play of the same graphic: only the Play counts, and it is dropped', async () => {
  const p = await page();
  offline();
  const take = p.take('A');
  await pass(100);
  const play = p.pinned('A');
  await pass(4300);
  dropped(play, true);
  assert.equal(take.state, 'failed');
  online();
  await pass(15_000);
  assert.deepEqual(net.log, []);
});

test('a folder step\'s Outs are half of its Take: dropped with no network, sent on by a slow server, and an Out pressed before them still lands', async () => {
  const p = await page();
  p.press([{ graphic: 'A', msg: { t: 'play' } }, { graphic: 'B', msg: { t: 'play' } }]);
  await pass(200);
  offline();
  const out = p.out('A');
  await pass(100);
  const step = p.press([{ graphic: 'A', msg: { t: 'stop' } }, { graphic: 'B', msg: { t: 'stop' } }], { dropLate: 'all' });
  await pass(4300);
  dropped(step, true);
  assert.equal(out.state, 'out');
  online();
  await pass(10_000);
  assert.deepEqual([out.state, net.air.A, net.air.B], ['landed', false, true]);
  // A Take pressed after the step ends its Outs, though it spares an Out an operator pressed.
  net.answer = 'hang';
  const older = p.press([{ graphic: 'B', msg: { t: 'stop' } }], { dropLate: 'all' });
  await pass(300);
  const later = p.pinned('B');
  net.answer = 'apply';
  await pass(14_000);
  assert.deepEqual([older.state, later.state, net.air.B], ['failed', 'landed', true]);
  net.answer = 'hang';
  const slow = p.press([{ graphic: 'B', msg: { t: 'stop' } }], { dropLate: 'all' });
  await pass(12_000);
  assert.equal(slow.state, 'out');
  net.answer = 'apply';
  await pass(14_000);
  assert.deepEqual([slow.state, net.air.B], ['landed', false]);
});

test('an Update, then a dropped Take of the same cue: neither lands, and the Take pressed again carries it', async () => {
  const p = await page();
  p.take('A');
  await pass(200);
  offline();
  const update = p.press([{ graphic: 'A', msg: { t: 'update' } }]);
  await pass(100);
  const again = p.pinned('A');
  await pass(4300);
  dropped(again, true);
  assert.equal(update.state, 'failed');
  online();
  await pass(10_000);
  assert.deepEqual([net.log, net.air.A], [['play A'], true]);
});

test('Stop sending before 4 s ends it as today, and nothing is asked afterwards', async () => {
  const p = await page();
  offline();
  const play = p.pinned('A');
  await pass(1000);
  p.m.stopSending();
  await pass(100);
  assert.equal(play.error.stopped, true);
  assert.notEqual(play.error.dropped, true);
  online();
  await pass(10_000);
  assert.equal(net.asked, 0);
  assert.deepEqual(net.log, []);
});

// ── An Out of one graphic leaves another graphic's Take alone (#4878, evidence/fix-4878.md L1 to L5) ──

test('#4878: a Take of B that takes A off its layer goes on being sent after an Out of A, and B airs once', async () => {
  const p = await page();
  p.take('A');
  await pass(200);
  net.answer = 'hang';
  const items = [{ graphic: 'A', msg: { t: 'stop' } }, { graphic: 'B', msg: { t: 'play' } }];
  const take = p.press(items, { dropLate: 'play' });
  await pass(500);
  const out = p.out('A');
  await pass(3000);
  net.answer = 'apply';
  await pass(12_000);
  assert.deepEqual([take.state, out.state], ['landed', 'landed']);
  assert.deepEqual([net.air.A, net.air.B], [false, true]);
  assert.equal(net.log.filter((l) => l === 'play B').length, 1);
});

test('#4878: an Out of the graphic the Take puts up still ends that Take, whatever else it took off', async () => {
  const p = await page();
  net.answer = 'hang';
  const take = p.press([{ graphic: 'A', msg: { t: 'stop' } }, { graphic: 'B', msg: { t: 'play' } }], { dropLate: 'play' });
  await pass(500);
  p.out('B');
  await pass(3000);
  net.answer = 'apply';
  await pass(12_000);
  assert.equal(take.state, 'failed');
  assert.ok(!net.log.includes('play B'), net.log.join());
});

test('#4878: a Take ends no more of an Out of several graphics than its own graphic', async () => {
  const p = await page();
  for (const g of ['A', 'B']) p.take(g);
  await pass(200);
  net.answer = 'hang';
  const both = p.out('A', 'B');
  await pass(500);
  p.take('A');
  await pass(3000);
  net.answer = 'apply';
  await pass(12_000);
  assert.equal(both.state, 'landed');
  assert.deepEqual([net.air.A, net.air.B], [true, false]);
});

test('#4878: an Out of A leaves at once behind a waiting Take that also takes A off', async () => {
  const p = await page();
  net.answer = 'hang';
  p.take('A');
  await pass(100);
  p.press([{ graphic: 'A', msg: { t: 'stop' } }, { graphic: 'B', msg: { t: 'play' } }], { dropLate: 'play' });
  await pass(100);
  const before = net.copies.length;
  p.out('A');
  await pass(200);
  assert.deepEqual(net.copies.slice(before).map((c) => c.t), ['stop']);
});

test('#4878: a later batch of an earlier press does not end a Take pressed since', async () => {
  const p = await page();
  for (const g of ['A', 'B']) p.take(g);
  await pass(200);
  // Unanswered: the Out of B for its first copy, the Take for longer.
  const from = Date.now();
  net.hangs = (items) => Date.now() - from < (items[0].msg.t === 'play' ? 12_000 : 5000);
  const off = (g) => [{ graphic: g, msg: { t: 'stop' } }];
  p.m.sendControlVerbs({ slug: SLUG, showId: null, batches: [off('B'), off('A')] }).catch(() => {});
  await pass(500);
  const take = p.take('A');
  await pass(40_000);
  assert.equal(take.state, 'landed');
  assert.deepEqual([net.air.A, net.air.B], [true, false]);
});

test('a press that ended with no copy ever at the server says so, however it ended (#5062)', async () => {
  const p = await page();
  offline();
  const replaced = p.pinned('A');
  await pass(1000);
  const waiting = p.pinned('A');
  await pass(1000);
  assert.equal(replaced.state, 'failed', 'a later Take replaced it');
  assert.equal(replaced.error.neverSent, true);
  p.m.stopSending();
  await pass(200);
  assert.equal(waiting.state, 'failed');
  assert.equal(waiting.error.neverSent, true);
  const late = p.pinned('A');
  await pass(4500);
  dropped(late, true);
  assert.equal(late.error.neverSent, true);
  online();
  // A copy that left and got no answer may be there.
  net.wire = false;
  net.answer = 'hang';
  const out = p.pinned('B');
  await pass(1000);
  p.m.stopSending();
  await pass(200);
  assert.equal(out.state, 'failed');
  assert.equal(out.error.neverSent, undefined);
});
