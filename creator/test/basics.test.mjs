// Basics: the plain set that lies in Creator itself.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parse } from 'parse5';
import { BASICS, basics } from '../src/basics.mjs';

const all = BASICS.graphics.map(({ design }) => design);

test('every graphic is whole: its fields are on its page, its animation moves what is there', () => {
  assert.deepEqual(basics(all).map(({ name }) => name), BASICS.graphics.map(({ name }) => name));
  assert.deepEqual([...BASICS.show].sort(), BASICS.graphics.map(({ name }) => name).sort());
  for (const { name, html, css, js } of basics(all)) {
    assert.doesNotThrow(() => { parse(html); new Function(js); }, name);
    const { DataFields } = JSON.parse(/SPXGCTemplateDefinition = (\{[\s\S]*?\});\n<\/script>/.exec(html)[1]);
    for (const { field } of DataFields) assert.ok(html.includes(`id="${field}"`), `${name} ${field}`);
    const { root, steps } = JSON.parse(/var NOACG_ANIM = (\{[\s\S]*?\n\});\n/.exec(js)[1]);
    for (const at of [root, ...steps.flatMap(({ layers }) => Object.keys(layers))]) assert.ok(at[0] === '#' ? html.includes(`id="${at.slice(1)}"`) : new RegExp(`class="[^"]*(?<![\\w-])${at.slice(1)}(?![\\w-])`).test(html), `${name} ${at}`);
    // Nothing of the parts is left, and what older playout programs do not know is not in the code.
    assert.doesNotMatch(`${html}${css}`, /\{f\d\}|\b[ST]\(\d|\.G-/, name);
    assert.doesNotMatch(js.replace(/\/\/.*|\/\*[\s\S]*?\*\//g, ''), /=>|`|\b(?:let|const) |ANIMATION DATA/, name);
  }
});

test('three colors and a typeface stand under the same names in every graphic, and nowhere else', () => {
  for (const look of [...BASICS.looks, { accent: '#7B2CBF' }]) {
    const { accent, panel, ink, typeface } = { ...BASICS.looks[0], ...look };
    const face = BASICS.typefaces.find(({ name }) => name === typeface);
    for (const { name, css } of basics(all, look)) {
      const [, root] = /:root \{([^}]*)\}/.exec(css);
      for (const [variable, value] of Object.entries({ '--accent': accent, '--panel-bg': panel, '--text-color': ink })) assert.match(root, new RegExp(`${variable}: ${value};\\s+/\\* `), name);
      assert.ok(css.includes(`url("fonts/${face.file}.woff2")`) && css.includes(`url("fonts/${face.file}-latin-ext.woff2")`), name);
      assert.doesNotMatch(css.replace(root, ''), /#[0-9a-f]{3,8}\b(?=[^{}]*;)/i, name);
    }
  }
});

test('a color or a typeface that is none is refused', () => {
  for (const look of [{ accent: 'red' }, { panel: '#fff; } body { display: none' }, { ink: null }, { typeface: 'Comic Sans' }, { typeface: 'constructor' }]) assert.throws(() => basics(all, look), /cannot take this/);
  assert.deepEqual(basics(['basics/nothing']), []);
});

test('no picture is no logo, and SPX says that with the word none', () => {
  const { js } = basics(['basics/title']).at(0);
  const pictureAddress = new Function(`${js.slice(js.indexOf('function pictureAddress'), js.indexOf('// Write one field value'))}return pictureAddress;`)();
  for (const [value, address] of [['none', ''], ['', ''], [undefined, ''], ['./images/logo.png', './images/logo.png'], ['/templates/show/title/images/none.png', '/templates/show/title/images/none.png']]) assert.equal(pictureAddress(value), address);
});
