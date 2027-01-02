// gate: factory
// needs: browser
// guards: src/blocks/paints.ts, src/model/paintNames.ts, src/assets/colourUpdate.ts, src/control/localReceiver.ts, src/control/cueAdjust.ts, src/output/stage.ts, src/preview/composeDocument.ts
//
// THE COLORS OF AN IMPORTED DRAWING, IN A PAGE (docs/work-specs/cue-colors/spec.md, phase 1, R11 to R14): on the output
// stage and behind an exported package's relay, a color reaches the drawing and its update() runs only when it has to.
// What gets a name is in scripts/paints.test.mjs.

import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import './lib/tsResolve.mjs';
import { withBundledPage } from './catalog-emit.mjs';

const { localReceiverJs } = await import('../src/control/localReceiver.ts');

const src = (rel) => fileURLToPath(new URL(`../src/${rel}`, import.meta.url));
const ORIGIN = 'http://paints.test';
/** A drawing whose update() counts itself. */
const DRAWN = {
  html: '<!DOCTYPE html><html><head></head><body><svg id="art" width="400" height="100"><rect id="plate" width="400" height="100" fill="#ff0000"/><text id="f0" y="50" fill="#ff0000">x</text></svg></body></html>',
  css: '',
  js: `function fitSvgText() {}
var calls = [];
function update(d) { calls.push(d); var v = JSON.parse(d); if (v.f0 !== undefined) document.getElementById('f0').textContent = v.f0; }
function play() {} function stop() {} function next() {}`,
};
const [PAINT, INK] = ['paint-ffgggg', 'ink-ffgggg'];

