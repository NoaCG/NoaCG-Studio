// guards: src/export/spxText.ts, src/control/numberText.ts
//
// SPX HANDS EVERY VALUE OVER HTML-ESCAPED (issue #788, docs/SPX_ON_A_REAL_SERVER.md §11): its
// `cleanUpString` turns a line break into <br> and then & > < " ' \ into entities, and NoaCG
// templates write values as text, so the codes went on air. These run the text script the SPX
// package appends, in a context of its own, against a template's update() written the way the
// NoaCG contract writes it, and feed it values the way SPX delivers them.

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const { SPX_TEXT_JS, SPX_TYPED_JS, spxTextJs, spxTextScript, keepsNoFileWord, emptiableFields, numberFields, SPX_TEXT_SCRIPT_ID } = await import('../src/export/spxText.ts');
/** The source of NoaCG's animation code, which stands in the graphic between its two marks. */
const ANIM_SOURCE = readFileSync(new URL('../src/templates/shared/animRuntime.ts', import.meta.url), 'utf8').replace(/\/\* == [A-Z ]*ANIMATION/g, '');

/** SPX 1.4.1's cleanUpString (utils/spx_server_functions.js), verbatim, minus its log line. */
function cleanUpString(str) {
  let temp1 = str.replace(/\n/g, '<br>');
  let temp2 = temp1.replace(/\r/g, '');
  temp2 = temp2.replace(/&/g, '&amp;');
  temp2 = temp2.replace(/>/g, '&gt;');
  temp2 = temp2.replace(/</g, '&lt;');
  temp2 = temp2.replace(/"/g, '&quot;');
  temp2 = temp2.replace(/'/g, '&#039;');
  temp2 = temp2.replace(/\\/g, '&#92;');
  return temp2;
}

/** Each value as SPX hands it over. */
const escaped = (fields) => Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, cleanUpString(v)]));

/** A page with js/template.js loaded (the contract's setFieldValue and update), then, when asked,
 *  the SPX package's text script after it, as the package's HTML orders them. */
function page({ withScript = true, script = SPX_TEXT_JS, templateJs } = {}) {
  const elements = {};
  const el = (id, tagName = 'DIV') =>
    (elements[id] = {
      id, tagName, textContent: '', innerHTML: '', src: '', style: {}, attributes: {},
      setAttribute(name, value) { this.attributes[name] = String(value); },
      removeAttribute(name) { delete this.attributes[name]; },
    });
  const context = { document: { getElementById: (id) => elements[id] ?? null } };
  context.window = context;
  vm.createContext(context);
  vm.runInContext(
    templateJs ??
      `function setFieldValue(el, value) {
        if (el.tagName === 'IMG') { el.src = value || ''; return; }
        el.textContent = value == null ? '' : String(value);
      }
      function update(data) {
        var fields = (typeof data === 'string') ? JSON.parse(data) : data;
        for (var key in fields) { var el = document.getElementById(key); if (el) setFieldValue(el, fields[key]); }
      }`,
    context,
  );
  if (withScript) vm.runInContext(script, context);
  /** What SPX does on Play or Update: escape each value, send the fields as a JSON string. */
  const spxUpdate = (fields) => context.update(JSON.stringify(escaped(fields)));
  return { context, el, elements, spxUpdate };
}

test('a value SPX escaped goes on air as typed', () => {
  const { el, spxUpdate } = page();
  const name = el('f0');
  const items = el('f1');
  const path = el('f2');
  spxUpdate({ f0: "Anna O'Brien & Sons", f1: 'Line one\nLine two <b> "quoted" C:\\path', f2: 'C:\\images\\a&b.png' });
  assert.equal(name.textContent, "Anna O'Brien & Sons");
  assert.equal(items.textContent, 'Line one\nLine two <b> "quoted" C:\\path');
  assert.equal(path.textContent, 'C:\\images\\a&b.png');
});

test('the measured failure is what happens without the script', () => {
  // docs/SPX_ON_A_REAL_SERVER.md §11: Hairline aired `Anna O&#039;Brien &amp; Sons`.
  const { el, spxUpdate } = page({ withScript: false });
  const name = el('f0');
  spxUpdate({ f0: "Anna O'Brien & Sons" });
  assert.equal(name.textContent, 'Anna O&#039;Brien &amp; Sons');
});

