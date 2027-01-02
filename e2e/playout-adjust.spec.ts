// PLACE AND SIZE IN THE BROWSER (docs/work-specs/playout-adjustments/spec.md, phase 1): the halves
// Node cannot prove. The measurement a settled document answers (AC-2's two rectangles for a band,
// AC-3's smallest text against the receipt's numbers), the output stage's frame transform composing
// exactly as control/cueAdjust.ts `composeRect` says with the four rules on the real apply path
// (AC-2, AC-8, AC-10), and the /output renderer booting from a report that carries an appearance
// (AC-9's renderer half), with only the backend stood in for as in output-ready.spec.ts. The arithmetic
// is scripts/cue-adjust.test.mjs; the operator's flow is e2e/production-controls.spec.ts.
// covers: src/preview/settleGraphic.ts, src/preview/walkToRest.ts, src/components/home/measureCue.ts, src/preview/measureDocument.ts, src/output/placeOnOutput.ts, src/output/stage.ts, src/output/main.ts, src/control/cueAdjust.ts, src/control/cueStyle.ts, src/preview/composeDocument.ts

import { test, expect, type Page, type Route } from '@playwright/test';
import { standInBackendConfig } from './_backend';
import { installDoor } from './_door';
import { HIDEABLE } from './_hidden';

// This file also runs in pages that are not the app (e2e/_door.ts).
test.beforeEach(({ context }) => installDoor(context));

type Rect = { x: number; y: number; w: number; h: number };
type Measured = { info: Rect | null; paint: Rect | null; minText: number | null } | null;

/** Measure a catalog design settled with its own field defaults, as the production page does for a
 *  cue PREVIEW has not shown (components/home/measureCue.ts). */
async function measureDesign(page: Page, id: string): Promise<Measured> {
  return page.evaluate(async (variant) => {
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const { measureCue } = await __noacgImport('/src/components/home/measureCue.ts');
    const { seedValues } = await __noacgImport('/src/model/shows.ts');
    const template = variantById(variant)!.create({});
    return measureCue(template, seedValues(template.fields));
  }, id);
}

test.describe('the measurement a settled document answers', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.goto('/app#/home');
  });

  test('a hugging strap: its information box sits where the receipt measured it, its smallest text too', async ({ page }) => {
    const m = await measureDesign(page, 'lt01');
    expect(m?.info).not.toBeNull();
    // Receipt (evidence/scale-experiment-2026-10-24.md): ink from left 120, smallest 24. Its bottom
    // is where the family's straps rest (contract.ts STACKED_BOTTOM_INSET, 178 px at 1080p). The painted extent is that ink (the hairline included); the information box is the words,
    // which sit to the right of the hairline and never outside the ink.
    expect(Math.abs(m!.paint!.x - 120)).toBeLessThanOrEqual(2);
    expect(Math.abs(m!.paint!.y + m!.paint!.h - 902)).toBeLessThanOrEqual(2);
    expect(m!.info!.x).toBeGreaterThanOrEqual(m!.paint!.x);
    expect(m!.info!.y + m!.info!.h).toBeLessThanOrEqual(m!.paint!.y + m!.paint!.h + 1);
    expect(Math.abs(m!.minText! - 24)).toBeLessThanOrEqual(1);
  });

  test('AC-3: qz01 and qz05 report their smallest text within 1 px of the receipt', async ({ page }) => {
    expect(Math.abs((await measureDesign(page, 'qz01'))!.minText! - 22)).toBeLessThanOrEqual(1);
    expect(Math.abs((await measureDesign(page, 'qz05'))!.minText! - 26)).toBeLessThanOrEqual(1);
  });

  test('SVG artwork is measured by what it draws, not by a full-frame artboard around it', async ({ page }) => {
    const m = await page.evaluate(async () => {
      const { measureCue } = await __noacgImport('/src/components/home/measureCue.ts');
      const { DEFAULT_SETTINGS } = await __noacgImport('/src/model/types.ts');
      const html = '<div><svg width="1920" height="1080" viewBox="0 0 1920 1080">' +
        '<defs><rect id="unused" x="0" y="0" width="1920" height="1080" fill="#000"/></defs>' +
        '<rect x="0" y="0" width="1920" height="1080" fill="none"/>' +
        '<rect x="100" y="900" width="400" height="80" fill="#c00"/></svg></div>';
      return measureCue(
        { name: 'Art', type: 'blank', resolution: { width: 1920, height: 1080, label: '1080p' }, fps: 50, html, css: 'body{margin:0}', js: '', fields: [], settings: DEFAULT_SETTINGS, assets: [], layers: [] },
        {},
      );
    });
    expect(m?.paint).toEqual({ x: 100, y: 900, w: 400, h: 80 });
  });

  /** Pictures as "Upload image" adds them, measured as their cues are, and what Adjust allows each. */
  const measurePictures = (page: Page, pictures: Record<string, string>, res = { width: 1920, height: 1080 }) =>
    page.evaluate(async ([files, size]) => {
      const { createPictureTemplate, addPictureToTemplate } = await __noacgImport('/src/templates/picture.ts');
      const { measureCue } = await __noacgImport('/src/components/home/measureCue.ts');
      const A = await __noacgImport('/src/control/cueAdjust.ts');
      let template = createPictureTemplate('', { ...size, label: 'test' });
      const paths: Record<string, string> = {};
      for (const [name, data] of Object.entries(files)) ({ template, path: paths[name] } = addPictureToTemplate(template, { fileName: name, data }));
      const out: Record<string, { info: Rect | null; paint: Rect | null; limit: string | null; corner: Rect | null }> = {};
      for (const [name, path] of Object.entries(paths)) {
        const m = await measureCue(template, { f0: path });
        const frame = A.resolveFrame(A.effectiveAdjust({ v: 1, place: 'tr', scale: 0.25 }, undefined), m, size, size);
        out[name] = { info: m?.info ?? null, paint: m?.paint ?? null, limit: A.geometryLimit(m, size), corner: m?.info && frame ? A.composeRect(m.info, frame) : null };
      }
      return out;
    }, [pictures, res] as const);
  const svg = (attrs: string) => `data:image/svg+xml;base64,${btoa(`<svg xmlns="http://www.w3.org/2000/svg" ${attrs}><rect width="100%" height="100%" fill="#c00"/></svg>`)}`;
  const sized = (w: number, h: number) => svg(`width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"`);

  test('an uploaded picture is measured by what it paints, and only one that fills the frame spans it (#5423)', async ({ page }) => {
    const png = await page.evaluate(() => {
      const c = document.createElement('canvas');
      [c.width, c.height] = [400, 400];
      c.getContext('2d')!.fillRect(0, 0, 400, 400);
      return c.toDataURL('image/png');
    });
    const got = await measurePictures(page, { 'photo.svg': sized(1600, 900), 'square.svg': sized(400, 400), 'viewbox.svg': svg('viewBox="0 0 400 400"'), 'square.png': png, 'wide.svg': sized(600, 200), 'four-three.svg': sized(800, 600), 'upright.svg': sized(600, 900), 'small.svg': svg('width="300" height="150"'), 'small-viewbox.svg': svg('viewBox="0 0 300 150"'), 'stretched.svg': svg('viewBox="0 0 400 400" preserveAspectRatio="none"') });
    // Chromium gives these two the size it gives an SVG that names none.
    for (const small of ['small.svg', 'small-viewbox.svg']) expect(got[small], small).toMatchObject({ info: { x: 0, y: 60, w: 1920, h: 960 }, limit: null });
    // And this one, which paints the whole box.
    expect(got['stretched.svg']).toMatchObject({ info: { x: 0, y: 0, w: 1920, h: 1080 }, limit: 'spans' });
    for (const square of ['square.svg', 'viewbox.svg', 'square.png']) {
      expect(got[square].info, square).toEqual({ x: 420, y: 0, w: 1080, h: 1080 });
      expect(got[square].limit, square).toBeNull();
      // A quarter of its size in the top right corner of the safe area.
      expect(got[square].corner, square).toEqual({ x: 1530, y: 86, w: 270, h: 270 });
    }
    expect(got['wide.svg']).toEqual({ info: { x: 0, y: 220, w: 1920, h: 640 }, paint: { x: 0, y: 220, w: 1920, h: 640 }, limit: null, corner: { x: 1320, y: 86, w: 480, h: 160 } });
    expect(got['four-three.svg'].info).toEqual({ x: 240, y: 0, w: 1440, h: 1080 });
    expect(got['upright.svg'].info).toEqual({ x: 600, y: 0, w: 720, h: 1080 });
    expect(got['photo.svg'].limit).toBe('spans');
    const upright = await measurePictures(page, { 'wide.svg': sized(600, 200), 'photo.svg': sized(900, 1600) }, { width: 1080, height: 1920 });
    expect(upright['wide.svg']).toMatchObject({ info: { x: 0, y: 780, w: 1080, h: 360 }, limit: null });
    expect(upright['photo.svg'].limit).toBe('spans');
  });

  test('a fitted picture that loads late has no box until it is there; what is not plainly fitted keeps its box', async ({ page }) => {
    await page.route('**/late-picture.svg?*', async (route) => {
      await new Promise((r) => setTimeout(r, route.request().url().endsWith('?slow') ? 900 : 150));
      await route.fulfill({ contentType: 'image/svg+xml', body: atob(sized(400, 400).split(',')[1]) });
    });
    await page.route('**/broken-picture.svg', (route) => route.fulfill({ status: 404, body: '' }));
    const got = await page.evaluate(async ([fine, sizeless]) => {
      const { measureCue } = await __noacgImport('/src/components/home/measureCue.ts');
      const { MEASURE_QUALIFY } = await __noacgImport('/src/control/cueAdjust.ts');
      const { DEFAULT_SETTINGS } = await __noacgImport('/src/model/types.ts');
      const full = 'width="1920" height="1080"';
      // The picture comes with the values, as a cue's does, so the document has loaded without it.
      const measure = (src: string, { img = full, after = '', qualify }: { img?: string; after?: string; qualify?: typeof MEASURE_QUALIFY } = {}) => measureCue(
        { name: 'Art', type: 'blank', resolution: { width: 1920, height: 1080, label: '1080p' }, fps: 50, html: `<img id="p" ${img}>${after}`, css: 'body{margin:0}img{display:block;object-fit:contain}p{position:absolute;left:100px;top:900px;margin:0;font-size:40px}', js: "function play() {} function update(d) { var v = JSON.parse(d).p; var i = document.getElementById('p'); if (i.getAttribute('src') !== v) i.setAttribute('src', v); }", fields: [], settings: DEFAULT_SETTINGS, assets: [], layers: [] },
        { p: src },
        null,
        qualify,
      );
      const late = `${location.origin}/late-picture.svg`;
      return {
        late: await measure(`${late}?slow`),
        lateOnOutput: await measure(`${late}?2`, { qualify: MEASURE_QUALIFY }),
        captioned: await measure(`${late}?3`, { after: '<p>Caption</p>', qualify: MEASURE_QUALIFY }),
        broken: await measure(`${location.origin}/broken-picture.svg`),
        sizeless: await measure(sizeless),
        slot: await measure(fine, { img: 'width="300" height="100"' }),
        left: await measure(fine, { img: `${full} style="object-position:0 0"` }),
        framed: await measure(fine, { img: `${full} style="background:#fff"` }),
      };
    }, [sized(400, 400), svg('')] as const);
    const square = { info: { x: 420, y: 0, w: 1080, h: 1080 }, paint: { x: 420, y: 0, w: 1080, h: 1080 }, minText: null, pictures: true };
    expect(got.late).toEqual(square);
    expect(got.lateOnOutput).toEqual(square);
    // From the caption's left edge to the picture's right one, never the frame's width or the caption alone.
    expect(got.captioned?.paint).toEqual({ x: 100, y: 0, w: 1400, h: 1080 });
    expect(got.captioned?.pictures).toBeUndefined();
    const whole = { x: 0, y: 0, w: 1920, h: 1080 };
    for (const kept of ['broken', 'sizeless', 'framed'] as const) expect([kept, got[kept]?.paint, got[kept]?.pictures]).toEqual([kept, whole, undefined]);
    expect(got.slot?.paint).toEqual({ x: 0, y: 0, w: 300, h: 100 });
    expect(got.left?.paint).toEqual({ x: 0, y: 0, w: 1080, h: 1080 });
  });

  test('on an output, pictures of one graphic with one default: the logo takes the corner, the photo after it fills the frame again', async ({ page }) => {
    const got = await page.evaluate(async ([logo, photo]) => {
      const { createOutputStage } = await __noacgImport('/src/output/stage.ts');
      const { createPictureTemplate, addPictureToTemplate } = await __noacgImport('/src/templates/picture.ts');
      const A = await __noacgImport('/src/control/cueAdjust.ts');
      const RES = { width: 1920, height: 1080, label: '1080p' };
      const one = addPictureToTemplate(createPictureTemplate('', RES), { fileName: 'logo.svg', data: logo });
      const two = addPictureToTemplate(one.template, { fileName: 'photo.svg', data: photo });
      const t = two.template;
      document.body.innerHTML = '';
      const root = document.createElement('div');
      root.style.cssText = 'position:fixed;left:0;top:0;width:1920px;height:1080px';
      document.body.appendChild(root);
      const stage = createOutputStage(root, { v: 1, resolution: RES, graphics: [{ key: 'Pictures', html: t.html, css: t.css, js: t.js, assets: t.assets, resolution: RES, fps: 50, layer: 20 }], cues: [] }, { fit: () => ({ width: 1920, height: 1080 }) });
      const iframe = root.querySelector('iframe[title="Pictures"]') as HTMLIFrameElement;
      for (let i = 0; i < 100 && iframe.style.visibility !== 'visible'; i++) await new Promise((r) => setTimeout(r, 100));
      const eff = A.effectiveAdjust({ v: 1, place: 'tr', scale: 0.25, x: -10 }, undefined);
      const place = A.placeHintOf(eff, RES, RES);
      // What the page would send with the other picture's box: wrong on purpose, so only the output's own counts.
      const wrong = { v: 1, frame: { dx: 1, dy: 1, s: 0.9, ox: 0, oy: 0 } };
      const seen = [];
      for (const path of [one.path, two.path, one.path]) {
        const before = iframe.dataset.appearance ?? null;
        stage.apply('Pictures', { t: 'update', data: { f0: path }, appearance: wrong, place });
        stage.apply('Pictures', { t: 'play' });
        for (let i = 0; i < 80 && (iframe.dataset.appearance ?? null) === before; i++) await new Promise((r) => setTimeout(r, 50));
        seen.push(iframe.dataset.appearance ? JSON.parse(iframe.dataset.appearance).frame ?? null : null);
      }
      stage.destroy();
      return seen;
    }, [sized(600, 200), sized(1600, 900)] as const);
    // 480 px wide, its right edge 10 px inside the safe area's.
    const logo = { dx: -130, dy: -134, s: 0.25, ox: 1920, oy: 220 };
    expect(got).toEqual([logo, null, logo]);
  });

  test('AC-2: lt63 is a band, read off its painted extent; its words sit inside its edges', async ({ page }) => {
    const m = await measureDesign(page, 'lt63');
    const frame = { width: 1920, height: 1080 };
    const kind = await page.evaluate(async ([measured, size]) => {
      const { geometryLimit } = await __noacgImport('/src/control/cueAdjust.ts');
      return geometryLimit(measured, size);
    }, [m, frame] as const);
    expect(kind).toBe('spans');
    expect(m!.paint!.x).toBeLessThanOrEqual(1);
    expect(m!.paint!.x + m!.paint!.w).toBeGreaterThanOrEqual(1919);
    // The text is well inside both edges: the band is never moved as though it were text.
    expect(m!.info!.x).toBeGreaterThan(60);
    expect(m!.info!.x + m!.info!.w).toBeLessThan(1860);
  });
});

