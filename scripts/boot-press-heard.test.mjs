// guards: src/control/hostedControl.ts, src/control/commandRoads.ts, src/control/sessionWire.ts, src/control/failedSends.ts, src/control/seqSend.ts
//
// A PRESS ABANDONED WHILE THE PAGE BOOTS, THAT THE SERVER COMMITTED ANYWAY (#3182). From the resolve's
// answer until the follow has caught up, the boot holds the fast road (commandRoads.ts
// `holdFastRoad`), and nothing hears the press's row before its follow joins. So when every attempt
// gave up unanswered, the send asks the boot whether its row is in the log after the resolve before it
// tells the operator the press failed. The real send module, bundled with a stand-in backend, as
// scripts/held-press-busy.test.mjs does; the boot's hold is taken here as ./sessionWire.ts takes it
// (scripts/session-wire.test.mjs drives that side). The clock is real: an unanswered copy is sent
// again for the 4 s window, so each test takes about 4 s.

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { rolldown } from 'rolldown';
import { rawSuffix } from './rolldown-raw.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(path.join(tmpdir(), 'boot-press-heard-'));
after(() => rmSync(dir, { recursive: true, force: true }));

const standInClient = {
  name: 'stand-in-supabase',
  resolveId(source) {
    return /(^|\/)backend\/supabase(\.ts)?$/.test(source) ? '\0stand-in-supabase' : null;
  },
  load(id) {
    return id === '\0stand-in-supabase' ? { code: 'export const getSupabase = async () => globalThis.__bootPressBackend ?? null; export const getSignedInSupabase = getSupabase;', moduleType: 'js' } : null;
  },
};

async function bundled() {
  const entry = path.join(dir, 'entry.ts');
  writeFileSync(
    entry,
    `export { controlShowBySlug, sendControlVerb } from ${JSON.stringify(path.join(root, 'src/control/hostedControl.ts'))};\n` +
      `export { holdFastRoad } from ${JSON.stringify(path.join(root, 'src/control/commandRoads.ts'))};`,
  );
  const bundle = await rolldown({ input: entry, platform: 'node', plugins: [rawSuffix, standInClient], logLevel: 'silent' });
  const { output } = await bundle.generate({ format: 'esm', codeSplitting: false });
  await bundle.close();
  const file = `${entry}.mjs`;
  writeFileSync(file, output[0].code);
  return pathToFileURL(file).href;
}
const moduleUrl = bundled();
let loads = 0;
async function load() {
  return import(`${await moduleUrl}?page=${(loads += 1)}`);
}

const SLUG = 'boot-press-heard';
const SHOW = 'prod-3182';
const nobody = { data: null, error: { message: 'Service Unavailable', code: '' }, status: 503 };

/** The id road: no sequence resolve, and every control_send_many goes unanswered. `sent` holds the
 *  items of each attempt; `onSend` runs at each. */
function backend(onSend = () => {}) {
  const sent = [];
  globalThis.__bootPressBackend = {
    rpc(name, args) {
      const answer = async () => {
        if (name === 'control_show_by_slug') return { data: [{ id: SHOW, title: 'P', last_event_id: 10 }], error: null, status: 200 };
        if (name === 'control_send_many') {
          sent.push(args.p_items);
          onSend(sent.length);
          return nobody;
        }
        return { data: null, error: { message: `Could not find the function public.${name}`, code: 'PGRST202' }, status: 404 };
      };
      return {
        abortSignal() {
          return this;
        },
        then(resolve, reject) {
          return answer().then(resolve, reject);
        },
      };
    },
  };
  return sent;
}

/** A Take of G made while the boot holds the fast road, with `read` as the boot's read of the rows
 *  after the resolve. How it ended, and how long that took from the press. */
async function bootTake(read, { releaseAt, stopAt } = {}) {
  const m = await load();
  let release = () => {};
  const sent = backend((n) => {
    if (n === releaseAt) release();
    // As Stop sending ends it (failedSends.ts `stoppedError`).
    if (n === stopAt) stopper.abort(Object.assign(new Error('stopped'), { unanswered: true, stopped: true }));
  });
  const stopper = new AbortController();
  assert.equal((await m.controlShowBySlug(SLUG)).ok, true);
  const reads = [];
  const landings = [];
  release = m.holdFastRoad(
    SHOW,
    () => landings.push(Date.now()),
    () => {
      reads.push(Date.now());
      return read(sent);
    },
  );
  const t0 = Date.now();
  const outcome = await m.sendControlVerb({ slug: SLUG, showId: SHOW, items: [{ graphic: 'G', msg: { t: 'play' } }], ...(stopAt ? { stop: stopper.signal } : {}) }).then(
    (value) => ({ landed: true, value }),
    (error) => ({ landed: false, error }),
  );
  release();
  if (!stopAt) assert.ok(sent.length > 1, 'sent again while unanswered');
  assert.ok(sent.every((items) => items.every((item) => !item.fast)), 'held off the fast road');
  return { ...outcome, reads, landings, took: Date.now() - t0, endedAt: Date.now() };
}

/** The server committed one of the attempts: its row is in the log after the resolve. */
const committed = async (sent) => sent[0].map((item) => item.msg);

test('a press abandoned while the page boots, that the server committed, is not reported failed once the boot reads its row (#3182)', async () => {
  const r = await bootTake(committed);
  assert.equal(r.landed, true, `reported failed: ${r.error?.message} (aired: ${r.error?.aired})`);
  assert.equal(r.reads.length, 1, 'the boot read the rows after the resolve once');
  assert.equal(r.landings.length, 1, 'then it counts as landed: the boot reads its rows into the page, in order');
});

test('a press abandoned while the page boots, that the server never committed, is still reported failed', async () => {
  // Another screen's row is there; this press's is not.
  const r = await bootTake(async () => [{ t: 'play', oid: 'another-screen-1' }]);
  assert.equal(r.landed, false, 'reported failed');
  assert.equal(r.error.aired, false, 'not on this monitor either');
  assert.equal(r.error.sent.length, 1, 'owed, minted ids and all, should it commit later');
  assert.equal(r.reads.length, 1);
  assert.equal(r.landings.length, 0);
});

test('a boot read that does not come back in time leaves the press reported failed, one attempt\'s deadline later at most', async () => {
  let failedAt = 0;
  const r = await bootTake(() => {
    failedAt = Date.now();
    return new Promise(() => {});
  });
  assert.equal(r.landed, false);
  assert.equal(r.reads.length, 1);
  // One attempt's deadline (ATTEMPT_TIMEOUT_MS, 1.5 s), no longer.
  const waited = r.endedAt - failedAt;
  assert.ok(waited >= 1_400 && waited < 4_000, `waited ${waited} ms for the read`);
});

test('once the follow has caught up (the hold released), an abandoned press reads nothing and fails as before', async () => {
  const r = await bootTake(committed, { releaseAt: 1 });
  assert.equal(r.reads.length, 0, 'no read once the follow hears the log');
  assert.equal(r.landed, false);
  assert.equal(r.error.aired, false);
});

test('a press the operator stopped while it was out is answered at once, with no read', async () => {
  const r = await bootTake(committed, { stopAt: 1 });
  assert.equal(r.landed, false);
  assert.equal(r.error.stopped, true);
  assert.equal(r.reads.length, 0);
});
