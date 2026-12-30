// guards: src/control/hostedControl.ts, src/control/seqSend.ts
//
// ALL OUT IS SENT UNTIL IT LANDS (#2656), the page's half. The real send module, bundled with a
// stand-in backend: the resolve teaches the page its epoch, the resolve (migration 0131) and every
// answer (0130) teach it whether the server applies an All out once (`all_out_once`), and every
// control_send_seq the page makes is recorded. The server half is the migration's self-check and
// e2e/configured/all-out-once.spec.ts. The clock is real: an unanswered copy (a 503) is sent again
// at 0.4, 1 and 2 s, then every 4 s (failedSends.ts), so each test runs a few seconds.

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { rolldown } from 'rolldown';
import { rawSuffix } from './rolldown-raw.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(path.join(tmpdir(), 'all-out-resend-'));
after(() => rmSync(dir, { recursive: true, force: true }));

/** The page's backend client is whatever the test put on globalThis. */
const standInClient = {
  name: 'stand-in-supabase',
  resolveId(source) {
    return /(^|\/)backend\/supabase(\.ts)?$/.test(source) ? '\0stand-in-supabase' : null;
  },
  load(id) {
    return id === '\0stand-in-supabase' ? { code: 'export const getSupabase = async () => globalThis.__allOutBackend ?? null; export const getSignedInSupabase = getSupabase;', moduleType: 'js' } : null;
  },
};

/** The send module, bundled once. */
async function bundled() {
  const entry = path.join(dir, 'entry.ts');
  writeFileSync(entry, `export { controlShowBySlug, followControlLog, sendControlVerb, sendControlVerbs, stopSending, stillSendingCount } from ${JSON.stringify(path.join(root, 'src/control/hostedControl.ts'))};`);
  const bundle = await rolldown({ input: entry, platform: 'node', plugins: [rawSuffix, standInClient], logLevel: 'silent' });
  const { output } = await bundle.generate({ format: 'esm', codeSplitting: false });
  await bundle.close();
  const file = `${entry}.mjs`;
  writeFileSync(file, output[0].code);
  return pathToFileURL(file).href;
}
const moduleUrl = bundled();
let loads = 0;

/** A fresh instance of the send module, so what one page learned does not carry into the next test. */
async function load() {
  return import(`${await moduleUrl}?page=${(loads += 1)}`);
}

const EPOCH = '00000000-0000-4000-8000-00000000a656';
const SLUG = 'all-out-resend';
const landed = (allOutOnce) => ({ data: { ok: true, epoch: EPOCH, head: { graphics: { G: { rev: 2, on: true } } }, skipped: [], ...(allOutOnce ? { all_out_once: true } : {}) }, error: null, status: 200 });
const nobody = { data: null, error: { message: 'Service Unavailable', code: '' }, status: 503 };

/** The backend: the resolve answers (saying all_out_once when `resolveSays`), a Take lands (saying
 *  all_out_once or not), and an All out is answered by `allOut(copy)`. Every All out copy is
 *  recorded with its sender and when it left. */
function backend({ allOutOnce, allOut, resolveSays = false }) {
  const copies = [];
  globalThis.__allOutBackend = {
    rpc(name, args) {
      let signal;
      const answer = async () => {
        if (name === 'control_show_resolve') return { data: { id: 'p', title: 'P', epoch: EPOCH, seq: 0, graphics: { G: { rev: 1, on: true } }, ...(resolveSays ? { all_out_once: true } : {}) }, error: null, status: 200 };
        if (name !== 'control_send_seq') return { data: null, error: { message: `no ${name} here`, code: 'PGRST202' }, status: 404 };
        if (!args.p_sender.all_out) return landed(allOutOnce);
        copies.push({ at: Date.now(), sender: args.p_sender });
        return allOut(copies.length, signal);
      };
      return {
        abortSignal(s) {
          signal = s;
          return this;
        },
        then(resolve, reject) {
          return answer().then(resolve, reject);
        },
      };
    },
  };
  return copies;
}

