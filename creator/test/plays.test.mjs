// How a template from elsewhere is played and shown: what its page is told, and what is made of its answers.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import vm from 'node:vm';
import { hear } from '../src/listen.mjs';
import { fits, mayName, ografPlayer, ografControls, pageControls, pageServer, presses, reads, saidOf, says, spxControls, spxServer, valuesFor } from '../src/plays.mjs';
import { firstPlay, mayAsk, only } from '../app/frames.mjs';
import { STUCK, Templates } from '../app/outside.mjs';
import { aboutTemplate, addressOf, besideItself, LISTENS, serveTemplate } from '../src/serve.mjs';

/** A page with only what the stand-in needs of a browser. */
function page(code, more = {}) {
  const window = { calls: [], setTimeout, addEventListener() {}, ...more };
  window.window = window;
  const context = vm.createContext(window);
  const run = (script) => vm.runInContext(script, context);
  run(`(${spxServer})()`);
  run(besideItself(code));
  return { run, calls: window.calls, controls: () => spxControls(structuredClone(run(reads()))) };
}
const HEARS = 'function update(data) { calls.push(["update", data]); } function play() { calls.push(["play"]); } function next() { calls.push(["next"]); } function stop() { calls.push(["stop"]); }';

test('a definition is read however it is written, and its values go as SPX sends them', async () => {
  const { run, calls, controls } = page(`${HEARS} window.SPXGCTemplateDefinition = { description: "Strap", steps: '2', DataFields: [
    { ftype: "instruction", value: "Type <b>names</b>" }, { ftype: "divider" }, { field: "name", ftype: "textfield", title: "Name", value: "Maya", },
    { field: "f1", ftype: "textarea", title: "Lines", value: "One\\nTwo" }, { field: "f2", ftype: "checkbox", title: "Logo", value: "1" },
    { field: "f3", ftype: "dropdown", title: "Size", value: "b", items: [{ text: "Small", value: "a" }, { text: "Large", value: "b" }] },
    { field: "f4", ftype: "hidden", value: "7" }, { field: "f5", ftype: "button", title: "Goal", fcall: "calls.push(['goal'])" }, { field: "f6", ftype: "newthing", value: "x" }, ], };`);
  const about = controls();
  assert.deepEqual(about.fields.map(({ key, type, title, value }) => [key, type, title, value]), [
    [undefined, 'note', 'Type <b>names</b>', undefined], ['name', 'text', 'Name', 'Maya'], ['f1', 'lines', 'Lines', 'One\nTwo'], ['f2', 'check', 'Logo', true], ['f3', 'choice', 'Size', 'b'], ['f6', 'text', 'f6', 'x']]);
  assert.deepEqual([about.steps, about.more, about.actions, about.fields[4].items], [2, 0, [{ key: 0, title: 'Goal' }], [{ title: 'Small', value: 'a' }, { title: 'Large', value: 'b' }]]);
  const values = valuesFor({ format: 'spx' }, about, { name: 'Lee "L"', f1: 'A\nB\r\nC', f2: false, nobody: 'x', f4: 'x' });
  assert.deepEqual(values, { name: 'Lee "L"', f1: 'A\nB\nC', f2: '0' });
  for (const what of ['play', 'update', 'next', 'stop']) await run(presses(what, values));
  await run(presses('action', values, 0));
  const sent = calls.filter(([what]) => what === 'update').map(([, data]) => JSON.parse(data));
  assert.deepEqual(sent, Array(2).fill({ name: 'Lee &quot;L&quot;', f1: 'A&lt;br&gt;B&lt;br&gt;C', f2: '0', f3: 'b', f4: '7', f5: '', f6: 'x' }));
  assert.deepEqual(calls.map(([what]) => what), ['update', 'play', 'update', 'next', 'stop', 'goal']);
});

test('a template with a time of its own goes off after it, and only once', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const rest = async () => { for (let i = 0; i < 20; i += 1) await new Promise((resolve) => { setImmediate(resolve); }); };
  const made = (out) => {
    const one = page(`${HEARS} window.document = { readyState: 'complete' }; window.SPXGCTemplateDefinition = { out: ${JSON.stringify(out)}, DataFields: [] };`);
    const graphic = { name: 'a', origin: `http://${out}`, changes: 0, elsewhere: { format: 'spx', came: 'a.zip', out: [] }, missing: () => [] };
    const templates = new Templates({ frame: () => ({ executeJavaScript: async (code) => structuredClone(await one.run(code)) }), window() {}, folder: '', onChange() {} });
    return { templates, graphic, on: () => templates.of(graphic).on, whats: () => one.calls.map(([what]) => what).filter((what) => what !== 'update') };
  };
  const { templates, graphic, on, whats } = made('4000');
  const tick = async (ms) => { t.mock.timers.tick(ms); await rest(); };
  await templates.loaded(graphic);
  await tick(3000);
  // Played again, the time begins again.
  await templates.press(graphic, 'Play');
  await tick(3999);
  assert.deepEqual([whats(), on()], [['play', 'play'], true]);
  await tick(1);
  assert.deepEqual([whats(), on()], [['play', 'play', 'stop'], false]);
  await templates.press(graphic, 'Play');
  await templates.press(graphic, 'Stop');
  await tick(9000);
  assert.deepEqual(whats(), ['play', 'play', 'stop', 'play', 'stop']);
  // One that is no longer open gets nothing any more.
  await templates.press(graphic, 'Play');
  templates.follow([]);
  await tick(9000);
  assert.equal(whats().at(-1), 'play');
  for (const out of ['manual', 'none', '', '0', '-5', '4 s']) {
    const other = made(out);
    await other.templates.loaded(other.graphic);
    await tick(1e7);
    assert.deepEqual([other.whats(), other.on()], [['play'], out !== 'none'], out);
  }
});

test('the time of a template begins when it plays, not while it loads again', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const rest = async () => { for (let i = 0; i < 20; i += 1) await new Promise((resolve) => { setImmediate(resolve); }); };
  const kept = new Map();
  const calls = [];
  const more = { calls, document: { readyState: 'complete' }, sessionStorage: { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value) }, location: { reload: () => { more.again = true; } } };
  const load = () => page('function play() { calls.push("in"); } function stop() { calls.push("out"); } window.SPXGCTemplateDefinition = { out: "300", DataFields: [] };', more);
  let one = load();
  const graphic = { name: 'a', origin: 'http://a', changes: 0, elsewhere: { format: 'spx', came: 'a.zip', out: [] }, missing: () => [] };
  const templates = new Templates({ frame: () => ({ executeJavaScript: async (script) => structuredClone(await one.run(script)) }), window() {}, folder: '', onChange() {} });
  await templates.loaded(graphic);
  await templates.press(graphic, 'Play');
  assert.equal(more.again, true);
  t.mock.timers.tick(600);
  await rest();
  assert.equal(templates.of(graphic).on, true);
  one = load();
  await templates.loaded(graphic);
  t.mock.timers.tick(300);
  await rest();
  assert.deepEqual([...calls], ['in', 'in', 'out']);
  // One that comes in with an error is on too.
  one = page('function play() { calls.push("in"); throw new Error("late"); } function stop() { calls.push("out"); } window.SPXGCTemplateDefinition = { out: "300", DataFields: [] };', more);
  calls.length = 0;
  templates.follow([]);
  await templates.loaded(graphic);
  t.mock.timers.tick(300);
  await rest();
  assert.deepEqual([...calls], ['in', 'out']);
  // A page that keeps nothing plays where it is.
  more.again = false;
  more.sessionStorage.setItem = () => {};
  kept.clear();
  one = load();
  await templates.loaded(graphic);
  await templates.press(graphic, 'Play');
  await templates.press(graphic, 'Play');
  assert.equal(more.again, false);
});

