// guards: src/control/emptyFields.ts, packs/home-ground/parts/graphics.mjs, packs/home-ground/parts/assemble.mjs
//
// A graphic says which of its fields it makes no sense without, and the production page warns before
// a cue with all of them empty is played (#4831). The real Substitution of Home Ground is assembled here.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const { emptySaid } = await import('../src/control/emptyFields.ts');
const read = (values) => (key) => values[key] ?? '';

test('it warns only when every field with the word is empty, and names each word that is missing', () => {
  const html = '<div id="f0" data-warn-empty="names"></div><div id="f1" data-warn-empty="names"></div><div id="f2"></div>';
  assert.equal(emptySaid(html, read({ f2: '71' })), 'No names filled in');
  assert.equal(emptySaid(html, read({ f0: '  \n' })), 'No names filled in');
  assert.equal(emptySaid(html, read({ f1: 'Theo Marsh' })), null);
  assert.equal(emptySaid(html.replace('id="f1" data-warn-empty="names"', 'id="f1" data-warn-empty="score"'), read({})), 'No names or score filled in');
});

test('a graphic that declares nothing never warns, nor does one that only mentions it in a comment', () => {
  assert.equal(emptySaid('<div id="f0"></div>', read({})), null);
  assert.equal(emptySaid('<!-- <div id="f0" data-warn-empty="names"></div> -->', read({})), null);
  assert.equal(emptySaid('<div data-warn-empty="names"></div><div id="f0" data-warn-empty=""></div>', read({})), null);
});

test('Home Ground’s Substitution warns for its two players and for nothing else', async () => {
  await import('../packs/home-ground/parts/assemble.mjs');
  const html = readFileSync(new URL('../packs/home-ground/substitution/template.html', import.meta.url), 'utf8');
  assert.equal(emptySaid(html, read({ f0: '7', f2: '18', f4: '71', f5: '1' })), 'No names filled in');
  assert.equal(emptySaid(html, read({ f1: 'Kofi Adu' })), null);
  assert.equal(emptySaid(html, read({ f3: 'Theo Marsh' })), null);
});