test('the output stage composes the frame transform as the resolver says, and keeps the four rules', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto('/app#/home');
  const result = await page.evaluate(async () => {
    const { createOutputStage } = await __noacgImport('/src/output/stage.ts');
    const A = await __noacgImport('/src/control/cueAdjust.ts');
    document.body.innerHTML = '';
    const root = document.createElement('div');
    root.style.cssText = 'position:fixed;left:0;top:0;width:1920px;height:1080px';
    document.body.appendChild(root);
    const RES = { width: 1920, height: 1080, label: '1080p' };
    // A document that records every update it is handed, so the spec can see what reaches it.
    const spec = {
      key: 'Strap',
      html: '<div id="t">x</div>',
      css: '',
      js: 'window.__got = []; window.update = function (d) { window.__got.push(d); };',
      assets: [],
      resolution: RES,
      fps: 50,
      layer: 20,
    };
    const stage = createOutputStage(root, { v: 1, resolution: RES, graphics: [spec], cues: [] }, { fit: () => ({ width: 1920, height: 1080 }) });
    const iframe = root.querySelector('iframe[title="Strap"]') as HTMLIFrameElement;
    // Its document loaded (the stage shows a frame only then), so the commands below reach it.
    for (let i = 0; i < 100 && iframe.style.visibility !== 'visible'; i++) await new Promise((r) => setTimeout(r, 100));
    const read = () => {
      const r = iframe.getBoundingClientRect();
      return { attr: iframe.dataset.appearance ?? null, rect: { x: r.x, y: r.y, w: r.width, h: r.height } };
    };
    // lt01's measured box placed bottom-right at 95 %.
    const m = { info: { x: 120, y: 865, w: 410, h: 96 }, paint: { x: 120, y: 865, w: 410, h: 96 }, minText: 24 };
    const frame = A.resolveFrame(A.effectiveAdjust({ v: 1, place: 'br', scale: 0.95, anchor: 'bl' }, undefined), m, RES, RES)!;
    const look = A.appearanceOf(frame);
    const untouched = read();
    stage.apply('Strap', { t: 'update', data: { f0: 'a' }, appearance: look });
    const applied = read();
    stage.apply('Strap', { t: 'update', data: { f0: 'b' } });
    stage.apply('Strap', { t: 'stop' });
    const kept = read();
    stage.apply('Strap', { t: 'update', data: {}, appearance: look });
    const again = read();
    stage.apply('Strap', { t: 'update', data: {}, appearance: A.IDENTITY });
    const cleared = read();
    const expected = A.composeRect({ x: 0, y: 0, w: 1920, h: 1080 }, frame);
    const box = A.composeRect(m.info, frame);
    return { untouched, applied, kept, again, cleared, expected, look, boxRight: box.x + box.w, boxBottom: box.y + box.h };
  });
  // AC-10: no appearance, no transform, no attribute.
  expect(result.untouched.attr).toBeNull();
  expect(result.untouched.rect).toEqual({ x: 0, y: 0, w: 1920, h: 1080 });
  // The frame lands exactly where the resolver's arithmetic puts it: one coordinate system.
  expect(JSON.parse(result.applied.attr!)).toEqual(result.look);
  for (const k of ['x', 'y', 'w', 'h'] as const) expect(Math.abs(result.applied.rect[k] - result.expected[k])).toBeLessThanOrEqual(0.5);
  expect(Math.abs(result.boxRight - 1800)).toBeLessThanOrEqual(1);
  expect(Math.abs(result.boxBottom - 961)).toBeLessThanOrEqual(1);
  // Rule 1: a partial update and a stop keep it. Rule 3: the same one again does not multiply.
  expect(result.kept).toEqual(result.applied);
  expect(result.again).toEqual(result.applied);
  // The identity clears it.
  expect(result.cleared.attr).toBeNull();
  expect(result.cleared.rect).toEqual({ x: 0, y: 0, w: 1920, h: 1080 });
  // Rollback: the document is handed its data only; no graphic ever sees the appearance.
  const doc = page.frames().find((f) => f.parentFrame() === page.mainFrame());
  const got = await doc!.evaluate(() => (window as unknown as { __got: string[] }).__got);
  expect(got).toEqual([JSON.stringify({ f0: 'a' }), JSON.stringify({ f0: 'b' }), '{}', '{}']);
});