test('a page that was busy for once gets its fields and plays, and only once', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const graphic = { name: 'a', origin: 'http://a', changes: 0, elsewhere: { format: 'spx', came: 'a.zip', out: [] }, missing: () => [] };
  // Its first answer comes too late, or its second one.
  for (const late of [0, 1]) {
    const calls = [];
    const one = page('function play() { calls.push("in"); } window.SPXGCTemplateDefinition = { DataFields: [{ field: "f0", ftype: "textfield", title: "Name", value: "Lee" }] };', { calls, document: { readyState: 'complete' } });
    let asked = 0;
    const templates = new Templates({ frame: () => ({ executeJavaScript: async (script) => { const said = structuredClone(await one.run(script)); return (asked += 1) - 1 === late ? new Promise(() => {}) : said; } }), window() {}, folder: '', onChange() {} });
    templates.follow([graphic]);
    let done = false;
    void templates.loaded(graphic).then(() => { done = true; });
    for (let i = 0; i < 100 && !done; i += 1) { t.mock.timers.tick(500); await new Promise((resolve) => { setImmediate(resolve); }); }
    assert.deepEqual(templates.of(graphic).controls.fields.map(({ title }) => title), ['Name'], `${late}`);
    await templates.loaded(graphic);
    assert.deepEqual(calls, ['in'], `${late}`);
  }
});

test('each Play loads an SPX template again, and Continue after its last step takes it off', async () => {
  const kept = new Map();
  const calls = [];
  // Counts its steps in a variable, as many do, and reads its texts as SPX's own ones do.
  const code = `let step = 0; const plain = (text) => text.replace(/&#039;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
    function update(data) { calls.push(plain(JSON.parse(data).f0)); } function play() { calls.push('in'); } function next() { step += 1; calls.push('step ' + step); } function stop() { calls.push('out'); }
    window.SPXGCTemplateDefinition = { steps: 2, DataFields: [{ field: 'f0', ftype: 'textarea', value: 'A' }] };`;
  let one;
  let templates;
  const graphic = { name: 'a', origin: 'http://a', changes: 0, elsewhere: { format: 'spx', came: 'a.zip', out: [] }, missing: () => [] };
  const load = () => { one = page(code, { calls, document: { readyState: 'complete' }, sessionStorage: { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value) }, location: { reload: load } }); return templates.loaded(graphic); };
  templates = new Templates({ frame: () => ({ executeJavaScript: async (script) => structuredClone(await one.run(script)) }), window() {}, folder: '', onChange() {} });
  await load();
  templates.type(graphic, 'f0', "O'Neil & <b>\nLine two");
  const typed = "O'Neil & <b><br>Line two";
  for (const [button, ...did] of [['Next', 'step 1'], ['Next', 'out'], ['Play', typed, 'in'], ['Next', 'step 1'], ['Play', typed, 'in'], ['Stop', 'out'], ['Play', typed, 'in'], ['Next', 'step 1']]) {
    calls.length = 0;
    await templates.press(graphic, button);
    for (let i = 0; i < 20; i += 1) await new Promise((resolve) => { setImmediate(resolve); });
    assert.deepEqual([...calls], did, button);
    assert.equal(templates.of(graphic).on, did.at(-1) !== 'out');
  }
});

test('a template that asks the page around it for its server finds the stand-in', async () => {
  const { run, calls, controls } = page(`window.SPXGCTemplateDefinition = { DataFields: [{ field: "f0", ftype: "textfield", value: "Maya" }] };
    if (window.top && window.top.spxRenderer) { window.top.spxRenderer.on('play', () => calls.push(['play', spxData.f0])); window.parent.spxRenderer.on('continue', () => calls.push(['next'])); top.spxRenderer.on('stop', () => calls.push(['stop'])); }`);
  assert.equal(controls().fields.length, 1);
  await run(presses('play', { f0: 'Lee' }));
  await run(presses('next'));
  await run(presses('stop'));
  assert.deepEqual(calls.map((one) => [...one]), [['play', 'Lee'], ['next'], ['stop']]);
  assert.equal(besideItself('self.parent.spxRenderer.on(self?.top?.spxData)'), 'window.spxRenderer.on(window?.spxData)');
  // Only what asks for the page around it is read in another way.
  for (const same of ['el.top.x', 'style.top = 1', 'var top = 3', 'node.parent.x', 'desktop.spxRenderer', 'window.topic.x', 'if (self.parent) self.parent.removeChild(self)', 'Math.min(self.top)', 'self.top.x']) assert.equal(besideItself(same), same);
});

test('the form for older templates is XML', async () => {
  const { run, calls } = page(`${HEARS} var SPXGCTemplateDefinition = { dataformat: 'xml', DataFields: [{ field: "f0", ftype: "textfield", value: "A" }] };`);
  await run(presses('play', { f0: '<Lee> & "co"' }));
  assert.equal(calls[0][1], '<templateData><componentData id="f0"><data id="text" value="&lt;Lee&gt; &amp; &quot;co&quot;"/></componentData></templateData>');
});

