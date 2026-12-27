// guards: src/control/publishParts.ts, src/control/publishRevision.ts, src/backend/partialWrites.ts
// A publish in parts (live-publishing G4 section 4) names only images the server stores by content
// (base64 data URLs); a sound's reference or a text file stays inline in its part.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { rolldown } from 'rolldown';
import { rawSuffix } from './rolldown-raw.mjs';
import './lib/tsResolve.mjs';

const { publishInParts, forgetPublishedParts } = await import('../src/control/publishParts.ts');

function fakeServer() {
  const calls = [];
  // No stored publication: the first publish sends the head whole.
  const none = { select: () => none, eq: () => none, maybeSingle: async () => ({ data: null, error: null }) };
  const sb = {
    from: () => none,
    rpc: async (name, args) => {
      calls.push({ name, args });
      if (name === 'control_assets_missing') return { data: args.p_hashes, error: null, status: 200 };
      if (name === 'control_asset_put') return { data: 'h', error: null, status: 200 };
      if (name === 'control_publish_parts') return { data: { landed: true, n: 2, brand: null }, error: null, status: 200 };
      return { data: null, error: { code: 'PGRST202', message: 'no such function' }, status: 404 };
    },
  };
  return { sb, calls };
}

test('only a base64 image is put and named by its content; a sound reference stays inline', async () => {
  forgetPublishedParts();
  const { sb, calls } = fakeServer();
  const image = 'data:image/png;base64,AAAA';
  const built = {
    v: 2,
    cues: [],
    graphics: [{ key: 'A', html: '<p></p>', css: '', js: '', assets: [{ path: 'a.png', data: image }, { path: 's.mp3', data: 'noacg-audio:abc' }, { path: 'n.txt', data: 'plain text' }] }],
  };
  const stamp = { n: 2, h: 'h', at: 't', g: { A: 'gA' }, t: {} };
  const got = await publishInParts(sb, 'show', built, [], stamp, null, { title: 't', bindings: {}, sources: [], collections: [], profile: null });
  assert.equal(got.kind, 'landed');
  const puts = calls.filter((c) => c.name === 'control_asset_put');
  assert.deepEqual(puts.map((c) => c.args.p_data), [image], 'only the image is put');
  const publish = calls.find((c) => c.name === 'control_publish_parts');
  const assets = publish.args.p_parts[0].body.assets;
  assert.equal(typeof assets[0].h, 'string');
  assert.equal(assets[0].data, undefined);
  assert.deepEqual(assets.slice(1), [{ path: 's.mp3', data: 'noacg-audio:abc' }, { path: 'n.txt', data: 'plain text' }]);
  assert.deepEqual(publish.args.p_parts[0].assets, [assets[0].h], 'the part names only the image');
});

// The stored boxes a publish builds with (phase 7 repair, #2532): a snapshot of the stored
// publication's stamp and cue boxes, read afresh when the production opens, replaced by what this
// page's own publish wrote when it lands, waited for by a publish, read by the publish itself when
// there is none, and a failed read is not kept.
const { readPublishedBoxes, prefetchPublishedBoxes, storedBoxes, notePublishedBoxes, stampKey, carriedFrom } = await import('../src/control/publishParts.ts');
const HD = { width: 1920, height: 1080 };
const cueWith = (id, y) => ({ id, graphic: 'G', values: {}, adjust: { graphicId: 'g1', box: { info: { x: 0, y, w: 10, h: 10 }, paint: null, minText: null }, frame: HD, stage: HD } });
const verOf = (n, at = `2026-11-14T00:00:0${n}Z`) => ({ n, at, h: 'h', g: { G: 'dg' } });
/** A server whose stored publication is `pub()` at each read; `fail` answers an error; `hold` delays it. */
function boxesServer(pub, opts = {}) {
  let reads = 0;
  const q = { select: () => q, eq: () => q, maybeSingle: async () => {
    reads++;
    if (opts.hold) await opts.hold;
    return opts.fail?.() ? { data: null, error: { message: 'down' } } : { data: pub(), error: null };
  } };
  return { sb: { from: () => q }, reads: () => reads };
}

