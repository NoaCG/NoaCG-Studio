// This spec iterates the CATALOG, so a design added anywhere under src/templates/ must select it.
// Until 2026-08-08 it was reachable from no template path and ten designs landed with every
// branch gate green; e2e-affected.test.mjs now pins that every catalog importer covers src/templates/.
// covers: src/templates/**

import { test, expect, type Page } from '@playwright/test';

const FRAME_IDS = ['fr05', 'fr06', 'fr07', 'fr08', 'fr09', 'fr10', 'fr11', 'fr12', 'fr13', 'fr14'];
const TRANSITION_IDS = ['tr05', 'tr06', 'tr07', 'tr08', 'tr09', 'tr10'];

test.beforeEach(async ({ page }) => {
  await page.goto('/app');
  await page.keyboard.press('Escape');
  await expect(page.locator('.topbar')).toBeVisible();
});

test('every holding and ending scene paints an opaque full-frame background with idle motion', async ({ page }) => {
  const report = await page.evaluate(async () => {
    const [{ CATALOG }, { composeDocument }, { parseAnimData }, { validateTemplate }] = await Promise.all([
      __noacgImport('/src/templates/catalog.ts'),
      __noacgImport('/src/preview/composeDocument.ts'),
      __noacgImport('/src/blocks/animData.ts'),
      __noacgImport('/src/validation/validateTemplate.ts'),
    ]);
    const out: Array<Record<string, unknown>> = [];
    for (const category of ['starting-soon', 'end-credits'] as const) {
      for (const variant of CATALOG[category] ?? []) {
        const template = variant.create({});
        const frame = document.createElement('iframe');
        frame.style.cssText = `position:fixed;left:-10000px;top:0;width:${template.resolution.width}px;` +
          `height:${template.resolution.height}px;border:0;`;
        await new Promise<void>((resolve, reject) => {
          frame.onload = () => resolve();
          frame.onerror = () => reject(new Error(`failed to load ${variant.id}`));
          frame.srcdoc = composeDocument(template);
          document.body.appendChild(frame);
        });
        const doc = frame.contentDocument!;
        const root = doc.querySelector(category === 'starting-soon' ? '.starting-soon' : '.credits')!;
        const background = doc.querySelector(
          category === 'starting-soon' ? '.starting-soon-background' : '.credits-background',
        )!;
        const ambientSelector = category === 'starting-soon' ? '.starting-soon-ambient' : '.credits-ambient';
        const rootRect = root.getBoundingClientRect();
        const bgRect = background.getBoundingClientRect();
        const bgColor = getComputedStyle(background).backgroundColor;
        const data = parseAnimData(template.js);
        const loopSelectors = (data?.steps ?? []).flatMap((step) => Object.keys(step.loops ?? {}));
        const validation = validateTemplate(template);
        out.push({
          id: variant.id,
          errors: validation.errors.map((issue) => issue.message),
          fullRoot: Math.abs(rootRect.width - template.resolution.width) < 0.5 &&
            Math.abs(rootRect.height - template.resolution.height) < 0.5,
          fullBackground: Math.abs(bgRect.width - template.resolution.width) < 0.5 &&
            Math.abs(bgRect.height - template.resolution.height) < 0.5,
          opaque: bgColor !== 'rgba(0, 0, 0, 0)',
          ambientLoop: loopSelectors.includes(ambientSelector),
        });
        frame.remove();
      }
    }
    return out;
  });

  expect(report.length).toBeGreaterThan(20);
  expect(report.filter((item) =>
    (item.errors as string[]).length || !item.fullRoot || !item.fullBackground || !item.opaque || !item.ambientLoop,
  )).toEqual([]);
});

