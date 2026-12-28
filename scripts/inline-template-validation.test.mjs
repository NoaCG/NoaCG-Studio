// guards: src/validation/validateTemplate.ts, src/validation/templateBench.ts, src/validation/publishGate.ts, src/assets/embeddedMedia.ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { rolldown } from 'rolldown';
import { rawSuffix } from './rolldown-raw.mjs';

async function load(input) {
  const bundle = await rolldown({ input, platform: 'neutral', plugins: [rawSuffix], logLevel: 'silent' });
  const { output } = await bundle.generate({ format: 'esm', codeSplitting: false });
  await bundle.close();
  return import('data:text/javascript;base64,' + Buffer.from(output[0].code).toString('base64'));
}
const { publishGate } = await load('src/validation/publishGate.ts');
const { validateTemplate, inlineClassicScripts, inlineScripts } = await load('src/validation/validateTemplate.ts');
const { runBench } = await load('src/validation/templateBench.ts');
const { liftEmbeddedMedia, liftEmbeddedMediaToKeep } = await load('src/assets/embeddedMedia.ts');
const { inlineAssetRefs } = await load('src/assets/assetUtils.ts');
const runtime = 'function play(){} function stop(){} function update(data){}';
const definition = 'window.SPXGCTemplateDefinition={description:"Imported",DataFields:[]}';
const fixture = (code = runtime) => ({ html: `<div></div><script>${definition};${code}</script>`, css: 'body{margin:0}', js: '', fields: [], settings: {}, assets: [] });

test('an imported runtime beside its SPX definition passes every gate without rewriting source', () => {
  const template = fixture();
  const before = JSON.stringify(template);
  assert.equal(validateTemplate(template).ok, true);
  assert.equal(publishGate(template, true).ok, true);
  assert.equal(JSON.stringify(template), before);
});

test('only executable inline classic scripts supply runtime entry points and each is syntax checked', () => {
  assert.deepEqual(inlineClassicScripts(`<script data-note='src="not-a-url"' TYPE="text/javascript">${runtime}</script><script type=application/json>${runtime}</script><script type=module>${runtime}</script><script src="runtime.js">${runtime}</script>`), [runtime]);
  const dataOnly = { ...fixture(''), html: fixture('').html + `<script type="application/json">${runtime}</script>` };
  assert.ok(validateTemplate(dataOnly).errors.some(e => e.rule === 'runtime'));
  assert.ok(validateTemplate(fixture(runtime + ' const broken = ;')).errors.some(e => e.rule === 'syntax'));
  const separate = { ...fixture(), html: fixture().html + '<script>"use strict";</script><script>with({}){}</script>' };
  assert.equal(validateTemplate(separate).ok, true);
});

test('inline runtime meets the same network and frame safety checks as the JavaScript pane', () => {
  for (const code of ['fetch("/private")', 'parent.document.body.innerHTML=""']) {
    assert.ok(publishGate(fixture(runtime + code), true).errors.some(e => e.rule.startsWith('unsafe-js')));
    const module = { ...fixture(), html: fixture().html + `<script type="module">${code}</script>` };
    assert.ok(publishGate(module, true).errors.some(e => e.rule.startsWith('unsafe-js')));
  }
  assert.ok(publishGate(fixture(runtime + 'const source="https://example.com/asset";'), true).errors.some(e => e.rule === 'external-dependency'));
});