test('a ticker\'s items arrive one per line, with no tag between them', () => {
  const { el, spxUpdate } = page();
  const items = el('f0');
  spxUpdate({ f0: 'First story\nSecond story\nThird story' });
  assert.deepEqual(items.textContent.split('\n'), ['First story', 'Second story', 'Third story']);
  assert.doesNotMatch(items.textContent, /br|&/);
});

test('SPX\'s escaping is undone exactly once', () => {
  // Text that itself looks like an entity is escaped again by SPX, so it comes back as typed.
  const { el, spxUpdate } = page();
  const f0 = el('f0');
  spxUpdate({ f0: 'AT&amp;T &lt;br&gt; &#039;' });
  assert.equal(f0.textContent, 'AT&amp;T &lt;br&gt; &#039;');
});

test('an image path is decoded like text, and a value that is not a string passes through', () => {
  const { el, context, spxUpdate } = page();
  const logo = el('f0', 'IMG');
  const score = el('f1');
  spxUpdate({ f0: 'images/rock&roll.png' });
  assert.equal(logo.src, 'images/rock&roll.png');
  context.update({ f1: 3 });
  assert.equal(score.textContent, '3');
});

test('a runtime that keeps its own copy of the payload gets the typed text too', () => {
  // The infographics keep each value in data-target for their count-up, which restores it on air.
  const templateJs = `function setFieldValue(el, value) { el.textContent = String(value); }
  function update(data) {
    var fields = (typeof data === 'string') ? JSON.parse(data) : data;
    for (var key in fields) {
      var el = document.getElementById(key);
      if (el) { setFieldValue(el, fields[key]); el.target = fields[key]; }
    }
  }`;
  const { el, spxUpdate } = page({ templateJs });
  const stat = el('f0');
  spxUpdate({ f0: "40% & rising, 5 o'clock" });
  assert.equal(stat.textContent, "40% & rising, 5 o'clock");
  assert.equal(stat.target, "40% & rising, 5 o'clock");
});

test('a payload that is not JSON reaches the template untouched', () => {
  const templateJs = `function setFieldValue() {} var seen; function update(data) { seen = data; }`;
  const { context } = page({ templateJs });
  context.update('<templateData/>');
  assert.equal(context.seen, '<templateData/>');
});

test('a template without the contract\'s text writer is left as it was', () => {
  // The blank starter and an imported SPX template set values as HTML, the way SPX expects:
  // SPX's entities and <br> render there, and decoding would turn text into markup.
  const templateJs = `function update(data) {
    var fields = (typeof data === 'string') ? JSON.parse(data) : data;
    for (var key in fields) { var el = document.getElementById(key); if (el) el.innerHTML = fields[key]; }
  }`;
  const { el, context, spxUpdate } = page({ templateJs });
  const f0 = el('f0');
  spxUpdate({ f0: '<img src=x onerror=alert(1)>' });
  assert.equal(f0.innerHTML, '&lt;img src=x onerror=alert(1)&gt;');
  assert.equal(context.setFieldValue, undefined);
});

/** The Picture graphic's update() as templates/picture.ts writes it, and as every Picture saved in
 *  a production carries it: the path goes into the src attribute, and there is no setFieldValue. */
const PICTURE_JS = `function update(data) {
  var fields = (typeof data === 'string') ? JSON.parse(data) : data;
  var img = document.getElementById('f0');
  if (!img) return;
  if (Object.prototype.hasOwnProperty.call(fields, 'f0')) {
    var src = fields.f0 ? String(fields.f0) : '';
    if (src) { img.setAttribute('src', src); img.style.display = 'block'; }
    else { img.removeAttribute('src'); img.style.display = 'none'; }
  }
}`;

test('a picture SPX picked by a name with & or \' gets its path as named', () => {
  // Issue #888: SPX hands the filelist value over as `images/Q&amp;A.jpg`, a file that is not
  // there, so the picture was blank on air.
  const { el, spxUpdate } = page({ script: spxTextJs(['f0']), templateJs: PICTURE_JS });
  const img = el('f0', 'IMG');
  spxUpdate({ f0: 'images/Q&A.jpg' });
  assert.equal(img.attributes.src, 'images/Q&A.jpg');
  spxUpdate({ f0: "./images/O'Brien.png" });
  assert.equal(img.attributes.src, "./images/O'Brien.png");
});