test('a layer drawn at an angle stands at that angle once its entrance has landed (#4209)', async ({ page }) => {
  const report = await page.evaluate(async () => {
    const [{ CATALOG }, { composeDocument }, { parseAnimData }] = await Promise.all([
      __noacgImport('/src/templates/catalog.ts'),
      __noacgImport('/src/preview/composeDocument.ts'),
      __noacgImport('/src/blocks/animData.ts'),
    ]);
    const turned: string[] = [];
    const moved: string[] = [];
    for (const variant of Object.values(CATALOG).flat()) {
      const template = variant!.create({});
      const layers = (parseAnimData(template.js)?.steps ?? []).flatMap((step) =>
        Object.entries(step.layers).filter(([, tracks]) => tracks.rotation).map(([selector]) => selector));
      if (!layers.length) continue;
      const frame = document.createElement('iframe');
      frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:1920px;height:1080px;border:0;';
      await new Promise<void>((resolve) => {
        frame.onload = () => resolve();
        frame.srcdoc = composeDocument(template);
        document.body.appendChild(frame);
      });
      const win = frame.contentWindow as Window & { play(): void; noacgLiveTimeline: { progress(at: number): void } };
      const angles = () => layers.flatMap((selector) => [...win.document.querySelectorAll(selector)].map((el) => {
        const m = new DOMMatrix(getComputedStyle(el).transform);
        return `${selector} ${(Math.atan2(m.b, m.a) * 180 / Math.PI).toFixed(1)}`;
      })).join(', ');
      const drawn = angles();
      win.play();
      win.noacgLiveTimeline.progress(1);
      const landed = angles();
      turned.push(variant!.id);
      if (landed !== drawn) moved.push(`${variant!.id}: drawn ${drawn}, landed ${landed}`);
      frame.remove();
    }
    return { turned, moved };
  });

  expect(report.turned, 'the speech bubble is one of them').toContain('fr16');
  expect(report.moved).toEqual([]);
});

test('structural frames keep exact transparent source holes, safe labels, and portrait geometry', async ({ page }) => {
  const report = await page.evaluate(async (ids) => {
    const [{ variantById }, { composeDocument }, { validateTemplate }] = await Promise.all([
      __noacgImport('/src/templates/catalog.ts'),
      __noacgImport('/src/preview/composeDocument.ts'),
      __noacgImport('/src/validation/validateTemplate.ts'),
    ]);
    const out: Array<Record<string, unknown>> = [];
    for (const id of ids) {
      const resolution = id === 'fr14'
        ? { width: 1080, height: 1920 }
        : { width: 1920, height: 1080 };
      const template = variantById(id)!.create({ resolution });
      const frame = document.createElement('iframe');
      frame.style.cssText = `position:fixed;left:-10000px;top:0;width:${resolution.width}px;` +
        `height:${resolution.height}px;border:0;`;
      await new Promise<void>((resolve, reject) => {
        frame.onload = () => resolve();
        frame.onerror = () => reject(new Error(`failed to load ${id}`));
        frame.srcdoc = composeDocument(template);
        document.body.appendChild(frame);
      });
      const doc = frame.contentDocument!;
      const rootRect = doc.querySelector('.frame')!.getBoundingClientRect();
      const windows = [...doc.querySelectorAll<HTMLElement>('.frame-window')];
      const plates = [...doc.querySelectorAll<HTMLElement>('.frame-plate')];
      const windowRects = windows.map((element) => element.getBoundingClientRect());
      const platesInside = plates.every((element) => {
        const r = element.getBoundingClientRect();
        return r.left >= -0.5 && r.top >= -0.5 &&
          r.right <= resolution.width + 0.5 && r.bottom <= resolution.height + 0.5;
      });
      const platesPositioned = plates.every((element) => {
        const style = getComputedStyle(element);
        const r = element.getBoundingClientRect();
        return style.position === 'absolute' && r.left > resolution.width * 0.025 &&
          r.top > resolution.height * 0.15;
      });
      const overlap = windowRects.some((a, index) => windowRects.slice(index + 1).some((b) =>
        Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 &&
        Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5,
      ));
      const validation = validateTemplate(template);
      out.push({
        id,
        errors: validation.errors.map((issue) => issue.message),
        fullRoot: Math.abs(rootRect.width - resolution.width) < 0.5 &&
          Math.abs(rootRect.height - resolution.height) < 0.5,
        windows: windows.length,
        transparent: windows.every((element) => getComputedStyle(element).backgroundColor === 'rgba(0, 0, 0, 0)'),
        pathHoles: (doc.querySelector('.frame-matte-fill')?.getAttribute('d')?.match(/M/g) ?? []).length - 1,
        overlap,
        platesInside,
        platesPositioned,
        verticalRatio: id === 'fr14' ? windowRects[0].width / windowRects[0].height : null,
      });
      frame.remove();
    }
    return out;
  }, FRAME_IDS);

  expect(report.map((item) => item.id)).toEqual(FRAME_IDS);
  expect(report.filter((item) =>
    (item.errors as string[]).length || !item.fullRoot || !item.transparent ||
    item.windows !== item.pathHoles || item.overlap || !item.platesInside || !item.platesPositioned,
  )).toEqual([]);
  expect(report.find((item) => item.id === 'fr14')?.verticalRatio).toBeCloseTo(9 / 16, 2);
});