test('a page that stops answering at any moment is given up, and the next one has its turn', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const never = new Promise(() => {});
  const [SAID, NONE] = [{ fields: [], faults: [], asked: [] }, { isEmpty: () => true, toBitmap: () => Buffer.alloc(0) }];
  // Each of these is asked of the page, one after the other.
  const steps = ['loadURL', 'reads', 'press', 'said', 'capture', 'css', 'capture again', null];
  for (const stuck of steps) {
    const asked = [];
    let ended = 0;
    const answer = (name, value) => { asked.push(name); return stuck === name || (name === 'end' && stuck) ? never : Promise.resolve(value); };
    const window = () => ({
      loadURL: () => answer('loadURL'), isDestroyed: () => false, destroy: () => { ended += 1; },
      webContents: {
        executeJavaScript: (code) => (code === '1' ? answer('end', 1) : answer(/said/.test(code) ? 'said' : /press/.test(code) ? 'press' : 'reads', SAID)),
        capturePage: () => answer(asked.includes('css') ? 'capture again' : 'capture', NONE), insertCSS: () => answer('css', 'key'), forcefullyCrashRenderer: () => { ended += 10; },
      },
    });
    const templates = new Templates({ window, frame: () => null, folder: root, onChange() {} });
    const graphic = (origin) => ({ origin, changes: 0, address: origin, width: 100, height: 100, elsewhere: { format: 'spx' } });
    let done = 0;
    const both = ['http://a', 'http://b'].map((origin) => templates.tryOut(graphic(origin)).then((one) => { done += 1; return one; }));
    for (let i = 0; i < 400 && done < 2; i += 1) { t.mock.timers.tick(500); await new Promise((resolve) => { setImmediate(resolve); }); }
    assert.equal(done, 2, `${stuck}`);
    for (const { ok, output } of await Promise.all(both)) assert.deepEqual([ok, output], stuck && stuck !== 'capture' ? [false, STUCK] : [true, ''], `${stuck}`);
    assert.equal(ended, stuck ? 22 : 2);
  }
});

test('a graphic that is empty with its own texts is not called so after the person typed some', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const blank = { isEmpty: () => false, toBitmap: () => Buffer.alloc(4), resize: () => blank, toPNG: () => Buffer.alloc(0) };
  const executeJavaScript = async (code) => (/creatorBegun = (\d+)/.test(code) ? Number(/creatorBegun = (\d+)/.exec(code)[1]) : /said/.test(code) ? { faults: [], asked: [] } : { fields: [{ field: 'f0', ftype: 'textfield', title: 'Name', value: '' }] });
  const templates = new Templates({ window: () => ({ loadURL: async () => {}, isDestroyed: () => false, destroy() {}, webContents: { executeJavaScript, capturePage: async () => blank, insertCSS: async () => 'key' } }), frame: () => ({ executeJavaScript }), folder: root, onChange() {} });
  const graphic = { name: 'a', origin: 'http://a', address: 'http://a', changes: 0, width: 100, height: 100, elsewhere: { format: 'spx', came: 'a.zip', out: [] }, missing: () => [] };
  await templates.loaded(graphic);
  let done = false;
  void templates.tryOut(graphic).then(() => { done = true; });
  for (let i = 0; i < 100 && !done; i += 1) { t.mock.timers.tick(500); await new Promise((resolve) => { setImmediate(resolve); }); }
  assert.equal(templates.of(graphic).empty, true);
  templates.type(graphic, 'f0', 'Lee');
  assert.equal(templates.of(graphic).empty, false);
  // One that only comes in late is not empty.
  const late = { ...graphic, origin: 'http://b' };
  await templates.loaded(late);
  let looks = 0;
  blank.toBitmap = () => Buffer.alloc(4, (looks += 1) > 2 ? 1 : 0);
  done = false;
  void templates.tryOut(late).then(() => { done = true; });
  for (let i = 0; i < 100 && !done; i += 1) { t.mock.timers.tick(500); await new Promise((resolve) => { setImmediate(resolve); }); }
  assert.deepEqual([done, looks, templates.of(late).empty], [true, 3, false]);
});

test('a frame in a template asks for what that template may ask for', () => {
  const [mine, other] = ['http://127.0.0.1:1', 'http://127.0.0.1:2'];
  const creator = { url: 'noacg-creator://app/index.html', parent: null };
  const top = { url: `${mine}/a.html`, parent: creator };
  const empty = { url: 'about:blank', parent: top };
  const deep = { url: 'blob:null/1', parent: empty };
  const may = (url, frame, resourceType = 'xhr') => mayAsk({ url, resourceType, frame }, () => [mine, other]);
  for (const frame of [top, empty, deep]) assert.deepEqual([may(`${mine}/b.js`, frame), may(`${other}/b.js`, frame), may('http://127.0.0.1:3/', frame), may('https://example.com/', frame)], [true, false, false, false], frame.url);
  assert.deepEqual([may(`${other}/`, { url: '', parent: empty }, 'subFrame'), may(`${mine}/`, { url: '', parent: empty }, 'subFrame')], [false, true]);
  // Creator's own page shows all of them, and nothing else.
  assert.deepEqual([may(`${other}/a.html`, { url: '', parent: creator }, 'subFrame'), may('http://127.0.0.1:3/', { url: '', parent: creator }, 'subFrame')], [true, false]);
});

test('nothing that a page says of itself is believed', async () => {
  assert.equal(page('').controls().wrong, 'Its definition is missing');
  assert.match(page('window.SPXGCTemplateDefinition = { get DataFields() { throw new Error("no <b>way</b>"); } }').controls().wrong, /cannot be read: "no <b>way<\/b>"$/);
  const many = page('window.SPXGCTemplateDefinition = { DataFields: Array.from({ length: 1000 }, (_, i) => ({ field: "f" + i, ftype: "textfield", title: "<img src=x>\\u0007".repeat(100), value: "x".repeat(20000) })) }');
  const about = many.controls();
  assert.deepEqual([about.fields.length, about.more], [200, 800]);
  assert.equal(about.fields.every(({ title, value }) => title.length <= 120 && value.length === 10_000), true);
  const throws = page('window.SPXGCTemplateDefinition = { DataFields: [{ field: "f0", ftype: "textfield", value: "a" }, { get title() { throw 1; }, field: "f1" }, 5, null] }').controls();
  assert.deepEqual([throws.fields.length, throws.more], [1, 1]);
  for (const said of [null, 5, 'x', [], { fields: 'x' }, { fields: [], wrong: {} }, { fields: [[], { field: {}, ftype: '__proto__' }], count: -4 }]) assert.deepEqual(spxControls(said).fields, []);
  assert.deepEqual(saidOf({ asked: ['https://example.com/a.js', 'inline', 5, 'https://example.com/b.js'], faults: ['a\nb', {}] }), { asked: ['example.com'], faults: ['a b'] });
  assert.deepEqual(saidOf(5), { asked: [], faults: [] });
  const broken = page(`function play() { throw new Error('gone'); }`);
  await broken.run(presses('play', {}));
  assert.deepEqual(saidOf(broken.run(says())).faults, ['gone']);
});

