// covers: src/export/**, src/control/**, src/templates/**
// covers: src/components/{ExportWindow,ExportSurface}.tsx
// focus
// critical: export-portability
//
// The EXPORT SCREEN and the compatibility panel it mounts. No spec asserts the panel's CONTENT yet
// (its `playout-compat` testids are unused): these specs mount it, so a crash is caught and a wrong
// VERDICT is not. That gap wants a spec, not a wider mapping.
// covers: src/components/{ExportSurface.tsx,PlayoutCompatibility.tsx}

import { test, expect, type Page } from '@playwright/test';
import { installGraphicBody } from './_graphicBody';
import { unzip, type OgrafUsageLabel } from './_ografBuild';
import { bootstrapGraphic, openExportWindow, zipExportButton } from './_create';
import JSZip from 'jszip';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import nodePath from 'node:path';
import { installDoor } from './_door';
import { relayServe, routeOrigin } from './_relay';
import { pathToFileURL } from 'node:url';
import { graphicMarker, readPageHead } from '../cli/src/playout/adapters/obs.ts';

// This file serves documents the app does not boot; they need the door too (e2e/_door.ts).
test.beforeEach(({ context }) => installDoor(context));

// The CasparCG and OGraf export targets — not just zip-structure checks: the CasparCG
// file is loaded and driven with an XML payload, and the OGraf Graphic is imported and
// taken through its load/updateAction/playAction contract.

async function createHairline(page: Page) {
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
}

async function downloadTarget(page: Page, label: string, ografUsage?: 'Live' | 'Post-production' | 'Both'): Promise<JSZip> {
  await openExportWindow(page);
  await page.locator('.issue', { hasText: label }).click();
  if (ografUsage) {
    await page.getByTestId('ograf-usage').getByText(ografUsage, { exact: true }).click();
  }
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    (await zipExportButton(page)).click(),
  ]);
  return JSZip.loadAsync(readFileSync(await download.path()));
}

/** The open graphic's OGraf package, downloaded through the export dialog. */
async function downloadOgraf(page: Page, usage?: OgrafUsageLabel): Promise<JSZip> {
  return downloadTarget(page, 'OGraf (EBU) export', usage);
}

test("a saved graphic's control entries ride into its own export, not just the show's", async ({ page }) => {
  // Entries are authored on the library RECORD (the control-panel page), never in the code, so
  // the Export panel has to read them back out at export time — otherwise the operator who built
  // up named rows downloads a panel with an empty switcher.
  await createHairline(page);
  await page.evaluate(async () => {
    const { createGraphic, newEntry } = await __noacgImport('/src/model/library.ts');
    const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
    const store = useTemplateStore.getState();
    const field = store.template.fields[0]?.field ?? 'f0';
    const { doc } = createGraphic(store.template, {
      name: store.template.name,
      entries: [
        newEntry('Anna · Presenter', { [field]: 'Anna Andersson' }),
        newEntry('Björn · Reporter', { [field]: 'Björn Berg' }),
      ],
    });
    store.setSaved({ graphicId: doc.id, dirty: false, status: 'idle' });
  });

  // EVERY package that bundles an operator page carries them: the folder one, and the two
  // single-file ones, which inline their assets but read the same entries. The CasparCG package
  // joined that list on 2026-09-04 and the entries had to come with it — a fallback panel with
  // no saved rows is a panel an operator has to retype the show into.
  for (const label of ['SPX export', 'HTML overlay (OBS / vMix)', 'CasparCG export']) {
    const zip = await downloadTarget(page, label);
    // The SPX package names it controlpanel.shtml, so SPX's template browser skips it.
    const path = Object.keys(zip.files).find((n) => /controlpanel\.s?html$/.test(n))!;
    const html = await zip.file(path)!.async('string');
    expect(html, label).toContain('Anna · Presenter');
    expect(html, label).toContain('Björn Berg');
  }
});

test('export panel offers all six targets', async ({ page }) => {
  await createHairline(page);
  await openExportWindow(page);
  for (const label of ['SPX export', 'HTML overlay (OBS / vMix)', 'H2R Graphics export', 'CasparCG export', 'OGraf (EBU) export', 'LiveOS (NetOn.Live) export']) {
    await expect(page.locator('.issue', { hasText: label })).toBeVisible();
  }
});

test('h2r: GDD fields embedded, and the play() toggle drives entrance then exit', async ({ page }) => {
  await createHairline(page);
  const zip = await downloadTarget(page, 'H2R Graphics export');
  const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir);
  expect(names.sort()).toEqual(['hairline/FIELDS.md', 'hairline/README.md', 'hairline/hairline.html']);

  const html = await zip.file('hairline/hairline.html')!.async('string');
  // The GDD block H2R parses into editable inputs — property keys match the element ids.
  // The script tag MUST carry name="graphics-data-definition": without it H2R never finds
  // the block and shows no editable fields (the bug the real-app test surfaced).
  const gddMatch = html.match(/<script name="graphics-data-definition" type="application\/json\+gdd"[^>]*>\s*([\s\S]*?)\s*<\/script>/);
  expect(gddMatch).toBeTruthy();
  const gdd = JSON.parse(gddMatch![1]);
  expect(gdd.properties.f0.label).toBe('Name');
  expect(gdd.properties.f1.label).toBe('Title');
  expect(gdd.properties.f0.gddType).toBe('single-line');
  expect(html).not.toMatch(/src=["'](?:\.\/)?js\//); // nothing external left

  // Drive it exactly like H2R: update(json string), then play() on air, play() again off air.
  const view = await page.context().newPage();
  await view.setContent(html, { waitUntil: 'load' });
  await view.evaluate(() => {
    (window as unknown as { update(raw: string): void }).update('{"f0":"H2R Works"}');
    (window as unknown as { play(): void }).play(); // toggle ON — entrance
  });
  await expect(view.locator('#f0')).toHaveText('H2R Works');
  await expect
    .poll(async () => view.locator('.lower-third').evaluate((el) => getComputedStyle(el).opacity))
    .toBe('1');
  await view.evaluate(() => (window as unknown as { play(): void }).play()); // toggle OFF — exit
  await expect
    .poll(async () => view.locator('.lower-third').evaluate((el) => getComputedStyle(el).opacity))
    .toBe('0');
  await view.close();
});

test('a single file imported and exported again carries its target scripts once', async ({ page }) => {
  // Issue #901: the composer put each target's scripts in the template's own block, the import
  // door moved that block into the JS pane, and every round trip added one more copy. Two H2R
  // toggles cancel out: the second take after a round trip ran the exit.
  await page.goto('/app');
  await page.keyboard.press('Escape');
  const files = await page.evaluate(async () => {
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const { importHtmlTemplate } = await __noacgImport('/src/model/importTemplate.ts');
    const { casparTarget } = await __noacgImport('/src/export/targets/casparcg.ts');
    const { h2rTarget } = await __noacgImport('/src/export/targets/h2r.ts');
    const { htmlOverlayTarget } = await __noacgImport('/src/export/targets/htmlOverlay.ts');
    const graphicFile = async (zip: Awaited<ReturnType<typeof casparTarget.build>>) =>
      zip.file('hairline/hairline.html')!.async('string');
    const out: Record<string, { imported: string; again: string }> = {};
    for (const target of [casparTarget, h2rTarget, htmlOverlayTarget]) {
      const first = await graphicFile(await target.build(variantById('lt01')!.create({})));
      const { template } = importHtmlTemplate('hairline.html', first);
      const again = await graphicFile(await target.build(template));
      out[target.id] = { imported: `${template.html}\n${template.js}`, again };
    }
    return out;
  });
  const marks = {
    casparcg: ['CasparCG data shim'],
    h2r: ['H2R on/off toggle'],
    'html-overlay': ['LOCAL RELAY (NoaCG)', 'Autoplay for browser sources', 'OBS EVENT (NoaCG)', 'name="noacg-graphic"'],
  } as const;
  // Only the overlay answers the OBS event, so only it carries the Bridge's marker.
  for (const id of ['casparcg', 'h2r']) expect(files[id].again, id).not.toContain('noacg-graphic"');
  for (const [id, texts] of Object.entries(marks)) {
    for (const text of texts) {
      expect(files[id].imported, `${id}: ${text} in the imported graphic`).not.toContain(text);
      expect(files[id].again.split(text).length - 1, `${id}: ${text} after a round trip`).toBe(1);
    }
  }

  // The round-tripped H2R file still toggles: on, off, and on again.
  const view = await page.context().newPage();
  await view.setContent(files.h2r.again, { waitUntil: 'load' });
  const opacity = () => view.locator('.lower-third').evaluate((el) => getComputedStyle(el).opacity);
  for (const shown of ['1', '0', '1']) {
    await view.evaluate(() => (window as unknown as { play(): void }).play());
    await expect.poll(opacity).toBe(shown);
  }
  await view.close();
});

test('export target choice is remembered as the default across reloads', async ({ page }) => {
  await createHairline(page);
  await openExportWindow(page);
  await page.locator('.issue', { hasText: 'CasparCG export' }).click();
  // Reload: the restored project opens directly (no wizard over a returning user's work);
  // the Export tab must preselect the remembered target.
  // Project autosave is intentionally debounced, so wait for the real persistence record
  // instead of racing a reload against that debounce under full-suite load.
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const { loadProject } = await __noacgImport('/src/model/project.ts');
        return loadProject()?.template.name ?? null;
      }),
    )
    .toBe('Hairline');
  await page.reload();
  await expect(page.locator('.topbar')).toBeVisible();
  await expect(page.locator('.wz-modal')).toBeHidden();
  await openExportWindow(page);
  await expect(page.locator('.issue', { hasText: 'CasparCG export' }).locator('input[type="radio"]')).toBeChecked();
});

test('html overlay: self-contained, autoplays with the Data panel values, control panel bundled', async ({ page }) => {
  await createHairline(page);
  // A custom value typed for the graphic: the store's sample data, which is what the old Data
  // panel wrote and what every field control writes - the export must bake it in.
  await page.evaluate(async () => {
    const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
    useTemplateStore.getState().setSampleValue('f0', 'Overlay Works');
  });
  const zip = await downloadTarget(page, 'HTML overlay (OBS / vMix)');
  const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir);
  expect(names.sort()).toEqual([
    'hairline/FIELDS.md',
    'hairline/GETTING-ON-AIR.md',
    'hairline/README.md',
    'hairline/Start controller.cmd',
    'hairline/controlpanel.html',
    'hairline/hairline.html',
    'hairline/payload.json',
    'hairline/relay.ps1',
    'hairline/relay.py',
    'hairline/start-controller.command',
    'hairline/start-controller.sh',
  ]);

  const html = await zip.file('hairline/hairline.html')!.async('string');
  expect(html).toContain('Autoplay for browser sources');
  expect(html).toContain('spx-control-receiver'); // the BroadcastChannel receiver is inlined
  expect(html).not.toMatch(/src=["'](?:\.\/)?js\//); // nothing external left

  // Load the exported file like OBS would: no calls from outside — it must play itself.
  const view = await page.context().newPage();
  await view.setContent(html, { waitUntil: 'load' });
  await expect(view.locator('#f0')).toHaveText('Overlay Works'); // baked value, not the default
  await expect
    .poll(async () => view.locator('.lower-third').evaluate((el) => getComputedStyle(el).opacity))
    .toBe('1'); // play() ran on load
  await view.close();
});

test('html overlay: one page to drag into OBS, alone on disk, whole on a canvas of any size (#5072)', async ({ page }, testInfo) => {
  // A dropped file gets a page the size of OBS's canvas, not the size the graphic is drawn for.
  // Editorial Desk measures in viewport units, the quiz board fits its text as it loads.
  // The credits board shrinks a long list to the page's height, which has to be the design's.
  for (const name of ['Editorial Desk', 'Arena Quiz', 'Thank You Wall']) {
    await bootstrapGraphic(page, { name });
    if (name === 'Thank You Wall') {
      await page.evaluate(async () => {
        const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
        const store = useTemplateStore.getState();
        const list = store.template.fields.find((f) => f.ftype === 'textarea')!.field;
        store.setSampleValue(list, Array.from({ length: 90 }, (_, i) => `Supporter ${i + 1}`).join('\n'));
        // A design's own code may read the page's size as it loads.
        store.applyTemplate({ ...store.template, js: `${store.template.js}\nwindow.sizeAtLoad = innerWidth + ' x ' + innerHeight;\n` });
      });
    }
    await openExportWindow(page, 'HTML overlay (OBS / vMix)');
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /Validate & download/ }).click(),
    ]);
    expect(download.suggestedFilename()).toBe(`${name.toLowerCase().replaceAll(' ', '_')}.html`);
    await expect(page.getByTestId('export-window').locator('p.status-ok').first()).toContainText('Drag the file into OBS');
    await page.keyboard.press('Escape');
    const file = testInfo.outputPath(name, download.suggestedFilename());
    await download.saveAs(file);

    const boxes = async (width: number, height: number) => {
      const view = await page.context().newPage();
      await view.setViewportSize({ width, height });
      const beside: string[] = [];
      view.on('request', (r) => { if (!r.url().startsWith('data:') && r.url() !== pathToFileURL(file).href) beside.push(r.url()); });
      await view.goto(pathToFileURL(file).href, { waitUntil: 'load' });
      // At rest: every finite entrance at its end, and what never ends at its first frame.
      await view.evaluate(async () => {
        await document.fonts.ready;
        await new Promise((r) => setTimeout(r, 300));
        const { gsap } = window as unknown as { gsap: { globalTimeline: { getChildren(a: boolean, b: boolean, c: boolean): { totalDuration(): number; progress(n: number): { pause(): void } }[] } } };
        for (const t of gsap.globalTimeline.getChildren(false, true, true)) t.progress(t.totalDuration() > 1e6 ? 0 : 1).pause();
      });
      if (name === 'Thank You Wall') expect(await view.evaluate(() => (window as unknown as { sizeAtLoad: string }).sizeAtLoad)).toBe('1920 x 1080');
      const seen = await view.evaluate(() => {
        // The drawn boxes, off the picture itself: a rect read answers in the design's own pixels.
        const on = new DOMMatrix(getComputedStyle(document.documentElement).transform);
        return [...document.body.querySelectorAll<HTMLElement>('*')]
          .filter((el) => el.getClientRects().length)
          .map((el) => { const r = el.getBoundingClientRect(); return [r.x * on.a + on.e, r.y * on.d + on.f, r.width * on.a, r.height * on.d]; });
      });
      await view.close();
      expect(beside, `${name} asked for something beside it`).toEqual([]);
      return seen;
    };
    const own = await boxes(1920, 1080);
    expect(own.some(([, , w]) => w > 400)).toBe(true);
    // A smaller canvas, a larger one, and one of another shape, where the picture sits centred.
    for (const [width, height, s, dy] of [[1280, 720, 2 / 3, 0], [2560, 1440, 4 / 3, 0], [1080, 1920, 0.5625, 656.25]]) {
      const got = await boxes(width, height);
      const off = got.flatMap((b, i) => b.map((v, k) => Math.abs(v - (own[i][k] * s + (k === 1 ? dy : 0)))));
      expect(got.length).toBe(own.length);
      expect(Math.max(...off), `${name} at ${width} x ${height}`).toBeLessThan(1.5);
    }
  }
});

