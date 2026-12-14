// guards: src/model/fieldWriterUpgrade.ts, src/model/graphicSourceContract.ts, src/blocks/animMigration.ts, src/render/composeRenderDocument.ts, src/templates/blank.ts, src/ai/presets.ts, src/export/registry.ts, src/export/selfContained.ts, src/export/targets/spxStarter.ts, src/export/targets/htmlOverlay.ts, src/export/targets/casparcg.ts, cli/skill/noacg-graphic/references/contract.md, cli/plugin/skills/noacg-graphic/references/contract.md, e2e/fixtures/field-writer-pre-bh.js, e2e/fixtures/scorebug-before-3196.json, e2e/fixtures/agent-made/vote-show.noacgpack.json, scripts/fixtures/show-saved-before-c1a.json
//
// A GRAPHIC SAVED BEFORE THE PICTURE GUARD GOES ON AIR WITH THE GUARDED WRITER (issue #3285).
// A graphic's code is stored in the graphic, so one saved before the guard keeps an unguarded
// setFieldValue, or an update() that writes fields with innerHTML. upgradeFieldWriter swaps the
// exact old texts for the current writer wherever a graphic is composed, saved or exported
// (prepareOutRuntime). These tests take real saved graphics from the fixtures, run the writer
// they end up with against a hostile value, export them through three targets, and hold a graphic
// someone edited and a graphic already on the guard unchanged. Every catalog design made today
// is held unchanged by scripts/field-writer-catalog.test.mjs.

import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { rolldown } from 'rolldown';
import { rawSuffix } from './rolldown-raw.mjs';
import { loadWizardModule } from './wizard-load.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const load = (entry) => loadWizardModule(path.join(root, entry));
const { upgradeFieldWriter } = await load('src/model/fieldWriterUpgrade.ts');
const { setFieldValueJs, fieldWriterJs, pictureAddressJs, runtimeJs } = await load('src/model/graphicSourceContract.ts');
const { prepareOutRuntime } = await load('src/blocks/animMigration.ts');
const { createBlankTemplate } = await load('src/templates/blank.ts');
const { blankTemplate } = await load('src/ai/presets.ts');

const fixture = (file) => JSON.parse(readFileSync(path.join(root, file), 'utf8'));
/** Every saved template ({html, css, js}) anywhere inside a fixture. */
function templatesIn(value, out = []) {
  if (!value || typeof value !== 'object') return out;
  if (typeof value.js === 'string' && typeof value.html === 'string') out.push(value);
  for (const v of Object.values(value)) templatesIn(v, out);
  return out;
}

const HOSTILE_URL = 'javascript:alert(1)';
const MARKUP = '<img src=x onerror="alert(1)">';
const OLD_IMG_LINE = 'if (value) { el.src = value;';
const OLD_HTML_LINE = 'el.innerHTML = fields[key];';
const writers = (js) => js.split('function setFieldValue(').length - 1;
const guards = (js) => js.split('function pictureAddress(').length - 1;

/** Just enough of an element for the writers. */
function fakeElement(tagName) {
  const attributes = new Map();
  const el = {
    tagName, style: {}, textContent: '',
    parentNode: { classList: { toggle() {} } },
    hasAttribute: (n) => attributes.has(n),
    getAttribute: (n) => (attributes.has(n) ? attributes.get(n) : null),
    setAttribute: (n, v) => attributes.set(n, String(v)),
    removeAttribute: (n) => attributes.delete(n),
    get src() { return attributes.get('src') ?? ''; },
    set src(v) { attributes.set('src', String(v)); },
    get innerHTML() { return el._html ?? ''; },
    set innerHTML(v) { el._html = String(v); },
  };
  return el;
}

/** Run a graphic's update() with a document holding `elements`; everything else is a stub. */
function runUpdate(js, elements, data) {
  const document = { getElementById: (id) => elements[id] ?? null, addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], fonts: { ready: Promise.resolve() } };
  const timeline = new Proxy(function () {}, { get: () => timeline, apply: () => timeline });
  const update = new Function('document', 'gsap', 'window', `${js}\nreturn update;`)(document, timeline, {});
  update(JSON.stringify(data));
}