test('W1: a Take carrying a place hint is first shown at the preset as this stage measures it; without the hint (an older output) at the place sent', async ({ page }) => {
  // live-publishing spec W1, AC-1: "a preset cue taken right after its text grows is first seen at
  // the preset's place on a new output and at the sent position on an older one". The page sent
  // the place its box for the SHORT name gives, with the hint; the stage measures the LONG name
  // itself (output/placeOnOutput.ts) before the update and the play reach the document. An older
  // output ignores the hint, which is this stage handed the same command without it.
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto('/app#/home');
  const result = await page.evaluate(async () => {
    const { createOutputStage } = await __noacgImport('/src/output/stage.ts');
    const { measureCue } = await __noacgImport('/src/components/home/measureCue.ts');
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const { seedValues } = await __noacgImport('/src/model/shows.ts');
    const A = await __noacgImport('/src/control/cueAdjust.ts');
    const template = variantById('lt01')!.create({});
    const fieldId = template.fields[0].field;
    const short = { ...seedValues(template.fields), [fieldId]: 'Ann' };
    const long = { ...short, [fieldId]: 'Annabel Longname-Whitworth' };
    const RES = { width: 1920, height: 1080, label: '1080p' };
    const eff = A.effectiveAdjust({ v: 1, place: 'br', anchor: 'bl' }, undefined);
    const oldBox = await measureCue(template, short);
    const newBox = await measureCue(template, long);
    const sent = A.appearanceOf(A.resolveFrame(eff, oldBox, RES, RES));
    const expected = A.appearanceOf(A.resolveFrame(eff, newBox, RES, RES));
    const hint = A.placeHintOf(eff, RES, RES);
    // Each command of the document says when it ran, by the document's own clock.
    const telling = "\n['play', 'next', 'stop'].forEach(function (n) { var f = window[n]; window[n] = function () { parent.postMessage({ ran: n, at: Date.now() }, '*'); return f && f.apply(this, arguments); }; });";
    const ran: [string, number][] = [];
    addEventListener('message', (ev) => { if (ev.data?.ran) ran.push([ev.data.ran, Date.now() - ev.data.at]); });
    const run = async (withHint: boolean, read?: (() => number | null), after: [number, string][] = []) => {
      document.body.innerHTML = '';
      const root = document.createElement('div');
      root.style.cssText = 'position:fixed;left:0;top:0;width:1920px;height:1080px';
      document.body.appendChild(root);
      const spec = { key: 'Strap', html: template.html, css: template.css, js: template.js + telling, assets: template.assets, resolution: RES, fps: 50, layer: 20 };
      const stage = createOutputStage(root, { v: 1, resolution: RES, graphics: [spec], cues: [] }, { fit: () => ({ width: 1920, height: 1080 }) });
      const iframe = root.querySelector('iframe[title="Strap"]') as HTMLIFrameElement;
      for (let i = 0; i < 100 && iframe.style.visibility !== 'visible'; i++) await new Promise((r) => setTimeout(r, 100));
      const take = () => {
        stage.apply('Strap', { t: 'update', data: long, appearance: sent, ...(withHint ? { place: hint } : {}) });
        stage.apply('Strap', { t: 'play' });
      };
      if (read) stage.lateRows((sentAt) => { sentAt(read()); take(); for (const [ago, t] of after) { sentAt(Date.now() - ago); stage.apply('Strap', { t }); } });
      else take();
      // What the frame carries the moment the document is first told to play.
      const atOnce = iframe.dataset.appearance ?? null;
      for (let i = 0; i < 60 && (iframe.dataset.appearance ?? null) === atOnce && withHint; i++) await new Promise((r) => setTimeout(r, 50));
      const landed = iframe.dataset.appearance ? JSON.parse(iframe.dataset.appearance) : null;
      if (read) await new Promise((r) => setTimeout(r, 200));
      stage.destroy();
      return { atOnce: atOnce ? JSON.parse(atOnce) : null, landed };
    };
    const hinted = await run(true);
    const older = await run(false);
    // The same Take read from the log, on time and late (#4619): it is measured as well.
    const readOnTime = await run(true, () => null);
    ran.length = 0;
    const readLate = await run(true, () => Date.now() - 60_000);
    // An Out lets go of what waits for its place, each still at its own time.
    await run(true, () => Date.now() - 60_000, [[50_000, 'next'], [200, 'stop']]);
    return { sent, expected, hinted, older, readOnTime, readLate, ran: ran.map(([name, ago]) => [name, Math.round(ago / 10_000)]) };
  });
  expect(result.expected).not.toEqual(result.sent);
  // New output: nothing reaches the frame until its own measurement answers, then the preset.
  expect(result.hinted.atOnce, 'nothing is shown at the sent place first').toBeNull();
  expect(result.hinted.landed).toEqual(result.expected);
  expect(result.readOnTime).toEqual(result.hinted);
  expect(result.readLate).toEqual(result.hinted);
  expect(result.ran, 'each at the time it was sent, in tens of seconds').toEqual([['play', 6], ['play', 6], ['next', 5], ['stop', 0]]);
  // Older output: the place sent, at once.
  expect(result.older.atOnce).toEqual(result.sent);
  expect(result.older.landed).toEqual(result.sent);
});

// ── The /output renderer boots from its report (AC-9, renderer half) ──────────────────────────────

const BACKEND = 'https://adjust.supabase.test';
const RESOLUTION = { width: 1920, height: 1080, label: '1080p' };
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST,PATCH,OPTIONS' };
const LOOK = { v: 1, frame: { dx: 1270, dy: 0, s: 0.95, ox: 530, oy: 961 } };

function production(live: Record<string, unknown>) {
  const graphic = (key: string) => ({ key, html: '<div id="t">x</div>', css: '', js: 'window.update = function () {};', assets: [], resolution: RESOLUTION, fps: 50, layer: 20 });
  return {
    id: '00000000-0000-4000-8000-0000000000ad',
    title: 'Adjust Probe',
    output: { v: 1, resolution: RESOLUTION, graphics: [graphic('Strap'), graphic('Bug')], cues: [], ver: { n: 3, at: '2026-10-25T00:00:00.000Z', h: 'abcdef0123456789', g: {} } },
    live,
    last_event_id: 0,
  };
}

async function standInBackend(page: Page, row: unknown): Promise<void> {
  await standInBackendConfig(page, BACKEND);
  await page.route(`${BACKEND}/**`, async (route: Route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const path = new URL(req.url()).pathname;
    if (path.endsWith('/rpc/control_output_resolve')) {
      return route.fulfill({ status: 404, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify({ code: 'PGRST202', details: null, hint: null, message: 'Could not find the function' }) });
    }
    const body = path.endsWith('/rpc/control_output_by_slug') ? [row] : [];
    return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  });
}

test('the /output renderer restores the appearance its report holds, and only for that graphic', async ({ page }) => {
  await standInBackend(page, production({ Strap: { data: { f0: 'ON AIR' }, state: { groups: { main: 'in' }, appearance: LOOK }, event: 0 } }));
  await page.goto('/output?production=adjust-probe');
  const strap = page.locator('iframe[title="Strap"]');
  await expect(strap).toHaveAttribute('data-appearance', JSON.stringify(LOOK), { timeout: 20_000 });
  expect(await strap.evaluate((el) => (el as HTMLElement).style.transform)).toBe('translate(1270px, 0px) scale(0.95)');
  // The other graphic was never adjusted: no transform, no attribute (AC-10).
  await expect(page.locator('iframe[title="Bug"]')).not.toHaveAttribute('data-appearance', /.*/);
  // A boot is no new Take: nothing played.
  await expect(page.locator('body')).toHaveAttribute('data-plays', '0');
});

/**
 * TYPE AND COLOUR THROUGH THE STAGE (phase 2; AC-5 and AC-6's document half). The style an
 * appearance carries goes into the graphic's own document (control/cueStyle.ts, the composed
 * document's `style` command), so these read inside the frame: the face Chromium really used for
 * a name with Nordic and Central-European letters (its per-node platform-font report), the weight
 * and colour the root variables give, the refit through the template's own update(), the
 * reserves a staged design calibrated, and the latest-request guard.
 */
const NAME = 'Åsa Öberg-Ærø Šimon Žáková A\u030A';

async function styledStage(page: Page, imported = false, design = 'lt01') {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto('/app#/home');
  await page.evaluate(async ({ imported, design }) => {
    const { createOutputStage } = await __noacgImport('/src/output/stage.ts');
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const assets: { path: string; data: string }[] = [];
    if (imported) {
      const bytes = new Uint8Array(await (await fetch('/fonts/anton.woff2')).arrayBuffer());
      let bin = '';
      for (const b of bytes) bin += String.fromCharCode(b);
      assets.push({ path: 'fonts/brand-import.woff2', data: `data:font/woff2;base64,${btoa(bin)}` });
    }
    const t = variantById(design)!.create({});
    document.body.innerHTML = '';
    const root = document.createElement('div');
    root.style.cssText = 'position:fixed;left:0;top:0;width:1920px;height:1080px';
    document.body.appendChild(root);
    const RES = { width: 1920, height: 1080, label: '1080p' };
    const spec = { key: 'L3', html: t.html, css: t.css, js: t.js, assets, resolution: RES, fps: 50, layer: 20 };
    const w = window as unknown as Record<string, unknown>;
    w.__stage = createOutputStage(root, { v: 1, resolution: RES, graphics: [spec], cues: [] }, { fit: () => ({ width: 1920, height: 1080 }) });
    w.__restyled = [];
    w.__refit = [];
    window.addEventListener('message', (ev) => {
      if ((ev.data as { type?: string })?.type !== 'spx-preview-restyled') return;
      (w.__restyled as number[]).push((ev.data as { seq: number }).seq);
      w.__restyledAt = performance.now();
      (w.__refit as boolean[]).push((ev.data as { refit: boolean }).refit);
    });
    const iframe = root.querySelector('iframe[title="L3"]') as HTMLIFrameElement;
    for (let i = 0; i < 100 && iframe.style.visibility !== 'visible'; i++) await new Promise((r) => setTimeout(r, 100));
  }, { imported, design });
  return page.frameLocator('iframe[title="L3"]');
}

/** Send a fold's resolved style to the stage as Take sends it. */
async function sendStyle(page: Page, record: unknown, imported: { family: string; assetPath: string }[] = [], name = NAME) {
  await page.evaluate(async ({ record, imported, name }) => {
    const A = await __noacgImport('/src/control/cueAdjust.ts');
    const St = await __noacgImport('/src/control/cueStyle.ts');
    const style = St.resolveStyle(A.effectiveAdjust(record, undefined), imported);
    const stage = (window as unknown as { __stage: { apply: (g: string, m: unknown) => void } }).__stage;
    stage.apply('L3', { t: 'update', data: { f0: name }, appearance: A.appearanceOf(null, style) });
  }, { record, imported, name });
}

