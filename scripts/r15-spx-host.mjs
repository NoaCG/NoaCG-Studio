import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium, expect } from '@playwright/test';
import JSZip from 'jszip';

const root = process.env.HOST_ROOT;
const packages = process.env.R15_PACKAGES;
const out = process.env.HOST_OUT;
const pin = process.env.R15_PIN;
const local = 'http://127.0.0.1:5656';
const manifest = JSON.parse(readFileSync(join(packages, 'receipt.json'), 'utf8'));
const bytes = readFileSync(join(packages, 'spx.zip'));
const checksum = createHash('sha256').update(bytes).digest('hex');
assert.equal(manifest.pin, pin);
assert.equal(checksum, manifest.packages.find(pkg => pkg.name === 'spx').sha256);
const zip = await JSZip.loadAsync(bytes);
const entry = Object.keys(zip.files).find(path => path.endsWith('.html') && !/controlpanel/i.test(path));
assert.ok(entry);
const body = await zip.file(entry).async('string');
const definition = JSON.parse(/window\.SPXGCTemplateDefinition\s*=\s*(\{[\s\S]*?\})\s*;\s*<\/script>/i.exec(body)[1]);
for (const file of Object.values(zip.files).filter(file => !file.dir)) {
  const localPath = join(root, 'ASSETS/templates/r15', file.name);
  mkdirSync(dirname(localPath), { recursive: true });
  writeFileSync(localPath, await file.async('nodebuffer'));
}
const rundown = join(root, 'DATAROOT/MyFirstProject/data/R15Evidence.json');
const id = '1796568628000';
const item = { ...definition, playserver: '-', webplayout: '4', onair: 'false',
  itemID: id, imported: id, relpath: '/r15/' + entry };
