// runs on: dev server - swaps the /output boot script for a harness that imports /src modules
// A FOREIGN OGraf package on the stage (docs/OGRAF_ECOSYSTEM.md §3): the isolated player, the
// host document it loads, the ControlMessage -> OGraf call mapping, and the benign and hostile
// fixtures. The one spec that proves the boundary, and output-first-paint because the stage
// module is what the published graphics load through as well.
// covers: {src/preview/composeDocument.ts,src/output/{stage.ts,foreignOgraf.ts,placeOnOutput.ts},src/control/ograf{Host.ts,Contract.ts},src/templates/shared/{animRuntime,animRuntimeLegacy}.ts,e2e/fixtures/foreign-ograf/**}
// AC-4 of docs/work-specs/obs-scenes/spec.md (a scene link's settled Take) is the last describe.

import { test, expect, type Page } from '@playwright/test';

/**
 * WHAT A BROWSER SOURCE SEES WHILE THE OUTPUT PAGE LOADS (docs/CLOUD_PLAYOUT.md §3).
 *
 * The owner loaded a published production's `/output` URL as an HTML source in CasparCG Client
 * on 2026-09-22 and the whole output flashed as it loaded. The cause was the boot catch-up: the
 * renderer replays every command it missed and used to hide the stage behind `opacity: 0` while
 * that ran. Chromium throttles the rendering of an iframe its embedder has made invisible, and
 * every graphic is a sandboxed frame, so the replay crawled at about 1 Hz off air and then
 * finished its entrances and exits ON AIR the moment the stage came back. It is now the
 * DOCUMENTS that go off air (`offair`, previewProtocol.ts) - they keep their frame rate and the
 * replay is over before anything returns.
 *
 * These tests pin the three properties air depends on, on the real /output shell: nothing paints
 * before a cue, a graphic taken off air keeps running, and a replay that ends with the graphic
 * off leaves nothing on screen. The backend half (resolve, log, recovery) is
 * `e2e/configured/output-cold-boot.spec.ts`; this file replaces only the boot module, so the
 * page, the stage and the composed documents under test are the shipped ones.
 */

/** The renderer's boot, replaced: the same stage, built from a real catalog design. */
const HARNESS = `
import { createOutputStage } from '/src/output/stage.ts';
import { airWhenSettled } from '/src/output/catchUp.ts';
import { stepsBack } from '/src/control/outputRecovery.ts';
import { lt01 } from '/src/templates/lowerThirds/lt01.ts';
import { st01 } from '/src/templates/competition/results/st01.ts';
import { rs01 } from '/src/templates/competition/results/rs01.ts';
import { br01 } from '/src/templates/competition/results/br01.ts';
import { tt01 } from '/src/templates/competition/results/tt01.ts';
import { ss21 } from '/src/templates/startingSoon/ss21.ts';
import { tk01 } from '/src/templates/tickers/tk01.ts';

// A hand-written graphic with no state machine: an entrance in two parts with a pause between them and,
// in the same timeline and beside it, motion that never ends, by GSAP and by CSS. A third part waits
// on its own. Its exit pauses too, and its last part runs slowed down.
const drift = {
  create: () => ({
    ...lt01.create(),
    html: '<div id="plate">.</div><div id="box">On</div><div id="late">On</div><div id="drift">~</div><div id="pulse">~</div>',
    css: '#plate, #box, #late { opacity: 0; } @keyframes pulse { to { opacity: 0.2; } } #pulse { animation: pulse 1s infinite alternate; }',
    js: [
      'window.update = function () {};',
      'window.play = function () {',
      "  gsap.to('#pulse', { x: 40, duration: 3, repeat: -1 });",
      "  gsap.timeline({ repeat: -1 }).to('#pulse', { y: 9, duration: 0.5 }).to('#pulse', { y: 0, duration: 0.5 });",
      "  gsap.timeline().to('#plate', { opacity: 1, duration: 0.4 }, 0).to('#box', { opacity: 1, duration: 0.6 }, 2).to('#drift', { x: 200, duration: 9, repeat: -1, yoyo: true }, 0);",
      "  gsap.to('#late', { opacity: 1, duration: 0.3, delay: 2.6 });",
      '};',
      'window.stop = function () {',
      "  gsap.timeline().to('#box, #late', { opacity: 0, duration: 0.3 }, 0).add(gsap.to('#plate', { opacity: 0, duration: 0.2 }).timeScale(0.2), 2).to('#drift', { y: 9, duration: 1, repeat: -1 }, 0);",
      '};',
    ].join(' '),
  }),
};

// Another one: an entrance of 1.4 seconds, then steps that each fade the one before out, as a template
// that never expects a step during its entrance does.
const steps = {
  create: () => ({
    ...lt01.create(),
    html: [0, 1, 2, 3].map((n) => '<div id="s' + n + '">' + n + '</div>').join(''),
    css: 'div { opacity: 0; }',
    js: [
      'var at = 0;',
      'window.update = function () {};',
      "window.play = function () { gsap.to('#s0', { opacity: 1, duration: 1.4 }); };",
      "window.next = function () { gsap.to('#s' + at, { opacity: 0, duration: 0.3 }); at += 1; gsap.to('#s' + at, { opacity: 1, duration: 0.3 }); };",
      // Played backwards, as a hand-written exit often is.
      "window.stop = function () { gsap.timeline().from('#s0', { x: 99, duration: 5 }).progress(1).reverse(); };",
    ].join(' '),
  }),
};

// As main.ts does: the page's code runs, so output.html need not open the page again.
window.__outputStarted?.();
const q = new URLSearchParams(location.search);
const variants = { lt01, st01, rs01, br01, tt01, ss21, tk01, drift, steps };
// ?designs=st01,lt01 names each graphic's design; without it, n copies of lt01.
const keys = q.get('designs') ? q.get('designs').split(',') : Array.from({ length: Number(q.get('n') || 1) }, () => 'lt01');
const graphics = [];
let design;
keys.forEach((id, i) => {
  design = variants[id].create();
  graphics.push({
    key: q.get('designs') ? id : 'lt' + i,
    html: design.html,
    css: design.css,
    js: design.js,
    assets: [],
    resolution: design.resolution,
    fps: design.fps,
    layer: 20 + i,
  });
});
// A moment of nothing first, the way the real boot waits on its resolve.
await new Promise((r) => setTimeout(r, Number(q.get('delay') || 250)));
// ?settled=1 is a scene link's stage (obs-scenes OS1a R9): every Take drawn settled.
const stage = createOutputStage(document.body, { v: 1, resolution: design.resolution, graphics, cues: [] }, { settled: q.get('settled') === '1' });
window.__stage = stage;
window.__airWhenSettled = airWhenSettled;
window.__stepsBack = stepsBack;
// ?hide=lt0: hidden by its own flag before its document loads, and taken (live-publishing G2 R9).
window.__outcomes = [];
stage.onOutcome((at, graphic, outcome) => window.__outcomes.push({ at, graphic, outcome }));
if (q.get('hide')) {
  stage.hide(q.get('hide'), true);
  stage.apply(q.get('hide'), { t: 'play' }, 1);
}
// Read HERE, in the same turn the stage was built, because a frame's own load can fire before
// anything outside this page gets to look at it.
window.__visibilityAtBirth = getComputedStyle(document.querySelector('iframe')).visibility;
window.__stageReady = true;
`;

