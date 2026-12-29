// covers: src/export/**, src/control/**
// covers: src/components/fields/**, src/components/OldControlLink.tsx
// covers: src/components/{ExportSurface.tsx,PlayoutCompatibility.tsx}
// covers: src/components/home/ProductionShell.tsx, src/components/home/sections/ProductionsSection.tsx
// focus

import { test, expect, type Route } from '@playwright/test';
import { addCatalogGraphic, bootstrapGraphic, openProductionWithCurrent, openWorkingGraphicInEditor } from './_create';
import { importProofCase } from './_proofCase';
import JSZip from 'jszip';
import { readFileSync } from 'node:fs';
import { installDoor } from './_door';
import { settleDurableWrites } from './_durable';

// This file serves documents the app does not boot; they need the door too (e2e/_door.ts).
test.beforeEach(({ context }) => installDoor(context));

// Phase 5: SHOWS — the rundown level. A show collects graphics that run together; its
// export packages every graphic plus ONE aggregated control page (a card per graphic,
// each driving its own BroadcastChannel independently).

test('a show collects graphics in rundown order and exports one aggregated panel', async ({ page, context }) => {
  // Two graphics into one production: the working graphic through the production door, the
  // second through the rundown's own add (the same model call its "+ Add" makes).
  await bootstrapGraphic(page, { category: 'lower-third', name: 'Hairline' });
  const showId = await openProductionWithCurrent(page, 'Evening Show');
  await addCatalogGraphic(page, showId, 'Arena Quiz');

  // Both graphics reached the production, each with its own layer — read off the RUNDOWN, which
  // is the only list of what a production holds (docs/PLAYOUT_DASHBOARD.md §5). Layers are
  // numbers, distinct on arrival from 20 up.
  const cueRows = page.getByTestId('cue-list').locator('.pd-cue');
  await expect(cueRows).toHaveCount(2);
  await expect(cueRows.nth(0)).toContainText('Hairline');
  await expect(cueRows.nth(0).getByTestId('cue-layer')).toHaveText('20');
  await expect(cueRows.nth(1)).toContainText('Arena Quiz');
  await expect(cueRows.nth(1).getByTestId('cue-layer')).toHaveText('21');

  // Export: the target picker (it opens on OBS, with SPX right under it), one folder per graphic + the
  // aggregated show panel. Export is in the header's Setup menu.
  await page.getByTestId('production-setup').click();
  await page.getByTestId('export-production').click();
  await expect(page.getByTestId('production-export-dialog')).toBeVisible();
  await expect(page.getByTestId('prod-target-html-overlay')).toBeChecked();
  await expect(page.locator('[data-testid^="prod-target-"]').nth(1)).toHaveAttribute('data-testid', 'prod-target-spx');
  await page.getByTestId('prod-target-spx').check();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('prod-export-download').click(),
  ]);
  const zip = await JSZip.loadAsync(readFileSync(await download.path()));
  const names = Object.keys(zip.files);
  // Template files carry the GRAPHIC'S NAME (an SPX rundown lists files; index.html-per-folder
  // listed every NoaCG template as "index" — student-release acceptance finding).
  expect(names).toContain('evening_show/hairline/hairline.html');
  expect(names).toContain('evening_show/arena_quiz/arena_quiz.html');
  expect(names).toContain('evening_show/show_controlpanel.shtml');
  expect(names.filter((n) => n.endsWith('index.html'))).toEqual([]);

  const panelHtml = await zip.file('evening_show/show_controlpanel.shtml')!.async('string');
  expect(panelHtml).toContain('spx-control-hairline'); // each card on its own channel
  expect(panelHtml).toContain('spx-control-arena_quiz');
  expect(panelHtml).toContain('Select answer'); // the quiz's machine buttons ride along

  // ── Round-trip: the ONE panel drives both graphics independently. ──
  const files = new Map<string, string>();
  for (const n of names) {
    if (!zip.files[n].dir) files.set(n.replace(/^evening_show\//, ''), await zip.file(n)!.async('string'));
  }
  const serve = (route: Route) => {
    const path = new URL(route.request().url()).pathname.replace(/^\//, '');
    const body = files.get(path);
    if (body == null) return route.fulfill({ status: 404, body: 'nf' });
    const ct = path.endsWith('.css') ? 'text/css' : path.endsWith('.js') ? 'application/javascript' : 'text/html';
    return route.fulfill({ status: 200, contentType: ct, body });
  };

  const third = await context.newPage();
  await third.route('http://show-rt.local/**', serve);
  await third.goto('http://show-rt.local/hairline/hairline.html', { waitUntil: 'load' });

  const quiz = await context.newPage();
  await quiz.route('http://show-rt.local/**', serve);
  await quiz.goto('http://show-rt.local/arena_quiz/arena_quiz.html', { waitUntil: 'load' });

  const panel = await context.newPage();
  await panel.route('http://show-rt.local/**', serve);
  await panel.goto('http://show-rt.local/show_controlpanel.shtml', { waitUntil: 'load' });

  await expect(panel.locator('.card')).toHaveCount(2);
  const thirdCard = panel.locator('.card', { hasText: 'Hairline' });
  const quizCard = panel.locator('.card', { hasText: 'Arena Quiz' });

  // Play the lower third from ITS card: it enters; the quiz stays at rest.
  await thirdCard.getByRole('button', { name: '▶ Play' }).click();
  await expect
    .poll(async () => third.locator('.lower-third').evaluate((el) => getComputedStyle(el).opacity))
    .toBe('1');
  await expect
    .poll(async () =>
      quiz.evaluate(() => {
        const w = window as unknown as { noacgMachineState?: () => { groups: Record<string, string> } };
        return w.noacgMachineState?.().groups.main ?? null;
      }),
    )
    .toBe('off');

  // Drive the quiz from ITS card — the machine advances, the lower third is untouched.
  await quizCard.getByRole('button', { name: '▶ Play' }).click();
  await quizCard.getByRole('button', { name: '⚡ Select answer' }).click();
  await expect
    .poll(async () =>
      quiz.evaluate(() => {
        const w = window as unknown as { noacgMachineState?: () => { groups: Record<string, string> } };
        return w.noacgMachineState?.().groups.main ?? null;
      }),
    )
    .toBe('selected');
  await expect(quizCard.locator('.state-chip')).toContainText('Answer selected');

  await panel.close();
  await quiz.close();
  await third.close();
});

test('offline: an old control link says it no longer works, with a way home', async ({ page }) => {
  // The hosted control page is retired (docs/work-specs/retire-hosted-control AC-2). The e2e
  // server pins offline mode (no Supabase env), where no production is published, so an old
  // `?control=` link answers at once rather than spinning. The configured half (a published slug
  // opens its production, an outage keeps asking) is e2e/configured/operator-outage-not-unpublished.spec.ts.
  await page.goto('/app?control=some-slug');
  const card = page.getByTestId('old-control-link');
  await expect(card).toHaveAttribute('data-state', 'gone');
  await expect(card).toContainText('This link no longer works');
  await card.getByRole('link', { name: 'Go to NoaCG Studio' }).click();
  await expect(page.getByTestId('home-page')).toBeVisible();
});

test('shows and videos ride the storage seam (the sync engine sees and writes both kinds)', async ({ page }) => {
  await page.goto('/app');
  await page.keyboard.press('Escape');
  const result = await page.evaluate(async () => {
    const { LocalStorageProvider } = await __noacgImport('/src/backend/storage.ts');
    const { SYNC_KINDS } = await __noacgImport('/src/backend/sync.ts');
    const { createShow, loadShows } = await __noacgImport('/src/model/shows.ts');
    const provider = new LocalStorageProvider();

    createShow('Sync Me');
    const shows = await provider.list('show');

    // A pulled video record (another device's save) lands through put(), tombstone and all.
    const videoBody = {
      id: '7f9b2f6a-1111-4222-8333-444455556666',
      name: 'Pulled clip',
      updatedAt: '2026-07-21T00:00:00.000Z',
      project: { kind: 'video', id: '7f9b2f6a-1111-4222-8333-444455556666', name: 'Pulled clip', tsx: 'export default 1' },
    };
    await provider.put({ kind: 'video', id: videoBody.id, updatedAt: videoBody.updatedAt, body: videoBody });
    const videos = await provider.list('video');

    return {
      kinds: SYNC_KINDS,
      showListed: shows.some((r) => (r.body as { name: string }).name === 'Sync Me'),
      showLive: loadShows().some((s) => s.name === 'Sync Me'),
      videoListed: videos.some((r) => r.id === videoBody.id),
    };
  });
  // 'graphic' joined with the graphics library; 'packet' left with the packages retirement
  // (docs/SAVED_CONTENT_MODEL.md - old packet rows stay inert, simply never fetched).
  expect(result.kinds).toEqual(['look', 'brand', 'project', 'show', 'video', 'graphic', 'profile']);
  expect(result.showListed).toBe(true);
  expect(result.showLive).toBe(true);
  expect(result.videoListed).toBe(true);
});

test('production export packages for the other registry targets through the same per-graphic builders', async ({ page }) => {
  // The target picker's build path (buildShowZipFor): every non-SPX flavor reuses the
  // per-graphic target packagers verbatim, merged under one show folder. Pin the layouts and
  // that the CasparCG flavor actually PLAYS (self-contained, host-driven, no receiver).
  await page.goto('/app');
  await page.keyboard.press('Escape');
  const result = await page.evaluate(async () => {
    const { variantsFor } = await __noacgImport('/src/templates/catalog.ts');
    const { buildShowZipFor } = await __noacgImport('/src/export/showExport.ts');
    const third = variantsFor('lower-third')[0].create({});
    const quiz = variantsFor('quiz')[0].create({});
    const graphics = [third, quiz].map((template, i) => ({
      id: `g-${i}`, name: template.name, type: template.type, savedAt: '2026-01-01T00:00:00.000Z', template,
      layer: 20 + i,
    }));
    const show = { id: 'b0b0b0b0-c1c1-4d2d-8e3e-f4f4f4f4f4f4', name: 'Flavor Show', graphics, updatedAt: '2026-01-01T00:00:00.000Z', hostedSlug: 'x' };

    const list = async (targetId: string) => {
      const zip = await buildShowZipFor(show, targetId);
      const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir);
      return { names, zip };
    };

    const caspar = await list('casparcg');
    const overlay = await list('html-overlay');
    const ograf = await list('ograf');
    // The lower third's own file, named by its slug inside its own folder.
    const casparHtmlPath = caspar.names.find((n) => /^flavor_show\/([^/]+)\/\1\.html$/.test(n))!;
    const casparHtml = await caspar.zip.file(casparHtmlPath)!.async('string');
    // The aggregated field reference: one table per graphic, each on its own layer, with the
    // IDs a playout client sends. And the GUIDE ONLY DESCRIBES WHAT IS IN THE FOLDER — the
    // CasparCG flavor bundles no launcher, so it must not name one (acceptance round 2).
    const casparFields = await caspar.zip.file('flavor_show/FIELDS.md')!.async('string');
    const overlayFields = await overlay.zip.file('flavor_show/FIELDS.md')!.async('string');
    const casparGuide = await caspar.zip.file('flavor_show/GETTING-ON-AIR.md')!.async('string');
    const overlayGuideText = await overlay.zip.file('flavor_show/GETTING-ON-AIR.md')!.async('string');
    return {
      casparNames: caspar.names,
      overlayHasShowPanel: overlay.names.includes('flavor_show/show_controlpanel.html'),
      overlayGuide: overlay.names.includes('flavor_show/GETTING-ON-AIR.md'),
      ografManifests: ograf.names.filter((n) => n.endsWith('.ograf.json')).length,
      casparHtml,
      casparReceiverFree: !casparHtml.includes('== HOSTED CONTROL'),
      casparFields,
      overlayFields,
      ografHasFields: ograf.names.includes('flavor_show/FIELDS.md'),
      casparGuideNamesLauncher: casparGuide.includes('Start controller.cmd'),
      overlayGuideNamesLauncher: overlayGuideText.includes('Start controller.cmd'),
      overlayHasLauncher: overlay.names.includes('flavor_show/Start controller.cmd'),
    };
  });

  // Each graphic is its own CasparCG sub-package: folder + self-contained html + README. The
  // GRAPHIC files are counted, so the operator page each sub-package has carried since
  // 2026-09-04 is filtered out - the sibling counts in e2e/wizard-kit.spec.ts read the same way.
  expect(
    result.casparNames.filter(
      (n) => /^flavor_show\/[^/]+\/[^/]+\.html$/.test(n) && !n.endsWith('controlpanel.html'),
    ),
  ).toHaveLength(2);
  // …and every one of those sub-packages carries the panel, not just the first.
  expect(result.casparNames.filter((n) => n.endsWith('/controlpanel.html'))).toHaveLength(2);
  expect(result.casparNames.filter((n) => n.endsWith('README.md')).length).toBeGreaterThanOrEqual(3); // per graphic + the show's
  expect(result.overlayHasShowPanel).toBe(true);
  expect(result.overlayGuide).toBe(true);
  expect(result.ografManifests).toBe(2);
  expect(result.casparReceiverFree).toBe(true);

  // Every flavor ships the field/ID reference, and the production one indexes each graphic by
  // its own playout layer.
  expect(result.ografHasFields).toBe(true);
  expect(result.casparFields).toContain('| ID | Field | Type | Default value |');
  expect(result.casparFields).toContain('| `f0` |');
  expect(result.casparFields).toMatch(/\|\s*20\s*\|.+\|\s*\d+\s*\|/); // the layer index row
  // Each graphic carries the CasparCG CLIENT's steps for ITS OWN layer — the production is
  // where "which number goes in the video layer box" actually differs per graphic.
  expect(result.casparFields.match(/## In the CasparCG Client/g)).toHaveLength(2);
  expect(result.casparFields).toContain('Set the video layer to 20');
  expect(result.casparFields).toContain('Set the video layer to 21');
  // The overlay flavour drives its graphics from the bundled controller, so the client steps
  // would be noise there — they ship only where a CasparCG server receives the package.
  expect(result.overlayFields).not.toContain('In the CasparCG Client');
  // A guide names the launcher only where the launcher is.
  expect(result.overlayHasLauncher).toBe(true);
  expect(result.overlayGuideNamesLauncher).toBe(true);
  expect(result.casparGuideNamesLauncher).toBe(false);

  // The CasparCG flavor plays like the host drives it.
  const view = await page.context().newPage();
  await view.setContent(result.casparHtml, { waitUntil: 'load' });
  await view.evaluate(() => {
    (window as unknown as { update(raw: string): void }).update('{"f0":"Caspar Flavor"}');
    (window as unknown as { play(): void }).play();
  });
  await expect
    .poll(async () => view.locator('.lower-third, .quiz').first().evaluate((el) => getComputedStyle(el).opacity))
    .toBe('1');
  await view.close();
});

test('a production package never carries the hosted receiver, and each graphic gets its own playout layer', async ({ page }) => {
  // Student-release acceptance regression (2026-08-05): a PUBLISHED show used to bake the
  // hosted-log receiver into every exported graphic. Under SPX/CasparCG the HOST drives the
  // template, and the receiver's boot recovery snapped the graphic to its last REPORTED state
  // (usually off) one RPC round-trip after play() — "the graphic flashes in and disappears"
  // on real hardware. The package is the offline door: no receiver, published or not.
  // Cloud-driven browser sources are the HTML-overlay flavor's job, opt-in.
  await page.goto('/app');
  await page.keyboard.press('Escape');
  const result = await page.evaluate(async () => {
    const { variantsFor } = await __noacgImport('/src/templates/catalog.ts');
    const { buildShowZip } = await __noacgImport('/src/export/showExport.ts');
    const { slug } = await __noacgImport('/src/model/slug.ts');
    const third = variantsFor('lower-third')[0].create({});
    const ticker = variantsFor('ticker')[0].create({});
    // Layers are the numbers the OPERATOR chose (docs/PLAYOUT_DASHBOARD.md §5) — addGraphicToShow
    // hands out 20, 21, … so a hand-built pool states the same thing explicitly.
    const graphics = [third, ticker].map((template, i) => ({
      id: `g-${i}`, name: template.name, type: template.type, savedAt: '2026-01-01T00:00:00.000Z', template,
      layer: 20 + i,
    }));
    const base = { id: 'a0a0a0a0-b1b1-4c2c-8d3d-e4e4e4e4e4e4', name: 'Baked Show', graphics, updatedAt: '2026-01-01T00:00:00.000Z' };
    const backend = { ref: 'testref', key: 'sb_publishable_testkey' };

    const zip = await buildShowZip({ ...base, hostedSlug: 'slug-under-test' }, { hostedBackend: backend });
    const texts: Record<string, string> = {};
    for (const n of Object.keys(zip.files)) {
      if (!zip.files[n].dir && /\.(html|js|md)$/.test(n)) texts[n] = await zip.file(n)!.async('string');
    }
    const jsPaths = Object.keys(texts).filter((n) => n.endsWith('js/template.js'));
    const layerOf = (name: string) => {
      const html = texts[`baked_show/${slug(name)}/${slug(name)}.html`];
      return {
        play: html?.match(/"playlayer":\s*"(\d+)"/)?.[1] ?? null,
        web: html?.match(/"webplayout":\s*"(\d+)"/)?.[1] ?? null,
      };
    };

    return {
      anyReceiver: jsPaths.some((p) => texts[p].includes('== HOSTED CONTROL')),
      snapshotClean: graphics.every((g) => !g.template.js.includes('== HOSTED CONTROL')),
      // The package declares the operator's layer ORDER in SPX's own range - every generated
      // template used to say playlayer '7', so two templates in one SPX rundown evicted each
      // other, and the stored 20, 21 both landed on 5 in SPX 1.4 Solo, which caps at 5.
      thirdLayer: layerOf(third.name),
      tickerLayer: layerOf(ticker.name),
      readme: texts['baked_show/README.md'],
      guideShipped: Object.keys(texts).some((n) => n.endsWith('GETTING-ON-AIR.md')),
    };
  });
  expect(result.anyReceiver).toBe(false);
  expect(result.snapshotClean).toBe(true);
  expect(result.thirdLayer).toEqual({ play: '1', web: '1' });
  expect(result.tickerLayer).toEqual({ play: '2', web: '2' });
  // The README names both numbers, so the dashboard's 20 and SPX's 1 are one fact.
  expect(result.readme).toContain('(SPX layer 1, production layer 20)');
  expect(result.readme).toContain('(SPX layer 2, production layer 21)');
  expect(result.readme).not.toContain('SPX 1.4 Solo has 5 layers');
  expect(result.guideShipped).toBe(true);
});

test('the SPX package carries a ready SPX project: the templates as SPX imports them and the cues as a rundown', async ({ page }) => {
  // docs/SPX_ON_A_REAL_SERVER.md §11: the operator copies the folder and DATAROOT/<show> into SPX,
  // opens the rundown, and plays the production's cues with their values, on the package's layers.
  // The item shape itself is pinned against SPX's own sample by scripts/spx-rundown.test.mjs.
  await page.goto('/app');
  await page.keyboard.press('Escape');
  const result = await page.evaluate(async () => {
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const { buildShowZip } = await __noacgImport('/src/export/showExport.ts');
    const { parseDefinition } = await __noacgImport('/src/model/spxDefinition.ts');
    const hairline = variantById('lt01')!.create({});
    const quiz = variantById('qz04')!.create({});
    const graphics = [hairline, quiz].map((template, i) => ({
      id: `g-${i}`, name: template.name, type: template.type, savedAt: '2026-01-01T00:00:00.000Z', template,
      layer: 21 - i,
    }));
    const base = { id: 'c1c1c1c1-d2d2-4e3e-8f4f-a5a5a5a5a5a5', name: 'Rundown Show', graphics, updatedAt: '2026-01-01T00:00:00.000Z' };
    const cues = [
      { id: 'c-1', sourceId: 'g-0', label: 'Anna Andersson', values: { f0: 'Anna Andersson', f1: 'Presenter' } },
      { id: 'c-2', sourceId: 'g-1', label: 'Question one', values: { f0: 'Which planet is red?' } },
      { id: 'c-3', sourceId: 'clip-1', source: 'playout' as const, label: 'Opener clip', values: {} },
      { id: 'c-4', sourceId: 'g-0', label: '', values: { f0: 'Ben Berg', f1: 'Reporter' } },
    ];
    const read = async (show: Parameters<typeof buildShowZip>[0]) => {
      const zip = await buildShowZip(show);
      const text = (n: string) => zip.file(`rundown_show/${n}`)?.async('string') ?? Promise.resolve(null);
      const profile = JSON.parse((await text('DATAROOT/rundown_show/profile.json'))!);
      const rundown = JSON.parse((await text('DATAROOT/rundown_show/data/rundown.json'))!);
      // Each relpath, read from SPX's templates folder with this folder in it, is a file the zip has.
      const missing = profile.templates.filter((t: { relpath: string }) => !zip.file(t.relpath.slice(1)));
      // The profile's settings and fields are what SPX's import reads from each template's own file.
      const imported = await Promise.all(
        profile.templates.map(async (t: { relpath: string }) => parseDefinition(await zip.file(t.relpath.slice(1))!.async('string'))),
      );
      return { profile, rundown, missing: missing.length, imported, readme: await text('README.md'), guide: await text('GETTING-ON-AIR.md') };
    };
    return { withCues: await read({ ...base, cues }), without: await read(base) };
  });

  const { profile, rundown, imported, readme, guide } = result.withCues;
  expect(result.withCues.missing).toBe(0);
  expect(profile.templates.map((t: { relpath: string }) => t.relpath)).toEqual([
    '/rundown_show/hairline/hairline.html',
    '/rundown_show/clean_quiz/clean_quiz.html',
  ]);
  profile.templates.forEach((t: Record<string, unknown>, i: number) => {
    const def = imported[i]!;
    expect(Object.fromEntries(Object.keys(def.settings).map((k) => [k, t[k]]))).toEqual(def.settings);
    expect(t.DataFields).toEqual(JSON.parse(JSON.stringify(def.fields)));
  });
  // The operator's layers 21 and 20 in SPX's range, the same numbers the template files declare.
  expect(profile.templates.map((t: { webplayout: string }) => t.webplayout)).toEqual(['2', '1']);
  // One item per graphic cue, in rundown order; the clip cue has no SPX template.
  expect(rundown.templates.map((t: { description: string }) => t.description)).toEqual(['Anna Andersson', 'Question one', 'Hairline']);
  expect(rundown.templates.map((t: { webplayout: string }) => t.webplayout)).toEqual(['2', '1', '2']);
  expect(rundown.templates[0].DataFields.map((f: { value: string }) => f.value)).toEqual(['Anna Andersson', 'Presenter']);
  expect(rundown.templates[2].DataFields.map((f: { value: string }) => f.value)).toEqual(['Ben Berg', 'Reporter']);
  expect(rundown.templates[1].DataFields[0].value).toBe('Which planet is red?');
  expect(new Set(rundown.templates.map((t: { itemID: string }) => t.itemID)).size).toBe(3);
  expect(readme).toContain('## The SPX project and rundown (DATAROOT/rundown_show)');
  expect(readme).toContain('`ASSETS/templates/rundown_show/`');
  expect(readme).toContain('1 cue of this production plays a clip from the playout server');
  expect(guide).toContain('DATAROOT/rundown_show');

  // No cues yet: one item per graphic, so the rundown is never empty.
  expect(result.without.rundown.templates.map((t: { description: string }) => t.description)).toEqual(['Hairline', 'Clean Quiz']);
  expect(result.without.readme).not.toContain('playout server');
});

test('a production\'s numbers are text fields in its SPX project, and what its cues hold airs as it stands', async ({ page }) => {
  // Issue #4945. The package reads a figure typed in SPX, but not one nobody typed there.
  await page.goto('/app');
  await page.keyboard.press('Escape');
  const result = await page.evaluate(async () => {
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const { buildShowZip } = await __noacgImport('/src/export/showExport.ts');
    const template = variantById('sb05')!.create({});
    const graphics = [{ id: 'g-0', name: 'Score', type: template.type, savedAt: '2026-01-01T00:00:00.000Z', template, layer: 20 }];
    const cues = [{ id: 'c-1', sourceId: 'g-0', label: 'Share', values: { f1: '48,1' } }];
    const zip = await buildShowZip({ id: 'c1c1c1c1-d2d2-4e3e-8f4f-a5a5a5a5a5a5', name: 'Figures', graphics, cues, updatedAt: '2026-01-01T00:00:00.000Z' });
    const { templates } = JSON.parse(await zip.file('figures/DATAROOT/figures/data/rundown.json')!.async('string'));
    const html = await zip.file(templates[0].relpath.slice(1))!.async('string');
    const script = new DOMParser().parseFromString(html, 'text/html').getElementById('noacg-spx-text')!.textContent!;
    // The script over a page of its own, played by SPX.
    const seen: string[] = [];
    const page = { setFieldValue() {}, update: (data: string) => seen.push(JSON.parse(data).f1) };
    new Function('window', script)(page);
    for (const f1 of ['48,1', '48,2']) page.update(JSON.stringify({ f1, epochID: '1' }));
    const { ftype, value } = templates[0].DataFields.find((f: { field: string }) => f.field === 'f1');
    return { ftype, value, seen };
  });
  expect(result).toEqual({ ftype: 'textfield', value: '48,1', seen: ['48,1', '48.2'] });
});

test('the SPX package says what it leaves behind, and the SPX rule for the votes board Shown field', async ({ page }) => {
  // docs/CONTROL_PANEL_ANY_GRAPHIC.md §6h: the SPX starter package is the proof case's offline
  // fallback, and it carries no bindings and no tree (§6f, by design). What was wrong is that it
  // said nothing about it, and that an SPX Update after Continue hands the votes board its stored
  // Shown = votes back and clears the reveal. The package now says both, in the SPX operator's own
  // actions. The bindings are written through the model's own doors.
  await importProofCase(page);
  const texts = await page.evaluate(async () => {
    const { loadShows, setFieldBindings, setShowSeedData } = await __noacgImport('/src/model/shows.ts');
    const { buildShowZip } = await __noacgImport('/src/export/showExport.ts');
    const { variantsFor } = await __noacgImport('/src/templates/catalog.ts');
    const id = loadShows().find((s) => s.graphics.some((g) => g.name === 'Votes board'))!.id;
    setFieldBindings(id, [
      { graphic: 'Votes board', fieldId: 'f5', path: 'panel.alex.name' },
      { graphic: 'Totals board', fieldId: 'f0', path: 'panel.alex.name' },
      { graphic: 'Totals board', fieldId: 'f5', path: 'panel.alex.points' },
    ]);
    setShowSeedData(id, { panel: { alex: { name: 'Alex', points: 3 } } });
    // A profile as a build from before 2026-10-02 stored it, with a Combined control in it. The
    // control was removed from the product, so the package must say nothing about it.
    const legacyProfile = {
      v: 1,
      arrange: {},
      combine: [
        {
          id: 'reveal-then-points',
          name: 'Reveal, then the points',
          steps: [
            { kind: 'event', graphic: 'Votes board', control: 'reveal' },
            { kind: 'event', graphic: 'Totals board', control: 'plus2', after: 5, ask: { default: true } },
          ],
        },
      ],
    };
    const read = async (show: Parameters<typeof buildShowZip>[0]) => {
      const zip = await buildShowZip(show);
      const file = (suffix: string) => zip.file(new RegExp(`^[^/]+/${suffix}$`))[0].async('string');
      return { readme: await file('README\\.md'), guide: await file('GETTING-ON-AIR\\.md') };
    };
    const show = loadShows().find((s) => s.id === id)!;
    const third = variantsFor('lower-third')[0].create({});
    return {
      built: await read({ ...show, profile: legacyProfile as never }),
      bare: await read({ ...show, profile: undefined, bindings: undefined, data: undefined }),
      plain: await read({
        id: 'b0b0b0b0-b1b1-4c2c-8d3d-e4e4e4e4e4e4',
        name: 'Plain Show',
        updatedAt: '2026-01-01T00:00:00.000Z',
        graphics: [{ id: 'g-0', name: third.name, type: third.type, savedAt: '2026-01-01T00:00:00.000Z', template: third, layer: 20 }],
      }),
    };
  });

  const LEFT = 'What SPX does not carry from this production';
  const RULE = 'Update after Continue, in SPX';
  for (const text of [texts.built.readme, texts.built.guide]) {
    expect(text).toContain(LEFT);
    // A stored Combined control is ignored: Combined controls were removed, so the package has
    // nothing to say about one.
    expect(text).not.toContain('combined control');
    expect(text).not.toContain('Reveal, then the points');
    // The bindings, by path, where each one lands; and the tree.
    expect(text).toContain('`panel.alex.name`: Votes board › Panelist 1, Totals board › Name 1');
    expect(text).toContain('`panel.alex.points`: Totals board › Points 1');
    expect(text).toContain('The production data');
    // The Shown rule: finish the picks before Continue; Stop, Play, Continue to recover.
    expect(text).toContain(RULE);
    expect(text).toContain("Votes board's hidden **Shown** field (`f16`)");
    expect(text).toContain('Finish every field on Votes board before **Continue**');
    expect(text).toContain('recover with **Stop**, **Play**, **Continue**');
  }
  // No profile, no bindings, no tree: nothing is left behind, so nothing says so. The Shown rule
  // stays, because it is the votes board's own behaviour in SPX, with or without a profile.
  for (const text of [texts.bare.readme, texts.bare.guide]) {
    expect(text).not.toContain(LEFT);
    expect(text).not.toContain('combined control');
    expect(text).not.toContain('panel.alex');
    expect(text).toContain(RULE);
  }
  // A production of graphics with no reported field gets neither.
  for (const text of [texts.plain.readme, texts.plain.guide]) {
    expect(text).not.toContain(LEFT);
    expect(text).not.toContain(RULE);
  }
});

test('the single SPX and the CasparCG packages say the votes board rule too', async ({ page, context }) => {
  // Issue #788: the Shown rule was written only at the SPX production's root. A single SPX export
  // of the votes board, each graphic folder, and the CasparCG flavours carried none, though a
  // CasparCG client also stores an item's data and sends all of it with every Update.
  await importProofCase(page);
  const out = await page.evaluate(async () => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const { buildShowZip, buildShowZipFor } = await __noacgImport('/src/export/showExport.ts');
    const { spxTarget } = await __noacgImport('/src/export/targets/spxStarter.ts');
    const { casparTarget } = await __noacgImport('/src/export/targets/casparcg.ts');
    const { buildGraphicPackage } = await __noacgImport('/src/export/noacgPackage.ts');
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const show = loadShows().find((s) => s.graphics.some((g) => g.name === 'Votes board'))!;
    const votes = show.graphics.find((g) => g.name === 'Votes board')!.template;
    const text = async (zip: { file(re: RegExp): { async(t: 'string'): Promise<string> }[] }, re: RegExp) =>
      zip.file(re)[0].async('string');
    const casparZip = await casparTarget.build(votes);
    return {
      spxSingle: await text(await spxTarget.build(votes), /^votes_board\/README\.md$/),
      spxFolder: await text(await buildShowZip(show), /^[^/]+\/votes_board\/README\.md$/),
      // The dual NoaCG package plays in SPX too (issue #888).
      dual: await text(await buildGraphicPackage(votes), /^votes_board\/README\.md$/),
      casparSingle: await text(casparZip, /^votes_board\/README\.md$/),
      casparRoot: await text(await buildShowZipFor(show, 'casparcg'), /^[^/]+\/README\.md$/),
      casparHtml: await text(casparZip, /^votes_board\/votes_board\.html$/),
      plainSpx: await text(await spxTarget.build(variantById('lt01')!.create({})), /^hairline\/README\.md$/),
      plainCaspar: await text(await casparTarget.build(variantById('lt01')!.create({})), /^hairline\/README\.md$/),
    };
  });
  for (const readme of [out.spxSingle, out.spxFolder, out.dual]) {
    expect(readme).toContain('Update after Continue, in SPX');
    expect(readme).toContain("Votes board's hidden **Shown** field (`f16`)");
  }
  for (const readme of [out.casparSingle, out.casparRoot]) {
    expect(readme).toContain('Update after Next, in CasparCG');
    expect(readme).toContain("Votes board's hidden **Shown** field (`f16`)");
    expect(readme).toContain('first set `f16` to `revealed` in the item\'s data');
    expect(readme).toContain('recover with **Stop**, **Play**, **Next**');
    expect(readme).not.toContain('in SPX');
  }
  expect(out.plainSpx).not.toContain('Update after');
  expect(out.plainCaspar).not.toContain('Update after');

  // What the CasparCG rule says, run in the exported file: Next marks the answer but leaves Shown
  // at votes, so any update clears the marks, and one that sends Shown = revealed keeps them.
  const air = await context.newPage();
  await air.route('http://caspar-votes.local/**', (route) => route.fulfill({ contentType: 'text/html', body: out.casparHtml }));
  await air.goto('http://caspar-votes.local/votes_board.html', { waitUntil: 'load' });
  type Verbs = { play(): void; next(): void; update(d: string): void };
  const marked = () => air.locator('.is-correct').count();
  await air.evaluate(() => (window as unknown as Verbs).play());
  await air.evaluate(() => (window as unknown as Verbs).next());
  await expect.poll(marked).toBeGreaterThan(0);
  expect(await air.locator('#f16').textContent()).toBe('votes');
  await air.evaluate(() => (window as unknown as Verbs).update(JSON.stringify({ f0: 'Alex' })));
  expect(await marked()).toBe(0);
  await air.evaluate(() => (window as unknown as Verbs).update(JSON.stringify({ f0: 'Alex', f16: 'revealed' })));
  expect(await marked()).toBeGreaterThan(0);
  await air.close();
});

test("a show export bakes each graphic's saved library entries into both panels", async ({ page }) => {
  // Entries live on the library GraphicDoc, not on the show's embedded copy — the export must
  // resolve them out of the library (by graphicId, unique-name fallback) so the aggregated
  // show panel AND each graphic's own controlpanel.html carry the switcher.
  await page.goto('/app');
  await page.keyboard.press('Escape');
  const panels = await page.evaluate(async () => {
    const { variantsFor } = await __noacgImport('/src/templates/catalog.ts');
    const { createGraphic, newEntry } = await __noacgImport('/src/model/library.ts');
    const { buildShowZip } = await __noacgImport('/src/export/showExport.ts');

    // A saved library graphic with two named entries.
    const template = variantsFor('lower-third')[0].create({});
    const firstField = template.fields[0]?.field ?? 'f0';
    const { doc } = createGraphic(template, {
      name: 'Presenter LT',
      entries: [
        newEntry('Anna · Presenter', { [firstField]: 'Anna Andersson' }),
        newEntry('Björn · Reporter', { [firstField]: 'Björn Berg' }),
      ],
    });

    // A show whose embedded copy links back to that record by graphicId (addGraphicToShow).
    const graphic = {
      id: 'g-entries', name: doc!.template.name, type: doc!.template.type,
      savedAt: '2026-01-01T00:00:00.000Z', template: doc!.template, graphicId: doc!.id,
    };
    const show = {
      id: 'b1b1b1b1-c2c2-4d3d-8e4e-f5f5f5f5f5f5', name: 'Entries Show',
      graphics: [graphic], updatedAt: '2026-01-01T00:00:00.000Z',
    };
    const zip = await buildShowZip(show);
    const at = (suffix: string) => {
      const path = Object.keys(zip.files).find((n) => n.endsWith(suffix))!;
      return zip.file(path)!.async('string');
    };
    return { aggregated: await at('show_controlpanel.shtml'), perGraphic: await at('presenter_lt/controlpanel.shtml') };
  });

  for (const html of [panels.aggregated, panels.perGraphic]) {
    expect(html).toContain('Anna · Presenter');
    expect(html).toContain('Björn · Reporter');
    expect(html).toContain('Anna Andersson');
    expect(html).toContain('Björn Berg');
  }
});

test('the layer stack reorders and removes; deleting the show keeps nothing behind', async ({ page }) => {
  await bootstrapGraphic(page, { category: 'lower-third', name: 'Hairline' });
  const showId = await openProductionWithCurrent(page, 'Reorder Show');
  await addCatalogGraphic(page, showId, 'Arena Quiz');

  // Arena Quiz went in last, so it took the next free number. Restacking is TYPING a number, not
  // walking arrows (docs/PLAYOUT_DASHBOARD.md §5), and the RUNDOWN is where the numbers are read:
  // there is no layer list any more.
  const rows = page.getByTestId('cue-list').locator('.pd-cue');
  const rowFor = (name: string) => rows.filter({ hasText: name }).first();
  await expect(rowFor('Arena Quiz').getByTestId('cue-layer')).toHaveText('21');
  await expect(rowFor('Hairline').getByTestId('cue-layer')).toHaveText('20');
  await rowFor('Hairline').getByTestId('select-cue').click();
  // The layer lives under the editor's Advanced, closed until asked for (plan §6.5).
  await page.getByTestId('cue-advanced-toggle').click();
  await page.getByTestId('graphic-layer').fill('30');
  await expect(rowFor('Hairline').getByTestId('cue-layer')).toHaveText('30');
  await expect(rowFor('Arena Quiz').getByTestId('cue-layer')).toHaveText('21');

  // Removal is the row's ⋯. Each graphic has one cue, so removing that cue takes the graphic with
  // it — and the menu item says so before it is pressed.
  await rowFor('Hairline').getByTestId('cue-menu').click();
  await expect(page.getByTestId('delete-cue')).toHaveText('Remove cue and graphic');
  await page.getByTestId('delete-cue').click();
  await expect(rows).toHaveCount(1);

  // Messages kept in this browser for it, and for another production (#1555).
  await page.evaluate(async (id) => {
    const { localAudienceFor } = await __noacgImport('/src/audience/localAudience.ts');
    for (const showId of [id, 'another-production']) await localAudienceFor(showId, '').addCandidates([{ author: 'Ana', body: 'Kept', source: 'Pasted' }]);
  }, showId);

  // Deleting the production is a Home action (two-step, on its row).
  await page.getByTestId('production-home').click();
  await page.getByTestId('home-nav-productions').click();
  const row = page.locator('[data-testid^="production-row-"]', { hasText: 'Reorder Show' });
  await row.getByRole('button', { name: 'Delete Reorder Show' }).click();
  await expect(row.getByTestId('production-delete-confirm')).toHaveText('Delete?');
  await row.getByTestId('production-delete-confirm').click();
  await expect(page.locator('[data-testid^="production-row-"]', { hasText: 'Reorder Show' })).toHaveCount(0);
  const stored = await page.evaluate(async () => {
    // Through the model, not the raw key: the productions live in the durable store now.
    const { loadAllShows } = await __noacgImport('/src/model/shows.ts');
    const list = loadAllShows();
    return { live: list.filter((s) => !s.deleted).length, payloads: list.map((s) => s.graphics.length) };
  });
  expect(stored.live).toBe(0); // tombstoned, payload stripped
  expect(stored.payloads).toEqual([0]);
  // A build with no sync has no restore for it, so its kept messages go now; another's stay.
  await expect.poll(() => page.evaluate(async () => {
    const { readInbox } = await __noacgImport('/src/audience/localAudience.ts');
    return Object.keys(readInbox().store);
  })).toEqual(['another-production']);
});

test('a rundown export ships the production\'s copy, and a library edit only after Update', async ({ page }) => {
  // Save the graphic to the library so the rundown copy carries a graphicId, then add it. The
  // save controls sit in the new editor's header, where the old topbar's were.
  await bootstrapGraphic(page, { category: 'lower-third', name: 'Hairline' });
  await openWorkingGraphicInEditor(page);
  await page.getByTestId('save-graphic').click();
  await page.getByTestId('save-name').fill('Anchor L3');
  await page.getByTestId('save-confirm').click();
  await expect(page.getByTestId('save-dialog')).toBeHidden();
  await openProductionWithCurrent(page, 'Live Rundown');

  // Edit the LIBRARY graphic after it is in the production — a distinctive marker in the CSS.
  await page.evaluate(async () => {
    const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
    const s = useTemplateStore.getState();
    s.applyTemplate({ ...s.template, css: s.template.css + '\n/* EDITED-AFTER-ADD */\n' });
    // Re-save so the library record (not just the working doc) carries the edit.
    const { saveCurrentGraphic } = await __noacgImport('/src/store/saveActions.ts');
    saveCurrentGraphic();
  });

  // The export lives on the production page.
  const exportedCss = async (opensOn: string) => {
    await page.getByTestId('production-setup').click();
    await page.getByTestId('export-production').click();
    await expect(page.getByTestId(`prod-target-${opensOn}`)).toBeChecked();
    await page.getByTestId('prod-target-spx').check();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('prod-export-download').click(),
    ]);
    const zip = await JSZip.loadAsync(readFileSync(await download.path()));
    const css = await zip.file('live_rundown/anchor_l3/css/template.css')!.async('string');
    await page.getByTestId('production-export-dialog').locator('.gallery-close').click();
    await expect(page.getByTestId('production-export-dialog')).toBeHidden();
    return css;
  };
  // The production's copy is the only truth (live-publishing W2, designs/G1.md R1): the export
  // ships what the monitors show, and the library edit waits for Update.
  expect(await exportedCss('html-overlay')).not.toContain('EDITED-AFTER-ADD');
  await expect(page.getByTestId('newer-design')).toContainText('Newer design in library', { timeout: 15_000 });
  await page.getByTestId('design-update').click();
  await expect(page.getByTestId('newer-design')).toHaveCount(0, { timeout: 15_000 });
  // The target somebody chose is the one the picker opens on from then on.
  expect(await exportedCss('spx')).toContain('EDITED-AFTER-ADD');
});