writeFileSync(rundown, JSON.stringify({ updated: new Date().toISOString(), projectFormat: 'SPX', templates: [item] }));
const operator = JSON.parse(readFileSync('docs/work-specs/editor-r1-5/e6c/operator-data.json', 'utf8'));
const versionUrl = local + '/api/v1/version';
await expect.poll(async () => (await fetch(versionUrl).catch(() => null))?.status, { timeout: 20000 }).toBe(200);
const version = await (await fetch(versionUrl)).json();
const log = { pin, checksum, revision: '220dbfa5837948daea7367fd213035bb2ef97e17', version, calls: [], pageErrors: [], observations: {} };
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
const screen = await context.newPage(), ctl = await context.newPage();
const event = async (path) => {
  const res = await fetch(local + '/api/v1/' + path);
  const text = await res.text();
  log.calls.push({ path, status: res.status, text });
  assert.equal(res.status, 200);
};
try {
  screen.on('pageerror', err => log.pageErrors.push({surface:'renderer',stack:err.stack}));
  ctl.on('pageerror', err => log.pageErrors.push({surface:'controller',stack:err.stack}));
  await screen.goto(local + '/renderer');
  await ctl.goto(local + '/gc/MyFirstProject/R15Evidence');
  await expect(ctl.locator('.itemrow')).toHaveCount(1, { timeout: 15000 });
  await event('rundown/focusByID/' + id);
  await event('item/play');
  const target = screen.frameLocator('iframe#layer4');
  const field = target.locator('#f0');
  const graphic = target.locator('.info-card');
  const held = async () => {
    await expect(graphic).toHaveCSS('opacity', '1');
    await expect(target.locator('.info-card-box')).toHaveCSS('clip-path', 'inset(0px 0% 0px 0px)');
  };
  await held();
  await expect(field).toHaveText('Harbour bulletin');
  await screen.screenshot({ path: join(out, 'spx-in.png'), omitBackground: true });
  const nativeUpdateRequest = ctl.waitForResponse(res =>
    res.url().endsWith('/gc/playout') && res.request().postDataJSON().command === 'update');
  await ctl.locator('.itemrow').evaluate((row, data) => {
    const slots = ['f0', 'f1', 'f2'];
    for (const id of slots) {
      const field = [...row.querySelectorAll('input[name$="[field]"]')].find(input => input.value === id);
      if (!field) throw new Error('SPX controller did not expose ' + id);
      const value = row.querySelector('input[name="' + field.name.replace(/\[field\]$/, '[value]') + '"]');
      if (!value) throw new Error('SPX controller did not expose the value of ' + id);
      value.value = data[id];
      value.dispatchEvent(new Event('input', { bubbles: true }));
      value.dispatchEvent(new Event('change', { bubbles: true }));
    }
    window.updateItem(row);
  }, operator);
  const nativeUpdate = await nativeUpdateRequest;
  const nativeBody = nativeUpdate.request().postDataJSON();
  log.observations.stockUpdate = { status: nativeUpdate.status(), projectFormat: nativeBody.projectFormat ?? null,
    textSent: nativeBody.fields.find(slot => slot.field === 'f0')?.value ?? null, body: await nativeUpdate.text() };
  assert.equal(log.observations.stockUpdate.textSent, operator.f0);
  assert.equal(nativeUpdate.status(), 200);
  try {
    await expect(field).toHaveText(operator.f0, { timeout: 3000 });
    log.observations.stockUpdate.rendered = true;
  } catch {
    log.observations.stockUpdate.rendered = false;
    const diagnostic = await ctl.request.post(local + '/gc/playout', { data: { ...nativeBody, projectFormat: 'SPX' } });
    log.observations.explicitSPXUpdate = { status: diagnostic.status(), body: await diagnostic.text() };
    assert.equal(diagnostic.status(), 200);
    await expect(field).toHaveText(operator.f0);
    log.observations.explicitSPXUpdate.rendered = true;
  }
  log.observations.fit = await field.evaluate(async element => {
    await document.fonts.ready;
    return { width: element.getBoundingClientRect().width, room: element.parentElement.getBoundingClientRect().width,
      font: getComputedStyle(element).fontFamily, logo: document.querySelector('#f5')?.naturalWidth };
  });
  assert.ok(log.observations.fit.width <= log.observations.fit.room);
  assert.match(log.observations.fit.font, /Oswald/);
  assert.equal(log.observations.fit.logo, 32);
  await screen.screenshot({ path: join(out, 'spx-update.png'), omitBackground: true });
  const persisted = ctl.waitForResponse(res => res.url().endsWith('/gc/saveItemChanges') && res.request().method() === 'POST');
  await ctl.locator('.itemrow').evaluate(row => window.saveTemplateItemChangesByElement(row));
  assert.equal((await persisted).status(), 200);
  await event('item/continue');
  await expect(target.locator('#f1')).toHaveText(operator.f1);
  await expect(target.locator('#f1')).toBeVisible();
  await screen.screenshot({ path: join(out, 'spx-next.png'), omitBackground: true });
  const hidden = () => expect.poll(() => screen.evaluate(() => {
    const node = document.querySelector('iframe#layer4')?.contentDocument?.querySelector('.info-card');
    return node ? Number(node.ownerDocument.defaultView.getComputedStyle(node).opacity) : 0;
  }), { timeout: 10000 }).toBe(0);
  await event('item/stop'); await hidden();
  await screen.screenshot({ path: join(out, 'spx-out.png'), omitBackground: true });
  await event('item/play'); await held(); await expect(field).toHaveText(operator.f0);
  await event('item/stop'); await hidden();
  await event('item/play'); await sleep(80); await event('item/stop'); await hidden();
  await event('item/play'); await held();
  await event('item/stop'); await sleep(80); await event('item/play'); await held();
  await screen.screenshot({ path: join(out, 'spx-replay.png'), omitBackground: true });
  await event('item/stop'); await hidden();
  log.result = log.observations.stockUpdate.rendered ? 'passed' : 'stock-update-failed-explicit-format-diagnostic-passed';
} catch (error) {
  log.failure = String(error);
  await ctl.screenshot({ path: join(out, 'spx-controller-failure.png') }).catch(() => {});
  await screen.screenshot({ path: join(out, 'spx-output-failure.png') }).catch(() => {});
  throw error;
} finally {
  writeFileSync(join(out, 'spx-receipt.json'), JSON.stringify(log, null, 2));
  await browser.close();
}
