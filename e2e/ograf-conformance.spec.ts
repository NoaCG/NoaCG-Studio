// covers: src/components/{ExportWindow,ExportSurface}.tsx
// focus
//
// OGraf conformance is checked over the whole CATALOG, so a template change can break it as
// surely as an exporter change can (a new field type, a new machine shape).
// covers: src/templates/**
// covers: src/export/noacgPackage.ts, e2e/fixtures/ograf-library/interop/{matrix.json,ebu-schema/**}

import { test, expect, type Page } from '@playwright/test';
import { installGraphicBody } from './_graphicBody';
import { exportFiles, installOgrafZip, type ExportBuild, type OgrafUsageLabel } from './_ografBuild';
import { bootstrapGraphic, openExportWindow } from './_create';
import JSZip from 'jszip';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import type { SimWin } from './_frame';
import { installDoor } from './_door';

// This file serves documents the app does not boot; they need the door too (e2e/_door.ts).
test.beforeEach(({ context }) => installDoor(context));

// OGraf v1 conformance, gated rather than remembered.
//
// exports.spec.ts already drives an exported Graphic through load → update → play → stop. This
// file covers the two halves that a hand check keeps missing:
//
//  * the MANIFEST against the spec's own schema rules, over the WHOLE catalog rather than one
//    sample graphic — the schema declares `additionalProperties: false` on every object and
//    types each property's `default` by its declared `type`, so a single category whose fields
//    differ (a checkbox, a number, a dropdown) can be the only one that emits an invalid file;
//  * the parts of the Web Component contract with a MUST in them — skipAnimation, overlapping
//    action calls, and the ReturnPayload a renderer gets when it calls an action too early or
//    after dispose(). Each one is silent when broken: the graphic keeps animating, or the
//    renderer swallows a rejected promise.
//
// Spec: https://ograf.ebu.io/v1/specification/docs/Specification.html

const SCHEMA_URL = 'https://ograf.ebu.io/v1/specification/json-schemas/graphics/schema.json';

/** The open graphic's OGraf package, downloaded through the export dialog. */
async function ografPackage(page: Page, usage?: OgrafUsageLabel): Promise<JSZip> {
  await openExportWindow(page);
  await page.locator('.issue', { hasText: 'OGraf (EBU) export' }).click();
  if (usage) await page.getByTestId('ograf-usage').getByText(usage, { exact: true }).click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /Validate & download/ }).click(),
  ]);
  return JSZip.loadAsync(readFileSync(await download.path()));
}

/** Serve an exported package from a fake origin — a minimal OGraf renderer's file access. */
async function serve(page: Page, zip: JSZip, origin: string, folder: string) {
  const files = new Map<string, Buffer>();
  for (const name of Object.keys(zip.files)) {
    if (!zip.files[name].dir) files.set(name.replace(new RegExp(`^${folder}/`), ''), await zip.file(name)!.async('nodebuffer'));
  }
  await page.route(`${origin}/**`, (route) => {
    const path = new URL(route.request().url()).pathname.replace(/^\//, '');
    const body = files.get(path);
    if (body == null) return route.fulfill({ status: 404, body: 'not found' });
    return route.fulfill({
      status: 200,
      contentType: /\.m?js$/.test(path) ? 'application/javascript' : /\.woff2$/.test(path) ? 'font/woff2' : 'text/plain',
      headers: { 'access-control-allow-origin': '*' },
      body,
    });
  });
  await installGraphicBody(page);
  return [...files.keys()];
}

test('every catalog graphic emits a manifest that satisfies the OGraf v1 schema, and a stylesheet addressed to its own element', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto('/app');
  await page.keyboard.press('Escape');

  // The generator is a pure function of the template, so this runs in-page over the whole
  // catalog rather than exporting 150 zips: what is being proven is that no design's field
  // mix, step count or state machine can produce a manifest a renderer would reject.
  const report = await page.evaluate(async () => {
    const { CATALOG } = await __noacgImport('/src/templates/catalog.ts');
    const { buildOgrafManifest, graphicSources } = await __noacgImport('/src/export/targets/ograf.ts');
    const { validateOgrafManifest } = await __noacgImport('/src/export/targets/ografSchema.ts');
    const failures: string[] = [];
    let checked = 0;
    let withActions = 0;
    let withDurations = 0;
    let scopedSheets = 0;
    let liftedSheets = 0;
    for (const variant of Object.values(CATALOG).flat().filter(Boolean)) {
      let template;
      try {
        template = variant.create({});
      } catch {
        continue; // a variant that needs options is covered by the wizard's own specs
      }
      // The stylesheet and markup the package injects, re-addressed to the canvas and checked by
      // the browser's own parser (the export's fail-closed gate): no rule left on the document, no
      // rule lost, the markup's own <style> blocks and referenced ids included (issue #789), and
      // every @font-face and @property rule lifted out for the renderer's head and checked by the
      // export's own gate (`assertLifted`). Over the whole catalog, so a selector shape one design
      // uses cannot slip past.
      try {
        const sources = graphicSources(template);
        scopedSheets += 1;
        if (sources.head) liftedSheets += 1;
      } catch (err) {
        failures.push(`${template.name} (stylesheet): ${(err as Error).message}`);
      }
      // SPX 1.4's OGraf import (addOgrafTemplateToProfile in SPX's routes/routes-application.js),
      // transcribed: the layer it keeps and the control it draws for each property. Without the
      // manifest's `v_spx` the layer was "NaN" and Play showed nothing; without a property's, a
      // dropdown or a colour arrived as a text box (docs/SPX_ON_A_REAL_SERVER.md §3).
      {
        const manifest = buildOgrafManifest(template, 'live') as {
          v_spx?: { playlayer?: string; webplayout?: string; out?: string };
          schema: { properties: Record<string, { type: string; v_spx?: { ftype: string; items?: unknown } }> };
        };
        const max5 = (n: unknown) => String(Math.min(5, parseInt(String(n))));
        const layers = [max5(manifest.v_spx?.playlayer) || '1', max5(manifest.v_spx?.webplayout) || '1'];
        // The out mode is the design's own, so SPX times one that leaves by itself (#1012).
        const out = template.settings.out || 'manual';
        if (!layers.every((l) => ['1', '2', '3', '4', '5'].includes(l)) || layers[0] !== layers[1] || manifest.v_spx?.out !== out) {
          failures.push(`${template.name} (SPX import): layers ${layers.join('/')}, out ${manifest.v_spx?.out}`);
        }
        for (const field of template.fields) {
          const prop = manifest.schema.properties[field.field];
          if (!prop) continue;
          const drawn = prop.v_spx ? prop.v_spx.ftype : prop.type === 'boolean' ? 'checkbox' : prop.type === 'number' ? 'number' : 'textfield';
          // SPX's number box loses a typed comma, so a number is drawn as a text box (#4945).
          const wanted = field.ftype === 'number' ? 'textfield' : field.ftype;
          if (drawn !== wanted || (field.ftype === 'number' && prop.type !== 'number')) failures.push(`${template.name} (SPX import): ${field.field} is a ${field.ftype}, SPX draws a ${drawn}`);
          if (field.ftype === 'dropdown' && JSON.stringify(prop.v_spx?.items) !== JSON.stringify((field.items ?? []).map((i) => ({ text: i.text, value: i.value })))) {
            failures.push(`${template.name} (SPX import): ${field.field}'s dropdown items differ`);
          }
        }
      }
      for (const usage of ['live', 'post-production', 'both'] as const) {
        const manifest = buildOgrafManifest(template, usage);
        checked += 1;
        if (Array.isArray(manifest.customActions) && manifest.customActions.length) withActions += 1;
        if (Array.isArray(manifest.actionDurations) && manifest.actionDurations.length) withDurations += 1;
        for (const error of validateOgrafManifest(manifest)) failures.push(`${template.name} (${usage}): ${error}`);
      }
    }
    return { failures: failures.slice(0, 25), failureCount: failures.length, checked, withActions, withDurations, scopedSheets, liftedSheets };
  });

  expect(report.checked, 'the catalog sweep found nothing to check').toBeGreaterThan(100);
  expect(report.failures, `${report.failureCount} manifest violations`).toEqual([]);
  // Both optional-but-emitted sections must actually be reached by the sweep, or the check
  // above proves only that the required fields are right.
  expect(report.withActions, 'no graphic exercised the customActions branch').toBeGreaterThan(0);
  expect(report.withDurations, 'no graphic exercised the actionDurations branch').toBeGreaterThan(0);
  expect(report.scopedSheets, 'no stylesheet went through the rewrite').toBeGreaterThan(100);
  expect(report.liftedSheets, 'no design had a face or a property to lift into the renderer\'s head').toBeGreaterThan(100);
});

