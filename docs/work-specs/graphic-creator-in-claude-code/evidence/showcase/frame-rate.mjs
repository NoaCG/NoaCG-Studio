// How smoothly does a graphic play? Opens the package's own HTML at 1920x1080 in Chrome, runs
// each operator press in turn and records the time between animation frames while it plays.
// usage: node frame-rate.mjs <cli dir> <graphic html> <fields json or ''> <press:ms,press:ms,...> [slow]
//   a press is play, next, stop, or the name of a custom event (sent as the panel sends it);
//   "hold" presses nothing and only measures (a graphic's resting loop).
//   slow = also run with the processor slowed four times.
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const [cli, html, data, presses, slow] = process.argv.slice(2);
const pw = createRequire(path.join(cli, 'package.json'))('playwright-core');
const stats = (d) => {
  const s = [...d].sort((a, b) => a - b);
  const sum = d.reduce((a, b) => a + b, 0);
  return { frames: d.length, fps: +((1000 * d.length) / sum).toFixed(1), p95ms: +s[Math.floor(s.length * 0.95)].toFixed(1), longestMs: +s[s.length - 1].toFixed(1), over34ms: d.filter((x) => x > 34).length };
};
for (const rate of slow ? [1, 4] : [1]) {
  const browser = await pw.chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'] });
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await page.goto(pathToFileURL(path.resolve(html)).href);
  await page.evaluate(() => document.fonts.ready);
  if (rate > 1) await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate });
  if (data) await page.evaluate((d) => window.update(d), data);
  await page.waitForTimeout(700);
  console.log(rate > 1 ? `processor slowed ${rate}x` : 'as is');
  for (const step of presses.split(',')) {
    const [press, ms] = step.split(':');
    const d = await page.evaluate(({ press, ms }) => new Promise((resolve) => {
      const d = [];
      let last = 0, t0 = 0;
      if (press === 'hold') { /* nothing pressed */ } else if (typeof window[press] === 'function') window[press](); else window.noacgDispatch(press);
      requestAnimationFrame(function tick(t) {
        if (!t0) t0 = t; else d.push(t - last);
        last = t;
        if (t - t0 < ms) requestAnimationFrame(tick); else resolve(d);
      });
    }), { press, ms: Number(ms) });
    console.log(`  ${press.padEnd(8)} ${String(ms).padStart(5)} ms  ${JSON.stringify(stats(d))}`);
    await page.waitForTimeout(250);
  }
  await browser.close();
}
