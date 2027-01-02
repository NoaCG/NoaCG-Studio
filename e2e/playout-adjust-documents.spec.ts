// PLACE AND SIZE IN DOCUMENTS THAT ARE THE PAGE (docs/work-specs/playout-adjustments/spec.md,
// phase 1b): the halves Node cannot prove, as rendered frames.
//
// 1. THE SWEEP that decides the transform's host. Every catalog design whose emitted code uses
//    viewport units (or the window's size, or fixed positioning) is rendered twice: in a frame
//    transformed the way the `/output` stage transforms it (control/cueAdjust.ts `frameCss` on the
//    iframe, what output/stage.ts does), and as the page itself with the same appearance applied to
//    its root by the runtime every receiver and bake uses (control/appearanceRuntime.ts). Beside
//    them, designs whose text fits measure their own boxes (qz01, sb14) and the two lower thirds the
//    phase-1 receipt measured (lt01, lt63). The root must paint what the frame paints.
// 2. THE BAKES, one per target (html-overlay, CasparCG, SPX, OGraf and H2R): a production package
//    built with a placed and resized graphic, its baked file rendered alone, against the same
//    target's file built without place and size, in a frame transformed by the stage's own
//    transform: what `/output` does to a document, done to this one. Compared once landed, a
//    pixel matching any pixel within one of it (`differingShifted`): a scaled frame is rasterised
//    a pixel row apart from mount to mount.
// 3. TYPE AND COLOUR IN EVERY TARGET (phase 2): a production package built with a graphic retyped
//    and recoloured, against the same target built from the design re-written in those values in
//    its own `:root` (an independent road: the stylesheet, not the runtime), at the same bound.
//
// Frames are compared after the same time on a paused page clock. A design that paints two different
// frames from one document mounted twice (a marquee, a loop) is compared net of that: the residual
// is what the root paints differently beyond what the frame paints differently from itself.
// The arithmetic is scripts/cue-adjust.test.mjs; the receivers' restore is local-relay.spec.ts and
// hosted-control.spec.ts.
// covers: src/templates/**
// covers: src/control/appearanceRuntime.ts, src/control/exportAppearance.ts, src/control/cueStyle.ts, src/components/home/exportAppearances.ts, src/export/targets/**, src/export/showExport.ts

import { test, expect, type Browser, type Page } from '@playwright/test';
import JSZip from 'jszip';
import { readFileSync } from 'node:fs';
import { decodePng } from '../scripts/png-decode.mjs';
import { differing } from './_ografParity';
import { awaitDurableReady } from './_durable';
import { frameCss, type AppliedAppearance } from '../src/control/cueAdjust';
import { bakeAppearance } from '../src/control/appearanceRuntime';
import { installDoor } from './_door';
import type { SpxTemplate } from '../src/model/types';

// This file serves documents the app does not boot; they need the door too (e2e/_door.ts).
test.beforeEach(({ context }) => installDoor(context));

const ORIGIN = 'http://adjust-docs.local';
const GROUND = [10, 20, 30];
/** The appearance the sweep applies: smaller, so whatever lies beyond the canvas would show, and
 *  moved both ways. */
const SWEEP_LOOK: AppliedAppearance = { v: 1, frame: { dx: -137, dy: -61, s: 0.85, ox: 600, oy: 900 } };
/** Pixels the root may paint differently from the frame beyond the frame's own mount-to-mount
 *  difference (each judged at e2e/_ografParity.ts's channel tolerance): antialiasing along edges drawn under a transform of their own (a skewed badge
 *  at 108 % differs by about 800). The OGraf parity spec's bound (e2e/_ografParity.ts). qz01 with
 *  the rect mapping removed is 2,328 over the frame. The target test holds the same bound on
 *  `differingShifted` (channel tolerance 48, one pixel of shift), where both raster states of a
 *  scaled frame come out under 700. */
const RESIDUAL_BOUND = 1_000;
/** Designs measured beside the viewport-unit ones: two that fit their text to measured boxes, the
 *  hugging strap and the full-width band of the phase-1 receipt. */
const CONTROLS = ['qz01', 'sb14', 'lt01', 'lt63'];

const FONTS = new URL('../public/fonts/', import.meta.url);
const TYPES: Record<string, string> = {
  '.html': 'text/html', '.shtml': 'text/html', '.mjs': 'application/javascript', '.js': 'application/javascript',
  '.css': 'text/css', '.json': 'application/json', '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml',
};

/** An OGraf renderer reduced to one Graphic: the package's module mounted on a page of its own. */
const OGRAF_HOST = `<!doctype html><html><head><meta charset="utf-8">
<style>html, body { margin: 0; overflow: hidden; background: transparent; }</style></head><body>
<script type="module">
import Graphic from './graphic.mjs';
customElements.define('noacg-under-test', Graphic);
const el = document.createElement('noacg-under-test');
document.body.appendChild(el);
const area = /^\\?(\\d+)x(\\d+)$/.exec(location.search);
const renderCharacteristics = area ? { resolution: { width: Number(area[1]), height: Number(area[2]) } } : {};
// A renderer that states its size is also one that centres what its layer holds, and that moves
// the layer after loading it: neither may show.
if (area) el.style.cssText = 'display: flex; justify-content: center; align-items: center';
window.__loaded = el.load({ data: {}, renderType: 'realtime', renderCharacteristics }).then(async (r) => {
  if (area) { el.remove(); document.body.getBoundingClientRect(); document.body.appendChild(el); }
  await el.updateAction({ data: {} });
  return r.statusCode;
});
window.__tree = () => el.shadowRoot.innerHTML;
// Where the probe's rect is, by its box and by its matrix: imported artwork reads one against the other.
window.__probe = () => {
  const rect = el.shadowRoot.querySelector('#probe rect'), box = rect.getBoundingClientRect(), m = rect.getScreenCTM();
  const from = new DOMPoint(20, 10).matrixTransform(m), to = new DOMPoint(70, 70).matrixTransform(m);
  return { box: [box.left, box.top, box.right, box.bottom].map(Math.round), matrix: [from.x, from.y, to.x, to.y].map(Math.round) };
};
window.play = () => el.playAction({});
</script></body></html>`;

