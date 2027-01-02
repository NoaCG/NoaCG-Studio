// The sliders below the picture change one value in a graphic's files and nothing else.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Stage } from '../src/stage.mjs';
import { History } from '../src/history.mjs';
import { changedIn, facesOf, nameOf, putBack, remembered, setFace, tune, tuned } from '../src/tune.mjs';

// The page finds the shared part beside its own files.
const page = path.join(import.meta.dirname, '..', 'app', 'ui', 'alike.mjs');
const { alike, moved } = await import(`data:text/javascript,${encodeURIComponent(fs.readFileSync(page, 'utf8').replace("'./tune.js'", `'${import.meta.resolve('@noacg/cli/dist/preview/tune.js')}'`))}`);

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

test('the typeface changes where the graphic names it, with what stands behind it in the list', async (t) => {
  const { folder, css } = graphic(t);
  const fonts = ':root {\n  --font-heading: "Inter", Arial, sans-serif;  /* the graphic\'s typeface */\n  --font-label: \'IBM Plex Sans\', sans-serif;\n  --font-numeric: var(--font-heading);\n  --font-style: italic;\n  --font-size: 40px;\n}\n@font-face { font-family: "Inter"; }\n.strap { font-family: var(--font-heading); }\n';
  const file = path.join(folder, 'css', 'template.css');
  fs.writeFileSync(file, fonts);
  const faces = async () => facesOf(await tuned(folder, SIZE)).map(({ name, label, family }) => [name, label, family]);
  assert.deepEqual(await faces(), [['font-heading', 'Typeface', 'Inter'], ['font-label', 'Label typeface', 'IBM Plex Sans']]);
  const asked = [];
  const add = async (family) => { asked.push(family); fs.appendFileSync(file, `@font-face { font-family: "${family}"; }\n`); };
  await setFace(folder, SIZE, 'font-heading', 'Anton', add);
  await setFace(folder, SIZE, 'font-label', 'Inter', add);
  assert.deepEqual(asked, ['Anton'], 'one that is there is not fetched');
  assert.equal(css(), `${fonts.replace('"Inter", Arial', '"Anton", Arial').replace("'IBM Plex Sans'", '"Inter"')}@font-face { font-family: "Anton"; }\n`);
  const made = { 'font-heading': '"Inter", Arial, sans-serif' };
  assert.deepEqual(await changedIn(folder, SIZE, made), { 'font-heading': 'Inter' });
  await putBack(folder, SIZE, made, ['font-heading']);
  assert.deepEqual((await faces())[0][2], 'Inter');
  // One that did not come changes nothing, and neither does a name that is none.
  const before = css();
  await assert.rejects(setFace(folder, SIZE, 'font-heading', 'Lobster', async () => { throw new Error('No network'); }), /No network/);
  await assert.rejects(setFace(folder, SIZE, 'font-heading', 'a"; } *{', add), /not the name/);
  for (const name of ['font-style', 'font-size', 'font-numeric', 'gone']) await assert.rejects(setFace(folder, SIZE, name, 'Inter', add), /cannot take/);
  assert.equal(css(), before);
});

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

/** A project with undo, and changes in Tune the way the window makes them. */
async function shown(t) {
  const { project, folder, css, js } = graphic(t);
  const store = fs.mkdtempSync(path.join(os.tmpdir(), 'creator-tune-store-'));
  t.after(() => fs.rmSync(store, { recursive: true, force: true, maxRetries: 5 }));
  const open = () => History.open(project, store, { remember: remembered });
  let history = await open();
  const write = (text) => fs.writeFileSync(path.join(folder, 'css', 'template.css'), text);
  return {
    project, folder, css, js, write,
    get history() { return history; },
    again: async () => { history = await open(); },
    set: (change, of = folder) => history.turn({ label: 'Tune', by: 'person', tuned: true }, () => tune(of, SIZE, change)),
    agent: (work) => history.turn({ label: 'Agent', by: 'codex' }, async () => work()),
    made: async (name = 'strap') => (await history.made())[name] ?? {},
    back: async (keys, parts) => { const made = (await history.made()).strap; return history.turn({ label: 'Back', by: 'person', tuned: true }, () => putBack(folder, SIZE, made, keys ?? Object.keys(made), parts)); },
  };
}

test('a value goes back to how it was made, past every change since, and undo and a restart know it', async (t) => {
  const one = await shown(t);
  assert.deepEqual(await one.made(), {});
  await one.set({ name: 'accent', value: '#00ff00' });
  await one.set({ name: 'accent', value: '#0000ff' });
  await one.set({ axis: 'x', value: 300 });
  await one.set({ speed: 2 });
  assert.deepEqual(await changedIn(one.folder, SIZE, await one.made()), { accent: '#f6a623', '@x': '120px', '@speed': '1' });
  await one.again();
  await one.back(['accent']);
  assert.equal(one.css(), CSS.replace('120px', '300px'));
  assert.deepEqual(Object.keys(await one.made()).sort(), ['@speed', '@x']);
  await one.history.undo();
  assert.ok(one.css().includes('#0000ff'));
  assert.equal((await one.made()).accent, '#f6a623');
  await one.history.redo();
  await one.back();
  assert.deepEqual([one.css(), one.js(), await one.made()], [CSS, JS, {}]);
  await one.history.undo();
  assert.deepEqual([one.css(), one.js()], [CSS.replace('120px', '300px'), JS.replace('"speed": 1', '"speed": 2')]);
  // Set by hand to what it was: there is nothing to go back to.
  await one.set({ speed: 1 });
  assert.deepEqual(Object.keys(await one.made()), ['@x']);
});

