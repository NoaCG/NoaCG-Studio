// guards: src/control/panelRelay.ts
//
// PANEL ✓ MEANS A PRESS REACHES THIS PAGE (issue #2521). The answering page's lease renews over
// plain requests, while presses arrive on the press channel, which the Realtime client rejoins on
// its own backoff after a drop. The page says it answers the panel only while it holds the lease and
// the press channel is joined; in between it says it is connecting.

import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const SUPABASE = /\/src\/backend\/supabase\.ts$/;
registerHooks({
  resolve(spec, ctx, next) {
    if (ctx.parentURL && /^\.\.?\//.test(spec)) {
      const bare = !/\.[a-z]+$/.test(spec);
      if (bare || /\.js$/.test(spec)) {
        const url = new URL(bare ? `${spec}.ts` : spec.replace(/\.js$/, '.ts'), ctx.parentURL);
        if (existsSync(fileURLToPath(url))) return next(url.href, ctx);
      }
    }
    return next(spec, ctx);
  },
  load(url, ctx, next) {
    if (SUPABASE.test(url)) return { format: 'module', source: 'export const getSupabase = async () => globalThis.__panelBackend ?? null;', shortCircuit: true };
    return next(url, ctx);
  },
});

const storage = new Map();
globalThis.window = {
  sessionStorage: { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, String(v)), removeItem: (k) => storage.delete(k) },
  addEventListener: () => {},
  removeEventListener: () => {},
};

const { answerPanel, PANEL_BEAT_MS } = await import('../src/control/panelRelay.ts');

async function drain() {
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
}

/** A backend whose lease always holds, and whose channels' join status the test reports by hand. */
function backend() {
  const joins = new Map();
  const sent = [];
  const renewals = { n: 0 };
  globalThis.__panelBackend = {
    rpc: async (name) => {
      if (name === 'panel_renew') renewals.n++;
      if (name === 'panel_lease') return { data: { ok: true, claim: 3, press_topic: 'pnp', feedback_topic: 'pfb' }, error: null };
      return { data: { ok: true }, error: null };
    },
    channel: (topic) => ({
      on: () => undefined,
      subscribe: (cb) => joins.set(topic, cb),
      send: async ({ event }) => sent.push({ topic, event }),
    }),
    removeChannel: async () => {},
  };
  return { join: (topic, s) => joins.get(topic)?.(s), sent, renewals };
}

test('the page answers the panel only while its press channel is joined, through a drop the lease outlives', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'] });
  const wire = backend();
  const statuses = [];
  answerPanel({
    slug: 'show',
    where: 'production',
    move: false,
    label: 'Page',
    snapshot: () => ({ live: [], rows: [] }),
    runs: new Set(),
    run: () => {},
    onStatus: (s) => statuses.push(s.kind),
    onPress: () => {},
  });
  const now = () => statuses.at(-1);
  await drain();
  wire.join('pfb', 'SUBSCRIBED');
  await drain();
  // The lease is held, but no press can reach the page yet.
  assert.equal(now(), 'claiming');

  wire.join('pnp', 'SUBSCRIBED');
  await drain();
  assert.equal(now(), 'answering');

  // The socket drops: the press channel errors, the client rejoins it on its own backoff, and the
  // lease renews meanwhile.
  wire.join('pnp', 'CHANNEL_ERROR');
  await drain();
  const before = wire.renewals.n;
  const published = wire.sent.length;
  t.mock.timers.tick(PANEL_BEAT_MS * 2);
  await drain();
  assert.ok(wire.renewals.n > before, 'the lease renews through the drop');
  assert.equal(now(), 'claiming');

  wire.join('pnp', 'TIMED_OUT');
  await drain();
  assert.equal(now(), 'claiming');

  wire.join('pnp', 'SUBSCRIBED');
  await drain();
  assert.equal(now(), 'answering');
  // Joined again, the page publishes what the keys draw from: a `want` sent in the gap was lost.
  assert.ok(wire.sent.slice(published).some((m) => m.event === 'state'), 'state republished on rejoin');
  // Each change is told once.
  assert.deepEqual(statuses, ['claiming', 'answering', 'claiming', 'answering']);

});