/** Serve the REAL /output document with its boot module swapped for the harness. The caller
 *  asserts on `swapped` AFTER navigating: an assertion thrown inside a route handler leaves the
 *  navigation unanswered, so the run reports a timeout instead of what actually went wrong. */
async function mountHarness(page: Page): Promise<{ swapped: boolean }> {
  const result = { swapped: false };
  await page.route('**/first-paint/boot.js*', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: HARNESS }),
  );
  await page.route('**/first-paint/output*', async (route) => {
    const real = await route.fetch({ url: new URL('/output?production=probe', route.request().url()).toString() });
    const html = (await real.text()).replace(
      /<script type="module" src="\/src\/output\/main\.ts[^"]*"><\/script>/,
      '<script type="module" src="/first-paint/boot.js"></script>',
    );
    // If the shell stops loading its boot module this way, the swap is silently a no-op and
    // every assertion below would be about a page with no stage on it. The page is served
    // either way, so the test can say that in a sentence instead of timing out.
    result.swapped = html.includes('/first-paint/boot.js');
    await route.fulfill({ contentType: 'text/html', body: html });
  });
  return result;
}

/** How many pixels of a screenshot are not fully transparent, and the brightest alpha in it. */
async function painted(page: Page, shot: Buffer): Promise<{ covered: number; maxAlpha: number }> {
  return page.evaluate(async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(bitmap, 0, 0);
    const data = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data;
    let covered = 0;
    let maxAlpha = 0;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] > 0) covered += 1;
      if (data[i] > maxAlpha) maxAlpha = data[i];
    }
    return { covered, maxAlpha };
  }, shot.toString('base64'));
}

/** What a graphic answers about its motion (stage.motion): the same twice means it stood still. */
async function motionOf(page: Page, graphic: string): Promise<number> {
  return page.evaluate(async (key) => {
    const stage = (window as unknown as { __stage: { requestState(g: string): void; motion: Map<string, number>; replies: Map<string, number> } }).__stage;
    const before = stage.replies.get(key) ?? 0;
    stage.requestState(key);
    while ((stage.replies.get(key) ?? 0) === before) await new Promise((r) => setTimeout(r, 5));
    return stage.motion.get(key) ?? -1;
  }, graphic);
}

