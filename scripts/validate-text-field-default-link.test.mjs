// A text field's default is content the graphic shows, so a full link written into the element
// bound to that field must not be reported as an external dependency. An image that loads from
// an https address still is.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { rolldown } from 'rolldown';
import { rawSuffix } from './rolldown-raw.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function loadValidator() {
  const bundle = await rolldown({
    input: path.join(root, 'src/validation/validateTemplate.ts'),
    platform: 'neutral',
    plugins: [rawSuffix],
    logLevel: 'silent',
  });
  const { output } = await bundle.generate({ format: 'esm' });
  return import(`data:text/javascript,${encodeURIComponent(output[0].code)}`);
}

const JS = 'function play(){} function stop(){} function update(d){}';

function template(html) {
  return { html, css: '', js: JS, assets: [] };
}

function externalMessages(result) {
  return result.warnings.filter((w) => w.rule === 'external-dependency').map((w) => w.message);
}

test('a text field default link is not an external dependency, an https image still is', async () => {
  const { validateTemplate } = await loadValidator();
  const link = `<!doctype html><html><body><a id="f0" href="https://example.org/j/abc">x</a>
<script>var SPXGCTemplateDefinition = { DataFields: [{ field: 'f0', ftype: 'textfield', title: 'Join link', value: 'https://example.org/j/abc' }], playserver: 'x' };</script></body></html>`;
  assert.deepEqual(externalMessages(validateTemplate(template(link))), []);
  const image = `<!doctype html><html><body><img id="f1" src="https://example.org/a.png">
<script>var SPXGCTemplateDefinition = { DataFields: [{ field: 'f1', ftype: 'filelist', title: 'Pic', value: '' }], playserver: 'x' };</script></body></html>`;
  assert.equal(externalMessages(validateTemplate(template(image))).length, 1);
  // An image bound to a text field still loads from the network, so it is still flagged.
  const imageOnText = `<!doctype html><html><body><img id="f0" src="https://example.org/a.png">
<script>var SPXGCTemplateDefinition = { DataFields: [{ field: 'f0', ftype: 'textfield', title: 'Join link', value: 'https://example.org/j/abc' }], playserver: 'x' };</script></body></html>`;
  assert.equal(externalMessages(validateTemplate(template(imageOnText))).length, 1);
  // A data-id attribute is not the element id, so a link on an unbound element is still flagged.
  const dataId = `<!doctype html><html><body><a data-id="f0" href="https://example.org/x">x</a>
<script>var SPXGCTemplateDefinition = { DataFields: [{ field: 'f0', ftype: 'textfield', title: 'Join link', value: 'https://example.org/j/abc' }], playserver: 'x' };</script></body></html>`;
  assert.equal(externalMessages(validateTemplate(template(dataId))).length, 1);
});