test('the fields of an OGraf graphic come from its manifest', () => {
  const manifest = { stepCount: 3, customActions: [{ id: 'goal', name: 'Goal' }, { id: 'card', name: 'Card', schema: { properties: { who: {} } } }], schema: { type: 'object', properties: {
    name: { type: 'string', title: 'Name', default: 'Maya' }, about: { type: 'string', gddType: 'multi-line' }, size: { type: 'integer', default: 4 }, on: { type: 'boolean', default: true },
    kind: { type: 'number', enum: [1, 2], default: 2, gddOptions: { labels: { 1: 'One' } } }, tint: { type: 'string', gddType: 'color-rrggbb', default: '#ff0000' },
    rows: { type: 'array', default: [{ a: 1 }] }, deep: { type: 'object', properties: { x: { type: 'number', default: 3 } } }, secret: { type: 'string', hidden: true, default: 's' } } } };
  const about = ografControls(manifest);
  assert.deepEqual(about.fields.map(({ key, type, value }) => [key, type, value]), [['name', 'text', 'Maya'], ['about', 'lines', ''], ['size', 'number', '4'], ['on', 'check', true], ['kind', 'choice', '2'], ['tint', 'color', '#ff0000']]);
  assert.deepEqual([about.more, about.steps, about.actions, about.others, about.fields[4].items], [2, 3, [{ key: 'goal', title: 'Goal' }], ['Card'], [{ title: 'One', value: '1' }, { title: '2', value: '2' }]]);
  assert.deepEqual(valuesFor({ format: 'ograf', manifest }, about, { name: 'Lee', size: '7', kind: '1', on: false }), { name: 'Lee', about: '', size: 7, on: false, kind: 1, tint: '#ff0000', rows: [{ a: 1 }], deep: { x: 3 }, secret: 's' });
  assert.equal(valuesFor({ format: 'ograf', manifest }, about, { size: 'seven' }).size, 4);
  // A list without a first choice begins with its first one, on the screen and in what the graphic gets.
  const bare = { schema: { properties: { size: { type: 'string', enum: ['s', 'm'] }, count: { type: 'number', enum: [5, 6] }, side: { enum: [null, 'left'] }, deep: { type: 'object', properties: { x: { type: 'string', enum: ['p', 'q'] } } } } } };
  assert.deepEqual(ografControls(bare).fields.map(({ key, value }) => [key, value]), [['size', 's'], ['count', '5'], ['side', 'left']]);
  assert.deepEqual(valuesFor({ format: 'ograf', manifest: bare }, ografControls(bare), {}), { size: 's', count: 5, side: 'left', deep: { x: 'p' } });
  assert.deepEqual(ografControls({ schema: 5, customActions: 'x', stepCount: -1 }), { fields: [], more: 0, steps: -1, actions: [], others: [] });
});

test('a number of an OGraf graphic stays inside of what its schema permits', () => {
  const manifest = { schema: { type: 'object', properties: { count: { type: 'integer', default: 4 }, goals: { type: 'integer', minimum: 0.5, maximum: 9.5 }, share: { type: 'number', minimum: 0, maximum: 1 } } } };
  const about = ografControls(manifest);
  assert.deepEqual(about.fields.map(({ whole, min, max }) => [whole, min, max]), [[true, undefined, undefined], [true, 1, 9], [undefined, 0, 1]]);
  const typed = (wanted) => { const { count, goals, share } = valuesFor({ format: 'ograf', manifest }, about, wanted); return [count, goals, share]; };
  assert.deepEqual(typed({ count: '4.5', goals: '12', share: '0.25' }), [5, 9, 0.25]);
  assert.deepEqual(typed({ count: '-3', goals: '-1', share: '7' }), [-3, 1, 1]);
  // Without a number of its own it starts with one that is permitted, and so does an empty field.
  assert.deepEqual([about.fields[1].value, typed({}), typed({ goals: '' })], ['1', [4, 1, 0], [4, 1, 0]]);
});

let root;
before(() => { root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'creator-serve-'))); });
after(() => { fs.rmSync(root, { recursive: true, force: true }); });
const put = (name, data) => { fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true }); fs.writeFileSync(path.join(root, name), data); };

