// guards: src/model/graphicSourceContract.ts, src/templates/picture.ts, src/templates/blank.ts, src/ai/presets.ts
//
// A field value is data. It can come from a feed or from another person, so it must never run
// as script or load as anything but a picture inside a graphic on air. Each test feeds a hostile
// value (markup, a javascript: URL) into one emitted writer and asserts it is not applied, then
// checks that a normal value still is. The writers are run as the exact text a template ships.

import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { rolldown } from 'rolldown';
import { rawSuffix } from './rolldown-raw.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
async function load(entry) {
  const bundle = await rolldown({ input: path.join(root, entry), platform: 'neutral', plugins: [rawSuffix], logLevel: 'silent' });
  const { output } = await bundle.generate({ format: 'esm', codeSplitting: false });
  await bundle.close();
  return import(`data:text/javascript;base64,${Buffer.from(output[0].code, 'utf8').toString('base64')}`);
}
const { pictureAddressJs, setFieldValueJs, runtimeJs } = await load('src/model/graphicSourceContract.ts');
const { createBlankTemplate } = await load('src/templates/blank.ts');
const { blankTemplate } = await load('src/ai/presets.ts');
const { createPictureTemplate } = await load('src/templates/picture.ts');

const HOSTILE_URLS = [
  'javascript:alert(1)',
  ' JavaScript:alert(1)',
  'java\tscript:alert(1)',
  'java\nscript:alert(1)',
  '\u0001javascript:alert(1)',
  'data:text/html,<script>alert(1)</script>',
  'vbscript:msgbox(1)',
];
const MARKUP = '<img src=x onerror="alert(1)">';

/** Just enough of an element for the writers: attributes, style, a parent's class list. */
function fakeElement(tagName, attrs = {}) {
  const attributes = new Map(Object.entries(attrs));
  const classes = new Set();
  const el = {
    tagName,
    style: {},
    textContent: '',
    parentNode: { classList: { toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) } },
    hasAttribute: (n) => attributes.has(n),
    getAttribute: (n) => (attributes.has(n) ? attributes.get(n) : null),
    setAttribute: (n, v) => attributes.set(n, String(v)),
    removeAttribute: (n) => attributes.delete(n),
    get src() { return attributes.get('src') ?? ''; },
    set src(v) { attributes.set('src', String(v)); },
    get innerHTML() { return el._html ?? ''; },
    set innerHTML(v) { el._html = String(v); },
    parentClasses: classes,
  };
  return el;
}

/** Run a script's text and hand back the named functions, with a document of the given elements. */
function run(js, names, elements = {}) {
  const document = { getElementById: (id) => elements[id] ?? null, addEventListener() {} };
  const gsap = { to() {}, fromTo() {}, set() {}, killTweensOf() {}, timeline: () => ({}) };
  return new Function('document', 'gsap', `${js}\nreturn { ${names.map((n) => `${n}: typeof ${n} === 'function' ? ${n} : undefined`).join(', ')} };`)(document, gsap);
}

const { setFieldValue } = run(setFieldValueJs, ['setFieldValue']);
const { pictureAddress } = run(pictureAddressJs, ['pictureAddress']);

test('pictureAddress keeps the addresses a picture needs and refuses every other scheme', () => {
  for (const ok of ['images/logo.png', 'logo.png', '../x.png', '//cdn.example/x.png', 'https://x/y.png',
    'HTTP://x/y.png', 'data:image/png;base64,AAAA', 'data:image/svg+xml,%3Csvg%3E', 'blob:https://x/1', 'file:///D:/logos/logo.png', 'images/a:b.png', 'Logo 2024: final.png']) {
    assert.equal(pictureAddress(ok), ok, ok);
  }
  for (const bad of HOSTILE_URLS) assert.equal(pictureAddress(bad), '', JSON.stringify(bad));
  assert.equal(pictureAddress(null), '');
  assert.equal(pictureAddress(undefined), '');
});

test('an <img> field refuses a script URL and shows the empty state instead', () => {
  for (const bad of HOSTILE_URLS) {
    const img = fakeElement('IMG', { src: 'images/old.png' });
    setFieldValue(img, bad);
    assert.equal(img.getAttribute('src'), null, `${JSON.stringify(bad)} must not become the src`);
    assert.equal(img.style.display, 'none');
    assert.equal(img.parentClasses.has('has-image'), false);
  }
  const img = fakeElement('IMG');
  setFieldValue(img, 'images/logo.png');
  assert.equal(img.src, 'images/logo.png');
  assert.equal(img.style.display, '');
  assert.equal(img.parentClasses.has('has-image'), true);
});

test('an SVG <image> slot refuses a script URL and keeps the drawn picture', () => {
  for (const bad of HOSTILE_URLS) {
    const image = fakeElement('image', { href: 'data:image/png;base64,DRAWN' });
    setFieldValue(image, bad);
    assert.equal(image.getAttribute('href'), 'data:image/png;base64,DRAWN', JSON.stringify(bad));
  }
  const image = fakeElement('image', { href: 'data:image/png;base64,DRAWN' });
  setFieldValue(image, 'images/swap.png');
  assert.equal(image.getAttribute('href'), 'images/swap.png');
  setFieldValue(image, '');
  assert.equal(image.getAttribute('href'), 'data:image/png;base64,DRAWN', 'empty restores the drawn picture');
});

test('an SVG <image> slot never writes a hostile remembered href back', () => {
  // The remembered href is DOM text: a tampered attribute must not be written back as a URL.
  const image = fakeElement('image', { href: 'images/a.png', 'data-orig-href': 'javascript:alert(1)' });
  setFieldValue(image, '');
  assert.equal(image.getAttribute('href'), '');
});

test('a text field writes markup as text, never as HTML', () => {
  const div = fakeElement('DIV');
  setFieldValue(div, MARKUP);
  assert.equal(div.textContent, MARKUP);
  assert.equal(div.innerHTML, '');
});

test('the generated runtime ships the guarded writer', () => {
  const js = runtimeJs('Probe', '');
  assert.ok(js.includes(pictureAddressJs) && js.includes(setFieldValueJs));
  const img = fakeElement('IMG');
  run(js, ['update'], { f0: img }).update({ f0: 'javascript:alert(1)' });
  assert.equal(img.getAttribute('src'), null);
});

test('the full-frame picture refuses a script URL and still shows a picture path', () => {
  const template = createPictureTemplate();
  const img = fakeElement('IMG');
  const { update } = run(template.js, ['update'], { f0: img });
  update({ f0: 'javascript:alert(1)' });
  assert.equal(img.getAttribute('src'), null);
  assert.equal(img.style.display, 'none');
  update(JSON.stringify({ f0: 'images/opening-slide.jpg' }));
  assert.equal(img.getAttribute('src'), 'images/opening-slide.jpg');
  assert.equal(img.style.display, 'block');
});

for (const [name, make] of [['the blank template', () => createBlankTemplate()], ['the AI blank template', () => blankTemplate()]]) {
  test(`${name} writes a field as text, never as HTML`, () => {
    const div = fakeElement('DIV');
    run(make().js, ['update'], { f0: div }).update(JSON.stringify({ f0: MARKUP }));
    assert.equal(div.innerHTML, '', 'markup must not reach innerHTML');
    assert.equal(div.textContent, MARKUP);
  });
}
