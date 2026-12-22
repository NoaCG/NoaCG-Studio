// Verify the exact dual ZIP before download. Never rely on Studio unmounting a
// stopped layer. All URLs resolve against the archive in an empty CLI context.
import {
  closeBrowser,
  launchBrowser,
  newBenchContext,
  packageEntries,
  withTimeout,
} from './dist/draft-cli.mjs';

const origin = 'https://export.invalid';
const types = {
  html: 'text/html',
  css: 'text/css',
  js: 'text/javascript',
  mjs: 'text/javascript',
  woff: 'font/woff',
  woff2: 'font/woff2',
  json: 'application/json',
  webp: 'image/webp',
  png: 'image/png',
  svg: 'image/svg+xml',
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
};

// Read back an actual transparent Chromium frame in a separate blank page, so
// the template cannot fake success by replacing getImageData or the decoder.
async function visible(page, reader) {
  const shot = await page.screenshot({ omitBackground: true });
  return reader.evaluate(async (png) => {
    const image = await createImageBitmap(await (await fetch('data:image/png;base64,' + png)).blob());
    const ctx = new OffscreenCanvas(image.width, image.height).getContext('2d');
    ctx.drawImage(image, 0, 0);
    image.close();
    const rgba = ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height).data;
    for (let i = 3; i < rgba.length; i += 4) if (rgba[i]) return true;
    return false;
  }, shot.toString('base64'));
}

async function probe(bench, files, manifest, ograf) {
  const label = ograf ? 'OGraf' : 'HTML';
  const page = await bench.newPage();
  const reader = await bench.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  try {
    const size = manifest.renderRequirements?.[0]?.resolution;
    const width = size?.width?.ideal ?? size?.width?.exact ?? 1920;
    const height = size?.height?.ideal ?? size?.height?.exact ?? 1080;
    if (width <= 0 || height <= 0 || width * height > 34_000_000) throw Error('Unsupported render size.');
    await page.setViewportSize({ width, height });
    await page.route('**/*', (route) => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin !== origin || req.method() !== 'GET') return route.abort();
      if (url.pathname === '/')
        return route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><style>body{margin:0}</style><body></body>',
        });
      const name = decodeURIComponent(url.pathname.slice(1));
      const body = files.get(name);
      if (!body) {
        errors.push('Missing package asset ' + name);
        return route.abort();
      }
      return route.fulfill({
        contentType: types[name.split('.').pop()] || 'application/octet-stream',
        body: Buffer.from(body),
      });
    });
    // Give each format its own virtual browser clock. GSAP's lag smoothing
    // deliberately slows its timelines on a busy machine, so wall time is unsafe.
    await page.clock.install();
    await page.clock.pauseAt(Date.now() + 1000);
    await page.goto(origin + '/' + (ograf ? '' : manifest.v_noacg.source.html));
    if (ograf)
      await page.evaluate(async (main) => {
        const { default: Graphic } = await import('/' + main);
        customElements.define('test-graphic', Graphic);
        window.graphic = document.body.appendChild(new Graphic());
        const result = await window.graphic.load({});
        if (result.statusCode !== 200) throw Error(result.statusMessage || 'Load failed.');
      }, manifest.main);
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await page.clock.runFor(250);
    if (await visible(page, reader)) throw Error('Visible before Play.');
    for (const action of ['play', 'stop']) {
      const type = action + 'Action';
      await page.evaluate(
        async ({ ograf, action, type }) => {
          if (ograf) {
            const result = await window.graphic[type]({});
            if (result.statusCode !== 200) throw Error(result.statusMessage || type + ' failed.');
          } else window[action]();
        },
        { ograf, action, type },
      );
      const duration = manifest.actionDurations?.find((d) => d.type === type)?.duration;
      const expected = action === 'play';
      const firstStep = manifest.actionDurations?.find((d) => d.type === type)?.steps?.[0]?.duration;
      const durationMs = firstStep >= 0 ? firstStep : duration >= 0 ? duration : 1600;
      const settle = Math.min(9000, Math.ceil(durationMs + 160));
      const autoExit = expected && manifest.stepCount === 0;
      const elapsed = autoExit ? Math.min(180, settle) : settle;
      await page.clock.runFor(elapsed);
      if ((await visible(page, reader)) !== expected) {
        await page.clock.runFor(Math.max(320, settle - elapsed));
        if ((await visible(page, reader)) !== expected)
          throw Error(expected ? 'No visible picture after Play.' : 'Still visible after Stop.');
      }
    }
    if (errors.length) throw Error(errors[0]);
  } catch (e) {
    throw Error(label + ' · ' + e.message.split('\n')[0].slice(0, 240));
  }
}

export async function checkExport(bytes) {
  const files = await packageEntries(bytes);
  const manifestPath = [...files.keys()].find((name) => name.endsWith('.ograf.json'));
  if (!manifestPath) throw Error('Missing OGraf manifest.');
  const manifest = JSON.parse(new TextDecoder().decode(files.get(manifestPath)));
  if (!files.has(manifest.main) || !files.has(manifest.v_noacg?.source?.html))
    throw Error('Missing OGraf or HTML file.');
  const browser = await launchBrowser();
  const html = await newBenchContext(browser, origin);
  const ograf = await newBenchContext(browser, origin);
  const close = () => Promise.all([html.close(), ograf.close()]);
  try {
    await withTimeout(
      Promise.all([probe(html, files, manifest, false), probe(ograf, files, manifest, true)]),
      30000,
      'Export check',
      close,
    );
  } finally {
    await close();
  }
}

let busy = false;
export async function verifyExport({ zip }) {
  if (busy) return { ok: false, error: 'Another download is being verified. Try again shortly.' };
  busy = true;
  try {
    await checkExport(Buffer.from(zip, 'base64'));
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e.message).split('\n')[0].slice(0, 320) };
  } finally {
    await closeBrowser();
    busy = false;
  }
}
