// Is the frame the preview shows the frame the package renders? Opens the real preview page in
// headless Chromium sized so the graphic sits at scale 1, presses Play in its control panel, and
// compares that picture with `noacg screenshot --state onair` over the same ground.
// usage: node compare.mjs <cli dist dir> <preview url> <reference png> <out dir> <ground>
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
const [dist, url, reference, outDir, ground] = process.argv.slice(2);
const { launchBrowser, closeBrowser } = await import(pathToFileURL(path.join(dist, 'browser.js')).href);
const browser = await launchBrowser();
const page = await browser.newPage({ viewport: { width: 2600, height: 1300 }, deviceScaleFactor: 1 });
await page.goto(url);
await page.waitForSelector('#graphic');
// Size the window so the stage leaves exactly the graphic's height: scale 1, no resampling.
const scaleOf = () => page.evaluate(() => { const g = document.getElementById('graphic'); let n = g; while (n && !/scale\(/.test(n.style.transform)) n = n.parentElement; const r = (n ?? g).getBoundingClientRect(); return { scale: Number(/scale\(([^)]+)\)/.exec(n?.style.transform ?? 'scale(0)')[1]), x: r.x, y: r.y }; });
let at = await scaleOf();
for (let i = 0; i < 400 && at.scale !== 1; i++) {
  const size = page.viewportSize();
  const far = Math.abs(at.scale - 1) > 0.01;
  await page.setViewportSize({ width: size.width, height: far ? Math.round(size.height - 1080 * (at.scale - 1)) : size.height + (at.scale > 1 ? -1 : 1) });
  await page.waitForTimeout(60);
  at = await scaleOf();
}
if (at.scale !== 1) throw new Error('could not reach scale 1: ' + at.scale);
const box = at;
// A selection draws an outline over the graphic; the comparison is of the graphic alone.
if (await page.isVisible('#selected')) await page.click('#selected');
await page.click(`[data-ground="${ground}"]`);
const panel = page.frameLocator('#panel');
await panel.getByRole('button', { name: /play/i }).first().click();
await page.waitForTimeout(4000);
const shot = await page.screenshot({ type: 'png', clip: { x: Math.round(box.x), y: Math.round(box.y), width: 1920, height: 1080 } });
writeFileSync(path.join(outDir, 'preview-onair.png'), shot);
// A blank page of its own: the preview page's policy rightly refuses data: images.
const bench = await browser.newPage();
const result = await bench.evaluate(async ([a, b]) => {
  const load = (src) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });
  const data = async (src) => { const i = await load(src); const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const x = c.getContext('2d'); x.drawImage(i, 0, 0); return { w: i.width, h: i.height, d: x.getImageData(0, 0, i.width, i.height).data }; };
  const A = await data(a), B = await data(b);
  if (A.w !== B.w || A.h !== B.h) return { sizes: [A.w, A.h, B.w, B.h] };
  let over2 = 0, over8 = 0, over32 = 0, max = 0, minX = 1e9, minY = 1e9, maxX = -1, maxY = -1;
  for (let p = 0; p < A.d.length; p += 4) {
    const d = Math.max(Math.abs(A.d[p] - B.d[p]), Math.abs(A.d[p + 1] - B.d[p + 1]), Math.abs(A.d[p + 2] - B.d[p + 2]));
    if (d > max) max = d;
    if (d > 2) over2++;
    if (d > 8) { over8++; const i = p / 4, x = i % A.w, y = (i / A.w) | 0; minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); }
    if (d > 32) over32++;
  }
  return { width: A.w, height: A.h, pixels: A.w * A.h, over2, over8, over32, max, where: over8 ? [minX, minY, maxX, maxY] : null };
}, [`data:image/png;base64,${shot.toString('base64')}`, `data:image/png;base64,${readFileSync(reference).toString('base64')}`]);
console.log(JSON.stringify({ scaleBox: box, ...result }));
await closeBrowser();