test('the validator refuses the manifest mistakes the spec is strict about', async ({ page }) => {
  // A gate nobody has seen fail is not a gate. Each mutation below is a real conformance trap:
  // an un-prefixed vendor field, a default typed against its property, a duplicate action id,
  // a duration for an action that does not exist, and a `main` the package does not contain.
  await page.goto('/app');
  await page.keyboard.press('Escape');
  const verdicts = await page.evaluate(async (schemaUrl) => {
    const { validateOgrafManifest, validateOgrafPackage } = await __noacgImport('/src/export/targets/ografSchema.ts');
    const base = {
      $schema: schemaUrl,
      id: 'noacg-demo',
      name: 'Demo',
      main: 'graphic.mjs',
      supportsRealTime: true,
      supportsNonRealTime: false,
      schema: { type: 'object', properties: { f0: { type: 'string', title: 'Name', default: 'Anna' } } },
      customActions: [{ id: 'select', name: 'Select' }],
    } as Record<string, unknown>;
    const mutate = (patch: Record<string, unknown>) => validateOgrafManifest({ ...base, ...patch }).length;
    const gdd = (properties: Record<string, unknown>) => mutate({ schema: { type: 'object', properties } });
    return {
      clean: validateOgrafManifest(base).length,
      vendorField: mutate({ noacgFlavour: 'lower-third' }),
      idWithSlash: mutate({ id: 'noacg/demo' }),
      // Schema-legal, renderer-fatal: SuperFly.tv's OGraf server registers a Graphic with
      // customElements.define(manifest.id, …), so an id with no hyphen throws before the
      // Graphic is mounted. Verified against that renderer 2026-08-18 (docs/OGRAF.md).
      idWithoutHyphen: mutate({ id: 'hairline' }),
      idStartingWithADigit: mutate({ id: '3-up' }),
      idWithUppercase: mutate({ id: 'noacg-Hairline' }),
      idReservedByHtml: mutate({ id: 'font-face' }),
      wrongDefault: mutate({ schema: { type: 'object', properties: { f0: { type: 'boolean', default: 'true' } } } }),
      untypedProperty: mutate({ schema: { type: 'object', properties: { f0: { title: 'Name' } } } }),
      duplicateAction: mutate({ customActions: [{ id: 'select', name: 'A' }, { id: 'select', name: 'B' }] }),
      unknownDurationTarget: mutate({ actionDurations: [{ type: 'customAction', customActionId: 'nope', duration: 100 }] }),
      twoPlayDurations: mutate({ actionDurations: [{ type: 'playAction', duration: 1 }, { type: 'playAction', duration: 2 }] }),
      fractionalDuration: mutate({ actionDurations: [{ type: 'stopAction', duration: 12.5 }] }),
      badConstraintKey: mutate({ renderRequirements: [{ resolution: { width: { about: 1920 } } }] }),
      thumbnailNotAnImage: mutate({ thumbnails: [{ file: 'preview.txt' }] }),
      missingMain: validateOgrafPackage(base, ['other.mjs']).length,
      presentMain: validateOgrafPackage(base, ['graphic.mjs']).length,
      // gdd/gdd-types.json: every standard GDD type as the standard spells it is clean, and each
      // type's own requirement, broken, is refused.
      cleanGdd: gdd({
        line: { type: 'string', gddType: 'single-line' },
        text: { type: 'string', gddType: 'multi-line' },
        file: { type: 'string', gddType: 'file-path', gddOptions: { extensions: ['mp4'] } },
        image: { type: 'string', gddType: 'file-path/image-path', gddOptions: { extensions: ['png'] } },
        pick: { type: 'string', gddType: 'select', enum: ['a', 'b'], gddOptions: { labels: { a: 'A', b: 'B' } } },
        level: { type: 'integer', gddType: 'select', enum: [1, 2], gddOptions: { labels: { 1: 'One', 2: 'Two' } } },
        tags: { type: 'array', gddType: 'select-multiple', items: { type: 'string', enum: ['x'] }, gddOptions: { labels: { x: 'X' } } },
        colour: { type: 'string', gddType: 'color-rrggbb', pattern: '^#[0-9a-f]{6}$', default: '#f6a623' },
        tint: { type: 'string', gddType: 'color-rrggbbaa', pattern: '^#[0-9a-f]{8}$' },
        share: { type: 'number', gddType: 'percentage' },
        hold: { type: 'integer', gddType: 'duration-ms' },
        later: { type: 'string', gddType: 'file-path/video-path' },
      }),
      gddTypeAgainstItsType: gdd({ f0: { type: 'number', gddType: 'single-line' } }),
      gddTypeNotAString: gdd({ f0: { type: 'string', gddType: 7 } }),
      colourWithoutPattern: gdd({ f0: { type: 'string', gddType: 'color-rrggbb' } }),
      colourUpperCasePattern: gdd({ f0: { type: 'string', gddType: 'color-rrggbb', pattern: '^#[0-9A-F]{6}$' } }),
      selectWithoutLabels: gdd({ f0: { type: 'string', gddType: 'select', enum: ['a'], gddOptions: {} } }),
      selectWithoutEnum: gdd({ f0: { type: 'string', gddType: 'select', gddOptions: { labels: {} } } }),
      integerSelectLabelKey: gdd({ f0: { type: 'integer', gddType: 'select', enum: [1], gddOptions: { labels: { one: 'One' } } } }),
      selectMultipleNotAnArray: gdd({ f0: { type: 'string', gddType: 'select-multiple', gddOptions: { labels: {} } } }),
      extensionsNotStrings: gdd({ f0: { type: 'string', gddType: 'file-path', gddOptions: { extensions: [4] } } }),
    };
  }, SCHEMA_URL);

  expect(verdicts.clean).toBe(0);
  expect(verdicts.presentMain).toBe(0);
  expect(verdicts.cleanGdd, 'a standard GDD type spelt as the standard spells it was refused').toBe(0);
  for (const [name, count] of Object.entries(verdicts)) {
    if (name === 'clean' || name === 'presentMain' || name === 'cleanGdd') continue;
    expect(count, `${name} was accepted`).toBeGreaterThan(0);
  }
});