/** The same renderer drawing frames one at a time, as a video is made: one settled frame. */
const OGRAF_OFFLINE = `<!doctype html><html><head><meta charset="utf-8">
<style>html, body { margin: 0; overflow: hidden; background: transparent; }</style></head><body>
<script type="module">
import Graphic from './graphic.mjs';
customElements.define('noacg-offline', Graphic);
const el = document.createElement('noacg-offline');
document.body.appendChild(el);
await el.load({ data: {}, renderType: 'non-realtime', renderCharacteristics: {} });
await el.setActionsSchedule({ schedule: [{ timestamp: 0, action: { type: 'playAction', params: {} } }] });
window.__drawn = (await el.goToTime({ timestamp: 4000 })).statusCode;
</script></body></html>`;

/** What the renderer page serves: studio documents by key, package files by path. */
interface Served {
  docs: Map<string, string>;
  files: Map<string, Buffer>;
}

async function openRenderer(browser: Browser, served: Served): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  await installDoor(context);
  const page = await context.newPage();
  await page.route(`${ORIGIN}/**`, (route) => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname).replace(/^\//, '');
    const type = TYPES[/\.[a-z0-9]+$/i.exec(path)?.[0].toLowerCase() ?? ''] ?? 'text/html';
    if (path === '') {
      return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0;overflow:hidden;background:rgb(${GROUND.join(',')})"><div id="stage" style="position:absolute;left:0;top:0;width:1920px;height:1080px;overflow:hidden"></div></body></html>` });
    }
    if (path.startsWith('doc/')) return route.fulfill({ contentType: 'text/html', body: served.docs.get(path.slice(4)) ?? '' });
    if (path.endsWith('/__offline.html')) return route.fulfill({ contentType: 'text/html', body: OGRAF_OFFLINE });
    if (path.endsWith('/__host.html')) return route.fulfill({ contentType: 'text/html', body: OGRAF_HOST });
    const file = served.files.get(path);
    if (file) return route.fulfill({ contentType: type, body: file });
    // A studio document's bundled faces resolve beside it, as they do beside /app.
    const face = /(?:^|\/)fonts\/([^/]+\.woff2)$/.exec(path)?.[1];
    if (face) {
      try {
        return route.fulfill({ contentType: 'font/woff2', body: readFileSync(new URL(face, FONTS)) });
      } catch {
        /* not a bundled face */
      }
    }
    return route.fulfill({ status: 404, body: 'not found' });
  });
  await page.clock.install({ time: new Date('2026-10-26T12:00:00Z') });
  await page.goto(`${ORIGIN}/`);
  await page.clock.pauseAt(new Date('2026-10-26T12:00:10Z'));
  return page;
}

/** How a mount starts: Play called by the harness, or the file's own autoplay (the overlay's). */
type Start = 'play' | 'autoplay';

/**
 * Mount `path` in a 1920×1080 frame at the stage origin, transformed by `look` as the stage
 * transforms a frame (none: the document applies its own), load every face it declares, start it,
 * and take a frame after each of `samples` ms. Answers the frames. A path with a size for its query
 * (`?1280x720`, an OGraf host) gets a frame of that size: a renderer whose page is that big.
 */
async function framesOf(page: Page, path: string, look: AppliedAppearance | null, start: Start, samples: number[]): Promise<Buffer[]> {
  const [width, height] = (path.split('?')[1] ?? '1920x1080').split('x').map(Number);
  const css = frameCss(look);
  const ready = await page.evaluate(async ({ url, transform, origin, width, height }) => {
    const stage = document.getElementById('stage')!;
    stage.innerHTML = '';
    const frame = document.createElement('iframe');
    frame.style.cssText = `position:absolute;left:0;top:0;border:0;width:${width}px;height:${height}px;color-scheme:normal`;
    frame.style.transform = transform;
    frame.style.transformOrigin = origin;
    await new Promise((resolve) => { frame.onload = resolve; frame.src = url; stage.appendChild(frame); });
    const win = frame.contentWindow as Window & { __loaded?: Promise<number> };
    if (win.__loaded && (await win.__loaded) !== 200) return 'the Graphic did not load';
    const doc = frame.contentDocument!;
    await Promise.all(Array.from(doc.fonts, (face) => face.load().catch(() => undefined)));
    await doc.fonts.ready;
    return 'ok';
  }, { url: `${ORIGIN}/${path}`, transform: css.transform, origin: css.origin, width, height });
  expect(ready, path).toBe('ok');
  await page.clock.runFor(200);
  if (start === 'play') {
    await page.evaluate(() => {
      const frame = document.querySelector('#stage iframe') as HTMLIFrameElement;
      void (frame.contentWindow as unknown as { play(): unknown }).play();
    });
  }
  const out: Buffer[] = [];
  let at = 0;
  for (const ms of samples) {
    await page.clock.runFor(ms - at);
    at = ms;
    out.push(await page.screenshot({ clip: { x: 0, y: 0, width: 1920, height: 1080 } }));
  }
  return out;
}

