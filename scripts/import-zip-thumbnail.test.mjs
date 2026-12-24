// guards: src/model/importTemplate.ts, src/model/htmlText.ts, src/control/receiverScript.ts, src/export/targets/h2r.ts, src/templates/types/recipeTemplate.ts
//
// A PACKAGE'S PREVIEW FRAME IS NEVER ONE OF ITS SOURCES (#1233).
//
// `noacg validate --screenshots` writes `thumbnail.png` beside the sources and names it in the
// OGraf manifest's `thumbnails`. Reading the package as a folder skips it (cli/src/workspace.ts
// `zipDirectory`); reading the same package as a zip imported it as an asset, so the frame of an
// old validate travelled on as part of the graphic and was written back over the fresh one. The
// zip importer now leaves out what a NoaCG manifest names as a thumbnail, and nothing else: a real
// image that happens to be a png still imports, and so does a `thumbnail.png` no manifest names or
// somebody else's manifest names (their page may show it).
//
// No browser: the importer is zip in, template out. Rolldown bundles the real module.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { rolldown } from 'rolldown';
import JSZip from 'jszip';
import { rawSuffix } from './rolldown-raw.mjs';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** The importer, bundled. JSZip stays outside and is pointed at the copy this file imports: a
 *  data: module has no folder to resolve a bare `jszip` from. */
async function load(entry) {
  const bundle = await rolldown({ input: entry, platform: 'neutral', external: ['jszip'], plugins: [rawSuffix], logLevel: 'silent' });
  const { output } = await bundle.generate({ format: 'esm', codeSplitting: false });
  await bundle.close();
  const code = output[0].code.replace(/from "jszip"/g, `from ${JSON.stringify(import.meta.resolve('jszip'))}`);
  return import(`data:text/javascript;base64,${Buffer.from(code, 'utf8').toString('base64')}`);
}

const { importZipTemplate } = await load(path.join(projectRoot, 'src/model/importTemplate.ts'));

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** A NoaCG-shaped package zip: `lower/lower.html` with a logo, plus whatever `extra` adds. */
async function packageZip(extra = {}) {
  const zip = new JSZip();
  zip.file('lower/lower.html', '<html><head><title>Lower</title></head><body><img src="images/logo.png"></body></html>');
  zip.file('lower/images/logo.png', PNG);
  for (const [name, data] of Object.entries(extra)) zip.file(name, data);
  return zip.generateAsync({ type: 'arraybuffer' });
}

/** A NoaCG manifest (it carries `v_noacg`, as export/noacgPackage.ts writes it), or a foreign one. */
const manifest = (thumbnails, { foreign = false } = {}) => JSON.stringify({
  name: 'Lower', main: 'graphic.mjs', thumbnails,
  ...(foreign ? {} : { v_noacg: { format: 'noacg-graphic', version: 1, type: 'lower-third' } }),
});
const assetPaths = (template) => template.assets.map((a) => a.path).sort();

test('the thumbnail the manifest names is not imported, a sibling png is', async () => {
  const { template, noacg } = await importZipTemplate('lower.zip', await packageZip({
    'lower/lower.ograf.json': manifest([{ file: 'thumbnail.png', resolution: { width: 1920, height: 1080 } }]),
    'lower/thumbnail.png': PNG,
  }));
  assert.deepEqual(assetPaths(template), ['images/logo.png']);
  assert.equal(noacg?.type, 'lower-third', 'the same manifest still gives the graphic its type');
  assert.equal(template.type, 'lower-third');
});

test('a thumbnail somebody else\'s manifest names stays an asset', async () => {
  const { template } = await importZipTemplate('lower.zip', await packageZip({
    'lower/lower.ograf.json': manifest([{ file: 'images/logo.png' }], { foreign: true }),
  }));
  assert.deepEqual(assetPaths(template), ['images/logo.png']);
});

test('a thumbnail named with ./ or in a subfolder is left out too', async () => {
  const { template } = await importZipTemplate('lower.zip', await packageZip({
    'lower/lower.ograf.json': manifest([{ file: './thumbnail.png' }, { file: 'previews/small.png' }]),
    'lower/thumbnail.png': PNG,
    'lower/previews/small.png': PNG,
  }));
  assert.deepEqual(assetPaths(template), ['images/logo.png']);
});