test('the exported package declares its steps, durations and canvas — and ships what it names', async ({ page }) => {
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
  const zip = await ografPackage(page);
  const manifest = JSON.parse(await zip.file('hairline/hairline.ograf.json')!.async('string'));
  const packaged = Object.keys(zip.files)
    .filter((name) => !zip.files[name].dir)
    .map((name) => name.replace(/^hairline\//, ''));

  expect(manifest.$schema).toBe(SCHEMA_URL);
  // The authored canvas is declared as an `ideal` constraint: a statement of what the graphic
  // was designed for, not a refusal to render anywhere else. Read back off the project rather
  // than hard-coded, so the assertion is "the manifest agrees with the format" and not "the
  // default format is still 1080p25".
  const format = await page.evaluate(async () => {
    const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
    const { resolution, fps } = useTemplateStore.getState().template;
    return { width: resolution.width, height: resolution.height, fps };
  });
  expect(manifest.renderRequirements).toEqual([
    {
      resolution: { width: { ideal: format.width }, height: { ideal: format.height } },
      frameRate: { ideal: format.fps },
    },
  ]);
  // Durations come off the graphic's own timeline, so a host can pre-roll a take.
  const play = manifest.actionDurations.find((d: { type: string }) => d.type === 'playAction');
  const stop = manifest.actionDurations.find((d: { type: string }) => d.type === 'stopAction');
  expect(play.duration).toBeGreaterThan(0);
  expect(stop.duration).toBeGreaterThan(0);
  expect(play.steps.map((s: { step: number }) => s.step)).toEqual(
    Array.from({ length: manifest.stepCount }, (_, i) => i),
  );

  const verdict = await page.evaluate(
    async ({ manifest, packaged }) => {
      const { validateOgrafManifest, validateOgrafPackage } = await __noacgImport('/src/export/targets/ografSchema.ts');
      return [...validateOgrafManifest(manifest), ...validateOgrafPackage(manifest, packaged)];
    },
    { manifest, packaged },
  );
  expect(verdict, 'the downloaded package is not conformant').toEqual([]);
});

test('skipAnimation lands the action instantly, in real time', async ({ page }) => {
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
  const zip = await ografPackage(page);
  await serve(page, zip, 'http://ograf-skip.local', 'hairline');

  const result = await page.evaluate(async () => {
    const mod = await import('http://ograf-skip.local/graphic.mjs');
    customElements.define('ograf-skip-under-test', mod.default);
    type Driver = HTMLElement & {
      load(p: unknown): Promise<{ statusCode: number }>;
      playAction(p: unknown): Promise<{ statusCode: number; currentStep?: number }>;
      stopAction(p: unknown): Promise<{ statusCode: number }>;
      dispose(p?: unknown): Promise<unknown>;
    };
    // EACH PHASE IS READ OFF THE ELEMENT THAT CARRIES IT, and they are not the same element.
    //
    // `.lower-third` is the positioned container the interpreter REVEALS at time 0 and hides
    // again at the end of the exit; it is the on-air/off-air flag and it holds no content of its
    // own. `.lower-third-box` is what the entrance actually animates (opacity 0 -> 1).
    //
    // The entrance is therefore read off the BOX. Reading it off the root measured whether the
    // reveal had FIRED, which until 2026-09-03 took an animation frame and so happened to read 0
    // right after playAction resolved. The interpreter now paints an entrance's first frame
    // during the cue (templates/shared/animRuntime.ts, noacgPaintFirstFrame), so the root reads 1
    // immediately whether or not the action was skipped, and the control below stopped
    // discriminating - which is exactly what that control is there to notice, and it did.
    //
    // The exit stays on the ROOT, because off air is the root's business: the graphic's own reset
    // clears the inline properties when the exit ends, and the box has no CSS opacity of its own,
    // so it returns to 1 while the root sits at 0. Reading the exit off the box would assert that
    // an off-air graphic is fully opaque.
    const boxOpacity = (el: HTMLElement) => getComputedStyle(graphicBody(el).querySelector('.lower-third-box')!).opacity;
    const rootOpacity = (el: HTMLElement) => getComputedStyle(graphicBody(el).querySelector('.lower-third')!).opacity;
    // ONE graphic at a time, disposed before the next is mounted. The template's own runtime
    // addresses its elements with document-wide selectors — exactly as it does under SPX, where
    // a template owns its page — so two instances of the same design sharing one document would
    // write over each other. An OGraf renderer gives each Graphic its own document; this test
    // must not pretend otherwise (docs/OGRAF.md, "Known limits").
    const drive = async (run: (el: Driver) => Promise<Record<string, string>>) => {
      const el = document.createElement('ograf-skip-under-test') as Driver;
      document.body.appendChild(el);
      await el.load({ data: { f0: 'Anna Andersson', f1: 'Reporter' }, renderType: 'realtime', renderCharacteristics: {} });
      const out = await run(el);
      await el.dispose({});
      el.remove();
      return out;
    };

    // The control: a normal play is still mid-entrance the moment it resolves.
    const control = await drive(async (el) => {
      await el.playAction({});
      return { entrance: boxOpacity(el) };
    });

    // skipAnimation: the same actions, each already at its settled frame — no waiting.
    const skipped = await drive(async (el) => {
      await el.playAction({ skipAnimation: true });
      const entrance = boxOpacity(el);
      await el.stopAction({ skipAnimation: true });
      return { entrance, exit: rootOpacity(el) };
    });

    return { control: control.entrance, skipped: skipped.entrance, skippedExit: skipped.exit };
  });

  expect(result.skipped, 'playAction({skipAnimation}) left the entrance animating').toBe('1');
  // The box ends the exit fully faded — off air, with nothing left to animate out.
  expect(result.skippedExit, 'stopAction({skipAnimation}) left the exit animating').toBe('0');
  expect(result.control, 'the control case was already settled — the assertion proves nothing').not.toBe('1');
});

test('a skipped take keeps what the data painted: the club colours, not the design\'s own (#4199)', async ({ page }) => {
  // The snap behind skipAnimation clears every inline style, those the data wrote among them.
  await bootstrapGraphic(page, { name: 'Sport Scorebug' });
  const zip = await ografPackage(page);
  await serve(page, zip, 'http://ograf-colour-skip.local', Object.keys(zip.files)[0].split('/')[0]);
  const colours = await page.evaluate(async () => {
    const mod = await import('http://ograf-colour-skip.local/graphic.mjs');
    customElements.define('ograf-colour-skip-under-test', mod.default);
    type Driver = HTMLElement & { load(p: unknown): Promise<unknown>; playAction(p: unknown): Promise<unknown>; dispose(p?: unknown): Promise<unknown> };
    const el = document.createElement('ograf-colour-skip-under-test') as Driver;
    document.body.appendChild(el);
    await el.load({ data: { f6: '#112233', f7: '#445566' }, renderType: 'realtime', renderCharacteristics: {} });
    const read = () => [...graphicBody(el).querySelectorAll('.scoreboard-colour-chip')].map((chip) => getComputedStyle(chip).backgroundColor);
    const loaded = read();
    await el.playAction({ skipAnimation: true });
    const taken = read();
    await el.dispose({});
    el.remove();
    return { loaded, taken };
  });
  expect(colours.loaded).toEqual(['rgb(17, 34, 51)', 'rgb(68, 85, 102)']);
  expect(colours.taken, 'the colours after a skipped take').toEqual(colours.loaded);
});

test('a skipped quiz action lands with every mark the board had: the pick survives the lock, the verdict the audience result', async ({ page }) => {
  // skipAnimation settles by re-snapping to where the machine is, with an empty data write after it, and a
  // snap fires only the target state's own call. The quiz's snap must therefore leave the marks it
  // finds (#2181): clearing them there lost the pick under a lock and the verdict under the
  // audience result.
  await bootstrapGraphic(page, { name: 'Arena Quiz' });
  const zip = await ografPackage(page);
  await serve(page, zip, 'http://ograf-quiz-skip.local', Object.keys(zip.files)[0].split('/')[0]);

  const result = await page.evaluate(async () => {
    const mod = await import('http://ograf-quiz-skip.local/graphic.mjs');
    customElements.define('ograf-quiz-skip-under-test', mod.default);
    type Driver = HTMLElement & {
      load(p: unknown): Promise<{ statusCode: number }>;
      playAction(p: unknown): Promise<{ statusCode: number }>;
      customAction(p: unknown): Promise<{ statusCode: number }>;
      dispose(p?: unknown): Promise<unknown>;
    };
    const el = document.createElement('ograf-quiz-skip-under-test') as Driver;
    document.body.appendChild(el);
    await el.load({ data: {}, renderType: 'realtime', renderCharacteristics: {} });
    const body = graphicBody(el);
    const read = () => ({
      sel: body.querySelectorAll('.quiz-option.quiz-sel').length,
      locked: body.querySelector('.quiz')!.classList.contains('quiz-locked'),
      correct: body.querySelectorAll('.quiz-option.quiz-correct').length,
    });
    await el.playAction({ skipAnimation: true });
    await el.customAction({ id: 'select', payload: { f6: 'B' }, skipAnimation: true });
    const selected = read();
    await el.customAction({ id: 'lock', skipAnimation: true });
    const locked = read();
    await el.customAction({ id: 'judge', skipAnimation: true });
    const judged = read();
    // The audience result is a branch off the reveal: its own call paints the percentages, and
    // the verdict under them belongs to the reveal step the snap passes through silently.
    await el.customAction({ id: 'audience', payload: { f7: '34 | 52 | 9 | 5' }, skipAnimation: true });
    const audience = { ...read(), chips: body.querySelectorAll('.quiz-aud').length };
    await el.dispose({});
    el.remove();
    return { selected, locked, judged, audience };
  });

  expect(result.selected, 'a skipped select').toEqual({ sel: 1, locked: false, correct: 0 });
  expect(result.locked, 'a skipped lock keeps the pick it locks').toEqual({ sel: 1, locked: true, correct: 0 });
  expect(result.judged.correct, 'a skipped reveal shows the verdict').toBe(1);
  expect(result.audience.chips, 'a skipped audience result shows the percentages').toBe(4);
  expect(result.audience.correct, 'a skipped audience result keeps the verdict under them').toBe(1);
});

test('the loaded Graphic resolves its own fonts and images against the PACKAGE, not the host page', async ({ page }) => {
  // A Graphic is a component inside somebody else's document. A relative `fonts/inter.woff2`
  // in the injected CSS therefore resolves against the RENDERER's directory, not the package —
  // and the failure is silent, because `font-display: swap` paints the fallback face. Found by
  // loading a real package into SuperFly.tv's OGraf server, which requested
  // /renderer/renderer-layer/fonts/inter.woff2, got a 404, and aired the graphic in Arial
  // (docs/OGRAF.md, "What an external renderer said"). Under SPX the same path is correct,
  // because there the template IS the document — which is why nothing local caught it.
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
  const zip = await ografPackage(page);
  const origin = 'http://ograf-assets.local';
  await serve(page, zip, origin, 'hairline');

  const result = await page.evaluate(async (origin) => {
    const mod = await import(`${origin}/graphic.mjs`);
    customElements.define('ograf-assets-under-test', mod.default);
    type Driver = HTMLElement & { load(p: unknown): Promise<unknown>; dispose(p?: unknown): Promise<unknown> };
    const el = document.createElement('ograf-assets-under-test') as Driver;
    document.body.appendChild(el);
    await el.load({ data: {}, renderType: 'realtime', renderCharacteristics: {} });
    // The graphic's own stylesheet in its shadow root, and the faces it lifted into the head.
    const lifted = document.head.querySelector('style[data-noacg-fonts]')?.textContent ?? '';
    const css = `${el.shadowRoot!.querySelector('style')!.textContent!}\n${lifted}`;
    const refs = [...css.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)].map((m) => m[1]);
    // Fetching each one is the dangling-reference half: the fake origin 404s anything the
    // package does not contain, so a 200 means the file is really there under that path.
    const statuses = await Promise.all(
      refs.filter((ref) => !ref.startsWith('data:')).map(async (ref) => `${ref} -> ${(await fetch(ref)).status}`),
    );
    await el.dispose({});
    el.remove();
    return { refs, statuses, sawFontFace: /@font-face/.test(css) };
  }, origin);

  expect(result.sawFontFace, 'this design ships no bundled font — pick one that does').toBe(true);
  expect(result.refs.length, 'the injected CSS references nothing at all').toBeGreaterThan(0);
  for (const ref of result.refs) {
    // Absolute, and pointing INTO the package. A `data:` URL is already self-contained.
    expect(ref.startsWith(`${origin}/`) || ref.startsWith('data:'), `"${ref}" is not package-relative`).toBe(true);
  }
  expect(result.statuses.length, 'nothing was fetched — the containment half proves nothing').toBeGreaterThan(0);
  for (const line of result.statuses) expect(line, 'the package does not contain what its CSS names').toContain('-> 200');
});

test('two DIFFERENT graphics in one document do not write into each other', async ({ page }) => {
  // An OGraf renderer mounts every layer as a Web Component in ONE document — that is the
  // arrangement the standard is for. Our field convention is `getElementById('fN')` and the
  // ids are the same in every design, so before this was scoped, updating the graphic on
  // layer 1 rewrote the graphic on layer 0: document.getElementById answered with whichever
  // #f0 came first. Measured on SuperFly.tv's OGraf server (docs/OGRAF.md). Two instances of
  // the SAME design is a different, still-documented limit — class-keyed GSAP selectors
  // cannot be told apart — which is why this test uses two different designs.
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
  await serve(page, await ografPackage(page), 'http://ograf-a.local', 'hairline');
  await bootstrapGraphic(page, { category: 'Info cards', name: 'Public Advisory' });
  await serve(page, await ografPackage(page), 'http://ograf-b.local', 'public_advisory');

  const result = await page.evaluate(async () => {
    type Driver = HTMLElement & {
      load(p: unknown): Promise<unknown>;
      updateAction(p: unknown): Promise<unknown>;
      playAction(p: unknown): Promise<unknown>;
    };
    const mount = async (origin: string, tag: string, data: Record<string, string>) => {
      const mod = await import(`${origin}/graphic.mjs`);
      customElements.define(tag, mod.default);
      const el = document.createElement(tag) as Driver;
      document.body.appendChild(el);
      await el.load({ data, renderType: 'realtime', renderCharacteristics: {} });
      await el.playAction({});
      return el;
    };
    const a = await mount('http://ograf-a.local', 'ograf-neighbour-a', { f0: 'A owns this' });
    const b = await mount('http://ograf-b.local', 'ograf-neighbour-b', {});
    // Update ONLY b. a must be untouched, and b must actually have changed.
    await b.updateAction({ data: { f0: 'B owns this' } });
    return {
      a: graphicBody(a).querySelector('#f0')?.textContent,
      b: graphicBody(b).querySelector('#f0')?.textContent,
      withF0: [a, b].filter((el) => graphicBody(el).querySelector('#f0')).length,
    };
  });

  expect(result.withF0, 'the two graphics did not both mount an #f0 — nothing was proven').toBe(2);
  expect(result.b, "the updated graphic's own field did not change").toBe('B owns this');
  expect(result.a, 'updating one graphic rewrote the graphic beside it').toBe('A owns this');
});

test('actions called concurrently, too early, or after dispose all answer with a ReturnPayload', async ({ page }) => {
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
  const zip = await ografPackage(page);
  await serve(page, zip, 'http://ograf-contract.local', 'hairline');

  const result = await page.evaluate(async () => {
    const mod = await import('http://ograf-contract.local/graphic.mjs');
    customElements.define('ograf-contract-under-test', mod.default);
    type Driver = HTMLElement & {
      load(p: unknown): Promise<{ statusCode: number }>;
      playAction(p: unknown): Promise<{ statusCode: number; currentStep?: number }>;
      stopAction(p: unknown): Promise<{ statusCode: number }>;
      updateAction(p: unknown): Promise<{ statusCode: number }>;
      customAction(p: unknown): Promise<{ statusCode: number }>;
      dispose(p?: unknown): Promise<{ statusCode: number }>;
    };
    const el = document.createElement('ograf-contract-under-test') as Driver;
    document.body.appendChild(el);

    // An action before load() has nothing to act on: a status code, never a rejected promise.
    const early = await el.updateAction({ data: { f0: 'Too soon' } });

    // The renderer MUST call load() and wait for it before any action.
    await el.load({ data: { f0: 'Anna', f1: 'Reporter' }, renderType: 'realtime', renderCharacteristics: {} });

    // Concurrency: three actions issued without awaiting the previous one. The spec forbids
    // ignoring them, and they must land in arrival order — the last update wins.
    const pending = [
      el.playAction({}),
      el.updateAction({ data: { f0: 'Second' } }),
      el.updateAction({ data: { f0: 'Third' } }),
    ];
    const settled = await Promise.all(pending);
    const afterConcurrent = graphicBody(el).querySelector('#f0')?.textContent;

    const unknownAction = await el.customAction({ id: 'no-such-action' });
    // The tree the graphic mounted: the element's shadow root.
    const tree = el.shadowRoot;
    const disposed = await el.dispose({});
    const afterDispose = await el.playAction({});
    const cleared = el.innerHTML === '' && el.shadowRoot?.innerHTML === '';
    // load() again on the same element reuses its one shadow root.
    const reloaded = await el.load({ data: { f0: 'Again' }, renderType: 'realtime', renderCharacteristics: {} });
    const again = graphicBody(el).querySelector('#f0')?.textContent;
    const sameTree = !!tree && el.shadowRoot === tree;
    await el.dispose({});

    return {
      early: early.statusCode,
      settled: settled.map((r) => r.statusCode),
      firstStep: (settled[0] as { currentStep?: number }).currentStep,
      afterConcurrent,
      unknownAction: unknownAction.statusCode,
      disposed: disposed.statusCode,
      afterDispose: afterDispose.statusCode,
      cleared,
      reloaded: reloaded.statusCode,
      again,
      sameTree,
    };
  });

  expect(result.early, 'an action before load() should answer 4xx, not throw').toBe(409);
  expect(result.settled, 'a concurrent action was ignored').toEqual([200, 200, 200]);
  expect(result.firstStep).toBe(0);
  expect(result.afterConcurrent, 'concurrent updates did not land in arrival order').toBe('Third');
  expect(result.unknownAction).toBe(400);
  expect(result.disposed).toBe(200);
  expect(result.afterDispose, 'an action after dispose() should answer 4xx, not throw').toBe(409);
  expect(result.cleared, 'dispose() left the graphic on the page').toBe(true);
  expect({ reloaded: result.reloaded, again: result.again, sameTree: result.sameTree }, 'load() after dispose() did not mount the graphic again in the same tree')
    .toEqual({ reloaded: 200, again: 'Again', sameTree: true });
});

// ── The graphic inside SPX 1.4.1's renderer ────────────────────────────────────────────────
//
// SPX's /renderer page (views/view-renderer.handlebars in SPX 1.4.1) mounts each OGraf Graphic
// under these rules. The first two made every NoaCG graphic air distorted there while the design
// was mounted in the element's light DOM - the scorebug's bar four times its height
// (docs/SPX_ON_A_REAL_SERVER.md §3) - because the element inherited the page's 144 px text and
// its descendants lost their box model.
const SPX_RENDERER_RULES = `
  * { box-sizing: border-box; overflow: hidden; margin: 0; padding: 0px; }
  body, html { margin: 0; padding: 0px; background-color: rgba(0,0,0,0); color: black; font-size: 3em; }
  .ografRenderTarget { margin: 0; width: 100%; height: 100%; padding: 0px; overflow: hidden; position: absolute; }`;

/** Build catalog graphics' OGraf packages in-page and serve each from its own fake origin. */
async function serveCatalogPackages(page: Page, names: string[]): Promise<Array<{ name: string; origin: string; files: string[] }>> {
  await installOgrafZip(page);
  const built = await page.evaluate(async ({ names }) => {
    const { CATALOG } = await __noacgImport('/src/templates/catalog.ts');
    const all = Object.values(CATALOG).flat().filter(Boolean);
    const out: Array<{ name: string; b64: string }> = [];
    for (const name of names) {
      const variant = all.find((v) => v.name === name)!;
      const zip = await ografZip(variant.create({}));
      if (!('b64' in zip)) throw new Error(`${name} did not build: ${zip.error}`);
      out.push({ name, b64: zip.b64 });
    }
    return out;
  }, { names });
  const served = [];
  for (const [i, { name, b64 }] of built.entries()) {
    const zip = await JSZip.loadAsync(b64, { base64: true });
    const folder = Object.keys(zip.files)[0].split('/')[0];
    const origin = `http://ograf-spx-${i}.local`;
    served.push({ name, origin, files: await serve(page, zip, origin, folder) });
  }
  return served;
}

/** A page at `origin`, with `rules` in its head, that mounts the origin's Graphic the way SPX does. */
async function spxLikeHost(page: Page, origin: string, rules: string) {
  await page.route(`${origin}/host`, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: `<!doctype html><html><head><meta charset="utf-8"><style>${rules}</style></head>
<body style="margin: 0"><div id="root" style="position: relative; width: 1920px; height: 1080px"><div id="div1" style="position: absolute; inset: 0"></div></div></body></html>`,
    }),
  );
  await page.goto(`${origin}/host`);
}