/** The fonts Chromium drew the name line with, by the frame's own DOM. */
async function platformFonts(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('DOM.enable');
  await cdp.send('CSS.enable');
  const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true });
  const find = (n: { nodeName: string; contentDocument?: unknown; children?: unknown[]; nodeId: number }, pred: (n: never) => boolean): number | null => {
    if (pred(n as never)) return n.nodeId;
    for (const c of [...((n.children as never[]) ?? []), ...(n.contentDocument ? [n.contentDocument as never] : [])]) {
      const hit = find(c, pred);
      if (hit) return hit;
    }
    return null;
  };
  const frameDoc = find(root as never, (n: { nodeName: string; frameId?: string; documentURL?: string; nodeType?: number }) => n.nodeName === '#document' && n !== (root as never));
  const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: frameDoc!, selector: '#f0' });
  const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
  await cdp.detach();
  return fonts.map((f) => ({ family: f.familyName, custom: f.isCustomFont, glyphs: f.glyphCount }));
}

test('a chosen face reaches the document through the stage: every glyph of the name in it, at its weight', async ({ page }) => {
  const doc = await styledStage(page);
  const before = await doc.locator('#f0').evaluate((el) => getComputedStyle(el).fontFamily);
  await sendStyle(page, { v: 1, font: { fontId: 'archivo' }, vars: { 'display-weight': '700', accent: '#ff7a00' } });
  await expect.poll(() => page.evaluate(() => (window as unknown as { __restyled: number[] }).__restyled)).toEqual([1]);
  const seen = await doc.locator('html').evaluate((html) => {
    const f0 = document.getElementById('f0')!;
    const draw = (font: string) => {
      const c = document.createElement('canvas');
      c.width = 1400;
      c.height = 90;
      const ctx = c.getContext('2d')!;
      ctx.font = font;
      ctx.fillText(f0.textContent ?? '', 4, 70);
      return c.toDataURL();
    };
    return {
      root: { accent: html.style.getPropertyValue('--accent'), weight: html.style.getPropertyValue('--display-weight') },
      text: f0.textContent,
      family: getComputedStyle(f0).fontFamily,
      weightIfPainted: getComputedStyle(f0).fontWeight,
      fallbackDiffers: draw('700 48px "Archivo", Arial, sans-serif') !== draw('700 48px Arial, sans-serif'),
    };
  });
  expect(seen.root).toEqual({ accent: '#ff7a00', weight: '700' });
  expect(seen.text).toBe(NAME);
  expect(before).not.toContain('Archivo');
  expect(seen.family).toContain('Archivo');
  expect(seen.fallbackDiffers, 'the fallback stack draws the name differently, so its use would show').toBe(true);
  const fonts = await platformFonts(page);
  expect(fonts.length).toBeGreaterThan(0);
  // Every letter is shaped in the face: the report counts at least one glyph per visible letter
  // (the decomposed Å among them). Spaces and the joined mark are left free, since where the line
  // wraps decides whether they are shaped.
  const letters = [...new Intl.Segmenter().segment(NAME)].filter((g) => g.segment.trim()).length;
  expect(fonts.reduce((n, f) => n + f.glyphs, 0), `every letter in the face: ${JSON.stringify(fonts)}`).toBeGreaterThanOrEqual(letters);
  expect(seen.weightIfPainted, 'the chosen weight, which the variable face draws').toBe('700');
  expect(fonts.filter((f) => !f.custom), 'no glyph of the name from a system face').toEqual([]);
  expect(fonts.every((f) => f.family.startsWith('Archivo')), `the face is Archivo: ${JSON.stringify(fonts)}`).toBe(true);
  expect(new Set(fonts.map((f) => f.family.replace(/\s+(Regular|Bold|Variable).*$/i, ''))).size, `one family: ${JSON.stringify(fonts)}`).toBe(1);
  // A colour alone moves no text: it is applied and answers no refit, so PREVIEW does not settle
  // again for nothing.
  await sendStyle(page, { v: 1, font: { fontId: 'archivo' }, vars: { 'display-weight': '700', accent: '#00a3ff' } });
  await expect.poll(() => page.evaluate(() => (window as unknown as { __refit: boolean[] }).__refit)).toEqual([true, false]);
  expect(await doc.locator('html').evaluate((h) => h.style.getPropertyValue('--accent'))).toBe('#00a3ff');
  // Taken off: an identity puts the design back.
  await page.evaluate(async () => {
    const A = await __noacgImport('/src/control/cueAdjust.ts');
    (window as unknown as { __stage: { apply: (g: string, m: unknown) => void } }).__stage.apply('L3', { t: 'update', data: {}, appearance: A.IDENTITY });
  });
  await expect.poll(() => doc.locator('html').evaluate((h) => h.style.getPropertyValue('--font-heading'))).toBe('');
});

test('the latest request wins: a slow face that loads after a newer choice does nothing', async ({ page }) => {
  // Archivo's file answers late; Inter's at once.
  await page.route('**/fonts/archivo*.woff2', async (route) => {
    await new Promise((r) => setTimeout(r, 1_500));
    await route.continue();
  });
  const doc = await styledStage(page);
  await sendStyle(page, { v: 1, font: { fontId: 'archivo' } });
  await sendStyle(page, { v: 1, font: { fontId: 'inter' } });
  // Long enough for Archivo to have arrived.
  await page.waitForTimeout(2_500);
  expect(await doc.locator('html').evaluate((h) => h.style.getPropertyValue('--font-heading'))).toContain('Inter');
  expect(await page.evaluate(() => (window as unknown as { __restyled: number[] }).__restyled), 'only the newer style refitted').toEqual([2]);
});

test('the hold belongs to the newest style: an older style\'s timer never lets the newer one\'s Update through early', async ({ page }) => {
  // Issue #1755. Archivo never arrives in time, so the older style is let go by its own 400 ms
  // timer, while the newer one (Inter, 1 s late) is waiting behind it. The Update that rides the
  // newer style must stay held until Inter is in or the newer style's OWN 400 ms has passed.
  await page.route('**/fonts/archivo*.woff2', async (route) => {
    await new Promise((r) => setTimeout(r, 5_000));
    await route.continue();
  });
  await page.route('**/fonts/inter*.woff2', async (route) => {
    await new Promise((r) => setTimeout(r, 1_000));
    await route.continue();
  });
  const doc = await styledStage(page);
  await doc.locator('html').evaluate(() => {
    type Seen = { f0: string; at: number; interIn: boolean };
    const w = window as unknown as { update: (d: string) => void; __updates: Seen[]; __newerAt: number | null };
    const own = w.update;
    w.__updates = [];
    w.__newerAt = null;
    const inter = () => [...document.fonts].filter((f) => f.family.includes('Inter'));
    w.update = (d: string) => {
      const faces = inter();
      w.__updates.push({ f0: JSON.parse(d).f0, at: performance.now(), interIn: faces.length > 0 && faces.every((f) => f.status === 'loaded') });
      own(d);
    };
    // When the newer style starts: the moment the document is given Inter.
    new MutationObserver(() => {
      if (w.__newerAt == null && document.documentElement.style.getPropertyValue('--font-heading').includes('Inter')) w.__newerAt = performance.now();
    }).observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
  });
  await sendStyle(page, { v: 1, font: { fontId: 'archivo' } }, [], 'Older');
  await page.waitForTimeout(150);
  await sendStyle(page, { v: 1, font: { fontId: 'inter' } }, [], 'Newer');
  await expect.poll(() => page.evaluate(() => (window as unknown as { __restyled: number[] }).__restyled), { timeout: 10_000 }).toEqual([2]);
  const { updates, newerAt } = await doc.locator('html').evaluate(() => {
    const w = window as unknown as { __updates: { f0: string; at: number; interIn: boolean }[]; __newerAt: number | null };
    return { updates: w.__updates, newerAt: w.__newerAt };
  });
  expect(newerAt, 'the newer style reached the document').not.toBeNull();
  const newer = updates.find((u) => u.f0 === 'Newer');
  expect(newer, `the newer Update ran: ${JSON.stringify(updates)}`).toBeTruthy();
  // Held for its own face or its own 400 ms (a timer is never early; 20 ms for the observer's lag).
  const held = newer!.at - newerAt!;
  expect(newer!.interIn || held >= 380, `the newer Update ran ${Math.round(held)} ms into its own hold, before its face`).toBe(true);
  // Its face came after that hold, so the newest style refits once it is in, with the newer values.
  expect(updates.at(-1)).toMatchObject({ f0: 'Newer', interIn: true });
  expect(await doc.locator('html').evaluate((h) => h.style.getPropertyValue('--font-heading'))).toContain('Inter');
});

test('a refit a colour change overtook is still done: the face it waited for is the one now loading', async ({ page }) => {
  // Archivo's file answers 3 s late. The colour-only style that overtakes the face keeps its
  // declaration, so it must wait for the face already loading, then refit.
  await page.route('**/fonts/archivo*.woff2', async (route) => {
    await new Promise((r) => setTimeout(r, 3_000));
    await route.continue();
  });
  await styledStage(page);
  await sendStyle(page, { v: 1, font: { fontId: 'archivo' } });
  const sent = await page.evaluate(() => performance.now());
  await sendStyle(page, { v: 1, font: { fontId: 'archivo' }, vars: { accent: '#ff7a00' } });
  await expect.poll(() => page.evaluate(() => (window as unknown as { __restyled: number[] }).__restyled), { timeout: 10_000 }).toEqual([2]);
  expect(await page.evaluate(() => (window as unknown as { __refit: boolean[] }).__refit), 'the newer, colour-only style carries the refit the face owed').toEqual([true]);
  const waited = (await page.evaluate(() => (window as unknown as { __restyledAt: number }).__restyledAt)) - sent;
  expect(waited, `the refit waited for the face (${Math.round(waited)} ms after the colour)`).toBeGreaterThan(2_000);
});

test('a design that fits in update() is given its values again when its face arrives after the hold', async ({ page }) => {
  // lt01 fits on update(), not on document.fonts.ready. Archivo answers 3 s late, past the 400 ms
  // the queue holds, so the Update the style rides fits the fallback: the late refit sends the
  // same values again.
  await page.route('**/fonts/archivo*.woff2', async (route) => {
    await new Promise((r) => setTimeout(r, 3_000));
    await route.continue();
  });
  const doc = await styledStage(page);
  await doc.locator('html').evaluate(() => {
    const w = window as unknown as { update: (d: string) => void; __updates: string[] };
    const own = w.update;
    w.__updates = [];
    w.update = (d: string) => { w.__updates.push(d); own(d); };
  });
  await sendStyle(page, { v: 1, font: { fontId: 'archivo' } });
  await expect.poll(() => page.evaluate(() => (window as unknown as { __restyled: number[] }).__restyled), { timeout: 10_000 }).toEqual([1]);
  const updates = await doc.locator('html').evaluate(() => (window as unknown as { __updates: string[] }).__updates);
  expect(updates.length, JSON.stringify(updates)).toBe(2);
  expect(updates[1], 'the same values, once the face is in').toBe(updates[0]);
});