test('html overlay: a graphic that reads a file beside it says so and comes as the zip', async ({ page }) => {
  await createHairline(page);
  await page.evaluate(async () => {
    const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
    const store = useTemplateStore.getState();
    store.applyTemplate({ ...store.template, html: store.template.html.replace('</head>', '<meta name="noacg-data-file" content="results.csv" data-rows="f1"></head>') });
  });
  await openExportWindow(page, 'HTML overlay (OBS / vMix)');
  await expect(page.getByTestId('one-file-refusal')).toHaveText('This graphic reads results.csv beside it, so it comes as a zip.');
  await expect(page.getByTestId('export-with-panel')).toHaveCount(0);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /Validate & download/ }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('hairline_html-overlay.zip');
});

test('html overlay: a timed graphic whose entrance loops forever still holds for its out time (#1347)', async ({ page }) => {
  await page.goto('/app');
  // tk01's marquee is a repeat: -1 tween inside the entrance, so GSAP reports the entrance as
  // ~1e10 s. The automatic Out used to be scheduled at that plus the hold, past setTimeout's
  // 32-bit limit, which the browser wraps to an arbitrary time: the strip never left.
  const html = await page.evaluate(async () => {
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const { htmlOverlayTarget } = await __noacgImport('/src/export/targets/htmlOverlay.ts');
    const template = variantById('tk01')!.create({});
    template.settings = { ...template.settings, out: '2000' };
    const zip = await htmlOverlayTarget.build(template, {});
    const file = Object.keys(zip.files).find((n) => /\/[^/]+\.html$/.test(n) && !n.endsWith('controlpanel.html'))!;
    return zip.file(file)!.async('string');
  });
  const view = await page.context().newPage();
  await view.setContent(html, { waitUntil: 'load' });
  // The strip that fades in, so "on air" means the entrance has settled.
  const opacity = () => view.locator('.ticker-box').evaluate((el) => Number(getComputedStyle(el).opacity));
  await expect.poll(opacity).toBe(1); // on air…
  await view.waitForTimeout(1000);
  expect(await opacity(), 'still on air halfway through the hold').toBe(1);
  // …then the hold expires and it leaves by itself.
  await expect.poll(opacity, { timeout: 6000 }).toBeLessThan(0.1);
  await view.close();
});

test('html overlay: a timed ticker keeps its live speed control (#3534)', async ({ page }) => {
  await page.goto('/app');
  // The out timer used to measure the entrance by building it a second time after play(). On a
  // ticker that rebuild pointed the live speed control at its own throwaway tween and killed it,
  // so a speed change on air reached nothing while the strip kept its old pace.
  const { html, speedField } = await page.evaluate(async () => {
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const { htmlOverlayTarget } = await __noacgImport('/src/export/targets/htmlOverlay.ts');
    const template = variantById('tk01')!.create({});
    template.settings = { ...template.settings, out: '60000' };
    const zip = await htmlOverlayTarget.build(template, {});
    const file = Object.keys(zip.files).find((n) => /\/[^/]+\.html$/.test(n) && !n.endsWith('controlpanel.html'))!;
    const speed = template.fields.find((f: { title?: string }) => /speed/i.test(f.title ?? ''))!;
    return { html: await zip.file(file)!.async('string'), speedField: speed.field as string };
  });
  const view = await page.context().newPage();
  // A paused clock, so the travel is timed on virtual time only.
  await view.clock.install({ time: new Date('2026-10-11T12:00:00Z') });
  await view.clock.pauseAt(new Date('2026-10-11T12:00:01Z'));
  await view.setContent(html, { waitUntil: 'load' });
  await view.clock.runFor(1_000);
  expect(await view.locator('.ticker-box').evaluate((el) => Number(getComputedStyle(el).opacity))).toBe(1);
  // Pixels the track travels in half a second, read off its live transform.
  const trackX = () => view.evaluate(() => new DOMMatrix(getComputedStyle(document.getElementById('ticker-track')!).transform).m41);
  const travel = async () => {
    const from = await trackX();
    await view.clock.runFor(500);
    return Math.abs((await trackX()) - from);
  };
  const before = await travel();
  expect(before).toBeGreaterThan(10);
  await view.evaluate((id) => (window as unknown as { update(d: string): void }).update(JSON.stringify({ [id]: '400' })), speedField);
  const after = await travel();
  expect(after, `travel per half second: ${before.toFixed(0)}px before, ${after.toFixed(0)}px after 400%`).toBeGreaterThan(before * 2.5);
  await view.close();
});

test('html overlay: a timed lower third leaves after its entrance plus the hold, its entrance built once (#3534)', async ({ page }) => {
  await page.goto('/app');
  const html = await page.evaluate(async () => {
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const { htmlOverlayTarget } = await __noacgImport('/src/export/targets/htmlOverlay.ts');
    const template = variantById('lt01')!.create({});
    template.settings = { ...template.settings, out: '1500' };
    const zip = await htmlOverlayTarget.build(template, {});
    return zip.file('hairline/hairline.html')!.async('string');
  });
  const view = await page.context().newPage();
  // A paused clock, so the hold is timed on virtual time only.
  await view.clock.install({ time: new Date('2026-10-11T12:00:00Z') });
  await view.clock.pauseAt(new Date('2026-10-11T12:00:01Z'));
  // Count the entrance builds and the exits, and keep the length of the entrance on air.
  await view.setContent(html.replace(/<\/body>/i, `<script>
window.counts = { builds: 0, stops: 0, entrance: 0 };
var countedBuild = window.buildInTimeline, countedStop = window.stop;
window.buildInTimeline = function () { var tl = countedBuild.apply(this, arguments); counts.builds++; if (tl) counts.entrance = tl.duration(); return tl; };
window.stop = function () { counts.stops++; return countedStop.apply(this, arguments); };
</script></body>`), { waitUntil: 'load' });
  const counts = () => view.evaluate(() => (window as unknown as { counts: { builds: number; stops: number; entrance: number } }).counts);
  await expect.poll(async () => (await counts()).builds).toBe(1);
  const entranceMs = (await counts()).entrance * 1000;
  expect(entranceMs, 'lt01 has an entrance, so the hold visibly starts after it').toBeGreaterThan(200);
  await view.clock.runFor(entranceMs + 1500 - 100);
  expect(await counts(), 'still on air before entrance plus hold').toMatchObject({ builds: 1, stops: 0 });
  await view.clock.runFor(200);
  expect(await counts(), 'left by itself after entrance plus hold').toMatchObject({ builds: 1, stops: 1 });
  await view.close();
});

test('html overlay under OBS: the entrance waits for program and plays again on the next cut', async ({ page }) => {
  // OBS loads a browser source when the scene collection opens, so a load-time entrance ran off
  // air (docs/OBS_ON_A_REAL_HOST.md §2). Under OBS the overlay follows obsSourceActiveChanged, and
  // OBS sends no event for the state a page loads in, so it starts from document.visibilityState.
  await page.goto('/app');
  const html = await page.evaluate(async () => {
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const { htmlOverlayTarget } = await __noacgImport('/src/export/targets/htmlOverlay.ts');
    const zip = await htmlOverlayTarget.build(variantById('lt01')!.create({}));
    return zip.file('hairline/hairline.html')!.async('string');
  });
  // A stand-in for obs-browser: window.obsstudio, and a visibilityState the test sets.
  const underObs = (visible: boolean) =>
    html.replace(
      /<head>/i,
      `<head><script>window.obsstudio = { pluginVersion: '2.26.9' };
Object.defineProperty(document, 'visibilityState', { configurable: true, get: function () { return '${visible ? 'visible' : 'hidden'}'; } });</script>`,
    );
  const opacity = (view: Page) => view.locator('.lower-third').evaluate((el) => getComputedStyle(el).opacity);
  const countPagePlays = (view: Page) =>
    view.evaluate(() => {
      const w = window as unknown as { play(): void; plays: number };
      const play = w.play;
      w.plays = 0;
      w.play = function () {
        w.plays++;
        play();
      };
    });
  const plays = (view: Page) => view.evaluate(() => (window as unknown as { plays: number }).plays);
  const active = (view: Page, on: boolean) =>
    view.evaluate((on) => window.dispatchEvent(new CustomEvent('obsSourceActiveChanged', { detail: { active: on } })), on);

  // Loaded in a scene that is not on air: nothing plays until the source goes on program.
  const view = await page.context().newPage();
  await view.setContent(underObs(false), { waitUntil: 'load' });
  await countPagePlays(view);
  await view.waitForTimeout(600);
  expect(await plays(view)).toBe(0);
  expect(await opacity(view)).not.toBe('1');
  await active(view, true);
  await expect.poll(() => opacity(view)).toBe('1');
  expect(await plays(view)).toBe(1);
  await active(view, true); // a repeat is not a second take
  expect(await plays(view)).toBe(1);
  // Off program it resets, and the next cut plays the entrance again.
  await active(view, false);
  await expect.poll(() => opacity(view)).toBe('0');
  await active(view, true);
  await expect.poll(() => opacity(view)).toBe('1');
  expect(await plays(view)).toBe(2);
  await view.close();

  // Loaded shown: it plays at once, with no event. If that was only a studio-mode preview, the
  // take to program is the first active event, and it plays the entrance again, on air.
  const shown = await page.context().newPage();
  await shown.setContent(underObs(true), { waitUntil: 'load' });
  await expect.poll(() => opacity(shown)).toBe('1');
  await countPagePlays(shown);
  await active(shown, true);
  expect(await plays(shown)).toBe(1);
  // Once the operator stops it from the panel, cuts no longer move it.
  await shown.evaluate(() => (window as unknown as { stop(): void }).stop());
  await expect.poll(() => opacity(shown)).toBe('0');
  await active(shown, false);
  await active(shown, true);
  await shown.waitForTimeout(600);
  expect(await plays(shown)).toBe(1);
  expect(await opacity(shown)).toBe('0');
  await shown.close();

  // Outside OBS nothing changed: it plays on load.
  const plain = await page.context().newPage();
  await plain.setContent(html, { waitUntil: 'load' });
  await expect.poll(() => opacity(plain)).toBe('1');
  await plain.close();
});

