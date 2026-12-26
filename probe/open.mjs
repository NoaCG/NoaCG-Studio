// Opens three public addresses of the deployed site in the runner's own Chrome, three times, and prints what it got.
import { chromium } from 'playwright-core';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const html = await (await fetch('https://noacg.studio/app')).text();
const asset = /\/assets\/[\w.-]+\.js/.exec(html)?.[0] ?? '/version.json';
for (let round = 1; round <= 3; round++) {
  const browser = await chromium.launch({ channel: 'chrome' });
  for (const path of ['/app', asset, '/output?production=probe']) {
    const page = await browser.newPage(); const refused = [];
    page.on('response', (r) => { if (r.headers()['x-vercel-mitigated'] || r.status() === 403 || r.status() === 429) refused.push(`${r.status()} ${new URL(r.url()).pathname}`); });
    const r = await page.goto('https://noacg.studio' + path); await page.waitForTimeout(4000);
    const text = (await page.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 90);
    console.log(`PROBE ${process.platform} ${new Date().toISOString()} round ${round} ${path} status ${r?.status()} ${r?.headers()['x-vercel-mitigated'] ?? 'not challenged'} title "${await page.title()}" refused ${refused.length} ${refused.slice(0, 3).join(', ')} text "${text}"`);
    await page.close();
  }
  await browser.close();
  if (round < 3) await wait(150_000);
}