test('the measured Picture failure is what a script that knows no filelist field does', () => {
  const { el, spxUpdate } = page({ script: SPX_TEXT_JS, templateJs: PICTURE_JS });
  const img = el('f0', 'IMG');
  spxUpdate({ f0: 'images/Q&A.jpg' });
  assert.equal(img.attributes.src, 'images/Q&amp;A.jpg');
});

test('without the contract\'s writer only a filelist path is decoded, never text written as HTML', () => {
  const templateJs = `function update(data) {
    var fields = (typeof data === 'string') ? JSON.parse(data) : data;
    document.getElementById('f0').setAttribute('src', fields.f0);
    document.getElementById('f1').innerHTML = fields.f1;
  }`;
  const { el, spxUpdate } = page({ script: spxTextJs(['f0']), templateJs });
  const logo = el('f0', 'IMG');
  const caption = el('f1');
  spxUpdate({ f0: 'images/rock&roll.png', f1: '<b>bold</b>' });
  assert.equal(logo.attributes.src, 'images/rock&roll.png');
  assert.equal(caption.innerHTML, '&lt;b&gt;bold&lt;/b&gt;');
});

test('the package names the template\'s filelist fields to the script', () => {
  const fields = [
    { field: 'f0', ftype: 'filelist' },
    { field: 'f1', ftype: 'textfield' },
    { field: 'f2', ftype: 'filelist' },
  ];
  assert.match(spxTextScript({ fields, html: '', js: '' }), /var FILES = \["f0","f2"\];/);
  assert.match(spxTextScript({ fields: [], html: '', js: '' }), /var FILES = \[\];/);
  assert.match(spxTextJs(['</script>']), /var FILES = \["\\u003c\/script>"\];/);
});