test.describe('the /output shell on load', () => {
  /** Set by the beforeEach and read after the first navigation of every test. */
  let harness: { swapped: boolean };

  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 480, height: 270 });
    harness = await mountHarness(page);
  });

  test.afterEach(() => {
    expect(harness.swapped, 'the /output shell still loads its boot module the way this spec swaps').toBe(true);
  });

  test('paints nothing at all from navigation until a cue is taken', async ({ page }) => {
    const frames: { at: number; covered: number }[] = [];
    const startedAt = Date.now();
    await page.goto('/first-paint/output?n=3', { waitUntil: 'commit' });
    // Every frame this browser will give us for the next two seconds: the page load, the stage
    // being built, three documents being composed and loaded. `omitBackground` is what a
    // CasparCG/OBS browser source has - no page background of its own to hide behind.
    while (Date.now() - startedAt < 2000) {
      const shot = await page.screenshot({ omitBackground: true, animations: 'allow' });
      frames.push({ at: Date.now() - startedAt, ...(await painted(page, shot)) });
    }
    const lit = frames.filter((f) => f.covered > 0);
    expect(lit, `frames with anything on them: ${JSON.stringify(lit.slice(0, 5))}`).toEqual([]);
    expect(frames.length).toBeGreaterThan(10);

    // …and the capture can see a graphic, so the emptiness above is the page's, not the test's.
    await page.evaluate(() => (window as unknown as { __stage: { apply(g: string, m: unknown): void } }).__stage.apply('lt0', { t: 'play' }));
    await expect
      .poll(async () => (await painted(page, await page.screenshot({ omitBackground: true }))).covered, { timeout: 10_000 })
      .toBeGreaterThan(0);
  });

  test('a graphic taken off air keeps running, and shows nothing while it does', async ({ page }) => {
    await page.goto('/first-paint/output');
    await page.waitForFunction(() => (window as unknown as { __stageReady?: boolean }).__stageReady);
    await page.evaluate(() => {
      const stage = (window as unknown as { __stage: { setVisible(v: boolean): void; apply(g: string, m: unknown): void } }).__stage;
      stage.setVisible(false);
      stage.apply('lt0', { t: 'play' });
    });

    // THE PROPERTY THE FLASH WAS MADE OF. Off air, the entrance must still be running: a
    // document that stands still here is one that will play its entrance on air later. The
    // playhead is not monotonic - GSAP drops a timeline from its global one the moment it
    // finishes - so the question is whether ANY reading beat the first, not whether the last
    // one did; a shorter entrance than this design's must not read as a frozen document.
    const frame = page.frames().find((f) => f !== page.mainFrame())!;
    const playhead = () => frame.evaluate(() => {
      type Tween = { totalTime(): number };
      const all = (window as unknown as { gsap?: { globalTimeline: { getChildren(nested: boolean, tweens: boolean, timelines: boolean): Tween[] } } }).gsap?.globalTimeline.getChildren(true, true, true) ?? [];
      return all.reduce((sum, t) => sum + Math.round(t.totalTime() * 1000), 0);
    });
    await page.evaluate(() => (window as unknown as { __stage: { whenLoaded(): Promise<void> } }).__stage.whenLoaded());
    const readings = [await playhead()];
    for (let i = 0; i < 4; i++) {
      await page.waitForTimeout(150);
      readings.push(await playhead());
    }
    expect(Math.max(...readings), `playhead readings off air: ${readings.join(', ')}`).toBeGreaterThan(readings[0]);

    // …and none of it reached the screen.
    const offAir = await painted(page, await page.screenshot({ omitBackground: true, animations: 'allow' }));
    expect(offAir).toEqual({ covered: 0, maxAlpha: 0 });

    // The stage itself is NOT hidden - that is what throttled the documents. Each document is
    // what goes transparent, so the frames keep being composited.
    //
    // This assertion is STRUCTURAL on purpose, and it is the one that fails against the old
    // code (checked 2026-09-22 by putting the stage opacity back). Headless Chromium here keeps
    // ticking a hidden frame, so the reading above passes either way; the throttling is real on
    // CasparCG's CEF, where it was measured. Do not "simplify" this into the pixel checks.
    const stageOpacity = await page.evaluate(() => {
      const el = document.querySelector('iframe')?.parentElement as HTMLElement;
      return getComputedStyle(el).opacity;
    });
    expect(stageOpacity).toBe('1');
  });

  test('a replay that ends with the graphic off leaves the output clean when it comes back', async ({ page }) => {
    await page.goto('/first-paint/output?n=2');
    await page.waitForFunction(() => (window as unknown as { __stageReady?: boolean }).__stageReady);
    // The shape of a cold boot's catch-up: everything the log holds, played off air.
    await page.evaluate(() => {
      const stage = (window as unknown as {
        __stage: { setVisible(v: boolean): void; apply(g: string, m: unknown): void; graphics: string[] };
      }).__stage;
      stage.setVisible(false);
      for (let pass = 0; pass < 2; pass++) {
        for (const graphic of stage.graphics) {
          stage.apply(graphic, { t: 'play' });
          stage.apply(graphic, { t: 'stop' });
        }
      }
    });
    // …and the renderer's own walk decides when that replay is over and puts the stage back on
    // air. It is the shipped one (src/output/catchUp.ts), not an imitation of it, which is the
    // whole point of this test.
    const ending = await page.evaluate(() => {
      const w = window as unknown as { __stage: unknown; __airWhenSettled: (s: unknown) => Promise<string> };
      return w.__airWhenSettled(w.__stage);
    });
    expect(ending, 'the replay stood still rather than running out the cap').toBe('settled');

    // Back on air, and the replay left nothing behind: no graphic, no tail of an exit.
    for (let i = 0; i < 6; i++) {
      const shot = await painted(page, await page.screenshot({ omitBackground: true, animations: 'allow' }));
      expect(shot, `frame ${i} after coming back on air`).toEqual({ covered: 0, maxAlpha: 0 });
    }
  });

  test('a graphic whose background never stops moving comes back once its motion with an end is over, not at the cap', async ({ page }) => {
    // An endless drift is how such a graphic looks at rest. Counted as motion, it held the whole
    // output off air until the cap (6 s) at every reload; a pause inside an entrance or an exit is
    // not the end of it, or the rest would play on air.
    await page.goto('/first-paint/output?designs=drift');
    await page.waitForFunction(() => (window as unknown as { __stageReady?: boolean }).__stageReady);
    const back = (...commands: unknown[]) =>
      page.evaluate(async (list) => {
        const w = window as unknown as { __stage: { setVisible(v: boolean): void; apply(g: string, m: unknown): void }; __airWhenSettled: (s: unknown) => Promise<string> };
        w.__stage.setVisible(false);
        for (const msg of list) w.__stage.apply('drift', msg);
        return w.__airWhenSettled(w.__stage);
      }, commands);
    const frame = page.frames().find((f) => f !== page.mainFrame())!;
    const read = () => frame.evaluate(() => Object.fromEntries(['plate', 'box', 'late'].map((id) => [id, Number(getComputedStyle(document.getElementById(id)!).opacity)])));
    const drifted = () => frame.evaluate(() => getComputedStyle(document.getElementById('drift')!).transform);

    expect(await back({ t: 'play' })).toBe('settled');
    expect(await read(), 'the whole entrance was waited for').toEqual({ plate: 1, box: 1, late: 1 });
    const at = await drifted();
    await expect.poll(drifted, { timeout: 5_000, message: 'the drift goes on' }).not.toBe(at);

    expect(await back({ t: 'stop' })).toBe('settled');
    expect(await read(), 'the whole exit was waited for').toEqual({ plate: 0, box: 0, late: 0 });
  });

  test('the steps put back after a restart wait for the entrance and for each other, so nothing they replaced stays up', async ({ page }) => {
    await page.goto('/first-paint/output?designs=steps');
    await page.waitForFunction(() => (window as unknown as { __stageReady?: boolean }).__stageReady);
    const ending = await page.evaluate(async () => {
      const w = window as unknown as { __stage: { setVisible(v: boolean): void; apply(g: string, m: unknown): void }; __stepsBack: (count: number) => unknown[]; __airWhenSettled: (s: unknown) => Promise<string> };
      w.__stage.setVisible(false);
      w.__stage.apply('steps', { t: 'play' });
      for (const step of w.__stepsBack(3)) w.__stage.apply('steps', step);
      return w.__airWhenSettled(w.__stage);
    });
    expect(ending).toBe('settled');
    const frame = page.frames().find((f) => f !== page.mainFrame())!;
    const shown = await frame.evaluate(() => ['s0', 's1', 's2', 's3'].map((id) => Number(getComputedStyle(document.getElementById(id)!).opacity)));
    expect(shown).toEqual([0, 0, 0, 1]);
  });

  test('a computer too busy to draw does not bring the output back halfway through a fade', async ({ page }) => {
    // Messages and timers go on while no frame is drawn, so the playhead reads the same again and again.
    await page.addInitScript(() => {
      const w = window as unknown as { __holdFrames: boolean };
      const real = window.requestAnimationFrame.bind(window);
      w.__holdFrames = false;
      window.requestAnimationFrame = (cb) => {
        const wait = (t: number): void => { if (w.__holdFrames) setTimeout(() => wait(performance.now()), 20); else cb(t); };
        return real(wait);
      };
    });
    await page.goto('/first-paint/output?designs=steps');
    await page.waitForFunction(() => (window as unknown as { __stageReady?: boolean }).__stageReady);
    await page.evaluate(() => (window as unknown as { __stage: { whenLoaded(): Promise<void> } }).__stage.whenLoaded());
    const ending = page.evaluate(() => {
      const w = window as unknown as { __stage: { setVisible(v: boolean): void; apply(g: string, m: unknown): void }; __airWhenSettled: (s: unknown) => Promise<string> };
      w.__stage.setVisible(false);
      w.__stage.apply('steps', { t: 'play' });
      return w.__airWhenSettled(w.__stage);
    });
    const frame = page.frames().find((f) => f !== page.mainFrame())!;
    const held = await frame.evaluate(async () => {
      const w = window as unknown as { __holdFrames: boolean };
      const opacity = () => Number(getComputedStyle(document.getElementById('s0')!).opacity);
      while (opacity() === 0) await new Promise((r) => setTimeout(r, 10));
      w.__holdFrames = true;
      // Past the walk's floor (1.2 s) and its two still readings, inside its cap (6 s).
      setTimeout(() => { w.__holdFrames = false; }, 2_000);
      return opacity();
    });
    expect(held, 'held inside the entrance').toBeLessThan(1);
    const back = { ending: await ending, opacity: await frame.evaluate(() => Number(getComputedStyle(document.getElementById('s0')!).opacity)) };
    expect(back).toEqual({ ending: 'settled', opacity: 1 });
  });

  test('a motion played backwards never answers the same twice while it runs', async ({ page }) => {
    await page.goto('/first-paint/output?designs=steps');
    await page.waitForFunction(() => (window as unknown as { __stageReady?: boolean }).__stageReady);
    await page.evaluate(async () => {
      const stage = (window as unknown as { __stage: { whenLoaded(): Promise<void>; apply(g: string, m: unknown): void } }).__stage;
      await stage.whenLoaded();
      stage.apply('steps', { t: 'stop' });
    });
    const frame = page.frames().find((f) => f !== page.mainFrame())!;
    await expect.poll(() => frame.evaluate(() => getComputedStyle(document.getElementById('s0')!).transform)).toMatch(/matrix/);
    const readings: number[] = [];
    for (let i = 0; i < 9; i++) {
      readings.push(await motionOf(page, 'steps'));
      await page.waitForTimeout(100);
    }
    expect(new Set(readings).size, readings.join(', ')).toBe(9);
  });

  test('a frame hidden by its own flag runs what it holds out of sight, whatever the stage does, and shows when it clears', async ({ page }) => {
    // live-publishing G2 R7, R9: a late Take's frame, or a boot frame that had not loaded when the
    // stage came back, is hidden before anything it holds runs; the stage coming back on air does
    // not show it; clearing the flag does, and the Take it held answers `posted` once it ran.
    await page.goto('/first-paint/output?n=1&hide=lt0');
    await page.waitForFunction(() => (window as unknown as { __stageReady?: boolean }).__stageReady);
    type Stage = { setVisible(v: boolean): void; hide(g: string, h: boolean): void; released(g: string): boolean };
    await page.waitForFunction(() => (window as unknown as { __stage: Stage }).__stage.released('lt0'));
    const outcomes = await page.evaluate(() => (window as unknown as { __outcomes: unknown[] }).__outcomes);
    expect(outcomes, 'the held Take ran in its document, once').toEqual([{ at: 1, graphic: 'lt0', outcome: 'posted' }]);
    const blank = async (when: string) => {
      for (let i = 0; i < 4; i++) {
        const shot = await painted(page, await page.screenshot({ omitBackground: true, animations: 'allow' }));
        expect(shot, `${when}, frame ${i}`).toEqual({ covered: 0, maxAlpha: 0 });
      }
    };
    await blank('taken while hidden');
    // The stage going off and back on air leaves a frame hidden by its own flag hidden.
    await page.evaluate(() => {
      const stage = (window as unknown as { __stage: Stage }).__stage;
      stage.setVisible(false);
      stage.setVisible(true);
    });
    await blank('after the stage came back on air');
    await page.evaluate(() => (window as unknown as { __stage: Stage }).__stage.hide('lt0', false));
    await expect
      .poll(async () => (await painted(page, await page.screenshot({ omitBackground: true }))).covered, { timeout: 5_000 })
      .toBeGreaterThan(0);
  });

  test('a graphic frame is invisible until its own document has loaded', async ({ page }) => {
    await page.goto('/first-paint/output');
    // The reading the harness took as the frame was created, before its srcdoc could have
    // loaded: an unloaded frame holds a document with no color-scheme of its own, which
    // Chromium paints as an opaque white canvas inside this dark-scheme page. Taking it from
    // out here would race the load, which fires a few milliseconds later.
    await page.waitForFunction(() => (window as unknown as { __stageReady?: boolean }).__stageReady);
    const atBirth = await page.evaluate(() => (window as unknown as { __visibilityAtBirth: string }).__visibilityAtBirth);
    expect(atBirth).toBe('hidden');
    await expect
      .poll(async () => page.evaluate(() => getComputedStyle(document.querySelector('iframe')!).visibility))
      .toBe('visible');
  });
});