test('a link that is a text field default is content, while a load from the network still fails (#3431)', () => {
  const link = 'https://example.org/j/abc';
  const withDefault = (fields, extra = '') => ({ ...fixture(), html: `<div id="f0"></div><script>window.SPXGCTemplateDefinition=${JSON.stringify({ description: 'Join', DataFields: fields })};${runtime}${extra}</script>` });
  const join = withDefault([{ field: 'f0', ftype: 'textfield', title: 'Join link', value: link }, { field: 'f1', ftype: 'textarea', title: 'Note', value: `Scan or open ${link}` }]);
  const finding = t => [...publishGate(t, true).errors, ...validateTemplate(t).warnings].filter(e => e.rule === 'external-dependency');
  assert.deepEqual(finding(join), []);
  assert.equal(publishGate(join, true).ok, true);
  const image = { ...join, html: join.html + `<img src="https://example.org/photo.png">` };
  assert.ok(publishGate(image, true).errors.some(e => e.rule === 'external-dependency' && e.message.includes('photo.png')));
  // The same address loaded by code, or a file field pointing at the network, still counts.
  assert.ok(finding(withDefault([{ field: 'f0', ftype: 'textfield', title: 'Join link', value: link }], `const s="${link}";`)).length > 0);
  assert.ok(finding(withDefault([{ field: 'f0', ftype: 'filelist', title: 'Photo', value: 'https://example.org/p.png' }])).length > 0);
  const photo = 'https://example.org/p.png';
  assert.ok(finding(withDefault([{ field: 'f0', ftype: 'textfield', title: 'Link', value: photo }, { field: 'f1', ftype: 'filelist', title: 'Photo', value: photo }])).length > 0);
  // Only the HTML's own definition is read: a definition-shaped literal in the JavaScript pane is code.
  const pane = { ...fixture(), js: `var d={};d.SPXGCTemplateDefinition=${JSON.stringify({ DataFields: [{ field: 'f0', ftype: 'textfield', value: link }] })};` };
  assert.ok(finding(pane).length > 0);
});

test('inline code is counted once against the unchanged UTF-8 512 KB budget', () => {
  const template = fixture();
  const bytes = new TextEncoder().encode(template.html + template.css + template.js).length;
  template.html += ' '.repeat(512 * 1024 - bytes);
  assert.equal(runBench(template, true).ok, true);
  template.html += 'é';
  assert.ok(runBench(template, true).errors.some(e => e.rule === 'too-large'));
});

test('pictures and fonts written into the code count as media, and come back byte for byte', () => {
  const media = (mime, kb, fill) => `data:${mime};base64,${fill.repeat(kb * 1024)}`;
  const photo = media('image/webp', 400, 'A'), font = media('font/woff2', 200, 'B'), icon = media('image/png', 2, 'C');
  const template = fixture();
  template.html += `<img src="${photo}"><img src="${icon}"><script>var again = "${icon}";</script>`;
  template.css += `@font-face{font-family:X;src:url("${font}")}`;
  const before = JSON.stringify(template);
  assert.equal(publishGate(template, true).ok, true);

  const lifted = liftEmbeddedMedia(template);
  assert.equal(JSON.stringify(template), before);
  // Only what has to move does: the largest one brings the code within the limit.
  assert.deepEqual(lifted.assets.map(a => a.path), ['images/embedded-webp.webp']);
  assert.ok(lifted.html.includes('<img src="images/embedded-webp.webp">') && lifted.css.includes(font));
  assert.equal(inlineAssetRefs(lifted.html, lifted.assets), template.html);

  // Within the limit nothing moves, so what is already published keeps its digest.
  const small = { ...fixture(), css: `a{background:url(${icon})}` };
  assert.equal(liftEmbeddedMedia(small), small);
  // A split that would not come back exactly is not made.
  const mentions = { ...template, html: template.html + '<p>images/embedded-webp.webp</p>' };
  assert.equal(liftEmbeddedMedia(mentions), mentions);
});

test('a picture after an oddly closed script is still taken out, and one inside a script is not', () => {
  const url = fill => `data:image/png;base64,${fill.repeat(600 * 1024)}`;
  const template = { ...fixture(), html: fixture().html + `<script>var a="${url('A')}"</script\n x><img src="${url('B')}">` };
  assert.deepEqual(liftEmbeddedMedia(template).assets.map(a => a.data), [url('B')]);
});