test('what the agent writes anew is how it is made, and what it leaves keeps its way back', async (t) => {
  const one = await shown(t);
  await one.set({ name: 'accent', value: '#00ff00' });
  await one.set({ name: 'edge-width', value: '9px' });
  await one.agent(() => one.write(`${one.css().replace('9px', '12px')}.new { color: red; }\n`));
  assert.deepEqual(await one.made(), { accent: '#f6a623' });
  await one.set({ name: 'edge-width', value: '2px' });
  assert.equal((await one.made())['edge-width'], '12px');
  // Before the agent's work the earlier way back counts again.
  await one.history.undo();
  await one.history.undo();
  assert.deepEqual(await one.made(), { accent: '#f6a623', 'edge-width': '4px' });
  await one.history.redo();
  // Another program, without a word.
  one.write(one.css().replace('#00ff00', '#123456'));
  await one.history.notice();
  assert.deepEqual(await one.made(), {});
  // A graphic placed from another side is placed anew.
  await one.set({ axis: 'x', value: 500 });
  await one.agent(() => one.write(one.css().replace('left: 500px', 'right: 500px')));
  assert.deepEqual(await one.made(), {});
});

test('the check after a change belongs to that change, and a version that is kept brings its way back along', async (t) => {
  const one = await shown(t);
  await one.set({ name: 'accent', value: '#00ff00' });
  await one.history.turn({ label: 'Check', by: 'person', amend: true }, async () => fs.writeFileSync(path.join(one.folder, 'controlpanel.html'), 'new'));
  assert.deepEqual(await one.made(), { accent: '#f6a623' });
  const second = path.join(one.project, 'strap-version-2');
  await one.agent(() => { fs.cpSync(one.folder, second, { recursive: true }); fs.writeFileSync(path.join(second, 'css', 'template.css'), CSS.replace('#f6a623', '#aa0000')); });
  await one.set({ name: 'accent', value: '#bb0000' }, second);
  await one.history.turn({ label: 'Choose', by: 'person' }, async () => {
    fs.rmSync(one.folder, { recursive: true });
    fs.renameSync(second, one.folder);
  });
  assert.deepEqual(await one.history.made(), { strap: { accent: '#aa0000' } });
});

test('another way in or out goes back, and one that stays keeps what it needs', async (t) => {
  const one = await shown(t);
  const key = (value, time, ease) => ({ time, value, ...(ease && { ease }) });
  const data = { root: '.strap', speed: 1, steps: [
    { name: 'In', duration: 0.5, layers: { '.name': { opacity: [key(0, 0), key(1, 0.5, 'power2.out')] } } },
    { name: 'Out', duration: 0.5, layers: { '.name': { opacity: [key(1, 0), key(0, 0.5, 'power2.in')] } } },
  ] };
  await one.agent(() => fs.writeFileSync(path.join(one.folder, 'js', 'template.js'), `var NOACG_ANIM = ${JSON.stringify(data, null, 2)};\n`));
  const first = one.js();
  const parts = [{ selector: '.name', text: 4, opacity: 1, unit: true, move: true, clip: true, blur: true }];
  await one.set({ phase: 'out', motion: 'slide-left', parts });
  // The way in only says where the part starts from now. A person did not choose another one.
  const changed = async () => Object.keys(await changedIn(one.folder, SIZE, await one.made())).sort();
  assert.deepEqual(await changed(), ['@out']);
  await one.set({ phase: 'in', motion: 'pop', parts });
  assert.deepEqual(await changed(), ['@in', '@out']);
  await one.back(['@in'], parts);
  assert.deepEqual(await changed(), ['@out']);
  assert.equal((await tuned(one.folder, SIZE)).motion.in.motion, 'fade');
  assert.match(one.js(), /"x": \[\s*\{ "time": 0, "value": 0 \}\s*\]/, 'the part starts where it stands, not where the way out left it');
  await one.back(['@out'], parts);
  assert.equal(one.js(), first);
  assert.deepEqual(await one.made(), {});
});

test('how solid a color is goes back alone, and the color that was chosen stays', async (t) => {
  const { folder, css } = graphic(t);
  const file = path.join(folder, 'css', 'template.css');
  const made = { 'bg-top': 'rgba(11,18,48,.8)' };
  for (const [now, back] of [['rgba(200, 0, 0, 0.3)', 'rgba(200, 0, 0, 0.8)'], ['rgba(11, 18, 48, 0.3)', 'rgba(11,18,48,.8)']]) {
    fs.writeFileSync(file, CSS.replace('#0b1230', now));
    await putBack(folder, SIZE, made, ['bg-top:alpha']);
    assert.equal(css(), CSS.replace('#0b1230', back));
  }
});

test('colors that are nearly the same are one choice, and keep what sets them apart', () => {
  const color = (name, first, value = first) => ({ name, first, value });
  const [body, stem] = [color('accent', '#6fa83a'), color('pickle-stem', '#6a9e38')];
  assert.ok(alike(body, stem));
  assert.ok(!alike(body, color('pickle-dark', '#2f5316')), 'a dark green is another one');
  assert.ok(!alike(color('panel', '#ffffff'), color('eye', '#fdfdf5')), 'white is chosen for what it is on');
  assert.ok(!alike(body, color('text-dim', '#6a9e38')), 'words never go with their ground');
  assert.ok(!alike(body, color('pickle-stem', '#6a9e38', '#cc2200')), 'one was set apart by hand');
  assert.ok(alike(color('accent', '#6fa83a', '#ffffff'), color('pickle-stem', '#6a9e38', '#f2f2f0')), 'moved together they stay one');
  assert.deepEqual(moved('#6fa83a', '#6fa83a', '#cc2200'), { r: 204, g: 34, b: 0 });
  const { r, g, b } = moved('#6a9e38', '#6fa83a', '#cc2200');
  assert.ok(r > 170 && r < 204 && g < 60 && b < 40, `${[r, g, b]}`);
});
