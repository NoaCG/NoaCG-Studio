// covers: src/templates/importedDesign/designTypes.ts, src/components/wizard/import/**
// covers: src/components/{editorFoundation/EditorFoundation,wizard/steps/FinishStep}.tsx, src/components/ExportWindow.tsx
// covers: src/components/wizard/**, !src/components/wizard/import/**

import { test, expect, type Page } from '@playwright/test';
import { chooseNoacgAgent } from './_ai-step';
import { finishIntoNewEditor, openExportWindow, startNewProject } from './_create';
import JSZip from 'jszip';
import { readFileSync } from 'node:fs';
import { chooseType, pickDesign } from './_browse';
import { mountWorkingDocument, updateWorkingDocument } from './_frame';

// Era 2a: import an existing template (.html or SPX-style .zip) to edit and convert.

// A believable foreign template: inline style + script, an SPX definition, no house contracts.
// The header comment names SPXGCTemplateDefinition BEFORE the real assignment, with an `=`
// (charset) and a CSS `{...}` in between - the exact shape of real SPX packs, where a
// first-mention parser anchors on the prose and reads garbage instead of the definition.
const FOREIGN_HTML = `<!DOCTYPE html>
<html>
<head>
<!-- Old score bug. See SPXGCTemplateDefinition -object below for data field descriptions. -->
<meta charset="utf-8">
<title>Old Score Bug</title>
<style>
  .legacy-note { margin: 0; }
</style>
<script>window.SPXGCTemplateDefinition = {
  "description": "Old Score Bug", "playserver": "OVERLAY", "playchannel": "1",
  "playlayer": "9", "webplayout": "9", "out": "manual", "dataformat": "json",
  "DataFields": [ { "field": "f0", "ftype": "textfield", "title": "Score", "value": "0 - 0" } ]
};</script>
<style>
  body { margin: 0; background: transparent; }
  #bug { position: absolute; top: 40px; left: 40px; color: #fff; font: bold 40px sans-serif; opacity: 0; }
</style>
</head>
<body>
  <div id="bug"><span id="f0">0 - 0</span></div>
  <script>
    function update(data) { var f = JSON.parse(data); for (var k in f) { var el = document.getElementById(k); if (el) el.textContent = f[k]; } }
    function play() { document.getElementById('bug').style.opacity = '1'; }
    function stop() { document.getElementById('bug').style.opacity = '0'; }
    function next() {}
  </script>
  <!-- Module scripts only parse as modules: the importer must leave them in the HTML,
       never strip them into the classic JS pane (the HKO-lineage corpus shape). -->
  <script type="module">export {};</script>
</body>
</html>`;

async function dropTemplate(page: Page, name: string, buffer: Buffer) {
  await page.goto('/app');
  await expect(page.locator('.wz-modal')).toBeVisible();
  // Import lives inside "Create with AI": drop the file, then the no-AI byte-faithful open.
  await page.locator('[data-entry="ai"]').click();
  await chooseNoacgAgent(page);
  await page.locator('.wz-drop input[type="file"]').setInputFiles({ name, mimeType: 'text/html', buffer });
  // Foreign SPX does not carry a universal FPS field. NoaCG must say so and require an
  // explicit project-format confirmation instead of silently assigning its default.
  await expect(page.getByTestId('import-format-detection')).toContainText('uncertain');
  await expect(page.getByRole('button', { name: /Use it unchanged \(no AI\)/ })).toBeDisabled();
  await page.getByTestId('confirm-import-format').click();
  // The no-AI open takes the file to the wizard's Finish, whose doors apply it exactly as
  // written; "Edit this graphic" lands it in the editor.
  await page.getByRole('button', { name: /Use it unchanged \(no AI\)/ }).click();
  await finishIntoNewEditor(page);
}