/**
 * A BOARD TAKEN AGAIN AFTER AN OUT (#1618). The output renderer plays the graphic's own play()
 * in a document that stays loaded between cues, so whatever an Out wrote inline is still there
 * at the next Take. A results board's rows cascade animates the rows and never their container,
 * and the Out fades that container (`.results-board-body`) to opacity 0: the second Take showed
 * the frame and header with no rows, on CasparCG and OBS alike, while the editor's monitor (which
 * resets the graphic before each play) showed them. Read here on the shipped stage, inside each
 * board's own frame, for the four board types.
 */
test.describe('the /output shell, a graphic taken again', () => {
  let harness: { swapped: boolean };

  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 480, height: 270 });
    harness = await mountHarness(page);
  });

  test.afterEach(() => {
    expect(harness.swapped, 'the /output shell still loads its boot module the way this spec swaps').toBe(true);
  });

  /** The board's rows as they draw: the lowest opacity on the path from each row up to the body,
   *  the rows' container's transform (the Out also leaves it shifted 16 px down), and the opacity
   *  of the container and of the graphic's root, which say where an Out has got to. */
  async function rowsShown(page: Page): Promise<{ rows: number; minOpacity: number; transform: string; body: number; root: number }> {
    // The board's own document: the one frame holding a results board (the other is lt01's).
    const frames = page.frames().filter((f) => f !== page.mainFrame());
    const has = await Promise.all(frames.map((f) => f.evaluate(() => !!document.querySelector('.results-board-body')).catch(() => false)));
    const frame = frames[has.indexOf(true)];
    if (!frame) return { rows: 0, minOpacity: 0, transform: 'no board frame', body: -1, root: -1 };
    return frame.evaluate(() => {
      const body = document.querySelector('.results-board-body') as HTMLElement | null;
      const rows = body ? Array.from(body.children) as HTMLElement[] : [];
      let minOpacity = 1;
      for (const row of rows) {
        for (let el: HTMLElement | null = row; el && el !== document.body; el = el.parentElement) {
          minOpacity = Math.min(minOpacity, Number(getComputedStyle(el).opacity));
        }
      }
      const root = document.querySelector('.results-board');
      return {
        rows: rows.length,
        minOpacity,
        transform: body ? getComputedStyle(body).transform : 'no body',
        body: body ? Number(getComputedStyle(body).opacity) : -1,
        root: root ? Number(getComputedStyle(root).opacity) : -1,
      };
    });
  }

  // What a Take again puts back is the graphic at rest, not a blank slate: layout a design's own
  // code wrote inline stays. The Minute Rule positions its ticks inline and redraws them only when
  // the duration changes, so a reset that wiped every inline style collapsed its graduation.
  test('ss21: a design\'s own inline layout survives Take, Out, Take', async ({ page }) => {
    test.setTimeout(60_000);
    await page.goto('/first-paint/output?designs=ss21');
    await page.waitForFunction(() => (window as unknown as { __stageReady?: boolean }).__stageReady);
    const apply = (msg: unknown) =>
      page.evaluate((m) => (window as unknown as { __stage: { apply(g: string, m: unknown): void } }).__stage.apply('ss21', m), msg);
    const frame = page.frames().find((f) => f !== page.mainFrame())!;
    const ticks = () =>
      frame.evaluate(() => {
        const all = Array.from(document.querySelectorAll('.starting-soon-tick')) as HTMLElement[];
        return { count: all.length, placed: all.filter((t) => t.style.left !== '').length, root: Number(getComputedStyle(document.querySelector('.starting-soon')!).opacity) };
      }).catch(() => ({ count: 0, placed: 0, root: -1 }));
    await apply({ t: 'play' });
    await expect.poll(async () => (await ticks()).root, { timeout: 8_000 }).toBe(1);
    const first = await ticks();
    expect(first.count, 'the rule has its ticks').toBeGreaterThan(1);
    expect(first.placed).toBe(first.count);
    await apply({ t: 'stop' });
    await expect.poll(async () => (await ticks()).root, { message: 'the Out ends', timeout: 8_000 }).toBe(0);
    await apply({ t: 'play' });
    await expect.poll(async () => (await ticks()).root, { timeout: 8_000 }).toBe(1);
    expect(await ticks(), 'every tick keeps its position after the second Take').toEqual(first);
  });

  /** The board's title field, read inside its own frame. */
  async function titleOf(page: Page): Promise<string | null> {
    for (const f of page.frames().filter((x) => x !== page.mainFrame())) {
      const text = await f.evaluate(() => (document.querySelector('.results-board-body') ? document.getElementById('f0')?.textContent ?? null : null)).catch(() => null);
      if (text !== null) return text;
    }
    return null;
  }

  for (const board of ['st01', 'rs01', 'br01', 'tt01']) {
    // An output that reloads mid-show puts an on-air graphic back with a snap, never a Take.
    test(`${board}: snapped back on air after a reload, then Out and Take, shows the rows`, async ({ page }) => {
      test.setTimeout(60_000);
      await page.goto(`/first-paint/output?designs=${board}`);
      await page.waitForFunction(() => (window as unknown as { __stageReady?: boolean }).__stageReady);
      const apply = (msg: unknown) =>
        page.evaluate(([g, m]) => (window as unknown as { __stage: { apply(g: string, m: unknown): void } }).__stage.apply(g as string, m), [board, msg] as const);
      // The board's on-air pose: its main group at the first waypoint of its default path.
      const frame = page.frames().find((f) => f !== page.mainFrame())!;
      await expect.poll(() => frame.evaluate(() => !!document.querySelector('.results-board-body')).catch(() => false)).toBe(true);
      const snap = await frame.evaluate(() => {
        const g = (window as unknown as { noacgMachine: { groups: { id: string; defaultPath?: string[] }[] } }).noacgMachine.groups[0];
        return { [g.id]: (g.defaultPath ?? [])[0] };
      });
      await apply({ t: 'snap', snap });
      await expect.poll(async () => (await rowsShown(page)).minOpacity, { message: `${board}: snapped on air`, timeout: 8_000 }).toBe(1);
      await apply({ t: 'stop' });
      await expect.poll(async () => (await rowsShown(page)).root, { message: `${board}: the Out ends`, timeout: 8_000 }).toBe(0);
      await apply({ t: 'play' });
      await expect.poll(async () => (await rowsShown(page)).minOpacity, { message: `${board}: the rows are drawn after the Take`, timeout: 8_000 }).toBe(1);
      expect(['none', 'matrix(1, 0, 0, 1, 0, 0)']).toContain((await rowsShown(page)).transform);
    });

    test(`${board}: Take, Out, Take again shows the rows: after an Update, during the Out, with another graphic on air`, async ({ page }) => {
      test.setTimeout(60_000);
      await page.goto(`/first-paint/output?designs=${board},lt01`);
      await page.waitForFunction(() => (window as unknown as { __stageReady?: boolean }).__stageReady);
      const apply = (graphic: string, msg: unknown) =>
        page.evaluate(([g, m]) => (window as unknown as { __stage: { apply(g: string, m: unknown): void } }).__stage.apply(g as string, m), [graphic, msg] as const);
      const settled = async (label: string) => {
        await expect
          .poll(async () => (await rowsShown(page)).minOpacity, { message: `${board}, ${label}: the rows are drawn`, timeout: 8_000 })
          .toBe(1);
        const shown = await rowsShown(page);
        expect(shown.rows, `${board}, ${label}: the board has rows`).toBeGreaterThan(0);
        expect(['none', 'matrix(1, 0, 0, 1, 0, 0)'], `${board}, ${label}: the rows' container is at rest`).toContain(shown.transform);
      };
      // An Out is over once the graphic's root is hidden again.
      const out = async () => {
        await apply(board, { t: 'stop' });
        await expect.poll(async () => (await rowsShown(page)).root, { message: `${board}: the Out ends`, timeout: 8_000 }).toBe(0);
      };

      await apply(board, { t: 'update', data: { f0: 'First title' } });
      await apply(board, { t: 'play' });
      await settled('first Take');

      // Plain Take, Out, Take.
      await out();
      await apply(board, { t: 'play' });
      await settled('second Take');

      // An Update before the Out.
      await apply(board, { t: 'update', data: { f0: 'Updated title' } });
      await out();
      await apply(board, { t: 'play' });
      await settled('Take after an Update and an Out');
      // The values a Take again restates are the latest, never the ones the board first went up with.
      expect(await titleOf(page), `${board}: the title after the Take`).toBe('Updated title');

      // A Take pressed while the Out is still running.
      await apply(board, { t: 'stop' });
      await expect
        .poll(async () => { const s = await rowsShown(page); return s.body < 1 && s.root > 0; }, { message: `${board}: the Out is under way`, intervals: [10], timeout: 8_000 })
        .toBe(true);
      await apply(board, { t: 'play' });
      await settled('Take during the Out');

      // Another graphic on air across the Out and the Take.
      await apply('lt01', { t: 'play' });
      await out();
      await apply(board, { t: 'play' });
      await settled('Take with another graphic on air');
      // The rows hold: still drawn well after the entrance would have finished.
      await page.waitForTimeout(2_000);
      expect((await rowsShown(page)).minOpacity, `${board}: the rows stay drawn`).toBe(1);
    });
  }
});

