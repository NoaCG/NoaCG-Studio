// NOACG BRIDGE AGAINST SUPERFLY.TV'S OGRAF SERVER (#790).
//
// The Bridge's OGraf adapter is pinned request by request against a fake server
// (cli/test/ograf.test.mjs, e2e/bridge-ograf.spec.ts). This is the real one: the `noacg bridge`
// command itself, told over its own HTTP routes to list, take, update, step, take off and clear
// graphics on ograf-server, with the server's renderer page read after every verb. A NoaCG export
// with one step, one with several, and two packages in other tools' shapes go through it, one of
// them with a table of rows, whose data has to arrive typed. After every verb the Bridge's own reading
// of the place is compared with what was done, through a renderer page that is reloaded, cut off and then closed,
// and at the end through a restart of the Bridge.
//
// The server and the CLI are built first: scripts/ograf-reference-server.mjs says how for the
// server, and `npm --prefix cli run build` makes the CLI.
//
// Usage (browser work - enqueue it):
//
//   npm run queue -- "node scripts/ograf-bridge-check.mjs --server <dir>"
//
// Pictures and the Bridge's answers are left in ograf-external-out/bridge. Exit 1 when a check
// fails, 2 on a server checkout that is not the pinned commit or not built.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import { GRAPHIC_BODY_SCRIPT } from '../e2e/_graphicBody.ts';
import { interopPackages, matrix } from './ograf-interop-matrix.mjs';
import { freePort, HAS_PIXELS, READ_LAYER, referenceServer, startOgrafServer, uploadPackage } from './ograf-reference-server.mjs';
import { defaults, prepareOut, root, say, startChild, stopChild, stopChildren, waitFor } from './ograf-walk-common.mjs';

const checkout = referenceServer();
const outDir = join(root, 'ograf-external-out/bridge');
/** The rows of the interop matrix this drives. */
const ROWS = ['hairline-live', 'clean-steps', 'two-step', 'nested-table'];
const TOKEN = 'ograf-bridge-check-token';
/** Long enough for any of these graphics to come to rest. */
const REST_MS = 2_500;