// The hand-drawn frames have no matte path to count holes in, and a window that is not a
// rectangle (fr16's bubble, fr18's round aperture cut from a plate) paints chrome right up to
// its source. So the check is the picture itself: at rest, the centre of every window shows
// what is behind the frame. A computed background would miss a plate, a shadow or a clip.
test('hand-drawn frames leave the centre of every window clear at rest', async ({ page, context }) => {
  const docs = await page.evaluate(async (structural) => {
    const [{ CATALOG }, { composeDocument }] = await Promise.all([
      __noacgImport('/src/templates/catalog.ts'),
      __noacgImport('/src/preview/composeDocument.ts'),
    ]);
    return (CATALOG.frame ?? [])
      .filter((variant) => !structural.includes(variant.id))
      .map((variant) => ({ id: variant.id, html: composeDocument(variant.create({})) }));
  }, FRAME_IDS);
  expect(docs.map((d) => d.id)).toEqual(expect.arrayContaining(['fr01', 'fr16', 'fr17', 'fr18']));

  const probe = await context.newPage();
  await probe.setViewportSize({ width: 1920, height: 1080 });
  const blocked: string[] = [];
  for (const { id, html } of docs) {
    await probe.setContent(html, { waitUntil: 'load' });
    // The rest pose is the CSS pose; only the root waits for play() to show it.
    await probe.addStyleTag({ content: 'html, body { background: #ff00ff !important; } .frame { opacity: 1 !important; }' });
    const centres = await probe.evaluate(() => Array.from(document.querySelectorAll('.frame-window'), (w) => {
      const r = w.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    }));
    expect(centres.length, `${id} draws at least one window`).toBeGreaterThan(0);
    for (const c of centres) {
      const png = await probe.screenshot({ clip: { x: c.x - 2, y: c.y - 2, width: 4, height: 4 } });
      const pixel = await probe.evaluate(async (b64) => {
        const img = new Image();
        img.src = `data:image/png;base64,${b64}`;
        await img.decode();
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d')!;
        ctx.drawImage(img, 0, 0);
        return Array.from(ctx.getImageData(1, 1, 1, 1).data.slice(0, 3));
      }, png.toString('base64'));
      if (pixel[0] < 240 || pixel[1] > 15 || pixel[2] < 240) blocked.push(`${id} @ ${c.x},${c.y}: rgb(${pixel.join(',')})`);
    }
  }
  await probe.close();
  expect(blocked).toEqual([]);
});