test('the media and code limits still hold for embedded pictures', () => {
  const rules = t => runBench(t, true).errors.map(e => e.rule);
  const heavy = { ...fixture(), css: `a{background:url(data:image/png;base64,${'A'.repeat(12 * 1024 * 1024)})}` };
  assert.deepEqual(rules(heavy), ['assets-too-large']);
  const code = { ...fixture(), css: `a{background:url(data:image/png;base64,${'A'.repeat(300 * 1024)})}` + ' '.repeat(600 * 1024) };
  assert.deepEqual(rules(code), ['too-large']);
});

test('embedded media is taken out in every form exporters write it, and what stays is named', () => {
  const run = 'A'.repeat(600 * 1024);
  const wrap = join => run.replace(/.{76}/g, line => line + join);
  for (const url of [
    `data:image/jpg;base64,${run}`, `data:image/PNG;base64,${run}`, `data:application/font-woff2;base64,${run}`,
    `data:application/x-font-ttf;base64,${run}`, `data:image/png;base64,${wrap(' ')}`, `data:image/png;base64,${wrap('&#10;')}`, `data:image/png;base64,${wrap('\r\n')}`,
  ]) {
    const template = { ...fixture(), html: fixture().html + `<img src="${url}" alt="x">` };
    const lifted = liftEmbeddedMedia(template);
    assert.equal(lifted.assets[0]?.data, url, url.slice(0, 40));
    assert.equal(runBench(template, true).ok, true);
  }
  // One face as WOFF and WOFF2: neither path may be read inside the other, nor inside a file it has.
  const faces = { ...fixture(), css: `@font-face{src:url(data:font/woff2;base64,${run}) format("woff2"),url(data:font/woff;base64,${run}BB) format("woff"),url(fonts/embedded.woff)}`,
    assets: [{ path: 'fonts/embedded.woff', data: 'data:font/woff;base64,AAAA' }] };
  const lifted = liftEmbeddedMedia(faces);
  assert.equal(lifted.assets.length, 3);
  assert.equal(inlineAssetRefs(lifted.css, lifted.assets), inlineAssetRefs(faces.css, faces.assets));

  const message = t => runBench(t, true).errors.find(e => e.rule === 'too-large').message;
  assert.match(message({ ...fixture(), js: `var a="data:image/png;base64,${run}"` }), /601 KB of it pictures or fonts/);
  assert.match(message({ ...fixture(), js: ' '.repeat(600 * 1024) }), /not counting its pictures and fonts/);
});

test('a saved record takes a picture out only as a sound file, and otherwise stays as written', () => {
  const run = 'A'.repeat(1_600_000);
  const face = { path: 'fonts/own.woff2', data: 'data:font/woff2;base64,AAAA' };
  const holding = (url) => ({ ...fixture(), css: '@font-face{font-family:X;src:url(fonts/own.woff2)}', html: fixture().html + `<img src="${url}" alt="x">`, assets: [face] });

  const sound = holding(`data:image/webp;base64,${run}`);
  const kept = liftEmbeddedMediaToKeep(sound);
  assert.deepEqual(kept.assets, [face, { path: 'images/embedded-webp.webp', data: `data:image/webp;base64,${run}` }]);
  assert.equal(inlineAssetRefs(kept.html, kept.assets), inlineAssetRefs(sound.html, sound.assets));
  assert.equal(inlineAssetRefs(kept.css, kept.assets), inlineAssetRefs(sound.css, sound.assets));

  // Storage, a ZIP and the content names read the payload, so a wrapped or odd one is left in place.
  const wrap = (join) => run.replace(/.{76}/g, (line) => line + join);
  for (const payload of [wrap(' '), wrap('\r\n'), wrap('&#10;'), wrap('&#xA;'), `${run}AB==`, `${run}A`]) {
    const odd = holding(`data:image/png;base64,${payload}`);
    assert.equal(liftEmbeddedMediaToKeep(odd), odd, payload.slice(70, 90) + payload.slice(-4));
  }
  const upper = holding(`data:image/PNG;base64,${run}`);
  assert.equal(liftEmbeddedMediaToKeep(upper), upper);

  // The sound one of two still goes, and a stylesheet has a limit of its own.
  const both = holding(`data:image/webp;base64,${run}`);
  both.html += `<img src="data:image/png;base64,${wrap(' ').slice(0, 700_000)}" alt="y">`;
  const mixed = liftEmbeddedMediaToKeep(both);
  assert.deepEqual(mixed.assets.map((a) => a.path), ['fonts/own.woff2', 'images/embedded-webp.webp']);
  assert.ok(mixed.html.length < 1_500_000);
  const sheet = { ...fixture(), css: `.a{background:url("data:image/png;base64,${run.slice(0, 1_000_000)}")}` };
  assert.equal(liftEmbeddedMediaToKeep(sheet).css, '.a{background:url("images/embedded-png.png")}');

  // A record takes 1,500,000 characters of html: up to there nothing changes, over 512 KB too.
  const url = 'data:image/webp;base64,';
  const room = 1_500_000 - holding(url).html.length;
  const fits = holding(url + 'A'.repeat(room));
  assert.equal(fits.html.length, 1_500_000);
  assert.equal(liftEmbeddedMediaToKeep(fits), fits);
  assert.equal(liftEmbeddedMediaToKeep(holding(url + 'A'.repeat(room + 4))).assets.length, 2);
});