test('a production opened again reads the stored boxes afresh, with their stamp', async () => {
  forgetPublishedParts();
  let y = 1;
  const server = boxesServer(() => ({ cues: [cueWith('c1', y)], ver: verOf(y) }));
  await prefetchPublishedBoxes(server.sb, 's1');
  y = 2; // a publish of this page load, before the production is opened again
  await prefetchPublishedBoxes(server.sb, 's1');
  const snap = await storedBoxes('s1', async () => server.sb);
  assert.equal(snap.boxes.get('c1').box.info.y, 2);
  assert.equal(snap.ver, stampKey(verOf(2)));
  assert.equal(server.reads(), 2);
});

test('a publish waits for the read the opening started, and reads itself when there is none', async () => {
  forgetPublishedParts();
  let release;
  const hold = new Promise((r) => (release = r));
  const server = boxesServer(() => ({ cues: [cueWith('c1', 5)], ver: verOf(5) }), { hold });
  void prefetchPublishedBoxes(server.sb, 's2');
  const waiting = storedBoxes('s2', async () => server.sb);
  release();
  assert.equal((await waiting).boxes.get('c1').box.info.y, 5);
  assert.equal(server.reads(), 1, 'the publish took the opening read');
  const other = boxesServer(() => ({ cues: [cueWith('c1', 7)], ver: verOf(7) }));
  assert.equal((await storedBoxes('s3', async () => other.sb)).boxes.get('c1').box.info.y, 7);
});

test('a failed read, or a publication with no stamp, is not kept: the next publish reads again', async () => {
  forgetPublishedParts();
  let down = true;
  const server = boxesServer(() => ({ cues: [cueWith('c1', 9)], ver: verOf(9) }), { fail: () => down });
  assert.equal(await readPublishedBoxes(server.sb, 's4'), null);
  await new Promise((r) => setTimeout(r));
  down = false;
  assert.equal((await storedBoxes('s4', async () => server.sb)).boxes.get('c1').box.info.y, 9);
  assert.equal(server.reads(), 2);
  const unstamped = boxesServer(() => ({ cues: [cueWith('c1', 3)], ver: null }));
  assert.equal(await readPublishedBoxes(unstamped.sb, 's5'), null);
});

// An instance behind 0118 has no `published_ver`: the boxes and their stamp come from the payload.
test('an instance behind 0118 reads the boxes and their stamp from the payload', async () => {
  forgetPublishedParts();
  const selects = [];
  let reads = 0;
  const q = { select: (columns) => { selects.push(columns); return q; }, eq: () => q, maybeSingle: async () => (reads++ === 0
    ? { data: null, error: { code: '42703', message: 'column control_shows.published_ver does not exist' } }
    : { data: { cues: [cueWith('c1', 8)], ver: verOf(8) }, error: null }) };
  assert.equal((await readPublishedBoxes({ from: () => q }, 's9')).boxes.get('c1').box.info.y, 8);
  // The first read names the head beside the payload (0134: a current head wins with the switch off).
  assert.deepEqual(selects, ['ver:published_ver, hver:published_head->ver, h_cues:published_head->cues, cues:output->cues', 'ver:output->ver, cues:output->cues']);
});

test('this page\'s own landing replaces the snapshot, even over a read still in flight', async () => {
  forgetPublishedParts();
  let release;
  const hold = new Promise((r) => (release = r));
  const server = boxesServer(() => ({ cues: [cueWith('c1', 1)], ver: verOf(1) }), { hold });
  void prefetchPublishedBoxes(server.sb, 's6');
  notePublishedBoxes('s6', verOf(2), [cueWith('c1', 2)]);
  release();
  await new Promise((r) => setTimeout(r));
  const snap = await storedBoxes('s6', async () => server.sb);
  assert.equal(snap.ver, stampKey(verOf(2)));
  assert.equal(snap.boxes.get('c1').box.info.y, 2);
});