/** The writer a graphic ends up with refuses a script URL and writes markup as text. */
function assertGuarded(js, label) {
  assert.equal(guards(js), 1, `${label}: the picture guard ships once`);
  const { setFieldValue } = new Function(`${js.slice(js.indexOf(pictureAddressJs), js.indexOf(fieldWriterJs) + fieldWriterJs.length)}\nreturn { setFieldValue };`)();
  const img = fakeElement('IMG');
  setFieldValue(img, HOSTILE_URL);
  assert.equal(img.src, '', `${label}: a script URL never reaches an <img src>`);
  setFieldValue(img, 'images/logo.png');
  assert.equal(img.src, 'images/logo.png', `${label}: a picture path still shows`);
  const text = fakeElement('DIV');
  setFieldValue(text, MARKUP);
  assert.equal(text.innerHTML, '', `${label}: markup never reaches innerHTML`);
  assert.equal(text.textContent, MARKUP);
}

// Real saved graphics, one per old form: generated runtimes (with and without SVG picture
// slots), a show and an agent-written pack, the legacy blank starter, an agent's contract copy.
const SAVED = templatesIn(fixture('scripts/fixtures/show-saved-before-c1a.json'));
const PACK = templatesIn(fixture('e2e/fixtures/agent-made/vote-show.noacgpack.json'));
const SCOREBUG = templatesIn(fixture('e2e/fixtures/scorebug-before-3196.json'))[0];
/** The writer from August to December 2026, as recorded before the guard. */
const RECORDED_WRITER = readFileSync(path.join(root, 'e2e/fixtures/field-writer-pre-bh.js'), 'utf8').replace(/\r\n/g, '\n').trimEnd();
/** A runtime from July to August 2026: the writer before SVG picture slots. */
const BEFORE_SVG_SLOTS = runtimeJs('Lower third', '').replace(setFieldValueJs, `// Write one field value into its element. Text fields get plain
// text (operator input never runs as HTML); an <img id="fN"> gets the value as its image path.
function setFieldValue(el, value) {
  if (el.tagName === 'IMG') {
    if (value) { el.src = value; el.style.display = ''; }
    else { el.removeAttribute('src'); el.style.display = 'none'; }  // empty = show the design's placeholder
    // The img's parent gets .has-image so the CSS can hide a placeholder mark, resize, etc.
    if (el.parentNode && el.parentNode.classList) el.parentNode.classList.toggle('has-image', !!value);
  } else {
    el.textContent = value;
  }
}`);
/** A runtime generated before July 2026: no writer, innerHTML in update(). */
const BEFORE_WRITER = runtimeJs('Lower third', '').replace(`${setFieldValueJs}\n\n`, '').replace('if (el) setFieldValue(el, fields[key]);', `if (el) ${OLD_HTML_LINE}`);
/** What an agent wrote from the contract's example before it showed the guard. */
const CONTRACT_COPY = `function setFieldValue(el, value) {
  if (el.tagName === 'IMG') { el.src = value || ''; el.style.display = value ? '' : 'none'; return; }
  el.textContent = value == null ? '' : String(value);
}
function update(data) {
  var fields = (typeof data === 'string') ? JSON.parse(data) : data;
  for (var key in fields) { var el = document.getElementById(key); if (el) setFieldValue(el, fields[key]); }
}`;

test('the fixtures hold each old writer form', () => {
  assert.ok(SCOREBUG.js.includes("el.setAttribute('href', value || el.getAttribute('data-orig-href'));"));
  assert.ok(SAVED.length > 1 && PACK.length > 1);
  for (const t of [...SAVED, ...PACK, SCOREBUG]) assert.ok(t.js.includes(OLD_IMG_LINE));
  assert.ok(createBlankTemplate().js.includes(OLD_HTML_LINE), 'the legacy blank factory still writes innerHTML');
});

test('a generated runtime saved before the guard comes out exactly as the runtime is made today', () => {
  assert.equal(upgradeFieldWriter(BEFORE_SVG_SLOTS), runtimeJs('Lower third', ''));
  assert.ok(SCOREBUG.js.includes(RECORDED_WRITER), 'the saved scorebug carries the recorded writer');
  const withSlots = runtimeJs('Lower third', '').replace(setFieldValueJs, RECORDED_WRITER);
  assert.ok(withSlots.includes(OLD_IMG_LINE));
  assert.equal(upgradeFieldWriter(withSlots), runtimeJs('Lower third', ''));
});

