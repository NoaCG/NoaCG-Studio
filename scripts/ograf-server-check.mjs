// THE OGRAF INTEROP MATRIX THROUGH SUPERFLY.TV'S OGRAF SERVER (#3291).
//
// ograf-server is the reference renderer: the one other OGraf users are most likely to try a
// NoaCG export in. This hands it every package of the interop matrix
// (e2e/fixtures/ograf-library/interop/matrix.json: ones written in the shapes other tools produce,
// and NoaCG's own exports) through its own upload endpoint, opens its renderer page, and drives
// the graphic only through its HTTP control API. What each beat answered, and what the renderer's
// page then showed, is the package's `server` cell; a run compares with the recorded cells, so a
// known mismatch is a named result and a new one is news.
//
// The beats: load; every step, with an update and a second copy on another layer after the first;
// one play past the last step and a stop after it; a second take; every custom action and one the
// graphic does not declare; a jump to the last step without animation; stop while on air; clear.
//
// A status code is not a graphic, so every beat also reads the page: `drawn` or `blank` is the
// page's own pixels, `moved` or `unmoved` is whether the graphic's content came to rest differing
// from before the beat (`running` when it never rests), and `shows` is whether the text just sent
// is in it.
//
// Each package gets a server of its own on a free port, in an empty folder: the server keeps one
// graphic per manifest id, and four rows of the matrix are the same design exported four ways.
//
// THE SERVER IS NOT VENDORED (MIT, but a whole application and its dependencies). Build it first:
//
//   git clone https://github.com/SuperFlyTV/ograf-server <dir>
//   git -C <dir> checkout <tools.ograf-server.commit from matrix.json>
//   (cd <dir> && corepack yarn install --immutable && corepack yarn build)
//
// Where repo.yarnpkg.com is blocked, COREPACK_NPM_REGISTRY=https://registry.npmjs.org makes corepack
// take the same yarn from npm. YARN_ENABLE_SCRIPTS=false is enough for the build.
//
// Usage (browser work - enqueue it):
//
//   npm run queue -- "node scripts/ograf-server-check.mjs --server <dir>"
//   node scripts/ograf-server-check.mjs --server <dir> [--record] [--only <row>]
//
// `--record` writes the answers into the matrix instead of comparing; `--only` prints one row's.
// Every request, answer and picture is left in ograf-external-out/interop. Exit 1 on a difference,
// 2 on a checkout that is not the pinned commit or not built.
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import JSZip from 'jszip';
import { GRAPHIC_BODY_SCRIPT } from '../e2e/_graphicBody.ts';
import { interopPackages, pinnedCheckout, settleCells } from './ograf-interop-matrix.mjs';
import { defaults, flag, payloadFor, prepareOut, root, say, startChild, stopChild, stopChildren, waitFor } from './ograf-walk-common.mjs';

const checkout = pinnedCheckout('--server', 'ograf-server');
const serverMain = join(checkout, 'packages/server/dist/main.js');
const rendererDist = join(checkout, 'packages/renderer-layer/dist');
if (!existsSync(serverMain) || !existsSync(rendererDist)) {
  console.error(`The server at ${checkout} is not built: run the lines in this file's header.`);
  process.exit(2);
}
const only = flag('--only');
const outDir = join(root, 'ograf-external-out/interop');

/** Rows driven at once, each in a browser of its own. */
const LANES = 8;
/** The text an update sends, and the one the second copy is loaded with. */
const UPDATED = 'Interop Update';
const SECOND = 'Second Copy';

/** Ports given to this run's servers: a lane must never be handed one another lane is about to use. */
const taken = new Set();
async function freePort() {
  for (;;) {
    const port = await new Promise((done, fail) => {
      const probe = createServer();
      probe.once('error', fail);
      probe.listen(0, '127.0.0.1', () => {
        const { port } = probe.address();
        probe.close(() => done(port));
      });
    });
    if (taken.has(port)) continue;
    taken.add(port);
    return port;
  }
}