test('a stamp is its number and its time: an unpublished production restarting at 1 is another', () => {
  assert.notEqual(stampKey(verOf(1, '2026-11-14T00:00:01Z')), stampKey(verOf(1, '2026-11-14T09:00:00Z')));
  assert.equal(stampKey(null), null);
  assert.equal(stampKey({ n: 1 }), null);
  const of = () => undefined;
  assert.equal(carriedFrom(of), undefined);
  assert.equal(carriedFrom(Object.assign(of, { carriedFrom: '1|t' })), '1|t');
});

// A STALE STAMP OF THIS PAGE'S OWN (#2557). An unpublish deletes the row and a teammate's republish
// starts again at n = 1, so the page's own last publish (n = 1, its own time) names the same number
// as the new publication. The call names the stored stamp's time as well (the server lands only on
// that publication, migration 0129), and the maps this page holds for its own stamp stand in as the
// base only for that very stamp.
test('a publish names the stored stamp by its number and its time, and builds on held maps only for that stamp', async () => {
  forgetPublishedParts();
  let reads = 0;
  const calls = [];
  const q = { select: () => q, eq: () => q, maybeSingle: async () => { reads++; return { data: null, error: null }; } };
  const sb = {
    from: () => q,
    rpc: async (name, args) => {
      calls.push({ name, args });
      return { data: { landed: true, n: args.p_ver?.n, brand: null }, error: null, status: 200 };
    },
  };
  const built = { v: 2, cues: [], graphics: [] };
  const cols = { title: 't', bindings: {}, sources: [], collections: [], profile: null };
  const stamp = (n, hour) => ({ n, at: `2026-12-06T${hour}:00:00.000Z`, h: 'h', g: {} });
  const publish = (next, stored) => publishInParts(sb, 'stale', built, [], next, stored, cols);

  // This page's first publish: no stamp stored. The time is named all the same, as null.
  assert.equal((await publish(stamp(1, 10), null)).kind, 'landed');
  assert.ok('p_named_at' in calls.at(-1).args, 'the call always names the stored time');
  assert.equal(calls.at(-1).args.p_named_at, null);

  // Unpublished, and a teammate published n = 1 again: this page holds maps for its own n = 1, yet
  // over the teammate's it names that stamp's time and reads the stored maps.
  let before = reads;
  await publish(stamp(2, 12), stamp(1, 11));
  assert.equal(calls.at(-1).args.p_named_n, 1);
  assert.equal(calls.at(-1).args.p_named_at, stamp(1, 11).at);
  assert.ok(reads > before, 'the maps held for this page\'s own n = 1 did not stand in');
  assert.ok('whole' in calls.at(-1).args.p_head, 'nothing is patched from another publication\'s maps');

  // Over its own last publish, still stored: its maps stand in, nothing is read, a patch goes.
  before = reads;
  await publish(stamp(3, 13), stamp(2, 12));
  assert.equal(reads, before, 'this page\'s own stamp, still stored, needs no read');
  assert.equal(calls.at(-1).args.p_named_at, stamp(2, 12).at);
  assert.ok('ops' in calls.at(-1).args.p_head);

  // The same number with another time is another publication: read again.
  before = reads;
  await publish(stamp(4, 15), stamp(3, 14));
  assert.ok(reads > before);
});