/** Pixels that are not the ground: proof a frame shows something. */
function painted(a: Buffer): number {
  const p = decodePng(a);
  let count = 0;
  for (let i = 0; i < p.samples.length; i += p.channels) {
    if (Math.abs(p.samples[i] - GROUND[0]) + Math.abs(p.samples[i + 1] - GROUND[1]) + Math.abs(p.samples[i + 2] - GROUND[2]) > 30) count += 1;
  }
  return count;
}

/** The root's frames against the frame transform's, net of the frame's own mount-to-mount
 *  difference, per sample. The noise is only ever subtracted, so a design whose raw difference is
 *  within RESIDUAL_BOUND at every sample passes whatever the noise is: the second framed mount
 *  that measures it is taken only when a sample is over the bound (`noise` is null otherwise). */
async function residuals(page: Page, framed: string, rooted: string, look: AppliedAppearance, start: Start, samples: number[]) {
  const ref = await framesOf(page, framed, look, start, samples);
  const root = await framesOf(page, rooted, null, start, samples);
  const raw = samples.map((_, i) => differing(ref[i], root[i]));
  const again = raw.some((d) => d > RESIDUAL_BOUND) ? await framesOf(page, framed, look, start, samples) : null;
  return samples.map((ms, i) => {
    const noise = again ? differing(ref[i], again[i]) : null;
    return { ms, painted: painted(ref[i]), noise, residual: raw[i] - (noise ?? 0) };
  });
}

/** Per colour channel, what the shift-tolerant comparison lets antialiasing differ by. */
const RASTER_TOLERANCE = 48;

/**
 * Pixels of `a` that no pixel of `b` within one pixel matches at RASTER_TOLERANCE, either way round.
 * A frame scaled by a transform is rasterised in one of two states from mount to mount, a pixel row
 * apart (sb14 at 108 %, the framed reference and the baked root alike: 2,298 to 3,541 px apart
 * exactly, 428 this way); re-applying the transform after landing does not settle it. Both states
 * are what `/output` may show. A real misplacement stays far over the bound: 2 px is 6,196 and
 * 3 px is 8,881 on the same frame, the bake removed is 13,299.
 */
function differingShifted(a: Buffer, b: Buffer): number {
  const pa = decodePng(a);
  const pb = decodePng(b);
  const one = (x: typeof pa, y: typeof pa) => {
    const { width: w, height: h, channels: c, samples: xs } = x;
    const ys = y.samples;
    let count = 0;
    for (let row = 0; row < h; row++) {
      for (let col = 0; col < w; col++) {
        const i = (row * w + col) * c;
        let matched = false;
        for (let dy = -1; dy <= 1 && !matched; dy++) {
          const r = row + dy;
          if (r < 0 || r >= h) continue;
          for (let dx = -1; dx <= 1 && !matched; dx++) {
            const q = col + dx;
            if (q < 0 || q >= w) continue;
            const k = (r * w + q) * c;
            matched = Math.abs(xs[i] - ys[k]) <= RASTER_TOLERANCE && Math.abs(xs[i + 1] - ys[k + 1]) <= RASTER_TOLERANCE && Math.abs(xs[i + 2] - ys[k + 2]) <= RASTER_TOLERANCE;
          }
        }
        if (!matched) count += 1;
      }
    }
    return count;
  };
  return Math.max(one(pa, pb), one(pb, pa));
}

/**
 * The landed picture of one mount, drawn afresh. Newer Chromiums (seen on 159 and 161, not on 149)
 * can keep the raster of the entrance's last movement, its text edges up to a pixel row off: 3 of
 * 40 mounts of sb14 here. Hidden for one drawn frame and shown again, all 40 were the same picture.
 */
async function landing(page: Page, path: string, look: AppliedAppearance | null, start: Start): Promise<Buffer> {
  const clip = { x: 0, y: 0, width: 1920, height: 1080 };
  const visibility = (value: string) => page.evaluate((v) => { document.getElementById('stage')!.style.visibility = v; }, value);
  await framesOf(page, path, look, start, [4_000]);
  await visibility('hidden');
  const hidden = painted(await page.screenshot({ clip }));
  await visibility('');
  expect(hidden, `${path}: the stage hides`).toBe(0);
  return page.screenshot({ clip });
}

/** The frame an OGraf package draws for a video, its page's clock run on while it works. */
async function offlineFrame(page: Page, path: string): Promise<Buffer> {
  await page.evaluate((url) => {
    document.getElementById('stage')!.innerHTML = `<iframe src="${url}" style="position:absolute;left:0;top:0;border:0;width:1920px;height:1080px;color-scheme:normal"></iframe>`;
  }, `${ORIGIN}/${path}`);
  const drawn = async () => page.frames().find((f) => decodeURIComponent(f.url()).endsWith(path))?.evaluate(() => (window as unknown as { __drawn?: number }).__drawn);
  await expect.poll(async () => { await page.clock.runFor(100); return drawn(); }, { timeout: 20_000 }).toBe(200);
  return page.screenshot({ clip: { x: 0, y: 0, width: 1920, height: 1080 } });
}

/** Baked files against the same target's file framed by the stage, once landed: one mount of the
 *  framed file, compared with each baked one. */
async function landedAll(page: Page, framed: string, rooted: string[], look: AppliedAppearance | null, start: Start) {
  const ref = await landing(page, framed, look, start);
  const aparts: number[] = [];
  for (const file of rooted) aparts.push(differingShifted(ref, await landing(page, file, null, start)));
  return { painted: painted(ref), aparts };
}