/** A server of its own, with an empty store: it keeps its graphics and finds its pages from its working folder. */
async function startOgrafServer() {
  const home = mkdtempSync(join(tmpdir(), 'noacg-ograf-server-'));
  const cwd = join(home, 'server');
  mkdirSync(cwd);
  symlinkSync(rendererDist.slice(0, -'/dist'.length), join(home, 'renderer-layer'), 'junction');
  const port = await freePort();
  // Somebody else's program: it is given a path to run on, and none of this shell's variables.
  const child = startChild(process.execPath, [serverMain, '--port', String(port)], { cwd, env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot } });
  const origin = `http://127.0.0.1:${port}`;
  await waitFor(`${origin}/api/ograf/v1/graphics`, 'ograf-server', 20_000);
  if (child.exitCode !== null) throw new Error(`ograf-server stopped at once, and something else answers on ${origin}`);
  return {
    origin,
    stop() {
      stopChild(child);
      rmSync(home, { recursive: true, force: true, maxRetries: 5 });
    },
  };
}

/** In the page: what the graphic on layer `z` holds - its text, its probe attributes, its boxes. */
const READ_LAYER = (z) => {
  const layer = [...document.querySelectorAll('div')].find((el) => el.style.position === 'fixed' && el.style.zIndex === String(z));
  const host = layer?.firstElementChild;
  if (!host) return null;
  /* global graphicBody -- the renderer page's, from GRAPHIC_BODY_SCRIPT */
  const body = graphicBody(host);
  const inside = [...(body === host && host.shadowRoot ? host.shadowRoot : body).querySelectorAll('*')].filter((el) => !el.closest('style, script'));
  return {
    text: inside.flatMap((el) => [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data)).join(' ').replace(/\s+/g, ' ').trim(),
    probe: inside.filter((el) => el.hasAttribute('data-probe')).map((el) => [el.dataset.on, el.dataset.step, el.dataset.text].join('/')),
    boxes: inside.map((el) => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return `${el.tagName}#${el.id}.${el.getAttribute('class')} ${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)} ${Number(cs.opacity).toFixed(2)} ${cs.visibility} ${cs.display} ${cs.color} ${cs.fill}`;
    }),
  };
};

/** In a page: whether a PNG has one pixel that is not fully transparent. */
const HAS_PIXELS = async (b64) => {
  const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
  const canvas = new OffscreenCanvas(image.width, image.height);
  const context = canvas.getContext('2d');
  context.drawImage(image, 0, 0);
  const { data } = context.getImageData(0, 0, image.width, image.height);
  for (let i = 3; i < data.length; i += 4) if (data[i]) return true;
  return false;
};

const squash = (text) => text.replace(/\s+/g, '').toLowerCase();