const allOutItems = [[{ graphic: 'G', msg: { t: 'stop', sound: false } }, { graphic: 'G', msg: { t: 'cue', cue: null } }]];

/** A page that resolved its production and took G, so its All out has a graphic and an epoch. */
async function pageThatTook(m) {
  const resolved = await m.controlShowBySlug(SLUG);
  assert.equal(resolved.ok, true);
  await m.sendControlVerb({ slug: SLUG, showId: null, items: [{ graphic: 'G', msg: { t: 'play' } }] });
}

test('on a server that never said all_out_once, an All out nobody answers keeps the 4 s window and is never marked held', async () => {
  const m = await load();
  const copies = backend({ allOutOnce: false, allOut: () => nobody });
  await pageThatTook(m);
  const started = Date.now();
  await assert.rejects(m.sendControlVerbs({ slug: SLUG, showId: null, batches: allOutItems, allOut: true }));
  assert.ok(Date.now() - started < 5_000, 'given up at the old window');
  assert.ok(copies.length >= 2, 'sent again inside the window');
  assert.ok(copies.every((c) => c.sender.held === undefined), 'no copy says held');
  assert.equal(m.stillSendingCount(), 0);
});

test('once the server said all_out_once, an All out is sent past 4 s until it lands: its first copy plain, each later one held', async () => {
  const m = await load();
  let stillSending = 0;
  // Unanswered for 6 s, then it lands.
  const t0 = Date.now();
  const copies = backend({ allOutOnce: true, allOut: () => (Date.now() - t0 < 6_000 ? nobody : landed(true)) });
  await pageThatTook(m);
  const sent = await m.sendControlVerbs({ slug: SLUG, showId: null, batches: allOutItems, allOut: true, stillSending: () => (stillSending += 1) });
  assert.deepEqual(sent.skipped, []);
  const last = copies.at(-1);
  assert.ok(last.at - copies[0].at > 4_000, `a copy left after the old window (${last.at - copies[0].at} ms)`);
  assert.equal(copies[0].sender.held, undefined, 'the first copy goes as it always did');
  assert.ok(copies.slice(1).every((c) => c.sender.held === true), 'every later copy says held');
  assert.ok(copies.every((c) => c.sender.all_out === true && c.sender.press === copies[0].sender.press), 'one press, sent again');
  assert.equal(stillSending, 1, 'told once, as the old window ended');
  assert.equal(m.stillSendingCount(), 0, 'no longer still sending once it landed');
});

test('a page whose first press after it opens is All out, on a server whose resolve says all_out_once, sends it past 4 s until it lands (#2905)', async () => {
  const m = await load();
  let stillSending = 0;
  // Unanswered for 6 s, then it lands. No Take before it: the page learned only from its resolve.
  const t0 = Date.now();
  const copies = backend({ allOutOnce: true, resolveSays: true, allOut: () => (Date.now() - t0 < 6_000 ? nobody : landed(true)) });
  assert.equal((await m.controlShowBySlug(SLUG)).ok, true);
  const sent = await m.sendControlVerbs({ slug: SLUG, showId: null, batches: allOutItems, allOut: true, stillSending: () => (stillSending += 1) });
  assert.deepEqual(sent.skipped, []);
  assert.ok(copies.at(-1).at - copies[0].at > 4_000, `a copy left after the old window (${copies.at(-1).at - copies[0].at} ms)`);
  assert.equal(copies[0].sender.held, undefined, 'the first copy goes as it always did');
  assert.ok(copies.slice(1).every((c) => c.sender.held === true), 'every later copy says held');
  assert.equal(stillSending, 1, '"still sending" once the old window ended');
  assert.equal(m.stillSendingCount(), 0);
});