/** A baked file against the same target's file framed by the stage, once landed. */
async function landed(page: Page, framed: string, rooted: string, look: AppliedAppearance | null, start: Start) {
  const { painted: count, aparts } = await landedAll(page, framed, [rooted], look, start);
  return { painted: count, apart: aparts[0] };
}

test('the sweep: every viewport-unit design paints the same with the transform on its root as in a transformed frame', async ({ page, browser }) => {
  test.setTimeout(120_000);
  await page.goto('/app');
  await page.keyboard.press('Escape');
  const swept = await page.evaluate(async ({ controls, look }) => {
    const { CATALOG, variantById } = await __noacgImport('/src/templates/catalog.ts');
    const { composeDocument } = await __noacgImport('/src/preview/composeDocument.ts');
    const units = /\b\d*\.?\d+(?:vw|vh|vmin|vmax|[sld]v[wh])\b|\binner(?:Width|Height)\b|position\s*:\s*fixed/;
    const listed = Object.values(CATALOG).flat().filter((v) => {
      const t = v!.create({} as never);
      return units.test(`${t.html}\n${t.css}\n${t.js}`);
    }).map((v) => v!.id).sort();
    const docs = [...listed, ...controls].map((id) => {
      const html = composeDocument(variantById(id)!.create({} as never));
      const bake = `<script>${look}</script>`;
      return { id, framed: html, rooted: html.replace(/<\/body>(?![\s\S]*<\/body>)/i, `${bake}\n</body>`) };
    });
    return { listed, docs };
  }, { controls: CONTROLS, look: bakeAppearance(SWEEP_LOOK)[0].js });
  // The designs the decision was taken on. A new one joins the sweep by itself; one that leaves
  // means the regex no longer reads the catalog.
  expect(swept.listed).toEqual(expect.arrayContaining(['tk21', 'tr05', 'tr10', 'tr11', 'tr12']));

  const served: Served = { docs: new Map(), files: new Map() };
  for (const d of swept.docs) {
    served.docs.set(`${d.id}-framed`, d.framed);
    served.docs.set(`${d.id}-rooted`, d.rooted);
  }
  const renderer = await openRenderer(browser, served);
  const rows: string[] = [];
  for (const d of swept.docs) {
    const r = await residuals(renderer, `doc/${d.id}-framed`, `doc/${d.id}-rooted`, SWEEP_LOOK, 'play', [400, 1_500, 4_000]);
    rows.push(`${d.id}: ${r.map((s) => `${s.ms}ms painted ${s.painted} noise ${s.noise ?? 'not measured'} residual ${s.residual}`).join(' | ')}`);
    expect(Math.max(...r.map((s) => s.painted)), `${d.id} painted nothing at any sample`).toBeGreaterThan(1_000);
    for (const s of r) expect(s.residual, `${d.id} at ${s.ms} ms:\n${rows.join('\n')}`).toBeLessThanOrEqual(RESIDUAL_BOUND);
  }
  console.log(rows.join('\n'));
  await renderer.context().close();
});

/** The package files of `zip`, by path under `prefix`, the enclosing project folder kept. */
async function filesOf(b64: string, prefix: string, into: Map<string, Buffer>) {
  const zip = await JSZip.loadAsync(b64, { base64: true });
  for (const name of Object.keys(zip.files)) {
    if (!zip.files[name].dir) into.set(`${prefix}/${name}`, await zip.file(name)!.async('nodebuffer'));
  }
}