test("a renderer page's own text and box rules do not reach the graphic (SPX 1.4.1's renderer)", async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto('/app');
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 1920, height: 1080 });
  // The six /ograf starters and the three graphics of the SPX record.
  const names = ['Hairline', 'Glass Mark', 'News Strip', 'Match Strip', 'Big Stat', 'House Hold', 'Clean Quiz', 'House Scorebug'];
  const served = await serveCatalogPackages(page, names);

  const measure = async (origin: string, rules: string) => {
    await spxLikeHost(page, origin, rules);
    return page.evaluate(async () => {
      type Driver = HTMLElement & { load(p: unknown): Promise<unknown>; playAction(p: unknown): Promise<unknown> };
      // A ticker scrolls on after an instant play: stop the clock its animation reads, so both
      // measurements see the same moment and differ by layout alone.
      const moment = Date.now();
      Date.now = () => moment;
      const mod = await import(`${location.origin}/graphic.mjs`);
      customElements.define('spx-host-under-test', mod.default);
      const el = document.createElement('spx-host-under-test') as Driver;
      el.className = 'ografRenderTarget';
      document.getElementById('div1')!.appendChild(el);
      await el.load({ renderType: 'realtime', data: {} });
      await el.playAction({ skipAnimation: true });
      await document.fonts.ready;
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const boxes = [...graphicBody(el).querySelectorAll('*')]
        .filter((e) => !['STYLE', 'SCRIPT'].includes(e.tagName))
        .map((e) => {
          const r = e.getBoundingClientRect();
          return [r.x, r.y, r.width, r.height];
        });
      return { boxes, fontSize: getComputedStyle(graphicBody(el)).fontSize };
    });
  };

  const report: string[] = [];
  for (const { name, origin } of served) {
    const bare = await measure(origin, '');
    const spx = await measure(origin, SPX_RENDERER_RULES);
    expect(bare.boxes.length, `${name} mounted nothing`).toBeGreaterThan(3);
    expect(spx.boxes.length).toBe(bare.boxes.length);
    let worst = 0;
    bare.boxes.forEach((b, i) => b.forEach((v, k) => (worst = Math.max(worst, Math.abs(v - spx.boxes[i][k])))));
    // Measured before the fix: 0 to 299 px (the scorebug's bar), and 3106 px on the ticker's track.
    if (worst > 1 || spx.fontSize !== '16px') report.push(`${name}: moved ${worst.toFixed(1)} px, element font ${spx.fontSize}`);
  }
  expect(report, 'a graphic laid out differently under the renderer page\'s rules').toEqual([]);
});

test("one graphic's play or stop leaves the other graphics' animation alone, and a file field resolves inside the package", async ({ page }) => {
  await page.goto('/app');
  await page.keyboard.press('Escape');
  // A quiz and a scorebug played 0.8 s apart in SPX 1.4.1 left the quiz half drawn: the
  // template runtime's `gsap.killTweensOf('*')` meant its own page under SPX and the renderer's
  // whole page here (docs/SPX_ON_A_REAL_SERVER.md §10).
  const [quiz, bug, mark] = await serveCatalogPackages(page, ['Clean Quiz', 'House Scorebug', 'Glass Mark']);
  await spxLikeHost(page, quiz.origin, SPX_RENDERER_RULES);
  const result = await page.evaluate(async ({ origins }) => {
    type Driver = HTMLElement & {
      load(p: unknown): Promise<unknown>;
      playAction(p: unknown): Promise<unknown>;
      stopAction(p: unknown): Promise<unknown>;
      updateAction(p: unknown): Promise<unknown>;
    };
    const mount = async (origin: string, tag: string) => {
      const mod = await import(`${origin}/graphic.mjs`);
      customElements.define(tag, mod.default);
      const el = document.createElement(tag) as Driver;
      document.getElementById('div1')!.appendChild(el);
      await el.load({ renderType: 'realtime', data: {} });
      return el;
    };
    const a = await mount(origins[0], 'spx-quiz');
    const gsap = (window as unknown as { gsap: { getTweensOf(t: NodeListOf<Element>): unknown[]; globalTimeline: { pause(): void; resume(): void } } }).gsap;
    await a.playAction({});
    // Hold the clock so the quiz's entrance is still running whatever the machine's speed.
    gsap.globalTimeline.pause();
    const before = gsap.getTweensOf(graphicBody(a).querySelectorAll('*')).length;
    // SPX's own sequence for a Play: load, updateAction, playAction.
    const b = await mount(origins[1], 'spx-bug');
    await b.updateAction({ data: {} });
    await b.playAction({});
    await b.stopAction({});
    const after = gsap.getTweensOf(graphicBody(a).querySelectorAll('*')).length;
    gsap.globalTimeline.resume();
    const c = await mount(origins[2], 'spx-mark');
    await c.updateAction({ data: { f1: './images/logo.png' } });
    return {
      before,
      after,
      images: [...graphicBody(c).querySelectorAll('img')].map((img) => img.getAttribute('src')),
    };
  }, { origins: [quiz.origin, bug.origin, mark.origin] });
  expect(result.before, 'the quiz had no entrance running - nothing was proven').toBeGreaterThan(0);
  expect(result.after, "another graphic's play or stop killed this graphic's entrance").toBe(result.before);
  expect(result.images, 'a file field\'s package path was resolved against the renderer page').toContain(`${mark.origin}/images/logo.png`);
});