test('Home lists productions and the production page exports the package', async ({ page }) => {
  await bootstrapGraphic(page, { category: 'lower-third', name: 'Hairline' });
  await openProductionWithCurrent(page, 'Home Production');
  await page.getByTestId('production-back').click();
  await expect(page.getByTestId('home-page')).toBeVisible();
  await page.getByTestId('home-nav-productions').click();
  const row = page.locator('[data-testid^="production-row-"]');
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('Home Production');
  await expect(row).toContainText('1 graphic');
  // Adding a graphic auto-creates its first cue (docs/CLOUD_PLAYOUT.md §2).
  await expect(row).toContainText('1 cue');

  // The export door is on the CARD too (acceptance ask: export straight from Home), with the
  // same target picker the production page opens.
  await row.getByTestId('export-production-row').click();
  await expect(page.getByTestId('production-export-dialog')).toBeVisible();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('prod-export-download').click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/_production_html-overlay\.zip$/);
  await page.getByTestId('production-export-dialog').locator('.gallery-close').click();
  await expect(page.getByTestId('production-export-dialog')).toBeHidden();

  // The production page owns everything about one production, the offline export included.
  await row.getByTestId('open-production').click();
  await expect(page.getByTestId('production-page')).toBeVisible();
  await page.getByTestId('production-setup').click();
  await expect(page.getByTestId('export-production')).toBeVisible();

  // Packages are retired (docs/GOALS_ARCHIVE.md "Student release" step 3): no Packages nav on Home.
  await page.getByTestId('production-back').click();
  await expect(page.getByTestId('home-page')).toBeVisible();
  await expect(page.getByTestId('home-nav-packages')).toHaveCount(0);
});

