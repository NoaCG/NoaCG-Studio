// SUPERFLY.TV'S OGRAF SERVER, AS THE CHECKS THAT USE IT START IT (#3291, #790).
//
// ograf-server is the reference OGraf renderer. scripts/ograf-server-check.mjs drives packages
// through its control API itself; scripts/ograf-bridge-check.mjs has NoaCG Bridge do it.
//
// THE SERVER IS NOT VENDORED (MIT, but a whole application and its dependencies). Build it first:
//
//   git clone https://github.com/SuperFlyTV/ograf-server <dir>
//   git -C <dir> checkout <tools.ograf-server.commit from matrix.json>
//   (cd <dir> && corepack yarn install --immutable && corepack yarn build)
//
// Where repo.yarnpkg.com is blocked, COREPACK_NPM_REGISTRY=https://registry.npmjs.org makes corepack
// take the same yarn from npm. YARN_ENABLE_SCRIPTS=false is enough for the build.
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import JSZip from 'jszip';
import { pinnedCheckout } from './ograf-interop-matrix.mjs';
import { startChild, stopChild, waitFor } from './ograf-walk-common.mjs';

const MAIN = 'packages/server/dist/main.js';

/** The checkout `--server` names, at the matrix's commit and built; exits 2 if it is not. */
export function referenceServer() {
  const checkout = pinnedCheckout('--server', 'ograf-server');
  if (![MAIN, 'packages/renderer-layer/dist'].every((path) => existsSync(join(checkout, path)))) {
    console.error(`The server at ${checkout} is not built: run the lines at the top of scripts/ograf-reference-server.mjs.`);
    process.exit(2);
  }
  return checkout;
}

/** Ports given to this run's servers: a lane must never be handed one another lane is about to use. */
const taken = new Set();
export async function freePort() {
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
export async function startOgrafServer(checkout) {
  const home = mkdtempSync(join(tmpdir(), 'noacg-ograf-server-'));
  const cwd = join(home, 'server');
  mkdirSync(cwd);
  symlinkSync(join(checkout, 'packages/renderer-layer'), join(home, 'renderer-layer'), 'junction');
  const port = await freePort();
  // Somebody else's program: it is given a path to run on, and none of this shell's variables.
  const child = startChild(process.execPath, [join(checkout, MAIN), '--port', String(port)], { cwd, env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot } });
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

/** A package onto the server, through the upload route of its own that the standard does not have. */
export async function uploadPackage(origin, name, files) {
  const zip = new JSZip();
  for (const [file, bytes] of files) zip.file(`${name}/${file}`, bytes);
  const form = new FormData();
  form.set('graphic', new Blob([await zip.generateAsync({ type: 'nodebuffer' })], { type: 'application/zip' }), `${name}.zip`);
  const upload = await fetch(`${origin}/api/serverApi/internal/graphics/graphic`, { method: 'POST', body: form });
  return { status: upload.status, stored: await upload.json() };
}

/** In the page: what the graphic on layer `z` holds - its text, its probe attributes, its boxes. */
export const READ_LAYER = (z) => {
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
export const HAS_PIXELS = async (b64) => {
  const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
  const canvas = new OffscreenCanvas(image.width, image.height);
  const context = canvas.getContext('2d');
  context.drawImage(image, 0, 0);
  const { data } = context.getImageData(0, 0, image.width, image.height);
  for (let i = 3; i < data.length; i += 4) if (data[i]) return true;
  return false;
};
