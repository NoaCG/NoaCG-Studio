// guards: src/control/hostedControl.ts, src/control/failedSends.ts, src/control/seqSend.ts
//
// A HELD PRESS REFUSED AFTER ONLY BUSY-HEAD ANSWERS READS AS THE REFUSAL (#2673, fix-2655.md R6a).
// A busy command head (55P03) answers the attempt, which rolled back and wrote nothing, so no copy
// of it can land: a later refusal is the press's outcome, not "may have reached air". An attempt
// with no answer at all (a 503 here) still makes a later refusal uncertain. The real send module,
// bundled with a stand-in backend, as scripts/all-out-resend.test.mjs does. The clock is real: a
// busy head is sent again 0.4 s later, an unanswered copy at 0.4, 1 and 2 s, and an attempt is cut
// at 8 s (failedSends.ts), so the last test takes about 9 s.

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { rolldown } from 'rolldown';
import { rawSuffix } from './rolldown-raw.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(path.join(tmpdir(), 'held-press-busy-'));
after(() => rmSync(dir, { recursive: true, force: true }));

/** The page's backend client is whatever the test put on globalThis. */
const standInClient = {
  name: 'stand-in-supabase',
  resolveId(source) {
    return /(^|\/)backend\/supabase(\.ts)?$/.test(source) ? '\0stand-in-supabase' : null;
  },
  load(id) {
    return id === '\0stand-in-supabase' ? { code: 'export const getSupabase = async () => globalThis.__heldBusyBackend ?? null; export const getSignedInSupabase = getSupabase;', moduleType: 'js' } : null;
  },
};

async function bundled() {
  const entry = path.join(dir, 'entry.ts');
  writeFileSync(entry, `export { controlShowBySlug, sendControlVerb } from ${JSON.stringify(path.join(root, 'src/control/hostedControl.ts'))};`);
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

const EPOCH = '00000000-0000-4000-8000-000000002673';
const SLUG = 'held-press-busy';
const busy = { data: null, error: { message: 'canceling statement due to lock timeout', code: '55P03' }, status: 500 };
const nobody = { data: null, error: { message: 'Service Unavailable', code: '' }, status: 503 };
// Another screen took G while this press was being sent.
const stale = { data: { ok: false, refused: 'stale', epoch: EPOCH, graphics: { G: { rev: 5, on: true, by: 'another-screen', press: 3 } }, stale: ['G'] }, error: null, status: 200 };

/** The backend: the resolve answers, and the n-th control_send_seq is answered by `answers[n]`. */
function backend(answers) {
  const copies = [];
  globalThis.__heldBusyBackend = {
    rpc(name, args) {
      const answer = async () => {
        if (name === 'control_show_resolve') return { data: { id: 'p', title: 'P', epoch: EPOCH, seq: 0, graphics: { G: { rev: 1, on: false } } }, error: null, status: 200 };
        if (name !== 'control_send_seq') return { data: null, error: { message: `no ${name} here`, code: 'PGRST202' }, status: 404 };
        copies.push(args.p_sender);
        const next = answers[copies.length - 1];
        return next === 'hang' ? new Promise(() => {}) : next;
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
  return copies;
}

/** A held Take of G, answered in turn by `answers`: how it ended. */
async function take(answers) {
  const m = await load();
  const copies = backend(answers);
  assert.equal((await m.controlShowBySlug(SLUG)).ok, true);
  const failed = await m.sendControlVerb({ slug: SLUG, showId: null, items: [{ graphic: 'G', msg: { t: 'play' } }] }).then(
    () => assert.fail('the Take was refused, not landed'),
    (e) => e,
  );
  assert.equal(copies.length, answers.length, 'every answer was asked for');
  assert.ok(copies.every((c) => c.press === copies[0].press), 'one press, sent again');
  return failed;
}

/** The plain stale refusal, as a press none of whose attempts may have landed reads. */
function refused(failed) {
  assert.equal(failed.stale, true, `read as the refusal (${failed.message})`);
  assert.deepEqual(failed.graphics, ['G']);
  assert.notEqual(failed.maybeLanded, true, 'not "may have reached air"');
  assert.notEqual(failed.unread, true, 'not owed as an unknown outcome');
}

test('a held Take refused after only busy-head answers reads as the refusal, not "may have reached air"', async () => {
  refused(await take([busy, busy, stale]));
});

test('any answer that wrote nothing counts as such proof: a serialization retry, then a busy head', async () => {
  const retry = { data: null, error: { message: 'could not serialize access', code: '40001' }, status: 500 };
  refused(await take([retry, busy, stale]));
});

test('a gateway\'s 429 is proof too: it never passed the request on', async () => {
  refused(await take([{ data: null, error: { message: 'Too Many Requests', code: '' }, status: 429 }, stale]));
});

test('a held Take refused after an attempt nobody answered still reads as "may have reached air"', async () => {
  const failed = await take([busy, nobody, stale]);
  assert.equal(failed.maybeLanded, true, `an earlier copy may have landed (${failed.message})`);
});

test('a gateway\'s 408 proves nothing: a proxy may send it after passing the request on', async () => {
  const failed = await take([{ data: null, error: { message: 'Request Timeout', code: '' }, status: 408 }, stale]);
  assert.equal(failed.maybeLanded, true, `an earlier copy may have landed (${failed.message})`);
});

test('a held Take refused after an attempt cut at its own deadline, whose request never ended, still reads as "may have reached air"', async () => {
  // The transport ignores the cut, so no error from that attempt ever reaches the send: only the
  // cut itself says it went unanswered (HELD_ATTEMPT_MS, 8 s).
  const failed = await take([busy, 'hang', stale]);
  assert.equal(failed.maybeLanded, true, `an earlier copy may have landed (${failed.message})`);
});