// fr18 "Round Cam" paints a plate over a SQUARE camera source and shows it only through a round
// aperture. If that plate ever fades or moves while the source is live, the square's corners show
// on air. So the plate's corner is sampled mid-entrance and mid-exit, for every preset the design
// offers, by seeking the template's own timelines (GSAP does not tick headless, a seek renders).
test('Round Cam keeps the square source covered through its entrance and exit', async ({ page, context }) => {
  const docs = await page.evaluate(async () => {
    const [{ CATALOG }, { composeDocument }] = await Promise.all([
      __noacgImport('/src/templates/catalog.ts'),
      __noacgImport('/src/preview/composeDocument.ts'),
    ]);
    const variant = (CATALOG.frame ?? []).find((v) => v.id === 'fr18')!;
    return (variant.animationPresets ?? []).map((presetId) => ({
      presetId,
      html: composeDocument(variant.create({ animation: { presetId } })),
    }));
  });
  expect(docs.length).toBeGreaterThan(0);

  const probe = await context.newPage();
  await probe.setViewportSize({ width: 1920, height: 1080 });
  const exposed: string[] = [];
  for (const { presetId, html } of docs) {
    let rest: number[] | null = null;
    for (const [phase, at] of [['rest', 0], ['in', 0.01], ['in', 0.04], ['in', 0.3], ['out', 0.2], ['out', 0.33]] as const) {
      await probe.setContent(html, { waitUntil: 'load' });
      await probe.addStyleTag({ content: 'html, body { background: #ff00ff !important; }' });
      await probe.evaluate(({ phase, at }) => {
        const w = window as unknown as Record<string, () => { pause: () => void; time: (t: number) => void; duration: () => number }>;
        const full = w.buildInTimeline();
        full.pause();
        full.time(full.duration());
        if (phase === 'rest') return;
        const tl = phase === 'in' ? w.buildInTimeline() : w.buildOutTimeline();
        tl.pause();
        tl.time(at);
      }, { phase, at });
      // The plate's top-left corner, 8 design px inside it: the square source's corner is under it.
      const png = await probe.screenshot({ clip: { x: 1384, y: 448, width: 4, height: 4 } });
      const pixel = await probe.evaluate(async (b64) => {
        const img = new Image();
        img.src = `data:image/png;base64,${b64}`;
        await img.decode();
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d')!;
        ctx.drawImage(img, 0, 0);
        return Array.from(ctx.getImageData(1, 1, 1, 1).data.slice(0, 3));
      }, png.toString('base64'));
      // The plate's own colour at rest is the reference: any shift toward the magenta behind it
      // means the plate faded or moved, and the source would show there.
      if (phase === 'rest') { rest = pixel; continue; }
      if (pixel.some((c, i) => Math.abs(c - rest![i]) > 6)) {
        exposed.push(`${presetId} ${phase} ${at}s: rgb(${pixel.join(',')}) against rest rgb(${rest!.join(',')})`);
      }
    }
  }
  await probe.close();
  expect(exposed).toEqual([]);
});

/** Keep the timer that clears a transition from ever starting: a test steps through a timeline by
 *  hand, and on a slow machine the timer came due between two pictures and moved the panels. */
async function disarmClearTimer(probe: Page): Promise<void> {
  await probe.evaluate(() => {
    (window as unknown as { gsap: { delayedCall: () => { kill: () => void } } }).gsap.delayedCall = () => ({ kill: () => {} });
  });
}

/** The share of the picture with anything drawn, and the share that is opaque. */
async function readAlpha(probe: Page, png: Buffer): Promise<{ shown: number; solid: number }> {
  return probe.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const { data } = ctx.getImageData(0, 0, img.width, img.height);
    let shown = 0;
    let solid = 0;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] > 1) shown++;
      if (data[i] >= 254) solid++;
    }
    return { shown: shown / (data.length / 4), solid: solid / (data.length / 4) };
  }, png.toString('base64'));
}