const log = [];
let failed = 0;
function check(name, ok, detail) {
  if (!ok) failed++;
  say(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `\n     ${JSON.stringify(detail)}`}`);
}

/** Until `done`, or ten seconds: what is checked next says which. */
async function waitUntil(done) {
  for (const end = Date.now() + 10_000; !(await done()) && Date.now() < end; ) await new Promise((r) => setTimeout(r, 100));
}

const squash = (text) => text.replace(/\s+/g, '').toLowerCase();

/** One package on a renderer page of its own, every verb through the Bridge. `restarted` resolves once
 *  every package is ready for the Bridge to restart and it has. */
async function drive(p, origin, call, restarted) {
  const stays = [...matrix.packages, ...matrix.exports].find((row) => row.name === p.name).server.some((cell) => /^stop: 200, drawn/.test(cell));
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    // Nothing leaves the machine.
    await context.route((url) => url.protocol.startsWith('http') && url.origin !== origin, (route) => route.abort());
    const page = await context.newPage();
    const pixels = await context.newPage();
    await page.addInitScript(GRAPHIC_BODY_SCRIPT);
    // The page's connection to the server, passed through untouched, so the check can cut it.
    let cut;
    await page.routeWebSocket(/.*/, (socket) => {
      const server = socket.connectToServer();
      cut = async () => {
        await server.close();
        await socket.close();
      };
    });
    // An id of its own: without one the server numbers the page, and again at every reload.
    await page.goto(`${origin}/renderer/default/?id=${p.name}&name=${p.name}`);
    await page.bringToFront();
    const rendererId = `renderer-${p.name}`;
    await waitFor(`${origin}/api/ograf/v1/renderers/${rendererId}`, 'The renderer page', 20_000);

    const listed = await call('/list', { kind: 'template' });
    check(`${p.name}: list has the graphic`, listed.items?.some((i) => i.name === p.id), listed.items);
    const renderer = listed.renderers?.find((r) => r.id === rendererId);
    check(`${p.name}: an idle renderer lists its layers`, renderer?.name === p.name && renderer.targets?.length === 5 && renderer.targets[0].name === 'Layer 0', listed.renderers);

    const slot = { adapter: 'ograf', rendererId, renderTarget: { layerId: 'layer-0' } };
    const act = (action) => call('/act', { action: { slot, ...action } });
    /** The Bridge's reading of the place: how many graphics are loaded, and what it says of its own. */
    const reading = async () => {
      const place = (await call('/state', { slots: [slot] })).places?.find((q) => q.slot.rendererId === rendererId);
      const { read, graphics, instance, graphic, cueId, step, ended, stopped, unconfirmed } = place ?? {};
      return { read, loaded: graphics?.length, instance, graphic, cueId, step, ended, stopped, unconfirmed };
    };
    const reads = async (what, wanted) => {
      const seen = await reading();
      check(`${p.name}: the place reads ${what}`, Object.entries(wanted).every(([k, v]) => seen[k] === v), { seen, wanted });
    };
    let shot = 0;
    /** The layer once it has come to rest: its text, and whether anything is painted. */
    const look = async () => {
      await page.waitForTimeout(REST_MS);
      const png = await page.screenshot({ omitBackground: true, path: join(outDir, `${p.name}-${String(++shot).padStart(2, '0')}.png`) });
      const layer = await page.evaluate(READ_LAYER, 0);
      return { text: layer?.text ?? null, boxes: JSON.stringify(layer?.boxes), drawn: await pixels.evaluate(HAS_PIXELS, png.toString('base64')) };
    };
    const has = (seen, text) => squash(seen.text ?? '').includes(squash(text));

    const props = p.manifest.schema?.properties ?? {};
    const data = defaults(props);
    const field = Object.keys(data).find((k) => typeof data[k] === 'string');
    const table = Object.keys(data).find((k) => Array.isArray(data[k]));
    const item = { kind: 'template', name: p.id };
    const cueId = `cue-${p.name}`;
    const steps = p.manifest.stepCount ?? 1;

    const { manifest } = await call('/graphic', { name: p.id });
    check(`${p.name}: the Bridge hands over the manifest`, manifest?.id === p.manifest.id && JSON.stringify(manifest.schema) === JSON.stringify(p.manifest.schema), manifest);
    await reads('empty', { read: true, loaded: 0, instance: undefined });

    const take = await act({ verb: 'take', item, cueId, data: { ...data, [field]: 'Bridge Take' } });
    let seen = await look();
    check(`${p.name}: take puts it on air with the cue's text`, take.ok && seen.drawn && has(seen, 'Bridge Take'), { take, seen });
    const own = { read: true, loaded: 1, instance: take.instance, graphic: p.id, cueId };
    await reads('as taken', { ...own, step: take.step, stopped: undefined, ended: undefined, unconfirmed: undefined });

    const update = await act({ verb: 'update', data: { ...data, [field]: 'Bridge Update' } });
    seen = await look();
    check(`${p.name}: update changes the text on air`, update.ok && seen.drawn && has(seen, 'Bridge Update'), { update, seen });

    if (table) {
      const [first, ...others] = data[table];
      const word = Object.keys(first).find((k) => typeof first[k] === 'string');
      const rows = await act({ verb: 'update', data: { ...data, [table]: [{ ...first, [word]: 'Zed Row' }, ...others] } });
      const shown = await look();
      check(`${p.name}: a table's rows arrive as rows`, rows.ok && has(shown, 'Zed Row') && has(shown, others[0][word]), { rows, shown });
      await act({ verb: 'update', data: { ...data, [field]: 'Bridge Update' } });
    }

    const missing = await act({ verb: 'take', item: { ...item, name: 'no-such-graphic' } });
    const still = await look();
    check(`${p.name}: a take of a missing graphic leaves it on air`, missing.error?.code === 'not-found' && still.drawn && has(still, 'Bridge Update'), { missing, still });

    for (let step = 1; step < steps; step++) {
      const next = await act({ verb: 'next' });
      const after = await look();
      check(`${p.name}: next goes to step ${step + 1}`, next.ok && after.drawn && after.boxes !== seen.boxes, { next, after });
      await reads(`step ${step + 1}`, { ...own, step: next.step, ended: undefined });
      seen = after;
    }
    say(`     ${p.name}: ${steps} step(s), the last named ${(await reading()).step}`);

    const out = await act({ verb: 'out', item });
    // One package keeps its title up after a stop, by its own code: the matrix records it.
    const before = seen;
    seen = await look();
    check(`${p.name}: out takes it off air`, out.ok && (stays ? seen.boxes !== before.boxes : !seen.drawn), { out, seen });
    await reads('stopped, and still loaded', { ...own, stopped: true });
    const again = await act({ verb: 'next', item });
    check(`${p.name}: next after out sends nothing`, again.error?.code === 'refused' && (await look()).drawn === stays, again);

    const clear = await act({ verb: 'clear' });
    check(`${p.name}: All out removes it`, clear.ok && (await look()).text === null, clear);
    const nothing = await act({ verb: 'update', data: {} });
    check(`${p.name}: an update with nothing on air says so`, nothing.error?.code === 'not-found', nothing);
    await reads('empty after All out', { read: true, loaded: 0, instance: undefined });

    // A reloaded renderer page holds nothing, and the Bridge does not say otherwise.
    await act({ verb: 'take', item, cueId, data });
    await page.reload();
    await waitFor(`${origin}/api/ograf/v1/renderers/${rendererId}`, 'The reloaded renderer page', 20_000);
    await waitUntil(async () => (await reading()).loaded === 0);
    await reads('empty after the renderer page is reloaded', { read: true, loaded: 0, instance: undefined });
    const lost = await act({ verb: 'update', data });
    check(`${p.name}: an update after the reload goes nowhere`, lost.error?.code === 'not-found', lost);
    const retake = await act({ verb: 'take', item, cueId, data: { ...data, [field]: 'Bridge Again' } });
    seen = await look();
    check(`${p.name}: a take after the reload is on air`, retake.ok && seen.drawn && has(seen, 'Bridge Again'), { retake, seen });

    // The page loses its connection and makes it again: the graphic stays up, and the Bridge still knows it.
    await cut();
    await waitUntil(async () => (await reading()).loaded === 0);
    await reads('empty while the renderer is not connected', { read: true, loaded: 0, instance: undefined });
    await waitUntil(async () => (await reading()).loaded === 1);
    await reads('as taken once it is back', { ...own, instance: retake.instance, step: retake.step });
    const back = await act({ verb: 'update', data: { ...data, [field]: 'Bridge Back' } });
    seen = await look();
    check(`${p.name}: an update reaches the graphic after the connection is back`, back.ok && seen.drawn && has(seen, 'Bridge Back'), { back, seen });

    // Past its last step a graphic takes itself off, and the reading says so.
    if (steps > 0) {
      let past;
      for (let press = 0; press < steps; press++) past = await act({ verb: 'next', item });
      seen = await look();
      // One package refuses to be played past its end, by its own code, and so stays on air.
      const ends = past.ok || !/^playAction 400/.test(past.error?.raw);
      check(`${p.name}: next past the last step ${ends ? 'ends it' : 'is refused by the graphic'}`, ends ? past.ended === true && past.step === undefined : seen.drawn, past);
      await reads(ends ? 'ended' : 'still on its last step', { ...own, instance: retake.instance, step: ends ? undefined : steps - 1, ended: ends || undefined });
      check(`${p.name}: a take after the end is on air`, (await act({ verb: 'take', item, cueId, data })).ok && (await look()).drawn, seen);
    }

    // The Bridge restarted under a graphic on air: it is loaded, nobody's, and out still reaches it.
    await restarted();
    await reads('loaded and unknown after a Bridge restart', { read: true, loaded: 1, instance: undefined });
    const unknown = await act({ verb: 'update', data });
    check(`${p.name}: an update after the restart is refused`, unknown.error?.code === 'not-found', unknown);
    const stop = await act({ verb: 'out', item });
    seen = await look();
    check(`${p.name}: out after the restart takes it off`, stop.ok && (stays || !seen.drawn), { stop, seen });

    await page.close();
    await waitUntil(async () => !(await fetch(`${origin}/api/ograf/v1/renderers`).then((r) => r.json())).renderers.some((r) => r.id === rendererId));
    await reads('empty once the renderer page is closed', { read: true, loaded: 0, instance: undefined });
    const gone = await act({ verb: 'out', item });
    check(`${p.name}: a closed renderer page is named`, gone.error?.code === 'not-found' && /not connected/.test(gone.error.detail), gone);
  } finally {
    await browser.close();
  }
}