test('on the output stage and behind the relay, a color reaches the drawing and update() is left alone', async () => {
  await withBundledPage([{ entry: src('output/stage.ts'), globalName: 'STAGE' }, { entry: src('blocks/paints.ts'), globalName: 'PAINTS' }], async (page) => {
    await page.evaluate(({ drawn }) => {
      const root = document.createElement('div');
      document.body.appendChild(root);
      const size = { width: 400, height: 100, label: 'test' };
      window.stage = window.STAGE.createOutputStage(root, { v: 1, resolution: size, graphics: [{ key: 'G', ...drawn, assets: [], resolution: size, fps: 50, layer: 1 }], cues: [] }, { fit: () => size });
    }, { drawn: DRAWN });
    await page.waitForFunction(() => document.querySelector('iframe')?.style.visibility === 'visible');
    const frame = page.frames()[1];
    const look = (vars, frameOf) => ({ v: 1, ...(frameOf ? { frame: frameOf } : {}), vars });
    const seen = () => frame.evaluate(() => ({ calls: window.calls.splice(0).map((d) => JSON.parse(d)), plate: getComputedStyle(document.getElementById('plate')).fill, text: getComputedStyle(document.getElementById('f0')).fill }));
    /** What the document holds once it has run the message: the stage asks for its state behind every one. */
    const after = async (msg) => {
      await page.evaluate((m) => new Promise((done) => {
        const heard = (e) => { if (e.data?.type === 'spx-preview-state') { window.removeEventListener('message', heard); done(); } };
        window.addEventListener('message', heard);
        window.stage.apply('G', m);
      }), msg);
      return seen();
    };
    const [RED, GREEN, BLUE] = ['rgb(255, 0, 0)', 'rgb(0, 255, 0)', 'rgb(0, 0, 255)'];

    assert.deepEqual(await after({ t: 'update', data: { f0: 'Ada' }, appearance: look({ [INK]: '#00ff00' }) }), { calls: [{ f0: 'Ada' }], plate: RED, text: GREEN }, 'a Take\'s own Update runs, and a text has a color of its own');
    await after({ t: 'play' });
    assert.deepEqual(await after({ t: 'update', data: { f0: 'Ada' }, appearance: look({ [PAINT]: '#0000ff' }) }), { calls: [], plate: BLUE, text: RED });
    assert.deepEqual(await after({ t: 'update', data: {}, appearance: look({ [PAINT]: '#00ff00' }) }), { calls: [], plate: GREEN, text: RED }, 'a look sent alone');
    assert.deepEqual((await after({ t: 'update', data: { f0: 'Ada' } })).calls, [{ f0: 'Ada' }], 'an Update without a color change runs as always');
    assert.deepEqual((await after({ t: 'update', data: { f0: 'Bo' }, appearance: look({ [PAINT]: '#0000ff' }) })).calls, [{ f0: 'Bo' }], 'a value with the color');
    assert.deepEqual((await after({ t: 'update', data: { f0: 'Bo' }, settle: true, appearance: look({ [PAINT]: '#00ff00' }) })).calls, [{ f0: 'Bo' }], 'a value sent right behind a press');
    assert.deepEqual((await after({ t: 'update', data: { f0: 'Bo' }, appearance: look({ [PAINT]: '#0000ff' }, { dx: 4, dy: 0, s: 1, ox: 0, oy: 0 }) })).calls, [{ f0: 'Bo' }], 'a place with the color');
    assert.deepEqual((await after({ t: 'update', data: { f0: 'Bo' }, appearance: look({ [PAINT]: '#00ff00', 'display-weight': '700' }, { dx: 4, dy: 0, s: 1, ox: 0, oy: 0 }) })).calls, [{ f0: 'Bo' }], 'a weight with the color');
    // A typeface whose file never comes, and a color after the wait for it: its fit is still owed, so update() runs.
    await page.route(`${ORIGIN}/never.woff2`, () => {});
    const faces = `@font-face { font-family: "Never"; src: url("${ORIGIN}/never.woff2"); }`;
    const tell = (cmd) => page.evaluate((c) => document.querySelector('iframe').contentWindow.postMessage({ type: 'spx-preview-cmd', ...c }, '*'), cmd);
    for (const vars of [{ 'font-heading': 'Never' }, { 'font-heading': 'Never', [PAINT]: '#0000ff' }]) {
      await tell({ cmd: 'style', vars, faces });
      await tell({ cmd: 'update', data: '{"f0":"Bo"}', paint: true });
    }
    await frame.waitForFunction(() => window.calls.length >= 2);
    await seen();
    await after({ t: 'stop' });
    assert.deepEqual((await after({ t: 'update', data: { f0: 'Bo' }, appearance: look({ [PAINT]: '#0000ff' }) })).calls, [{ f0: 'Bo' }], 'down again: a Take\'s Update');

    // THE RELAY: a page of its own, with the log served beside it.
    const overlay = await page.context().browser().newPage();
    const drawn = await page.evaluate((t) => window.PAINTS.namePaints(t), DRAWN);
    const rows = [];
    let read = 0;
    let asked = 0;
    await overlay.route(`${ORIGIN}/**`, (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === '/relay/ping') return route.fulfill({ json: { ok: true, relay: true, head: rows.length, log: 1 } });
      if (url.pathname === '/relay/log') {
        asked++;
        read = Number(url.searchParams.get('after'));
        return route.fulfill({ json: { rows: rows.filter((r) => r.id > read), head: rows.length, log: 1 } });
      }
      return route.fulfill({ contentType: 'text/html', body: drawn.html.replace('</head>', () => `<style>${drawn.css}</style></head>`).replace('</body>', () => `<script>${DRAWN.js}</script><script>${localReceiverJs('G', { appearance: true, colours: true })}</script></body>`) });
    });
    await overlay.goto(`${ORIGIN}/g.html`);
    // It follows the log once it has asked for it; a row from before that is recovered, not played.
    while (asked === 0) await overlay.waitForTimeout(20);
    const relay = async (msg) => {
      rows.push({ id: rows.length + 1, graphic: 'G', stream: 'program', at: Date.now(), msg });
      // It asks for what comes after this row once it has run it.
      while (read < rows.length) await overlay.waitForTimeout(20);
      return overlay.evaluate(() => ({ calls: window.calls.splice(0).map((d) => JSON.parse(d)), plate: getComputedStyle(document.getElementById('plate')).fill }));
    };
    assert.deepEqual(await relay({ t: 'update', data: { f0: 'Ada' }, appearance: look({ [PAINT]: '#00ff00' }) }), { calls: [{ f0: 'Ada' }], plate: GREEN });
    await relay({ t: 'play' });
    assert.deepEqual(await relay({ t: 'update', data: { f0: 'Ada' }, appearance: look({ [PAINT]: '#0000ff' }) }), { calls: [], plate: BLUE });
    assert.deepEqual((await relay({ t: 'update', data: { f0: 'Ada' }, appearance: look({ [PAINT]: '#0000ff' }) })).calls, [{ f0: 'Ada' }], 'nothing new in the look');
    assert.deepEqual((await relay({ t: 'update', data: { f0: 'Ada' }, appearance: look({ [PAINT]: '#00ff00' }, { dx: 4, dy: 0, s: 1, ox: 0, oy: 0 }) })).calls, [{ f0: 'Ada' }], 'a place with the color');
  });
});