// #4627: a page that lost its connection for a moment could not read whether publishes go in parts,
// and refused to publish for the next 30 s. The publisher and one publish, bundled over a stand-in
// backend, on a clock the test moves.
test('a publish that met a failed switch read goes out in parts once the server answers, never whole', async (t) => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const dir = mkdtempSync(path.join(tmpdir(), 'publish-parts-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const standIn = {
    name: 'stand-in-supabase',
    resolveId: (source) => (/(^|\/)(backend\/)?supabase(\.ts)?$/.test(source) ? '\0stand-in-supabase' : null),
    load: (id) => (id === '\0stand-in-supabase' ? { code: "const sb = async () => globalThis.__partsBackend; export const getSupabase = sb; export const getSignedInSupabase = sb; export const hasSession = async () => true; export const sessionState = async () => 'live'; export const answeredFetch = async (url) => { globalThis.__partsBackend.whole.push(url); return new Response('[{}]'); }; export const NO_SESSION = '';", moduleType: 'js' } : null),
  };
  const entry = path.join(dir, 'entry.ts');
  const from = (file) => JSON.stringify(path.join(root, file));
  writeFileSync(entry, `export { publishRevision } from ${from('src/control/publishRevision.ts')}; export { createAutoPublisher } from ${from('src/control/autoPublish.ts')}; export { resetPartialWritesForTest } from ${from('src/backend/partialWrites.ts')};`);
  const bundle = await rolldown({ input: entry, platform: 'node', plugins: [standIn, rawSuffix], logLevel: 'silent', transform: { define: { 'import.meta.env': '{}' } } });
  const { output } = await bundle.generate({ format: 'esm', codeSplitting: false });
  await bundle.close();
  writeFileSync(`${entry}.mjs`, output[0].code);
  const app = await import(pathToFileURL(`${entry}.mjs`).href);

  // The app's steps then wait on a timer: an open message port would keep this process running.
  const { MessageChannel } = globalThis;
  delete globalThis.MessageChannel;
  t.after(() => void (globalThis.MessageChannel = MessageChannel));
  let now = Date.parse('2026-12-27T12:00:00Z');
  t.mock.method(Date, 'now', () => now);
  let online = false;
  const landed = [];
  const q = { select: () => q, eq: () => q, delete: () => q, lt: async () => ({ error: null }), maybeSingle: async () => ({ data: { ver: { n: 7, at: '2026-12-27T11:00:00.000Z', h: 'h', g: {} }, hver: null, published_rev: 48, scenes: [] }, error: null }) };
  /** Writes of the whole publication: an automatic publish makes none (#2670). */
  const whole = [];
  globalThis.__partsBackend = {
    whole,
    auth: { getSession: async () => ({ data: { session: { access_token: 'token' } } }) },
    from: () => q,
    rpc: async (name, args) => {
      if (name === 'partial_writes_state') return online ? { data: { installed: true, on: true }, error: null } : { data: null, error: { message: 'Failed to fetch' } };
      if (name === 'control_publish_parts') landed.push([args.p_named_n, args.p_ver.r]);
      return { data: { landed: true, brand: null }, error: null, status: 200 };
    },
  };
  t.after(() => delete globalThis.__partsBackend);
  const show = { id: 'p1', name: 'Show', graphics: [], cues: [], updatedAt: '2026-12-27T12:00:00.000Z' };

  // The publisher: the first attempt meets the failed read, the connection comes back, and the first
  // retry (2 s) publishes.
  const timers = [];
  const outcomes = [];
  const publisher = app.createAutoPublisher({
    now: () => now,
    setTimer: (ms, run) => {
      const timer = { at: now + ms, run };
      timers.push(timer);
      return () => void timers.splice(timers.indexOf(timer), 1);
    },
    confirmed: async () => ({ rev: 50 }),
    stored: async () => null,
    catchUp: async () => {},
    publish: async (rev) => {
      const outcome = await app.publishRevision(show, rev);
      outcomes.push(outcome.reason ?? outcome.kind);
      return outcome;
    },
    changed: () => {},
  });
  const settled = async (count) => {
    for (let i = 0; i < 200 && (outcomes.length < count || publisher.view().running); i++) await new Promise((resolve) => setTimeout(resolve, 5));
  };
  publisher.saved();
  await settled(1);
  assert.deepEqual(outcomes, ['publishing in parts is off']);
  assert.deepEqual([landed, whole], [[], []]);
  online = true;
  now += 2_000;
  for (const timer of timers.filter((x) => x.at <= now)) timer.run();
  await settled(2);
  publisher.stop();
  assert.deepEqual(outcomes, ['publishing in parts is off', 'published']);
  assert.deepEqual(landed, [[7, 50]], 'in parts, over the stamp just read');

  // The answer changes from "off" to "on" inside one publish: the same, on the stamp it read.
  app.resetPartialWritesForTest();
  landed.length = 0;
  online = false;
  const outcome = await app.publishRevision({ ...show, id: 'p2' }, 50, async () => {
    online = true;
    now += 2_000;
    return undefined;
  });
  assert.equal(outcome.kind, 'published');
  assert.deepEqual(landed, [[7, 50]]);
  assert.deepEqual(whole, []);
});