test('a thumbnail.png no manifest names stays an asset', async () => {
  const { template } = await importZipTemplate('lower.zip', await packageZip({ 'lower/thumbnail.png': PNG }));
  assert.deepEqual(assetPaths(template), ['images/logo.png', 'thumbnail.png']);
});

test('a manifest without thumbnails leaves every asset in', async () => {
  const { template } = await importZipTemplate('lower.zip', await packageZip({
    'lower/lower.ograf.json': manifest(undefined),
    'lower/thumbnail.png': PNG,
  }));
  assert.deepEqual(assetPaths(template), ['images/logo.png', 'thumbnail.png']);
});

test('the name is what the page title says, on one line, decoded once', async () => {
  const named = async (title) => {
    const zip = new JSZip();
    zip.file('lower/lower.html', `<html><head><title>${title}</title></head><body></body></html>`);
    return (await importZipTemplate('lower.zip', await zip.generateAsync({ type: 'arraybuffer' }))).template;
  };
  const tea = await named('Tea &amp; cake');
  assert.equal(tea.name, 'Tea & cake');
  assert.equal(tea.settings.description, 'Tea & cake');
  assert.equal((await named('&lt;Q&#38;A&gt; &quot;live&quot; &#x2764;')).name, '<Q&A> "live" \u2764');
  assert.equal((await named('Write &amp;lt; for less')).name, 'Write &lt; for less');
  assert.equal((await named('AT&T; &constructor; &#0; &#xD800; &#146;')).name, 'AT&T; &constructor; &#0; &#xD800; &#146;');
  assert.equal((await named(' Two\n  lines&#10;alert(1)')).name, 'Two lines alert(1)', 'an export writes the name into a // comment');
  assert.equal((await named('&nbsp;')).name, 'lower', 'an empty title falls back to the file name');
});

test('a name that reads as markup ends neither script an export writes it into', async () => {
  const { controlReceiverScript } = await load(path.join(projectRoot, 'src/control/receiverScript.ts'));
  const { h2rTarget } = await load(path.join(projectRoot, 'src/export/targets/h2r.ts'));
  const name = "The </script> tag */ alert(1) $' $& $100";
  /** A script's text as a browser cuts it: from its opening tag to the first end tag, in any case. */
  const body = (html, id) => {
    const from = html.indexOf('>', html.indexOf(`id="${id}"`)) + 1;
    return html.slice(from, html.toLowerCase().indexOf('</script', from));
  };

  const receiver = controlReceiverScript(name, 'spx-control-x');
  assert.equal(receiver.split('</script').length, 2, 'one end tag, the script\'s own');
  assert.doesNotThrow(() => new Function(body(receiver, 'spx-control-receiver')));
  assert.doesNotMatch(body(receiver, 'spx-control-receiver').replace(/\/\*[^]*?\*\//, ''), /alert\(1\)/, 'the name stays inside the comment');

  assert.match(controlReceiverScript('Lower third', 'x'), /^<script id="spx-control-receiver">\n\/\* Control receiver — Lower third\.\n/);

  const zip = await h2rTarget.build({
    ...(await importZipTemplate('lower.zip', await packageZip())).template,
    name,
    fields: [{ field: 'f0', ftype: 'textfield', title: 'Text', value: '</script>' }],
  });
  const page = await zip.file(/\.html$/)[0].async('string');
  const parsed = JSON.parse(body(page, 'noacg-h2r-gdd'));
  assert.ok(parsed.description.startsWith(name), parsed.description);
  assert.equal(parsed.properties.f0.default, '</script>');
});

test('a scaffold name with a dollar sign is written into its title as typed', async () => {
  const { nameTemplate } = await load(path.join(projectRoot, 'src/templates/types/recipeTemplate.ts'));
  const { template } = await importZipTemplate('lower.zip', await packageZip());
  assert.match(nameTemplate(template, 'Win $100 & more').html, /<title>Win \$100 &amp; more<\/title>/);
});
