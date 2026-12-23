// NOACG BRIDGE AGAINST SUPERFLY.TV'S OGRAF SERVER (#790).
//
// The Bridge's OGraf adapter is pinned request by request against a fake server
// (cli/test/ograf.test.mjs, e2e/bridge-ograf.spec.ts). This is the real one: the `noacg bridge`
// command itself, told over its own HTTP routes to list, take, update, step, take off and clear
// graphics on ograf-server, with the server's renderer page read after every verb. A NoaCG export
// with one step, one with several, and two packages in other tools' shapes go through it, one of
// them with a table of rows, whose data has to arrive typed.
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
import { defaults, prepareOut, root, say, startChild, stopChildren, waitFor } from './ograf-walk-common.mjs';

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

const squash = (text) => text.replace(/\s+/g, '').toLowerCase();

/** One package on a renderer page of its own, every verb through the Bridge. */
async function drive(p, origin, call) {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    // Nothing leaves the machine.
    await context.route((url) => url.protocol.startsWith('http') && url.origin !== origin, (route) => route.abort());
    const page = await context.newPage();
    const pixels = await context.newPage();
    await page.addInitScript(GRAPHIC_BODY_SCRIPT);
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

    const take = await act({ verb: 'take', item, data: { ...data, [field]: 'Bridge Take' } });
    let seen = await look();
    check(`${p.name}: take puts it on air with the cue's text`, take.ok && seen.drawn && has(seen, 'Bridge Take'), { take, seen });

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

    for (let step = 1; step < (p.manifest.stepCount ?? 1); step++) {
      const next = await act({ verb: 'next' });
      const after = await look();
      check(`${p.name}: next goes to step ${step + 1}`, next.ok && after.drawn && after.boxes !== seen.boxes, { next, after });
      seen = after;
    }

    const out = await act({ verb: 'out' });
    // One package keeps its title up after a stop, by its own code: the matrix records it.
    const stays = [...matrix.packages, ...matrix.exports].find((row) => row.name === p.name).server.some((cell) => /^stop: 200, drawn/.test(cell));
    const before = seen;
    seen = await look();
    check(`${p.name}: out takes it off air`, out.ok && (stays ? seen.boxes !== before.boxes : !seen.drawn), { out, seen });

    const clear = await act({ verb: 'clear' });
    check(`${p.name}: All out removes it`, clear.ok && (await look()).text === null, clear);
    const nothing = await act({ verb: 'update', data: {} });
    check(`${p.name}: an update with nothing on air says so`, nothing.error?.code === 'not-found', nothing);

    await page.close();
    const known = async () => (await fetch(`${origin}/api/ograf/v1/renderers`).then((r) => r.json())).renderers.some((r) => r.id === rendererId);
    for (const end = Date.now() + 10_000; (await known()) && Date.now() < end; ) await new Promise((r) => setTimeout(r, 100));
    const gone = await act({ verb: 'out' });
    check(`${p.name}: a closed renderer page is named`, gone.error?.code === 'not-found' && /Renderer not found/.test(gone.error.raw), gone);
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
  startChild(process.execPath, [join(root, 'cli/dist/index.js'), 'bridge', '--port', String(port), '--token', TOKEN, '--no-open'], {
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home, XDG_CONFIG_HOME: home },
  });
  await waitFor(`${bridge}/health`, 'NoaCG Bridge', 20_000);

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

  // One renderer each, so the packages are driven side by side.
  await Promise.all(packages.map((p) => drive(p, server.origin, call)));
  say(failed ? `${failed} check(s) failed` : 'NoaCG Bridge drives ograf-server as it should');
  process.exitCode = failed ? 1 : 0;
} finally {
  writeFileSync(join(outDir, 'log.json'), JSON.stringify(log, null, 2));
  server?.stop();
  stopChildren();
  rmSync(home, { recursive: true, force: true, maxRetries: 5 });
}