const home = mkdtempSync(join(tmpdir(), 'noacg-bridge-check-'));
let server;
try {
  prepareOut(outDir);
  const packages = await interopPackages(ROWS);
  server = await startOgrafServer(checkout);
  for (const p of packages) {
    const { status, stored } = await uploadPackage(server.origin, p.name, p.files);
    p.id = stored.graphics?.[0]?.id;
    if (!p.id) throw new Error(`ograf-server did not take ${p.name}: ${status} ${JSON.stringify(stored)}`);
    p.manifest = (await (await fetch(`${server.origin}/api/ograf/v1/graphics/${p.id}`)).json()).graphic;
  }

  // The command an operator runs, with an empty home of its own: no pairing of this machine's is read.
  const port = await freePort();
  const bridge = `http://127.0.0.1:${port}`;
  const startBridge = async () => {
    const child = startChild(process.execPath, [join(root, 'cli/dist/index.js'), 'bridge', '--port', String(port), '--token', TOKEN, '--no-open'], {
      env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home, XDG_CONFIG_HOME: home },
    });
    await waitFor(`${bridge}/health`, 'NoaCG Bridge', 20_000);
    return child;
  };
  let running = await startBridge();

  const target = { adapter: 'ograf', baseUrl: `${server.origin}/api` };
  const call = async (route, body) => {
    const res = await fetch(`${bridge}${route}`, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify({ target, ...body }) });
    const reply = await res.json();
    log.push({ route, body, reply });
    return reply;
  };

  const status = await call('/status', {});
  check('status names the server', status.ok && Boolean(status.version), status);
  const bare = await call('/status', { target: { ...target, baseUrl: server.origin } });
  check('the address without /api says what is missing', bare.error?.code === 'not-found' && bare.error.detail.includes('/api'), bare);

  // One renderer each, so the packages are driven side by side. They share the Bridge, so its restart
  // waits for all of them; one that failed before it no longer counts.
  let waiting = packages.length;
  let go;
  const restart = new Promise((done) => (go = done));
  const arrived = () => {
    if (--waiting > 0) return;
    go((async () => {
      const closed = new Promise((done) => running.once('exit', done));
      stopChild(running);
      await closed;
      running = await startBridge();
    })());
  };
  await Promise.all(packages.map((p) => {
    let counted = false;
    const arrive = () => {
      if (!counted) arrived();
      counted = true;
    };
    return drive(p, server.origin, call, () => {
      arrive();
      return restart;
    }).finally(arrive);
  }));
  say(failed ? `${failed} check(s) failed` : 'NoaCG Bridge drives ograf-server as it should');
  process.exitCode = failed ? 1 : 0;
} finally {
  writeFileSync(join(outDir, 'log.json'), JSON.stringify(log, null, 2));
  server?.stop();
  stopChildren();
  rmSync(home, { recursive: true, force: true, maxRetries: 5 });
}