test('import .html: splits into panes, keeps the definition, validates, exports', async ({ page }) => {
  await dropTemplate(page, 'old-score-bug.html', Buffer.from(FOREIGN_HTML));

  const tpl = await page.evaluate(async () => {
    const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
    const t = useTemplateStore.getState().template;
    return { name: t.name, html: t.html, css: t.css, js: t.js, fields: t.fields.map((f) => f.field) };
  });
  expect(tpl.name).toBe('Old Score Bug');
  expect(tpl.css).toContain('#bug');                       // style moved to the CSS pane
  expect(tpl.js).toContain('function play()');             // script moved to the JS pane
  expect(tpl.html).toContain('SPXGCTemplateDefinition');   // definition stays in the HTML
  expect(tpl.html).not.toContain('function play()');
  expect(tpl.html).toContain('type="module"');             // module script stays in the HTML
  expect(tpl.js).not.toContain('export {}');               // ...never in the classic JS pane
  expect(tpl.fields).toEqual(['f0']);

  // The export window's inline validation — this one is already valid.
  await openExportWindow(page);
  await expect(page.getByTestId('export-window').locator('.status-ok')).toContainText('valid and ready');

  // The graphic actually works: update + play, the way playout drives the document.
  const doc = await mountWorkingDocument(page);
  await updateWorkingDocument(doc, { f0: '2 - 1' });
  await doc.locator('body').evaluate(() => (window as unknown as { play: () => void }).play());
  await expect(doc.locator('#f0')).toHaveText('2 - 1');
  await expect
    .poll(async () => doc.locator('#bug').evaluate((el) => getComputedStyle(el).opacity))
    .toBe('1');
});

test('import round-trip: an exported Starter zip re-imports as the same code', async ({ page }) => {
  // Create + export a wizard template.
  await page.goto('/app');
  await page.locator('[data-entry="template"]').click();
  await chooseType(page, 'Lower thirds');
  await pickDesign(page, 'Hairline');
  await finishIntoNewEditor(page);
  const before = await page.evaluate(async () => {
    const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
    const t = useTemplateStore.getState().template;
    return { css: t.css, js: t.js, resolution: t.resolution, fps: t.fps };
  });
  await openExportWindow(page, 'SPX export');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /Validate & download/ }).click(),
  ]);
  const zipBuffer = readFileSync(await download.path());
  await JSZip.loadAsync(zipBuffer); // sanity: it is a real zip
  await page.keyboard.press('Escape'); // the export window, whose backdrop covers the topbar
  await expect(page.getByTestId('export-window')).toBeHidden();

  // Re-import the zip through the wizard (inside "Create with AI", no AI involved).
  await startNewProject(page);
  await page.locator('[data-entry="ai"]').click();
  await chooseNoacgAgent(page);
  await page.locator('.wz-drop input[type="file"]').setInputFiles({
    name: 'hairline_spx.zip',
    mimeType: 'application/zip',
    buffer: zipBuffer,
  });
  await page.getByRole('button', { name: /Use it unchanged \(no AI\)/ }).click();
  await finishIntoNewEditor(page);
  const after = await page.evaluate(async () => {
    const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
    const t = useTemplateStore.getState().template;
    return {
      name: t.name,
      css: t.css,
      js: t.js,
      fields: t.fields.length,
      resolution: t.resolution,
      fps: t.fps,
    };
  });
  expect(after.name).toBe('Hairline');
  expect(after.css.trim()).toBe(before.css.trim());
  expect(after.js.trim()).toBe(before.js.trim());
  expect(after.fields).toBe(2);
  expect(after.resolution).toEqual(before.resolution);
  expect(after.fps).toBe(before.fps);
});