test('every saved graphic in the fixtures gets the guarded writer and keeps the rest of its code', () => {
  for (const [i, t] of [...SAVED, ...PACK, SCOREBUG].entries()) {
    const up = upgradeFieldWriter(t.js);
    assert.ok(!up.includes(OLD_IMG_LINE), `graphic ${i} still has the old writer`);
    assert.equal(writers(up), writers(t.js), `graphic ${i} keeps its one writer`);
    assertGuarded(up, `graphic ${i}`);
    // Nothing outside the writer moved: taking the new writer back out gives the old code.
    assert.equal(up.replace(`${pictureAddressJs}\n\n`, '').replace(fieldWriterJs, ''), t.js.replace(/\/\/ Write one field value[\s\S]*?\n {4}el\.textContent = value;\n {2}\}\n\}/, ''));
  }
});

test('a blank graphic and a runtime that wrote innerHTML now write fields as text', () => {
  for (const [label, js] of [['the legacy blank', createBlankTemplate().js], ['a pre-July runtime', BEFORE_WRITER]]) {
    const up = upgradeFieldWriter(js);
    assert.ok(!up.includes(OLD_HTML_LINE), label);
    assert.equal(writers(up), 1, `${label}: one writer`);
    assertGuarded(up, label);
    const div = fakeElement('DIV'), img = fakeElement('IMG');
    runUpdate(up, { f0: div, f1: img }, { f0: MARKUP, f1: HOSTILE_URL });
    assert.equal(div.innerHTML, '', `${label}: update() writes no markup`);
    assert.equal(div.textContent, MARKUP);
    assert.equal(img.src, '');
  }
});

test('an agent graphic copied from the old contract example gets the guarded writer', () => {
  const up = upgradeFieldWriter(CONTRACT_COPY);
  assert.ok(!up.includes("el.src = value || ''"));
  assertGuarded(up, 'contract copy');
  const img = fakeElement('IMG');
  runUpdate(up, { f0: img }, { f0: HOSTILE_URL });
  assert.equal(img.src, '');
});

test('the upgrade is idempotent and leaves current and hand-edited code exactly as it is', () => {
  for (const js of [BEFORE_SVG_SLOTS, BEFORE_WRITER, CONTRACT_COPY, createBlankTemplate().js, SCOREBUG.js]) {
    const once = upgradeFieldWriter(js);
    assert.equal(upgradeFieldWriter(once), once);
  }
  for (const js of [runtimeJs('Lower third', ''), runtimeJs('Staged', '', true), setFieldValueJs, blankTemplate().js]) {
    assert.equal(upgradeFieldWriter(js), js);
  }
  // One character off the old texts: the author changed it, so it stays theirs.
  const edited = [
    BEFORE_SVG_SLOTS.replace('if (value) { el.src = value;', 'if (value) { el.src = value ;'),
    createBlankTemplate().js.replace(OLD_HTML_LINE, 'el.innerHTML = fields[key] ;'),
    CONTRACT_COPY.replace("el.src = value || '';", "el.src = value || '#';"),
  ];
  for (const js of edited) assert.equal(upgradeFieldWriter(js), js);
});

test('code with its own writer or guard is left alone, so the swap cannot break it', () => {
  const own = [
    // A second declaration beside a const would be a syntax error that kills the graphic.
    `const pictureAddress = (v) => v;\n${BEFORE_SVG_SLOTS}`,
    `let setFieldValue;\n${CONTRACT_COPY}`,
    // The swapped loop would call this author's writer with arguments it was not written for.
    `function setFieldValue(id, value) { document.getElementById(id).innerHTML = value; }\n${createBlankTemplate().js}`,
    `var pictureAddress = function (v) { return v; };\n${createBlankTemplate().js}`,
  ];
  for (const js of own) assert.equal(upgradeFieldWriter(js), js);
  // An old text inside a statement or a scope the author wrote around it is theirs too.
  const wrapped = [
    createBlankTemplate().js.replace('function update(data) {', 'window.update = function update(data) {'),
    `export ${CONTRACT_COPY}`,
    `(function () {\n  ${CONTRACT_COPY.replace(/\n/g, '\n  ')}\n})();`,
  ];
  for (const js of wrapped) assert.equal(upgradeFieldWriter(js), js);
});