test('values SPX 1.4.1 escaped reach the graphic as typed, and values from any other host as sent', async ({ page }) => {
  // Issue #1047: SPX HTML-escapes an OGraf item's values before load() and updateAction(), so
  // "Anna O'Brien & Sons" aired as "Anna O&#039;Brien &amp; Sons" (docs/SPX_ON_A_REAL_SERVER.md §13).
  await page.goto('/app');
  await page.keyboard.press('Escape');
  const [mark] = await serveCatalogPackages(page, ['Glass Mark']);
  await spxLikeHost(page, mark.origin, SPX_RENDERER_RULES);
  // Glass Mark: f0 is its caption, written as text; f1 its logo, a file list. Each value as typed,
  // then as SPX hands it over (cleanUpString in SPX's utils/spx_server_functions.js).
  const typed = { f0: "Anna O'Brien & Sons <live> \"C:\\news\"\nline two", f1: './images/Q&A.png' };
  const loaded = { f0: 'Anna O&#039;Brien &amp; Sons &lt;live&gt; &quot;C:&#92;news&quot;&lt;br&gt;line two', f1: './images/Q&amp;A.png' };
  // Typed as entities, which SPX escapes again.
  const updated = { f0: 'AT&amp;T &lt;br&gt; &#039;', f1: './images/Q&A.png' };
  const updatedSent = { f0: 'AT&amp;amp;T &amp;lt;br&amp;gt; &amp;#039;', f1: './images/Q&amp;A.png' };
  const result = await page.evaluate(async ({ origin, loaded, updated }) => {
    type Driver = HTMLElement & { load(p: unknown): Promise<unknown>; updateAction(p: unknown): Promise<unknown> };
    const mod = await import(`${origin}/graphic.mjs`);
    customElements.define('spx-text-under-test', mod.default);
    const read = (el: Driver) => ({
      caption: graphicBody(el).querySelector('#f0')!.textContent,
      logo: graphicBody(el).querySelector('#f1')!.getAttribute('src'),
    });
    const mount = async (load: Record<string, unknown>) => {
      const el = document.createElement('spx-text-under-test') as Driver;
      document.getElementById('div1')!.appendChild(el);
      await el.load({ renderType: 'realtime', ...load });
      return el;
    };
    // SPX's Play: load with its own rundownData beside the data, then updateAction.
    const spx = await mount({ data: loaded, rundownData: { ografProps: { id: 'x', version: '1' }, fields: [] } });
    const afterLoad = read(spx);
    await spx.updateAction({ data: updated });
    const afterUpdate = read(spx);
    // The file list back on "-", which SPX sends as `none`: no picture. The caption keeps the word.
    await spx.updateAction({ data: { f0: 'none', f1: 'none' } });
    const cleared = read(spx);
    const empty = read(await mount({ data: { f0: 'none', f1: 'none' }, rundownData: { fields: [] } }));
    // An emptied field is left out of a rundown item's data (issue #4935); the item's id says so.
    const emptied = read(await mount({ data: { epochID: '1' }, rundownData: { fields: [] } }));
    const example = read(await mount({ data: { epochID: '1' } }));
    // Any other renderer sends no rundownData: what it sends is what the graphic gets.
    const other = await mount({ data: loaded });
    const otherRead = read(other);
    await other.updateAction({ data: { f1: 'none' } });
    return { afterLoad, afterUpdate, cleared, empty, emptied, example, other: otherRead, otherNone: read(other).logo };
  }, { origin: mark.origin, loaded, updated: updatedSent });
  expect(result.afterLoad).toEqual({ caption: typed.f0, logo: `${mark.origin}/images/Q&A.png` });
  // Undone once only, so text typed as entities comes back as typed.
  expect(result.afterUpdate).toEqual({ caption: updated.f0, logo: `${mark.origin}/images/Q&A.png` });
  expect(result.cleared).toEqual({ caption: 'none', logo: null });
  expect(result.empty).toEqual({ caption: 'none', logo: null });
  expect(result.emptied).toEqual({ caption: '', logo: null });
  expect(result.example.caption).not.toBe('');
  expect(result.otherNone).toBe('none');
  expect(result.other).toEqual({ caption: loaded.f0, logo: `${mark.origin}/images/Q&amp;A.png` });
});

test('a figure typed in SPX is read by the OGraf graphic, and one from any other host is as sent', async ({ page }) => {
  // Issue #4945: SPX draws the number as a text field, so 52,3 arrives as typed.
  await page.goto('/app');
  await page.keyboard.press('Escape');
  const [score] = await serveCatalogPackages(page, ['House Scorebug']);
  await spxLikeHost(page, score.origin, SPX_RENDERER_RULES);
  const result = await page.evaluate(async (origin) => {
    type Driver = HTMLElement & { load(p: unknown): Promise<unknown>; updateAction(p: unknown): Promise<unknown> };
    const mod = await import(`${origin}/graphic.mjs`);
    customElements.define('spx-figure-under-test', mod.default);
    const shown = async (load: Record<string, unknown>) => {
      const el = document.createElement('spx-figure-under-test') as Driver;
      document.getElementById('div1')!.appendChild(el);
      await el.load({ renderType: 'realtime', data: { f1: '52,3' }, ...load });
      const read = () => graphicBody(el).querySelector('#f1')!.textContent;
      const first = read();
      await el.updateAction({ data: { f1: '1 234,5' } });
      return [first, read()];
    };
    return { spx: await shown({ rundownData: { fields: [] } }), other: await shown({}) };
  }, score.origin);
  expect(result).toEqual({ spx: ['52.3', '1234.5'], other: ['52,3', '1 234,5'] });
});

test('an OGraf number whose default is 0 is not taken for emptied, because SPX leaves an untouched 0 out too', async ({ page }) => {
  // SPX reads an OGraf default as `prop.default || ''` (issue #4935). A default that is not a
  // number is written to the manifest as 0.
  await page.goto('/app');
  const list = await page.evaluate(async () => {
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const { ografTarget } = await __noacgImport('/src/export/targets/ograf.ts');
    const template = variantById('sb05')!.create({});
    const numbers = ['0', '', '52,3', '5', '-2'].map((value, i) => ({ field: `n${i}`, ftype: 'number' as const, title: 'Number', value }));
    const zip = await ografTarget.build({ ...template, fields: [{ field: 'f0', ftype: 'textfield', title: 'Text', value: '0' }, ...numbers] }, { graphicUsage: 'live' });
    const code = await zip.file(Object.keys(zip.files).find((n) => n.endsWith('graphic.mjs'))!)!.async('string');
    return ['SPX_EMPTIABLE', 'SPX_NUMBERS'].map((name) => new RegExp(`const ${name} = (.*);`).exec(code)![1]);
  });
  expect(JSON.parse(list[0])).toEqual(['f0', 'n3', 'n4']);
  // The figures SPX's text boxes hold are read, and an example with a comma airs as drawn (#4945).
  expect(JSON.parse(list[1])).toEqual({ n0: [], n1: [], n2: ['52,3'], n3: [], n4: [] });
});

test("SPX 1.4.1's custom-action buttons reach the graphic through the package's handler, on the item's own layer", async ({ page }) => {
  // SPX writes each custom action as a controller button running
  // `customActionHandler('<id>', '<layer baked in at import>')` and defines no such function.
  // The package's handler posts SPX's own customAction playout command, measured to fire the
  // graphic's customAction() in SPX 1.4.1 (docs/SPX_ON_A_REAL_SERVER.md §10).
  await page.goto('/app');
  await page.keyboard.press('Escape');
  const pkg = await page.evaluate(async () => {
    const { CATALOG } = await __noacgImport('/src/templates/catalog.ts');
    const { ografTarget, SPX_CUSTOM_ACTIONS_FILE } = await __noacgImport('/src/export/targets/ograf.ts');
    const all = Object.values(CATALOG).flat().filter(Boolean);
    const read = async (name: string) => {
      const zip = await ografTarget.build(all.find((v) => v.name === name)!.create({}), { graphicUsage: 'live' });
      const file = (path: string) => zip.file(new RegExp(`/${path.replace('.', '\\.')}$`))[0]?.async('string');
      return { script: await file(SPX_CUSTOM_ACTIONS_FILE), readme: (await file('README.md')) ?? '' };
    };
    return { quiz: await read('Clean Quiz'), strap: await read('Hairline'), file: SPX_CUSTOM_ACTIONS_FILE };
  });
  expect(pkg.quiz.script, 'a graphic with custom actions ships no SPX handler').toBeTruthy();
  expect(pkg.strap.script, 'a graphic without custom actions ships an SPX handler it cannot use').toBeUndefined();
  expect(pkg.quiz.readme).toContain('## In SPX 1.4');
  expect(pkg.quiz.readme).toContain(pkg.file);
  expect(pkg.quiz.readme).toContain('layer 4');

  // A stand-in for SPX's controller: an item played on layer 3 whose buttons still say 4, and
  // SPX's playout route, which never answers.
  const posts: unknown[] = [];
  await page.route('http://spx-controller.local/**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/gc/playout') {
      posts.push(route.request().postDataJSON());
      return; // SPX's route sends no response; the handler must not wait on it
    }
    return route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: `<!doctype html><html><body>
<div class="itemrow"><input type="hidden" name="RundownItem[webplayout]" value="3">
<div class="gcpluginbuttondiv"><button id="inside" onclick="customActionHandler('judge', '4')">Judge</button></div></div>
<button id="outside" onclick="customActionHandler('select', '4')">Select</button>
</body></html>`,
    });
  });
  await page.goto('http://spx-controller.local/gc/project/rundown');
  await page.addScriptTag({ content: pkg.quiz.script! });
  await page.click('#inside');
  await page.click('#outside');
  await expect.poll(() => posts.length).toBe(2);
  expect(posts).toEqual([
    { command: 'customAction', id: 'judge', webplayout: '3' },
    { command: 'customAction', id: 'select', webplayout: '4' },
  ]);

  // A handler SPX ships itself one day wins over ours.
  await page.goto('http://spx-controller.local/gc/project/rundown');
  await page.evaluate(() => { (window as unknown as { customActionHandler: () => string }).customActionHandler = () => 'spx'; });
  await page.addScriptTag({ content: pkg.quiz.script! });
  expect(await page.evaluate(() => (window as unknown as { customActionHandler: () => string }).customActionHandler())).toBe('spx');
});

