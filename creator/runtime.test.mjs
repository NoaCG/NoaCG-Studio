// Run with node --test creator/runtime.test.mjs. CHROMIUM may point to a local
// browser. Build in memory to exercise the minified preview code without touching
// the user's Creator build, projects, accounts, or network.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { build } from 'vite';

const root = fileURLToPath(new URL('../', import.meta.url));
const origin = 'https://creator.test';
const viewport = { width: 1920, height: 1080 };

async function bundle() {
  const { output } = await build({
    root, configFile: false, publicDir: false, envFile: false, logLevel: 'error',
    build: {
      write: false, target: 'es2022',
      rolldownOptions: {
        input: { runtime: resolve(root, 'creator/runtime.ts'), preview: resolve(root, 'src/preview/previewProtocol.ts') },
        preserveEntrySignatures: 'strict', output: { entryFileNames: '[name].js' },
      },
    },
  });
  return new Map(output.filter(file => file.type === 'chunk').map(file => ['/' + file.fileName, file.code]));
}

test('Creator compiles and plays Studio graphics in an isolated frame', { timeout: 120_000 }, async (t) => {
  const files = await bundle();
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport });
  page.setDefaultTimeout(7_000);
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text().slice(0, 200)); });
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (url.origin === origin) {
      if (path === '/') return route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><style>body{margin:0}iframe{border:none}</style><iframe sandbox="allow-scripts" width="1920" height="1080"></iframe>',
      });
      if (files.has(path)) return route.fulfill({ contentType: 'text/javascript', body: files.get(path) });
      if (/^\/fonts\/[\w.-]+$/.test(path)) {
        return route.fulfill({ body: await readFile(resolve(root, 'public' + path)) });
      }
    }
    errors.push('Unexpected request: ' + url.href.slice(0, 160));
    return route.abort();
  });
  await page.goto(origin);
  const ids = await page.evaluate(async () => {
    const rt = window.runtime = await import('/runtime.js');
    const protocol = await import('/preview.js');
    const frame = window.frame = document.querySelector('iframe');
    window.send = cmd => protocol.postPreviewCmd(frame.contentWindow, cmd);
    window.failures = [];
    window.addEventListener('message', event => {
      if (event.source !== frame.contentWindow) return;
      const selection = rt.selectedElement(event, frame);
      if (selection !== undefined) window.selection = selection;
      const { type, message } = event.data || {};
      if (type === protocol.PREVIEW_ERROR_TYPE || (type === protocol.PREVIEW_CMD_ERROR_TYPE && message)) {
        window.failures.push(message);
      }
    });
    const types = rt.types();
    for (const { id } of types) {
      const template = await rt.createGraphic(id, 'Creator ' + id);
      const html = await rt.renderGraphic(template);
      if (template.resolution.width !== 1920 || template.resolution.height !== 1080 ||
          !html.includes('Content-Security-Policy') || template.html.includes('Content-Security-Policy')) {
        throw new Error('Bad resolution or preview policy in ' + id);
      }
    }
    return types.map(type => type.id);
  });
  t.diagnostic('Compiled ' + ids.length + ' Studio graphic types');
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(errors, []);

  const send = cmd => page.evaluate(command => window.send(command), cmd);
  for (const id of [
    'lower-third', 'countdown', 'scoreboard', 'quiz-board', 'quiz-show',
    'ticker', 'title-card', 'process-steps', 'holding-screen', 'winner-card',
  ]) {
    await t.test(id, async () => {
      assert.ok(ids.includes(id));
      const data = await page.evaluate(async type => {
        const { runtime, frame } = window;
        const values = type === 'countdown' ? { minutes: '0.5' }
          : type === 'lower-third' ? { name: 'Sofia Berg', title: 'Reporter' } : {};
        const template = await runtime.createGraphic(type, 'Test ' + type, { values });
        const doc = await runtime.renderGraphic(template, type === 'lower-third');
        await new Promise(resolve => {
          frame.onload = () => resolve();
          frame.srcdoc = doc;
        });
        return Object.fromEntries(template.fields.map(field => [field.field, field.value]));
      }, id);
      const frame = page.frames()[1];
      assert.equal(await frame.evaluate(() => window.origin), 'null');
      const initial = await frame.evaluate(() => window.noacgMachineState().groups.main);
      assert.ok(initial);
      await send({ cmd: 'play', data: JSON.stringify(data) });
      await frame.waitForFunction(start => window.noacgMachineState().groups.main !== start, initial);
      assert.deepEqual(await frame.evaluate(async () => {
        await document.fonts.ready;
        return [...document.fonts].filter(font => font.status === 'error').map(font => font.family);
      }), []);

      if (id === 'lower-third') {
        await frame.locator('#f0').click();
        await page.waitForFunction(() => window.selection?.field === 'f0');
        const pick = await page.evaluate(() => window.selection);
        assert.equal(pick.text, 'Sofia Berg');
        assert.equal(pick.selector, '#f0');
        assert.ok(pick.box.width > 0 && pick.box.height > 0);
        await frame.locator('#f0').click();
        await page.waitForFunction(() => window.selection === null);
        await send({ cmd: 'update', data: JSON.stringify({ ...data, f0: 'Jane Smith' }) });
        await frame.waitForFunction(() => document.getElementById('f0').textContent === 'Jane Smith');
      }
      if (id === 'scoreboard') {
        await send({ cmd: 'update', data: JSON.stringify({ ...data, f1: '12' }) });
        await frame.waitForFunction(() => document.getElementById('f1').textContent === '12');
      }
      if (id === 'countdown') {
        const clock = frame.locator('.game-timer-clock');
        await frame.waitForFunction(() => /^0:\d\d/.test(document.querySelector('.game-timer-clock').textContent));
        // An initial write of 0px is not evidence that the ring drains.
        await frame.waitForFunction(() => parseFloat(document.querySelector('.game-timer-ring-fill').style.strokeDashoffset) > 0);
        const first = await frame.locator('.game-timer-ring-fill').evaluate(el => parseFloat(el.style.strokeDashoffset));
        await frame.waitForFunction(value => parseFloat(document.querySelector('.game-timer-ring-fill').style.strokeDashoffset) > value, first);
        await send({ cmd: 'dispatch', event: 'pause' });
        await frame.waitForFunction(() => window.noacgMachineState().groups.clock === 'paused');
        const frozen = await clock.textContent();
        await page.waitForTimeout(1200); // More than one full tick must pass without a change.
        assert.equal(await clock.textContent(), frozen);
        await send({ cmd: 'dispatch', event: 'resume' });
        await frame.waitForFunction(value => document.querySelector('.game-timer-clock').textContent !== value, frozen);
      }
      if (id === 'process-steps' || id === 'quiz-board') {
        const before = await frame.evaluate(() => window.noacgMachineState().groups.main);
        await send({ cmd: 'next' });
        await frame.waitForFunction(value => window.noacgMachineState().groups.main !== value, before);
        const after = await frame.evaluate(() => window.noacgMachineState().groups.main);
        assert.equal(after, id === 'process-steps' ? 'step-2' : 'reveal');
      }
      await send({ cmd: 'stop' });
      await frame.waitForFunction(start => window.noacgMachineState().groups.main === start, initial);
      if (id === 'lower-third') {
        await frame.waitForFunction(() => !document.getElementById('f0').checkVisibility({ opacityProperty: true, visibilityProperty: true }));
      }
      assert.deepEqual(await page.evaluate(() => window.failures), []);
      assert.deepEqual(errors, []);
    });
  }
});