test('its files are served as they are, and nothing else', async () => {
  put('spx/pages/a b.html', '<!DOCTYPE html>\n<html><head><script src="../js/x.js"></script></head><body><script>window.top.spxRenderer.on("play", go)</script></body></html>');
  put('spx/js/x.js', 'if (window.parent.spxRenderer) {}');
  put('spx/.secret/key', 'k');
  put('outside.txt', 'o');
  fs.symlinkSync(path.join(root, '.'), path.join(root, 'spx', 'link'), 'junction');
  let heard = 0;
  const one = await serveTemplate({ dir: path.join(root, 'spx'), note: { format: 'spx', at: 'pages/a b.html' }, embedIn: 'noacg-creator://app', onChange: () => { heard += 1; } });
  const get = (address, options) => fetch(`${one.origin}${address}`, options);
  assert.equal(one.page, '/pages/a%20b.html');
  const answer = await get(one.page);
  const served = await answer.text();
  assert.match(answer.headers.get('content-security-policy'), /default-src 'self' data: blob:.*'unsafe-eval'.*connect-src 'self'.*frame-ancestors noacg-creator:\/\/app$/);
  assert.match(served, /^<!DOCTYPE html>\n<html><head><script>\(\(\) => /);
  assert.match(served, /window\.spxRenderer\.on\("play", go\)/);
  assert.equal(await (await get('/js/x.js')).text(), 'if (window.spxRenderer) {}');
  put('spx/js/x.mjs', 'top.spxRenderer.on("stop", go)');
  assert.equal(await (await get('/js/x.mjs')).text(), 'window.spxRenderer.on("stop", go)');
  const policy = answer.headers.get('content-security-policy');
  for (const other of [await get('/nope'), await get(one.page, { method: 'POST' })]) assert.equal(other.headers.get('content-security-policy'), policy, `${other.status}`);
  for (const address of ['/media/logo.png', '/.secret/key', '/link/outside.txt', '/%2e%2e/outside.txt', '/js', '/js%5cx.js', '/%', '/.creator/other']) assert.equal((await get(address)).status, 404, address);
  assert.equal((await get('/js/x.js', { method: 'POST' })).status, 403);
  // A video goes to a place in it.
  put('spx/clip.mp4', '0123456789');
  const parts = async (range) => { const said = await get('/clip.mp4', range && { headers: { range } }); return [said.status, said.headers.get('content-range'), said.headers.get('content-length'), await said.text()]; };
  assert.deepEqual(await parts(), [200, null, '10', '0123456789']);
  assert.deepEqual(await parts('bytes=2-4'), [206, 'bytes 2-4/10', '3', '234']);
  assert.deepEqual(await parts('bytes=7-'), [206, 'bytes 7-9/10', '3', '789']);
  assert.deepEqual(await parts('bytes=-2'), [206, 'bytes 8-9/10', '2', '89']);
  put('spx/empty.css', '');
  assert.deepEqual([(await get('/empty.css')).status, await (await get('/empty.css')).text()], [200, '']);
  assert.deepEqual(one.missing().slice(0, 2), ['/nope', '/media/logo.png']);
  await get(one.page);
  assert.deepEqual(one.missing(), []);
  await one.close();
  await assert.rejects(get('/js/x.js'));
});

/** The player of an OGraf graphic, with these functions in place of the graphic. */
function ografPage(graphic) {
  const window = { addEventListener() {}, setTimeout, customElements: { define() {} }, document: { body: { append() {} }, createElement: () => ({ style: {}, remove() {}, ...graphic }) } };
  window.window = window;
  const context = vm.createContext(window);
  const run = (script) => vm.runInContext(script, context);
  // The page of the frame is a module. Here it gets its graphic without one.
  run(`(${ografPlayer.replace('await import(main)', '{ default: class {} }')})({ main: 'x', width: 1, height: 1 })`);
  return run;
}

test('an OGraf graphic has loaded before anything else is asked of it', async () => {
  const calls = [];
  const run = ografPage(Object.fromEntries(['load', 'playAction', 'updateAction', 'stopAction', 'customAction'].map((name) => [name, async (about) => { calls.push([name, about.data ?? about.id ?? about.delta]); return { statusCode: 200 }; }])));
  await run(presses('stop', { a: 1 }));
  assert.deepEqual(calls, []);
  await run(presses('action', { a: 1 }, 'goal'));
  await run(presses('next', { a: 2 }));
  assert.deepEqual(structuredClone(calls), [['load', { a: 1 }], ['customAction', 'goal'], ['playAction', 1]]);
});

test('an OGraf graphic that refused its texts plays once they are right', async () => {
  for (const refuse of [() => ({ statusCode: 400, statusMessage: 'The code is too short' }), () => { throw new Error('The code is too short'); }]) {
    const calls = [];
    // Each element loads once, so a second try needs a new one.
    let elements = 0;
    const graphic = {
      remove() { calls.push('remove'); },
      get load() { elements += 1; let tries = 0; return async ({ data }) => { calls.push(`load ${data.code}`); tries += 1; if (tries > 1 || data.code.length < 3) return refuse(); return { statusCode: 200 }; }; },
      updateAction: async () => {}, playAction: async () => { calls.push('play'); },
    };
    const run = ografPage(graphic);
    await run(presses('play', { code: '' }));
    await run(presses('update', { code: 'ab' }));
    await run(presses('stop', {}));
    const { faults } = structuredClone(await run(says()));
    assert.equal(faults.filter((one) => /The code is too short/.test(one)).length, 1);
    await run(presses('play', { code: 'abc' }));
    await run(presses('play', { code: 'abcd' }));
    assert.deepEqual(calls, ['load ', 'remove', 'load ab', 'remove', 'load abc', 'play', 'play']);
    // What it said to the wrong ones is over.
    assert.deepEqual(structuredClone(await run(says())).faults, []);
    assert.equal(elements, 3);
  }
});

test('a graphic that fails after nobody waits for it any more is told of too, and once', async () => {
  const graphic = { load: async () => {}, updateAction: async () => {}, stopAction: async () => {}, playAction: () => new Promise((_, reject) => { setTimeout(reject, 1300, new Error('Its film is broken')); }) };
  const run = ografPage(graphic);
  const templates = new Templates({ frame: () => ({ executeJavaScript: async (script) => structuredClone(await run(/readyState/.test(script) ? /creatorBegun = \d+/.exec(script)[0] : script)) }), window() {}, folder: '', onChange() {} });
  const about = { name: 'a', origin: 'http://a', changes: 0, elsewhere: { format: 'ograf', came: 'a.zip', out: [], manifest: {} }, missing: () => [] };
  await templates.loaded(about);
  assert.deepEqual(templates.of(about).faults, []);
  await new Promise((resolve) => { setTimeout(resolve, 700); });
  assert.deepEqual(templates.of(about).faults, ['Its film is broken']);
  await templates.press(about, 'Play');
  await new Promise((resolve) => { setTimeout(resolve, 700); });
  assert.deepEqual(templates.of(about).faults, ['Its film is broken']);
});

test('a press that ends another one makes no fault of it, and a Stop is the last word', async () => {
  const rest = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
  const calls = [];
  let cancel;
  let out = 0;
  const graphic = {
    load: async () => {}, updateAction: async () => { calls.push('update'); },
    stopAction: async () => { calls.push('stop'); cancel?.(new Error('Cancelled')); await rest(out); calls.push('out'); },
    playAction: () => { calls.push('play'); return new Promise((_, reject) => { cancel = reject; }); },
  };
  const run = ografPage(graphic);
  await run(presses('play', {}));
  await run(presses('stop', {}));
  assert.deepEqual(structuredClone(await run(says())).faults, []);
  await run(presses('play', {}));
  // The next one waits for the way out, and a Stop comes in between.
  out = 800;
  void run(presses('play', {}));
  await rest(300);
  await run(presses('stop', {}));
  await rest(700);
  assert.deepEqual(calls, ['play', 'stop', 'out', 'update', 'play', 'stop', 'stop', 'out', 'out']);
  // One that needs its time to go is not brought in before it has gone.
  calls.length = 0;
  await run(presses('play', {}));
  await run(presses('play', {}));
  assert.deepEqual(calls, ['update', 'play', 'stop', 'out', 'update', 'play']);
  assert.deepEqual(structuredClone(await run(says())).faults, []);
});

test('an SPX template that breaks long after its press is told of, and what is no fault is not', async () => {
  const kept = {};
  const one = page('window.SPXGCTemplateDefinition = { DataFields: [] }; function play() {}', { document: { readyState: 'complete' }, addEventListener: (kind, work) => { (kept[kind] ??= []).push(work); } });
  const templates = new Templates({ frame: () => ({ executeJavaScript: async (script) => structuredClone(await one.run(script)) }), window() {}, folder: '', onChange() {} });
  const about = { name: 'a', origin: 'http://a', changes: 0, elsewhere: { format: 'spx', came: 'a.zip', out: [] }, missing: () => [] };
  await templates.loaded(about);
  const say = (kind, event) => { for (const work of kept[kind]) work(event); };
  const rest = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
  await rest(1700);
  say('error', { message: 'ResizeObserver loop completed with undelivered notifications.' });
  say('unhandledrejection', { reason: Object.assign(new Error('The user aborted a request.'), { name: 'AbortError' }) });
  say('error', { message: 'x is not defined' });
  await rest(50);
  assert.deepEqual(templates.of(about).faults, ['x is not defined']);
  // And of the next one, that comes right after it.
  say('error', { message: 'y is not defined' });
  await rest(600);
  assert.deepEqual(templates.of(about).faults, ['x is not defined', 'y is not defined']);
});

test('Play begins an OGraf graphic at its first step, also after a Stop, and Continue goes on from there', async () => {
  const steps = [];
  let at = -1;
  const to = (step) => { at = step < 2 ? step : 2; return { statusCode: 200, ...(at < 2 && { currentStep: at }) }; };
  // As the specification has it: without a word on the step it goes one on, and a Stop takes it to its end.
  const run = ografPage({ load: async () => {}, updateAction: async () => {}, stopAction: async () => { at = 2; }, playAction: async ({ goto = -1, delta = 1 }) => { const told = to(goto >= 0 ? goto : at + delta); steps.push(told.currentStep); return told; } });
  for (const what of ['play', 'next', 'stop', 'play', 'play', 'next', 'next']) await run(presses(what, {}));
  assert.deepEqual(steps, [0, 1, 0, 0, 1, undefined]);
  // One that went off by itself can refuse the Stop before the next Play, or never answer it.
  for (const stopAction of [async () => ({ statusCode: 409, statusMessage: 'Nothing is on' }), () => { throw new Error('no'); }, () => new Promise(() => {})]) {
    let plays = 0;
    const page = ografPage({ load: async () => {}, updateAction: async () => {}, stopAction, playAction: async () => { plays += 1; } });
    // A Play waits two seconds at most for the way out before it.
    for (let i = 1; i <= 3; i += 1) { await page(presses('play', {})); for (let left = 20; plays < i && left; left -= 1) await new Promise((resolve) => { setTimeout(resolve, 100); }); assert.equal(plays, i); }
    assert.deepEqual(structuredClone(await page(says())).faults, []);
  }
});

test('only what a schema permits goes where nothing was typed, and a default of the whole one counts', () => {
  const manifest = { schema: { type: 'object', default: { name: 'Maya' }, properties: { name: { type: 'string' }, role: { type: 'string', default: 'Host' }, code: { type: 'string', minLength: 3 }, day: { type: 'string', format: 'date' }, rows: { type: 'array', minItems: 1 }, note: { type: 'string' }, constructor: { type: 'string', pattern: '^x' } } } };
  const about = ografControls(manifest);
  assert.deepEqual(about.fields.map(({ key, value }) => [key, value]), [['name', 'Maya'], ['role', 'Host'], ['code', ''], ['day', ''], ['note', ''], ['constructor', '']]);
  assert.deepEqual(valuesFor({ format: 'ograf', manifest }, about, { code: 'abc' }), { name: 'Maya', role: 'Host', code: 'abc', note: '' });
});

test('an OGraf graphic gets a player around it, and keeps its own files', async () => {
  put('ograf/g.ograf.json', JSON.stringify({ name: 'G', main: './lib/graphic.mjs', renderRequirements: [{ resolution: { width: { ideal: 1080 }, height: { exact: 1920 } } }] }));
  put('ograf/lib/graphic.mjs', 'export default 1');
  const note = { format: 'ograf', at: 'g.ograf.json', title: 'Mine' };
  const about = await aboutTemplate(path.join(root, 'ograf'), note);
  assert.deepEqual([about.title, about.width, about.height], ['Mine', 1080, 1920]);
  const one = await serveTemplate({ dir: path.join(root, 'ograf'), note, embedIn: 'noacg-creator://app', onChange: () => {} });
  const served = await (await fetch(`${one.origin}${one.page}`)).text();
  assert.equal(served.includes(`"main":"${one.origin}/lib/graphic.mjs","width":1080,"height":1920`), true);
  assert.equal((await fetch(`${one.origin}/lib/graphic.mjs`)).headers.get('content-type'), 'text/javascript; charset=utf-8');
  await one.close();
  put('ograf/g.ograf.json', '{');
  await assert.rejects(aboutTemplate(path.join(root, 'ograf'), note), /manifest cannot be read/);
  assert.equal(addressOf('a/#1 ?.html'), '/a/%231%20%3F.html');
});

test('a graphic is named before the first request to it goes out, and nothing else on this computer is', async () => {
  const rules = [];
  let ask; let ready; let answer;
  let graphics = ['http://127.0.0.1:1'];
  only({ setProxy: ({ proxyBypassRules }) => { rules.push(proxyBypassRules); return new Promise((done) => { ready = done; }); }, webRequest: { onHeadersReceived: (_which, hear) => hear({ responseHeaders: { a: ['b'], 'content-security-policy': ['held'] } }, (said) => { answer = said.responseHeaders; }), onBeforeRequest: (hear) => { ask = hear; } } }, () => graphics);
  assert.deepEqual(rules, ['<-loopback>']);
  const { 'Content-Security-Policy': [held, sandbox, ...more], ...others } = answer;
  assert.deepEqual(others, { a: ['b'], 'Origin-Agent-Cluster': ['?1'], 'Connection-Allowlist': ['(response-origin);webrtc=block'] });
  assert.deepEqual([held, more], ['held', []], 'the policy of the page stays');
  assert.match(sandbox, /^sandbox .*allow-scripts/);
  assert.doesNotMatch(sandbox, /allow-modals/);
  const answers = [];
  const load = (url) => ask({ url, resourceType: 'subFrame', frame: { url: '', parent: { url: 'noacg-creator://app/index.html', parent: null } } }, ({ cancel }) => answers.push(cancel));
  load('noacg-creator://app/style.css');
  load('http://127.0.0.1:3/');
  assert.deepEqual([answers, rules.length], [[false, true], 1]);
  load('http://127.0.0.1:1/');
  load('http://127.0.0.1:1/a.js');
  await new Promise((done) => { setImmediate(done); });
  assert.deepEqual([answers.length, rules.slice(1)], [2, ['<-loopback>;127.0.0.1:1']]);
  ready();
  await new Promise((done) => { setImmediate(done); });
  assert.deepEqual(answers.slice(2), [false, false]);
  graphics = [...graphics, 'http://127.0.0.1:2'];
  load('http://127.0.0.1:2/');
  assert.deepEqual(rules.slice(2), ['<-loopback>;127.0.0.1:1;127.0.0.1:2']);
});

// ── Pages for CasparCG, or for any browser ──

/** What the page of a template answers when it is listened to. */
const said = (more) => ({ has: { update: true, play: true, next: false, stop: true }, others: [], examples: '{}', sure: [], seen: [], read: [], ...more });
const one = (name, start = null) => ({ name, start });

test('a page is listened to as often as it takes, and the form that showed something wins', async () => {
  const asked = [];
  const listened = async (answers) => { asked.length = 0; const about = await hear(async (form, guess, past) => { asked.push(`${form}${guess ? ' more' : ''}`); return answers[`${asked.at(-1)}${past ? ' past' : ''}`] ?? null; }, fits); return about && [about.form, about.fields?.map(({ name }) => name), about.lists]; };
  assert.deepEqual([await listened({ json: said({ seen: [one('f0')], read: [one('f0'), one('late')], sure: [one('f1')] }) }), asked], [['json', ['f1', 'f0', 'f0', 'late'], false], ['json']]);
  assert.deepEqual([await listened({ json: said({ more: true, lists: true, seen: [one('f0')] }), 'json more': said({ seen: [one('f3')] }) }), asked], [['json', ['f0', 'f3'], true], ['json', 'json more']]);
  // This one reads a name in both, and shows it in one.
  assert.deepEqual(await listened({ json: said({ read: [one('f0')] }), xml: said({ seen: [one('f0')], lists: true }) }), ['xml', ['f0'], false]);
  assert.deepEqual(await listened({ json: said({ read: [one('f0')], xml: true }), xml: said() }), ['json', ['f0'], false]);
  assert.deepEqual(await listened({ json: said({ xml: true }) }), ['xml', [], false], 'it does not answer the second time');
  assert.deepEqual([await listened({ json: { has: {}, said: '{}' } }), asked], [[undefined, undefined, false], ['json']]);
  // What it says of itself cannot be used, so it is listened to after all.
  for (const wrong of ['{"properties":{"a":{"type":"string","default":{"toString":1}}}}', `{"properties":{"a":${'{"properties":{"a":'.repeat(20_000)}1${'}}'.repeat(20_000)}}}`]) assert.deepEqual([await listened({ json: { has: {}, said: wrong }, 'json past': said({ broken: true, seen: [one('f0')] }) }), asked], [['json', ['f0'], false], ['json', 'json']]);
  assert.deepEqual([await listened({}), asked], [null, ['json']]);
  // It can answer anything.
  assert.deepEqual(await listened({ json: { has: { update: true }, sure: 'x', seen: 7, read: { length: 9 } }, xml: 3 }), ['json', [], false]);
});

test('what a page answers is a stranger’s, and only what fits is shown', () => {
  const about = pageControls({ ...said(), has: { update: true, stop: 'yes', next: true }, form: 'xml', examples: '{"f2":"x","rows":[1]}', others: ['blink', 7, '<b>'], fields: [one('f10', 'A'), one('f2', 'One\r\nTwo'), one('f2'), one('__proto__', 'x'), one('constructor', 'x'), one('a\nb', 'x'), one('x'.repeat(201)), one('', 'x'), null, { name: 7 }] }, ['f3', 'toString']);
  assert.deepEqual(about.fields.map(({ key, type, value, unknown, added }) => [key, type, value, unknown, added]), [['f2', 'lines', 'One\nTwo', undefined, undefined], ['f10', 'text', 'A', undefined, undefined], ['f3', 'text', '', true, true]]);
  assert.deepEqual([about.has, about.steps, about.others, about.more, about.form], [{ update: true, stop: false, broken: false }, -1, ["blink", "<b>"], 1, "xml"]);
  assert.equal(pageControls({ ...said(), fields: Array.from({ length: 5000 }, (_, i) => one(`n${i}`)) }).fields.length, 200);
  for (const wrong of [null, 'x', 7, [], { has: 3, fields: {} }]) assert.deepEqual(pageControls(wrong).fields, []);
  assert.match(pageControls(null).wrong, /stopped answering/);
  const named = pageControls({ said: `{"properties":{"__proto__":{"type":"string"},"constructor":{"type":"string"},"a\\nb":{"type":"string"},"${'x'.repeat(201)}":{"type":"string"},"f0":{"type":"string"}}}` });
  assert.deepEqual([named.fields.map(({ key }) => key), named.more], [['f0'], 4]);
  assert.deepEqual(['f0', 'Nimi ä', '', ' f', 'a\tb', 'hasOwnProperty', null].map(mayName), [true, true, false, false, false, false, false]);
});

test('a page gets nothing before the person typed, and then what it needs', () => {
  const values = (more, typed, added) => valuesFor({ format: 'html' }, pageControls({ ...said(), form: 'json', fields: [one('f0', 'A'), one('f1', 'B'), one('late')], ...more }, added), typed);
  assert.equal(values({}, {}), null);
  assert.deepEqual(values({}, { f0: 'x <&' }), { form: 'json', values: { f0: 'x <&', f1: 'B' } }, 'the one whose text nobody knows stays away');
  // One that goes through all that it gets can do without a text that would lose its line breaks, and only without that.
  assert.deepEqual(values({ lists: true, fields: [one('f0', 'A'), one('f1', 'B'), { ...one('f2', 'C\nD'), styled: true }] }, { f0: '' }), { form: 'json', values: { f0: '', f1: 'B' } });
  assert.deepEqual(values({ examples: '{"f0":"A","logo":true}', fields: [one('f0', 'A'), one('logo', 'true')] }, { logo: false }).values, { f0: 'A', logo: false });
  assert.deepEqual(values({}, { mine: 'x' }, ['mine']).values, { f0: 'A', f1: 'B', mine: 'x' });
  // Its own examples go with every Play, lists too, as far as the form has a place for them.
  const examples = '{"f0":{"text":"A"},"rows":[1]}';
  assert.deepEqual(values({ examples }, {}), { form: 'json', values: { f0: { text: 'A' }, rows: [1] } });
  assert.deepEqual(values({ examples, form: 'xml' }, {}), { form: 'xml', values: { f0: 'A' } });
  // They show how the page wants a value.
  assert.deepEqual(values({ examples: '{"f0":{"text":"A","kind":1},"f1":3,"late":4}' }, { f0: 'B', f1: '5', late: 'x' }).values, { f0: { text: 'B', kind: 1 }, f1: 5, late: 'x' });
  const schema = { gddPlayoutOptions: { client: { dataformat: 'casparcg-xml' } }, properties: { name: { type: 'string', default: 'A' }, n: { type: 'integer', maximum: 9 }, rows: { type: 'array', default: [1] }, side: { type: 'string', enum: ['l', 'r'] } } };
  const about = { said: JSON.stringify(schema) };
  assert.deepEqual(values(about, { n: '12', side: 'r', f0: 'no' }), { form: 'xml', values: { name: 'A', n: 9, side: 'r' } });
  assert.deepEqual(values({ said: JSON.stringify({ ...schema, gddPlayoutOptions: undefined }) }, {}), { form: 'json', values: { name: 'A', n: 0, rows: [1], side: 'l' } });
});

/** A page with only what the stand-in for the server needs of a browser. */
function served(code) {
  const window = { calls: [], setTimeout, addEventListener() {}, location: { reload: () => window.calls.push(['reload']) } };
  window.window = window;
  const context = vm.createContext(window);
  const run = (script) => vm.runInContext(script, context);
  run(`(${pageServer})()`);
  run(code);
  return { run, calls: window.calls };
}

test('a page is called as CasparCG calls it, whatever its functions are', async () => {
  for (const code of [HEARS, 'const update = (data) => calls.push(["update", data]); let play = () => { calls.push(["play"]); }; const next = () => { calls.push(["next"]); }, stop = () => { calls.push(["stop"]); };',
    'const it = { go(name, ...all) { calls.push([name, ...all]); } }; for (const name of ["update", "play", "next", "stop"]) window[name] = it.go.bind(it, name);']) {
    const { run, calls } = served(code);
    const json = { form: 'json', values: { f0: 'A "b" <c>\n\u2028' } };
    assert.equal(await run(presses('play', json)), true);
    await run(presses('update', { form: 'xml', values: { 'a"b': '<A> & "B"\nC' } }));
    for (const what of ['next', 'stop', 'update']) await run(presses(what, null));
    assert.equal(await run(presses('play', null)), false, 'the page loads for each new Play');
    assert.deepEqual(JSON.parse(JSON.stringify(calls)), [['update', JSON.stringify(json.values)], ['play'], ['update', '<templateData><componentData id="a&quot;b"><data id="text" value="&lt;A&gt; &amp; &quot;B&quot;&#10;C"/></componentData></templateData>'], ['next'], ['stop'], ['reload']]);
  }
  // A fault in one does not keep the next from it, and is told.
  const faulty = served('function update() { throw new Error("no such element"); } function play() { calls.push("play"); }');
  await faulty.run(presses('play', { form: 'json', values: { f0: 'x' } }));
  assert.match(faulty.run('creatorTemplate.said().faults.join()'), /no such element/);
  assert.deepEqual(faulty.calls, ['play']);
  // One without any of them plays by itself.
  const { run, calls } = served('function stop() { /* nothing */ }');
  assert.deepEqual([await run(presses('play', null)), calls.length, await run('window.caspar === window.casparcg')], [true, 0, true]);
});

test('a page that was busy for once while Creator listened gets its fields and plays, and only once', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const graphic = { name: 'a', origin: 'http://a', address: 'http://a/a.html', changes: 0, elsewhere: { format: 'html', came: 'a.zip', out: [] }, missing: () => [] };
  const silent = new Promise(() => {});
  // The window that listens cannot be made, it answers too late, or the page on the picture does.
  for (const late of ['window', 'ear', 'picture']) {
    const { run, calls } = served('function update() { calls.push("no"); } function play() { calls.push("in"); }');
    let [left, listened] = [1, 0];
    const busy = (where) => late === where && (left -= 1) === 0;
    const ear = async () => {
      if (busy('window')) throw new Error('No window');
      return { isDestroyed: () => false, destroy() {}, loadURL: async () => {}, webContents: { forcefullyCrashRenderer() {}, executeJavaScript: async (script) => { if (script === '1') return 1; listened += 1; return busy('ear') ? silent : said({ seen: [one('f0', 'Lee')] }); } } };
    };
    const frame = { executeJavaScript: async (script) => (/^globalThis\.creatorBegun === \d+$/.test(script) && busy('picture') ? silent : structuredClone(await run(/readyState/.test(script) ? /creatorBegun = \d+/.exec(script)[0] : script))) };
    const templates = new Templates({ frame: () => frame, window() {}, ear, folder: '', onChange() {} });
    templates.follow([graphic]);
    let done = false;
    void templates.loaded(graphic).then(() => { done = true; });
    for (let i = 0; i < 100 && !done; i += 1) { t.mock.timers.tick(500); await new Promise((resolve) => { setImmediate(resolve); }); }
    const { fields, wrong } = templates.of(graphic).controls;
    assert.deepEqual([fields.map(({ title, value }) => [title, value]), wrong, listened], [[['f0', 'Lee']], undefined, late === 'ear' ? 2 : 1], late);
    assert.deepEqual([...calls], ['in'], late);
  }
});