// These are executable under the HTML parser even when a start/end-tag regexp misses them.
test('HTML parser states cannot hide executable inline code from the publication screen', () => {
  const unsafe = 'localStorage.getItem("screen-regression")';
  const variants = [
    `<script data-note=" src=x>">${unsafe}</script>`,
    `<script>${unsafe}</script ignored>`,
    `<script>${unsafe}</script/>`,
    `<script type="text&#47;javascript">${unsafe}</script>`,
    `<script type="text/javascript1.0">${unsafe}</script>`,
    `<script type="application/x-javascript">${unsafe}</script>`,
    `<script><!--<script></script>\n-->\n${unsafe}</script>`,
    `<script type="module">${unsafe}</script>`,
    `<svg><script src="ignored">${unsafe}</script>`,
    `<svg><script language="python">${unsafe}</script>`,
    `<svg xmlns:xlink="http://www.w3.org/1999/xlink"><script xlink:type="application/json">${unsafe}</script>`,
    `<svg><script type="text/javascript" xlink:type="application/json">${unsafe}</script>`,
  ];
  for (const html of variants) {
    const template = { ...fixture(), html: fixture().html + html };
    const before = JSON.stringify(template);
    assert.ok(publishGate(template, true).errors.some(e => e.rule === 'unsafe-js-data'), html);
    assert.equal(JSON.stringify(template), before);
  }
});

test('script inventory respects inert contexts, first attributes, MIME types and external scripts', () => {
  const code = 'window.example = 1';
  const inert = [
    `<!--<script>${code}</script>-->`,
    `<textarea><script>${code}</script></textarea>`,
    `<template><script>${code}</script></template>`,
    `<noscript><script>${code}</script></noscript>`,
    `<script type="application/json">${code}</script>`,
    `<script type="text/javascript; charset=utf-8">${code}</script>`,
    `<script type="application/json" type="text/javascript">${code}</script>`,
    `<script language="python">${code}</script>`,
    `<script src="">${code}</script>`,
  ];
  for (const html of inert) assert.deepEqual(inlineScripts(html), [], html);
  assert.deepEqual(inlineClassicScripts(`<script type="text/javascript" type="application/json">${code}</script>`), [code]);
  assert.deepEqual(inlineClassicScripts(`<script type="" language="python">${code}</script>`), [code]);
  assert.deepEqual(inlineScripts(`<script type="module">${code}</script>`), [{ code, classic: false }]);
  assert.deepEqual(inlineClassicScripts('<div>'.repeat(12000) + `<script>${code}</script>` + '</div>'.repeat(12000)), [code]);
});