test('the late refit keeps what an accepted event wrote while the face was loading', async ({ page }) => {
  // A Reveal's payload lands in the fields through the template's own noacgApplyPayload after the
  // Update that rode the style, so a refit of the Update's values alone would put the old name back.
  await page.route('**/fonts/archivo*.woff2', async (route) => {
    await new Promise((r) => setTimeout(r, 3_000));
    await route.continue();
  });
  const doc = await styledStage(page);
  await sendStyle(page, { v: 1, font: { fontId: 'archivo' } });
  await expect(doc.locator('#f0')).toHaveText(NAME);
  expect(await doc.locator('html').evaluate(() => {
    const w = window as unknown as { noacgApplyPayload?: (p: Record<string, string>) => void };
    if (typeof w.noacgApplyPayload !== 'function') return false;
    w.noacgApplyPayload({ f0: 'Corrected Name' });
    return true;
  }), 'the design applies event payloads').toBe(true);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __restyled: number[] }).__restyled), { timeout: 10_000 }).toEqual([1]);
  await expect(doc.locator('#f0'), 'the refit replays the field as the event left it').toHaveText('Corrected Name');
});

for (const late of [false, true]) test(`an appearance-only update (a send to on-air graphics) refits with the values on air, never with an empty object (face ${late ? 'after' : 'within'} the hold)`, async ({ page }) => {
  // Phase 3's bulk send carries the look and empty data, so a half-typed name never airs: the
  // document refits with the values it took last, never with the empty object. Late, the face
  // answers past the 400 ms hold, so the empty update runs before the refit does; within it, no
  // update with values follows, so the style refits at once.
  if (late) {
    await page.route('**/fonts/archivo*.woff2', async (route) => {
      await new Promise((r) => setTimeout(r, 1_500));
      await route.continue();
    });
  }
  const doc = await styledStage(page);
  await page.evaluate((name) => {
    (window as unknown as { __stage: { apply: (g: string, m: unknown) => void } }).__stage.apply('L3', { t: 'update', data: { f0: name } });
  }, NAME);
  await expect(doc.locator('#f0')).toHaveText(NAME);
  await doc.locator('html').evaluate(() => {
    const w = window as unknown as { update: (d: string) => void; __updates: string[] };
    const own = w.update;
    w.__updates = [];
    w.update = (d: string) => { w.__updates.push(d); own(d); };
  });
  await page.evaluate(async () => {
    const A = await __noacgImport('/src/control/cueAdjust.ts');
    const St = await __noacgImport('/src/control/cueStyle.ts');
    const style = St.resolveStyle(A.effectiveAdjust({ v: 1, font: { fontId: 'archivo' }, vars: { accent: '#ff7a00' } }, undefined), []);
    (window as unknown as { __stage: { apply: (g: string, m: unknown) => void } }).__stage.apply('L3', { t: 'update', data: {}, appearance: A.appearanceOf(null, style) });
  });
  await expect.poll(() => page.evaluate(() => (window as unknown as { __restyled: number[] }).__restyled), { timeout: 10_000 }).toEqual([1]);
  expect(await doc.locator('html').evaluate((h) => h.style.getPropertyValue('--accent'))).toBe('#ff7a00');
  const updates = await doc.locator('html').evaluate(() => (window as unknown as { __updates: string[] }).__updates);
  expect(updates.filter((u) => u !== '{}'), 'one refit, with the values on air').toEqual([JSON.stringify({ f0: NAME })]);
  await expect(doc.locator('#f0')).toHaveText(NAME);
});

test('a staged design keeps the reserves it calibrated when its face changes', async ({ page }) => {
  // card80's font-ready callback is the staged runtime's one-time calibration: run again it takes
  // every line for a new row and keeps one row of each multi-row reserve. A face change refits
  // through update() against the reserves the design measured instead.
  const doc = await styledStage(page, false, 'card80');
  const rooms = () => doc.locator('html').evaluate(() => [...document.querySelectorAll('[data-stage-room]')].map((el) => el.getAttribute('data-stage-room')));
  const before = await rooms();
  expect(before.length, 'the design calibrated its staged lines').toBeGreaterThan(0);
  await sendStyle(page, { v: 1, font: { fontId: 'archivo' } });
  await expect.poll(() => page.evaluate(() => (window as unknown as { __refit: boolean[] }).__refit)).toEqual([true]);
  expect(await doc.locator('html').evaluate((h) => h.style.getPropertyValue('--font-heading'))).toContain('Archivo');
  expect(await rooms(), 'every reserve as the design calibrated it').toEqual(before);
});

