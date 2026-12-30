// runs on: dev server - swaps the /output boot script for a harness that imports /src modules
// A FOREIGN OGraf package on the stage (docs/OGRAF_ECOSYSTEM.md §3): the isolated player, the
// host document it loads, the ControlMessage -> OGraf call mapping, and the benign and hostile
// fixtures. The one spec that proves the boundary, and output-first-paint because the stage
// module is what the published graphics load through as well.
// covers: {src/preview/composeDocument.ts,src/assets/{hiddenTime,settleMotion}.ts,src/output/{stage.ts,foreignOgraf.ts,placeOnOutput.ts},src/control/ograf{Host.ts,Contract.ts},src/templates/shared/{animRuntime,animRuntimeLegacy}.ts,e2e/fixtures/foreign-ograf/**}
// AC-4 of docs/work-specs/obs-scenes/spec.md (a scene link's settled Take) is the last describe.

import { test, expect, type Frame, type Page } from '@playwright/test';
import { installDoor } from './_door';
import { HIDEABLE } from './_hidden';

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
import { reportedSnap, stepsBack } from '/src/control/outputRecovery.ts';
import { lt01 } from '/src/templates/lowerThirds/lt01.ts';
import { st01 } from '/src/templates/competition/results/st01.ts';
import { rs01 } from '/src/templates/competition/results/rs01.ts';
import { br01 } from '/src/templates/competition/results/br01.ts';
import { tt01 } from '/src/templates/competition/results/tt01.ts';
import { ss21 } from '/src/templates/startingSoon/ss21.ts';
import { tk01 } from '/src/templates/tickers/tk01.ts';
import { sb05 } from '/src/templates/scoreboards/sb05.ts';
import { dc01 } from '/src/templates/scoreboards/dc01.ts';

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

