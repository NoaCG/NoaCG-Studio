import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium, expect } from '@playwright/test';

const host = 'https://noacg.studio';
const source = process.env.R15_PIN;
const out = process.env.HOST_OUT;
const fixture = process.env.R15_F4;
const hash = createHash('sha256').update(readFileSync(fixture)).digest('hex');
assert.equal(hash, '49c49b5d64e922e0506af98eac318adf6d6310cd1b98ea6a20c7f3578b091ff0');
const extension = join(out, 'zoom-extension');
mkdirSync(extension, { recursive: true });
writeFileSync(join(extension, 'manifest.json'), JSON.stringify({
  manifest_version: 3, name: 'Hosted editor zoom check', version: '1.0',
  permissions: ['tabs'], background: { service_worker: 'worker.js' },
}));
writeFileSync(join(extension, 'worker.js'), 'chrome.runtime.onInstalled.addListener(() => {});');
const report = { source, originalFixturePackage: hash, mode: 'Cloud input and DOM samples, including screenshots of settled states', viewports: [] };
const write = () => writeFileSync(join(out, 'f4-hosted.json'), JSON.stringify(report, null, 2));
async function stage(page, canvas) {
  await expect(canvas).toBeVisible();
  await expect(canvas).toHaveAttribute('data-pending', 'false');
  await expect(page.locator('.ef-stage-error')).toHaveCount(0);
}
function range(list) {
  if (!list.length) return null;
  const sorted = [...list].sort((a,b) => a-b);
  return { samples: sorted.length, median: sorted[Math.floor(sorted.length / 2)], max: sorted.at(-1), min: sorted[0] };
}
for (const [width, height] of [[1366, 768], [1920, 1080]]) {
  const view = { width, height, errors: [], assets: [], selections: [], drags: [], scrubs: [], undoRedo: [] };
  report.viewports.push(view);
  const context = await chromium.launchPersistentContext(join(out, 'profile-' + width), {
    channel: 'chromium', headless: false, viewport: null, baseURL: host,
    args: ['--window-size=' + width + ',' + height, '--disable-extensions-except=' + extension, '--load-extension=' + extension],
  });
  const page = context.pages()[0];
  page.setDefaultTimeout(12000);
  page.on('pageerror', e => view.errors.push(e.message));
  page.on('response', r => { if (r.url().startsWith(host + '/assets/') && r.status() >= 400) view.assets.push(r.status() + ' ' + new URL(r.url()).pathname); });
  const version = async () => (await (await context.request.get('/version.json?f4=' + Date.now(), { headers: { 'cache-control': 'no-cache' } })).json()).commit;
  const shot = name => page.screenshot({path:join(out, width + '-' + name + '.png')});
  try {
    assert.equal(view.initialVersion = await version(), source);
    await page.goto('/app?editor=foundation#/new');
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
    const zoom = await worker.evaluate(async origin => {
      const tab = (await chrome.tabs.query({ url: origin + '/*' })).find(t => t.url?.startsWith(origin + '/app'));
      await chrome.tabs.setZoom(tab.id, 1.25);
      return chrome.tabs.getZoom(tab.id);
    }, host);
    assert.equal(zoom, 1.25);
    const geometry = () => page.evaluate(() => ({ outerWidth, outerHeight, innerWidth, innerHeight, devicePixelRatio, visualScale: visualViewport.scale, ua: navigator.userAgent }));
    await expect.poll(geometry).toMatchObject({ outerWidth:width, outerHeight:height, devicePixelRatio:1.25, visualScale:1 });
    view.settings = await geometry();
    const noThanks = page.getByRole('button', { name: 'No thanks', exact: true });
    await page.addLocatorHandler(noThanks, () => noThanks.click());
    await page.locator('[data-entry="import-graphic"]').click();
    await page.locator('.wz-drop input[type="file"]').setInputFiles(fixture);
    const card = page.getByTestId('import-template-card');
    await expect(card.locator('strong')).toHaveText('f4 editable');
    await expect(card).toContainText('1920 × 1080 · 25 fps');
    await page.locator('.wz-next').click();
    await page.getByTestId('wz-finish-edit-artwork').click();
    const canvas = page.getByTestId('foundation-canvas');
    await stage(page, canvas);
    const preview = page.frameLocator('iframe[title="Foundation graphic preview"]');
    await expect(preview.locator('.stress-layer')).toHaveCount(30);
    view.keys = await page.locator('.ef-timeline-key').evaluateAll(nodes =>
      new Set(nodes.flatMap(el => el.getAttribute('data-keys').split('|'))).size);
    assert.equal(view.keys, 300);
    await shot('imported-f4');
    const selected = page.locator('.ef-selection rect').first();
    await page.evaluate(() => {
      const session = { events: [], frames: [], running: false };
      window.f4Capture = session;
      for (const kind of ['pointerdown', 'pointermove', 'pointerup', 'click']) {
        document.addEventListener(kind, e => {
          if (session.running) session.events.push({ kind, at: performance.now(), x: e.clientX, y: e.clientY, trusted: e.isTrusted });
        }, true);
      }
      const tick = t => {
        if (session.running) {
          const box = document.querySelector('.ef-selection rect');
          const ruler = document.querySelector('[aria-label="Playhead"]');
          session.frames.push({ at: t, pose: box && ['x','y','width','height'].map(k => box.getAttribute(k)).join(','),
            time: ruler?.getAttribute('aria-valuenow') ?? null, pending: document.querySelector('[data-testid=foundation-canvas]').getAttribute('data-pending') });
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    const observe = async action => {
      await page.evaluate(() => { Object.assign(window.f4Capture, { running:true, frames:[], events:[] }); });
      await sleep(55);
      await action();
      await stage(page, canvas);
      await sleep(80);
      return page.evaluate(() => {
        const session = window.f4Capture;
        session.running = false;
        return { frames: session.frames, events: session.events };
      });
    };
    const layer = i => page.locator('.ef-track[data-selector="#stress-' + i + '"] .ef-layer').first();
    for (let i=0; i<30; i++) {
      const metric = await observe(() => layer(i).click());
      const input = metric.events.find(e => e.kind === 'pointerdown' && e.trusted);
      const old = metric.frames.filter(f => f.at <= input?.at).at(-1)?.pose;
      const changed = metric.frames.find(f => f.at >= input?.at && f.pose && f.pose !== old);
      view.selections.push({ layer:i, input, firstChange:changed, selectionMs:changed && input ? changed.at - input.at : null });
      await expect(selected).toBeVisible();
    }
    await layer(0).click();
    const summary = (sample, property) => {
      const start = sample.events.find(e => e.kind === 'pointerdown' && e.trusted)?.at;
      const end = sample.events.find(e => e.kind === 'pointerup' && e.trusted)?.at;
      const moves = sample.events.filter(e => e.kind === 'pointermove' && e.trusted && e.at >= start && e.at <= end);
      const frames = sample.frames.filter(f => f.at >= start && f.at <= end);
      const changes = frames.filter((f,i) => f[property] !== null && i > 0 && f[property] !== frames[i-1][property]).map(f => f.at);
      const gaps = changes.slice(1).map((t,i) => t-changes[i]);
      const final = sample.frames.at(-1)?.[property];
      const firstStableAfterUp = sample.frames.find((f,i,a) => f.at >= end && f.pending === 'false' &&
        f[property] === final && a.slice(i).every(later => later[property] === final && later.pending === 'false'));
      return { durationMs:end-start, trustedMoves:moves.length, trustedMovesPerSecond:moves.length*1000/(end-start), changes:changes.length,
        changesPerSecond:changes.length * 1000 / (end-start), maxChangeGapMs:gaps.length ? Math.max(...gaps) : null,
        settledDomAfterUpMs:firstStableAfterUp ? firstStableAfterUp.at - end : null, final };
    };
    const driver = await context.newCDPSession(page);
    const drag = async (x,y,dx) => {
      await page.mouse.move(x,y);
      await page.mouse.down();
      const start = performance.now(), pending = new Set();
      for (let i=1;i<=60;i++) {
        const delay = start + i*1000/60 - performance.now();
        if (delay > 0) await sleep(delay);
        if (pending.size >= 4) await Promise.race(pending);
        const sent = driver.send('Input.dispatchMouseEvent', { type:'mouseMoved', buttons:1, button:'left', x:x+i*dx/60, y });
        pending.add(sent);
        void sent.then(()=>pending.delete(sent),()=>pending.delete(sent));
      }
      await Promise.all(pending);
      await page.mouse.up();
    };
    const layout = page.getByRole('slider',{name:'Playhead',exact:true});
    const snapshotPose = () => selected.evaluate(el => ['x','y','width','height'].map(k=>el.getAttribute(k)).join(','));
    for (let i=0; i<10; i++) {
      const r = await selected.boundingBox();
      assert.ok(r && r.width && r.height);
      const before = await snapshotPose();
      const raw = await observe(() => drag(r.x+r.width/2,r.y+r.height/2,i%2 ? -32 : 32));
      const after = await snapshotPose();
      assert.notEqual(after, before);
      view.drags.push({ ...summary(raw,'pose'), before, after, raw });
      const undo = page.getByTestId('editor-foundation').getByRole('button',{name:'Undo',exact:true});
      const redo = page.getByTestId('editor-foundation').getByRole('button',{name:'Redo',exact:true});
      await undo.click(); await stage(page,canvas); await expect.poll(snapshotPose).toBe(before);
      await redo.click(); await stage(page,canvas); await expect.poll(snapshotPose).toBe(after);
      view.undoRedo.push({ before, after, result:'restored both poses' });
    }
    for (let i=0; i<10; i++) {
      const r = await layout.boundingBox();
      assert.ok(r && r.width && r.height);
      const raw = await observe(() => drag(r.x+r.width*(i%2 ? .72 : .17),r.y+r.height*.5,r.width*(i%2 ? -.52 : .52)));
      const stats = summary(raw,'time');
      assert.ok(stats.trustedMoves >= 20 && stats.changes > 0);
      view.scrubs.push({ ...stats, raw });
    }
    await driver.detach();
    view.rollup = { dragTrustedMovesPerSecond:range(view.drags.map(s=>s.trustedMovesPerSecond)), scrubTrustedMovesPerSecond:range(view.scrubs.map(s=>s.trustedMovesPerSecond)), selections:range(view.selections.map(s=>s.selectionMs).filter(Number.isFinite)),
      dragDomChangesPerSecond:range(view.drags.map(s=>s.changesPerSecond)), dragDomLargestGapMs:range(view.drags.map(s=>s.maxChangeGapMs).filter(Number.isFinite)),
      dragDomSettleMs:range(view.drags.map(s=>s.settledDomAfterUpMs).filter(Number.isFinite)),
      scrubDomChangesPerSecond:range(view.scrubs.map(s=>s.changesPerSecond)) };
    await shot('after-interactions');
    assert.equal(view.finalVersion = await version(), source);
    assert.deepEqual(view.errors, []);
    assert.deepEqual(view.assets, []);
    view.status = 'functional-pass';
  } catch (error) {
    view.failure = String(error);
    await shot('failure').catch(() => {});
    write();
    process.exitCode = 1;
  } finally { write(); await context.close(); }
}