test('a production holding two designs with the same name ships two distinct manifest ids', async ({ page }) => {
  // The OGraf spec requires ids to be unique per package, and a renderer registers each Graphic
  // with `customElements.define(manifest.id, class)` — a repeat id throws before the second
  // graphic is ever mounted. No two CATALOG designs share a name any more (catalog-baseline
  // holds that), but a production still reaches two same-named graphics the ordinary way: the
  // same design added twice, which is what a show does the moment it needs two straps of one
  // look. What keeps them apart is the show export renaming the second graphic before any
  // target packages it — the id derives from that same renamed template, so folder, file and id
  // carry the suffix together. Sourcing the id anywhere else would let them disagree.
  await page.goto('/app');
  await page.keyboard.press('Escape');
  const result = await page.evaluate(async () => {
    const { variantsFor } = await __noacgImport('/src/templates/catalog.ts');
    const { buildShowZipFor } = await __noacgImport('/src/export/showExport.ts');
    const find = (category: string, name: string) => variantsFor(category).find((v) => v.name === name)!;
    const ident = find('corner-bug', 'House Ident');
    const pair = [ident, ident];
    const graphics = pair.map((variant, i) => {
      const template = variant.create({});
      return {
        id: `g-${i}`, name: template.name, type: template.type,
        savedAt: '2026-01-01T00:00:00.000Z', template, layer: 20 + i,
      };
    });
    const show = {
      id: 'c1c1c1c1-d2d2-4e3e-8f4f-a5a5a5a5a5a5', name: 'Duplicate Name Show',
      graphics, updatedAt: '2026-01-01T00:00:00.000Z', hostedSlug: 'x',
    };
    const zip = await buildShowZipFor(show, 'ograf');
    const manifestPaths = Object.keys(zip.files).filter((n) => n.endsWith('.ograf.json'));
    const ids: string[] = [];
    for (const path of manifestPaths) ids.push(JSON.parse(await zip.file(path)!.async('string')).id);
    return { sourceNames: pair.map((v) => v.name), manifestPaths, ids };
  });

  // Both graphics really do carry the same name — otherwise the test proves nothing.
  expect(result.sourceNames).toEqual(['House Ident', 'House Ident']);
  expect(result.ids, 'the OGraf ids must be distinct AND carry the folders\' own suffix').toEqual([
    'noacg-house-ident',
    'noacg-house-ident-2',
  ]);
  expect(result.manifestPaths).toEqual([
    'duplicate_name_show/house_ident/house_ident.ograf.json',
    'duplicate_name_show/house_ident_2/house_ident_2.ograf.json',
  ]);
});

// ── The graphic as a COMPONENT in somebody else's page ─────────────────────────────────────
//
// A renderer mounts every Graphic in ONE document - its own. Under SPX and CasparCG the
// template IS the document, so its stylesheet may size `body`, hide its overflow and set its
// font; injected into a renderer's light DOM, as graphic.mjs did before the shadow root, the same
// rules restyled the HOST page, and with two graphics on two layers the last one loaded won. Same shape as the three 2026-08-18
// findings (docs/OGRAF.md): correct where the template owns its page, wrong the moment it is
// a component. One mount proves both halves: the host page is untouched, AND the graphic
// still paints the frame the studio paints - the second is what a fix that merely deleted the
// `body` rule would lose (the heading font is inherited from it). The rewrite itself is pinned
// on a hand-written sheet below, and the export's own gate is shown refusing.

const HOST_ORIGIN = 'http://ograf-host.local';
const HOST_BACKGROUND = 'rgb(10, 20, 30)';

/**
 * A minimal renderer page, served from the SAME origin as the package (the arrangement
 * SuperFly.tv's ograf-server uses). Its stylesheet sets every property the template's own
 * `html, body` rule carries, at the same specificity and earlier in the document, so a leaked
 * rule wins the cascade and shows. The one paragraph has nothing but the browser's default
 * margins and box-sizing - the values a leaked `*` reset zeroes. `color-scheme: dark` matches
 * the studio document's meta, or Chromium paints the reference iframe opaque (root AGENTS.md).
 */
const HOST_PAGE = `<!doctype html>
<html><head><meta charset="utf-8"><meta name="color-scheme" content="dark"><title>Renderer</title>
<style>
  html { margin: 0; overflow: hidden; }
  body { margin: 0; width: 640px; height: 360px; overflow: auto; background: ${HOST_BACKGROUND}; font-family: serif; }
</style></head>
<body>
  <p id="renderer-note">Renderer UI</p>
  <div id="stage" style="position: absolute; left: 0; top: 0;"></div>
</body></html>`;

/** What a leaked stylesheet would change on the host page - every value asserted stable. */
const HOST_FIXTURE = {
  width: '640px', height: '360px', overflow: 'auto', background: HOST_BACKGROUND, font: 'serif',
  noteMargin: '16px', noteBox: 'content-box',
};

/** Per-channel tolerance when two frames are compared, and the ground a pixel must differ from to count as painted. */
const CHANNEL_TOLERANCE = 24;
const GROUND_TOLERANCE = 3;

function hostSnapshot(page: Page): Promise<typeof HOST_FIXTURE> {
  return page.evaluate(() => {
    const body = getComputedStyle(document.body);
    const note = getComputedStyle(document.getElementById('renderer-note')!);
    return {
      width: body.width, height: body.height, overflow: body.overflowY, background: body.backgroundColor,
      font: body.fontFamily, noteMargin: note.marginTop, noteBox: note.boxSizing,
    };
  });
}