test('import zip: a NoaCG graphic package (the agent door\'s dual package) keeps its name and TYPE through the Import door', async ({ page }) => {
  // The package an external agent edits (docs/AGENT_CLI.md): SPX-layout sources + a generated
  // OGraf manifest whose `v_noacg` names the graphic type. Zipped, it is the offline road into
  // the studio - "no account? zip the folder, use the Import door" - so the door has to read
  // the type off the manifest (a foreign zip lands as `blank`) and the name off the sources.
  // Built by the bridge, the same exporter `noacg scaffold` / `noacg validate` call.
  await page.goto('/bridge');
  await page.waitForFunction(() => (window as unknown as { __noacgBridgeReady?: boolean }).__noacgBridgeReady === true);
  const base64 = await page.evaluate(async () => {
    const bridge = (window as unknown as { noacgBridge: { scaffold(req: unknown): Promise<{ template: unknown }>; exportPackage(t: unknown): Promise<Uint8Array> } }).noacgBridge;
    const { template } = await bridge.scaffold({ type: 'scoreboard', design: 'neutral', name: 'Football scoreboard' });
    const bytes = await bridge.exportPackage(template);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  });
  const zipBuffer = Buffer.from(base64, 'base64');
  const zip = await JSZip.loadAsync(zipBuffer);
  const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir);
  expect(names.some((n) => n.endsWith('football_scoreboard.ograf.json')), `no manifest in ${names.join(', ')}`).toBe(true);

  await page.goto('/app');
  await expect(page.locator('.wz-modal')).toBeVisible();
  await page.locator('[data-entry="ai"]').click();
  await chooseNoacgAgent(page);
  await page.locator('.wz-drop input[type="file"]').setInputFiles({ name: 'football-scoreboard.zip', mimeType: 'application/zip', buffer: zipBuffer });
  await page.getByRole('button', { name: /Use it unchanged \(no AI\)/ }).click();
  await finishIntoNewEditor(page);
  const opened = await page.evaluate(async () => {
    const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
    const t = useTemplateStore.getState().template;
    return { name: t.name, type: t.type, fields: t.fields.map((f) => f.field), hasMachine: /"machine"\s*:/.test(t.js) };
  });
  expect(opened.name).toBe('Football scoreboard');
  expect(opened.type, 'the type rides in the manifest\'s v_noacg, never forced to blank').toBe('scoreboard');
  expect(opened.fields).toEqual(['f0', 'f1', 'f2', 'f3']);
  expect(opened.hasMachine, 'the type machine travels inside js/template.js').toBe(true);

  // The same package zipped by Windows PowerShell 5.1's Compress-Archive, which writes entry
  // names with BACKSLASHES (Explorer and every other archiver write '/'). A student's zip has to
  // land identically - it did not, until the importer normalised entry names (2026-08-22).
  const backslashed = new JSZip();
  for (const n of names) backslashed.file(n.replace(/\//g, '\\'), await zip.file(n)!.async('uint8array'));
  const viaPowerShell = await page.evaluate(async (base64) => {
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const { importZipTemplate } = await __noacgImport('/src/model/importTemplate.ts');
    const { template, noacg } = await importZipTemplate('football-scoreboard.zip', bytes.buffer);
    return { name: template.name, type: template.type, fields: template.fields.length, assets: template.assets.map((a) => a.path), stale: noacg?.stale };
  }, await backslashed.generateAsync({ type: 'base64' }));
  expect(viaPowerShell).toMatchObject({ name: 'Football scoreboard', type: 'scoreboard', fields: 4, stale: false });
  expect(viaPowerShell.assets).toContain('fonts/inter.woff2');
});

test('import zip: only the scripts the page loads reach the JS pane', async ({ page }) => {
  // A real vendor pack ships ONE folder holding several templates plus every library any of
  // them uses. Concatenating every .js under that folder merged sibling designs (identical
  // top-level names - a redeclaration SyntaxError) and dragged ES modules into a classic
  // pane. Both shapes are here; the corpus sweep found them (docs/SPX_EXAMPLES_CORPUS.md).
  const zip = new JSZip();
  // helpers.js is REFERENCED, so only the module check can keep it out - the reference
  // filter would happily let it through and the assertion below would pass vacuously.
  zip.file('MAIN.html', `<!doctype html><html><body><div id="f0"></div>
    <script src="js/main.js"></script>
    <script type="module" src="js/helpers.js"></script>
    </body></html>`);
  zip.file('js/main.js', 'var eaze = "main"; function play() {}');
  zip.file('SIBLING.html', '<!doctype html><html><body>sibling</body></html>');
  zip.file('js/sibling.js', 'var eaze = "sibling";');           // the other template's copy
  zip.file('js/helpers.js', "import x from './lib.js';\nexport function crop() {}");
  const base64 = (await zip.generateAsync({ type: 'nodebuffer' })).toString('base64');

  await page.goto('/app');
  const js = await page.evaluate(async (b64) => {
    const { importZipTemplate } = await __noacgImport('/src/model/importTemplate.ts');
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    const { template } = await importZipTemplate('pack.zip', bytes.buffer);
    return template.js;
  }, base64);

  expect(js).toContain('var eaze = "main"');
  expect(js).not.toContain('var eaze = "sibling"');    // no redeclaration
  expect(js).not.toContain('export function crop');    // no module in a classic pane
  // Still one runnable script, which is the property the pane has to keep.
  expect(() => new Function(js)).not.toThrow();
});