// A transition exists to hide a cut, so it starts on an empty picture, covers every pixel, and
// ends on an empty picture - with every motion a design offers, and whatever colours it is given:
// most palettes' panel colours are see-through. Read from the alpha of each pixel, because a
// box that measures as full-frame can still be 6% see-through. 720p frames keep it quick;
// every cover is sized in proportion to the frame, so the geometry is the same. A square frame has
// the longest diagonal for its width, so each design covers one too, with its first motion.
test('every transition starts empty, covers every pixel, and ends empty', async ({ page, context }) => {
  const docs = await page.evaluate(async () => {
    const [{ CATALOG }, { composeDocument }] = await Promise.all([
      __noacgImport('/src/templates/catalog.ts'),
      __noacgImport('/src/preview/composeDocument.ts'),
    ]);
    const row = (variant: (typeof CATALOG.transition)[number], presetId: string, width: number) => ({
      name: `${variant.id} ${presetId} ${width}x720`,
      width,
      html: composeDocument(variant.create({
        resolution: { width, height: 720, label: '720p' },
        animation: { presetId },
      })),
    });
    // The wide frames first, then the square ones, so that the page changes size once.
    return [1280, 720].flatMap((width) => (CATALOG.transition ?? []).flatMap((variant) =>
      variant.animationPresets.slice(0, width === 720 ? 1 : undefined).map((presetId) => row(variant, presetId, width))));
  });
  expect(docs.length).toBeGreaterThan(36);

  const probe = await context.newPage();
  const faults: string[] = [];
  for (const { name, width, html } of docs) {
    await probe.setViewportSize({ width, height: 720 });
    await probe.setContent(html, { waitUntil: 'load' });
    // See-through colours, and a root that is always shown: a first frame hidden by the root's
    // own opacity would pass here and still pop on at the Take.
    // Without will-change the panels paint with the page: as layers of their own, a jump from off
    // the frame to covering it was now and then captured before the browser had drawn them.
    await probe.addStyleTag({ content: `
      :root { --panel-bg: rgba(255, 255, 255, 0.1) !important; --accent: rgba(255, 0, 0, 0.3) !important; }
      .transition { opacity: 1 !important; }
      .transition * { will-change: auto !important; }` });
    await disarmClearTimer(probe);
    const phases = ['first', 'cover', 'cover with a gradient typed as the colour', 'last'] as const;
    for (const phase of width === 720 ? (['cover'] as const) : phases) {
      await probe.evaluate((phase) => {
        const colours = document.documentElement.style;
        if (phase === 'last') colours.removeProperty('--panel-bg');
        else if (phase.includes('typed')) colours.setProperty('--panel-bg', 'linear-gradient(#111, #333)', 'important');
        type Timeline = { pause: () => void; time: (t: number) => void; duration: () => number };
        const w = window as unknown as Record<string, () => Timeline>;
        const entrance = w.buildInTimeline();
        entrance.pause();
        entrance.time(phase === 'first' ? 0 : entrance.duration());
        if (phase !== 'last') return;
        const exit = w.buildOutTimeline();
        exit.pause();
        exit.time(exit.duration() - 0.00001); // the last moment before the graphic is put away
      }, phase);
      const png = await probe.screenshot({ omitBackground: true });
      const { shown, solid } = await readAlpha(probe, png);
      // An iris is still a speck of a pixel or two just before it closes, so empty allows 0.01%.
      if (phase.startsWith('cover') ? solid < 1 : shown > 0.0001) {
        faults.push(`${name}, ${phase}: ${(shown * 100).toFixed(2)}% drawn, ${(solid * 100).toFixed(2)}% solid`);
      }
    }
  }
  await probe.close();
  expect(faults).toEqual([]);
});