test('an imported face reaches the document by its asset path, and draws the name from its own file', async ({ page }) => {
  const doc = await styledStage(page, true);
  await sendStyle(page, { v: 1, font: { family: 'Brand Import', assetPath: 'fonts/brand-import.woff2' } }, [{ family: 'Brand Import', assetPath: 'fonts/brand-import.woff2' }]);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __restyled: number[] }).__restyled)).toEqual([1]);
  await doc.locator('#f0').evaluate((el) => (el.textContent = 'JAKE MORRISON'));
  expect(await doc.locator('#f0').evaluate((el) => getComputedStyle(el).fontFamily)).toContain('Brand Import');
  const fonts = await platformFonts(page);
  expect(fonts.filter((f) => !f.custom), JSON.stringify(fonts)).toEqual([]);
  // A colour-only Update keeps the loaded face itself: declared again, it would be a new face that
  // draws the fallback until it loads, a flash on air for a large imported file.
  const brandFaces = () => doc.locator('html').evaluate(() => {
    const out: { marked: boolean; status: string }[] = [];
    document.fonts.forEach((f) => { if (f.family.replace(/"/g, '') === 'Brand Import') out.push({ marked: !!(f as unknown as { __kept?: boolean }).__kept, status: f.status }); });
    return out;
  });
  await doc.locator('html').evaluate(() => document.fonts.forEach((f) => { if (f.family.replace(/"/g, '') === 'Brand Import') (f as unknown as { __kept?: boolean }).__kept = true; }));
  await sendStyle(page, { v: 1, font: { family: 'Brand Import', assetPath: 'fonts/brand-import.woff2' }, vars: { accent: '#00a3ff' } }, [{ family: 'Brand Import', assetPath: 'fonts/brand-import.woff2' }]);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __restyled: number[] }).__restyled)).toEqual([1, 2]);
  expect(await brandFaces(), 'the same loaded face, never declared again').toEqual([{ marked: true, status: 'loaded' }]);
});

test('a stage finds an imported face its payload does not hold through its face fallback, so a look turned on later reaches PROGRAM', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto('/app#/home');
  const declared = await page.evaluate(async () => {
    const { createOutputStage } = await __noacgImport('/src/output/stage.ts');
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const A = await __noacgImport('/src/control/cueAdjust.ts');
    const St = await __noacgImport('/src/control/cueStyle.ts');
    const bytes = new Uint8Array(await (await fetch('/fonts/anton.woff2')).arrayBuffer());
    let bin = '';
    for (const b of bytes) bin += String.fromCharCode(b);
    const data = `data:font/woff2;base64,${btoa(bin)}`;
    const t = variantById('lt01')!.create({});
    document.body.innerHTML = '';
    const root = document.createElement('div');
    root.style.cssText = 'position:fixed;left:0;top:0;width:1920px;height:1080px';
    document.body.appendChild(root);
    const RES = { width: 1920, height: 1080, label: '1080p' };
    // The payload ships no font: the face comes from the fallback alone.
    const spec = { key: 'L3', html: t.html, css: t.css, js: t.js, assets: [], resolution: RES, fps: 50, layer: 20 };
    const stage = createOutputStage(root, { v: 1, resolution: RES, graphics: [spec], cues: [] }, {
      fit: () => ({ width: 1920, height: 1080 }),
      faceAsset: (src) => (src === 'fonts/brand-look.woff2' ? data : null),
    });
    const iframe = root.querySelector('iframe[title="L3"]') as HTMLIFrameElement;
    for (let i = 0; i < 100 && iframe.style.visibility !== 'visible'; i++) await new Promise((r) => setTimeout(r, 100));
    const imported = [{ family: 'Brand Look', assetPath: 'fonts/brand-look.woff2' }];
    const style = St.resolveStyle(A.effectiveAdjust(undefined, undefined, { font: { family: 'Brand Look', assetPath: 'fonts/brand-look.woff2' } }), imported);
    stage.apply('L3', { t: 'update', data: {}, appearance: A.appearanceOf(null, style) });
    return null;
  });
  expect(declared).toBeNull();
  const doc = page.frameLocator('iframe[title="L3"]');
  await expect.poll(() => doc.locator('html').evaluate(() => document.getElementById('noacg-appearance-faces')?.textContent ?? '')).toContain('Brand Look');
  expect(await doc.locator('html').evaluate(() => document.getElementById('noacg-appearance-faces')?.textContent ?? '')).toContain('data:font/woff2');
});

/**
 * THE BRAND'S LOGO ON AIR (#4758). It stands in for the design's own picture in its logo slot, as a
 * layer over the values: any other picture, whoever sent it, is the one shown, and the design's own
 * picture coming back brings the logo back.
 */
const PIXEL = {
  own: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
  guest: 'data:image/gif;base64,R0lGODlhAQABAIAAAP8AAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
  brand: 'data:image/gif;base64,R0lGODlhAQABAIAAAAD/AP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
};

test('the brand logo stands in for the design\'s own picture only, and arrives with the publish that brings its file', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto('/app#/home');
  const field = await page.evaluate(async (pixel) => {
    const { createOutputStage } = await __noacgImport('/src/output/stage.ts');
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const { withBrandLogo, brandSlotField } = await __noacgImport('/src/model/packets.ts');
    const t = withBrandLogo(variantById('bug01')!.create({}), { path: 'images/own.gif', data: pixel.own });
    document.body.innerHTML = '';
    const root = document.createElement('div');
    root.style.cssText = 'position:fixed;left:0;top:0;width:1920px;height:1080px';
    document.body.appendChild(root);
    const RES = { width: 1920, height: 1080, label: '1080p' };
    const assets = [{ path: 'images/own.gif', data: pixel.own }, { path: 'images/guest.gif', data: pixel.guest }];
    const spec = { key: 'L3', html: t.html, css: t.css, js: t.js, assets, resolution: RES, fps: 50, layer: 20 };
    const w = window as unknown as Record<string, unknown>;
    const held = (w.__files = new Map<string, string>()) as Map<string, string>;
    w.__stage = createOutputStage(root, { v: 1, resolution: RES, graphics: [spec], cues: [] }, { fit: () => ({ width: 1920, height: 1080 }), faceAsset: (src) => held.get(src) ?? null });
    const iframe = root.querySelector('iframe[title="L3"]') as HTMLIFrameElement;
    for (let i = 0; i < 100 && iframe.style.visibility !== 'visible'; i++) await new Promise((r) => setTimeout(r, 100));
    return brandSlotField(t)!.field;
  }, PIXEL);
  const logo = { v: 1, logo: { field, src: 'images/look/a/mark.gif' } };
  const send = (...msgs: object[]) => page.evaluate((all) => {
    for (const m of all) (window as unknown as { __stage: { apply: (g: string, m: unknown) => void } }).__stage.apply('L3', m);
  }, msgs);
  const doc = page.frameLocator('iframe[title="L3"]');
  const img = doc.locator(`#${field}`);
  const shows = async (what: keyof typeof PIXEL, why: string) => {
    await expect(img, why).toHaveAttribute('src', PIXEL[what]);
    await expect(img, why).toBeVisible();
  };

  // Taken before the publish that carries the file: the design's own, and no empty place.
  await send({ t: 'update', data: { [field]: 'images/own.gif' }, appearance: logo }, { t: 'play' });
  await shows('own', 'the file is not here yet');
  // The publish brings it: the graphic on air is completed, with nothing sent.
  await page.evaluate(([src, data]) => {
    const w = window as unknown as { __files: Map<string, string>; __stage: { restyle: () => void } };
    w.__files.set(src, data);
    w.__stage.restyle();
  }, [logo.logo.src, PIXEL.brand] as const);
  await shows('brand', 'completed by the publish');

  // Another picture from an edit, then an event, is the one shown; the design's own brings it back.
  await send({ t: 'update', data: { [field]: 'images/guest.gif' } });
  await shows('guest', 'an edit');
  await send({ t: 'update', data: { [field]: './images/own.gif' } });
  await shows('brand', 'the design\'s own picture again');
  const event = (value: string) => doc.locator('html').evaluate((_, payload) => (window as unknown as { noacgApplyPayload: (p: Record<string, string>) => void }).noacgApplyPayload(payload), { [field]: value });
  await event('images/guest.gif');
  await shows('guest', 'an event');
  await event('images/own.gif');
  await shows('brand', 'and its way back');
  // An emptied slot is the operator's choice.
  await send({ t: 'update', data: { [field]: '' } });
  await expect(img).toBeHidden();
  // A second Take restates the values as they were given, the logo over them.
  await send({ t: 'update', data: { [field]: 'images/own.gif' }, appearance: logo }, { t: 'play' });
  await shows('brand', 'taken again');
  // A report from before the design was replaced can name a field that is gone, or a text now: neither
  // is written, and the design's own picture is back.
  const caption = doc.locator('#f0');
  await send({ t: 'update', data: { f0: '' } });
  for (const gone of ['f99', 'f0']) {
    await send({ t: 'update', data: {}, appearance: { v: 1, logo: { field: gone, src: logo.logo.src } } });
    await shows('own', gone);
    await expect(caption).toHaveText('');
    await send({ t: 'update', data: {}, appearance: logo });
    await shows('brand', 'and the right one again');
  }
  await send({ t: 'update', data: {}, appearance: { v: 1 } });
  await shows('own', 'off');
});

test('a logo replaced on air stays up until the publish that brings the new one, whatever is pressed before it (#4824)', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto('/app#/home');
  const src = (name: string) => `images/look/${name}/mark.gif`;
  await page.evaluate(async ([pixel, first]) => {
    const { createOutputStage } = await __noacgImport('/src/output/stage.ts');
    document.body.innerHTML = '';
    const root = document.createElement('div');
    root.style.cssText = 'position:fixed;left:0;top:0;width:1920px;height:1080px';
    document.body.appendChild(root);
    const RES = { width: 1920, height: 1080, label: '1080p' };
    const html = `<script>window.SPXGCTemplateDefinition = ${JSON.stringify({ DataFields: [{ field: 'f1', ftype: 'filelist', title: 'Logo', value: '' }] })};</script><div class="lower-third"><img id="f1" class="x-logo"></div>`;
    // Every picture the slot is ever given, so one frame of the empty design is seen too.
    const js = 'window.__drawn = []; window.update = function (d) { var v = JSON.parse(d); if ("f1" in v) { document.getElementById("f1").setAttribute("src", v.f1); window.__drawn.push(v.f1); } };';
    const spec = { key: 'L3', html, css: '#f1 { width: 80px; height: 40px }', js, assets: [{ path: 'images/guest.gif', data: pixel.guest }], resolution: RES, fps: 50, layer: 20 };
    const w = window as unknown as Record<string, unknown>;
    const held = (w.__files = new Map<string, string>([[first, pixel.brand]])) as Map<string, string>;
    w.__stage = createOutputStage(root, { v: 1, resolution: RES, graphics: [spec, { ...spec, key: 'New' }], cues: [] }, { fit: () => ({ width: 1920, height: 1080 }), faceAsset: (path) => held.get(path) ?? null });
    for (const iframe of root.querySelectorAll('iframe')) for (let i = 0; i < 100 && iframe.style.visibility !== 'visible'; i++) await new Promise((r) => setTimeout(r, 100));
  }, [PIXEL, src('a')] as const);
  const look = (name: string, more: object = {}) => ({ v: 1, ...more, logo: { field: 'f1', src: src(name) } });
  const send = (graphic: string, ...msgs: object[]) => page.evaluate(([g, all]) => {
    for (const m of all) (window as unknown as { __stage: { apply: (g: string, m: unknown) => void } }).__stage.apply(g, m);
  }, [graphic, msgs] as const);
  const publish = (name: string, data: string) => page.evaluate(([path, bytes]) => {
    const w = window as unknown as { __files: Map<string, string>; __stage: { restyle: () => void } };
    w.__files.set(path, bytes);
    w.__stage.restyle();
  }, [src(name), data] as const);
  const doc = (graphic: string) => page.frameLocator(`iframe[title="${graphic}"]`);
  const shows = (graphic: string, picture: string, why: string) => expect(doc(graphic).locator('#f1'), why).toHaveAttribute('src', picture);
  const colour = (graphic: string, value: string) => expect.poll(() => doc(graphic).locator('html').evaluate((el) => el.style.getPropertyValue('--accent'))).toBe(value);
  const reported = async () => (JSON.parse((await page.locator('iframe[title="L3"]').getAttribute('data-appearance')) ?? 'null') as { logo?: object } | null)?.logo;
  const NEW = PIXEL.own;

  await send('L3', { t: 'update', data: { f1: '' }, appearance: look('a') }, { t: 'play' });
  await shows('L3', PIXEL.brand, 'on air');
  await doc('L3').locator('html').evaluate(() => ((window as unknown as { __drawn: string[] }).__drawn = []));

  // Sent before its publish, with a colour that says it arrived; replaced again; taken again.
  await send('L3', { t: 'update', data: {}, appearance: look('b', { vars: { accent: '#111111' } }) });
  await colour('L3', '#111111');
  await shows('L3', PIXEL.brand, 'the old logo stays');
  expect(await reported(), 'what a reload is told').toEqual({ field: 'f1', src: src('b'), was: src('a') });
  await send('L3', { t: 'update', data: { f1: '' }, appearance: look('c', { vars: { accent: '#222222' } }) }, { t: 'play' });
  await colour('L3', '#222222');
  await shows('L3', PIXEL.brand, 'two changes and a Take before one publish');
  // Another picture in the slot is still the operator's, and the design's own brings the logo back.
  await send('L3', { t: 'update', data: { f1: 'images/guest.gif' } });
  await shows('L3', PIXEL.guest, 'an edit');
  await send('L3', { t: 'update', data: { f1: '' } });
  await shows('L3', PIXEL.brand, 'and its way back');
  // A publish without this logo changes nothing; the one that brings it completes the graphic.
  await publish('b', PIXEL.guest);
  await shows('L3', PIXEL.brand, 'an earlier choice published');
  await publish('c', NEW);
  await shows('L3', NEW, 'published');
  expect(await doc('L3').locator('html').evaluate(() => (window as unknown as { __drawn: string[] }).__drawn), 'never the empty design').not.toContain('');

  // Published first: Send alone moves it. Turned off after a Send: the publish brings nothing back.
  await publish('d', PIXEL.brand);
  await shows('L3', NEW, 'a publish moves nothing by itself');
  await send('L3', { t: 'update', data: {}, appearance: look('d') });
  await shows('L3', PIXEL.brand, 'sent');
  await send('L3', { t: 'update', data: {}, appearance: look('e') }, { t: 'update', data: {}, appearance: { v: 1 } });
  await shows('L3', '', 'off');
  await publish('e', NEW);
  await shows('L3', '', 'still off');

  // A graphic that never drew a logo has none to keep: the design's own until the publish.
  await send('New', { t: 'update', data: { f1: '' }, appearance: look('f', { vars: { accent: '#333333' } }) }, { t: 'play' });
  await colour('New', '#333333');
  await shows('New', '', 'no logo before');
  await publish('f', PIXEL.brand);
  await shows('New', PIXEL.brand, 'published');
});

for (const link of ['', '&scene=scA']) for (const published of [false, true]) test(`an /output reloaded between a new logo's Send and its publish shows the ${published ? 'new' : 'old'} one ${published ? 'once it is published' : 'until then'}${link ? ' (an OBS scene link)' : ''}`, async ({ page }) => {
  const [src, was] = ['images/look/b/mark.gif', 'images/look/a/mark.gif'];
  const row = production({ Strap: { data: { f1: '' }, state: { groups: { main: 'in' }, appearance: { v: 1, logo: { field: 'f1', src, was } } }, event: 0 } });
  const js = 'window.update = function (d) { var v = JSON.parse(d); if ("f1" in v) document.getElementById("f1").setAttribute("src", v.f1); }; window.noacgMachineState = function () { return { groups: { main: "in" } }; };';
  row.output.graphics = row.output.graphics.map((g) => ({ ...g, html: `<script>window.SPXGCTemplateDefinition = ${JSON.stringify({ DataFields: [{ field: 'f1', ftype: 'filelist', title: 'Logo', value: '' }] })};</script><img id="f1" class="x-logo">`, js, assets: g.key === 'Bug' ? [published ? { path: src, data: PIXEL.brand } : { path: was, data: PIXEL.guest }] : [] })) as never;
  (row.output as { scenes?: unknown }).scenes = [{ id: 'scA', name: 'A', graphics: ['Strap'] }];
  await standInBackend(page, row);
  await page.goto(`/output?production=adjust-probe${link}`);
  await expect(page.frameLocator('iframe[title="Strap"]').locator('#f1')).toHaveAttribute('src', published ? PIXEL.brand : PIXEL.guest, { timeout: 20_000 });
});