// And one whose moves start the next: an entrance, a card that clears itself five seconds after it, a
// "goal" of two parts, a count that a call on the timeline starts, and sounds. Every call is written down.
const chain = {
  create: () => ({
    ...lt01.create(),
    html: '<div id="card">On</div><div id="goal">GOAL</div><div id="after">1-0</div><div id="spin">~</div>',
    css: '#card, #goal, #after { opacity: 0; }',
    js: [
      'window.calls = []; window.heard = []; window.countFrom = 0;',
      'window.noacgSoundStart = function (s) { window.heard.push(s.mode); };',
      "gsap.to('#spin', { x: 100, duration: 1, repeat: -1, ease: 'none' });",
      'var leave = null;',
      "window.update = function (d) { window.calls.push('update'); if (JSON.parse(d).bad) throw new Error('bad'); };",
      "window.play = function () { window.calls.push('play'); window.takenAt = Date.now(); if (leave) leave.kill();",
      "  noacgSoundStart({ mode: 'one' });",
      "  gsap.timeline().fromTo('#card', { opacity: 0 }, { opacity: 1, duration: 1, ease: 'none' }).call(function () { window.countFrom = Date.now(); noacgSoundStart({ mode: 'one' }); noacgSoundStart({ mode: 'loop' }); });",
      "  leave = gsap.delayedCall(6, function () { gsap.to('#card', { opacity: 0, duration: 1 }); }); };",
      "window.stop = function () { window.calls.push('stop'); if (leave) leave.kill(); gsap.to('#card', { opacity: 0, duration: 1 }); };",
      "window.next = function () { window.calls.push('next'); gsap.to('#goal', { opacity: 1, duration: 1, onComplete: function () { gsap.to('#goal', { opacity: 0, duration: 1, delay: 2, onComplete: function () { gsap.to('#after', { opacity: 1, duration: 1 }); } }); } }); };",
    ].join(' '),
  }),
};
// The same with nothing endless in it: GSAP puts its clock to sleep when it has stood still for a while.
const idle = { create: () => { const t = chain.create(); return { ...t, js: t.js.replace(/gsap\\.to\\('#spin'[^;]*;/, '') }; } };

// Cards that leave by themselves after four seconds, each its own way, and two that wait to be sent off.
const card = (play) => ({ create: () => ({ ...lt01.create(), html: '<div id="s0">On</div>', css: '#s0 { opacity: 0; } @keyframes in { from { opacity: 0; } to { opacity: 1; } } @keyframes out { to { opacity: 0; } }', js: 'window.update = function () {}; window.play = function () { ' + play + ' };' }) });
const enter = "gsap.to('#s0', { opacity: 1, duration: 1 });";
const leaving = {
  timer: card(enter + "gsap.delayedCall(4, function () { gsap.to('#s0', { opacity: 0, duration: 0.3 }); });"),
  delay: card(enter + "gsap.to('#s0', { opacity: 0, duration: 0.3, delay: 4 });"),
  hold: card("gsap.timeline().to('#s0', { opacity: 1, duration: 0.8 }).to('#s0', { opacity: 0, duration: 0.3 }, 4.2);"),
  css: card("document.getElementById('s0').style.animation = 'in 1s both, out 0.3s 4.2s forwards';"),
  spacer: card("gsap.timeline().to('#s0', { opacity: 1, duration: 0.8 }).to({}, { duration: 3.4 }).to('#s0', { opacity: 0, duration: 0.3 });"),
  nested: card("gsap.timeline().add(gsap.timeline().to('#s0', { opacity: 1, duration: 0.2 }).to('#s0', { opacity: 0, duration: 0.3 }, 4.2)).add(gsap.to('#s0', { x: 9, duration: 0.2 }).timeScale(0.2), 0);"),
  paused: card("gsap.timeline().to('#s0', { opacity: 1, duration: 0.8 }).addPause().to('#s0', { opacity: 0, duration: 0.3 });"),
  parked: card("gsap.timeline({ paused: true }).to('#s0', { opacity: 0, duration: 0.3 });" + enter),
};

// As main.ts does: the page's code runs, so output.html need not open the page again.
window.__outputStarted?.();
const q = new URLSearchParams(location.search);
const variants = { lt01, st01, rs01, br01, tt01, ss21, tk01, sb05, dc01, drift, steps, chain, idle, ...leaving };
// ?designs=st01,lt01 names each graphic's design; without it, n copies of lt01.
const keys = q.get('designs') ? q.get('designs').split(',') : Array.from({ length: Number(q.get('n') || 1) }, () => 'lt01');
// The tower as the wizard makes it, with its machine. Loaded only for the test that presses it.
if (keys.includes('tower')) variants.tower = (await __noacgImport('/src/templates/catalog.ts')).variantById('tt01');
const graphics = [];
let design;
keys.forEach((id, i) => {
  design = variants[id].create({});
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
window.__reportedSnap = reportedSnap;
window.__states = {};
stage.onState((graphic, state) => { window.__states[graphic] = JSON.stringify(state); });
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
  await installDoor(page.context());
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

  test('an output started after an overtake lights the row of the outputs that stayed up (#4760)', async ({ page }) => {
    type Stage = { apply(g: string, m: unknown): void };
    const list = (...names: string[]) => names.map((name) => `${name} | +1.0`).join('\n');
    const order = list('BEN', 'ANNA', 'CARA');
    const opened = async () => {
      await page.goto('/first-paint/output?designs=tower');
      await page.waitForFunction(() => (window as unknown as { __stageReady?: boolean }).__stageReady);
    };
    const apply = (...msgs: unknown[]) =>
      page.evaluate((all) => { for (const m of all) (window as unknown as { __stage: Stage }).__stage.apply('tower', m); }, msgs);
    const lit = () => page.frames().find((f) => f !== page.mainFrame())!.evaluate(() => Array.from(document.querySelectorAll('.results-board-row-on .results-board-row-name'), (el) => el.textContent));
    await opened();
    await apply({ t: 'update', data: { f2: list('ANNA', 'BEN', 'CARA') } }, { t: 'play' });
    await page.evaluate(() => { const w = window as unknown as { __stage: unknown; __airWhenSettled(s: unknown): Promise<string> }; return w.__airWhenSettled(w.__stage); });
    await apply({ t: 'event', event: 'focus', payload: { f3: '1' } }, { t: 'update', data: { f2: order } });
    await expect.poll(lit).toEqual(['ANNA']);
    // The report as it travels: JSON, read by the boot's own rule.
    await motionOf(page, 'tower');
    const report = await page.evaluate(() => (window as unknown as { __states: Record<string, string> }).__states.tower);
    await opened();
    const pose = await page.evaluate((state) => (window as unknown as { __reportedSnap(r: unknown): unknown }).__reportedSnap({ state: JSON.parse(state) }), report);
    const data = { f2: order, f3: '1' };
    await apply({ t: 'update', data }, pose, { t: 'update', data });
    await expect.poll(lit).toEqual(['ANNA']);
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

  /** The opacities each frame since recording began drew, for the elements of a hand-written graphic. */
  const opacities = async (frame: Frame) => (await drawn(frame)).prints.map((print) => print.split(';').slice(0, 4).map((el) => Number(el.split('|')[0])));

  test('a graphic a rebuilt PROGRAM plays in comes back on its step, and the next live Take plays (#5019)', async ({ page }) => {
    await page.goto('/first-paint/output?designs=steps');
    await page.waitForFunction(() => (window as unknown as { __stageReady?: boolean }).__stageReady);
    const frame = await recordFrames(page);
    await take(page, 'steps', { t: 'play', settled: true });
    for (let i = 0; i < 2; i += 1) await take(page, 'steps', { t: 'next', after: 3000, settled: true });
    await expect.poll(async () => (await opacities(frame)).at(-1)).toEqual([0, 0, 1, 0]);
    await page.waitForTimeout(500);
    expect((await opacities(frame)).flat().filter((o) => o !== 0 && o !== 1), 'nothing was seen on its way').toEqual([]);
    await take(page, 'steps', { t: 'play' });
    await expect.poll(async () => (await opacities(frame)).some(([first]) => first > 0 && first < 1), { message: 'a press plays its entrance' }).toBe(true);
  });

  test('a card that leaves by itself stays for its time after a settled Take, and a parked exit stays parked (#5019)', async ({ page }) => {
    const ways = ['timer', 'delay', 'hold', 'css', 'spacer', 'nested', 'paused', 'parked'];
    await page.goto(`/first-paint/output?designs=${ways.join(',')}&settled=1`);
    await page.waitForFunction(() => (window as unknown as { __stageReady?: boolean }).__stageReady);
    await page.evaluate(() => (window as unknown as { __stage: { whenLoaded(): Promise<void> } }).__stage.whenLoaded());
    for (const way of ways) await take(page, way, { t: 'play' });
    const frames = page.frames().filter((f) => f !== page.mainFrame());
    const shown = async () => Object.fromEntries(await Promise.all(frames.map(async (f, i) => [ways[i], await f.evaluate(() => Number(getComputedStyle(document.getElementById('s0')!).opacity))])));
    await page.waitForTimeout(800);
    expect(await shown(), 'up at once, and still up').toEqual({ timer: 1, delay: 1, hold: 1, css: 1, spacer: 1, nested: 1, paused: 1, parked: 1 });
    await expect.poll(shown, { timeout: 8_000 }).toEqual({ timer: 0, delay: 0, hold: 0, css: 0, spacer: 0, nested: 0, paused: 1, parked: 1 });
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

/**
 * AN OUTPUT THAT WAS HIDDEN COMES BACK (#4619). An OBS source whose scene is not shown, or a minimised
 * window, says `hidden` and gets no animation frames, while commands still arrive. Everything they
 * started used to wait there and play at the return, on air: graphics taken off minutes ago, one after
 * another. The return is read in the page's own `visibilitychange`, before any new frame, so "never in
 * one frame" is a fact about what the first frame would draw, not a picture that might fall between.
 */
test.describe('the /output shell, hidden and shown again', () => {
  let harness: { swapped: boolean };

  type W = { __hide(on: boolean, silent?: boolean): void; __pass(ms: number): void; gsap: { globalTimeline: { time(): number }; ticker: { time: number } }; calls: string[]; heard: string[]; countFrom: number; takenAt: number };
  type Stage = { apply(g: string, m: unknown): void; whenLoaded(): Promise<void> };

  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 480, height: 270 });
    await page.addInitScript(HIDEABLE);
    harness = await mountHarness(page);
  });

  test.afterEach(() => {
    expect(harness.swapped, 'the /output shell still loads its boot module the way this spec swaps').toBe(true);
  });

  async function open(page: Page, designs: string) {
    await page.goto(`/first-paint/output?designs=${designs}`);
    await page.waitForFunction(() => (window as unknown as { __stageReady?: boolean }).__stageReady, undefined, { polling: 50 });
    await page.evaluate(() => (window as unknown as { __stage: Stage }).__stage.whenLoaded());
    const docs = new Map<string, Frame>();
    for (const f of page.frames()) if (f !== page.mainFrame()) docs.set((await (await f.frameElement()).getAttribute('title')) ?? '', f);
    const doc = (key: string) => docs.get(key)!;
    const each = async (run: (f: Frame) => Promise<unknown>) => { for (const f of page.frames()) await run(f); };
    return {
      doc,
      hide: () => each((f) => f.evaluate(() => (window as unknown as W).__hide(true))),
      pass: (ms: number) => each((f) => f.evaluate((ms) => (window as unknown as W).__pass(ms), ms)),
      /** Commands, each run in its document before this answers. */
      send: async (key: string, ...msgs: unknown[]) => {
        await page.evaluate(([k, list]) => { for (const m of list as unknown[]) (window as unknown as { __stage: Stage }).__stage.apply(k as string, m); }, [key, msgs] as const);
        await motionOf(page, key);
      },
      /** Show the page and read, in the same task, what each graphic's first frame will draw. */
      show: async (read: (id: string) => number = drawnOpacity) => {
        const out: Record<string, number> = {};
        for (const [key, f] of docs) {
          out[key] = await f.evaluate(([src]) => {
            (window as unknown as W).__hide(false);
            return (new Function(`return (${src})`)() as (id: string) => number)('');
          }, [String(read)] as const);
        }
        await page.evaluate(() => (window as unknown as W).__hide(false));
        return out;
      },
    };
  }

  /** The most any text or panel of the document draws: 0 is a graphic with nothing on screen. */
  function drawnOpacity(): number {
    let most = 0;
    document.querySelectorAll('body *').forEach((el) => {
      if (/^(SCRIPT|STYLE)$/.test(el.tagName) || (el as HTMLElement).offsetWidth === 0) return;
      let shown = 1;
      for (let at: Element | null = el; at; at = at.parentElement) {
        const css = getComputedStyle(at);
        if (css.visibility === 'hidden' || css.display === 'none') shown = 0;
        shown *= Number(css.opacity);
      }
      most = Math.max(most, shown);
    });
    return Math.round(most * 100) / 100;
  }
  const parts = (f: Frame) => f.evaluate(() => Object.fromEntries(['card', 'goal', 'after'].map((id) => [id, Math.round(Number(getComputedStyle(document.getElementById(id)!).opacity) * 100) / 100])));
  const running = (f: Frame) => f.evaluate(() => {
    type Kid = { isActive(): boolean; duration(): number; totalDuration(): number };
    return (window as unknown as { gsap: { globalTimeline: { getChildren(a: boolean, b: boolean, c: boolean): Kid[] } } }).gsap.globalTimeline.getChildren(false, true, true).filter((k) => k.isActive() && k.duration() > 0 && k.totalDuration() < 1e9).length;
  });

  test('what went off while hidden is not in one frame, and what is on stands there finished', async ({ page }) => {
    const out = await open(page, 'lt01,st01,rs01,br01');
    await out.send('lt01', { t: 'play' });
    await out.send('br01', { t: 'play' });
    await page.waitForTimeout(2_500);
    const onAir = await out.doc('br01').evaluate(() => document.body.innerHTML);
    await out.hide();
    await out.send('lt01', { t: 'stop' });
    await out.pass(60_000);
    await out.send('st01', { t: 'play' });
    await out.pass(60_000);
    await out.send('st01', { t: 'stop' });
    await out.send('rs01', { t: 'play' });
    await out.pass(60_000);
    expect(await out.show()).toEqual({ lt01: 0, st01: 0, rs01: 1, br01: 1 });
    for (const key of ['lt01', 'st01', 'rs01', 'br01']) expect(await running(out.doc(key)), `${key}: nothing with an end still runs`).toBe(0);
    expect(await out.doc('br01').evaluate(() => document.body.innerHTML), 'the graphic on air throughout was not touched').toBe(onAir);
    // And it stays so.
    await page.waitForTimeout(600);
    for (const key of ['lt01', 'st01']) expect(await out.doc(key).evaluate(drawnOpacity), `${key} later`).toBe(0);
  });

  test('a Take from just before the return is part way, and one after it plays its entrance', async ({ page }) => {
    const out = await open(page, 'chain');
    await out.hide();
    await out.pass(120_000);
    // Posted, not waited for: a hidden page's timers are slow, and this is about the last 0.4 s.
    await page.evaluate(() => (window as unknown as { __stage: Stage }).__stage.apply('chain', { t: 'play' }));
    await expect.poll(() => out.doc('chain').evaluate(() => (window as unknown as W).calls), { intervals: [20] }).toEqual(['play']);
    await out.pass(400);
    await out.show();
    const card = (await parts(out.doc('chain'))).card;
    expect(card, 'the entrance is about 0.4 s in').toBeGreaterThan(0.3);
    expect(card).toBeLessThan(0.95);
    await expect.poll(async () => (await parts(out.doc('chain'))).card, { timeout: 5_000 }).toBe(1);
    await out.send('chain', { t: 'stop' });
    await expect.poll(async () => (await parts(out.doc('chain'))).card, { timeout: 5_000 }).toBe(0);
    await out.send('chain', { t: 'play' });
    expect((await parts(out.doc('chain'))).card, 'a Take on a shown page starts from nothing').toBeLessThan(0.5);
  });

  test('what a move starts at its end has its own time: a goal of parts, a card that clears itself, a count', async ({ page }) => {
    const out = await open(page, 'chain');
    const doc = out.doc('chain');
    await out.hide();
    const taken = await doc.evaluate(() => Date.now());
    await out.send('chain', { t: 'play' }, { t: 'next' });
    await out.pass(1_000);
    // Read by the state reply, which every command brings up to its own time.
    await motionOf(page, 'chain');
    expect(await parts(doc), 'the goal is up').toMatchObject({ card: 1, goal: 1, after: 0 });
    await out.pass(3_600_000);
    await out.show();
    expect(await parts(doc), 'the goal is over, its result stands, the card has cleared itself').toEqual({ card: 0, goal: 0, after: 1 });
    expect(await running(doc)).toBe(0);
    const from = await doc.evaluate(() => (window as unknown as W).countFrom);
    expect(from - taken, 'the count started a second after the Take, not at the return').toBeGreaterThan(900);
    expect(from - taken).toBeLessThan(1_700);
    expect(await doc.evaluate(() => (window as unknown as W).calls), 'each command ran once, in order').toEqual(['play', 'next']);
    expect(await doc.evaluate(() => Math.abs(Date.now() - new Date().getTime())), 'the wall clock is the real one again').toBeLessThan(50);
  });

  test('a step that waited for the entrance is taken when that ended, not at the return', async ({ page }) => {
    const out = await open(page, 'chain');
    await out.hide();
    await page.evaluate(() => { for (const m of [{ t: 'play' }, { t: 'next', after: 5_000 }]) (window as unknown as { __stage: Stage }).__stage.apply('chain', m); });
    await expect.poll(() => out.doc('chain').evaluate(() => (window as unknown as W).calls.length), { intervals: [20] }).toBeGreaterThan(0);
    await out.pass(60_000);
    await out.show();
    expect(await parts(out.doc('chain'))).toEqual({ card: 0, goal: 0, after: 1 });
    expect(await out.doc('chain').evaluate(() => (window as unknown as W).calls)).toEqual(['play', 'next']);
  });

  test('a one-shot sound long past is not played at the return, a loop still is', async ({ page }) => {
    const out = await open(page, 'chain');
    await out.hide();
    await out.send('chain', { t: 'play' });
    await out.pass(4_000);
    await out.show();
    expect(await out.doc('chain').evaluate(() => (window as unknown as W).heard)).toEqual(['one', 'loop']);
  });

  test('hidden and shown over and over, the animation clock neither runs ahead nor falls back', async ({ page }) => {
    const out = await open(page, 'chain');
    const doc = out.doc('chain');
    const drift = await doc.evaluate(async () => {
      const w = window as unknown as W;
      const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
      const from = { wall: Date.now(), at: w.gsap.globalTimeline.time() };
      let last = from.at;
      let back = 0;
      for (let i = 0; i < 12; i++) {
        w.__hide(true);
        w.__pass(i % 3 === 0 ? 40 : i % 3 === 1 ? 300 : 5_000);
        // A second thing that hears of the change twice, and a command meanwhile, change nothing.
        document.dispatchEvent(new Event('visibilitychange'));
        w.__hide(false);
        await wait(70);
        const at = w.gsap.globalTimeline.time();
        if (at < last) back += 1;
        last = at;
      }
      await wait(100);
      return { back, off: Math.round((w.gsap.globalTimeline.time() - from.at) * 1000 - (Date.now() - from.wall)) };
    });
    expect(drift.back).toBe(0);
    expect(Math.abs(drift.off), `off by ${drift.off} ms`).toBeLessThan(250);
  });

  for (const away of [300, 450, 600]) {
    test(`a graphic on its way in stands where it should after ${away} ms away`, async ({ page }) => {
      const out = await open(page, 'chain');
      const doc = out.doc('chain');
      const off = await doc.evaluate(async (away) => {
        const w = window as unknown as W & { play(): void };
        const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
        const card = () => Number(getComputedStyle(document.getElementById('card')!).opacity);
        w.play();
        await wait(200);
        const from = { wall: Date.now(), card: card() };
        w.__hide(true);
        for (const t = performance.now(); performance.now() - t < away;);
        w.__hide(false);
        await wait(60);
        return Math.round((card() - from.card) * 1000 - (Date.now() - from.wall));
      }, away);
      expect(Math.abs(off), `the entrance is off by ${off} ms`).toBeLessThan(120);
    });
  }

  /** How far the entrance is behind the time since its Take, in ms, in the frame after a slow first one. */
  const behindAfterFrame = (f: Frame, slowMs: number) => f.evaluate(async (slowMs) => {
    const w = window as unknown as W;
    w.__hide(false);
    for (const t = performance.now(); performance.now() - t < slowMs;);
    const frame = () => new Promise((r) => requestAnimationFrame(r));
    await frame();
    const at = Date.now();
    await new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage(0); });
    return Math.round(at - w.takenAt - Number(getComputedStyle(document.getElementById('card')!).opacity) * 1000);
  }, slowMs);

  test('a Take just before the return on a graphic that had stood still is not counted twice in the first frame', async ({ page }) => {
    const out = await open(page, 'idle');
    const doc = out.doc('idle');
    await expect.poll(() => doc.evaluate(() => (window as unknown as W).gsap.globalTimeline.time()), { timeout: 10_000 }).toBeGreaterThan(0);
    await page.waitForTimeout(3_500);
    await out.hide();
    await out.pass(60_000);
    await page.evaluate(() => (window as unknown as { __stage: Stage }).__stage.apply('idle', { t: 'play' }));
    await expect.poll(() => doc.evaluate(() => (window as unknown as W).calls), { intervals: [20] }).toEqual(['play']);
    await doc.evaluate(() => { const at = (window as unknown as W).takenAt; while (Date.now() - at < 350); });
    const behind = await behindAfterFrame(doc, 0);
    expect(Math.abs(behind), `the entrance is ${behind} ms behind`).toBeLessThan(100);
  });

  test('away just under half a second with a slow first frame loses no time', async ({ page }) => {
    const out = await open(page, 'chain');
    const doc = out.doc('chain');
    await doc.evaluate(async () => {
      const w = window as unknown as W & { play(): void };
      w.play();
      await new Promise((r) => setTimeout(r, 150));
      w.__hide(true);
      for (const t = performance.now(); performance.now() - t < 450;);
    });
    const behind = await behindAfterFrame(doc, 80);
    expect(Math.abs(behind), `the entrance is ${behind} ms behind`).toBeLessThan(100);
  });

  test('a count that starts with the Take starts at the Take, however long the page is not looked at', async ({ page }) => {
    const out = await open(page, 'idle');
    const doc = out.doc('idle');
    await doc.evaluate(() => {
      type G = { timeline(): { call(run: () => void): { to(what: string, vars: object): void } }; delayedCall(s: number, run: () => void): void; to(what: string, vars: object): void };
      const w = window as unknown as W & { play(): void; noacgSoundStart(s: unknown): void; gsap: G };
      w.play = () => {
        w.takenAt = Date.now();
        w.gsap.timeline().call(() => { w.countFrom = Date.now(); w.noacgSoundStart({ mode: 'one' }); }).to('#card', { opacity: 1, duration: 1 });
        // Nothing looks at the page for the next minute.
        w.__pass(60_000);
      };
    });
    await out.hide();
    await page.evaluate(() => (window as unknown as { __stage: Stage }).__stage.apply('idle', { t: 'play' }));
    await expect.poll(() => doc.evaluate(() => (window as unknown as W).takenAt), { intervals: [20] }).toBeGreaterThan(0);
    await out.show();
    const got = await doc.evaluate(() => { const w = window as unknown as W; return { late: w.countFrom - w.takenAt, heard: w.heard }; });
    expect(got.late).toBeLessThan(120);
    expect(got.heard).toEqual([]);
  });

  test('a move that another starts right after a command keeps its time in a short absence', async ({ page }) => {
    const out = await open(page, 'idle');
    const doc = out.doc('idle');
    await doc.evaluate(() => {
      type G = { delayedCall(s: number, run: () => void): void; to(what: string, vars: object): void };
      const w = window as unknown as W & { play(): void; gsap: G };
      w.play = () => { w.takenAt = Date.now(); w.gsap.delayedCall(0.02, () => w.gsap.to('#card', { opacity: 1, duration: 1, ease: 'none' })); };
    });
    await out.hide();
    await page.evaluate(() => (window as unknown as { __stage: Stage }).__stage.apply('idle', { t: 'play' }));
    const behind = await doc.evaluate(async () => {
      const w = window as unknown as W;
      while (!w.takenAt) await new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage(0); });
      while (Date.now() - w.takenAt < 480);
      w.__hide(false);
      return Math.round(Date.now() - w.takenAt - 20 - Number(getComputedStyle(document.getElementById('card')!).opacity) * 1000);
    });
    expect(Math.abs(behind), `the move is ${behind} ms behind`).toBeLessThan(60);
  });

  test('the sound of a countdown that ran out long before the return is not played', async ({ page }) => {
    const out = await open(page, 'chain');
    const doc = out.doc('chain');
    await doc.evaluate(() => {
      const w = window as unknown as Record<string, unknown> & { heard: string[]; noacgSoundStart(s: unknown): void };
      w.clockTimer = 1;
      w.clockDeadline = Date.now() + 5_000;
      w.tickClock = () => { if (w.clockTimer && Date.now() >= (w.clockDeadline as number)) { w.clockTimer = null; w.heard.push('ran out'); w.noacgSoundStart({ mode: 'one' }); } };
    });
    await out.hide();
    await out.pass(60_000);
    await out.show();
    expect(await doc.evaluate(() => (window as unknown as W).heard)).toEqual(['ran out']);
  });

  test('timers keep their time deep in a long absence, behind a loop and one after another', async ({ page }) => {
    const out = await open(page, 'idle');
    const doc = out.doc('idle');
    await doc.evaluate(() => {
      type T = { to(what: string, vars: object, at?: number): T; call(run: () => void, args?: null, at?: number): T };
      const w = window as unknown as W & { play(): void; fired: number[]; gsap: { timeline(): T; delayedCall(s: number, run: () => void): void } };
      w.fired = [];
      const mark = () => w.fired.push(Math.round((Date.now() - w.takenAt) / 100) / 10);
      // State B, half an hour in: an endless loop beside a call at the end of its entrance, which starts a timer.
      w.play = () => { w.takenAt = Date.now(); w.gsap.delayedCall(1800, () => {
        mark();
        w.gsap.timeline().to('#spin', { x: 5, duration: 1, repeat: -1 }, 0).call(() => { mark(); w.gsap.delayedCall(5, mark); }, null, 2);
      }); };
    });
    await out.hide();
    await page.evaluate(() => (window as unknown as { __stage: Stage }).__stage.apply('idle', { t: 'play' }));
    await expect.poll(() => doc.evaluate(() => (window as unknown as W).takenAt), { intervals: [20] }).toBeGreaterThan(0);
    await out.pass(3_600_000);
    await out.show();
    expect(await doc.evaluate(() => (window as unknown as { fired: number[] }).fired)).toEqual([1800, 1802, 1807]);
  });

  test('a step that waited, and an Out behind it, make no sound at the return', async ({ page }) => {
    const out = await open(page, 'chain');
    const doc = out.doc('chain');
    await doc.evaluate(() => {
      const w = window as unknown as W & { next(): void; stop(): void; noacgSoundStart(s: unknown): void; at: number[] };
      w.at = [];
      w.next = () => { w.at.push(Date.now()); w.noacgSoundStart({ mode: 'step' }); };
      w.stop = () => { w.at.push(Date.now()); w.noacgSoundStart({ mode: 'out' }); };
    });
    await out.hide();
    await page.evaluate(() => { for (const m of [{ t: 'play' }, { t: 'next', after: 5_000 }, { t: 'stop' }]) (window as unknown as { __stage: Stage }).__stage.apply('chain', m); });
    await expect.poll(() => doc.evaluate(() => (window as unknown as W).calls.length), { intervals: [20] }).toBeGreaterThan(0);
    await out.pass(60_000);
    await out.show();
    const got = await doc.evaluate(() => { const w = window as unknown as W & { at: number[] }; return { heard: w.heard, step: w.at[0] - w.takenAt, ran: w.at.length }; });
    expect(got.ran).toBe(2);
    expect(got.heard.filter((mode) => mode === 'step' || mode === 'out')).toEqual([]);
    expect(got.step, 'the step ran when the entrance had ended').toBeLessThan(3_000);
  });

  test('what a graphic\'s own timer sends its machine while hidden starts then, not at the last command', async ({ page }) => {
    const out = await open(page, 'idle');
    const doc = out.doc('idle');
    await doc.evaluate(() => {
      const w = window as unknown as W & { noacgDispatch(): void; gsap: { to(what: string, vars: object): void } };
      w.noacgDispatch = () => { w.takenAt = Date.now(); w.gsap.to('#card', { opacity: 1, duration: 100, ease: 'none' }); };
    });
    await out.hide();
    await motionOf(page, 'idle');
    await out.pass(60_000);
    await doc.evaluate(() => (window as unknown as { noacgDispatch(): void }).noacgDispatch());
    await out.pass(10_000);
    await out.show();
    const card = await doc.evaluate(() => Number(getComputedStyle(document.getElementById('card')!).opacity));
    expect(card).toBeGreaterThan(0.09);
    expect(card).toBeLessThan(0.15);
  });

  test('the clock set back while a command waits moves nothing by the difference', async ({ page }) => {
    const out = await open(page, 'chain');
    const doc = out.doc('chain');
    await out.hide();
    await page.evaluate(() => { for (const m of [{ t: 'play' }, { t: 'next', after: 5_000 }, { t: 'update', data: { f0: 'x' } }]) (window as unknown as { __stage: Stage }).__stage.apply('chain', m); });
    await expect.poll(() => doc.evaluate(() => (window as unknown as W).calls.length), { intervals: [20] }).toBeGreaterThan(0);
    await out.pass(-3_600_000);
    await page.waitForTimeout(2_500);
    await out.show();
    expect((await parts(doc)).card, 'the card that clears itself after six seconds is still up').toBe(1);
  });

  test('a computer whose clock is set back while the page is hidden still shows only what is on', async ({ page }) => {
    const out = await open(page, 'lt01,rs01');
    await out.send('lt01', { t: 'play' });
    await page.waitForTimeout(1_500);
    await out.hide();
    await out.pass(60_000);
    await out.send('lt01', { t: 'stop' });
    await out.pass(-3_600_000);
    await out.send('rs01', { t: 'play' });
    await page.waitForTimeout(3_000);
    expect(await out.show()).toEqual({ lt01: 0, rs01: 1 });
  });

  test('a page that opens hidden shows its graphics finished when it is first seen', async ({ page }) => {
    await page.addInitScript(() => { (window as unknown as { __startHidden: boolean }).__startHidden = true; });
    // The one above runs after HIDEABLE has read it, so HIDEABLE runs again behind it.
    await page.addInitScript(HIDEABLE);
    const out = await open(page, 'lt01,rs01');
    await out.send('lt01', { t: 'play' });
    await out.send('rs01', { t: 'play' });
    await out.pass(60_000);
    await out.send('lt01', { t: 'stop' });
    await out.pass(60_000);
    expect(await out.show()).toEqual({ lt01: 0, rs01: 1 });
  });

  test('a page that stalls while it is shown is left alone', async ({ page }) => {
    const out = await open(page, 'chain');
    const doc = out.doc('chain');
    // Four seconds with no frame and no word that the page is hidden, then the Take plays from its start.
    await doc.evaluate(() => (window as unknown as W).__hide(true, true));
    await page.evaluate(() => (window as unknown as { __stage: Stage }).__stage.apply('chain', { t: 'play' }));
    await expect.poll(() => doc.evaluate(() => (window as unknown as W).calls), { timeout: 5_000 }).toEqual(['play']);
    await out.pass(4_000);
    await doc.evaluate(() => (window as unknown as W).__hide(false, true));
    await page.waitForTimeout(60);
    expect((await parts(doc)).card).toBeLessThan(0.6);
  });

  test('an hour behind a ticker, a holding screen and a card with a fault costs no noticeable time', async ({ page }) => {
    const out = await open(page, 'tk01,ss21,chain');
    for (const key of ['tk01', 'ss21', 'chain']) await out.send(key, { t: 'play' });
    await page.waitForTimeout(1_500);
    await out.hide();
    await out.pass(1_800_000);
    await out.send('chain', { t: 'update', data: { bad: 'x' } }, { t: 'stop' });
    await out.pass(1_800_000);
    const took: Record<string, number> = {};
    for (const key of ['tk01', 'ss21', 'chain']) {
      took[key] = await out.doc(key).evaluate(() => { const t = performance.now(); (window as unknown as W).__hide(false); return Math.round(performance.now() - t); });
    }
    for (const key of Object.keys(took)) expect(took[key], `${key}: ${JSON.stringify(took)} ms`).toBeLessThan(1_000);
    expect((await parts(out.doc('chain'))).card).toBe(0);
    expect(await out.doc('tk01').evaluate(drawnOpacity)).toBe(1);
    expect(await out.doc('ss21').evaluate(drawnOpacity)).toBe(1);
  });

  // READ FROM THE LOG AFTER THE RETURN (stage.ts `lateRows`): commands sent while the page was hidden,
  // which reach it only now.
  type Late = { lateRows(run: (sentAt: (at: number | null) => void) => void): void; apply(g: string, m: unknown): void };
  /** Hand over one read: each row with how long ago it was sent, null for one that is not late. */
  const read = (page: Page, rows: [string, number | null, unknown][]) => page.evaluate((rows) => {
    const stage = (window as unknown as { __stage: Late }).__stage;
    stage.lateRows((sentAt) => { for (const [key, ago, msg] of rows) { sentAt(ago === null ? null : Date.now() - ago); stage.apply(key, msg); } });
  }, rows);
  /** The most each part of the document drew in any frame from now on. */
  const watch = (f: Frame) => f.evaluate(() => {
    const w = window as unknown as { most: Record<string, number> };
    w.most = {};
    const look = () => {
      for (const id of ['card', 'goal', 'after']) w.most[id] = Math.max(w.most[id] ?? 0, Math.round(Number(getComputedStyle(document.getElementById(id)!).opacity) * 100) / 100);
      requestAnimationFrame(() => setTimeout(look, 0));
    };
    requestAnimationFrame(() => setTimeout(look, 0));
  });
  const most = (f: Frame) => f.evaluate(() => (window as unknown as { most: Record<string, number> }).most);

  test('late: an Out from a minute ago is gone at once, a Take from then stands finished, one from just now is part way', async ({ page }) => {
    const out = await open(page, 'lt01,rs01,chain');
    await out.send('lt01', { t: 'play' });
    await page.waitForTimeout(2_000);
    await read(page, [['lt01', 60_000, { t: 'stop' }], ['rs01', 50_000, { t: 'play' }], ['chain', 400, { t: 'play' }]]);
    for (const key of ['lt01', 'rs01', 'chain']) await motionOf(page, key);
    expect(await out.doc('lt01').evaluate(drawnOpacity)).toBe(0);
    expect(await running(out.doc('lt01'))).toBe(0);
    expect(await out.doc('rs01').evaluate(drawnOpacity)).toBe(1);
    expect(await running(out.doc('rs01'))).toBe(0);
    const card = (await parts(out.doc('chain'))).card;
    expect(card).toBeGreaterThan(0.35);
    expect(card).toBeLessThan(0.95);
  });

  test('late: a Take, a step and an Out in one read draw nothing at all', async ({ page }) => {
    const out = await open(page, 'chain');
    await watch(out.doc('chain'));
    await read(page, [['chain', 60_000, { t: 'update', data: { a: '1' } }], ['chain', 60_000, { t: 'play' }], ['chain', 50_000, { t: 'next' }], ['chain', 5_000, { t: 'stop' }]]);
    await page.waitForTimeout(700);
    expect(await most(out.doc('chain'))).toEqual({ card: 0, goal: 0, after: 1 });
    expect(await out.doc('chain').evaluate(() => (window as unknown as W).calls)).toEqual(['update', 'play', 'next', 'stop']);
  });

  test('late: what was on its way already keeps its time', async ({ page }) => {
    const out = await open(page, 'chain');
    const doc = out.doc('chain');
    await out.send('chain', { t: 'play' });
    await page.waitForTimeout(1_500);
    // The ticker's place just before and just after, in one task each: a jump would show as more than the time between.
    await doc.evaluate(() => {
      const w = window as unknown as { kid: { time(): number }; gsap: { getTweensOf(s: string): { totalTime(): number }[] }; next(): void; jump: number };
      const roll = w.gsap.getTweensOf('#spin')[0];
      const next = w.next;
      const from = performance.now();
      const was = roll.totalTime();
      w.next = function () { next(); setTimeout(() => { w.jump = Math.abs(roll.totalTime() - was - (performance.now() - from) / 1000); }, 0); };
    });
    await read(page, [['chain', 60_000, { t: 'next' }]]);
    await motionOf(page, 'chain');
    expect(await parts(doc), 'the goal is over and its result stands; the card is still up').toEqual({ card: 1, goal: 0, after: 1 });
    await expect.poll(() => doc.evaluate(() => (window as unknown as { jump: number }).jump)).toBeLessThan(0.1);
    // It clears itself six seconds after its Take, no sooner and no later.
    await page.waitForTimeout(2_000);
    expect((await parts(doc)).card).toBe(1);
    await expect.poll(async () => (await parts(doc)).card, { timeout: 5_000 }).toBe(0);
  });

  test('late: an exit that a late Out lets go on, or turns round, ends at its own time', async ({ page }) => {
    const out = await open(page, 'chain');
    const doc = out.doc('chain');
    await doc.evaluate(() => {
      type T = { play(): T; reverse(): T; progress(p: number): T };
      const w = window as unknown as W & { play(): void; stop(): void; next(): void; gsap: { fromTo(s: string, a: object, b: object): T; to(s: string, v: object): T } };
      const leave = w.gsap.fromTo('#card', { opacity: 1 }, { opacity: 0, duration: 1, paused: true, immediateRender: false });
      let goal: T | null = null;
      w.play = () => { w.gsap.to('#card', { opacity: 1, duration: 0.1 }); goal = w.gsap.to('#goal', { opacity: 1, duration: 0.1 }); };
      w.stop = () => { leave.play(); goal!.reverse(); };
    });
    await out.send('chain', { t: 'play' });
    await page.waitForTimeout(500);
    await read(page, [['chain', 30_000, { t: 'stop' }]]);
    await motionOf(page, 'chain');
    expect(await parts(doc)).toEqual({ card: 0, goal: 0, after: 0 });
  });

  test('late: a match clock and a debate clock that run show the time it is now', async ({ page }) => {
    const out = await open(page, 'sb05,dc01');
    await out.doc('sb05').evaluate(() => {
      const w = window as unknown as { update(d: string): void; startMatchClock(): void; paintMatchClock(): void; matchClockAt: number; matchClockEl(): HTMLElement };
      w.update(JSON.stringify({ [w.matchClockEl().id]: '10:00' }));
      w.startMatchClock();
      w.matchClockAt -= 300_000;
      w.paintMatchClock();
    });
    const clock = () => out.doc('sb05').evaluate(() => (window as unknown as { matchClockEl(): HTMLElement }).matchClockEl().textContent);
    const field = await out.doc('sb05').evaluate(() => (window as unknown as { matchClockEl(): HTMLElement }).matchClockEl().id);
    expect(await clock()).toMatch(/^15:0\d$/);
    // The rest of the data resent a minute ago, the clock's own stale text with it.
    await read(page, [['sb05', 60_000, { t: 'update', data: { [field]: '10:00' } }]]);
    await motionOf(page, 'sb05');
    expect(await clock()).toMatch(/^15:0\d$/);

    type Debate = { debateActive: string; debateTimer: number; debateDeadline: number; debateTick(): void; debatePaint(s: string, n: number): void; debateClockEl(s: string): HTMLElement; update(d: string): void };
    const doc = out.doc('dc01');
    await doc.evaluate(() => {
      const w = window as unknown as Debate;
      w.debateActive = 'a';
      w.debateDeadline = Date.now() + 200_000;
      w.debateTimer = 1e9;
      w.debateTick();
      // What a late command that draws the clock does: it draws it at its own time.
      const update = w.update;
      w.update = (d) => { update(d); w.debateTick(); };
    });
    await read(page, [['dc01', 60_000, { t: 'update', data: {} }]]);
    await motionOf(page, 'dc01');
    expect(await doc.evaluate(() => (window as unknown as Debate).debateClockEl('a').textContent)).toMatch(/^03:(20|1\d)$/);
  });

  test('late: a crawl that new values build again goes on from where it was, and a number they roll has ended', async ({ page }) => {
    const out = await open(page, 'chain');
    const doc = out.doc('chain');
    await doc.evaluate(() => {
      const w = window as unknown as W & { update(): void; gsap: { killTweensOf(s: string): void; to(s: string, v: object): void } };
      w.update = () => {
        w.gsap.killTweensOf('#spin');
        w.gsap.to('#spin', { x: '+=1000', duration: 100, ease: 'none', repeat: -1 });
        w.gsap.to('#card', { opacity: 1, duration: 1 });
      };
    });
    await read(page, [['chain', 60_000, { t: 'update', data: { a: '1' } }]]);
    await motionOf(page, 'chain');
    expect((await parts(doc)).card).toBe(1);
    expect(await doc.evaluate(() => new DOMMatrix(getComputedStyle(document.getElementById('spin')!).transform).m41), 'at most 100 from its loop, and a moment on').toBeLessThan(130);
    // A step with a loop of its own, and values right behind it: the step is over, not part way.
    await doc.evaluate(() => {
      type T = { to(s: string, v: object, at?: number): T };
      const w = window as unknown as W & { next(): void; gsap: { timeline(): T } };
      w.next = () => { w.gsap.timeline().to('#goal', { opacity: 1, duration: 1 }, 0).to('#goal', { x: 9, duration: 1, repeat: -1 }, 1); };
    });
    await read(page, [['chain', 60_000, { t: 'next' }], ['chain', 59_800, { t: 'update', data: { a: '2' } }]]);
    await motionOf(page, 'chain');
    expect((await parts(doc)).goal).toBe(1);
  });

  test('late: a parked exit that a callback lets go, seconds after a late command, ends at its own time', async ({ page }) => {
    const out = await open(page, 'chain');
    const doc = out.doc('chain');
    await doc.evaluate(() => {
      const w = window as unknown as W & { next(): void; gsap: { fromTo(s: string, a: object, b: object): { play(): void }; set(s: string, v: object): void; delayedCall(n: number, f: () => void): void } };
      const leave = w.gsap.fromTo('#card', { opacity: 1 }, { opacity: 0, duration: 1, paused: true, immediateRender: false });
      w.gsap.set('#card', { opacity: 1 });
      w.next = () => { w.gsap.delayedCall(5, () => leave.play()); };
    });
    await read(page, [['chain', 30_000, { t: 'next' }]]);
    await motionOf(page, 'chain');
    expect((await parts(doc)).card).toBe(0);
  });

  test('late: a Take with a font of its own is in that font in its first picture', async ({ page }) => {
    const out = await open(page, 'lt01');
    const doc = out.doc('lt01');
    const data = await page.evaluate(async () => {
      const bytes = new Uint8Array(await (await fetch('/fonts/anton.woff2')).arrayBuffer());
      let bin = '';
      for (const b of bytes) bin += String.fromCharCode(b);
      return btoa(bin);
    });
    await doc.evaluate((data) => {
      const faces = `@font-face{font-family:"Late Face";src:url(data:font/woff2;base64,${data}) format("woff2")}`;
      const w = window as unknown as W & { play(): void; ready: boolean | null };
      const play = w.play;
      w.ready = null;
      w.play = () => { play(); w.ready = [...document.fonts].some((f) => /Late Face/.test(f.family) && f.status === 'loaded'); };
      const at = Date.now() - 60_000;
      window.dispatchEvent(new MessageEvent('message', { source: window.parent, data: { type: 'spx-preview-cmd', cmd: 'late', items: [{ at, cmd: { cmd: 'style', vars: null, faces } }, { at, cmd: { cmd: 'play' } }] } }));
    }, data);
    await expect.poll(() => doc.evaluate(() => (window as unknown as { ready: boolean | null }).ready)).not.toBeNull();
    expect(await doc.evaluate(() => ({
      ready: (window as unknown as { ready: boolean }).ready,
      sheets: [...document.querySelectorAll('style')].filter((s) => /Late Face/.test(s.textContent ?? '')).map((s) => s.id),
    }))).toEqual({ ready: true, sheets: ['noacg-appearance-faces'] });
  });

  test('late rows and a live one keep their order, and the live Take plays its entrance', async ({ page }) => {
    const out = await open(page, 'chain');
    await read(page, [['chain', 60_000, { t: 'play' }], ['chain', 30_000, { t: 'stop' }], ['chain', null, { t: 'play' }]]);
    await motionOf(page, 'chain');
    expect(await out.doc('chain').evaluate(() => (window as unknown as W).calls)).toEqual(['play', 'stop', 'play']);
    expect((await parts(out.doc('chain'))).card).toBeLessThan(0.7);
    await expect.poll(async () => (await parts(out.doc('chain'))).card).toBe(1);
  });

  test('late: an old Out read while the page is still hidden is gone at the return', async ({ page }) => {
    const out = await open(page, 'chain');
    await out.send('chain', { t: 'play' });
    await page.waitForTimeout(1_300);
    await out.hide();
    await out.pass(60_000);
    // Another command came live meanwhile, so the graphic stands level with it already.
    await out.send('chain', { t: 'update', data: { a: '1' } });
    await out.pass(20);
    await page.evaluate(() => { const s = (window as unknown as { __stage: Late }).__stage; s.lateRows((sentAt) => { sentAt(Date.now() - 58_000); s.apply('chain', { t: 'stop' }); }); });
    await expect.poll(() => out.doc('chain').evaluate(() => (window as unknown as W).calls.length), { intervals: [20] }).toBe(3);
    await out.show();
    expect((await parts(out.doc('chain'))).card).toBe(0);
    expect(await running(out.doc('chain'))).toBe(0);
  });

  test('late: a count starts when its Take was sent, also when the fonts are still loading and the page is hidden again meanwhile', async ({ page }) => {
    const out = await open(page, 'chain,idle');
    const from = (key: string) => out.doc(key).evaluate(() => { const w = window as unknown as W; return [Date.now() - w.takenAt, w.countFrom - w.takenAt]; });
    await read(page, [['chain', 60_000, { t: 'play' }]]);
    await motionOf(page, 'chain');
    const [ago, count] = await from('chain');
    expect(ago).toBeGreaterThan(59_900);
    expect(ago).toBeLessThan(61_500);
    expect(Math.abs(count - 1_000), 'its own second later').toBeLessThan(100);

    const doc = out.doc('idle');
    await watch(doc);
    await doc.evaluate(() => {
      Object.defineProperty(document.fonts, 'status', { configurable: true, get: () => 'loading' });
      Object.defineProperty(document.fonts, 'ready', { configurable: true, value: new Promise(() => {}) });
    });
    await read(page, [['idle', 60_000, { t: 'play' }], ['idle', 30_000, { t: 'next' }], ['idle', 20_000, { t: 'stop' }]]);
    await doc.evaluate(() => { (window as unknown as W).__hide(true); });
    await out.pass(5_000);
    await doc.evaluate(() => { (window as unknown as W).__hide(false); });
    await page.waitForTimeout(700);
    expect(await doc.evaluate(() => (window as unknown as W).calls)).toEqual(['play', 'next', 'stop']);
    expect(await most(doc)).toEqual({ card: 0, goal: 0, after: 1 });
    expect((await from('idle'))[0]).toBeGreaterThan(64_900);
  });
});