/** One package through a server of its own; answers its cell, a line per beat. */
async function drive(browser, { name, files }) {
  const dir = join(outDir, name);
  mkdirSync(dir, { recursive: true });
  const log = [];
  const cell = [];
  const trouble = new Set();
  const server = await startOgrafServer();
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  try {
    const api = async (method, path, body) => {
      const res = await fetch(`${server.origin}/api/ograf/v1${path}`, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
      const text = await res.text();
      let answer;
      try {
        answer = JSON.parse(text);
      } catch {
        answer = { text };
      }
      log.push({ method, path, body, status: res.status, answer });
      return { status: res.status, ...answer };
    };

    const zip = new JSZip();
    for (const [file, bytes] of files) zip.file(`${name}/${file}`, bytes);
    const form = new FormData();
    form.set('graphic', new Blob([await zip.generateAsync({ type: 'nodebuffer' })], { type: 'application/zip' }), `${name}.zip`);
    const upload = await fetch(`${server.origin}/api/serverApi/internal/graphics/graphic`, { method: 'POST', body: form });
    const stored = await upload.json();
    log.push({ upload: upload.status, stored });
    const graphicId = stored.graphics?.[0]?.id;
    if (!graphicId) return [`upload: ${upload.status} ${stored.message ?? ''}`.trim()];
    const { graphic: manifest } = await api('GET', `/graphics/${graphicId}`);

    const page = await context.newPage();
    const pixels = await context.newPage();
    page.on('console', (m) => {
      if (['error', 'warning'].includes(m.type())) trouble.add(`console ${m.type()}: ${m.text().slice(0, 200)}`);
    });
    page.on('pageerror', (e) => trouble.add(`page error: ${String(e).slice(0, 200)}`));
    page.on('response', (r) => {
      if (r.status() >= 400) trouble.add(`${r.status()} ${new URL(r.url()).pathname.replace(/^.*\/graphics\/[^/]+\/\d+\//, '')}`);
    });
    // Nothing leaves the machine. The renderer's own online check is answered; anything else a
    // graphic asks another host for is trouble, because a package has to carry what it needs.
    await context.route((url) => url.protocol.startsWith('http') && url.origin !== server.origin, (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === '/docs/logo/ograf-logo-colour.svg') return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg"/>' });
      trouble.add(`asked ${url.host} for ${url.pathname}`);
      return route.abort();
    });
    await page.addInitScript(GRAPHIC_BODY_SCRIPT);
    await page.goto(`${server.origin}/renderer/default/`);
    await page.bringToFront();
    let renderer;
    for (const end = Date.now() + 20_000; !renderer && Date.now() < end; ) {
      renderer = (await api('GET', '/renderers')).renderers?.[0];
      if (!renderer) await page.waitForTimeout(100);
    }
    if (!renderer) throw new Error(`${name}: the renderer page never registered with its server`);
    const { renderer: info } = await api('GET', `/renderers/${renderer.id}`);
    const [first, second] = info.renderTargetSchema.properties.layerId.enum;

    const durations = (manifest.actionDurations ?? []).map((d) => d.duration).filter((d) => d > 0);
    const longest = Math.min(6_000, Math.max(600, ...durations));
    /**
     * Layer `z` at rest: past the longest animation the manifest declares, and unchanged for 1.25 s,
     * which a clock counting seconds never is. One that does not rest within 5 s is `running`.
     */
    const settled = async (z) => {
      const began = Date.now();
      let since = began;
      let last = await page.evaluate(READ_LAYER, z);
      for (;;) {
        await page.waitForTimeout(125);
        const next = await page.evaluate(READ_LAYER, z);
        const now = Date.now();
        if (JSON.stringify(next) !== JSON.stringify(last)) since = now;
        last = next;
        const rested = now - since >= 1_250;
        if (rested && now - began >= longest) return { ...last, there: Boolean(last), running: false };
        if (now - began > longest + 5_000) return { ...last, there: Boolean(last), running: !rested };
      }
    };
    /** What became of a layer between two readings. */
    const change = (before, after) => {
      if (after.running) return 'running';
      const key = (r) => JSON.stringify([r.there, r.text, r.probe, r.boxes]);
      return before.running || key(before) !== key(after) ? 'moved' : 'unmoved';
    };
    let shot = 0;
    const picture = async () => {
      const png = await page.screenshot({ omitBackground: true, path: join(dir, `${String(++shot).padStart(2, '0')}.png`) });
      return (await pixels.evaluate(HAS_PIXELS, png.toString('base64'))) ? 'drawn' : 'blank';
    };

    const act = (layerId, instance, verb, params = {}) =>
      api('POST', `/renderers/${renderer.id}/target/graphicInstance/${verb}`, { renderTarget: { layerId }, graphicInstanceId: instance, params });
    const load = (layerId, data) =>
      api('POST', `/renderers/${renderer.id}/target/graphicInstance/load`, { renderTarget: { layerId }, graphicId, params: { data } });
    const clear = (layerId) => api('PUT', `/renderers/${renderer.id}/target/graphicInstance/clear`, { filters: [{ renderTarget: { layerId } }] });
    /** The Graphic's own answer, or the server's when the call never reached it. */
    const said = (r) => {
      const code = r.statusCode ?? r.status;
      const step = r.currentStep === undefined ? '' : `, step ${r.currentStep}`;
      const why = code === 200 ? '' : ` "${r.statusCode ? r.statusMessage : r.detail ?? r.error}"`;
      return `${code}${why}${step}`;
    };

    const props = manifest.schema?.properties ?? {};
    const data = defaults(props);
    // A field that holds a line of text and nothing narrower: what an update changes.
    const textField = Object.keys(props).find((f) => props[f].type === 'string' && !props[f].enum && !/color|file-path|select/.test(props[f].gddType ?? ''));
    const shows = (reading, text) => (squash(reading.text ?? '').includes(squash(text)) ? `shows "${text}"` : `does not show "${text}"`);

    const loaded = await load(first, data);
    const instance = loaded.graphicInstanceId;
    let now = await settled(0);
    cell.push(`load: ${said(loaded)}, ${await picture()}`);

    /** One call on the first layer and what its layer then holds. */
    const beat = async (name, verb, params) => {
      const answer = await act(first, instance, verb, params);
      const label = typeof name === 'function' ? name(answer) : name;
      const next = await settled(0);
      cell.push(`${label}: ${said(answer)}, ${await picture()}, ${change(now, next)}`);
      now = next;
      return answer;
    };

    // The step count the manifest declares, or -1: the Graphic decides, so it is played until it
    // answers with no step, at most twenty times.
    const declared = manifest.stepCount ?? 1;
    const steps = declared < 0 ? 20 : Math.max(1, declared);
    let lastStep = 0;
    for (let i = 0; i <= steps; i++) {
      const ended = (answer) => (declared < 0 ? answer.currentStep === undefined : i === steps);
      const answer = await beat((a) => (ended(a) ? 'play past the end' : 'play'), 'playAction');
      if (ended(answer)) break;
      lastStep = i;
      if (i > 0) continue;
      if (textField) {
        const answer = await act(first, instance, 'updateAction', { data: { ...data, [textField]: UPDATED } });
        now = await settled(0);
        cell.push(`update: ${said(answer)}, ${await picture()}, ${shows(now, UPDATED)}`);
      }
      const other = await load(second, textField ? { ...data, [textField]: SECOND } : data);
      const played = await act(second, other.graphicInstanceId, 'playAction');
      const copy = await settled(1);
      const own = textField ? `, ${shows(copy, SECOND)}` : '';
      cell.push(`second layer, load and play: ${said(other)}; ${said(played)}${own}, first ${change(now, await settled(0))}`);
      const stopped = await act(second, other.graphicInstanceId, 'stopAction');
      const cleared = await clear(second);
      const gone = !(await settled(1)).there;
      cell.push(`second layer, stop and clear: ${said(stopped)}; ${cleared.status}, ${gone ? 'removed' : 'still there'}, first ${change(now, await settled(0))}`);
    }
    await beat('stop after the end', 'stopAction');
    await beat('play again', 'playAction');
    for (const { id } of manifest.customActions ?? []) await beat(`action ${id}`, `customActions/${id}`, payloadFor(id, manifest, props));
    await beat('undeclared action', 'customActions/no-such-action', {});
    await beat(`play to step ${lastStep}, no animation`, 'playAction', { goto: lastStep, skipAnimation: true });
    await beat('stop', 'stopAction');
    const cleared = await clear(first);
    cell.push(`clear: ${cleared.status}, ${(await settled(0)).there ? 'still there' : 'removed'}, ${await picture()}`);
    // The renderer logs its own errors for calls a graphic refuses; the beats already say those.
    cell.push(...trouble);
    return cell;
  } finally {
    writeFileSync(join(dir, 'log.json'), JSON.stringify({ cell, trouble: [...trouble], log }, null, 2));
    await context.close();
    server.stop();
  }
}

try {
  prepareOut(outDir);
  const queue = (await interopPackages()).filter((p) => !only || p.name === only);
  if (!queue.length) throw new Error(`The matrix has no row "${only}".`);
  const results = {};
  await Promise.all(
    Array.from({ length: Math.min(LANES, queue.length) }, async () => {
      const browser = await chromium.launch();
      try {
        for (let row = queue.shift(); row; row = queue.shift()) {
          results[row.name] = await drive(browser, row);
          say(`${row.name}\n${results[row.name].map((l) => `  ${l}`).join('\n')}`);
        }
      } finally {
        await browser.close();
      }
    }),
  );
  if (!only) settleCells('server', results);
} finally {
  stopChildren();
}
