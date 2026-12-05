// Capture each catalog design's PREVIEW IMAGE for its public page (/templates/<slug>) and the
// /templates hub: the design itself, settled on its own default text, framed on the graphic.
//
//   npm run dev:worktree                                  (in another shell)
//   node scripts/template-previews.mjs [--only=lt01,sb14] [--missing]
//
// One JPEG per design at public/template-previews/<variant id>.jpg, 1200x630 (the size every
// share card asks for). Keyed by the variant id, which never changes, rather than the page slug,
// which follows the name. The template page's og:image and the hub's cards reference these files,
// and scripts/prerender.test.mjs fails while a design has none, so a new design is captured in the
// change that adds it: `--missing` takes only those.
//
// The picture is the same one the /ograf page and the app's thumbnails show: composeDocument's
// settled document (preview/composeDocument.ts settleWithData) framed on the box it reports
// (preview/frameGraphic.ts), so a lower third fills the card instead of sitting in a corner of an
// empty 1920x1080 frame. It runs against the dev server because the designs load their fonts
// from it.
//
// Not part of any suite: it produces committed assets and asserts nothing. A design whose look
// changes on purpose is re-captured with --only.

import { chromium } from '@playwright/test';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const PREVIEW_DIR = join(projectRoot, 'public', 'template-previews');
const PREVIEW_SIZE = { width: 1200, height: 630 };

const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const only = arg('only') ? new Set(arg('only').split(',').map((s) => s.trim())) : null;
const missing = process.argv.includes('--missing');

const port = execSync('node scripts/dev-port.mjs', { cwd: projectRoot, windowsHide: true }).toString().trim();
const base = arg('base') ?? `http://localhost:${port}`;

mkdirSync(PREVIEW_DIR, { recursive: true });

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: PREVIEW_SIZE, deviceScaleFactor: 1 });
  // A plain page of the site: the dev server serves /src modules to it and the fonts the
  // designs ask for.
  await page.goto(`${base}/ograf`);
  const ids = await page.evaluate(async () => {
    const wizard = await import('/src/model/wizard.ts');
    const catalog = await import('/src/templates/catalog.ts');
    return wizard.CATEGORIES.filter((c) => c.group !== 'imported').flatMap((c) =>
      catalog.variantsFor(c.id).map((v) => v.id),
    );
  });
  const wanted = ids.filter(
    (id) => (!only || only.has(id)) && (!missing || !existsSync(join(PREVIEW_DIR, `${id}.jpg`))),
  );
  console.log(`Capturing ${wanted.length} of ${ids.length} designs`);

  await page.evaluate(({ width, height }) => {
    document.body.innerHTML = '';
    const host = document.createElement('div');
    host.id = 'shot';
    Object.assign(host.style, {
      position: 'fixed', inset: '0', width: `${width}px`, height: `${height}px`, overflow: 'hidden',
      background: 'radial-gradient(ellipse at 50% 40%, #1d2430 0%, #0b0e13 75%)', zIndex: '9999',
    });
    document.body.appendChild(host);
  }, PREVIEW_SIZE);

  let done = 0;
  const failed = [];
  for (const id of wanted) {
    const ok = await page.evaluate(async (variantId) => {
      const catalog = await import('/src/templates/catalog.ts');
      const { composeDocument } = await import('/src/preview/composeDocument.ts');
      const { frameGraphic, framingTransform } = await import('/src/preview/frameGraphic.ts');
      const variant = Object.values(catalog.CATALOG).flat().find((v) => v?.id === variantId);
      const template = variant.create({});
      const data = {};
      for (const f of template.fields) if (f.ftype !== 'button') data[f.field] = String(f.value ?? '');
      const host = document.getElementById('shot');
      host.innerHTML = '';
      const frame = document.createElement('iframe');
      frame.setAttribute('sandbox', 'allow-scripts');
      Object.assign(frame.style, {
        position: 'absolute', top: '50%', left: '50%', border: '0', transformOrigin: 'center',
        width: `${template.resolution.width}px`, height: `${template.resolution.height}px`,
      });
      const view = { w: host.clientWidth, h: host.clientHeight };
      frame.style.transform = framingTransform(frameGraphic(null, template.resolution, view));
      const boxed = new Promise((resolve) => {
        const onMessage = (ev) => {
          if (ev.source !== frame.contentWindow || ev.data?.type !== 'spx-preview-box' || !(ev.data.w > 0)) return;
          window.removeEventListener('message', onMessage);
          const { x = 0, y = 0, w, h = 0 } = ev.data;
          frame.style.transform = framingTransform(frameGraphic({ x, y, w, h }, template.resolution, view));
          resolve(true);
        };
        window.addEventListener('message', onMessage);
        setTimeout(() => {
          window.removeEventListener('message', onMessage);
          resolve(false);
        }, 6000);
      });
      frame.srcdoc = composeDocument(template, { settleWithData: JSON.stringify(data) });
      host.appendChild(frame);
      return boxed;
    }, id);
    // A design that never reports its box did not settle: nothing is written, so it stays
    // missing (and the prerender test red) until a re-run with --missing takes it.
    if (!ok) {
      failed.push(id);
      continue;
    }
    // Fonts and images inside the frame finish after the box is reported.
    await page.waitForTimeout(600);
    const jpg = await page.locator('#shot').screenshot({ type: 'jpeg', quality: 78 });
    writeFileSync(join(PREVIEW_DIR, `${id}.jpg`), jpg);
    if (++done % 25 === 0) console.log(`  ${done}/${wanted.length}`);
  }
  if (failed.length) {
    console.log(`Not settled, nothing written: ${failed.join(', ')}`);
    process.exitCode = 1;
  }
  console.log(`Wrote ${done} previews to public/template-previews/`);
} finally {
  await browser.close();
}