// An easing that swings past its resting place, or bounces back from it, must not uncover the
// picture where the cut happens: the frame is covered as soon as the panels have crossed it, and
// stays covered until the exit. The entrance of every design with the widest swing, Bounce, and
// both movements of every motion with each of these easings.
for (const easings of [['bounce'], ['back', 'elastic']] as const) test(`${easings.join(' or ')} leaves the picture covered`, async ({ page, context }) => {
  test.setTimeout(120_000);
  const docs = await page.evaluate(async (easings) => {
    const [{ CATALOG }, { composeDocument }, { presetDonor, applyPresetData }, { parseAnimData }, { writeAnimData }] = await Promise.all([
      __noacgImport('/src/templates/catalog.ts'),
      __noacgImport('/src/preview/composeDocument.ts'),
      __noacgImport('/src/blocks/presetApply.ts'),
      __noacgImport('/src/blocks/animData.ts'),
      __noacgImport('/src/templates/shared/animRuntime.ts'),
    ]);
    const seen = new Set<string>();
    return (CATALOG.transition ?? []).flatMap((variant) => variant.animationPresets.flatMap((presetId, i) => {
      const firstOfMotion = !seen.has(presetId);
      seen.add(presetId);
      return easings
        .filter((easing) => firstOfMotion || (i === 0 && easing === 'bounce'))
        .flatMap((easing) => {
          const create = () => variant.create({
            resolution: { width: 1280, height: 720, label: '720p' },
            animation: { presetId, easing },
          });
          const name = `${variant.id} ${presetId} ${easing}`;
          const row = { name, movements: firstOfMotion ? ['entrance', 'exit'] : ['entrance'], html: composeDocument(create()) };
          // An exit chosen apart from the entrance: a bloom in, a sweep out, which first pulls back.
          if (presetId !== 'transition-iris' || easing !== 'back') return [row];
          const mixed = create();
          const data = parseAnimData(mixed.js)!;
          const donor = presetDonor(mixed, data, 'transition-sweep', { easeOut: 'back.in(1.4)' })!;
          mixed.js = writeAnimData(mixed.js, applyPresetData(data, donor, 'out', 'all')!)!;
          return [row, { name: `${name}, sweep out`, movements: ['exit'], html: composeDocument(mixed) }];
        });
    }));
  }, easings);
  expect(docs.length).toBeGreaterThan(9);

  // Panels in motion can show a seam one pixel wide for a frame, where the browser joins two
  // drawn tiles; a strip of the picture is far wider.
  const covered = (solid: number) => solid > 0.998;
  const probe = await context.newPage();
  await probe.setViewportSize({ width: 1280, height: 720 });
  const faults: string[] = [];
  for (const { name, movements, html } of docs) {
    await probe.setContent(html, { waitUntil: 'load' });
    await probe.addStyleTag({ content: '.transition { opacity: 1 !important; } .transition * { will-change: auto !important; }' });
    await disarmClearTimer(probe);
    for (const movement of movements) {
      const travels = await probe.evaluate((movement) => {
        type Timeline = { pause: () => void; time: (t: number) => void; duration: () => number };
        const w = window as unknown as Record<string, () => Timeline> & { stepped: Timeline };
        if (movement === 'exit') w.stepped.time(w.stepped.duration());
        w.stepped = movement === 'exit' ? w.buildOutTimeline() : w.buildInTimeline();
        w.stepped.pause();
        return Math.min(w.stepped.duration(), 0.75); // the panels are at rest by then
      }, movement);
      const frames: boolean[] = [];
      for (let at = 0; at < travels; at += 0.06) {
        await probe.evaluate((at) => {
          (window as unknown as { stepped: { time: (t: number) => void } }).stepped.time(at);
        }, at);
        const { shown, solid } = await readAlpha(probe, await probe.screenshot({ omitBackground: true }));
        if (movement === 'entrance' && at === 0 && shown > 0) faults.push(`${name}: something shows before the entrance`);
        frames.push(covered(solid));
      }
      const changes = frames.filter((is, i) => i > 0 && is !== frames[i - 1]).length;
      // The entrance covers once, within a quarter of a second, and holds; the exit lets go once.
      const late = movement === 'entrance' && frames.indexOf(true) > 4;
      if (changes !== 1 || frames[0] !== (movement === 'exit') || late) {
        faults.push(`${name}, ${movement}: ${frames.map((is) => (is ? '#' : '.')).join('')}`);
      }
    }
  }
  await probe.close();
  expect(faults).toEqual([]);
});