test('a production is renamed from its card and from its own header, and the name is saved', async ({ page }) => {
  await bootstrapGraphic(page, { category: 'lower-third', name: 'Hairline' });
  const showId = await openProductionWithCurrent(page, 'Morning Show');
  await page.getByTestId('production-back').click();
  await page.getByTestId('home-nav-productions').click();
  const card = page.getByTestId(`production-row-${showId}`);
  const name = card.getByTestId('open-production-name');
  await expect(name).toHaveText('Morning Show');

  // The card's menu: Escape leaves the name as it was, a blank name changes nothing, Enter saves.
  await card.getByTestId('row-menu').click();
  await card.getByTestId('rename-production').click();
  const cardInput = card.getByTestId('rename-production-input');
  await cardInput.fill('Thrown away');
  await cardInput.press('Escape');
  await expect(name).toHaveText('Morning Show');
  await card.getByTestId('row-menu').click();
  await card.getByTestId('rename-production').click();
  await cardInput.fill('   ');
  await cardInput.press('Enter');
  await expect(name).toHaveText('Morning Show');
  await card.getByTestId('row-menu').click();
  await card.getByTestId('rename-production').click();
  await cardInput.fill('  Evening Show  ');
  await cardInput.press('Enter');
  await expect(name).toHaveText('Evening Show');

  // The production page's header: the name is the door, and leaving the box saves it.
  await name.click();
  await expect(page.getByTestId('production-page')).toBeVisible();
  await page.getByTestId('production-name').click();
  const header = page.getByTestId('production-name-input');
  await expect(header).toHaveValue('Evening Show');
  await header.fill('Late Show');
  await header.press('Tab');
  await expect(page.getByTestId('production-name')).toHaveText('Late Show');
  // The rundown is untouched by a rename.
  await expect(page.getByTestId('cue-list').locator('.pd-cue')).toHaveCount(1);

  // Saved, not only drawn: it survives a reload, and Home shows the new name.
  await settleDurableWrites(page);
  await page.reload();
  await expect(page.getByTestId('production-name')).toHaveText('Late Show');
  await page.getByTestId('production-back').click();
  await page.getByTestId('home-nav-productions').click();
  await expect(page.getByTestId(`production-row-${showId}`).getByTestId('open-production-name')).toHaveText('Late Show');

  // Leaving mid-edit keeps what was typed: browser Back while the box still has focus. The route
  // change removes the box without a blur, so the save has to come from leaving itself.
  await page.getByTestId(`production-row-${showId}`).getByTestId('open-production-name').click();
  await page.getByTestId('production-name').click();
  await page.getByTestId('production-name-input').fill('Night Show');
  await page.goBack();
  await expect(page.getByTestId(`production-row-${showId}`).getByTestId('open-production-name')).toHaveText('Night Show');
});