for (const link of ['', '&scene=scA']) test(`a reloaded /output shows the logo that was on air, though another graphic carries its file and it was turned off since${link ? ' (an OBS scene link)' : ''}`, async ({ page }) => {
  // Published after Off and before Send: the file still travels, the report still names it.
  const src = 'images/look/a/mark.gif';
  const row = production({ Strap: { data: { f1: '' }, state: { groups: { main: 'in' }, appearance: { v: 1, logo: { field: 'f1', src } } }, event: 0 } });
  const js = 'window.update = function (d) { var v = JSON.parse(d); if ("f1" in v) document.getElementById("f1").setAttribute("src", v.f1); }; window.noacgMachineState = function () { return { groups: { main: "in" } }; };';
  row.output.graphics = row.output.graphics.map((g) => ({ ...g, html: `<script>window.SPXGCTemplateDefinition = ${JSON.stringify({ DataFields: [{ field: 'f1', ftype: 'filelist', title: 'Logo', value: '' }] })};</script><img id="f1" class="x-logo">`, js, assets: g.key === 'Bug' ? [{ path: src, data: PIXEL.brand }] : [] })) as never;
  await standInBackend(page, row);
  const reports: { p_graphic?: string; p_data?: unknown; p_state?: { appearance?: unknown } }[] = [];
  page.on('request', (r) => { if (/\/rpc\/control_output_report(_seq)?$/.test(r.url())) reports.push(r.postDataJSON()); });
  (row.output as { scenes?: unknown }).scenes = [{ id: 'scA', name: 'A', graphics: ['Strap'] }];
  await page.goto(`/output?production=adjust-probe${link}`);
  await expect(page.frameLocator('iframe[title="Strap"]').locator('#f1')).toHaveAttribute('src', PIXEL.brand, { timeout: 20_000 });
  // The logo is never a value: the output reports the cue's own beside the look that draws it.
  const reported = () => reports.filter((r) => r.p_graphic === 'Strap').map((r) => [r.p_data, r.p_state?.appearance]);
  await expect.poll(() => reported().length).toBeGreaterThan(0);
  expect(reported().at(-1)).toEqual([{ f1: '' }, { v: 1, logo: { field: 'f1', src } }]);
});

test('a restored look never draws the logo in a portrait or a sponsor slot of the design that replaced its own', async ({ page }) => {
  const src = 'images/look/a/mark.gif';
  const live = Object.fromEntries(['Strap', 'Bug'].map((key) => [key, { data: { f1: '' }, state: { groups: { main: 'in' }, appearance: { v: 1, vars: { accent: '#00a3ff' }, logo: { field: 'f1', src } } }, event: 0 }]));
  const row = production(live);
  const js = 'window.update = function (d) { var v = JSON.parse(d); if ("f1" in v) document.getElementById("f1").setAttribute("src", v.f1); };';
  const titles: Record<string, string> = { Strap: 'Photo', Bug: 'Sponsor 1' };
  row.output.graphics = row.output.graphics.map((g) => ({ ...g, js, html: `<script>window.SPXGCTemplateDefinition = ${JSON.stringify({ DataFields: [{ field: 'f1', ftype: 'filelist', title: titles[g.key], value: '' }] })};</script><img id="f1" class="x-logo">`, assets: [{ path: src, data: PIXEL.brand }] })) as never;
  await standInBackend(page, row);
  await page.goto('/output?production=adjust-probe');
  for (const key of ['Strap', 'Bug']) {
    const doc = page.frameLocator(`iframe[title="${key}"]`);
    // The rest of the look is in, so the logo was read and passed over.
    await expect.poll(() => doc.locator('html').evaluate((el) => el.style.getPropertyValue('--accent')).catch(() => null), { timeout: 20_000 }).toBe('#00a3ff');
    await expect(doc.locator('#f1')).toHaveAttribute('src', '');
  }
});

test('a graphic is measured with the look\'s logo as with the same logo built in', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto('/app#/home');
  const m = await page.evaluate(async () => {
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const { measureCue } = await __noacgImport('/src/components/home/measureCue.ts');
    const { seedValues } = await __noacgImport('/src/model/shows.ts');
    const { withBrandLogo, brandSlotField } = await __noacgImport('/src/model/packets.ts');
    const wide = `data:image/svg+xml;base64,${btoa('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="100"><rect width="400" height="100" fill="#0f0"/></svg>')}`;
    const plain = variantById('bug04')!.create({});
    const built = withBrandLogo(plain, { path: 'images/mark.svg', data: wide });
    const field = brandSlotField(plain)!.field;
    return {
      none: await measureCue(plain, seedValues(plain.fields)),
      look: await measureCue(plain, seedValues(plain.fields), { id: 'x', vars: null, faces: '', logo: { field, data: wide } }),
      built: await measureCue(built, seedValues(built.fields)),
    };
  });
  expect(m.look).toEqual(m.built);
  expect(m.look, 'the picture takes its own room').not.toEqual(m.none);
});

/** Graphics that can only play, for a measuring frame (#4818): their words, and how they come in. */
const PLAYS: Record<string, { html: string; css?: string; js: string }> = {
  // The words slide for over a second inside a card that is there at once.
  words: {
    html: '<div id="card"><b id="w">TWO MINUTES</b></div>',
    js: "function play() { gsap.timeline().fromTo('#w', { x: -400 }, { x: 0, duration: 1.2, ease: 'none' }, 0.1); }",
  },
  // The same with an endless pulse beside it.
  pulse: {
    html: '<div id="card"><b id="w">TWO MINUTES</b></div><i id="dot"></i>',
    js: "function play() { var t = gsap.timeline(); t.fromTo('#w', { x: -300, autoAlpha: 0 }, { x: 0, autoAlpha: 1, duration: 1.2 }); t.to('#dot', { opacity: 0.4, duration: 0.5, repeat: -1, yoyo: true }, 0); }",
  },
  keyframes: {
    html: '<div id="card"><b id="w">TWO MINUTES</b></div>',
    css: '@keyframes in { from { transform: translateX(-300px); opacity: 0 } } .on #w { animation: in 1.2s linear both }',
    js: "function play() { document.body.className = 'on'; }",
  },
  // A crawl on GSAP's ticker starts outside its window, beside a label that comes in first.
  crawl: {
    html: '<div id="card"><b id="l">NEWS</b><div id="win"><b id="w">WORDS THAT RUN ON AND ON AND ON</b></div></div>',
    css: '#win { position: absolute; left: 200px; top: 0; width: 500px; height: 80px; overflow: hidden } #win b { left: 0; padding-left: 90px }',
    js: "var x = 500; function play() { gsap.fromTo('#card', { y: 90 }, { y: 0, duration: 0.5 }); gsap.ticker.add(function (t, d) { x = Math.max(-1e4, x - 0.12 * d); gsap.set('#w', { x: Math.max(0, x) }); }); }",
  },
  // A full-width word stands first, then a strap.
  goal: {
    html: '<div id="card"><b id="w">TWO MINUTES</b></div><div id="band"><b>GOAL</b></div>',
    css: '#band { position: absolute; left: 0; top: 600px; width: 1920px; height: 300px; background: #c00 }',
    js: "function play() { gsap.timeline().set('#card', { autoAlpha: 0 }).fromTo('#band', { y: 500 }, { y: 0, duration: 0.3 }).to('#band', { autoAlpha: 0, duration: 0.2 }, 1.4).to('#card', { autoAlpha: 1, duration: 0.3 }, 1.5); }",
  },
  // Two phases, neither of them full width.
  twice: {
    html: '<div id="card"><b id="w">TWO MINUTES</b></div><div id="first"><b>GOAL</b></div>',
    css: '#first { position: absolute; left: 700px; top: 200px; width: 500px; height: 100px; background: #c00 }',
    js: "function play() { gsap.timeline().set('#card', { autoAlpha: 0 }).from('#first', { y: 90, duration: 0.3 }).to('#first', { autoAlpha: 0, duration: 0.2 }, 1.4).to('#card', { autoAlpha: 1, duration: 0.3 }, 1.5); }",
  },
  // A second part that waits on a call.
  called: {
    html: '<div id="card"><b id="w">TWO MINUTES</b></div><div id="first"><b>GOAL</b></div>',
    css: '#first { position: absolute; left: 700px; top: 200px; width: 500px; height: 100px; background: #c00 }',
    js: "function play() { gsap.set('#card', { autoAlpha: 0 }); gsap.from('#first', { y: 90, duration: 0.3 }); gsap.delayedCall(1, function () { gsap.to('#first', { autoAlpha: 0, duration: 0.2 }); gsap.to('#card', { autoAlpha: 1, duration: 0.3 }); }); }",
  },
  // Two phases at opposite sides: together they reach both edges, neither does by itself.
  sides: {
    html: '<div id="card"><b id="w">TWO MINUTES</b></div><div id="first"><b>GOAL</b></div>',
    css: '#card { left: 110px; width: 1810px } #first { position: absolute; left: 0; top: 200px; width: 700px; height: 100px; background: #c00 }',
    js: "function play() { gsap.timeline().set('#card', { autoAlpha: 0 }).from('#first', { y: 90, duration: 0.3 }).to('#first', { autoAlpha: 0, duration: 0.2 }, 1.4).to('#card', { autoAlpha: 1, duration: 0.3 }, 1.5); }",
  },
  // A word stands first, then a strap whose lettering is a drawing: no words at the end.
  drawn: {
    html: '<div id="card"></div><div id="first"><b>GOAL</b></div>',
    css: '#first { position: absolute; left: 700px; top: 200px; width: 500px; height: 100px }',
    js: "function play() { gsap.timeline().set('#card', { autoAlpha: 0 }).from('#first', { y: 90, duration: 0.3 }).to('#first', { autoAlpha: 0, duration: 0.2 }, 1.4).to('#card', { autoAlpha: 1, duration: 0.3 }, 1.5); }",
  },
  // A crawl that is an endless CSS animation.
  marquee: {
    html: '<div id="card"><b id="l">NEWS</b><div id="win"><b id="w">WORDS THAT RUN ON AND ON AND ON AND ON AND ON AND ON</b></div></div>',
    css: '#win { position: absolute; left: 200px; top: 0; width: 500px; height: 80px; overflow: hidden } #win b { left: 0; transform: translateX(590px) } @keyframes run { from { transform: translateX(590px) } to { transform: translateX(-610px) } } .on #w { animation: run 10s linear infinite }',
    js: "function play() { document.body.className = 'on'; gsap.fromTo('#card', { y: 90 }, { y: 0, duration: 0.5 }); }",
  },
  // A clock says the real time while its graphic is moved on.
  clock: {
    html: '<div id="card"><b id="w">TWO MINUTES</b></div>',
    js: "var at = Date.now(); function play() { gsap.timeline({ onComplete: function () { if (Math.abs(Date.now() - at) > 1500) document.getElementById('w').textContent = 'LATE'; } }).from('#w', { x: -400, duration: 3 }); }",
  },
  // Full width, with words that never rest.
  bobs: {
    html: '<div id="card"><b id="w">TWO MINUTES</b></div>',
    css: '#card { left: 0; width: 1920px }',
    js: "function play() { gsap.from('#card', { y: 90, duration: 0.3 }); gsap.to('#w', { x: 300, duration: 0.9, repeat: -1, yoyo: true, ease: 'none' }); }",
  },
  // Gone by itself after two seconds.
  clears: {
    html: '<div id="card"><b id="w">TWO MINUTES</b></div>',
    js: "function play() { gsap.timeline().from('#card', { y: 200, duration: 0.6 }).to('#card', { autoAlpha: 0, duration: 0.3 }, 2); }",
  },
  // Moved by a timer: nothing here can move it on, so the readings in real time decide.
  timer: {
    html: '<div id="card"><b id="w">TWO MINUTES</b></div>',
    js: "function play() { var x = -400; var t = setInterval(function () { x = Math.min(0, x + 40); document.getElementById('w').style.transform = 'translateX(' + x + 'px)'; if (!x) clearInterval(t); }, 100); }",
  },
  throws: { html: '<div id="card"><b id="w">TWO MINUTES</b></div>', js: "function play() { gsap.to('#w', { x: 10, duration: 0.5 }); throw new Error('no'); }" },
  empty: { html: '<div id="card" style="visibility:hidden"></div>', js: "function play() { gsap.to('#card', { x: 10, duration: 0.5 }); }" },
};
const PLAYS_CSS = 'body { margin: 0; font: 700 50px/80px Arial } #card { position: absolute; left: 110px; top: 740px; width: 900px; height: 80px; background: #123 } b { position: absolute; left: 30px; white-space: nowrap } #dot { position: absolute; left: 1000px; top: 700px; width: 20px; height: 20px; background: red }';
const STRAP_AT = { x: 140, y: 740 };