test('a page in older letters is read as they are, and who listens to it leaves no word of what is missing', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'creator-page-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const put = (name, words) => fs.writeFileSync(path.join(root, name), Buffer.from(words, 'latin1'));
  put('a.html', '<html><head><meta charset="iso-8859-1"></head><body>Päivä</body></html>');
  put('a.js', 'window.top.name = "Jää"');
  put('a.css', 'b::after { content: "é" }');
  const page = await serveTemplate({ dir: root, note: { format: 'html', at: 'a.html' }, embedIn: 'noacg-creator://app', onChange: () => {} });
  t.after(() => page.close());
  const get = async (address, headers) => { const answer = await fetch(`${page.origin}${address}`, { headers }); return `${answer.headers.get('content-type')} ${await answer.text()}`; };
  assert.match(await get(page.page), /^text\/html; charset=utf-8 <html><head><script>[^]*casparcg[^]*Päivä/);
  assert.equal(await get('/a.js'), 'text/javascript; charset=utf-8 window.top.name = "Jää"', 'and nothing in it is changed');
  assert.equal(await get('/a.css'), 'text/css; charset=utf-8 b::after { content: "é" }');
  await get('/logo.png');
  for (const address of ['/904110007', page.page]) await get(address, { [LISTENS]: '1' });
  assert.deepEqual(page.missing(), ['/logo.png']);
});

