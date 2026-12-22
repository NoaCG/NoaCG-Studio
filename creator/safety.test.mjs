// Exercise shipped bytes in an independent document, without Studio hiding stopped graphics.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from '@playwright/test';
import JSZip from 'jszip';
import { build } from 'vite';

const origin = 'https://draft.test';
const viewport = { width: 1920, height: 1080 };

async function bundle() {
  const { output } = await build({
    configFile: false,
    publicDir: false,
    envFile: false,
    logLevel: 'error',
    define: { __NOACG_E2E__: false, __NOACG_BUILD__: 'null' },
    build: {
      write: false,
      target: 'es2022',
      rolldownOptions: {
        input: {
          changes: resolve('creator/changes.js'),
          delivery: resolve('creator/delivery.ts'),
          bridge: resolve('src/bridge/bridgeApi.ts'),
          tune: resolve('cli/src/preview/tune.ts'),
        },
        preserveEntrySignatures: 'strict',
        output: { entryFileNames: '[name].js' },
      },
    },
  });
  return new Map(output.filter((f) => f.type === 'chunk').map((f) => ['/' + f.fileName, f.code]));
}

async function maxAlpha(page) {
  const png = await page.screenshot({ omitBackground: true });
  return page.evaluate(async (data) => {
    const bitmap = await createImageBitmap(await (await fetch('data:image/png;base64,' + data)).blob());
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext('2d');
    context.drawImage(bitmap, 0, 0);
    const pixels = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
    let max = 0;
    for (let i = 3; i < pixels.length; i += 4) max = Math.max(max, pixels[i]);
    return max;
  }, png.toString('base64'));
}

async function scoreActions(page, manifest) {
  const goal = manifest.customActions.find((action) => action.id === 'goalA');
  assert.equal(goal.schema, null, 'a generated form must have no default score to send');
  assert.deepEqual(goal.v_noacg.adjust, { f1: 1 });
  const result = await page.evaluate(async () => {
    const scores = [];
    async function record(response) {
      if (response.statusCode !== 200) throw Error(response.statusMessage);
      scores.push(window.g.shadowRoot.querySelector('#f1').textContent.trim());
    }
    await record(await window.g.updateAction({ data: { f1: 3 } }));
    for (const payload of [undefined, {}, { f1: 9 }, { f1: 0 }, undefined]) {
      await record(await window.g.customAction({ id: 'goalA', payload }));
    }
    return scores;
  });
  assert.deepEqual(result, ['3', '4', '5', '9', '0', '1']);
}

test(
  'Creator transparency leaves both exported files clear, standalone and absolute OGraf scores agree',
  { timeout: 180_000 },
  async (t) => {
    const chunks = await bundle();
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined });
    t.after(() => browser.close());
    const context = await browser.newContext({ viewport });
    await context.clock.install();
    await context.clock.pauseAt(Date.now() + 1000);
    let zip;
    const errors = [];
    context.on('page', (p) => p.on('pageerror', (e) => errors.push(e.message)));
    await context.route('**/*', async (route) => {
      const { origin: host, pathname } = new URL(route.request().url());
      if (host !== origin) return route.abort();
      if (pathname === '/')
        return route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><style>body{margin:0}</style><body></body>',
        });
      if (chunks.has(pathname))
        return route.fulfill({ contentType: 'text/javascript', body: chunks.get(pathname) });
      if (/^\/fonts\/[\w.-]+$/.test(pathname))
        return route.fulfill({ body: await readFile('public' + pathname) });
      const asset = zip?.file(pathname.slice(1));
      if (!asset) return route.abort();
      const type = pathname.split('.').pop();
      const contentType =
        { mjs: 'text/javascript', js: 'text/javascript', html: 'text/html', css: 'text/css' }[type] ??
        'application/octet-stream';
      return route.fulfill({ contentType, body: await asset.async('nodebuffer') });
    });
    const author = await context.newPage();
    await author.goto(origin);
    for (const kind of ['scoreboard', 'lower-third', 'title-card', 'ticker', 'winner-card']) {
      const bytes = await author.evaluate(async (create) => {
        const { makeDraft, newProject } = await import('/changes.js');
        const { readRootSelector } = await import('/tune.js');
        const { forDelivery } = await import('/delivery.js');
        const { exportPackage } = await import('/bridge.js');
        const { project } = await makeDraft(newProject('Safety'), [{ create, motion: 'Essential' }]);
        const { id, template } = project.graphics[0];
        const selector = readRootSelector(template.js);
        const edited = await makeDraft(project, [
          { id, styles: [{ selector, declarations: { opacity: '92%' } }] },
        ]);
        const data = await exportPackage(forDelivery(edited.project.graphics[0].template));
        return new Promise((resolve) => {
          const f = new FileReader();
          f.onload = () => resolve(f.result.split(',')[1]);
          f.readAsDataURL(new Blob([data]));
        });
      }, kind);
      zip = await JSZip.loadAsync(Buffer.from(bytes, 'base64'));
      const files = Object.keys(zip.files);
      const manifest = JSON.parse(
        await zip.file(files.find((n) => n.endsWith('.ograf.json'))).async('string'),
      );
      for (const ograf of [true, false]) {
        const page = await context.newPage();
        const label = kind + (ograf ? ' OGraf' : ' HTML');
        if (ograf) {
          await page.goto(origin);
          assert.equal(
            await page.evaluate(
              async (path) => {
                const { default: Graphic } = await import(path);
                customElements.define('probe-graphic', Graphic);
                window.g = document.body.appendChild(new Graphic());
                return (await window.g.load({})).statusCode;
              },
              '/' + files.find((n) => n.endsWith('graphic.mjs')),
            ),
            200,
          );
        } else {
          await page.goto(
            origin + '/' + files.find((n) => n.endsWith('.html') && !n.includes('controlpanel')),
          );
        }
        await page.evaluate(() => document.fonts.ready);
        assert.equal(await maxAlpha(page), 0, label + ' before Play');
        await page.evaluate(() => (window.g ? window.g.playAction({}) : (window.play(), null)));
        await page.clock.runFor(1200);
        const alpha = await maxAlpha(page);
        assert.ok(alpha > 0 && alpha < 255, label + ' on air alpha ' + alpha);
        if (ograf && kind === 'scoreboard') await scoreActions(page, manifest);
        await page.evaluate(() => (window.g ? window.g.stopAction({}) : (window.stop(), null)));
        await page.clock.runFor(1200);
        assert.equal(await maxAlpha(page), 0, label + ' after Stop');
        await page.close();
        t.diagnostic(label + ' cleared after Stop');
      }
      if (kind === 'lower-third') {
        // The runtime check must block the old fault even for a saved legacy draft.
        const { verifyExport } = await import('./verify-export.mjs');
        if (process.env.CHROMIUM) process.env.NOACG_BROWSER = process.env.CHROMIUM;
        assert.deepEqual(await verifyExport({ zip: bytes }), { ok: true });
        const css = files.find((n) => n.endsWith('/css/template.css'));
        zip.file(css, (await zip.file(css).async('string')) + '\n.lower-third { opacity:0.92 !important; }');
        const broken = await verifyExport({ zip: await zip.generateAsync({ type: 'base64' }) });
        assert.equal(broken.ok, false);
        assert.match(broken.error, /HTML .*Visible before Play/);
      }
    }
    assert.deepEqual(errors, []);
  },
);
