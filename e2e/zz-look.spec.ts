import { test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { relayServe, routeOrigin } from './_relay';
const S = '/tmp/claude-0/-home-user/ba50614a-c175-5951-8d52-7b565912a0e9/scratchpad';
for (const pack of ['home-ice', 'home-ground', 'baseline-basketball']) test(`look ${pack}`, async ({ page, context }) => {
  test.setTimeout(120_000);
  await page.goto('/app');
  await page.keyboard.press('Escape');
  const files = await page.evaluate(async (text) => {
    const { parsePack, installPack } = await __noacgImport('/src/packs/graphicsPack.ts');
    const { buildShowZipFor } = await __noacgImport('/src/export/showExport.ts');
    const show = await installPack(parsePack(text).pack!);
    const zip = await buildShowZipFor(show, 'html-overlay');
    const out: Record<string, string> = {};
    for (const n of Object.keys(zip.files)) if (!zip.files[n].dir && /\.(html|json)$/.test(n)) out[n.replace(/^[^/]+\//, '')] = await zip.file(n)!.async('string');
    return out;
  }, readFileSync(`public/packs/${pack}.noacgpack.json`, 'utf8'));
  const { serve } = relayServe(new Map(Object.entries(files)));
  const ctl = await context.newPage();
  ctl.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  await ctl.setViewportSize({ width: 1366, height: 900 });
  await routeOrigin(ctl, 'http://look.local', serve);
  await ctl.goto('http://look.local/controller.html', { waitUntil: 'load' });
  await ctl.waitForTimeout(1500);
  await ctl.screenshot({ path: `${S}/x-${pack}-1366-off.png` });
  await ctl.getByTestId('live-block-play').first().click();
  await ctl.waitForTimeout(1200);
  await ctl.locator('.pd-card-figure button:last-child, .pd-card .pd-action').first().click();
  await ctl.waitForTimeout(800);
  for (const w of [1920, 1366, 768, 375]) {
    await ctl.setViewportSize({ width: w, height: 900 });
    await ctl.waitForTimeout(400);
    await ctl.screenshot({ path: `${S}/x-${pack}-${w}-on.png` });
    console.log(pack, w, await ctl.evaluate(() => [document.documentElement.scrollWidth, innerWidth, ...Array.from(document.querySelectorAll('.pd-card')).map((c) => { const r = c.getBoundingClientRect(); return `${Math.round(r.width)}x${Math.round(r.height)} ${c.className}`; })].join(' ; ')));
  }
});