test("html overlay in OBS: NoaCG Bridge's noacg event takes, updates and clears it, for its own name and stream only (bridge-obs-adapter AC-4)", async ({ page }, testInfo) => {
  // The Bridge drives a NoaCG graphic inside OBS through obs-browser's emit_event, which reaches
  // every browser source page as a CustomEvent on window (docs/work-specs/bridge-obs-adapter/spec.md).
  await page.goto('/app');
  await page.keyboard.press('Escape');
  const built = await page.evaluate(async () => {
    const { variantById, variantsFor } = await __noacgImport('/src/templates/catalog.ts');
    const { htmlOverlayTarget } = await __noacgImport('/src/export/targets/htmlOverlay.ts');
    const { createGraphic } = await __noacgImport('/src/model/library.ts');
    const shows = await __noacgImport('/src/model/shows.ts');
    const { buildShowZipFor } = await __noacgImport('/src/export/showExport.ts');
    const file = async (zip: Awaited<ReturnType<typeof htmlOverlayTarget.build>>, path: string) => zip.file(path)!.async('string');
    const single = await file(await htmlOverlayTarget.build(variantById('lt01')!.create({})), 'hairline/hairline.html');
    const settled = await file(await htmlOverlayTarget.build(variantById('lt01')!.create({}), { settled: true }), 'hairline/hairline.html');
    const tpl = variantsFor('lower-third')[0].create({});
    const { doc } = createGraphic(tpl, { name: 'Strap' });
    const show = shows.createShowNamed('Obs Event Show');
    shows.addGraphicToShow(show.id, tpl, { graphicId: doc!.id });
    const zip = await buildShowZipFor(shows.loadShows().find((s) => s.id === show.id)!, 'html-overlay');
    const manifest = JSON.parse(await zip.file('obs_event_show/payload.json')!.async('string')) as { graphics: { file: string; name: string }[] };
    const showGraphic = await file(zip, `obs_event_show/${manifest.graphics[0].file}`);
    return { single, settled, showGraphic, showName: manifest.graphics[0].name };
  });

  // OBS's Local file source: the file on disk, read by the Bridge's own marker reader.
  const onDisk = (name: string, html: string) => {
    const path = testInfo.outputPath(name);
    mkdirSync(nodePath.dirname(path), { recursive: true });
    writeFileSync(path, html);
    return path;
  };
  const singlePath = onDisk('hairline.html', built.single);
  const settledPath = onDisk('settled/hairline.html', built.settled);
  const showPath = onDisk('show/strap.html', built.showGraphic);
  expect(graphicMarker(await readPageHead(singlePath, true, 1000))).toBe('Hairline');
  expect(graphicMarker(await readPageHead(showPath, true, 1000))).toBe(built.showName);
  
  type Envelope = { v: number; graphic: string; stream?: string; msgs: unknown[] };
  const emit = (view: Page, detail: Envelope) =>
    view.evaluate((d) => window.dispatchEvent(new CustomEvent('noacg', { detail: d })), detail);
  const active = (view: Page, on: boolean) =>
    view.evaluate((on) => window.dispatchEvent(new CustomEvent('obsSourceActiveChanged', { detail: { active: on } })), on);
  const opacity = (view: Page) => view.locator('.lower-third').evaluate((el) => getComputedStyle(el).opacity);
  const text = (view: Page) => view.locator('#f0').textContent();
  // A stand-in for obs-browser: window.obsstudio, and a source that is not shown.
  const obsPage = async (early?: Envelope) => {
    const view = await page.context().newPage();
    await view.addInitScript((early) => {
      (window as unknown as { obsstudio: unknown }).obsstudio = { pluginVersion: '2.26.9' };
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      // A take that lands while the page is still starting (after its scripts, before load).
      if (early) document.addEventListener('DOMContentLoaded', () => window.dispatchEvent(new CustomEvent('noacg', { detail: early })));
    }, early ?? null);
    return view;
  };
  const send = (graphic: string, ...msgs: unknown[]): Envelope => ({ v: 1, graphic, msgs });
  const take = (graphic: string, f0: string, stream?: string): Envelope => ({ v: 1, graphic, stream, msgs: [{ t: 'update', data: { f0 } }, { t: 'play' }] });

  // The single overlay, hidden in OBS: the take plays it with the Bridge's value.
  const view = await obsPage();
  await view.goto(pathToFileURL(singlePath).href, { waitUntil: 'load' });
  await view.evaluate(() => {
    const w = window as unknown as { play(): void; next(): void; plays: number; nexts: number };
    const play = w.play;
    const next = w.next;
    w.plays = 0;
    w.nexts = 0;
    w.play = function () { w.plays++; play(); };
    w.next = function () { w.nexts++; if (typeof next === 'function') next(); };
  });
  const count = (key: 'plays' | 'nexts') => view.evaluate((k) => (window as unknown as Record<string, number>)[k], key);
  await view.waitForTimeout(400);
  expect(await opacity(view)).not.toBe('1');
  await emit(view, take('Hairline', 'From OBS'));
  await expect.poll(() => text(view)).toBe('From OBS');
  await expect.poll(() => opacity(view)).toBe('1');
  expect(await count('plays')).toBe(1);
  // Another graphic's message, or the preview stream's, changes nothing here.
  await emit(view, send('Other', { t: 'update', data: { f0: 'Wrong graphic' } }, { t: 'stop' }));
  await emit(view, { v: 1, graphic: 'Hairline', stream: 'preview', msgs: [{ t: 'update', data: { f0: 'Wrong stream' } }, { t: 'stop' }] });
  await emit(view, { v: 2, graphic: 'Hairline', msgs: [{ t: 'stop' }] });
  expect(await text(view)).toBe('From OBS');
  expect(await opacity(view)).toBe('1');
  // The take handed it to the operator: OBS showing the source does not play it again.
  await active(view, true);
  expect(await count('plays')).toBe(1);
  // Update and next.
  await emit(view, send('Hairline', { t: 'update', data: { f0: 'Updated' } }));
  await expect.poll(() => text(view)).toBe('Updated');
  await emit(view, send('Hairline', { t: 'next' }));
  expect(await count('nexts')).toBe(1);
  // Out (and clear, which sends the same stop before hiding the source): it leaves, and OBS's cuts
  // no longer bring it back.
  await emit(view, send('Hairline', { t: 'stop' }));
  await expect.poll(() => opacity(view)).toBe('0');
  await active(view, false);
  await active(view, true);
  await view.waitForTimeout(400);
  expect(await opacity(view)).toBe('0');
  expect(await count('plays')).toBe(1);
  // Taken again after the clear: the entrance runs from rest, with the new value.
  await emit(view, take('Hairline', 'Again'));
  await expect.poll(() => text(view)).toBe('Again');
  await expect.poll(() => opacity(view)).toBe('1');
  expect(await count('plays')).toBe(2);
  await view.close();

  // A take that arrives while the page starts is held until the baked values are in, so the
  // Bridge's value wins, and it is the operator's from then on. The same for the settled variant.
  for (const path of [singlePath, settledPath]) {
    const early = await obsPage(take('Hairline', 'Early'));
    await early.goto(pathToFileURL(path).href, { waitUntil: 'load' });
    await expect.poll(() => text(early), path).toBe('Early');
    await expect.poll(() => opacity(early), path).toBe('1');
    await active(early, true);
    await early.waitForTimeout(400);
    expect(await text(early), path).toBe('Early');
    await early.close();
  }

  // A production package's graphic, addressed by stream: each instance takes its own stream only.
  const program = await obsPage();
  await program.goto(`${pathToFileURL(showPath).href}?stream=program`, { waitUntil: 'load' });
  const preview = await obsPage();
  await preview.goto(`${pathToFileURL(showPath).href}?stream=preview`, { waitUntil: 'load' });
  await program.waitForTimeout(400);
  expect(await opacity(program)).toBe('0'); // managed: it waits for commands
  await emit(program, take(built.showName, 'Ann', 'preview'));
  await emit(program, take('Hairline', 'Ann'));
  await program.waitForTimeout(200);
  expect(await opacity(program)).toBe('0');
  await emit(program, take(built.showName, 'Ann'));
  await expect.poll(() => text(program)).toBe('Ann');
  await expect.poll(() => opacity(program)).toBe('1');
  await emit(preview, take(built.showName, 'Ann'));
  await preview.waitForTimeout(200);
  expect(await opacity(preview)).toBe('0');
  // A preview instance is silent, also from a local file where the relay block does not run.
  expect(await preview.evaluate(() => (window as unknown as { noacgSoundMode?: string }).noacgSoundMode)).toBe('silent');
  expect(await program.evaluate(() => (window as unknown as { noacgSoundMode?: string }).noacgSoundMode)).not.toBe('silent');
  await emit(preview, take(built.showName, 'Ben', 'preview'));
  await expect.poll(() => text(preview)).toBe('Ben');
  await expect.poll(() => opacity(preview)).toBe('1');
  await emit(program, send(built.showName, { t: 'stop' }));
  await expect.poll(() => opacity(program)).toBe('0');
  await program.close();
  await preview.close();
});

test('html overlay, settled (OBS scene fallback): at rest from load, no entrance, no automatic Out, deaf to OBS (obs-scenes OS3 AC-12)', async ({ page }) => {
  await page.goto('/app');
  const build = (settled: boolean) =>
    page.evaluate(async (settled) => {
      const { variantById } = await __noacgImport('/src/templates/catalog.ts');
      const { htmlOverlayTarget } = await __noacgImport('/src/export/targets/htmlOverlay.ts');
      const template = variantById('lt01')!.create({});
      // An automatic Out after half a second: a settled file never takes it.
      template.settings = { ...template.settings, out: '500' };
      const zip = await htmlOverlayTarget.build(template, { settled, sampleData: { f0: 'SETTLED NAME' } });
      return zip.file('hairline/hairline.html')!.async('string');
    }, settled);
  // Every frame from the first: whether the graphic shows, and whether an animation with an end (an
  // entrance) is running then, under a stand-in for obs-browser that loads the page in a scene not
  // on air.
  const harness = (html: string) =>
    html.replace(
      /<head>/i,
      `<head><script>window.obsstudio = { pluginVersion: '2.26.9' };
Object.defineProperty(document, 'visibilityState', { configurable: true, get: function () { return 'hidden'; } });
window.frames_ = [];
(function sample() {
  var el = document.querySelector('.lower-third');
  var running = 0;
  var kids = window.gsap ? window.gsap.globalTimeline.getChildren(true, true, false) : [];
  for (var i = 0; i < kids.length; i++) if (kids[i].isActive() && kids[i].totalDuration() < 1e9) running++;
  if (el && getComputedStyle(el).opacity !== '0') window.frames_.push(running);
  requestAnimationFrame(sample);
})();</script>`,
    );
  /** Frames drawn while the graphic showed with an animation that has an end still running. */
  const entranceFrames = (view: Page) => view.evaluate(() => (window as unknown as { frames_: number[] }).frames_.filter((n) => n > 0).length);
  const opacity = (view: Page) => view.locator('.lower-third').evaluate((el) => getComputedStyle(el).opacity);
  const obs = (view: Page, type: string, detail: Record<string, boolean>) =>
    view.evaluate(([type, detail]) => window.dispatchEvent(new CustomEvent(type as string, { detail })), [type, detail] as const);

  // Today's file, for contrast: under OBS, loaded off air, it waits for program; on program it enters,
  // and the frames show it, which is what makes the frame check below mean something.
  const plain = await page.context().newPage();
  await plain.setContent(harness(await build(false)), { waitUntil: 'load' });
  await plain.waitForTimeout(400);
  expect(await opacity(plain)).not.toBe('1');
  await obs(plain, 'obsSourceActiveChanged', { active: true });
  await expect.poll(() => opacity(plain)).toBe('1');
  await expect.poll(() => entranceFrames(plain), { message: 'an entrance is seen frame by frame' }).toBeGreaterThan(0);
  await plain.close();

  const settled = await build(true);
  expect(settled).toContain('Settled autoplay for an OBS scene fallback');
  const view = await page.context().newPage();
  await view.setContent(harness(settled), { waitUntil: 'load' });
  // On air from load, though OBS has said nothing, with the exported value.
  await expect.poll(() => opacity(view)).toBe('1');
  await expect(view.locator('body')).toContainText('SETTLED NAME');
  // No frame of an entrance: whenever it shows, nothing with an end is still running.
  await view.waitForTimeout(500);
  expect(await entranceFrames(view), 'no frame of an entrance').toBe(0);
  // OBS hiding it, showing it, taking it off program: nothing moves. No automatic Out either.
  await obs(view, 'obsSourceActiveChanged', { active: false });
  await obs(view, 'obsSourceVisibleChanged', { visible: false });
  await obs(view, 'obsSourceActiveChanged', { active: true });
  await view.waitForTimeout(1500);
  expect(await opacity(view)).toBe('1');
  // A Stop and a Play from the panel: the play is settled too, with no frame of an entrance.
  await view.evaluate(() => (window as unknown as { stop(): void }).stop());
  await expect.poll(() => opacity(view)).toBe('0');
  await view.evaluate(() => {
    (window as unknown as { frames_: number[] }).frames_ = [];
    (window as unknown as { play(): void }).play();
  });
  await expect.poll(() => opacity(view)).toBe('1');
  await view.waitForTimeout(500);
  expect(await entranceFrames(view)).toBe(0);
  await view.close();

  // ON DEMAND (obs-scene-operations AC-8, "Compatibility"): settled the same way, but off from load,
  // so an outage fallback shows the scene's ready look. A play from the panel brings it on settled.
  const offFile = await page.evaluate(async () => {
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const { htmlOverlayTarget } = await __noacgImport('/src/export/targets/htmlOverlay.ts');
    const zip = await htmlOverlayTarget.build(variantById('lt01')!.create({}), { settled: 'off', sampleData: { f0: 'ON DEMAND NAME' } });
    return zip.file('hairline/hairline.html')!.async('string');
  });
  const off = await page.context().newPage();
  await off.setContent(harness(offFile), { waitUntil: 'load' });
  await off.waitForTimeout(800);
  expect(await opacity(off), 'an on-demand file stays off from load').not.toBe('1');
  await obs(off, 'obsSourceActiveChanged', { active: true });
  await off.waitForTimeout(500);
  expect(await opacity(off), 'and OBS showing it does not bring it on').not.toBe('1');
  await off.evaluate(() => (window as unknown as { play(): void }).play());
  await expect.poll(() => opacity(off)).toBe('1');
  await expect(off.locator('body')).toContainText('ON DEMAND NAME');
  await off.waitForTimeout(500);
  expect(await entranceFrames(off)).toBe(0);
  await off.close();

  // The production export: a scene's base graphic starts settled, its on-demand one off, and the
  // README says which.
  const show = await page.evaluate(async () => {
    const { variantsFor } = await __noacgImport('/src/templates/catalog.ts');
    const { createGraphic } = await __noacgImport('/src/model/library.ts');
    const shows = await __noacgImport('/src/model/shows.ts');
    const { buildShowZipFor, settledLoads } = await __noacgImport('/src/export/showExport.ts');
    const { loadGraphics } = await __noacgImport('/src/model/library.ts');
    const { measureExportAppearances } = await __noacgImport('/src/components/home/exportAppearances.ts');
    const made = shows.createShowNamed('Fallback Show');
    // Each its own template name: the pool and the package name a graphic by it.
    for (const name of ['Base Strap', 'Promo Strap']) {
      const tpl = { ...variantsFor('lower-third')[0].create({}), name };
      const { doc } = createGraphic(tpl, { name });
      shows.addGraphicToShow(made.id, tpl, { graphicId: doc!.id });
    }
    const record = shows.loadShows().find((s) => s.id === made.id)!;
    const folder = shows.addFolderFromSelection(made.id, record.cues!.map((c) => c.id), 'Desk').folderId!;
    shows.setFolderObsScene(made.id, folder, true);
    shows.setShowObsScenes(made.id, true);
    shows.setGraphicSceneRole(made.id, record.graphics[1].id, 'on-demand');
    // The show's own words: one typed on the cue, one a connected field holds.
    shows.updateShowCue(made.id, record.cues![0].id, { values: { ...record.cues![0].values, f0: 'Typed On The Cue', f1: 'Prepared Title' } });
    // Placed against the right of the safe area, so its place depends on how wide its words are.
    shows.setGraphicAdjust(made.id, record.graphics[0].id, { v: 1, place: 'br' } as never);
    const fresh = shows.loadShows().find((s) => s.id === made.id)!;
    const bound = { 'Base Strap': { f1: 'A </script> <b>Title</b> long enough to be the widest line of the whole graphic' } };
    const appearances = await measureExportAppearances(fresh, 'html-overlay', settledLoads(fresh, loadGraphics(), bound));
    const zip = await buildShowZipFor(fresh, 'html-overlay', { settledScenes: true, bound, appearances });
    const manifest = JSON.parse(await zip.file('fallback_show/payload.json')!.async('string')) as { graphics: { file: string; name: string; source: string }[] };
    const fileOf = (name: string) => zip.file(`fallback_show/${manifest.graphics.find((g) => g.name === name)!.file}`)!.async('string');
    return { dx: (appearances!.graphics[fresh.graphics[0].id] as { frame: { dx: number } }).frame.dx, sources: manifest.graphics.map((g) => g.source), guide: await zip.file('fallback_show/GETTING-ON-AIR.md')!.async('string'), base: await fileOf('Base Strap'), promo: await fileOf('Promo Strap'), readme: await zip.file('fallback_show/README.md')!.async('string') };
  });
  expect(show.base).toContain('Settled autoplay for an OBS scene fallback');
  expect(show.base).not.toContain('ON DEMAND');
  // It loads with the cue's words and the connected values, not the design's sample text.
  const fallback = await page.context().newPage();
  await fallback.setViewportSize({ width: 1920, height: 1080 });
  await fallback.setContent(show.base);
  await expect(fallback.locator('#f0')).toHaveText('Typed On The Cue');
  await expect(fallback.locator('#f1')).toHaveText(/^A <\/script> <b>Title<\/b> long enough/);
  // Its place was measured with these words: they end at the safe area's edge, 120 px in
  // (a baked file reports its boxes where the design has them, before the move).
  const rightEdge = () => fallback.locator('#f1').evaluate((el) => {
    const words = document.createRange();
    words.selectNodeContents(el);
    return words.getBoundingClientRect().right;
  });
  await expect.poll(async () => Math.abs((await rightEdge()) + show.dx - 1800), { message: 'the right edge of the words' }).toBeLessThan(3);
  await fallback.close();
  expect(show.promo).toContain('Settled autoplay for an OBS scene fallback');
  expect(show.promo).toContain('ON DEMAND');
  // A fallback file has no address that waits, so the guide sets it apart (#4154).
  expect(show.sources).toEqual(['base_strap/base_strap.html', 'promo_strap/promo_strap.html']);
  expect(show.guide).toContain('OBS scene fallback files');
  expect(show.readme).toMatch(/- Desk: \S+\.html, \S+\.html \(on demand: starts off\)/);
});