/** Measure each of `PLAYS`, as a page does and as an output does. */
const measurePlays = (page: Page, names = Object.keys(PLAYS)) =>
  page.evaluate(async ({ plays, base }) => {
    const { measureCue } = await __noacgImport('/src/components/home/measureCue.ts');
    const { DEFAULT_SETTINGS } = await __noacgImport('/src/model/types.ts');
    const A = await __noacgImport('/src/control/cueAdjust.ts');
    const RES = { width: 1920, height: 1080, label: '1080p' };
    return Object.fromEntries(await Promise.all(plays.map(async ([name, p]) => {
      const template = { name, type: 'blank' as const, resolution: RES, fps: 50, html: p.html, css: `${base}${p.css ?? ''}`, js: `window.update = function () {};\n${p.js}`, fields: [], settings: DEFAULT_SETTINGS, assets: [], layers: [] };
      const output = await measureCue(template, {}, null, A.MEASURE_QUALIFY);
      return [name, { output, page: await measureCue(template, {}), short: name === 'bobs' ? await measureCue(template, {}, null, A.MEASURE_ON_PAGE, 1_500) : null, limit: A.geometryLimit(output, RES) }];
    })));
  }, { plays: Object.entries(PLAYS).filter(([name]) => names.includes(name)), base: PLAYS_CSS }) as Promise<Record<string, { output: Measured; page: Measured; short: Measured; limit: string | null }>>;

test('#4818: a graphic that can only play is measured where its words come to rest', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto('/app#/home');
  const m = await measurePlays(page);
  for (const name of ['words', 'pulse', 'keyframes', 'twice', 'called', 'clears', 'goal', 'sides', 'clock']) {
    expect(m[name].output?.info, name).toMatchObject({ x: STRAP_AT.x });
    expect(m[name].output!.info!.y, name).toBeGreaterThanOrEqual(STRAP_AT.y);
    expect(m[name].output!.info!.w, name).toBeCloseTo(m.words.output!.info!.w, 0);
    expect(m[name].page, `${name}: a page finds the same box`).toEqual(m[name].output);
    expect(m[name].limit, name).toBe(name === 'goal' ? 'spans' : null);
  }
  // The crawl is in its window, up to the far edge, not only the label beside it.
  for (const name of ['crawl', 'marquee']) expect(m[name].output!.info!.x + m[name].output!.info!.w, name).toBeCloseTo(110 + 200 + 500, 0);
  // Nothing to place it by at the end, and never by the word before.
  expect(m.drawn).toMatchObject({ output: { info: null, paint: { x: 110, y: 740 } }, limit: 'no-presets' });
  // Full width all the same, also when the time runs out before its words rest.
  expect(m.bobs).toMatchObject({ output: { info: null }, page: { info: null }, short: { info: null }, limit: 'spans' });
  // A page asks until a timer's words rest; an output gives up sooner, and never takes them on their way.
  expect(m.timer.page?.info?.x).toBe(STRAP_AT.x);
  expect([undefined, STRAP_AT.x]).toContain(m.timer.output?.info?.x);
  expect(m.throws.output?.info?.x).toBe(STRAP_AT.x + 10);
  expect(m.empty).toMatchObject({ output: null, page: null });
});

test('#4818: a page that is not shown (an OBS source) measures the same box', async ({ page }) => {
  await page.addInitScript('window.__startHidden = true;');
  await page.addInitScript(HIDEABLE);
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto('/app#/home');
  const m = await measurePlays(page, ['words', 'keyframes']);
  for (const name of ['words', 'keyframes']) expect(m[name].output?.info, name).toMatchObject({ x: STRAP_AT.x });
});

test('#4818: a Take of a graphic whose words move goes to its cue\'s own place on an output', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto('/app#/home');
  const result = await page.evaluate(async ({ words, base }) => {
    const { createOutputStage } = await __noacgImport('/src/output/stage.ts');
    const A = await __noacgImport('/src/control/cueAdjust.ts');
    const RES = { width: 1920, height: 1080, label: '1080p' };
    document.body.innerHTML = '';
    const root = document.createElement('div');
    root.style.cssText = 'position:fixed;left:0;top:0;width:1920px;height:1080px';
    document.body.appendChild(root);
    const spec = { key: 'Strap', html: words.html, css: base, js: `window.update = function () {};\n${words.js}`, assets: [], resolution: RES, fps: 50, layer: 20 };
    const stage = createOutputStage(root, { v: 1, resolution: RES, graphics: [spec], cues: [] }, { fit: () => ({ width: 1920, height: 1080 }) });
    const iframe = root.querySelector('iframe[title="Strap"]') as HTMLIFrameElement;
    for (let i = 0; i < 100 && iframe.style.visibility !== 'visible'; i++) await new Promise((r) => setTimeout(r, 100));
    const place = A.placeHintOf(A.effectiveAdjust({ v: 1, place: 'tr' }, undefined), RES, RES);
    stage.apply('Strap', { t: 'update', data: {}, appearance: A.IDENTITY, place });
    stage.apply('Strap', { t: 'play' });
    const atOnce = iframe.dataset.appearance ?? null;
    for (let i = 0; i < 60 && !iframe.dataset.appearance; i++) await new Promise((r) => setTimeout(r, 50));
    return { atOnce, frame: iframe.dataset.appearance ? JSON.parse(iframe.dataset.appearance).frame : null };
  }, { words: PLAYS.words, base: PLAYS_CSS });
  expect(result.atOnce).toBeNull();
  // Up from the foot of the picture and across to the right.
  expect(result.frame?.dy).toBeLessThan(-500);
  expect(result.frame?.dx).toBeGreaterThan(800);
});

test('#4818: PREVIEW plays such a graphic and never keeps a box read on the way', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto('/app#/home');
  const id = await page.evaluate(async ({ twice, base }) => {
    const m = await __noacgImport('/src/model/shows.ts');
    const { DEFAULT_SETTINGS } = await __noacgImport('/src/model/types.ts');
    const fields = [{ field: 'f0', ftype: 'textfield' as const, title: 'Name', value: 'x' }];
    const template = { name: 'Two phases', type: 'blank' as const, resolution: { width: 1920, height: 1080, label: '1080p' }, fps: 50, html: `<script>window.SPXGCTemplateDefinition = ${JSON.stringify({ DataFields: fields })};</script>${twice.html}`, css: `${base}${twice.css ?? ''}`, js: `window.update = function () {};\n${twice.js}`, fields, settings: DEFAULT_SETTINGS, assets: [], layers: [] };
    const show = m.createShowNamed('Moving words');
    const { cueId } = m.addGraphicToShow(show.id, template);
    m.setCueAdjust(show.id, cueId!, { place: 'tr' });
    return show.id;
  }, { twice: PLAYS.twice, base: PLAYS_CSS });
  await page.goto(`/app#/production/${encodeURIComponent(id)}`);
  await page.locator('.pd-cue').first().click();
  const frame = page.locator('[data-testid="production-preview"] iframe[title="Cue preview"]');
  const place = async () => JSON.parse((await frame.getAttribute('data-appearance')) ?? '{"frame":null}').frame as { dx: number; dy: number } | null;
  // By the strap it ends as, never by the word that stands first (which would go up by 80 px).
  await expect.poll(async () => (await place())?.dy ?? 0).toBeLessThan(-500);
  await page.waitForTimeout(2_500);
  expect((await place())!.dy).toBeLessThan(-500);
});
