// The sliders below the picture change one value in a graphic's files and nothing else.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Stage } from '../src/stage.mjs';
import { nameOf, tune, tuned } from '../src/tune.mjs';

const CSS = ':root {\n  --accent: #f6a623; /* the accent color */\n  --edge-width: 4px;\n  --bg-top: #0b1230;\n}\n.strap { position: absolute; left: 120px; bottom: 90px; }\n';
const JS = "var NOACG_ANIM = { \"root\": \".strap\", \"speed\": 1, \"steps\": [] };\n";
const SIZE = { width: 1920, height: 1080 };

function graphic(t) {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'creator-tune-'));
  t.after(() => fs.rmSync(project, { recursive: true, force: true, maxRetries: 5 }));
  const folder = path.join(project, 'strap');
  for (const [name, text] of [['index.html', '<title>Strap</title><div class="strap"></div>'], ['css/template.css', CSS], ['js/template.js', JS]]) {
    fs.mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
    fs.writeFileSync(path.join(folder, name), text);
  }
  return { project, folder, css: () => fs.readFileSync(path.join(folder, 'css', 'template.css'), 'utf8'), js: () => fs.readFileSync(path.join(folder, 'js', 'template.js'), 'utf8') };
}

test('a value changes in its one place, and Undo says it in words', async (t) => {
  const { folder, css, js } = graphic(t);
  assert.deepEqual((await tuned(folder, SIZE)).vars.map(({ name, label }) => [name, label]), [['accent', 'The accent color'], ['edge-width', 'Edge width'], ['bg-top', 'Background top colour']]);
  for (const [change, name] of [
    [{ name: 'accent', value: '#00ff00' }, 'The accent color: #00ff00'], [{ name: 'edge-width', value: '6px' }, 'Edge width: 6px'],
    [{ speed: 1.5 }, 'Motion speed: 1.5'], [{ axis: 'x', value: 200 }, 'Position: 200px'],
  ]) {
    assert.equal(await nameOf(folder, SIZE, change), name);
    await tune(folder, SIZE, change);
  }
  assert.equal(css(), CSS.replace('#f6a623', '#00ff00').replace('4px', '6px').replace('120px', '200px'));
  assert.equal(js(), JS.replace('"speed": 1', '"speed": 1.5'));
});

test('what a graphic cannot take leaves its files alone', async (t) => {
  const { folder, css, js } = graphic(t);
  for (const change of [{}, { name: 'accent', value: 'red; } body { display: none' }, { name: 'nothing', value: '1px' }, { speed: 1, axis: 'x', value: 3 }, { phase: 'in', motion: 'no-such' }]) {
    await assert.rejects(nameOf(folder, SIZE, change), /cannot take that change/);
    await assert.rejects(tune(folder, SIZE, change), /cannot take that change/);
  }
  assert.deepEqual([css(), js()], [CSS, JS]);
});

test('a graphic that shows a change already does not load again, and the next change loads it', async (t) => {
  const { project, folder } = graphic(t);
  const stage = new Stage({ project, embedIn: 'http://127.0.0.1:1', state: path.join(project, '.state'), onChange: () => {} });
  t.after(() => stage.close());
  await stage.follow(['strap']);
  const now = () => { const [{ stamp, changes }] = stage.graphics; return { stamp, changes }; };
  await stage.shownAlready('strap', () => tune(folder, SIZE, { speed: 2 }));
  await new Promise((resolve) => setTimeout(resolve, 1500));
  assert.deepEqual(now(), { stamp: 0, changes: 1 });
  fs.appendFileSync(path.join(folder, 'css', 'template.css'), 'b { color: red }\n');
  for (const end = Date.now() + 10_000; !now().stamp && Date.now() < end;) await new Promise((resolve) => setTimeout(resolve, 50));
  assert.ok(now().stamp > 0 && now().changes > 1);
});
