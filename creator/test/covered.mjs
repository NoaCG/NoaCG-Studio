// Pictures of the window while it is covered, minimized or hidden. For finding out, not a test.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import electron from 'electron';
import { _electron } from 'playwright-core';
const out = process.argv[2]; fs.mkdirSync(out, { recursive: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const more = process.argv.slice(3);
for (const [round, flags] of [['plain', []], ['flags', ['--disable-features=CalculateNativeWinOcclusion', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding']]]) {
  if (more.length && !more.includes(round)) continue;
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'creator covered ')));
  const app = await _electron.launch({ executablePath: electron, args: [...(process.getuid?.() === 0 ? ['--no-sandbox'] : []), ...flags, `--user-data-dir=${path.join(root, 'data')}`, fileURLToPath(new URL('../app/main.mjs', import.meta.url))], env: { ...process.env, HOME: root } });
  const w = await app.firstWindow(); w.setDefaultTimeout(15000);
  let n = 0;
  const shot = async (what) => {
    for (const [kind, one] of [['page', w], ['part', w.locator('#picture')], ['page after part', w], ['part again', w.locator('#picture')], ['page at the end', w]]) {
      const t = Date.now(); n += 1;
      let how = 'ok';
      try { await one.screenshot({ path: path.join(out, `${round} ${String(n).padStart(2, '0')} ${what} ${kind}.png`), timeout: 8000 }); } catch (e) { how = e.message.split('\n')[0]; }
      console.log(round, '|', what, '|', kind, '|', how, Date.now() - t, 'ms', await w.evaluate(() => document.visibilityState));
    }
  };
  try {
    await wait(4000);
    await w.fill('#name', 'Agent trial covered'); await w.click('#new button'); await w.waitForSelector('#work:not([hidden])'); await wait(1500);
    await w.locator('button:visible', { hasText: 'Templates' }).first().click(); await wait(1500);
    await w.locator('button:visible', { hasText: 'Sports' }).first().click(); await wait(1000);
    await w.locator('button:visible', { hasText: /^Add / }).last().click();
    await w.waitForSelector('#picture iframe', { timeout: 60000 }); await wait(6000);
    await shot('normal');
    await app.evaluate(({ BrowserWindow, screen }) => { const { bounds } = screen.getPrimaryDisplay(); globalThis.cover = new BrowserWindow({ ...bounds, frame: false, alwaysOnTop: true, backgroundColor: '#336699', focusable: true }); globalThis.cover.loadURL('data:text/html,cover'); globalThis.main = BrowserWindow.getAllWindows().find((one) => one !== globalThis.cover && one.isVisible() && one.getBounds().width > 900); });
    await wait(5000); await shot('covered');
    await app.evaluate(() => { globalThis.cover.destroy(); }); await wait(3000); await shot('uncovered');
    await app.evaluate(() => { globalThis.main.minimize(); }); await wait(5000); await shot('minimized');
    await app.evaluate(() => { globalThis.main.restore(); }); await wait(3000); await shot('restored');
    await app.evaluate(() => { globalThis.main.hide(); }); await wait(5000); await shot('hidden');
    await app.evaluate(() => { globalThis.main.show(); }); await wait(3000); await shot('shown');
  } catch (e) { console.log(round, 'STOPPED', e.message); await w.screenshot({ path: path.join(out, `${round} stopped.png`), timeout: 8000 }).catch(() => {}); }
  await Promise.race([app.close(), wait(8000)]);
}
process.exit(0);