test('the swapped blank keeps the comment above update() with update()', () => {
  const up = upgradeFieldWriter(createBlankTemplate().js);
  assert.match(up, /\/\/ Each value is written into the element whose id matches the field name \(f0 -> id="f0"\)\.\nfunction update\(data\) \{/);
  assert.ok(up.indexOf(pictureAddressJs) < up.indexOf('// update(data): SPX sends'));
});

test('a graphic saved with Windows line breaks gets the guarded writer too', () => {
  for (const js of [BEFORE_SVG_SLOTS, SCOREBUG.js, createBlankTemplate().js]) {
    const windows = js.replace(/\n/g, '\r\n');
    assert.equal(upgradeFieldWriter(windows), upgradeFieldWriter(js).replace(/\n/g, '\r\n'), 'only the writer changes');
  }
  const current = runtimeJs('Lower third', '').replace(/\n/g, '\r\n');
  assert.equal(upgradeFieldWriter(current), current, 'current code keeps its own line breaks');
});

test('preview, save and export prepare a saved graphic with the guarded writer', () => {
  const up = prepareOutRuntime(SCOREBUG.js);
  assert.ok(!up.includes(OLD_IMG_LINE));
  assertGuarded(up, 'prepareOutRuntime');
  assert.equal(prepareOutRuntime(up), up);
});

/** The export registry, bundled once for Node. */
async function loadRegistry() {
  const entry = path.join(root, 'src/export/registry.ts');
  const bundle = await rolldown({ input: [entry], platform: 'neutral', external: ['jszip', 'file-saver'], plugins: [rawSuffix], logLevel: 'silent' });
  const { output } = await bundle.generate({ format: 'esm', codeSplitting: true });
  await bundle.close();
  const dir = mkdtempSync(path.join(tmpdir(), 'field-writer-upgrade-'));
  for (const chunk of output) {
    const code = (chunk.code ?? '').replace(/import \{ saveAs \} from "file-saver";/, 'const saveAs = () => {};')
      .replaceAll('from "jszip"', `from ${JSON.stringify(import.meta.resolve('jszip'))}`);
    writeFileSync(path.join(dir, chunk.fileName), code);
  }
  try {
    return await import(path.join(dir, output.find((c) => c.isEntry).fileName));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const { EXPORT_TARGETS } = await loadRegistry();
// The single-file targets read the bundled fonts the app serves at /fonts.
const realFetch = globalThis.fetch;
test.after(() => { globalThis.fetch = realFetch; });
globalThis.fetch = async (url) => {
  const file = /^\/fonts\/([\w.-]+)$/.exec(String(url));
  if (!file) return realFetch(url);
  const bytes = readFileSync(path.join(root, 'public/fonts', file[1]));
  return { ok: true, status: 200, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) };
};
const scripts = async (zip) => (await Promise.all(Object.keys(zip.files).filter((p) => /\.(js|html|mjs)$/.test(p)).map((p) => zip.file(p).async('string')))).join('\n');
const blank = { ...createBlankTemplate(), name: 'Old blank' };
const saved = { ...SAVED.find((t) => t.name === 'Hairline') ?? SAVED[0] };

// OGraf builds its module with a DOM; it calls the same prepareOutRuntime as these three.
for (const id of ['spx', 'html-overlay', 'casparcg']) {
  test(`the ${id} export of a graphic saved before the guard ships the guarded writer`, async () => {
    const target = EXPORT_TARGETS.find((t) => t.id === id);
    assert.ok(target, `no ${id} target`);
    for (const template of [saved, blank]) {
      const shipped = await scripts(await target.build(template, {}));
      assert.ok(!shipped.includes(OLD_IMG_LINE), `${template.name}: the unguarded picture writer shipped`);
      assert.ok(!shipped.includes(OLD_HTML_LINE), `${template.name}: the innerHTML writer shipped`);
      assert.ok(shipped.includes(fieldWriterJs) && shipped.includes(pictureAddressJs), `${template.name}: the guarded writer shipped`);
    }
  });
}

test('the agent contract shows the guarded writer the product ships, in both copies', () => {
  for (const file of ['cli/skill/noacg-graphic/references/contract.md', 'cli/plugin/skills/noacg-graphic/references/contract.md']) {
    const contract = readFileSync(path.join(root, file), 'utf8');
    assert.ok(contract.includes(setFieldValueJs), `${file} carries the current setFieldValue and pictureAddress`);
    assert.ok(!contract.includes("el.src = value || ''"), `${file} still shows the unguarded writer`);
  }
});