test('casparcg: one self-contained html that speaks JSON and CasparCG XML', async ({ page }) => {
  await createHairline(page);
  const zip = await downloadTarget(page, 'CasparCG export');
  const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir);
  expect(names.sort()).toEqual([
    'hairline/FIELDS.md',
    'hairline/GETTING-ON-AIR.md',
    'hairline/README.md',
    // The fallback operator page, and the graphic answers it. A CasparCG server drives through
    // its own client and needs neither — but this package is also what a room is left holding
    // when the playout machine is not there, and until 2026-09-04 the panel was simply absent,
    // so nothing could pair with a CasparCG export at all.
    'hairline/controlpanel.html',
    'hairline/hairline.html',
  ]);

  // FIELDS.md is what makes a CasparCG client usable: the client sends ids, and only the
  // package can say which id is the name and which the title (acceptance round 2, 2026-08-05).
  const fields = await zip.file('hairline/FIELDS.md')!.async('string');
  expect(fields).toContain('| `f0` | Name |');
  expect(fields).toContain('| `f1` | Title |');
  expect(fields).toContain('<componentData id="f0">');
  // The CasparCG CLIENT's own walkthrough, carrying THIS graphic's name, layer and defaults —
  // a student who has never sent a CG command cannot turn `CG 1-20 ADD …` into "which box do
  // I type the name in" (owner, 2026-08-05: they use the default CasparCG Client).
  expect(fields).toContain('## In the CasparCG Client');
  expect(fields).toContain('locate\n   `hairline`');
  expect(fields).toMatch(/Set the video layer to \d+/);
  // The key/value grid is pre-filled from this graphic's own defaults, keyed by ID.
  expect(fields).toMatch(/\| Key \| Value \|/);
  expect(fields).toMatch(/\| `f0` \| .+ \|/);
  // The AMCP form survives below it — another client, a script, a bug report.
  expect(fields).toContain('CasparCG classic XML');
  // And the guide only ever describes what is actually in the folder — a CasparCG package
  // carries no relay on purpose, so it must not name the overlay flavour's launcher.
  const guide = await zip.file('hairline/GETTING-ON-AIR.md')!.async('string');
  expect(guide).toContain('FIELDS.md');
  expect(guide).not.toContain('Start controller.cmd');

  const html = await zip.file('hairline/hairline.html')!.async('string');
  expect(html).toContain('CasparCG data shim');
  expect(html).not.toMatch(/src=["'](?:\.\/)?js\//); // nothing external left
  // …and the receiver the bundled panel talks to, on the channel the panel was built for.
  expect(html).toContain('spx-control-receiver');
  expect(html).toContain("new BroadcastChannel('spx-control-hairline')");
  const casparPanel = await zip.file('hairline/controlpanel.html')!.async('string');
  expect(casparPanel).toContain('spx-control-hairline');

  // Load the exported file for real and drive it like a CasparCG server would.
  const view = await page.context().newPage();
  await view.setContent(html, { waitUntil: 'load' });
  await view.evaluate(() => {
    (window as unknown as { update(raw: string): void }).update(
      '<templateData><componentData id="f0"><data id="text" value="Caspar Works"/></componentData></templateData>',
    );
    (window as unknown as { play(): void }).play();
  });
  await expect(view.locator('#f0')).toHaveText('Caspar Works');
  await expect
    .poll(async () => view.locator('.lower-third').evaluate((el) => getComputedStyle(el).opacity))
    .toBe('1');
  await view.close();
});

test('spx: the folder package plays like a host drives it, and a late update never hides it', async ({ page }) => {
  // The coverage gap behind the student-release acceptance failure: the SPX FOLDER package
  // was asserted on (files, references) but never PLAYED. Drive it in the host's order —
  // update, play, then another update landing mid-air (SPX's webplayout updates whenever the
  // operator edits) — and require the graphic to still be on screen afterwards.
  await createHairline(page);
  const zip = await downloadTarget(page, 'SPX export');
  const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir);
  // The template file carries the graphic's own name (an SPX rundown lists files; index.html
  // listed every NoaCG template as "index"), and the on-air guide travels in the package.
  expect(names).toContain('hairline/hairline.html');
  expect(names).toContain('hairline/GETTING-ON-AIR.md');
  expect(names.filter((n) => n.endsWith('index.html'))).toEqual([]);

  // Inline the external refs so the folder package plays inside setContent.
  const inline = (src: string) => src.replace(/<\/script>/gi, '<\\/script>');
  const css = await zip.file('hairline/css/template.css')!.async('string');
  const js = await zip.file('hairline/js/template.js')!.async('string');
  const gsap = await zip.file('hairline/js/gsap.min.js')!.async('string');
  const html = (await zip.file('hairline/hairline.html')!.async('string'))
    .replace(/<link[^>]*href=["'](?:\.\/)?css\/template\.css["'][^>]*>/i, `<style>${css}</style>`)
    .replace(/<script[^>]*src=["'](?:\.\/)?js\/gsap\.min\.js["'][^>]*><\/script>/i, () => `<script>${inline(gsap)}</script>`)
    .replace(/<script[^>]*src=["'](?:\.\/)?js\/template\.js["'][^>]*><\/script>/i, () => `<script>${inline(js)}</script>`);

  const view = await page.context().newPage();
  await view.setContent(html, { waitUntil: 'load' });
  const opacity = () => view.locator('.lower-third').evaluate((el) => getComputedStyle(el).opacity);
  await view.evaluate(() => {
    (window as unknown as { update(raw: string): void }).update('{"f0":"SPX Works"}');
    (window as unknown as { play(): void }).play();
  });
  await expect.poll(opacity).toBe('1');
  // The late update — this must write fields only, never reset or hide the running graphic.
  await view.evaluate(() => (window as unknown as { update(raw: string): void }).update('{"f0":"Still Here"}'));
  await view.waitForTimeout(700);
  await expect(view.locator('#f0')).toHaveText('Still Here');
  expect(await opacity()).toBe('1');
  await view.close();
});

test('liveos: the OGraf package with LiveOS instructions — same graphic, LiveOS README', async ({ page }) => {
  await createHairline(page);
  const liveosZip = await downloadTarget(page, 'LiveOS (NetOn.Live) export');

  // The package IS an OGraf v1 Graphic (LiveOS's HTML5 graphics engine is OGraf-compliant):
  // manifest + graphic.mjs + bundled GSAP, plus a LiveOS-specific README.
  const names = Object.keys(liveosZip.files).filter((n) => !liveosZip.files[n].dir);
  expect(names).toEqual(
    expect.arrayContaining([
      'hairline/README.md',
      'hairline/graphic.mjs',
      'hairline/hairline.ograf.json',
      'hairline/lib/gsap.min.js',
    ]),
  );
  const manifest = JSON.parse(await liveosZip.file('hairline/hairline.ograf.json')!.async('string'));
  expect(manifest.$schema).toBe('https://ograf.ebu.io/v1/specification/json-schemas/graphics/schema.json');
  expect(manifest.main).toBe('graphic.mjs');
  expect(manifest.schema.properties.f0.title).toBe('Name');
  const readme = await liveosZip.file('hairline/README.md')!.async('string');
  expect(readme).toContain('LiveOS');
  expect(readme).toContain('OGraf');

  // The Graphic itself must be byte-identical to the OGraf export — the driven OGraf
  // contract test below covers this exact module, so the two targets can never drift.
  const ografZip = await downloadTarget(page, 'OGraf (EBU) export');
  expect(await liveosZip.file('hairline/graphic.mjs')!.async('string')).toBe(
    await ografZip.file('hairline/graphic.mjs')!.async('string'),
  );
  // The OGraf export also says where its editable sources are (`v_noacg`); the rest is one manifest.
  const { v_noacg: sources, ...ografManifest } = JSON.parse(await ografZip.file('hairline/hairline.ograf.json')!.async('string'));
  expect(sources.source).toEqual({ html: 'hairline.html', css: 'css/template.css', js: 'js/template.js' });
  expect(manifest).toEqual(ografManifest);
});

test('ograf: a valid v1 Graphic whose Web Component passes the action contract', async ({ page }) => {
  await createHairline(page);
  const zip = await downloadOgraf(page);

  // The manifest carries the spec's required fields + the field-driven data schema.
  const manifest = JSON.parse(await zip.file('hairline/hairline.ograf.json')!.async('string'));
  expect(manifest.$schema).toBe('https://ograf.ebu.io/v1/specification/json-schemas/graphics/schema.json');
  // Prefixed and hyphenated, because a renderer registers the Graphic as
  // customElements.define(manifest.id, …) — see docs/OGRAF.md, "Known limits".
  expect(manifest.id).toBe('noacg-hairline');
  expect(manifest.main).toBe('graphic.mjs');
  expect(manifest.supportsRealTime).toBe(true);
  expect(manifest.supportsNonRealTime).toBe(false);
  expect(manifest.schema.properties.f0.title).toBe('Name');
  expect(manifest.schema.properties.f1.title).toBe('Title');

  // Serve the package from a fake origin and take the Graphic through its lifecycle
  // exactly like an OGraf renderer: define → load → updateAction → playAction → stopAction.
  const files = new Map<string, string>();
  for (const name of Object.keys(zip.files)) {
    if (!zip.files[name].dir) files.set(name.replace(/^hairline\//, ''), await zip.file(name)!.async('string'));
  }
  await page.route('http://ograf-test.local/**', (route) => {
    const path = new URL(route.request().url()).pathname.replace(/^\//, '');
    const body = files.get(path);
    if (body == null) return route.fulfill({ status: 404, body: 'not found' });
    return route.fulfill({
      status: 200,
      contentType: 'application/javascript',
      headers: { 'access-control-allow-origin': '*' },
      body,
    });
  });

  await installGraphicBody(page);
  const result = await page.evaluate(async () => {
    const mod = await import('http://ograf-test.local/graphic.mjs');
    customElements.define('ograf-under-test', mod.default);
    const el = document.createElement('ograf-under-test') as HTMLElement & {
      load(p: unknown): Promise<{ statusCode: number }>;
      updateAction(p: unknown): Promise<unknown>;
      playAction(p: unknown): Promise<{ currentStep?: number }>;
      stopAction(p: unknown): Promise<unknown>;
      dispose(): Promise<unknown>;
    };
    document.body.appendChild(el);
    const loaded = await el.load({ data: { f0: 'OGraf Works', f1: 'Contract Test' } });
    const gsapType = typeof (window as { gsap?: unknown }).gsap;
    const afterLoad = graphicBody(el).querySelector('#f0')?.textContent;
    await el.updateAction({ data: { f0: 'Updated Name' } });
    const afterUpdate = graphicBody(el).querySelector('#f0')?.textContent;
    const played = await el.playAction({});
    await new Promise((r) => setTimeout(r, 700));
    const opacity = getComputedStyle(graphicBody(el).querySelector('.lower-third')!).opacity;
    await el.stopAction({});
    await el.dispose();
    // Nothing of the graphic left: its shadow root is empty, and it has no children of its own.
    const cleared = el.innerHTML === '' && el.shadowRoot?.innerHTML === '';
    return { statusCode: loaded.statusCode, gsapType, afterLoad, afterUpdate, currentStep: played.currentStep, opacity, cleared };
  });

  expect(result.gsapType).toBe('object');
  expect(result.statusCode).toBe(200);
  expect(result.afterLoad).toBe('OGraf Works');
  expect(result.afterUpdate).toBe('Updated Name');
  expect(result.currentStep).toBe(0);
  expect(result.opacity).toBe('1');
  expect(result.cleared).toBe(true);
});

test('ograf: non-real-time schedule seeks are deterministic in shuffled order', async ({ page }) => {
  await createHairline(page);
  const capabilities = await page.evaluate(async () => {
    const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
    const { buildOgrafManifest } = await __noacgImport('/src/export/targets/ograf.ts');
    const template = useTemplateStore.getState().template;
    return (['live', 'post-production', 'both'] as const).map((usage) => {
      const manifest = buildOgrafManifest(template, usage);
      return [manifest.supportsRealTime, manifest.supportsNonRealTime, manifest.v_bmd];
    });
  });
  expect(capabilities).toEqual([
    [true, false, undefined],
    [false, true, { duration: 6 }],
    [true, true, { duration: 6 }],
  ]);

  const zip = await downloadOgraf(page, 'Both');
  const manifest = JSON.parse(await zip.file('hairline/hairline.ograf.json')!.async('string'));
  expect(manifest.supportsRealTime).toBe(true);
  expect(manifest.supportsNonRealTime).toBe(true);

  const files = new Map<string, Buffer>();
  for (const name of Object.keys(zip.files)) {
    if (!zip.files[name].dir) files.set(name.replace(/^hairline\//, ''), await zip.file(name)!.async('nodebuffer'));
  }
  await page.route('http://ograf-offline.local/**', (route) => {
    const path = new URL(route.request().url()).pathname.replace(/^\//, '');
    const body = files.get(path);
    if (body == null) return route.fulfill({ status: 404, body: 'not found' });
    return route.fulfill({
      status: 200,
      contentType: path.endsWith('.mjs') || path.endsWith('.js')
        ? 'application/javascript'
        : path.endsWith('.woff2')
          ? 'font/woff2'
          : 'text/plain',
      headers: { 'access-control-allow-origin': '*' },
      body,
    });
  });

  await installGraphicBody(page);
  const result = await page.evaluate(async () => {
    const mod = await import('http://ograf-offline.local/graphic.mjs');
    customElements.define('ograf-offline-under-test', mod.default);
    const el = document.createElement('ograf-offline-under-test') as HTMLElement & {
      load(p: unknown): Promise<unknown>;
      setActionsSchedule(p: unknown): Promise<unknown>;
      goToTime(p: unknown): Promise<unknown>;
      playAction(p: unknown): Promise<unknown>;
      dispose(): Promise<unknown>;
    };
    // The Renderer calls load() once the Graphic is in the DOM. Called on a detached element, a
    // non-real-time load answers at once instead of waiting on a frame that never loads (#3251).
    const answer = (call: Promise<unknown>) =>
      Promise.race([call, new Promise((resolve) => setTimeout(() => resolve('no answer'), 2000))]);
    const detached = {
      load: await answer(el.load({ data: {}, renderType: 'non-realtime', renderCharacteristics: {} })),
      play: await answer(el.playAction({})),
      goToTime: await answer(el.goToTime({ timestamp: 0 })),
    };
    document.body.appendChild(el);
    const loaded = await el.load({
      data: { f0: 'Initial', f1: 'Reporter' },
      renderType: 'non-realtime',
      renderCharacteristics: {},
    });
    await el.setActionsSchedule({
      schedule: [
        { timestamp: 0, action: { type: 'playAction', params: {} } },
        { timestamp: 500, action: { type: 'updateAction', params: { data: { f0: 'Updated' } } } },
        { timestamp: 3000, action: { type: 'stopAction', params: {} } },
      ],
    });
    const snapshot = async (timestamp: number) => {
      await el.goToTime({ timestamp });
      const doc = graphicBody(el).querySelector('iframe')!.contentDocument!;
      const root = doc.querySelector('.lower-third')!;
      return {
        timestamp,
        text: doc.querySelector('#f0')?.textContent,
        opacity: getComputedStyle(root).opacity,
        transform: getComputedStyle(root).transform,
      };
    };
    const sequential = [];
    for (const timestamp of [120, 3100, 5600]) sequential.push(await snapshot(timestamp));
    const shuffled = [];
    for (const timestamp of [5600, 120, 3100, 5600]) shuffled.push(await snapshot(timestamp));
    // Taken off the page after a load, a seek answers too, instead of waiting on a new frame.
    el.remove();
    const removed = await answer(el.goToTime({ timestamp: 120 }));
    await el.dispose();
    return { detached, loaded, removed, sequential, shuffled };
  });

  const refused = {
    statusCode: 409,
    statusMessage: expect.stringContaining('needs the Graphic in the document'),
  };
  expect(result.detached.load).toEqual(refused);
  // The refused load changed nothing, so the element is still waiting for its first load().
  expect(result.detached.play).toEqual({ statusCode: 409, statusMessage: 'load() has not completed yet.' });
  expect(result.detached.goToTime).toEqual({ statusCode: 409, statusMessage: 'load() has not completed yet.' });
  expect(result.removed).toEqual(refused);
  expect(result.loaded).toEqual({ statusCode: 200 });
  expect(result.shuffled[0]).toEqual(result.shuffled[3]);
  for (const expected of result.sequential) {
    expect(result.shuffled.find((frame) => frame.timestamp === expected.timestamp)).toEqual(expected);
  }
  expect(result.sequential[0].text).toBe('Initial');
  expect(result.sequential[1].text).toBe('Updated');
});

test('the export window opens on OBS with SPX next, and remembers what was exported', async ({ page }) => {
  await createHairline(page);
  await openExportWindow(page);
  const targets = page.locator('input[name="export-target"]');
  await expect(targets.nth(0)).toBeChecked();
  await expect(page.locator('.issue', { has: targets }).nth(0)).toContainText('HTML overlay (OBS / vMix)');
  await expect(page.locator('.issue', { has: targets }).nth(1)).toContainText('SPX export');
  // Downloaded as it opened: the target is kept without anyone having pressed it.
  await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /Validate & download \(HTML overlay/ }).click(),
  ]);
  const remembered = () => page.evaluate(async () => {
    const { loadPrefs } = await __noacgImport('/src/model/prefs.ts');
    return loadPrefs().defaultExportTarget;
  });
  await expect.poll(remembered).toBe('html-overlay');
  // And a pick is kept for the next time the window opens.
  await page.locator('.issue', { hasText: 'SPX export' }).click();
  await page.keyboard.press('Escape');
  await openExportWindow(page);
  await expect(targets.nth(1)).toBeChecked();
});

test('ograf: post-production intent is blocked for non-deterministic code', async ({ page }) => {
  await createHairline(page);
  await page.evaluate(async () => {
    const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
    const store = useTemplateStore.getState();
    store.applyTemplate({ ...store.template, js: `${store.template.js}\nMath.random();\n` });
  });
  await openExportWindow(page);
  await page.locator('.issue', { hasText: 'OGraf (EBU) export' }).click();
  await page.getByTestId('ograf-usage').getByText('Both', { exact: true }).click();
  await expect(page.getByText('Unseeded randomness is not deterministic.')).toBeVisible();
  await expect(page.getByRole('button', { name: /Validate & download/ })).toBeDisabled();
});

test('the graphic package says that an editing program can play it, only when it can (#5280)', async ({ page }) => {
  await createHairline(page);
  const said = await page.evaluate(async () => {
    const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
    const { buildGraphicPackage } = await __noacgImport('/src/export/noacgPackage.ts');
    const { ografTarget } = await __noacgImport('/src/export/targets/ograf.ts');
    const plain = useTemplateStore.getState().template;
    const flags = (zip: { file(path: string): { async(as: 'string'): Promise<string> } | null }) =>
      zip.file('hairline/hairline.ograf.json')!.async('string').then((text) => JSON.parse(text));
    const css = (more: string) => ({ ...plain, css: `${plain.css}\n${more}` });
    const withPicture = (path: string, data: string | Blob) => ({ ...plain, assets: [...(plain.assets ?? []), { path, data }] });
    const svg = (inside: string) => `data:image/svg+xml;base64,${btoa(`<svg xmlns="http://www.w3.org/2000/svg">${inside}</svg>`)}`;
    const spin = '@keyframes spin{to{rotate:360deg}}';
    const cases = {
      plain,
      endless: css(`${spin}.a{animation:spin 2s linear infinite}`),
      endlessLonghand: css(`${spin}.a{animation-name:spin;animation-duration:2s;animation-iteration-count:infinite}`),
      ends: css(`${spin}.a{animation:spin 2s}`),
      endsSteps: css(`${spin}.a{animation:spin 2s steps(4, end) 3}`),
      endsPrefixed: css(`${spin}.a{-webkit-animation:spin 2s}`),
      endsCalledInfinite: css('@keyframes infinite-slide{to{rotate:9deg}}.a{animation:infinite-slide 2s linear both}'),
      mixed: css(`${spin}.a{animation:spin 2s infinite, spin 1s 1}`),
      countThree: css(`${spin}.a{animation:spin 2s infinite;animation-iteration-count:3}`),
      longhandEnds: css(`${spin}.a{animation-name:spin;animation-duration:2s}`),
      none: css('.a{animation:none;animation-name:none !important}'),
      addressInComment: css('/* licence: https://example.com/ofl.txt */'),
      addressAfterQuotedComment: css('.a::before{content:"/*"}.b{background:url(https://example.com/a.png)}/* */'),
      endsInMarkup: { ...plain, html: plain.html.replace('</head>', `<style>${spin}.a{animation:spin 2s}</style></head>`) },
      endsInAttribute: { ...plain, html: plain.html.replace('</body>', '<i style="animation:spin 2s"></i></body>') },
      transition: css('.a{transition:opacity .3s}'),
      clock: { ...plain, js: `${plain.js}\nfunction tick(){return new Date().getHours();}` },
      clockBare: { ...plain, js: `${plain.js}\nfunction tick(){return new Date;}` },
      clockOfNow: { ...plain, js: `${plain.js}\nfunction tick(){return new Date(Date.now()).getHours();}` },
      clockByIntl: { ...plain, js: `${plain.js}\nfunction tick(){return new Intl.DateTimeFormat('en').format();}` },
      startedByCode: { ...plain, js: `${plain.js}\nfunction go(el){el.style.animation='spin 2s both';}` },
      stoppedByCode: { ...plain, js: `${plain.js}\nfunction halt(el){el.style.animation='none';}` },
      runningTime: { ...plain, js: `${plain.js}\nfunction since(at){return Date.now()-at;}` },
      marquee: { ...plain, html: plain.html.replace('</body>', '<marquee>News</marquee></body>') },
      gif: { ...plain, assets: [...(plain.assets ?? []), { path: 'images/wave.gif', data: 'data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA=' }] },
      svgFileMoves: withPicture('images/logo.svg', svg('<circle r="4"><animate attributeName="r" to="9" dur="1s"/></circle>')),
      svgFileKeyframes: withPicture('images/logo.svg', new Blob(['<svg xmlns="http://www.w3.org/2000/svg"><style>@keyframes a{to{r:9}}</style></svg>'])),
      svgInCss: css(`.a{background:url("${svg('<animate attributeName="x" to="9" dur="1s"/>')}")}`),
      animatedPng: withPicture('images/a.png', `data:image/png;base64,${btoa('\x89PNG\r\n\x1a\n....acTL....')}`),
      svgFileStill: withPicture('images/logo.svg', svg('<circle r="4"/>')),
      stillPng: withPicture('images/a.png', `data:image/png;base64,${btoa('\x89PNG\r\n\x1a\n....IDAT....')}`),
      givenTime: { ...plain, js: `${plain.js}\nfunction year(at){return new Date(at).getFullYear();}` },
      svgAnimation: { ...plain, html: plain.html.replace('</body>', '<svg><circle r="4"><animate attributeName="r" to="9" dur="1s"/></circle></svg></body>') },
      random: { ...plain, js: `${plain.js}\nMath.random();` },
    };
    const out: Record<string, boolean> = {};
    for (const [name, template] of Object.entries(cases)) {
      const zip = await buildGraphicPackage(template);
      const manifest = await flags(zip);
      const readme = await zip.file('hairline/README.md')!.async('string');
      if (manifest.supportsRealTime !== true || (manifest.v_bmd?.duration === 6) !== manifest.supportsNonRealTime ||
        /DaVinci Resolve 21/.test(readme) !== manifest.supportsNonRealTime || /live programs only/.test(readme) === manifest.supportsNonRealTime) throw new Error(`${name}: ${JSON.stringify(manifest)}`);
      out[name] = manifest.supportsNonRealTime;
    }
    // The same code either way: only the manifest says more. And the export dialog's Live stays live.
    const code = async (zip: { file(path: string): { async(as: 'string'): Promise<string> } | null }) => zip.file('hairline/graphic.mjs')!.async('string');
    const live = await ografTarget.build(plain, { graphicUsage: 'live' });
    const both = await ografTarget.build(plain, { graphicUsage: 'both' });
    return { out, live: (await flags(live)).supportsNonRealTime, sameCode: await code(live) === await code(both) };
  });
  // The longhand names are not read as endless: what cannot be told apart stays live only.
  const plays = ['plain', 'endless', 'none', 'addressInComment', 'transition', 'stoppedByCode', 'runningTime', 'svgFileStill', 'stillPng', 'givenTime'];
  expect(Object.keys(said.out).filter((name) => said.out[name])).toEqual(plays);
  expect(said).toMatchObject({ live: false, sameCode: true });
});

test('a CSS animation that repeats stands at the time of the frame, in the graphic package too (#5280)', async ({ page }) => {
  await createHairline(page);
  const b64 = await page.evaluate(async () => {
    const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
    const { buildGraphicPackage } = await __noacgImport('/src/export/noacgPackage.ts');
    const { template } = useTemplateStore.getState();
    const css = `${template.css}
@keyframes slide{from{margin-left:0}to{margin-left:100px}}
.lower-third::after{content:"";position:absolute;width:1px;height:1px;animation:slide 1s linear infinite}
#f0{animation:slide 2s linear -500ms infinite alternate;transition:color 5s !important}`;
    return (await buildGraphicPackage({ ...template, css })).generateAsync({ type: 'base64' });
  });
  const files = await unzip(b64);
  expect(JSON.parse(files.get('hairline.ograf.json')!.toString()).supportsNonRealTime).toBe(true);
  await page.route('http://ograf-css.local/**', (route) => {
    const path = new URL(route.request().url()).pathname.slice(1);
    const body = files.get(path);
    if (body == null) return route.fulfill({ status: 404, body: 'not found' });
    return route.fulfill({ contentType: /\.m?js$/.test(path) ? 'application/javascript' : 'text/plain', headers: { 'access-control-allow-origin': '*' }, body });
  });
  await installGraphicBody(page);
  const frames = await page.evaluate(async () => {
    const mod = await import('http://ograf-css.local/graphic.mjs');
    customElements.define('ograf-css-under-test', mod.default);
    const el = document.createElement('ograf-css-under-test') as HTMLElement & Record<'load' | 'setActionsSchedule' | 'goToTime', (p: unknown) => Promise<{ statusCode: number }>>;
    document.body.appendChild(el);
    await el.load({ data: {}, renderType: 'non-realtime', renderCharacteristics: {} });
    await el.setActionsSchedule({ schedule: [{ timestamp: 0, action: { type: 'playAction', params: {} } }] });
    const out = [];
    for (const timestamp of [3250, 100, 2000, 3250]) {
      const { statusCode } = await el.goToTime({ timestamp });
      // As long as a slow renderer may take to fetch the frame.
      await new Promise((resolve) => setTimeout(resolve, 150));
      const { contentDocument: doc, contentWindow: win } = graphicBody(el).querySelector('iframe')!;
      const at = (one: Element, pseudo?: string) => Math.round(parseFloat(win!.getComputedStyle(one, pseudo).marginLeft));
      out.push([statusCode, at(doc!.querySelector('.lower-third')!, '::after'), at(doc!.querySelector('#f0')!), win!.getComputedStyle(doc!.querySelector('#f0')!).transitionDuration]);
    }
    return out;
  });
  // The first repeats every second. The second is half a second in at the start, and turns round after two.
  expect(frames).toEqual([[200, 25, 13, '0s'], [200, 10, 30, '0s'], [200, 0, 75, '0s'], [200, 25, 13, '0s']]);
});

test('ograf: scheduled custom actions reconstruct branching machine state', async ({ page }) => {
  await bootstrapGraphic(page, { name: 'Arena Quiz' });
  const zip = await downloadOgraf(page, 'Post-production');
  const files = new Map<string, Buffer>();
  for (const name of Object.keys(zip.files)) {
    if (!zip.files[name].dir) files.set(name.replace(/^arena_quiz\//, ''), await zip.file(name)!.async('nodebuffer'));
  }
  await page.route('http://ograf-branch.local/**', (route) => {
    const path = new URL(route.request().url()).pathname.replace(/^\//, '');
    const body = files.get(path);
    if (body == null) return route.fulfill({ status: 404, body: 'not found' });
    return route.fulfill({
      status: 200,
      contentType: path.endsWith('.js') || path.endsWith('.mjs') ? 'application/javascript' : path.endsWith('.woff2') ? 'font/woff2' : 'text/plain',
      headers: { 'access-control-allow-origin': '*' },
      body,
    });
  });

  await installGraphicBody(page);
  const frames = await page.evaluate(async () => {
    const mod = await import('http://ograf-branch.local/graphic.mjs');
    customElements.define('ograf-branch-under-test', mod.default);
    const el = document.createElement('ograf-branch-under-test') as HTMLElement & {
      load(p: unknown): Promise<unknown>;
      setActionsSchedule(p: unknown): Promise<unknown>;
      goToTime(p: unknown): Promise<unknown>;
    };
    document.body.appendChild(el);
    await el.load({ data: {}, renderType: 'non-realtime', renderCharacteristics: {} });
    await el.setActionsSchedule({
      schedule: [
        { timestamp: 0, action: { type: 'playAction', params: {} } },
        { timestamp: 500, action: { type: 'customAction', params: { id: 'select', payload: { f6: 'C' } } } },
        { timestamp: 1000, action: { type: 'customAction', params: { id: 'lock', payload: {} } } },
        { timestamp: 1800, action: { type: 'customAction', params: { id: 'judge', payload: {} } } },
      ],
    });
    const out = [];
    for (const timestamp of [2200, 400, 1400, 2200]) {
      await el.goToTime({ timestamp });
      const frame = graphicBody(el).querySelector('iframe')!;
      const win = frame.contentWindow as Window & { noacgMachineState(): { groups: Record<string, string> } };
      out.push({
        timestamp,
        selected: frame.contentDocument!.querySelector('#f6')?.textContent,
        groups: win.noacgMachineState().groups,
      });
    }
    return out;
  });
  expect(frames[0]).toEqual(frames[3]);
  expect(frames[1].groups).not.toEqual(frames[2].groups);
  expect(frames[2].selected).toBe('C');
});

test('ograf: the machine\'s operator events are custom actions, guarded like every surface', async ({ page }) => {
  await bootstrapGraphic(page, { name: 'Arena Quiz' });
  const zip = await downloadOgraf(page);

  // The manifest declares the machine's events with their control labels + payload schemas.
  const manifest = JSON.parse(await zip.file('arena_quiz/arena_quiz.ograf.json')!.async('string'));
  const actions = manifest.customActions as { id: string; name: string; schema?: { properties: Record<string, unknown> } }[];
  expect(actions.map((a) => [a.id, a.name])).toEqual([
    ['select', 'Select answer'],
    ['lock', 'Lock it in'],
    ['revealChoice', 'Reveal choice'],
    ['judge', 'Reveal correct'],
    ['audience', 'Audience result'],
  ]);
  expect(Object.keys(actions[0].schema!.properties)).toEqual(['f6']); // selectedAnswer rides `select`
  expect(Object.keys(actions[3].schema!.properties)).toEqual(['f5']); // correctAnswer rides `judge`
  expect(Object.keys(actions[4].schema!.properties)).toEqual(['f7']); // audienceResults rides `audience`

  const files = new Map<string, string>();
  for (const name of Object.keys(zip.files)) {
    if (!zip.files[name].dir) files.set(name.replace(/^arena_quiz\//, ''), await zip.file(name)!.async('string'));
  }
  await page.route('http://ograf-quiz.local/**', (route) => {
    const path = new URL(route.request().url()).pathname.replace(/^\//, '');
    const body = files.get(path);
    if (body == null) return route.fulfill({ status: 404, body: 'not found' });
    return route.fulfill({
      status: 200,
      contentType: 'application/javascript',
      headers: { 'access-control-allow-origin': '*' },
      body,
    });
  });

  await installGraphicBody(page);
  const result = await page.evaluate(async () => {
    const mod = await import('http://ograf-quiz.local/graphic.mjs');
    customElements.define('ograf-quiz-under-test', mod.default);
    const el = document.createElement('ograf-quiz-under-test') as HTMLElement & {
      load(p: unknown): Promise<unknown>;
      playAction(p: unknown): Promise<{ currentStep?: number }>;
      customAction(p: unknown): Promise<{ statusCode: number; currentStep?: number }>;
      dispose(): Promise<unknown>;
    };
    document.body.appendChild(el);
    await el.load({ data: {} });
    await el.playAction({}); // on air: the question waypoint

    // `select` carries its payload atomically; a branch move keeps the walk pointer.
    const selected = await el.customAction({ id: 'select', payload: { f6: 'C' } });
    const f6 = graphicBody(el).querySelector('#f6')?.textContent;
    const locked = await el.customAction({ id: 'lock' });
    // After Lock, `select` is STRUCTURALLY illegal — the guard drops the event AND its
    // payload (no arrow leaves `locked` for it), exactly like every other surface.
    const late = await el.customAction({ id: 'select', payload: { f6: 'D' } });
    const f6AfterLate = graphicBody(el).querySelector('#f6')?.textContent;
    // From `locked`, `judge` rejoins the walk at the reveal waypoint — the pointer follows.
    const judged = await el.customAction({ id: 'judge' });
    const unknown = await el.customAction({ id: 'nonsense' });
    await el.dispose();
    return {
      selected: selected.currentStep,
      f6,
      locked: locked.currentStep,
      late: late.currentStep,
      f6AfterLate,
      judged: judged.currentStep,
      unknownStatus: unknown.statusCode,
    };
  });

  expect(result.selected).toBe(0);
  expect(result.f6).toBe('C'); // the payload landed with the accepted event
  expect(result.locked).toBe(0);
  expect(result.late).toBe(0);
  expect(result.f6AfterLate).toBe('C'); // the guarded-out event's payload never applied
  expect(result.judged).toBe(1); // judge moved the machine onto the reveal waypoint
  expect(result.unknownStatus).toBe(400);
});

// ── Fonts actually arrive ────────────────────────────────────────────────────────────────
//
// Generated CSS references a bundled face as url("fonts/<file>.woff2"), which a FOLDER package
// satisfies by shipping the file beside the HTML and a SINGLE-FILE package can only satisfy by
// embedding the bytes. The single-file half was missing: casparcg, h2r and html-overlay emitted
// the reference and wrote no font, so those graphics played out in the fallback stack.
//
// It hid twice over — `font-display: swap` renders fallback text instead of erroring, and every
// other check in this file loads an export through setContent() or a srcdoc, both of which
// inherit the DEV SERVER's base URL, where /fonts/ happens to exist. So this test insists on the
// real destination: the file alone in a directory, opened over file://, with no sibling anything.

// A single-file export must survive its own autoplay. The overlay target BAKES the Data panel's
// values into a load handler, and a filelist field's value is an asset path — so the markup's
// correctly inlined data: URL got overwritten by `images/<file>` the moment the page loaded, in
// a package that has no images/ folder. The logo painted on frame one and then disappeared, with
// no console error: a broken <img alt=""> over transparent video looks like an empty slot.
// Measured before the fix on cr01 — naturalWidth 0 and a failed file:// request.
const IMAGE_ROUNDTRIP = `(async () => {
  const { CATALOG } = await __noacgImport('/src/templates/catalog.ts');
  const { EXPORT_TARGETS } = await __noacgImport('/src/export/registry.ts');
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=';
  let tpl = null, field = null;
  for (const variant of Object.values(CATALOG).flat().filter(Boolean)) {
    for (const opts of [{ logo: true }, {}]) {
      let t; try { t = variant.create(opts); } catch (e) { continue; }
      const f = t.fields.find((x) => x.ftype === 'filelist');
      if (f) { tpl = t; field = f; break; }
    }
    if (field) break;
  }
  if (!field) return { skipped: true };
  tpl.assets = [...(tpl.assets ?? []), { path: 'images/acme-logo.png', data: PNG }, { path: 'images/other.svg', data: 'data:image/svg+xml;base64,' + btoa('<svg xmlns="http://www.w3.org/2000/svg" width="30" height="20"/>') }];
  field.value = 'images/acme-logo.png';
  const sampleData = {};
  for (const f of tpl.fields) sampleData[f.field] = f.value ?? '';

  const target = EXPORT_TARGETS.find((t) => t.id === 'html-overlay');
  const zip = await target.build(tpl, { sampleData });
  let html = '', panel = '';
  for (const [p, f] of Object.entries(zip.files)) {
    if (!/\\.html$/i.test(p)) continue;
    if (/controlpanel/i.test(p)) panel = await f.async('string');
    else html = await f.async('string');
  }
  // The panel's per-graphic images entries: value is what gets SENT, src is what it paints.
  var images = [];
  var m = panel.match(/var GRAPHICS = (\\[[\\s\\S]*?\\]);/);
  if (m) { try { images = (JSON.parse(m[1])[0] || {}).images || []; } catch (e) { images = []; } }
  const brought = (await __noacgImport('/src/model/importTemplate.ts')).importHtmlTemplate('hairline.html', html).template;
  return {
    skipped: false,
    html,
    // The script that knows the pictures by name is the one place that holds the path.
    rawPaths: (html.replace(/<script id="noacg-named-pictures">[\\s\\S]*?<\\/script>/, '').match(/images\\/acme-logo\\.png/g) || []).length,
    field: field.field,
    brought: brought.assets.map((a) => a.path),
    writtenOut: [brought.html, brought.css, brought.js].join().includes(PNG),
    images,
  };
})()`;

test('a single-file export survives its own autoplay: the baked logo stays inlined', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await page.goto('/app');
  await page.keyboard.press('Escape');
  const built = (await page.evaluate(IMAGE_ROUNDTRIP)) as {
    skipped: boolean;
    html: string;
    rawPaths: number;
    field: string;
    brought: string[];
    writtenOut: boolean;
    images: { value: string; label: string; src: string }[];
  };
  test.skip(built.skipped, 'no catalog variant produces an image field');
  expect(built.brought, 'the file brought back into the studio lost a picture').toEqual(['images/acme-logo.png', 'images/other.svg']);
  expect(built.writtenOut, 'the same picture came back twice, as a file and written out').toBe(false);

  expect(built.rawPaths, 'a raw images/ path survived into the single-file export').toBe(0);

  // The bundled panel sits beside a package with no images/ folder, so a picked value has to
  // be the embedded bytes: sending a relative path would blank the graphic's inlined image.
  expect(built.images.length, 'the panel offered no images to pick').toBeGreaterThan(0);
  expect(
    built.images.filter((i) => !i.value.startsWith('data:')).map((i) => i.value),
    'the panel would send a relative path a single-file package cannot resolve',
  ).toEqual([]);
  expect(
    built.images.filter((i) => !i.src.startsWith('data:')).map((i) => i.src),
    'the panel would paint a thumbnail from a path that is not in the package',
  ).toEqual([]);
  // The operator still reads the asset's real name, not a 20 KB data URL.
  expect([...new Set(built.images.map((i) => i.label))]).toEqual(['images/acme-logo.png', 'images/other.svg']);

  const dir = testInfo.outputPath('overlay-lone');
  mkdirSync(dir, { recursive: true });
  const onDisk = nodePath.join(dir, 'index.html');
  writeFileSync(onDisk, built.html, 'utf8');

  const lone = await page.context().newPage();
  const failed: string[] = [];
  lone.on('requestfailed', (r) => failed.push(r.url().slice(0, 120)));
  await lone.goto(`file://${onDisk.replace(/\\/g, '/')}`);
  await lone.waitForTimeout(800); // let the autoplay load handler run and call update()
  const broken = await lone.evaluate(() =>
    Array.from(document.querySelectorAll('img'))
      .filter((el) => el.getAttribute('src'))
      .filter((el) => el.naturalWidth === 0)
      .map((el) => `${el.id || '(no id)'} -> ${el.src.slice(0, 60)}`),
  );
  expect(broken, 'an image was broken AFTER the autoplay block ran').toEqual([]);
  expect(failed, 'the lone export requested a file that is not there').toEqual([]);

  // A cue of the rundown, an SPX or a CasparCG value holds the picture's path, and it is another
  // picture than the one the graphic starts with. It went on air as a broken picture.
  await lone.evaluate((field) => (window as unknown as { update(data: string): void }).update(JSON.stringify({ [field]: './images/other.svg' })), built.field);
  const shown = () => lone.evaluate((field) => {
    const el = document.getElementById(field)!;
    const img = (el.matches('img') ? el : document.querySelector(`img[src^="data:image/svg"]`)) as HTMLImageElement | null;
    return img && [img.naturalWidth, img.naturalHeight];
  }, built.field);
  await expect.poll(shown, { message: 'a picture named by its path is not shown' }).toEqual([30, 20]);
  await lone.close();
});

// ── Nothing dangles ──────────────────────────────────────────────────────────────────────
//
// The dangling-reference class of export bug degrades SILENTLY: a relative path packaging
// never satisfies renders as a missing image / fallback font / dead script over transparent
// video, with nothing on screen to say so (docs/GOALS_ARCHIVE.md "Student release" step 10 — the
// exported-file half of the recovery drills). The fonts test below covers url(fonts/…)
// specifically; this walk covers EVERY relative reference in every text entry of every
// target — src/href attributes and url() alike, including ../ hops (the SPX css-in-subfolder
// convention) — and fails the target that ships a path its own zip cannot resolve.

const REL_REFS = [
  /(?:src|href)=["']([^"']+)["']/gi, // markup
  /url\(["']?([^"')]+)["']?\)/gi, // stylesheets (inline or .css)
];

/** Resolve `ref` against the directory of `entryPath`, folding ../ — zip paths, not URLs. */
function resolveZipRef(entryPath: string, ref: string): string {
  const dir = entryPath.includes('/') ? entryPath.slice(0, entryPath.lastIndexOf('/') + 1) : '';
  const parts = (dir + ref).split('/');
  const out: string[] = [];
  for (const part of parts) {
    if (part === '' || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return out.join('/');
}

test('no export target ships a relative reference its own package cannot resolve', async ({ page }) => {
  test.setTimeout(180_000);
  await createHairline(page);

  for (const label of [
    'SPX export',
    'HTML overlay (OBS / vMix)',
    'H2R Graphics export',
    'CasparCG export',
    'OGraf (EBU) export',
    'LiveOS (NetOn.Live) export',
  ]) {
    const zip = await downloadTarget(page, label);
    const texts = await textEntries(zip);
    const packaged = new Set(Object.keys(zip.files).filter((p) => !zip.files[p].dir));

    const dangling: string[] = [];
    for (const [entryPath, text] of Object.entries(texts)) {
      if (/\.(md|json)$/i.test(entryPath)) continue; // prose and manifests, not loadable refs
      // A standalone JS module is scanned by the CONFORMANCE spec instead, not here. These are
      // CSS and markup patterns: inside a module the real references live in JSON-escaped
      // strings that neither pattern can see (`url(\"fonts/x.woff2\")` has a backslash where the
      // pattern wants a quote), while the module's own code reads as one — `new URL(ref, base)`
      // is an `url(…)` match under the /i flag. Only whole .js/.mjs FILES are skipped; the
      // single-file targets embed their script inside .html and are still scanned in full.
      if (/\.m?js$/i.test(entryPath)) continue;
      for (const pattern of REL_REFS) {
        for (const [, ref] of text.matchAll(pattern)) {
          // Only PACKAGE-relative references are the package's to satisfy.
          if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|\/|#)/i.test(ref)) continue;
          const clean = ref.split(/[?#]/)[0];
          if (!clean) continue;
          if (!packaged.has(resolveZipRef(entryPath, clean))) {
            dangling.push(`${entryPath} -> ${ref}`);
          }
        }
      }
    }
    expect(dangling, `${label}: references files its own package does not contain`).toEqual([]);
  }
});

/** Text entries of a package, keyed by path (binaries skipped). */
async function textEntries(zip: JSZip): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const [entryPath, entry] of Object.entries(zip.files)) {
    if (entry.dir || /\.(woff2?|ttf|otf|png|jpe?g|gif|webp|avif)$/i.test(entryPath)) continue;
    out[entryPath] = await entry.async('string');
  }
  return out;
}

const FONT_REF = /url\(["']?(?:\.\/)?fonts\/([\w./-]+\.(?:woff2|woff|ttf|otf))["']?\)/gi;

test('every export target carries the fonts its own code references', async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  await createHairline(page);

  const targets = [
    { label: 'SPX export', singleFile: false },
    { label: 'HTML overlay (OBS / vMix)', singleFile: true },
    { label: 'H2R Graphics export', singleFile: true },
    { label: 'CasparCG export', singleFile: true },
    { label: 'OGraf (EBU) export', singleFile: false },
    { label: 'LiveOS (NetOn.Live) export', singleFile: false },
  ];

  for (const { label, singleFile } of targets) {
    const zip = await downloadTarget(page, label);
    const texts = await textEntries(zip);
    const packaged = new Set(Object.keys(zip.files).filter((p) => !zip.files[p].dir));

    // Any relative font reference that survives packaging must have a file to resolve to.
    // (An embedded font is a data: URL and no longer matches, which is the point.)
    const dangling: string[] = [];
    for (const [entryPath, text] of Object.entries(texts)) {
      const dir = entryPath.includes('/') ? entryPath.slice(0, entryPath.lastIndexOf('/') + 1) : '';
      for (const [, file] of text.matchAll(FONT_REF)) {
        if (!packaged.has(`${dir}fonts/${file}`)) dangling.push(`${entryPath} -> fonts/${file}`);
      }
    }
    expect(dangling, `${label}: references a font the package does not contain`).toEqual([]);

    // Wherever the bytes go, the licence goes: OFL §2 wants each redistributed copy to CONTAIN
    // the copyright notice and the licence, as a stand-alone file (the folder packages'
    // FONT_LICENSES.md) or a human-readable header (the single-file targets' HTML comment).
    // It is triggered by redistribution, so shipping the product free does not retire it.
    const carriesFonts =
      Object.keys(zip.files).some((p) => /\.(woff2?|ttf|otf)$/i.test(p)) ||
      Object.values(texts).some((t) => t.includes('data:font/'));
    expect(carriesFonts, `${label}: shipped no font bytes at all — the graphic has no typography`).toBe(true);
    const everything = Object.values(texts).join('\n');
    expect(
      everything.includes('SIL OPEN FONT LICENSE Version 1.1'),
      `${label}: carries font bytes but not the OFL licence text`,
    ).toBe(true);
    expect(
      everything.includes('Copyright 2020 The Inter Project Authors'),
      `${label}: carries font bytes but not the per-font copyright notices`,
    ).toBe(true);

    if (!singleFile) continue;

    // The single-file targets get the real test: alone on disk, over file://, nothing beside it.
    // Every @font-face the graphic declares must still reach status "loaded".
    const htmlEntry = Object.keys(texts).find((p) => /\.html$/i.test(p) && !/controlpanel/i.test(p))!;
    const dir = testInfo.outputPath(`lone-${label.replace(/\W+/g, '-')}`);
    mkdirSync(dir, { recursive: true });
    const onDisk = nodePath.join(dir, 'index.html');
    writeFileSync(onDisk, texts[htmlEntry], 'utf8');

    const lone = await page.context().newPage();
    await lone.goto(`file://${onDisk.replace(/\\/g, '/')}`);
    const faces = await lone.evaluate(async () => {
      await document.fonts.ready;
      // A face limited by `unicode-range` (a bundled face's latin-ext file) is fetched only when
      // the page draws a letter in its range, so each one is loaded here on purpose: every
      // declared face, used yet or not, must resolve from the file alone.
      await Promise.all(Array.from(document.fonts).map((f) => f.load().catch(() => undefined)));
      return Array.from(document.fonts).map((f) => `${f.family.replace(/["']/g, '')}:${f.status}`);
    });
    await lone.close();

    expect(faces.length, `${label}: the graphic declares no @font-face at all`).toBeGreaterThan(0);
    expect(faces.filter((f) => !f.endsWith(':loaded')), `${label}: a font did not load from file://`).toEqual([]);
  }
});

// A Google font picked in the studio is redistributed by every export, so its copyright line and
// licence travel with it (issue #3080, OFL 1.1 §2). Google and GitHub are stubbed: the suite must
// not depend on either, and what is under test is our end. The licence fixture is the OFL body
// under the family's own copyright line, as google/fonts serves `ofl/<slug>/OFL.txt`.
const MONTSERRAT_COPYRIGHT = 'Copyright 2011 The Montserrat Project Authors (https://github.com/JulietaUla/Montserrat)';
const MONTSERRAT_METADATA = `name: "Montserrat"
designer: "Julieta Ulanovsky"
license: "OFL"
category: "SANS_SERIF"
fonts {
  name: "Montserrat"
  style: "normal"
  weight: 400
  filename: "Montserrat[wght].ttf"
  copyright: "${MONTSERRAT_COPYRIGHT}"
}
`;
const BUNDLED_OFL = readFileSync('src/assets/OFL.txt', 'utf8');
const OFL_BODY = BUNDLED_OFL.slice(BUNDLED_OFL.indexOf('This Font Software is licensed'));
const MONTSERRAT_OFL = `${MONTSERRAT_COPYRIGHT}\n\n${OFL_BODY}`;

async function stubGoogleMontserrat(page: Page) {
  await page.route('https://fonts.googleapis.com/**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/css',
      body: `/* latin */\n@font-face {\n  font-family: 'Montserrat';\n  font-style: normal;\n  font-weight: 400;\n  src: url(https://fonts.gstatic.com/s/montserrat/v31/latin.woff2) format('woff2');\n  unicode-range: U+0000-00FF;\n}`,
    }),
  );
  // Real bytes, so the face loads from file:// in the single-file check below.
  await page.route('https://fonts.gstatic.com/**', (route) =>
    route.fulfill({ status: 200, contentType: 'font/woff2', body: readFileSync('public/fonts/inter.woff2') }),
  );
  await page.route('https://raw.githubusercontent.com/google/fonts/**', (route) => {
    const url = route.request().url();
    if (url.endsWith('/ofl/montserrat/METADATA.pb')) return route.fulfill({ status: 200, body: MONTSERRAT_METADATA });
    if (url.endsWith('/ofl/montserrat/OFL.txt')) return route.fulfill({ status: 200, body: MONTSERRAT_OFL });
    return route.fulfill({ status: 404, body: '404: Not Found' });
  });
}

test('a Google font picked in the studio ships with its copyright line and licence text', async ({ page }) => {
  test.setTimeout(120_000);
  await stubGoogleMontserrat(page);
  await createHairline(page);
  // The picker's own fetch, then the picker's own embed: the @font-face it writes and the file as
  // an asset, with the heading pointed at the face.
  await page.evaluate(async () => {
    const { fetchGoogleFont } = await __noacgImport('/src/model/googleFonts.ts');
    const { customFontFaceCss, customFontStack } = await __noacgImport('/src/model/fonts.ts');
    const { setCssVariable } = await __noacgImport('/src/model/cssVars.ts');
    const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
    const font = await fetchGoogleFont('Montserrat', 400);
    const store = useTemplateStore.getState();
    const css = setCssVariable(`${customFontFaceCss(font)}\n\n${store.template.css}`, 'font-heading', customFontStack(font));
    store.applyTemplate({ ...store.template, css, assets: [...store.template.assets, font.asset] });
    await new Promise((r) => setTimeout(r));
  });

  for (const label of ['SPX export', 'HTML overlay (OBS / vMix)']) {
    const zip = await downloadTarget(page, label);
    const texts = await textEntries(zip);
    expect(
      Object.keys(zip.files).some((p) => /montserrat/i.test(p)) || Object.values(texts).some((t) => t.includes('"Montserrat"')),
      `${label}: the picked font is not in the package at all`,
    ).toBe(true);
    // The licence travels in the stylesheet, beside the @font-face it licenses: single-file
    // targets inline it, folder targets ship it in their CSS.
    const all = Object.values(texts).join('\n');
    expect(all, `${label}: no copyright line for the picked font`).toContain(MONTSERRAT_COPYRIGHT);
    expect(all, `${label}: no licence header for the picked font`).toContain('Montserrat: font licence (SIL Open Font License 1.1)');
    // A folder package also writes it into fonts/FONT_LICENSES.md, where a person (and the ograf.dev
    // checker) looks for the licence of the files in fonts/, the bundled faces' text unchanged above it.
    const note = texts['fonts/FONT_LICENSES.md'] ?? Object.entries(texts).find(([p]) => p.endsWith('fonts/FONT_LICENSES.md'))?.[1];
    if (label === 'SPX export') {
      expect(note, 'SPX export: no fonts/FONT_LICENSES.md').toBeTruthy();
      const section = note!.slice(note!.indexOf('## Montserrat'));
      expect(note!.indexOf('## Montserrat'), 'FONT_LICENSES.md has no Montserrat section').toBeGreaterThan(0);
      expect(section).toContain(MONTSERRAT_COPYRIGHT);
      expect(section).toContain('SIL OPEN FONT LICENSE Version 1.1');
      expect(section, 'the whole licence, to its last section').toContain('DISCLAIMER');
      expect(note!.startsWith('# Font licenses'), 'the bundled-font notice still opens the file').toBe(true);
    }
  }
});

// AN IMPORTED FONT ON ONE ROLE SHIPS (#3599). The wizard's "Apply to" can point a single role
// at an imported file without making it the graphic's typeface; that face and its file must
// still reach every package, or the role plays in a fallback face.
test('an imported font applied to the heading only ships its face and file in every export target', async ({ page }) => {
  test.setTimeout(120_000);
  await createHairline(page);
  const data = `data:font/woff2;base64,${readFileSync('public/fonts/inter.woff2').toString('base64')}`;
  await page.evaluate(async (fontData) => {
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const { initialDraft, mergeDraft, buildDraftTemplate } = await __noacgImport('/src/components/wizard/draft.ts');
    const { customFontStack } = await __noacgImport('/src/model/fonts.ts');
    const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
    const variant = variantById('lt01')!;
    const font = { family: 'role face', format: 'woff2', asset: { path: 'fonts/role-face.woff2', data: fontData } };
    const draft = mergeDraft(initialDraft(), {
      category: variant.category,
      variantId: variant.id,
      lines: variant.suggestedLines.map((l) => ({ ...l })),
      customFont: font,
      cssVarOverrides: { 'font-heading': customFontStack(font) },
    });
    useTemplateStore.getState().applyTemplate(buildDraftTemplate(variant, draft));
    await new Promise((r) => setTimeout(r));
  }, data);

  for (const label of ['OGraf (EBU) export', 'SPX export', 'HTML overlay (OBS / vMix)', 'CasparCG export']) {
    const zip = await downloadTarget(page, label);
    const all = Object.values(await textEntries(zip)).join('\n');
    // OGraf carries its CSS inside a JS string, so a quote may arrive escaped.
    const face = /@font-face\s*\{[^}]*font-family:\s*\\?"role face\\?"[^}]*\}/.exec(all)?.[0];
    expect(face, `${label}: no @font-face for the heading's imported font`).toBeTruthy();
    expect(all, `${label}: the heading does not point at the imported font`).toMatch(/--font-heading:\s*\\?"role face/);
    // A folder package ships the file beside the CSS; a single-file one inlines it in the rule.
    const shipsFile = Object.keys(zip.files).some((p) => p.endsWith('fonts/role-face.woff2')) || face!.includes('data:font/');
    expect(shipsFile, `${label}: the imported font's file is not in the package`).toBe(true);
  }
});

// THE PIN STRIP ON THE EXPORTED CONTROLLER (docs/work-specs/show-control-surfaces/spec.md AC-7). The
// studio's pins are baked at export: a pinned cue the controller airs is a chip with its own Play
// and Out, in pin order; a pinned folder (folders do not travel) and a pinned live candidate cue
// (left out of the controller, E7.1) are named once under the strip, never redirected. A chip
// presses its own cue and never moves the selection.
test('the exported controller carries the pin strip for the cues it airs and names the pins it leaves out (show-control-surfaces AC-7)', async ({ page, context }) => {
  test.setTimeout(120_000);
  await page.goto('/app');
  await page.keyboard.press('Escape');
  const exported = await page.evaluate(async () => {
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const shows = await __noacgImport('/src/model/shows.ts');
    const { buildShowZipFor } = await __noacgImport('/src/export/showExport.ts');
    const { withPinnedItem } = await __noacgImport('/src/model/profile.ts');
    const show = shows.createShowNamed('Pin Night');
    shows.addGraphicToShow(show.id, { ...variantById('sb03')!.create({}), name: 'House Score' });
    shows.addGraphicToShow(show.id, { ...variantById('sb22')!.create({}), name: 'Podiums' });
    const added = shows.loadShows().find((s) => s.id === show.id)!;
    shows.setShowGraphicLayer(show.id, added.graphics[0].id, 20);
    shows.setShowGraphicLayer(show.id, added.graphics[1].id, 21);
    const [scoreCue, podiumCue] = added.cues!;
    shows.updateShowCue(show.id, scoreCue.id, { label: 'Score up' });
    shows.updateShowCue(show.id, podiumCue.id, { label: 'Count bug' });
    shows.addShowCue(show.id, added.graphics[0].id, { label: 'Halftime' });
    const halftime = shows.loadShows().find((s) => s.id === show.id)!.cues!.find((c) => c.label === 'Halftime')!;
    const { folderId } = shows.addFolderFromSelection(show.id, [halftime.id], 'Results');
    let profile = withPinnedItem(undefined, { kind: 'folder', id: folderId! }, true);
    profile = withPinnedItem(profile, { kind: 'cue', id: podiumCue.id }, true);
    profile = withPinnedItem(profile, { kind: 'cue', id: scoreCue.id }, true);
    shows.setShowProfile(show.id, profile);
    // The count bug shows a live candidate: the cue carries a selection (E7.1).
    const saved = shows.loadShows().find((s) => s.id === show.id)!;
    const withCandidate = { ...saved, cues: saved.cues!.map((c) => (c.id === podiumCue.id ? { ...c, selection: { v: 1, recipe: 'r', key: [1] } } : c)) };
    const zip = await buildShowZipFor(withCandidate as typeof saved, 'html-overlay');
    const files: Record<string, string> = {};
    for (const n of Object.keys(zip.files)) {
      if (!zip.files[n].dir && /\.(html|json)$/.test(n)) files[n.replace(/^[^/]+\//, '')] = await zip.file(n)!.async('string');
    }
    return { files, scoreId: scoreCue.id };
  });

  const { serve, rows } = relayServe(new Map(Object.entries(exported.files)));
  const origin = 'http://pin-strip-host.local';
  const ctl = await context.newPage();
  await routeOrigin(ctl, origin, serve);
  await ctl.goto(`${origin}/controller.html`, { waitUntil: 'load' });
  await expect(ctl.locator('#mode')).toContainText('SHOW');

  // The strip holds the cue alone; the other two pins are said once under it.
  const chips = ctl.getByTestId('pin-strip').getByTestId('pin-chip');
  await expect(chips).toHaveCount(1);
  const chip = chips.first();
  await expect(chip).toHaveAttribute('data-id', exported.scoreId);
  await expect(chip.locator('.pin-name')).toHaveText('Score up');
  await expect(ctl.getByTestId('pin-left-out')).toHaveText('Left out here: Results (folder), Count bug (live candidate).');
  const out = chip.getByTestId('pin-out');
  await expect(out).toBeDisabled();

  // Another cue selected: Play airs the pinned cue and the selection stays where it was.
  await ctl.locator('.cue', { hasText: 'Halftime' }).click();
  await expect(ctl.locator('#ed-name')).toHaveText('Halftime');
  const program = () => rows.filter((r) => r.stream === 'program');
  const before = program().length;
  await chip.getByTestId('pin-play').click();
  await expect(chip).toHaveAttribute('data-live', 'true', { timeout: 10_000 });
  await expect(ctl.locator('.cue', { hasText: 'Score up' })).toHaveClass(/on-air/);
  expect(program().slice(before).map((r) => (r.msg as { t: string; cue?: string }).t)).toEqual(['update', 'play', 'cue']);
  expect(program().slice(before).every((r) => r.graphic === 'House Score')).toBe(true);
  await expect(ctl.locator('#ed-name')).toHaveText('Halftime');

  // Out clears it, and the chip greys its Out again.
  await expect(out).toBeEnabled();
  await out.click();
  await expect(chip).not.toHaveAttribute('data-live', 'true', { timeout: 10_000 });
  expect(program().slice(-2)).toMatchObject([
    { graphic: 'House Score', msg: { t: 'stop' } },
    { graphic: 'House Score', msg: { t: 'cue', cue: null } },
  ]);
  await expect(out).toBeDisabled();
  await expect(ctl.locator('#ed-name')).toHaveText('Halftime');
  await ctl.close();
});