// Counted where the system lists the open files of a program. Windows lets nobody replace an open file.
test('a page that goes away in the middle leaves no file open', { skip: process.platform !== 'linux' }, async (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'creator-page-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, 'a.html'), '<html></html>');
  const film = path.join(root, 'film.mp4');
  fs.writeFileSync(film, Buffer.alloc(4_000_000));
  const page = await serveTemplate({ dir: root, note: { format: 'html', at: 'a.html' }, embedIn: 'noacg-creator://app', onChange: () => {} });
  t.after(() => page.close());
  const held = () => fs.readdirSync('/proc/self/fd').filter((one) => { try { return fs.readlinkSync(`/proc/self/fd/${one}`) === film; } catch { return false; } }).length;
  // Gone at any moment: before the answer, or while it comes.
  for (let i = 0; i < 60; i += 1) {
    await new Promise((resolve) => {
      const asked = http.get(`${page.origin}/film.mp4`, { agent: false }, (answer) => { answer.on('error', () => {}); if (i % 2) asked.destroy(); });
      asked.on('error', () => {}).on('close', resolve).on('socket', (socket) => { if (i % 2 === 0) socket.once('connect', () => setTimeout(() => asked.destroy(), i % 5)); });
    });
  }
  for (const end = Date.now() + 5000; held() && Date.now() < end;) await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(held(), 0);
});

test('a small picture plays its graphic with the typed words, also when the graphic does not take them', () => {
  const run = (update, values) => {
    const told = [];
    vm.runInNewContext(firstPlay(values), { window: {}, setTimeout: (then) => then(), update: (text) => { told.push(text); update(); }, play: () => told.push('play') });
    return told;
  };
  assert.deepEqual(run(() => {}, { name: 'Mira' }), ['{"name":"Mira"}', 'play']);
  assert.deepEqual(run(() => { throw new Error('no'); }, { name: 'Mira' }), ['{"name":"Mira"}', 'play']);
  assert.deepEqual(run(() => {}), ['play']);
});