/**
 * A SCENE LINK'S TAKE IS DRAWN SETTLED (docs/work-specs/obs-scenes/spec.md AC-4, OS1a R9): the stage
 * of an `&scene=` link posts its Take settled, and the graphic's first visible frame is its resting
 * state. Every frame the document draws is fingerprinted (each element's opacity, transform, clip and
 * visibility, kept when it changes), so "no entrance frame" is a fact about frames, not a screenshot
 * that might fall between them. The same Take on an ordinary stage is the control: it draws frames in
 * between, so the check can tell the two apart. Continuous motion keeps running after a settled Take.
 */
test.describe('the /output shell, a scene link\'s settled Take', () => {
  let harness: { swapped: boolean };

  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 480, height: 270 });
    harness = await mountHarness(page);
  });

  test.afterEach(() => {
    expect(harness.swapped, 'the /output shell still loads its boot module the way this spec swaps').toBe(true);
  });

  /** Start fingerprinting every frame the graphic's document draws. */
  async function recordFrames(page: Page) {
    const frame = page.frames().find((f) => f !== page.mainFrame())!;
    await expect.poll(() => frame.evaluate(() => document.readyState).catch(() => ''), { timeout: 10_000 }).toBe('complete');
    await frame.evaluate(() => {
      const w = window as unknown as { __prints: string[]; __print: () => string };
      w.__print = () =>
        Array.from(document.body.querySelectorAll('*'))
          .map((el) => {
            const cs = getComputedStyle(el);
            return `${cs.opacity}|${cs.transform}|${cs.clipPath}|${cs.visibility}`;
          })
          .join(';');
      w.__prints = [w.__print()];
      const tick = () => {
        const now = w.__print();
        if (now !== w.__prints[w.__prints.length - 1]) w.__prints.push(now);
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    return frame;
  }

  /** The frames drawn since recording began, and the graphic as it stands now. */
  const drawn = (frame: Awaited<ReturnType<typeof recordFrames>>) =>
    frame.evaluate(() => {
      const w = window as unknown as { __prints: string[]; __print: () => string };
      return { prints: w.__prints, now: w.__print() };
    });

  const take = (page: Page, key: string, msg: unknown) =>
    page.evaluate(([k, m]) => (window as unknown as { __stage: { apply(g: string, m: unknown): void } }).__stage.apply(k as string, m), [key, msg] as const);

  test('lt01: the first frame after a settled Take is its resting state, unlike an ordinary Take', async ({ page }) => {
    test.setTimeout(60_000);
    const firstAfterTake = async (settled: boolean) => {
      await page.goto(`/first-paint/output?designs=lt01${settled ? '&settled=1' : ''}`);
      await page.waitForFunction(() => (window as unknown as { __stageReady?: boolean }).__stageReady);
      const frame = await recordFrames(page);
      await take(page, 'lt01', { t: 'update', data: { f0: 'Ada Lovelace', f1: 'Analyst' } });
      await take(page, 'lt01', { t: 'play' });
      // Long past any entrance: what it rests at.
      await page.waitForTimeout(3000);
      return drawn(frame);
    };
    const settled = await firstAfterTake(true);
    expect(settled.prints.length, 'the settled Take drew the graphic').toBeGreaterThan(1);
    expect(settled.prints[1], 'the first frame drawn after the Take is the resting one').toBe(settled.now);
    expect(settled.prints.slice(1).every((p) => p === settled.now), `frames after the settled Take: ${settled.prints.length - 1}`).toBe(true);

    // The control: an ordinary stage plays the entrance, frames between rest and rest.
    const ordinary = await firstAfterTake(false);
    expect(ordinary.prints.length, 'the ordinary Take drew frames of its entrance').toBeGreaterThan(2);
    expect(ordinary.prints[1]).not.toBe(ordinary.now);
  });

  test('lt01: a re-Take after Out is drawn settled too', async ({ page }) => {
    test.setTimeout(60_000);
    await page.goto('/first-paint/output?designs=lt01&settled=1');
    await page.waitForFunction(() => (window as unknown as { __stageReady?: boolean }).__stageReady);
    const frame = await recordFrames(page);
    await take(page, 'lt01', { t: 'play' });
    await page.waitForTimeout(1500);
    const up = (await drawn(frame)).now;
    await take(page, 'lt01', { t: 'stop' });
    await page.waitForTimeout(3000);
    // Recording again from the graphic at rest off air.
    await frame.evaluate(() => {
      const w = window as unknown as { __prints: string[]; __print: () => string };
      w.__prints = [w.__print()];
    });
    await take(page, 'lt01', { t: 'update', data: { f0: 'Grace Hopper' } });
    await take(page, 'lt01', { t: 'play' });
    await page.waitForTimeout(3000);
    const again = await drawn(frame);
    expect(again.prints[1], 'the first frame after the re-Take is the resting one').toBe(again.now);
    expect(again.now).toBe(up);
  });

  // The snap that settles a Take resets every inline style, the data's own with them: a value the
  // design fitted smaller must keep that size on a scene link, as on an ordinary one.
  test('st01: a settled Take keeps the size the design fitted a long value to', async ({ page }) => {
    test.setTimeout(60_000);
    const fittedAfterTake = async (settled: boolean) => {
      await page.goto(`/first-paint/output?designs=st01${settled ? '&settled=1' : ''}`);
      await page.waitForFunction(() => (window as unknown as { __stageReady?: boolean }).__stageReady);
      const frame = page.frames().find((f) => f !== page.mainFrame())!;
      await expect.poll(() => frame.evaluate(() => document.readyState).catch(() => ''), { timeout: 10_000 }).toBe('complete');
      await take(page, 'st01', { t: 'update', data: { f0: 'The Grand Final of the Northern Regional Invitational Championship Series, Second Leg' } });
      await take(page, 'st01', { t: 'play' });
      await page.waitForTimeout(3000);
      // The long value's own field: other lines may be measured mid-entrance on an ordinary Take.
      return frame.evaluate(() => (document.getElementById('f0') as HTMLElement | null)?.style.fontSize ?? '');
    };
    const ordinary = await fittedAfterTake(false);
    expect(ordinary, 'st01 fits a long title with an inline size').not.toBe('');
    expect(await fittedAfterTake(true)).toBe(ordinary);
  });

  test('ss21: continuous motion keeps running after a settled Take', async ({ page }) => {
    test.setTimeout(60_000);
    await page.goto('/first-paint/output?designs=ss21&settled=1');
    await page.waitForFunction(() => (window as unknown as { __stageReady?: boolean }).__stageReady);
    const frame = page.frames().find((f) => f !== page.mainFrame())!;
    await take(page, 'ss21', { t: 'play' });
    const root = () => frame.evaluate(() => Number(getComputedStyle(document.querySelector('.starting-soon')!).opacity)).catch(() => -1);
    await expect.poll(root, { timeout: 8_000 }).toBe(1);
    // Its loop and its countdown go on: the loop's own playhead moves (stage.motion leaves endless
    // motion out), and so does what the clock shows.
    const loop = () => frame.evaluate(() => {
      type Tween = { totalDuration(): number; totalTime(): number };
      const all = (window as unknown as { gsap: { globalTimeline: { getChildren(nested: boolean, tweens: boolean, timelines: boolean): Tween[] } } }).gsap.globalTimeline.getChildren(true, true, true);
      return all.filter((t) => t.totalDuration() > 1e9).reduce((sum, t) => sum + Math.round(t.totalTime() * 1000), 0);
    });
    const clock = () => frame.evaluate(() => document.querySelector('.starting-soon')!.textContent ?? '');
    const readings = [await loop()];
    const shown = [await clock()];
    for (let i = 0; i < 6; i++) {
      await page.waitForTimeout(400);
      readings.push(await loop());
      shown.push(await clock());
    }
    expect(new Set(readings).size, `playhead readings: ${readings.join(', ')}`).toBeGreaterThan(1);
    expect(new Set(shown).size, 'the countdown moves').toBeGreaterThan(1);
  });

  // The playhead above also moves on an animation with nothing left in it, so this reads the picture.
  test('ss21: an instant update leaves the screen breathing where it was, and Stop still ends it', async ({ page }) => {
    test.setTimeout(60_000);
    await page.goto('/first-paint/output?designs=ss21&settled=1');
    await page.waitForFunction(() => (window as unknown as { __stageReady?: boolean }).__stageReady);
    const frame = page.frames().find((f) => f !== page.mainFrame())!;
    await take(page, 'ss21', { t: 'play' });
    const root = () => frame.evaluate(() => Number(getComputedStyle(document.querySelector('.starting-soon')!).opacity)).catch(() => -1);
    await expect.poll(root, { timeout: 8_000 }).toBe(1);
    const seen = await frame.evaluate(async () => {
      const w = window as unknown as { noacgSnap(groups: unknown): void; noacgMachineState(): { groups: unknown } };
      const x = () => new DOMMatrix(getComputedStyle(document.querySelector('.starting-soon-ambient')!).transform).m41;
      const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
      const taken = [x()];
      await wait(900);
      taken.push(x());
      w.noacgSnap(w.noacgMachineState().groups);
      const updated = [x()];
      await wait(900);
      updated.push(x());
      return { taken, updated };
    });
    expect(Math.abs(seen.taken[1] - seen.taken[0]), 'it moves after a settled Take').toBeGreaterThan(0.2);
    expect(Math.abs(seen.updated[0] - seen.taken[1]), 'an instant update does not make it jump').toBeLessThan(0.05);
    expect(Math.abs(seen.updated[1] - seen.updated[0]), 'and it moves on').toBeGreaterThan(0.2);
    await take(page, 'ss21', { t: 'stop' });
    await expect.poll(root, { timeout: 8_000 }).toBe(0);
  });

  // An output that reloads mid-show restores what was on air with a snap on a fresh document. What
  // moves for as long as it is on air moves there too: it used to stand still until the next Take.
  for (const [design, moving] of [['ss21', '.starting-soon-ambient'], ['tk01', '#ticker-track']]) {
    test(`${design}: moves on after the output reloads, and Stop and a new Take still work (#4355)`, async ({ page }) => {
      test.setTimeout(60_000);
      await page.goto(`/first-paint/output?designs=${design}`);
      await page.waitForFunction(() => (window as unknown as { __stageReady?: boolean }).__stageReady);
      const frame = page.frames().find((f) => f !== page.mainFrame())!;
      await expect.poll(() => frame.evaluate((sel) => !!document.querySelector(sel), moving).catch(() => false)).toBe(true);
      const root = () => frame.evaluate(() => Number(getComputedStyle(document.querySelector((window as unknown as { NOACG_ANIM: { root: string } }).NOACG_ANIM.root)!).opacity)).catch(() => -1);
      const travel = () => frame.evaluate(async (sel) => {
        const x = () => new DOMMatrix(getComputedStyle(document.querySelector(sel)!).transform).m41;
        const from = x();
        await new Promise((r) => setTimeout(r, 900));
        return Math.abs(x() - from);
      }, moving);
      const snap = await frame.evaluate(() => {
        const g = (window as unknown as { noacgMachine: { groups: { id: string; defaultPath?: string[] }[] } }).noacgMachine.groups[0];
        return { [g.id]: (g.defaultPath ?? [])[0] };
      });
      await take(page, design, { t: 'snap', snap });
      await expect.poll(root, { timeout: 8_000 }).toBe(1);
      expect(await travel(), 'it moves after the reload').toBeGreaterThan(0.2);
      await take(page, design, { t: 'stop' });
      await expect.poll(root, { message: 'the Out ends', timeout: 8_000 }).toBe(0);
      await take(page, design, { t: 'play' });
      await expect.poll(root, { timeout: 8_000 }).toBe(1);
      await expect.poll(travel, { message: 'it moves after a new Take', timeout: 8_000 }).toBeGreaterThan(0.2);
    });
  }
});