test("mounting a Graphic leaves the renderer's page as it was, and paints the studio's own frame", async ({ page }) => {
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
  // The created project's canvas, its field defaults, and the studio's own document for it.
  const { format, data, studioDoc } = await page.evaluate(async () => {
    const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
    const { composeDocument } = await __noacgImport('/src/preview/composeDocument.ts');
    const { template } = useTemplateStore.getState();
    return {
      format: { width: template.resolution.width, height: template.resolution.height },
      data: Object.fromEntries(template.fields.map((f) => [f.field, f.value])),
      studioDoc: composeDocument(template),
    };
  });
  const zip = await ografPackage(page);
  await serve(page, zip, HOST_ORIGIN, 'hairline');
  // Registered after serve(): the newest route runs first, so `/` is the page and not a 404.
  await page.route(`${HOST_ORIGIN}/`, (route) => route.fulfill({ status: 200, contentType: 'text/html', body: HOST_PAGE }));
  await page.setViewportSize(format);
  await page.goto(`${HOST_ORIGIN}/`);
  const shoot = async () => (await page.screenshot({ clip: { x: 0, y: 0, ...format } })).toString('base64');

  // The fixture is what it claims, or the comparison below proves nothing.
  const before = await hostSnapshot(page);
  expect(before).toEqual(HOST_FIXTURE);

  // The reference: the studio's own document, in an iframe the size of the canvas, played and
  // settled the way the Graphic settles under skipAnimation. Both frames are painted by the
  // same browser on the same machine over the same ground, so the platform's font rasteriser
  // cancels out (e2e/AGENTS.md on text geometry).
  await page.evaluate(({ doc, format }) => {
    const frame = document.createElement('iframe');
    frame.name = 'studio';
    frame.style.cssText = `display:block;border:0;width:${format.width}px;height:${format.height}px`;
    frame.srcdoc = doc;
    document.getElementById('stage')!.appendChild(frame);
  }, { doc: studioDoc, format });
  await page.waitForFunction(() => {
    const frame = document.querySelector<HTMLIFrameElement>('iframe[name="studio"]');
    return typeof (frame?.contentWindow as unknown as SimWin | undefined)?.play === 'function';
  });
  await page.evaluate(async () => {
    type Studio = SimWin & { gsap: { globalTimeline: { getChildren(a: boolean, b: boolean, c: boolean): Array<{ progress(n: number): void }> } } };
    const win = document.querySelector<HTMLIFrameElement>('iframe[name="studio"]')!.contentWindow as unknown as Studio;
    await win.document.fonts.ready;
    win.play!();
    if (win.noacgSnap && win.noacgMachineState) win.noacgSnap(win.noacgMachineState().groups);
    else win.gsap.globalTimeline.getChildren(true, true, true).forEach((tl) => tl.progress(1));
    await win.document.fonts.ready;
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  const reference = await shoot();
  await page.evaluate(() => document.querySelector('iframe[name="studio"]')!.remove());

  // The mount: load, then land the entrance instantly.
  const box = await page.evaluate(async ({ origin, data }) => {
    const mod = await import(`${origin}/graphic.mjs`);
    customElements.define('ograf-host-under-test', mod.default);
    type Driver = HTMLElement & { load(p: unknown): Promise<unknown>; playAction(p: unknown): Promise<unknown> };
    const el = document.createElement('ograf-host-under-test') as Driver;
    document.getElementById('stage')!.appendChild(el);
    await el.load({ data, renderType: 'realtime', renderCharacteristics: {} });
    await el.playAction({ skipAnimation: true });
    await document.fonts.ready;
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const s = getComputedStyle(graphicBody(el));
    return { display: s.display, position: s.position, width: s.width, height: s.height, overflow: s.overflowY };
  }, { origin: HOST_ORIGIN, data });
  const mounted = await shoot();

  const after = await hostSnapshot(page);
  expect(after, 'the graphic restyled the page it was mounted in').toEqual(HOST_FIXTURE);

  // The other half of the same decision: the `html, body` box the template was authored
  // against now belongs to the graphic's OWN element - a block of the authored size and the
  // containing block its design positions against. A custom element is display:inline by
  // default, where width and height are no-ops and the graphic has no box at all.
  expect(box).toEqual({ display: 'block', position: 'relative', width: `${format.width}px`, height: `${format.height}px`, overflow: 'hidden' });

  const verdict = await page.evaluate(async ({ reference, mounted, ground, channel, groundTolerance }) => {
    const decode = (b64: string) =>
      new Promise<HTMLImageElement>((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = reject;
        img.src = `data:image/png;base64,${b64}`;
      });
    const pixels = (img: HTMLImageElement) => {
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(img, 0, 0);
      return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    };
    const [a, b] = await Promise.all([decode(reference), decode(mounted)]);
    const pa = pixels(a);
    const pb = pixels(b);
    const bg = ground.match(/\d+/g)!.map(Number);
    let painted = 0;
    let differing = 0;
    for (let i = 0; i < pa.length; i += 4) {
      if ([0, 1, 2].some((c) => Math.abs(pa[i + c] - bg[c]) > groundTolerance)) painted += 1;
      if ([0, 1, 2].some((c) => Math.abs(pa[i + c] - pb[i + c]) > channel)) differing += 1;
    }
    return { painted, differing, total: pa.length / 4 };
  }, { reference, mounted, ground: HOST_BACKGROUND, channel: CHANNEL_TOLERANCE, groundTolerance: GROUND_TOLERANCE });

  expect(verdict.total).toBe(format.width * format.height);
  // The reference frame shows a graphic at all - otherwise two blank frames agree trivially.
  expect(verdict.painted, 'the studio document painted nothing').toBeGreaterThan(5_000);
  // Same fonts, same positions, same ground: the frames are pixel-identical (measured 0 on
  // 2026-09-02). The bound is an order of magnitude under what the comparison measured with
  // the heading aired in the fallback face - 10,204 differing pixels for a 54 px name - so a
  // fix that drops the inherited font fails here while any rasteriser jitter would not.
  expect(verdict.differing, 'the mounted graphic paints a different frame than the studio').toBeLessThan(1_000);
});

test('the stylesheet rewrite is exact on every shape it has to survive, and the export gate refuses a leak', async ({ page }) => {
  // Every catalog design goes through the rewrite in the manifest sweep above. This is the
  // rewrite's own contract, on one hand-written sheet: a brace inside a comment, a comma and a
  // brace inside a string, a brace inside an unquoted url(), an apostrophe inside a comment in
  // a selector list, `html, body`, a middle duplicate, `*`, `:root`, uppercase `BODY`,
  // `html > body`, `html.dark body`, `:is(:root, .x)`, `:not(body)`, `@font-face`,
  // `@keyframes`, a grouped `@media` and `@starting-style`. Then the gate: a rule that would
  // still reach the document, or a rule the rewrite lost, refuses the export.
  await page.goto('/app');
  await page.keyboard.press('Escape');
  const S = ':where([data-noacg-graphic="noacg-demo"])';
  const sample = [
    '/* canvas { in a comment } */',
    '* { margin: 0 }',
    'html, body {',
    '  width: 1920px;',
    '}',
    'body, html, .x { color: red }',
    ':root { --accent: #f5a623; }',
    'BODY { margin: 0 }',
    'html > body .x, html.dark body .y { color: blue }',
    ':is(:root, .x) .y { color: green }',
    '.a :not(body) { color: teal }',
    ".a /* don't */ , .b, body { color: red }",
    '.u { background: url(data:image/svg+xml,<svg>{</svg>) }',
    '@font-face { font-family: "Inter"; src: url(\'fonts/inter.woff2\'); }',
    '@keyframes pulse { from { opacity: 0 } to { opacity: 1 } }',
    '@media (max-width: 800px) {',
    '  body .x, .y:is(.a, .b) { color: red; }',
    '}',
    '@starting-style { body { opacity: 0 } .lt { opacity: 0 } }',
    '.lower-third, body .other { content: "a, b { }"; }',
    ':root.dark .z, html body .w { color: blue }',
    '',
  ].join('\n');
  const expected = [
    '/* canvas { in a comment } */',
    `${S}, ${S} * { margin: 0 }`,
    `${S} {`,
    '  width: 1920px;',
    '}',
    `${S}, ${S} .x { color: red }`,
    `${S} { --accent: #f5a623; }`,
    `${S} { margin: 0 }`,
    `${S} .x, ${S}.dark .y { color: blue }`,
    `:is(${S}, ${S} .x) .y { color: green }`,
    `${S} .a :not(${S}) { color: teal }`,
    `${S} .a /* don't */, ${S} .b, ${S} { color: red }`,
    `${S} .u { background: url(data:image/svg+xml,<svg>{</svg>) }`,
    '@font-face { font-family: "Inter"; src: url(\'fonts/inter.woff2\'); }',
    '@keyframes pulse { from { opacity: 0 } to { opacity: 1 } }',
    '@media (max-width: 800px) {',
    `  ${S} .x, ${S} .y:is(.a, .b) { color: red; }`,
    '}',
    `@starting-style { ${S} { opacity: 0 } ${S} .lt { opacity: 0 } }`,
    `${S} .lower-third, ${S} .other { content: "a, b { }"; }`,
    `${S}.dark .z, ${S} .w { color: blue }`,
    '',
  ].join('\n');

  const report = await page.evaluate(async ({ sample, S }) => {
    const { scopeCssToGraphic, assertScopedCss } = await __noacgImport('/src/export/targets/ograf.ts');
    const refusal = (original: string, scoped: string) => {
      try {
        assertScopedCss(original, scoped, S);
        return 'accepted';
      } catch (err) {
        return (err as Error).message;
      }
    };
    const scoped = scopeCssToGraphic(sample, S);
    return {
      scoped,
      // The gate accepts the exact rewrite - so it is exercised by the sweep, not bypassed.
      accepted: refusal(sample, scoped),
      // A gate nobody has seen fail is not a gate: a rule left on the document, a rule lost.
      leak: refusal('body { margin: 0 }', 'body { margin: 0 }'),
      lost: refusal('.a { } .b { }', `${S} .a { }`),
    };
  }, { sample, S });

  expect(report.scoped).toBe(expected);
  expect(report.accepted).toBe('accepted');
  expect(report.leak).toContain("would still address the renderer's document");
  expect(report.lost).toContain('changed its rule count');
});

test("a mounted Graphic's timeline calls still fire — an operator action PAINTS, not just answers 200", async ({ page }) => {
  // THE DEFECT THIS PINS, found on 2026-09-09 by driving an imported quiz board in SuperFly.tv's
  // ograf-server (docs/OGRAF.md): every custom action answered 200, the machine moved, and not
  // one drawn state ever lit.
  //
  // The animation interpreter fires a step's lifecycle calls and its measured-motion builders by
  // NAME, through `window[name]` and never eval (blocks/animData.ts). Under SPX the template owns
  // the page, so `function applySelection()` is also `window.applySelection`. Inside a Graphic the
  // same code runs inside `initTemplate`, so that declaration is LOCAL and the renderer's window
  // has never heard of it — the call resolved to undefined and the interpreter skipped it in
  // silence. A quiz that locks and reveals nothing is the worst answer a Graphic can give a
  // renderer, and no status code reports it, which is why this reads the DOM.
  //
  // A catalog quiz is the subject rather than an imported board because it is what CI can build
  // in one line; the mechanism is the same one, and it is the mechanism that broke.
  await bootstrapGraphic(page, 'Arena Split');
  const zip = await ografPackage(page);
  await serve(page, zip, 'http://ograf-calls.local', 'arena_split');

  const manifestName = Object.keys(zip.files).find((n) => n.endsWith('.ograf.json'))!;
  const manifest = JSON.parse(await zip.file(manifestName)!.async('string'));
  // The pick rides the action as its payload, keyed by the field id the manifest declares — the
  // same route a renderer's operator surface takes.
  const select = (manifest.customActions ?? []).find((a: { id: string }) => a.id === 'select');
  expect(select, 'the quiz board declares no "select" action to drive').toBeTruthy();
  const pickField = Object.keys(select.schema?.properties ?? {})[0];
  expect(pickField, '"select" carries no field for the answer chosen').toBeTruthy();
  const letters: string[] = (manifest.schema?.properties?.[pickField]?.enum ?? []).filter((v: string) => v !== '');
  expect(letters.length, 'the answer field offers no choices').toBeGreaterThan(0);

  const result = await page.evaluate(
    async ({ pick, field }) => {
      const mod = await import('http://ograf-calls.local/graphic.mjs');
      customElements.define('ograf-calls-under-test', mod.default);
      type Driver = HTMLElement & {
        load(p: unknown): Promise<{ statusCode: number }>;
        playAction(p: unknown): Promise<{ statusCode: number }>;
        customAction(p: unknown): Promise<{ statusCode: number }>;
        dispose(p?: unknown): Promise<unknown>;
      };
      const el = document.createElement('ograf-calls-under-test') as Driver;
      document.body.appendChild(el);
      await el.load({ data: {}, renderType: 'realtime', renderCharacteristics: {} });
      await el.playAction({ skipAnimation: true });
      const before = graphicBody(el).querySelectorAll('.quiz-sel').length;
      const action = await el.customAction({ id: 'select', payload: { [field]: pick }, skipAnimation: true });
      const after = graphicBody(el).querySelectorAll('.quiz-sel').length;
      await el.dispose({});
      el.remove();
      return { statusCode: action.statusCode, before, after };
    },
    { pick: letters[0], field: pickField },
  );

  expect(result.statusCode, 'the select action was refused').toBe(200);
  expect(result.before, 'a row was already marked before anything was picked').toBe(0);
  // The whole point: 200 was never the question.
  expect(result.after, 'select answered 200 and marked no answer row — the timeline call never fired').toBe(1);
});

test('a graphic that assigns its lifecycle to window plays like one that declares it (#5279)', async ({ page }) => {
  // The ready-made soccer, ice hockey, StarCraft, Counter-Strike, Splatoon and boxing graphics are
  // written this way. On a page `window.play = ...` is what a bare `play` finds; in the module it
  // was not, so load() answered 500 and nothing was drawn.
  await page.goto('/app');
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  const packages = await page.evaluate(async () => {
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const { parseAnimData, spliceAnimData } = await __noacgImport('/src/blocks/animData.ts');
    const { buildGraphicPackage } = await __noacgImport('/src/export/noacgPackage.ts');
    const base = variantById('lt01')!.create({} as never);
    // The entrance fires `update` by name too, which must reach the assigned one, not itself.
    const data = parseAnimData(base.js)!;
    data.steps[0].calls = [{ time: 0.05, call: 'update' }];
    const scripts = {
      assigned: spliceAnimData(base.js, data)!.replace(/^function (update|play|stop|next)\(/gm, 'window.$1 = function ('),
      wrapped: `(function () {\n${base.js}\nwindow.play = play; window['stop'] = stop; window.update = update;\n})();`,
      declared: base.js,
      both: `${base.js}\nif (false) { window.play = play; }`,
    };
    return Promise.all(Object.entries(scripts).map(async ([name, js]) =>
      [name, await (await buildGraphicPackage({ ...base, name, js })).generateAsync({ type: 'base64' })] as const));
  });
  const beats: Record<string, unknown> = {};
  for (const [name, zip] of packages) {
    const origin = `http://ograf-${name}.local`;
    await serve(page, await JSZip.loadAsync(zip, { base64: true }), origin, name);
    beats[name] = await page.evaluate(async ({ origin, name }) => {
      type Answer = Promise<{ statusCode: number; statusMessage?: string }>;
      const mod = await import(`${origin}/graphic.mjs`);
      customElements.define(`ograf-${name}`, mod.default);
      const el = document.createElement(`ograf-${name}`) as HTMLElement & Record<'load' | 'playAction' | 'updateAction' | 'stopAction' | 'dispose', (p: unknown) => Answer>;
      document.body.appendChild(el);
      const text = () => graphicBody(el).querySelector('#f0')!;
      const drawn = () => {
        for (let at: Element | null = text(); at; at = at.parentElement) if (getComputedStyle(at).visibility === 'hidden' || Number(getComputedStyle(at).opacity) < 0.99) return false;
        return true;
      };
      const settled = async (wanted: boolean) => { for (let n = 0; n < 200 && drawn() !== wanted; n++) await new Promise((r) => setTimeout(r, 25)); return drawn(); };
      const load = await el.load({ renderType: 'realtime', data: { f0: 'Loaded Name' } });
      if (load.statusCode !== 200) return { load };
      const play = await el.playAction({});
      const on = await settled(true);
      const update = await el.updateAction({ data: { f0: 'Typed Name' } });
      const shows = text().textContent;
      // One step, so this Continue is past the end and takes it off.
      const past = await el.playAction({});
      const off = await settled(false);
      await el.playAction({});
      const again = await settled(true);
      const stop = await el.stopAction({});
      const gone = await settled(false);
      await el.dispose({});
      el.remove();
      return { load, play, on, update, shows, past: past.statusCode, off, again, stop: stop.statusCode, gone };
    }, { origin, name });
  }
  expect(beats.declared).toMatchObject({ load: { statusCode: 200 }, on: true, shows: 'Typed Name', off: false, again: true, gone: false });
  expect(beats.assigned).toEqual(beats.declared);
  expect(beats.wrapped).toEqual(beats.declared);
  expect(beats.both).toEqual(beats.declared);
  expect(errors).toEqual([]);
});

test('a graphic with its lifecycle on window walks its steps, and one that lacks a function is refused at load (#5279)', async ({ page }) => {
  await page.goto('/app');
  const packages = await page.evaluate(async () => {
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const { buildGraphicPackage } = await __noacgImport('/src/export/noacgPackage.ts');
    const base = variantById('lt01')!.create({} as never);
    const one = (name: string) => `window.${name} = function () { noacgSeen('${name}'); };`;
    const head = `var noacgSeen = function (what) { document.getElementById('f0').textContent += what + ' '; };`;
    const pages = {
      steps: [`${head} window.update = function () {}; ${one('play')} ${one('stop')} ${one('next')}`, '3'],
      single: [`${head} window.update = function () {}; ${one('play')} ${one('stop')}`, '1'],
      without: [`${head} window.update = function () {}; ${one('play')}`, '1'],
      plain: [base.js, '1'],
    };
    return Promise.all(Object.entries(pages).map(async ([name, [js, steps]]) => {
      const settings = { ...base.settings, steps };
      return [name, await (await buildGraphicPackage({ ...base, name, js, settings })).generateAsync({ type: 'base64' })] as const;
    }));
  });
  const walked: Record<string, unknown> = {};
  for (const [name, b64] of packages) {
    const origin = `http://ograf-walk-${name}.local`;
    const zip = await JSZip.loadAsync(b64, { base64: true });
    await serve(page, zip, origin, name);
    if (name === 'plain') {
      expect(await zip.file(`${name}/graphic.mjs`)!.async('string'), 'a graphic that declares its functions needs no look-up').not.toContain('noacgStandIns');
      continue;
    }
    walked[name] = await page.evaluate(async ({ origin, name }) => {
      // The renderer page's own, which no graphic may reach.
      Object.assign(window, { play: () => { throw new Error('the host page'); }, next: () => { throw new Error('the host page'); } });
      type Answer = Promise<{ statusCode: number; statusMessage?: string; currentStep?: number }>;
      const mod = await import(`${origin}/graphic.mjs`);
      customElements.define(`ograf-walk-${name}`, mod.default);
      const el = document.createElement(`ograf-walk-${name}`) as HTMLElement & Record<'load' | 'playAction', (p: unknown) => Answer>;
      document.body.appendChild(el);
      const load = await el.load({ renderType: 'realtime', data: {} });
      if (load.statusCode !== 200) return { load, then: (await el.playAction({})).statusCode };
      graphicBody(el).querySelector('#f0')!.textContent = '';
      const steps = [];
      for (let n = 0; n < 4; n++) steps.push((await el.playAction({})).currentStep);
      return { steps, seen: graphicBody(el).querySelector('#f0')!.textContent!.trim() };
    }, { origin, name });
  }
  expect(walked).toEqual({
    steps: { steps: [0, 1, 2, undefined], seen: 'play next next stop' },
    single: { steps: [0, undefined, 0, undefined], seen: 'play stop play stop' },
    without: { load: { statusCode: 500, statusMessage: 'stop is not defined' }, then: 409 },
  });
});

test('dispose() stops everything the graphic started, so no step call fires into a graphic that is gone', async ({ page }) => {
  // Killing the tweens of its own elements left the TIMELINES running: a step's calls fired after
  // dispose(), into a graphic whose elements were gone, and threw on the lookup.
  await bootstrapGraphic(page, 'Arena Split');
  const zip = await ografPackage(page);
  await serve(page, zip, 'http://ograf-dispose.local', 'arena_split');
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  const result = await page.evaluate(async () => {
    const mod = await import('http://ograf-dispose.local/graphic.mjs');
    customElements.define('ograf-dispose-under-test', mod.default);
    type Driver = HTMLElement & { load(p: unknown): Promise<unknown>; playAction(p: unknown): Promise<unknown>; dispose(p?: unknown): Promise<unknown> };
    type Gsap = { globalTimeline: { getChildren(a: boolean, b: boolean, c: boolean): Array<{ isActive(): boolean }> } };
    const gsap = () => (window as unknown as { gsap: Gsap }).gsap;
    const active = () => gsap().globalTimeline.getChildren(true, true, true).filter((a) => a.isActive()).length;
    const el = document.createElement('ograf-dispose-under-test') as Driver;
    document.body.appendChild(el);
    await el.load({ data: {}, renderType: 'realtime', renderCharacteristics: {} });
    await el.playAction({});
    const running = active();
    await el.dispose({});
    const left = active();
    // Past the whole entrance, where its calls would have fired.
    await new Promise((resolve) => setTimeout(resolve, 3000));
    el.remove();
    return { running, left };
  });
  expect(result.running, 'the entrance was not running - nothing was proven').toBeGreaterThan(0);
  expect(result.left, 'dispose() left animations of the graphic running').toBe(0);
  expect(errors, 'a timeline call fired into the disposed graphic').toEqual([]);
});

// NOACG'S OWN EXPORTS AGAINST THE EBU'S OWN SCHEMA FILES (#3220). The transcription in
// ografSchema.ts gates every export, and a transcription can only agree with itself; these are the
// published files, vendored at a pinned revision (interop/ebu-schema, pinned in matrix.json
// `schema`), run by a real JSON Schema engine, so the check needs no network. One export per shape
// the OGraf export writes (matrix.json `exports`, each with why it is there); the shape is
// asserted too, so a set that stops covering what it says it covers fails here.
const INTEROP = fileURLToPath(new URL('fixtures/ograf-library/interop/', import.meta.url));
const SCHEMA_BASE = 'https://ograf.ebu.io/v1/specification/json-schemas/';

interface MatrixExport { name: string; build: ExportBuild; shape: Record<string, unknown>; schema: string | string[] }

test("one export of every shape the OGraf export writes satisfies the EBU's published schema files", async ({ page }) => {
  const matrix = JSON.parse(readFileSync(join(INTEROP, 'matrix.json'), 'utf8')) as { schema: { files: Record<string, string> }; exports: MatrixExport[] };
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  for (const file of Object.keys(matrix.schema.files)) {
    ajv.addSchema(JSON.parse(readFileSync(join(INTEROP, 'ebu-schema', file), 'utf8')), SCHEMA_BASE + file);
  }
  const validate = ajv.getSchema(`${SCHEMA_BASE}graphics/schema.json`)!;

  await page.goto('/app');
  for (const entry of matrix.exports) {
    const files = await exportFiles(page, entry.build);
    const manifestPath = [...files.keys()].find((f) => f.endsWith('.ograf.json'))!;
    const manifest = JSON.parse(files.get(manifestPath)!.toString('utf8'));
    const properties = Object.values((manifest.schema?.properties ?? {}) as Record<string, { gddType?: string; type?: string }>);
    expect.soft({
      realTime: manifest.supportsRealTime,
      nonRealTime: manifest.supportsNonRealTime,
      stepCount: manifest.stepCount,
      customActions: (manifest.customActions ?? []).length,
      types: [...new Set(properties.map((p) => p.gddType ?? p.type))].sort(),
      vendor: Object.keys(manifest).filter((k) => k.startsWith('v_')).sort(),
      thumbnails: (manifest.thumbnails ?? []).length,
      code: [...files.keys()].filter((f) => /\.(m?js|json)$/.test(f)).sort(),
    }, `${entry.name}: the shape it stands for`).toEqual(entry.shape);
    const verdict = validate(manifest) ? 'valid' : validate.errors!.map((e) => `${e.instancePath || '/'} ${e.message}`);
    expect.soft(verdict, `${entry.name}: against the EBU schema`).toEqual(entry.schema);
  }
});