test('premium transitions cover every edge, self-clear, replay, and recover by snap', async ({ page }) => {
  const report = await page.evaluate(async (ids) => {
    const [{ variantById }, { composeDocument }, { parseAnimData }, { validateMachine }] = await Promise.all([
      __noacgImport('/src/templates/catalog.ts'),
      __noacgImport('/src/preview/composeDocument.ts'),
      __noacgImport('/src/blocks/animData.ts'),
      __noacgImport('/src/blocks/animMachine.ts'),
    ]);
    const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    const out: Array<Record<string, unknown>> = [];
    for (const id of ids) {
      const template = variantById(id)!.create({});
      const data = parseAnimData(template.js)!;
      const group = data.machine!.groups[0];
      const coverState = group.defaultPath![0];
      const exitState = group.defaultPath![group.defaultPath!.length - 1];
      const timer = group.transitions.find((transition) => transition.trigger === 'timer');
      const frame = document.createElement('iframe');
      frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:1920px;height:1080px;border:0;';
      await new Promise<void>((resolve, reject) => {
        frame.onload = () => resolve();
        frame.onerror = () => reject(new Error(`failed to load ${id}`));
        frame.srcdoc = composeDocument(template);
        document.body.appendChild(frame);
      });
      const win = frame.contentWindow as unknown as {
        play: () => void;
        noacgSnap: (assignment: Record<string, string> | null, options: { timers: boolean }) => void;
        gsap: { globalTimeline: { timeScale: (value: number) => void } };
      };
      const doc = frame.contentDocument!;
      const root = doc.querySelector<HTMLElement>('.transition')!;
      const visible = () => parseFloat(getComputedStyle(root).opacity) > 0.1;

      win.noacgSnap({ [group.id]: coverState }, { timers: false });
      await wait(20);
      const panelRect = doc.querySelector('.transition-panel')!.getBoundingClientRect();
      const cutCovered = visible() && panelRect.left <= 0 && panelRect.top <= 0 &&
        panelRect.right >= 1920 && panelRect.bottom >= 1080;
      win.noacgSnap(null, { timers: false });
      const snapReset = !visible();

      win.gsap.globalTimeline.timeScale(20);
      const run = async () => {
        win.play();
        let shown = false;
        for (let i = 0; i < 40 && !shown; i++) {
          shown = visible();
          if (!shown) await wait(20);
        }
        let cleared = false;
        for (let i = 0; i < 100 && !cleared; i++) {
          await wait(20);
          cleared = !visible();
        }
        return shown && cleared;
      };
      const firstRun = await run();
      const resetRect = doc.querySelector('.transition-panel')!.getBoundingClientRect();
      const offAirReset = resetRect.left >= -0.5 && resetRect.top >= -0.5 &&
        resetRect.right <= 1920.5 && resetRect.bottom <= 1080.5;
      const replayed = await run();
      out.push({
        id,
        machine: validateMachine(data),
        timerToExit: timer?.from === coverState && timer?.to === exitState && (timer.after ?? 0) > 0,
        cutCovered,
        snapReset,
        firstRun,
        offAirReset,
        replayed,
      });
      frame.remove();
    }
    return out;
  }, TRANSITION_IDS);

  expect(report.map((item) => item.id)).toEqual(TRANSITION_IDS);
  expect(report.filter((item) => {
    const machine = item.machine as { errors: string[]; warnings: string[] };
    return machine.errors.length || machine.warnings.length || !item.timerToExit ||
      !item.cutCovered || !item.snapReset || !item.firstRun || !item.offAirReset || !item.replayed;
  })).toEqual([]);
});

test('the focused full-frame set passes the live runtime bench', async ({ page }) => {
  test.setTimeout(180_000);
  const ids = ['ss04', 'ss08', 'cr06', 'cr09', 'fr05', 'fr10', 'fr14', ...TRANSITION_IDS];
  const report = await page.evaluate(async (variantIds) => {
    const [{ variantById }, { benchTemplateRuntime }] = await Promise.all([
      __noacgImport('/src/templates/catalog.ts'),
      __noacgImport('/src/validation/runtimeBench.ts'),
    ]);
    const out = [];
    for (const id of variantIds) {
      const template = variantById(id)!.create(
        id === 'fr14' ? { resolution: { width: 1080, height: 1920 } } : {},
      );
      const result = await benchTemplateRuntime(template, { timeoutMs: 20_000 });
      out.push({ id, errors: result.errors.map((issue) => `${issue.rule}: ${issue.message}`) });
    }
    return out;
  }, ids);

  expect(report.filter((item) => item.errors.length)).toEqual([]);
});