test('a first-press All out the resolve made held ends at Stop sending; a send answer that no longer says all_out_once is believed', async () => {
  const m = await load();
  const copies = backend({ allOutOnce: false, resolveSays: true, allOut: () => nobody });
  assert.equal((await m.controlShowBySlug(SLUG)).ok, true);
  const t0 = Date.now();
  const outcome = m.sendControlVerbs({ slug: SLUG, showId: null, batches: allOutItems, allOut: true }).then(() => 'landed', (e) => e.message);
  // Until the copy due at about 7.4 s (0.4, 1 and 2 s apart, then 4 s) has left.
  while (copies.length === 0 || copies.at(-1).at - copies[0].at <= 4_000) {
    assert.ok(Date.now() - t0 < 15_000, 'still sent after the old window');
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.ok(copies.slice(1).every((c) => c.sender.held === true), 'every later copy says held');
  m.stopSending();
  assert.equal(await outcome, 'sending stopped');
  // A Take answered without all_out_once: the next All out keeps the 4 s window again.
  await m.sendControlVerb({ slug: SLUG, showId: null, items: [{ graphic: 'G', msg: { t: 'play' } }] });
  const before = copies.length;
  const started = Date.now();
  await assert.rejects(m.sendControlVerbs({ slug: SLUG, showId: null, batches: allOutItems, allOut: true }));
  assert.ok(Date.now() - started < 5_000, 'given up at the old window');
  assert.ok(copies.slice(before).every((c) => c.sender.held === undefined), 'no copy says held');
});

test('a resolve that does not say all_out_once (0131 not yet applied) leaves what a send answer taught', async () => {
  const m = await load();
  const copies = backend({ allOutOnce: true, allOut: () => nobody });
  await pageThatTook(m);
  // A reconnect resolves again.
  assert.equal((await m.controlShowBySlug(SLUG)).ok, true);
  const outcome = m.sendControlVerbs({ slug: SLUG, showId: null, batches: allOutItems, allOut: true }).then(() => 'landed', (e) => e.message);
  while (copies.length < 2) await new Promise((resolve) => setTimeout(resolve, 20));
  m.stopSending();
  assert.equal(await outcome, 'sending stopped');
  assert.equal(copies[1].sender.held, true, 'still sent until it lands');
});

test('Stop sending ends an All out still being sent; a later All out does not, and nothing leaves after the stop', async () => {
  const m = await load();
  const copies = backend({ allOutOnce: true, allOut: () => nobody });
  await pageThatTook(m);
  const allOut = m.sendControlVerbs({ slug: SLUG, showId: null, batches: allOutItems, allOut: true });
  const outcome = allOut.then(() => 'landed', (e) => e.message);
  await new Promise((resolve) => setTimeout(resolve, 600));
  // What a later All out does to the presses before it (graphicVerbs.ts): this one goes on.
  m.stopSending({ keepAllOuts: true });
  await new Promise((resolve) => setTimeout(resolve, 900));
  const beforeStop = copies.length;
  assert.ok(beforeStop >= 2, 'still being sent after a later All out ended the other presses');
  m.stopSending();
  assert.equal(await outcome, 'sending stopped');
  await new Promise((resolve) => setTimeout(resolve, 2_500));
  assert.equal(copies.length, beforeStop, 'no copy left after Stop sending');
});

test('a late copy answered as a duplicate leaves alone every graphic another screen took since the All out landed', async () => {
  const m = await load();
  // The first copy lands but its answer is lost (a 503 here); another screen then takes G, and
  // the next copy is answered as a duplicate with the head as it is now.
  const copies = backend({
    allOutOnce: true,
    allOut: (n) =>
      n === 1
        ? nobody
        : { data: { ok: true, duplicate: true, epoch: EPOCH, head: { graphics: { G: { rev: 5, on: true, by: 'another-screen', press: 9 } } }, all_out_once: true }, error: null, status: 200 },
  });
  await pageThatTook(m);
  const sent = await m.sendControlVerbs({ slug: SLUG, showId: null, batches: allOutItems, allOut: true });
  assert.equal(copies.length, 2);
  // Left alone: the page neither waits for G to go off nor clears it through the Bridge.
  assert.deepEqual(sent.skipped, ['G']);
});

test('a copy after an attempt refused before it wrote anything is not marked held, so a republish meanwhile cannot refuse it', async () => {
  const m = await load();
  const busy = { data: null, error: { message: 'burst cap', code: '23514' }, status: 400 };
  const copies = backend({ allOutOnce: true, allOut: (n) => (n === 1 ? busy : n === 2 ? nobody : landed(true)) });
  await pageThatTook(m);
  await m.sendControlVerbs({ slug: SLUG, showId: null, batches: allOutItems, allOut: true });
  assert.deepEqual(copies.map((c) => c.sender.held === true), [false, false, true], 'held only after an attempt that may have landed');
});

test('closing its production ends an All out sent until it lands, but only once the old 4 s window is over', async () => {
  const m = await load();
  const copies = backend({ allOutOnce: true, allOut: () => nobody });
  await pageThatTook(m);
  const production = new AbortController();
  const started = Date.now();
  const outcome = m.sendControlVerbs({ slug: SLUG, showId: null, batches: allOutItems, allOut: true, stop: production.signal }).then(() => 'landed', () => 'ended');
  await new Promise((resolve) => setTimeout(resolve, 300));
  production.abort();
  assert.equal(await outcome, 'ended');
  const after = copies.filter((c) => c.at - started > 300);
  assert.ok(after.length >= 2, `still sent after the close, within the old window (${after.length} copies)`);
  assert.ok(copies.every((c) => c.at - started < 4_500), 'none after the old window');
});

/** An All out of 21 graphics: two rows each, so the 21st leaves in a second wave a burst window
 *  after the first landed (allOut.ts). */
const wideAllOut = Array.from({ length: 21 }, (_, i) => [{ graphic: `W${i}`, msg: { t: 'stop', sound: false } }, { graphic: `W${i}`, msg: { t: 'cue', cue: null } }]);

test('Stop sending during the wait between waves: an All out sent once keeps its pace and lands; one sent until it lands sends no further wave', async () => {
  const once = await load();
  const onceCopies = backend({ allOutOnce: false, allOut: () => landed(false) });
  await pageThatTook(once);
  const paced = once.sendControlVerbs({ slug: SLUG, showId: null, batches: wideAllOut, allOut: true });
  while (onceCopies.length < 20) await new Promise((resolve) => setTimeout(resolve, 20));
  once.stopSending();
  await paced;
  assert.equal(onceCopies.length, 21, 'every wave left');
  assert.ok(onceCopies[20].at - onceCopies[19].at >= 4_500, `the second wave kept its pace (${onceCopies[20].at - onceCopies[19].at} ms)`);

  const held = await load();
  const heldCopies = backend({ allOutOnce: true, allOut: () => landed(true) });
  await pageThatTook(held);
  const stopped = held.sendControlVerbs({ slug: SLUG, showId: null, batches: wideAllOut, allOut: true }).then(() => 'landed', (e) => e.message);
  while (heldCopies.length < 20) await new Promise((resolve) => setTimeout(resolve, 20));
  const at = Date.now();
  held.stopSending();
  assert.equal(await stopped, 'sending stopped');
  assert.ok(Date.now() - at < 1_000, 'ended at the stop, not after the wait');
  assert.equal(heldCopies.length, 20, 'the second wave never left');
});

/** The server's answer to a held All out copy on a production published again since the press
 *  (0130 step 4). */
const republished = { data: { ok: false, refused: 'stale', why: 'epoch', epoch: '00000000-0000-4000-8000-00000000b001', graphics: {}, stale: ['G'], all_out_once: true }, error: null, status: 200 };
const gatewayTimeout = { data: null, error: { message: 'Request Timeout', code: '' }, status: 408 };
const hang = () => new Promise(() => {});

test('an All out refused for a republish after a copy nobody answered may have reached air: never "air did not change" (#3001)', async () => {
  const m = await load();
  const copies = backend({ allOutOnce: true, allOut: (n) => (n === 1 ? nobody : republished) });
  await pageThatTook(m);
  const failed = await m.sendControlVerbs({ slug: SLUG, showId: null, batches: allOutItems, allOut: true }).then(() => assert.fail('refused, not landed'), (e) => e);
  assert.deepEqual(copies.map((c) => c.sender.held === true), [false, true]);
  // The first, unmarked copy can still commit on the new head: 0130 step 4 refuses only held copies.
  assert.equal(failed.maybeLanded, true, `an earlier copy may have landed (${failed.message})`);
  assert.equal(failed.unread, true, 'owed until its row is heard');
  assert.notEqual(failed.stale, true, 'not read as the plain refusal');
  assert.doesNotMatch(failed.message, /did not change/);
});

test('a gateway\'s 408 proves nothing: the next copy of an All out is marked held, and a republish refusal of it may have reached air', async () => {
  const m = await load();
  const copies = backend({ allOutOnce: true, allOut: (n) => (n === 1 ? gatewayTimeout : republished) });
  await pageThatTook(m);
  const failed = await m.sendControlVerbs({ slug: SLUG, showId: null, batches: allOutItems, allOut: true }).then(() => assert.fail('refused, not landed'), (e) => e);
  assert.deepEqual(copies.map((c) => c.sender.held === true), [false, true]);
  assert.equal(failed.maybeLanded, true, `an earlier copy may have landed (${failed.message})`);
});

test('an All out copy cut at 8 s with its request never ended: the next is marked held, and a republish refusal of it may have reached air', async () => {
  // The transport ignores the cut, so only the cut itself says the first copy went unanswered.
  const m = await load();
  const copies = backend({ allOutOnce: true, allOut: (n) => (n === 1 ? hang() : republished) });
  await pageThatTook(m);
  const failed = await m.sendControlVerbs({ slug: SLUG, showId: null, batches: allOutItems, allOut: true }).then(() => assert.fail('refused, not landed'), (e) => e);
  assert.deepEqual(copies.map((c) => c.sender.held === true), [false, true]);
  assert.equal(failed.maybeLanded, true, `an earlier copy may have landed (${failed.message})`);
});

test('an All out refused for a republish after its cut copy answered late that it wrote nothing reads as the refusal', async () => {
  // Copy 1 is cut at 8 s; copy 2 leaves marked held; copy 1's busy answer then arrives (rolled
  // back), and only after it the refusal of copy 2.
  const m = await load();
  const late = (ms, answer) => new Promise((resolve) => setTimeout(() => resolve(answer), ms));
  const busy = { data: null, error: { message: 'canceling statement due to lock timeout', code: '55P03' }, status: 500 };
  const copies = backend({ allOutOnce: true, allOut: (n) => (n === 1 ? late(9_000, busy) : late(3_000, republished)) });
  await pageThatTook(m);
  const failed = await m.sendControlVerbs({ slug: SLUG, showId: null, batches: allOutItems, allOut: true }).then(() => assert.fail('refused, not landed'), (e) => e);
  assert.deepEqual(copies.map((c) => c.sender.held === true), [false, true]);
  assert.equal(failed.stale, true, `read as the refusal (${failed.message})`);
  assert.notEqual(failed.maybeLanded, true);
});

/** One row of the numbered log, written by another screen now. */
const logRow = (seq, graphic, t) => ({ id: seq, seq, graphic, msg: { t, snd: { i: 'another-screen', b: 'dev', p: 1, at: Date.now() } }, created_at: new Date().toISOString() });

test("an All out's later wave still clears what this page's own earlier Take turns out to have put up, and one another screen updated; it leaves and names another screen's newer Take (#5089, #5092)", async () => {
  const names = Array.from({ length: 24 }, (_, i) => `G${i}`);
  const sent = [];
  let own;
  globalThis.__allOutBackend = {
    rpc(name, args) {
      const answer = async () => {
        if (name === 'control_show_resolve') return { data: { id: 'p', title: 'P', epoch: EPOCH, seq: 0, graphics: {}, all_out_once: true }, error: null, status: 200 };
        if (name === 'control_tail_seq') return { data: { epoch: EPOCH, rows: [logRow(2, 'G21', 'update'), logRow(3, 'G23', 'play')], head: { seq: 3, graphics: { G23: { rev: 3, on: true } } } }, error: null, status: 200 };
        const graphics = [...new Set(args.p_items.map((i) => i.graphic))];
        if (!args.p_sender.all_out) return { data: { ok: true, epoch: EPOCH, head: { graphics: {} }, skipped: [], all_out_once: true }, error: null, status: 200 };
        own ??= args.p_sender;
        sent.push(...graphics);
        // Said with the first batch: this page's lost Take of G22 had landed, and another screen took G23.
        const head = { graphics: { G22: { rev: 1, on: true, by: own.id, press: own.press - 1 }, G23: { rev: 1, on: true, by: 'another-screen', press: 9 } } };
        return { data: { ok: true, epoch: EPOCH, head, skipped: [], all_out_once: true }, error: null, status: 200 };
      };
      return { abortSignal() { return this; }, then: (resolve, reject) => answer().then(resolve, reject) };
    },
  };
  const m = await load();
  assert.equal((await m.controlShowBySlug(SLUG)).ok, true);
  await m.sendControlVerb({ slug: SLUG, showId: null, items: [{ graphic: 'Other', msg: { t: 'play' } }] });
  const batches = Array.from({ length: 6 }, (_, i) => names.slice(i * 4, i * 4 + 4).flatMap((graphic) => [{ graphic, msg: { t: 'stop', sound: false } }, { graphic, msg: { t: 'cue', cue: null } }]));
  const came = await m.sendControlVerbs({ slug: SLUG, showId: null, batches, allOut: true });
  assert.deepEqual(sent, names.filter((g) => g !== 'G23'));
  assert.deepEqual(came.skipped, ['G23']);
  assert.deepEqual(came.newer, ['G23']);
});

test('an All out nobody answered for 4 s reads the log first and leaves up what another screen put on air since; whatever becomes of the read, it goes (#5092)', async () => {
  const busy = { data: null, error: { message: 'canceling statement due to lock timeout', code: '55P03' }, status: 500 };
  const ok = (data) => ({ data, error: null, status: 200 });
  const tail = (rows, on = ['G', 'H']) => ok({ epoch: EPOCH, rows, head: { seq: 900, graphics: Object.fromEntries(on.map((g) => [g, { rev: 9, on: true }])) } });
  const taken = () => tail([logRow(11, 'G', 'stop'), logRow(12, 'G', 'play')]);
  const page = (first) => tail([first, ...Array.from({ length: 499 }, (_, i) => logRow(first.seq + 1 + i, 'Else', 'update'))]);
  // `answers`: what each All out copy gets, the last for all after it; `read`: what each read of the log gets.
  const lost = [nobody, nobody, nobody, nobody, 'lands'];
  const cases = {
    taken: { answers: lost, read: [taken], went: [['H']], skipped: ['G'], newer: ['G'] },
    updated: { answers: lost, read: [() => tail([logRow(11, 'G', 'update'), logRow(12, 'H', 'event')])], went: [['G', 'H']] },
    all: { answers: lost, read: [() => tail([logRow(11, 'G', 'play'), logRow(12, 'H', 'play')])], went: [], skipped: ['G', 'H'], newer: ['G', 'H'] },
    takenOff: { answers: lost, read: [() => tail([logRow(11, 'G', 'play'), logRow(12, 'G', 'stop')], ['H'])], went: [['H']], skipped: ['G'] },
    refusedRead: { answers: lost, read: [() => nobody], went: [['G', 'H']] },
    noRead: { answers: lost, read: [hang], went: [['G', 'H']] },
    published: { answers: lost, read: [() => ok({ epoch: 'another', reset: true, rows: [], head: { seq: 1, graphics: {} } })], went: [['G', 'H']] },
    secondPage: { answers: lost, read: [() => page(logRow(11, 'Else', 'update')), taken], went: [['H']], skipped: ['G'], newer: ['G'], reads: 2 },
    firstPageOnly: { answers: lost, read: [() => page(logRow(11, 'G', 'play')), hang], went: [['H']], skipped: ['G'], newer: ['G'], reads: 2 },
    foundThenBusy: { answers: [nobody, nobody, nobody, nobody, busy, 'lands'], read: [taken, () => nobody], went: [['H'], ['H']], skipped: ['G'], newer: ['G'], reads: 2 },
    busy: { answers: [...Array(11).fill(busy), 'lands'], read: [taken], went: [['G', 'H']], reads: 0 },
    soon: { answers: [nobody, 'lands'], read: [taken], went: [['G', 'H']], reads: 0 },
  };
  const seen = Object.fromEntries(Object.keys(cases).map((slug) => [slug, { copies: [], reads: [] }]));
  globalThis.__allOutBackend = {
    rpc(name, args) {
      const { answers, read } = cases[args.p_slug] ?? {};
      const { copies, reads } = seen[args.p_slug] ?? {};
      const answer = async () => {
        const next = (list, of) => of[Math.min(list.length, of.length) - 1];
        if (name === 'control_show_resolve') return ok({ id: args.p_slug, title: 'P', epoch: EPOCH, seq: 10, graphics: { G: { rev: 1, on: true }, H: { rev: 2, on: true } }, all_out_once: true });
        if (name === 'control_tail_seq') return reads.push(args.p_after), next(reads, read)();
        if (name !== 'control_send_seq') return { data: null, error: { message: `no ${name} here`, code: 'PGRST202' }, status: 404 };
        copies.push({ sender: args.p_sender, graphics: [...new Set(args.p_items.map((i) => i.graphic))] });
        const said = next(copies, answers);
        return said === 'lands' ? ok({ ok: true, epoch: EPOCH, head: { graphics: {} }, skipped: [], all_out_once: true }) : said;
      };
      return { abortSignal() { return this; }, then: (resolve, reject) => answer().then(resolve, reject) };
    },
  };
  const m = await load();
  const batches = [['G', 'H'].flatMap((graphic) => [{ graphic, msg: { t: 'stop', sound: false } }, { graphic, msg: { t: 'cue', cue: null } }])];
  await Promise.all(Object.entries(cases).map(async ([slug, { answers, went, skipped = [], newer, reads = 1 }]) => {
    assert.equal((await m.controlShowBySlug(slug)).ok, true);
    const came = await m.sendControlVerbs({ slug, showId: null, batches, allOut: true });
    const { copies } = seen[slug];
    assert.deepEqual(copies.slice(answers.length - (slug === 'foundThenBusy' ? 2 : 1)).map((c) => c.graphics), went, `${slug}: what the last copies carried`);
    assert.deepEqual([came.skipped, came.newer], [skipped, newer], `${slug}: what it left up`);
    assert.equal(seen[slug].reads.length, reads, `${slug}: reads of the log`);
    assert.equal(seen[slug].reads[0] ?? 10, 10, `${slug}: read from the press`);
    assert.ok(copies.every((c) => c.sender.all_out && c.sender.press === copies[0].sender.press), `${slug}: one press, sent as All out`);
  }));
});

test('an All out of several batches pressed offline: each is judged as it leaves, this page keeps showing what stays up, and one learnt from its own row still names it (#5092)', async () => {
  const ok = (data) => ({ data, error: null, status: 200 });
  const names = (n) => Array.from({ length: n }, (_, i) => `G${i}`);
  const batchesOf = (graphics) => Array.from({ length: Math.ceil(graphics.length / 4) }, (_, b) => graphics.slice(b * 4, b * 4 + 4).flatMap((graphic) => [{ graphic, msg: { t: 'stop', sound: false } }, { graphic, msg: { t: 'cue', cue: null } }]));
  const shows = {
    // Another screen takes G5 after 5 s; the connection is back after 7.
    eight: { count: 8, lost: (copy) => copy <= 4, takes: 'G5', at: 5_000 },
    // The same with a second wave.
    wide: { count: 24, lost: (copy) => copy <= 4, takes: 'G22', at: 5_000 },
    // The first batch lands 3.4 s after the press and the second goes unanswered past 4 s.
    second: { count: 8, lost: (copy) => copy <= 3 || copy === 5 || copy === 6, takes: 'G5', at: 4_500, moved: true },
    // The first copy lands, its answer is lost, and the page hears its own rows before the next copy.
    heard: { count: 2, lost: (copy) => copy <= 4, takes: 'G0', at: 5_000, landsUnanswered: true },
    // The same with the graphic in the second batch.
    heardEight: { count: 8, lost: (copy) => copy <= 4, takes: 'G5', at: 5_000, landsUnanswered: true },
    // The second batch's read and first copies go unanswered, then the graphic is taken.
    retried: { count: 8, lost: (copy) => copy <= 4 || copy === 6 || copy === 7, unread: 2, takes: 'G5', at: 8_300, moved: true },
  };
  const state = Object.fromEntries(Object.entries(shows).map(([slug, show]) => [slug, { ...show, copies: 0, reads: 0, went: [], monitor: [], rows: [] }]));
  const headOf = (s) => {
    const on = Object.fromEntries(names(s.count).map((g) => [g, { rev: 1, on: true }]));
    for (const { graphic, msg, seq } of s.rows) if (msg.t === 'play' || msg.t === 'stop') on[graphic] = { rev: seq, on: msg.t === 'play' };
    return { seq: s.rows.at(-1)?.seq ?? 10, graphics: on };
  };
  const channel = { state: 'closed', on: () => channel, subscribe: (said) => (setTimeout(() => said('SUBSCRIBED'), 5), channel) };
  globalThis.__allOutBackend = {
    channel: () => channel,
    removeChannel: async () => {},
    rpc(name, args) {
      const s = state[args.p_slug];
      const answer = async () => {
        if (name === 'control_show_resolve') return ok({ id: args.p_slug, title: 'P', epoch: EPOCH, ...headOf(s), all_out_once: true });
        if (name === 'control_tail_seq') return (s.reads += 1) === s.unread ? nobody : ok({ epoch: EPOCH, rows: s.rows.filter((r) => r.seq > args.p_after), head: headOf(s) });
        if (name !== 'control_send_seq') return { data: null, error: { message: `no ${name} here`, code: 'PGRST202' }, status: 404 };
        s.copies += 1;
        if (s.landsUnanswered && s.copies === 1) s.rows = args.p_items.map((item, i) => ({ ...item, id: 11 + i, seq: 11 + i, created_at: new Date().toISOString() }));
        if (s.lost(s.copies)) return nobody;
        s.went.push(...new Set(args.p_items.map((i) => i.graphic)));
        return ok({ ok: true, epoch: EPOCH, head: { graphics: {} }, skipped: [], all_out_once: true });
      };
      return { abortSignal() { return this; }, then: (resolve, reject) => answer().then(resolve, reject) };
    },
  };
  const m = await load();
  await Promise.all(Object.entries(state).map(async ([slug, s]) => {
    const resolved = await m.controlShowBySlug(slug);
    setTimeout(() => s.rows.push({ ...logRow(20, s.takes, 'play') }), s.at);
    let stop = () => {};
    if (s.landsUnanswered) setTimeout(async () => { stop = await m.followControlLog({ showId: slug, from: 10, tail: async () => [], onRow: () => {}, seq: resolved.value.seq }); }, s.at + 500);
    const came = await m.sendControlVerbs({ slug, showId: slug, batches: batchesOf(names(s.count)), allOut: true, applyHere: (items) => s.monitor.push(...new Set(items.map((i) => i.graphic))) });
    stop();
    assert.deepEqual([came.skipped, came.newer], [[s.takes], [s.takes]], slug);
    // What its own rows said had landed needs no further copy.
    const rest = names(s.count).slice(s.landsUnanswered ? 4 : 0);
    assert.deepEqual(s.went, rest.filter((g) => g !== s.takes), `${slug}: what went`);
    if (!s.moved && rest.includes(s.takes)) assert.ok(!s.monitor.includes(s.takes), `${slug}: this page's own monitor keeps it`);
  }));
});