test('each target bakes the graphic\'s place and size into its files, painting what the stage paints', async ({ page, browser }) => {
  test.setTimeout(120_000);
  await page.goto('/app');
  await page.keyboard.press('Escape');
  // The seed below writes through the model's mutators: the store must have hydrated first.
  await awaitDurableReady(page);
  const TARGETS = ['html-overlay', 'casparcg', 'spx', 'ograf', 'h2r'];
  const built = await page.evaluate(async (targets) => {
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const { createGraphic } = await __noacgImport('/src/model/library.ts');
    const shows = await __noacgImport('/src/model/shows.ts');
    const { buildShowZipFor } = await __noacgImport('/src/export/showExport.ts');
    const { measureExportAppearances } = await __noacgImport('/src/components/home/exportAppearances.ts');
    const show = shows.createShowNamed('Placed Show');
    // lt01 to the other side and 10 % smaller: a preset against its measured box, a size about it.
    // Two designs that hold still once landed: a target is compared on its landed frame, and a
    // design that keeps moving there (qz01's board differs from itself by up to 2,144 px across
    // mounts) cannot be told apart from its bake.
    for (const id of ['lt01', 'sb14']) {
      const tpl = variantById(id)!.create({} as never);
      const { doc } = createGraphic(tpl, { name: tpl.name });
      shows.addGraphicToShow(show.id, tpl, { graphicId: doc!.id });
    }
    const pool = shows.loadShows().find((s) => s.id === show.id)!;
    shows.setGraphicAdjust(show.id, pool.graphics[0].id, { place: 'br', scale: 0.9 });
    // sb14 larger and down, so a fit that read rects through the transform would refit its words.
    shows.setGraphicAdjust(show.id, pool.graphics[1].id, { y: 40, scale: 1.08 });
    const fresh = shows.loadShows().find((s) => s.id === show.id)!;
    const out: Record<string, { baked: string; plain: string; looks: Record<string, unknown> }> = {};
    for (const target of targets) {
      const appearances = await measureExportAppearances(fresh, target);
      const baked = await buildShowZipFor(fresh, target, { appearances });
      const plain = await buildShowZipFor(fresh, target);
      out[target] = { baked: await baked.generateAsync({ type: 'base64' }), plain: await plain.generateAsync({ type: 'base64' }), looks: appearances!.graphics };
    }
    return { out, graphics: fresh.graphics.map((g) => ({ id: g.id, name: g.name })) };
  }, TARGETS);

  const served: Served = { docs: new Map(), files: new Map() };
  for (const target of TARGETS) {
    await filesOf(built.out[target].baked, target, served.files);
    await filesOf(built.out[target].plain, `plain-${target}`, served.files);
  }
  const renderer = await openRenderer(browser, served);
  const paths = [...served.files.keys()];
  const rows: string[] = [];
  for (const target of TARGETS) {
    for (const g of built.graphics) {
      const look = built.out[target].looks[g.id] as AppliedAppearance;
      expect(look.frame, `${target}: ${g.name} has a place and size to bake`).toBeTruthy();
      const slug = g.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
      const file = target === 'ograf'
        ? paths.find((p) => p.startsWith(`${target}/`) && p.endsWith(`/${slug}/graphic.mjs`))?.replace(/graphic\.mjs$/, '__host.html')
        : paths.find((p) => p.startsWith(`${target}/`) && new RegExp(`/${slug}/${slug}\\.html$`).test(p));
      expect(file, `${target}: ${g.name}'s file in ${paths.filter((p) => p.startsWith(`${target}/`)).join(', ')}`).toBeTruthy();
      expect(served.files.get(file!.replace(/__host\.html$/, 'graphic.mjs'))!.toString()).toContain('noacgApplyAppearance(');
      // An OGraf Graphic always carries the runtime, to fit a renderer of another size, so there the
      // bake is the appearance it is given.
      const bake = target === 'ograf' ? /const APPEARANCE = \{/ : /noacgApplyAppearance/;
      expect(served.files.get(file!.replace(/__host\.html$/, 'graphic.mjs'))!.toString()).toMatch(bake);
      expect(served.files.get(`plain-${file!}`.replace(/__host\.html$/, 'graphic.mjs'))!.toString()).not.toMatch(bake);
      // Landed only: mid-entrance, two mounts of one file differ by when each started on the clock
      // (0 to 6,234 px across CI runs), which says nothing about the transform.
      const r = await landed(renderer, `plain-${file!}`, file!, look, target === 'html-overlay' ? 'autoplay' : 'play');
      rows.push(`${target} ${g.name}: painted ${r.painted} apart ${r.apart}`);
      expect(r.painted, `${target} ${g.name} shows something`).toBeGreaterThan(1_000);
      expect(r.apart, `${target} ${g.name}:\n${rows.join('\n')}`).toBeLessThanOrEqual(RESIDUAL_BOUND);
    }
  }
  console.log(rows.join('\n'));
  await renderer.context().close();
});

// An OGraf renderer states the size it renders at (`renderCharacteristics.resolution`). One that is
// not the design's own shows the design whole, scaled evenly and centred, as the stage would show it
// through a frame of that size; the design's own size, or none, changes nothing at all.
test('an OGraf package fits the size its renderer states, and at its own size is the package it was', async ({ page, browser }) => {
  test.setTimeout(120_000);
  await page.goto('/app');
  await page.keyboard.press('Escape');
  // A lower third, two whose text fits measure their boxes, and one sized in viewport units.
  const IDS = ['lt01', 'qz01', 'sb14', 'tk21'];
  const PLACED: AppliedAppearance = { v: 1, frame: { dx: -137, dy: -61, s: 0.85, ox: 600, oy: 900 } };
  const built = await page.evaluate(async ({ ids, look }) => {
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const { ografTarget } = await __noacgImport('/src/export/targets/ograf.ts');
    const out: Record<string, string> = {};
    for (const id of ids) {
      const template = variantById(id)!.create({} as never);
      // Viewport units in a sheet and in the markup, and text that only looks like one.
      if (id === 'lt01') {
        template.css += '\n.w-10vw { margin: -10vw calc(1px + 50vh); inline-size: 10vi; background: url(images/50vw.png); content: "up 50vh" }\n.w\\:50vw { color: red }';
        const marked = '<i style="width: 10vw"></i><svg id="probe" style="position: absolute; left: 30px; top: 40px; opacity: 0" width="200" height="100"><rect x="20" y="10" width="50" height="60"/></svg>';
        template.html = template.html.includes('</body>') ? template.html.replace('</body>', `${marked}</body>`) : template.html + marked;
      }
      for (const appearance of [undefined, look]) {
        const zip = await ografTarget.build(template, { appearance } as never);
        out[`${id}${appearance ? '-placed' : ''}`] = await zip.generateAsync({ type: 'base64' });
      }
    }
    return out;
  }, { ids: IDS, look: PLACED });
  const served: Served = { docs: new Map(), files: new Map() };
  for (const [name, zip] of Object.entries(built)) await filesOf(zip, name, served.files);
  const hostOf = (name: string) => [...served.files.keys()].find((p) => p.startsWith(`${name}/`) && p.endsWith('graphic.mjs'))!.replace(/graphic\.mjs$/, '__host.html');
  const renderer = await openRenderer(browser, served);
  const tree = () => renderer.evaluate(() => (document.querySelector('#stage iframe') as HTMLIFrameElement & { contentWindow: { __tree(): string } }).contentWindow.__tree());
  /** What the stage's own frame does to show a 1920x1080 page in an area `w` by `h`. */
  const fit = (w: number, h: number): AppliedAppearance => {
    const s = Math.min(w / 1920, h / 1080);
    return { v: 1, frame: { dx: (w - 1920 * s) / 2, dy: (h - 1080 * s) / 2, s, ox: 0, oy: 0 } };
  };
  const rows: string[] = [];
  for (const id of IDS) {
    for (const name of [id, `${id}-placed`]) {
      const host = hostOf(name);
      await framesOf(renderer, host, null, 'play', [4_000]);
      const unstated = await tree();
      await framesOf(renderer, `${host}?1920x1080`, null, 'play', [4_000]);
      expect(await tree(), `${name} told its own size`).toBe(unstated);
      // Smaller, and of another shape: 1280x720, and a 4:3 page the picture is centred on.
      for (const [w, h] of [[1280, 720], [1440, 1080]]) {
        const r = await landed(renderer, host, `${host}?${w}x${h}`, fit(w, h), 'play');
        rows.push(`${name} ${w}x${h}: painted ${r.painted} apart ${r.apart}`);
      }
    }
  }
  await framesOf(renderer, `${hostOf('lt01')}?1280x720`, null, 'play', [4_000]);
  const fitted = await tree();
  const probe = await renderer.evaluate(() => (document.querySelector('#stage iframe') as HTMLIFrameElement & { contentWindow: { __probe(): { box: number[]; matrix: number[] } } }).contentWindow.__probe());
  expect(probe, 'a box and a matrix both answer in the design\'s own pixels').toEqual({ box: [50, 50, 100, 110], matrix: [50, 50, 100, 110] });
  expect(fitted).toContain('margin: -192px calc(1px + 540px); inline-size: 192px;');
  expect(fitted).toMatch(/url\("?[^)]*50vw\.png"?\); content: "up 50vh"/);
  expect(fitted).toMatch(/\.w-10vw[^{]*\{/);
  expect(fitted).toContain('.w\\:50vw');
  expect(fitted).toContain('<i style="width: 192px"></i>');
  const frame = /<div style="(width: 1920px; height: 1080px; position: absolute;[^"]*)"/.exec(fitted)?.[1];
  expect(frame).toContain('scale(0.666667)');
  expect(frame, 'a clip on the frame cuts a frosted panel off from the picture behind it').not.toContain('clip-path');
  console.log(rows.join('\n'));
  for (const row of rows) {
    const [, count, apart] = /painted (\d+) apart (\d+)/.exec(row)!.map(Number);
    expect(count, row).toBeGreaterThan(1_000);
    expect(apart, row).toBeLessThanOrEqual(RESIDUAL_BOUND);
  }
  await renderer.context().close();
});

test('an export measures a placed graphic in the face its fold sets, so a narrower face lands on its own corner', async ({ page }) => {
  await page.goto('/app');
  await page.keyboard.press('Escape');
  await awaitDurableReady(page);
  const frames = await page.evaluate(async () => {
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const { createGraphic } = await __noacgImport('/src/model/library.ts');
    const shows = await __noacgImport('/src/model/shows.ts');
    const { measureExportAppearances } = await __noacgImport('/src/components/home/exportAppearances.ts');
    const frameFor = async (adjust: unknown) => {
      const show = shows.createShowNamed('Placed Show');
      const tpl = variantById('lt01')!.create({} as never);
      const { doc } = createGraphic(tpl, { name: tpl.name });
      shows.addGraphicToShow(show.id, tpl, { graphicId: doc!.id });
      const g = shows.loadShows().find((x) => x.id === show.id)!.graphics[0];
      shows.setGraphicAdjust(show.id, g.id, adjust as never);
      const appearances = await measureExportAppearances(shows.loadShows().find((x) => x.id === show.id)!, 'html-overlay');
      return (appearances!.graphics[g.id] as { frame?: { dx: number } }).frame ?? null;
    };
    return { designed: await frameFor({ v: 1, place: 'br' }), bebas: await frameFor({ v: 1, place: 'br', font: { fontId: 'bebas-neue' } }) };
  });
  expect(frames.designed, 'the placed graphic has a frame').toBeTruthy();
  expect(frames.bebas, 'and so does the retyped one').toBeTruthy();
  // Bebas Neue is condensed: its box is narrower, so the same corner is a longer way right.
  expect(frames.bebas!.dx, JSON.stringify(frames)).toBeGreaterThan(frames.designed!.dx + 5);
});

test('each target bakes the graphic\'s type and colour, painting what the design restyled in its own stylesheet paints', async ({ page, browser }) => {
  test.setTimeout(120_000);
  await page.goto('/app');
  await page.keyboard.press('Escape');
  await awaitDurableReady(page);
  const TARGETS = ['html-overlay', 'casparcg', 'spx', 'ograf', 'h2r'];
  const STYLE = {
    lt01: { font: { fontId: 'archivo' }, vars: { accent: '#ff7a00', 'display-weight': '700' } },
    // A sport board on Oswald: its numbers are set in Saira, the face's paired sibling, which ships too.
    sb14: { font: { fontId: 'oswald' }, vars: { accent: '#22cc66' } },
  } as const;
  // An imported drawing, saved by an earlier build: its card, and everything white in it, texts and shapes.
  const DRAWING = JSON.parse(readFileSync(new URL('../scripts/fixtures/pre-tl2/countdown.json', import.meta.url), 'utf8')) as SpxTemplate;
  // And a shape behind a mask whose white is written as a word, so the redrawn one keeps it: what a mask shows never follows a color.
  DRAWING.html = DRAWING.html.replace(/<\/svg>(?![\s\S]*<\/svg>)/, () => '<mask id="hole"><rect x="40" y="40" width="300" height="200" fill="white"/></mask><rect width="500" height="500" fill="#FFFFFF" mask="url(#hole)"/></svg>');
  expect(DRAWING.html).toContain('id="hole"');
  const REPAINTED = { '#0E1116': '#0b6b3a', '#FFFFFF': '#ffe08a' };
  const PAINTS = { 'paint-gehhhm': '#0b6b3a', 'paint-ffffff': '#ffe08a', 'ink-ffffff': '#ffe08a' };
  const built = await page.evaluate(async ({ targets, style, drawing, repainted, paints }) => {
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const { createGraphic } = await __noacgImport('/src/model/library.ts');
    const shows = await __noacgImport('/src/model/shows.ts');
    const { buildShowZipFor } = await __noacgImport('/src/export/showExport.ts');
    const { measureExportAppearances } = await __noacgImport('/src/components/home/exportAppearances.ts');
    const A = await __noacgImport('/src/control/cueAdjust.ts');
    const St = await __noacgImport('/src/control/cueStyle.ts');
    const styled = shows.createShowNamed('Styled Show');
    const rewritten = shows.createShowNamed('Rewritten Show');
    for (const id of ['lt01', 'sb14'] as const) {
      const tpl = variantById(id)!.create({} as never);
      const { doc } = createGraphic(tpl, { name: tpl.name });
      shows.addGraphicToShow(styled.id, tpl, { graphicId: doc!.id });
      // The same design with the values in its own stylesheet: a later :root rule wins, and the
      // faces it names are declared beside it.
      const s = St.resolveStyle(A.effectiveAdjust({ v: 1, ...style[id] }, undefined), [])!;
      const vars = Object.entries(s.vars ?? {}).map(([k, v]) => `  --${k}: ${v};`).join('\n');
      const restyled = St.withAppearanceFaces({ ...tpl, name: `${tpl.name}`, css: `${tpl.css}\n:root {\n${vars}\n}\n` }, s.fonts ?? [], []);
      const made = createGraphic(restyled, { name: `${tpl.name} restyled` });
      shows.addGraphicToShow(rewritten.id, { ...restyled, name: tpl.name }, { graphicId: made.doc!.id });
    }
    shows.addGraphicToShow(styled.id, drawing, { graphicId: createGraphic(drawing, { name: drawing.name }).doc!.id });
    const swap = (text: string) => Object.entries(repainted).reduce((out, [was, now]) => out.replace(new RegExp(was, 'gi'), now), text);
    const redrawn = { ...drawing, html: swap(drawing.html), css: swap(drawing.css) };
    shows.addGraphicToShow(rewritten.id, redrawn, { graphicId: createGraphic(redrawn, { name: `${drawing.name} restyled` }).doc!.id });
    const pool = shows.loadShows().find((x) => x.id === styled.id)!;
    shows.setGraphicAdjust(styled.id, pool.graphics[0].id, style.lt01 as never);
    shows.setGraphicAdjust(styled.id, pool.graphics[1].id, style.sb14 as never);
    shows.setGraphicAdjust(styled.id, pool.graphics[2].id, { v: 1, vars: paints } as never);
    const fresh = shows.loadShows().find((x) => x.id === styled.id)!;
    const reference = shows.loadShows().find((x) => x.id === rewritten.id)!;
    const out: Record<string, { baked: string; restyled: string; plain: string; looks: Record<string, unknown> }> = {};
    for (const target of targets) {
      const appearances = await measureExportAppearances(fresh, target);
      out[target] = {
        baked: await (await buildShowZipFor(fresh, target, { appearances })).generateAsync({ type: 'base64' }),
        restyled: await (await buildShowZipFor(reference, target)).generateAsync({ type: 'base64' }),
        plain: await (await buildShowZipFor(fresh, target)).generateAsync({ type: 'base64' }),
        looks: appearances!.graphics,
      };
    }
    return { out, graphics: fresh.graphics.map((g) => ({ id: g.id, name: g.name })) };
  }, { targets: TARGETS, style: STYLE, drawing: DRAWING, repainted: REPAINTED, paints: PAINTS });

  const served: Served = { docs: new Map(), files: new Map() };
  for (const target of TARGETS) {
    await filesOf(built.out[target].baked, target, served.files);
    await filesOf(built.out[target].restyled, `restyled-${target}`, served.files);
    await filesOf(built.out[target].plain, `plain-${target}`, served.files);
  }
  // THE FONT CLOSURE, read off each package itself rather than off a render: the renderer below
  // serves any bundled face beside a file, which would hide a package that forgot to ship one.
  // lt01 is drawn in Inter, so Archivo is in a package only because its appearance names it:
  // as its own file beside the graphic (a folder package) or inlined into it (a single file),
  // read in lt01's own folder (a controller page carries the app's faces for itself).
  const lt01 = built.graphics[0].name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  const carries = (prefix: string, family: string, file: string) =>
    [...served.files.entries()].some(([path, bytes]) =>
      path.startsWith(`${prefix}/`) && path.includes(`/${lt01}/`) &&
      (path.endsWith(`/fonts/${file}`) ||
        (/\.(html|mjs|js|css)$/.test(path) && new RegExp(`@font-face\\s*\\{[^}]*font-family:\\s*"${family}"[^}]*url\\("?data:`).test(bytes.toString('utf8')))));
  for (const target of TARGETS) {
    expect(carries(target, 'Archivo', 'archivo.woff2'), `${target}: the baked package ships the face its appearance names`).toBe(true);
    expect(carries(`plain-${target}`, 'Archivo', 'archivo.woff2'), `${target}: and the unstyled one does not, so the check can see it`).toBe(false);
  }
  const renderer = await openRenderer(browser, served);
  const paths = [...served.files.keys()];
  const rows: string[] = [];
  for (const target of TARGETS) {
    for (const g of built.graphics) {
      const look = built.out[target].looks[g.id] as AppliedAppearance;
      expect(look.vars, `${target}: ${g.name} has a style to bake`).toBeTruthy();
      expect(look.frame).toBeUndefined();
      const slug = g.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
      // Each package is folded under its own production's name: find the graphic's file in each.
      const fileIn = (prefix: string) => {
        const file = target === 'ograf'
          ? paths.find((p) => p.startsWith(`${prefix}/`) && p.endsWith(`/${slug}/graphic.mjs`))?.replace(/graphic\.mjs$/, '__host.html')
          : paths.find((p) => p.startsWith(`${prefix}/`) && new RegExp(`/${slug}/${slug}\\.html$`).test(p));
        expect(file, `${prefix}: ${g.name}'s file`).toBeTruthy();
        return file!;
      };
      const [baked, restyled, plain] = [fileIn(target), fileIn(`restyled-${target}`), fileIn(`plain-${target}`)];
      const start = target === 'html-overlay' ? 'autoplay' : 'play';
      // One landed frame of the restyled file, against the baked one and, so the comparison can be
      // seen to see the style at all, against the unstyled one.
      const both = await landedAll(renderer, restyled, [baked, plain], null, start);
      const r = { painted: both.painted, apart: both.aparts[0] };
      const unstyled = { apart: both.aparts[1] };
      rows.push(`${target} ${g.name}: painted ${r.painted} apart ${r.apart} (unstyled ${unstyled.apart})`);
      expect(r.painted, `${target} ${g.name} shows something`).toBeGreaterThan(1_000);
      expect(unstyled.apart, `${target} ${g.name}: the style shows`).toBeGreaterThan(RESIDUAL_BOUND);
      expect(r.apart, `${target} ${g.name}:\n${rows.join('\n')}`).toBeLessThanOrEqual(RESIDUAL_BOUND);
      if (target !== 'ograf') continue;
      // And in the frames it draws one at a time for a video (#5461).
      const offline = (file: string) => offlineFrame(renderer, file.replace('__host.html', '__offline.html'));
      const [own, wanted, without] = [await offline(baked), await offline(restyled), await offline(plain)];
      expect(differingShifted(without, wanted), `${g.name}, frame by frame: the style shows`).toBeGreaterThan(RESIDUAL_BOUND);
      expect(differingShifted(own, wanted), `${g.name}, frame by frame`).toBeLessThanOrEqual(RESIDUAL_BOUND);
    }
  }
  console.log(rows.join('\n'));
  await renderer.context().close();
});

test('each target ships the look\'s logo as the design\'s own picture', async ({ page }) => {
  await page.goto('/app');
  await page.keyboard.press('Escape');
  await awaitDurableReady(page);
  const TARGETS = ['html-overlay', 'casparcg', 'spx', 'ograf', 'h2r', 'liveos'];
  const LOGO = 'R0lGODlhAQABAIAAAAD/AP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  const built = await page.evaluate(async ({ targets, data }) => {
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const shows = await __noacgImport('/src/model/shows.ts');
    const { buildShowZipFor } = await __noacgImport('/src/export/showExport.ts');
    const { measureExportAppearances } = await __noacgImport('/src/components/home/exportAppearances.ts');
    const show = shows.createShowNamed('Logo Show');
    shows.addGraphicToShow(show.id, variantById('bug01')!.create({} as never));
    const look = { styleTag: 'clean', palette: { id: 'custom', name: 'Custom', styleTags: [], accent: '#00a3ff', text: '#ffffff', textDim: '#cccccc', panel: '#101820' }, fontId: 'oswald', customFont: null, logo: { path: 'images/mark.gif', data } };
    shows.setShowLookApplied(show.id, true, look as never);
    const read = () => shows.loadShows().find((x) => x.id === show.id)!;
    const zips = async () => Object.fromEntries(await Promise.all(targets.map(async (t) => [t, await (await buildShowZipFor(read(), t, { appearances: await measureExportAppearances(read(), t) })).generateAsync({ type: 'base64' })] as const)));
    const on = await zips();
    shows.setShowLookLogo(show.id, false);
    return { on, off: await zips() };
  }, { targets: TARGETS, data: `data:image/gif;base64,${LOGO}` });
  for (const target of TARGETS) {
    const holds = async (b64: string) => {
      const files = new Map<string, Buffer>();
      await filesOf(b64, target, files);
      // As a file of its own, or inlined into a single-file graphic.
      const drawn = [...files].filter(([path, bytes]) => /\.gif$/.test(path) || (/\.(html|mjs|js)$/.test(path) && bytes.includes(LOGO)));
      const named = [...files].filter(([path, bytes]) => /\.(html|mjs|js|json)$/.test(path) && /mark\.gif|R0lGODlhAQABAIAAAAD\/AP/.test(bytes.toString('utf8')));
      return [drawn.length > 0, named.length > 0];
    };
    expect(await holds(built.on[target]), target).toEqual([true, true]);
    expect(await holds(built.off[target]), `${target}, the logo off`).toEqual([false, false]);
  }
});
