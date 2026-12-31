// guards: src/control/numberComma.ts, src/control/numberText.ts, src/control/contentFormats.ts
//
// A NUMBER WRITTEN WITH A COMMA (#4944). The reading of a whole number text: the module, its source
// as the exported pages carry it, and that source as the production build minifies it, on one table.
// The typing itself needs a real number box: e2e/number-comma.spec.ts.

import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));
const { NUMBER_COMMA_PAGE_JS } = await import('../src/control/numberComma.ts');
const { numberText } = await import('../src/control/numberText.ts');

/** The module as the production build emits it: Vite's own rolldown, its target, minified. */
async function built() {
  const fromVite = createRequire(createRequire(join(root, 'package.json')).resolve('vite'));
  const { rolldown } = await import(pathToFileURL(fromVite.resolve('rolldown')).href);
  const out = mkdtempSync(join(tmpdir(), 'number-comma-'));
  try {
    const bundle = await rolldown({ input: join(root, 'src/control/numberComma.ts'), transform: { target: 'es2017' } });
    await bundle.write({ dir: out, format: 'es', minify: true, entryFileNames: 'number-comma.mjs' });
    await bundle.close();
    return await import(pathToFileURL(join(out, 'number-comma.mjs')).href);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

/** Paste a text into a stand-in number box of a page that runs `js`: the text put in, or null. */
function pasteThrough(js) {
  return (text) => {
    const listeners = {};
    const element = () => ({ setAttribute() {}, remove() {}, style: {}, getBoundingClientRect: () => ({ bottom: 0, left: 0, top: 0 }) });
    let put = null;
    const box = { ...element(), tagName: 'INPUT', type: 'number', value: '10', validity: {}, getAttribute: () => null, closest: () => null, select() {}, dispatchEvent() {} };
    class InputEvent { constructor(fields) { Object.assign(this, { target: box, cancelable: true, preventDefault() {} }, fields); } }
    const document = {
      addEventListener: (type, fn) => (listeners[type] = fn),
      getSelection: () => '10', createElement: element, body: { appendChild() {} }, documentElement: {},
      execCommand: (_command, _ui, value) => { put = value; box.value = value; listeners.input(new InputEvent({ data: value, inputType: 'insertText' })); },
    };
    vm.runInNewContext(js, { document, InputEvent, Event: class {}, HTMLInputElement: class {}, setTimeout });
    listeners.beforeinput(new InputEvent({ data: text, inputType: 'insertFromPaste' }));
    return put;
  };
}

const TABLE = [
  ['39,4', '39.4'], ['0,5', '0.5'], ['-1,5', '-1.5'], ['\u22121,5', '-1.5'], ['12345,678', '12345.678'], ['0,234', '0.234'], ['41,2 %', '41.2'],
  ['1 234,5', '1234.5'], ['1\u00a0234,5', '1234.5'], ['1,234.5', '1234.5'], ['1,234,567', '1234567'], ['1.234,5', '1234.5'], ['1.234.567', '1234567'],
  // A thousand in English and a decimal in Finnish, and no number at all.
  ['1,234', null], ['-12,345', null], ['1,23,4', null], ['1,2.3', null], ['1.2.3', null], ['24.12.2026', null], ['a,b', null],
];

test('a number text with a comma is read the same by every copy', async () => {
  const page = pasteThrough(NUMBER_COMMA_PAGE_JS);
  const builtPage = pasteThrough((await built()).NUMBER_COMMA_PAGE_JS);
  for (const [text, plain] of TABLE) {
    assert.equal(numberText(text), plain, `the module: ${text}`);
    assert.equal(page(text), plain, `the page script: ${text}`);
    assert.equal(builtPage(text), plain, `the built page script: ${text}`);
  }
});
