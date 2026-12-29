// focus
//
// The free OGraf starters page (/ograf, docs/OGRAF.md): its own files, and it rides on the
// OGraf target (the download IS that target's build) and on src/templates (a catalog RENAME
// must fail the card-resolution test, not strand a dead card on a public page).
// covers: {ograf.html,src/ograf/**,src/export/targets/ograf*,src/templates/**}

import { test, expect } from '@playwright/test';
import JSZip from 'jszip';
import { readFile } from 'node:fs/promises';
import { installDoor } from './_door';

// This file also runs in pages that are not the app (e2e/_door.ts).
test.beforeEach(({ context }) => installDoor(context));

// The FREE OGRAF STARTERS page (/ograf, docs/OGRAF.md) - a broadcaster's ask: editable base packages,
// not from-scratch authoring. Three properties are load-bearing:
//
//   1. every card's data-starter NAME resolves against the live catalog - starters are named
//      by catalog name, and catalog renames happen (five in 2026-08 alone), so a rename must
//      fail HERE, not strand a dead card on a public page;
//   2. a download is the REAL exporter's package - manifest, Web Component, FIELDS.md - plus
//      GUIDE.md, the modification walkthrough the page exists for;
//   3. the page needs no third-party host, like everything else user-facing.

test('every starter card resolves against the catalog and mounts its live preview', async ({ page }) => {
  await page.goto('/ograf');
  const cards = page.locator('[data-starter]');
  await expect(cards).toHaveCount(6);

  // Name resolution against the catalog, and the page's own six imports (src/ograf/starters.ts,
  // which skips the catalog) building the same graphic as the catalog design of that name.
  const named = await cards.evaluateAll((els) => els.map((el) => el.getAttribute('data-starter') ?? ''));
  const drift = await page.evaluate(async (names: string[]) => {
    type Variant = { id: string; name: string; create(): unknown };
    const { CATALOG } = await __noacgImport('/src/templates/catalog.ts');
    const { STARTERS } = (await __noacgImport('/src/ograf/starters.ts')) as { STARTERS: Map<string, Variant | undefined> };
    const all = (Object.values(CATALOG) as Variant[][]).flat();
    const out: string[] = [];
    for (const name of names) {
      const catalog = all.find((v) => v.name === name);
      const starter = STARTERS.get(name);
      if (!catalog) out.push(`${name}: not in the catalog`);
      else if (!starter) out.push(`${name}: not in src/ograf/starters.ts`);
      else if (starter.id !== catalog.id) out.push(`${name}: starter ${starter.id}, catalog ${catalog.id}`);
      else if (JSON.stringify(starter.create()) !== JSON.stringify(catalog.create())) {
        out.push(`${name}: builds differently from the catalog design`);
      }
    }
    return out;
  }, named);
  expect(drift, `starter cards out of step with the catalog: ${drift.join('; ')}`).toEqual([]);

  // Enhancement landed: previews mounted, downloads armed, customize links deep-link the wizard.
  await expect(page.locator('[data-preview] iframe')).toHaveCount(6);
  for (const button of await page.locator('[data-download]').all()) {
    await expect(button).toBeEnabled();
  }
  const hrefs = await page
    .locator('[data-customize]')
    .evaluateAll((els) => els.map((el) => (el as HTMLAnchorElement).getAttribute('href') ?? ''));
  for (const href of hrefs) expect(href).toMatch(/^\/app#\/new\/.+/);
});

test('a starter download is a valid OGraf package with the modification guide inside', async ({ page }) => {
  await page.goto('/ograf');
  const card = page.locator('[data-starter="Hairline"]');
  await expect(card.locator('[data-download]')).toBeEnabled();

  const downloadP = page.waitForEvent('download');
  await card.locator('[data-download]').click();
  const download = await downloadP;
  expect(download.suggestedFilename()).toBe('hairline-ograf.zip');

  const zip = await JSZip.loadAsync(await readFile((await download.path())!));
  for (const name of [
    'hairline/hairline.ograf.json',
    'hairline/graphic.mjs',
    'hairline/GUIDE.md',
    'hairline/FIELDS.md',
    'hairline/README.md',
    'hairline/lib/gsap.min.js',
  ]) {
    expect(zip.file(name), `missing ${name}`).toBeTruthy();
  }
  const manifest = JSON.parse(await zip.file('hairline/hairline.ograf.json')!.async('string')) as {
    id: string;
    main: string;
    schema: Record<string, unknown>;
  };
  expect(manifest.id).toBe('noacg-hairline');
  expect(manifest.main).toBe('graphic.mjs');
  expect(Object.keys(manifest.schema).length).toBeGreaterThan(0);

  const guide = await zip.file('hairline/GUIDE.md')!.async('string');
  expect(guide).toContain('starter guide');
  expect(guide).toContain('`f0`');
  expect(guide).toContain('updateAction');
  // The success line names the gate, because "validated" is the page's claim.
  await expect(card.locator('[data-note]')).toContainText('EBU OGraf v1 schema');
});

test('every starter comes back into the studio as an editable graphic', async ({ page }) => {
  await page.goto('/ograf');
  const read = await page.evaluate(async () => {
    const { STARTERS } = await __noacgImport('/src/ograf/starters.ts');
    const { ografTarget } = await __noacgImport('/src/export/targets/ograf.ts');
    const { importDroppedTemplate, isForeignGraphic } = await __noacgImport('/src/components/wizard/templateFile.ts');
    const out: Record<string, unknown>[] = [];
    for (const [name, variant] of STARTERS) {
      const made = variant!.create();
      const open = async (usage: 'live' | 'both') => {
        const zip = await ografTarget.build(made, { graphicUsage: usage });
        return { zip, back: await importDroppedTemplate(new File([await zip.generateAsync({ type: 'blob' })], 'starter.zip')) };
      };
      const { zip, back } = await open('live');
      const shape = ({ type, name: called, fields, settings }: typeof made) =>
        JSON.stringify({ type, called, fields: fields.map((f) => [f.field, f.title, f.value]), layer: settings.playlayer, out: settings.out });
      out.push({
        name,
        foreign: isForeignGraphic(back.template),
        stale: back.noacg?.stale,
        same: shape(back.template) === shape(made),
        // What tells NoaCG Creator that the package is ours (creator/src/elsewhere.mjs `inOurForm`).
        beside: ['css/template.css', 'js/template.js'].every((file) => Object.keys(zip.files).some((n) => n.endsWith(`/${file}`))),
        panel: Object.keys(zip.files).some((n) => n.endsWith('controlpanel.html')),
        // One for a renderer without real time would lose that on the way back, so it stays a finished package.
        both: isForeignGraphic((await open('both')).back.template),
      });
    }
    return out;
  });
  expect(read).toHaveLength(6);
  for (const one of read) expect(one).toEqual({ name: one.name, foreign: false, stale: false, same: true, beside: true, panel: false, both: true });
});

test('a renamed copy keeps its name, and a hand edit or a production\'s place keeps the package finished', async ({ page }) => {
  await page.goto('/ograf');
  const read = await page.evaluate(async () => {
    const { STARTERS } = await __noacgImport('/src/ograf/starters.ts');
    const { ografTarget } = await __noacgImport('/src/export/targets/ograf.ts');
    const { importDroppedTemplate, isForeignGraphic } = await __noacgImport('/src/components/wizard/templateFile.ts');
    const made = { ...STARTERS.get('Hairline')!.create(), name: 'House & <Ident> 2' };
    const open = async (zip: Awaited<ReturnType<typeof ografTarget.build>>) => (await importDroppedTemplate(new File([await zip.generateAsync({ type: 'blob' })], 'x.zip'))).template;
    const copy = await open(await ografTarget.build(made));
    const zip = await ografTarget.build(made);
    const [at] = Object.keys(zip.files).filter((n) => n.endsWith('/graphic.mjs'));
    const written = await zip.file(at)!.async('string');
    zip.file(at, written.replace(/\n/g, '\r\n'));
    const fromWindows = await open(zip);
    zip.file(at, written.replace('font-weight: 400', 'font-weight: 900'));
    const byHand = await open(zip);
    // The same change in a component that was given another name.
    const [manifestAt] = Object.keys(zip.files).filter((n) => n.endsWith('.ograf.json'));
    zip.file(at.replace('graphic.mjs', 'mine.mjs'), await zip.file(at)!.async('string')).remove(at);
    zip.file(manifestAt, (await zip.file(manifestAt)!.async('string')).replace('"graphic.mjs"', '"mine.mjs"'));
    const renamed = await open(zip);
    const { readPackage } = await __noacgImport('/src/bridge/bridgeApi.ts');
    const overBridge = await readPackage(await zip.generateAsync({ type: 'uint8array' }));
    const placed = await ografTarget.build(made, { appearance: { frame: { x: 40, y: 0, scale: 1.2, ox: 0, oy: 0 } } } as never);
    return {
      name: copy.name,
      foreign: [copy, fromWindows, byHand, renamed, await open(placed)].map(isForeignGraphic),
      overBridge: [overBridge.kind, overBridge.componentEdited],
    };
  });
  expect(read).toEqual({ name: 'House & <Ident> 2', foreign: [false, false, true, true, true], overBridge: ['ograf', true] });
});

test('the page and its downloads need no third-party host', async ({ page }) => {
  const attempted: string[] = [];
  await page.route(
    (url) => !['localhost', '127.0.0.1', '[::1]', '::1'].includes(url.hostname),
    (route) => {
      attempted.push(route.request().url());
      return route.abort();
    },
  );
  await page.goto('/ograf');
  await expect(page.locator('[data-preview] iframe')).toHaveCount(6);
  const downloadP = page.waitForEvent('download');
  await page.locator('[data-starter="Big Stat"] [data-download]').click();
  await downloadP;
  expect(attempted).toEqual([]);
});

test('the example plays, updates and clears with the typed words, and downloads them', async ({ page }) => {
  await page.goto('/ograf');
  const example = page.locator('[data-example]');
  const air = example.frameLocator('[data-example-preview] iframe');
  const play = example.locator('[data-example-play]');
  const update = example.locator('[data-example-update]');
  const clear = example.locator('[data-example-clear]');

  // It opens on air, with nothing to update.
  await expect(air.locator('#f0')).toHaveText('Alexandra Riva');
  await expect(clear).toBeEnabled();
  await expect(play).toBeDisabled();
  await expect(update).toBeDisabled();

  // Typing alone changes nothing on air; Enter is Update.
  const name = 'Aino </script> "Example" $& & Co';
  await example.locator('input[name="f0"]').fill(name);
  await expect(update).toBeEnabled();
  await expect(air.locator('#f0')).toHaveText('Alexandra Riva');
  await example.locator('input[name="f0"]').press('Enter');
  await expect(air.locator('#f0')).toHaveText(name);
  await expect(update).toBeDisabled();

  const visible = () => air.locator('#f0').evaluate((el) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true }));
  await clear.click();
  await expect.poll(visible).toBe(false);
  await example.locator('input[name="f1"]').fill('Head chef');
  await play.click();
  await expect.poll(visible).toBe(true);
  await expect(air.locator('#f1')).toHaveText('Head chef');

  const downloadP = page.waitForEvent('download');
  await example.locator('[data-example-download]').click();
  const download = await downloadP;
  expect(download.suggestedFilename()).toBe('hairline-ograf.zip');
  const zip = await JSZip.loadAsync(await readFile((await download.path())!));
  const manifest = JSON.parse(await zip.file('hairline/hairline.ograf.json')!.async('string')) as {
    schema: { properties: Record<string, { default: string }> };
  };
  expect(manifest.schema.properties.f0.default).toBe(name);
  expect(manifest.schema.properties.f1.default).toBe('Head chef');
  // A field left empty downloads empty, not with the example's words.
  await example.locator('input[name="f1"]').fill('');
  const emptyP = page.waitForEvent('download');
  await example.locator('[data-example-download]').click();
  const empty = await JSZip.loadAsync(await readFile((await (await emptyP).path())!));
  expect(JSON.parse(await empty.file('hairline/hairline.ograf.json')!.async('string')).schema.properties.f1.default).toBe('');
  await expect(example.locator('[data-example-note]')).toContainText('EBU OGraf v1 schema');
});