test('the script tag carries the id the import door strips it by', () => {
  assert.equal(SPX_TEXT_SCRIPT_ID, 'noacg-spx-text');
  assert.match(spxTextScript({ fields: [], html: '', js: '' }), /^<script id="noacg-spx-text">\n[\s\S]*\n<\/script>$/);
  // ES5 for CasparCG 2.3.x's Chromium 71: no arrows, let/const, template strings or optional chaining.
  assert.doesNotMatch(spxTextJs(['f0']), /=>|\blet\b|\bconst\b|`|\?\./);
});

/** The rule as the OGraf wrapper runs it (issue #1047): spxTyped() on the data SPX 1.4 hands
 *  load() and updateAction(), already parsed. */
function spxTyped(fields, asText, files, keepsWord, emptiable, numbers) {
  const context = {};
  vm.createContext(context);
  vm.runInContext(SPX_TYPED_JS, context);
  return context.spxTyped(fields, asText, files, keepsWord, emptiable, numbers);
}

test('an OGraf payload SPX escaped comes back as typed, once only', () => {
  const typed = { f0: "Anna O'Brien & Sons <live> \"C:\\news\"\nline two", f1: 'AT&amp;T &lt;br&gt; &#039;', f2: './images/Q&A.png' };
  assert.deepEqual({ ...spxTyped(escaped(typed), true, ['f2']) }, typed);
});

// NO FILE (issue #4904): SPX's file list says `none` for its entry "-", and a CasparCG server that
// SPX drives gets the text `undefined` for a field nobody filled.

test('no file chosen in SPX is no picture, and the words stay words in a text field', () => {
  const { el, spxUpdate } = page({ script: spxTextJs(['f0']) });
  const logo = el('f0', 'IMG');
  const text = el('f1');
  for (const word of ['none', 'undefined']) {
    spxUpdate({ f0: './images/logo.png', f1: 'Ada' });
    assert.equal(logo.src, './images/logo.png');
    spxUpdate({ f0: word, f1: word });
    assert.equal(logo.src, '');
    assert.equal(text.textContent, word);
  }
});

test('a file that is named none is a file', () => {
  const { el, spxUpdate } = page({ script: spxTextJs(['f0']) });
  const logo = el('f0', 'IMG');
  spxUpdate({ f0: './images/none.png' });
  assert.equal(logo.src, './images/none.png');
});

/** The package's own script for a graphic with one file list field. */
const packaged = (templateJs, field) =>
  inTag(spxTextScript({ fields: [{ field, ftype: 'filelist' }], html: '', js: templateJs }));
const inTag = (tag) => tag.slice(tag.indexOf('>') + 1, tag.lastIndexOf('</script>'));

test('the Picture graphic, which has no setFieldValue, hides on no file', () => {
  const { el, spxUpdate } = page({ script: packaged(PICTURE_JS, 'f0'), templateJs: PICTURE_JS });
  const img = el('f0', 'IMG');
  spxUpdate({ f0: 'images/a.jpg' });
  spxUpdate({ f0: 'none' });
  assert.deepEqual([img.attributes.src, img.style.display], [undefined, 'none']);
});

test('NoaCG\'s own animation code in a graphic is not the graphic reading the word', () => {
  const region = `/* == ANIMATION == (edit between these markers) */\n${ANIM_SOURCE}\n/* == END ANIMATION == */`;
  assert.match(region, /[=!]= 'none'/);
  assert.equal(keepsNoFileWord({ html: '', js: `${PICTURE_JS}\n${region}` }), false);
  assert.equal(keepsNoFileWord({ html: '', js: `${region}\nif (v === 'none') hide();` }), true);
});

test('an imported SPX template still gets the word its own code compares with', () => {
  // SPX's INFO_LEFT.html (template pack 1.4.0) hides its icon on 'none' and loads anything else.
  const templateJs = `var icon; function update(data) { icon = JSON.parse(data).f1 == 'none' ? 'no icon' : 'load'; }`;
  const { context, spxUpdate } = page({ script: packaged(templateJs, 'f1'), templateJs });
  spxUpdate({ f1: 'none' });
  assert.equal(context.icon, 'no icon');
});

test('reading the word none is told from hiding an element', () => {
  const reads = (js) => keepsNoFileWord({ html: '', js });
  for (const js of [`if (e('f1').innerText=='none') {`, `v !== "none"`, `'none' === v`, `switch (v) { case 'none': }`, `['none', ''].includes(v)`, `v.indexOf('none')`, `fields['f1'] == 'none'`, `img.style.display === 'none' || v === 'none'`]) assert.equal(reads(js), true, js);
  for (const js of [`img.style.display = 'none';`, `getComputedStyle(img).display === 'none'`, `show ? 'block' : 'none'`, `{ display: 'none' }`,
    `'none' === img.style.display`, `cs['display'] == 'none'`, `getComputedStyle(img).getPropertyValue('display') !== 'none'`]) assert.equal(reads(js), false, js);
  assert.equal(keepsNoFileWord({ html: `<script>if (v == 'none') hide();</script>`, js: '' }), true);
});

test('the OGraf rule reads no file the same way', () => {
  const sent = { f0: 'none', f1: 'none' };
  assert.deepEqual({ ...spxTyped(sent, true, ['f1']) }, { f0: 'none', f1: '' });
  assert.deepEqual({ ...spxTyped(sent, false, ['f1'], false) }, { f0: 'none', f1: '' });
  assert.deepEqual({ ...spxTyped(sent, false, ['f1'], true) }, sent);
});

// AN EMPTIED FIELD (issue #4935): SPX leaves an empty value out of a rundown item's data, so the
// page kept its example text. The item's id, `epochID`, is what marks data from a rundown item.

const FIELDS = [
  { field: 'f0', ftype: 'textfield' }, { field: 'f1', ftype: 'textarea' }, { field: 'f2', ftype: 'number' }, { field: 'f3', ftype: 'filelist' },
  { field: 'f4', ftype: 'dropdown', items: [{ text: 'None', value: '' }, { text: 'One', value: '1' }] },
  { field: 'f5', ftype: 'dropdown', items: [{ text: 'One', value: '1' }] },
  { field: 'f6', ftype: 'color' }, { field: 'f7', ftype: 'checkbox' }, { field: 'f8', ftype: 'hidden' },
];
const EMPTIED = ['f0', 'f1', 'f2', 'f3', 'f4'];
const KEPT = ['f5', 'f6', 'f7', 'f8'];
/** The package's script over a page that shows an example in every field. `shown()` is what airs. */
function example(templateJs) {
  const p = page({ script: inTag(spxTextScript({ fields: FIELDS, html: '', js: '' })), templateJs });
  for (const { field } of FIELDS) p.el(field).textContent = 'example';
  return { ...p, shown: () => Object.fromEntries(FIELDS.map(({ field }) => [field, p.elements[field].textContent])) };
}
const all = (ids, value) => Object.fromEntries(ids.map((id) => [id, value]));

test('a field emptied in an SPX rundown item goes on air empty, one SPX cannot empty keeps its default', () => {
  assert.deepEqual(emptiableFields(FIELDS), EMPTIED);
  const web = example();
  web.spxUpdate({ epochID: '1798492449644' });
  assert.deepEqual(web.shown(), { ...all(EMPTIED, ''), ...all(KEPT, 'example') });
  // Through a CasparCG server that SPX drives, each arrives as the text `undefined`.
  const caspar = example();
  caspar.spxUpdate({ ...all(FIELDS.map((f) => f.field), 'undefined'), epochID: '1798492449644' });
  assert.deepEqual(caspar.shown(), { ...all(EMPTIED, ''), ...all(KEPT, 'example') });
});

test('a value SPX does send for a rundown item arrives as it was', () => {
  const { spxUpdate, shown } = example();
  const sent = { f0: ' ', f1: 'none', f2: '0', f3: './images/a.png', f4: '1', f5: '1', f6: '#fff', f7: '0', f8: 'x' };
  spxUpdate({ ...sent, epochID: '1' });
  assert.deepEqual(shown(), sent);
});

test('data that names no rundown item stays partial, and none at all leaves the example', () => {
  const { context, shown } = example();
  assert.deepEqual(shown(), all(FIELDS.map((f) => f.field), 'example'));
  for (const data of [{}, { f0: 'Ada' }, { f0: 'Ada', epochID: '' }]) context.update(JSON.stringify(data));
  context.update({ f0: 'Ada' });
  assert.deepEqual(shown(), { ...all(FIELDS.map((f) => f.field), 'example'), f0: 'Ada' });
});

test('an imported SPX template is not told about a field SPX left out', () => {
  const { context, spxUpdate } = example('var seen; function update(data) { seen = JSON.parse(data); }');
  spxUpdate({ f0: 'Ada', epochID: '1' });
  assert.deepEqual({ ...context.seen }, { f0: 'Ada', epochID: '1' });
});

test('the OGraf rule empties the fields its package names', () => {
  assert.deepEqual({ ...spxTyped({ f0: 'Ada', epochID: '1' }, true, [], false, ['f0', 'f1']) }, { f0: 'Ada', f1: '', epochID: '1' });
  assert.deepEqual({ ...spxTyped({ f0: 'Ada' }, true, [], false, ['f0', 'f1']) }, { f0: 'Ada' });
});

// A FIGURE (issue #4945): SPX gets a number field as a text field, and the script reads what was typed.

const SHARE = [{ field: 'f0', ftype: 'number', value: '1,204' }, { field: 'f1', ftype: 'textfield', value: '' }];
/** What is typed in SPX's text box, and what airs. */
const FIGURES = [
  ['52,3', '52.3'], ['52.3', '52.3'], ['71', '71'], ['0', '0'], ['-3,5', '-3.5'], ['12,5 %', '12.5'], ['1 234,5', '1234.5'], ['1 234', '1234'],
  ['1.234,5', '1234.5'], ['2,345,678', '2345678'], [' 4 ', '4'], [' ', ''],
  // Two readings, no figure, or more than one: as typed.
  ['1,234', '1,234'], ['DNF', 'DNF'], ['3,5 / 4,5', '3,5 / 4,5'], ['1,234 votes', '1,234 votes'], ['2,345,678 votes', '2,345,678 votes'], ['12:30', '12:30'],
  // One figure among other text: a graphic that calculates would read its comma as a thousand's mark.
  ['52,3 pts', '52.3 pts'], ['€52,3', '€52.3'], ['1 234,5 pts', '1234.5 pts'], ['52.3 pts', '52.3 pts'], ['52,3.', '52.3.'], ['52,3, up', '52.3, up'],
];
const FOREIGN = 'var seen; function update(data) { seen = JSON.parse(data); }';
/** The script of a package over a page of its own, as SPX plays an item on it. */
function played(fields, { values, templateJs, make = spxTextScript } = {}) {
  const p = page({ script: inTag(make({ fields, html: '', js: '' }, values)), templateJs });
  for (const { field } of fields) p.el(field).textContent = 'example';
  const air = (data) => { p.spxUpdate(data); return p.elements.f0.textContent; };
  return { ...p, air };
}

test('a figure typed in SPX airs as Studio reads it, and one with two readings as typed', () => {
  for (const [typed, aired] of FIGURES) assert.equal(played(SHARE).air({ f0: typed, epochID: '1' }), aired, typed);
  const text = played(SHARE);
  text.spxUpdate({ f1: '52,3', epochID: '1' });
  assert.equal(text.elements.f1.textContent, '52,3', 'a text field keeps its comma');
});

test('the graphic\'s example and the values of the production\'s cues air as they stand', () => {
  const values = [{ f0: '2,345,678' }, { f0: '48,1' }, {}];
  assert.deepEqual(numberFields(SHARE, values), { f0: ['1,204', '2,345,678', '48,1'] });
  assert.deepEqual(numberFields([{ field: 'f0', ftype: 'number', value: '7' }], [{ f0: '8.5' }]), { f0: [] });
  const { air } = played(SHARE, { values });
  for (const kept of ['1,204', '2,345,678', '48,1']) assert.equal(air({ f0: kept, epochID: '1' }), kept);
  assert.equal(air({ f0: '48,2', epochID: '1' }), '48.2');
});

test('SPX\'s Update, which names no item, reads figures on a page SPX has played on', () => {
  const { air, elements } = played(SHARE);
  // Another sender's data stays as sent until then.
  assert.equal(air({ f0: '52,3' }), '52,3');
  assert.equal(air({ f0: '52,3', epochID: '1' }), '52.3');
  assert.equal(air({ f0: '52,4' }), '52.4');
  air({ f1: 'only this' });
  assert.equal(elements.f0.textContent, '52.4', 'a field the update does not name keeps its value');
  assert.equal(air({ epochID: '1' }), '', 'an emptied number airs empty');
});

test('a template with its own writer gets the figure, and nothing else changes for it', () => {
  const { context, spxUpdate } = played(SHARE, { templateJs: FOREIGN });
  spxUpdate({ f0: '52,3', f1: 'A & B', epochID: '1' });
  assert.deepEqual({ ...context.seen }, { f0: '52.3', f1: 'A &amp; B', epochID: '1' });
  // Its example airs as it stands, however SPX escapes the text around the figure.
  const own = played([{ field: 'f0', ftype: 'number', value: '52,3 & up' }], { templateJs: FOREIGN });
  own.spxUpdate({ f0: '52,3 & up', epochID: '1' });
  assert.equal(own.context.seen.f0, '52,3 &amp; up');
  spxUpdate({ f1: 'A', epochID: '1' });
  assert.deepEqual({ ...context.seen }, { f1: 'A', epochID: '1' });
  spxUpdate({ f0: 'undefined', epochID: '1' });
  assert.equal(context.seen.f0, 'undefined');
});

test('the OGraf rule reads figures only when it is given the number fields', () => {
  assert.equal(spxTyped({ f0: '52,3' }, true, [], false, [], { f0: [] }).f0, '52.3');
  assert.equal(spxTyped({ f0: '52,3' }, true, [], false, [], { f0: ['52,3'] }).f0, '52,3');
  assert.equal(spxTyped({ f0: '52,3' }, true, [], false, []).f0, '52,3');
  assert.equal(spxTyped({ f0: 52.3 }, true, [], false, [], { f0: [] }).f0, 52.3);
});

test('the production build carries the same reader, in words Chromium 71 knows', async () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const fromVite = createRequire(createRequire(join(root, 'package.json')).resolve('vite'));
  const { rolldown } = await import(pathToFileURL(fromVite.resolve('rolldown')).href);
  const out = mkdtempSync(join(tmpdir(), 'spx-text-'));
  try {
    const bundle = await rolldown({ input: join(root, 'src/export/spxText.ts'), transform: { target: 'es2017' } });
    await bundle.write({ dir: out, format: 'es', minify: true, entryFileNames: 'spx-text.mjs' });
    await bundle.close();
    const make = (await import(pathToFileURL(join(out, 'spx-text.mjs')).href)).spxTextScript;
    // The build writes its strings between backticks, which CasparCG 2.3.x's Chromium 71 reads.
    assert.doesNotMatch(make({ fields: SHARE, html: '', js: '' }), /=>|\blet\b|\bconst\b|\?\.|\?\?/);
    for (const [typed, aired] of FIGURES) assert.equal(played(SHARE, { make }).air({ f0: typed, epochID: '1' }), aired, typed);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
