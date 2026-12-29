// covers: src/components/wizard/**, !src/components/wizard/import/**
// covers: src/preview/composeDocument.ts, src/preview/previewProtocol.ts
// covers: src/components/{motionDemo.ts,motionTrial.ts,MotionTrialFrame.tsx}
//
// THE WIZARD ON A PHONE (#3159). iPhone Safari reloaded the page on the Fields step until it gave
// up ("A problem repeatedly occurred"). Fields is the first step that mounts the live preview, and
// measured at an iPhone viewport that preview never stopped: after its entrance the graphic's
// endless loops kept the animation clock at 60 frames a second, and every keystroke built a
// second document while the old one was held on the stage. A phone gets a STILL preview instead:
// the settled on-air frame with its clock stopped, one document at a time, and motion only when
// the reader presses Replay.
//
// Chromium with the iPhone's viewport, touch and user agent: the suite has no WebKit, so this
// proves the light path, not the crash. Desktop keeps the moving preview (wizard-preview.spec.ts).

import { test, expect, devices, type Frame, type Page } from '@playwright/test';
import { chooseType, pickDesign } from './_browse';

// `defaultBrowserType` would ask for WebKit, which this suite does not run.
const { defaultBrowserType: _webkit, ...iphone } = devices['iPhone 13'];
test.use(iphone);

/** Count every requestAnimationFrame each document asks for, the preview's included, and keep
 *  the moment of the last one. */
async function countFrames(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __rafCalls: number; __rafLast: number; requestAnimationFrame: typeof requestAnimationFrame };
    w.__rafCalls = 0;
    w.__rafLast = 0;
    const raf = w.requestAnimationFrame.bind(window);
    w.requestAnimationFrame = (cb) => {
      w.__rafCalls += 1;
      w.__rafLast = performance.now();
      return raf(cb);
    };
  });
}

/** The preview documents on the page: every frame but the app's own. */
const previewFrames = (page: Page): Frame[] => page.frames().filter((f) => f !== page.mainFrame());

/** Animation frames a document asked for over the next `ms`. */
async function framesOver(frame: Frame, ms: number): Promise<number> {
  return frame.evaluate(
    (wait) =>
      new Promise<number>((resolve) => {
        const w = window as unknown as { __rafCalls: number };
        const from = w.__rafCalls;
        setTimeout(() => resolve(w.__rafCalls - from), wait);
      }),
    ms,
  );
}

// The reporter wanted a starting-soon screen for OBS: the holding screens are that shelf.
async function toFieldsStep(page: Page, shelf = 'Holding', design = 'House Hold') {
  await page.goto('/app#/new');
  await page.locator('[data-entry="template"]').click();
  await chooseType(page, shelf);
  await pickDesign(page, design);
  await page.getByRole('button', { name: 'Next →' }).click();
  await expect(page).toHaveURL(/#\/new\/step\/fields$/);
  await expect(page.locator('.wz-side iframe')).toHaveCount(1);
  // The first document has loaded and been told what to show.
  await expect(page.locator('.wz-stage')).toHaveAttribute('data-doc-rev', /\d+/);
  await expect(page.locator('.wz-stage')).not.toHaveAttribute('data-doc-pending', /.*/);
}

test('the Fields step on a phone shows one still preview, and Replay is what moves it', async ({ page }) => {
  await countFrames(page);
  await toFieldsStep(page);

  // ONE preview document, and it is still: its animation clock has stopped.
  await expect.poll(() => previewFrames(page).length).toBe(1);
  await expect.poll(() => framesOver(previewFrames(page)[0], 1000), { timeout: 10_000 }).toBe(0);

  // Typing rebuilds the document. Each rebuild REPLACES the one before rather than holding it on
  // the stage, and the new one is still too.
  // The most preview documents alive at once while it rebuilds, counted from frame events.
  let alive = previewFrames(page).length;
  let most = alive;
  page.on('frameattached', () => { alive += 1; most = Math.max(most, alive); });
  page.on('framedetached', () => { alive -= 1; });
  const rev = Number(await page.locator('.wz-stage').getAttribute('data-doc-rev'));
  const line = page.locator('.wz-body input').nth(1);
  for (const ch of 'Late') await line.press(ch);
  await expect.poll(async () => Number(await page.locator('.wz-stage').getAttribute('data-doc-rev'))).toBeGreaterThan(rev);
  await expect(page.locator('.wz-stage')).not.toHaveAttribute('data-doc-pending', /.*/);
  await expect.poll(() => previewFrames(page).length).toBe(1);
  expect(most, 'a rebuild held a second document on the stage').toBe(1);
  await expect.poll(() => framesOver(previewFrames(page)[0], 1000), { timeout: 10_000 }).toBe(0);

  // Replay is the reader asking for the motion: the entrance runs, then the clock stops again.
  await page.getByRole('button', { name: '▶ Replay' }).click();
  expect(await framesOver(previewFrames(page)[0], 300)).toBeGreaterThan(0);
  await expect.poll(() => framesOver(previewFrames(page)[0], 1000), { timeout: 15_000 }).toBe(0);
  expect(previewFrames(page)).toHaveLength(1);

  // Out is motion too: the exit runs, then the clock stops again rather than the loops running on.
  await page.getByRole('button', { name: '■ Out' }).click();
  await expect.poll(() => framesOver(previewFrames(page)[0], 1000), { timeout: 15_000 }).toBe(0);

  // The Animation step is about the motion: there the preview plays it once, then goes still.
  await page.getByRole('button', { name: 'Next →' }).click(); // Style
  await page.getByRole('button', { name: 'Next →' }).click(); // Animation
  await expect(page).toHaveURL(/#\/new\/step\/animation$/);
  await expect.poll(() => framesOver(previewFrames(page)[0], 300), { timeout: 10_000 }).toBeGreaterThan(0);
  await expect.poll(() => framesOver(previewFrames(page)[0], 1000), { timeout: 15_000 }).toBe(0);

  // A motion held to watch it is a second document for as long as the finger is down, so it goes
  // still when its motion is over like the first, and leaves with the finger.
  const card = page.locator('.wz-anim').first();
  await card.scrollIntoViewIfNeeded();
  const box = (await card.boundingBox())!;
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + 40, y: box.y + 20 }] });
  await expect(page.getByTestId('motion-trial')).toHaveAttribute('data-shown', 'true');
  expect(previewFrames(page)).toHaveLength(2);
  await expect.poll(() => framesOver(previewFrames(page)[1], 1000), { timeout: 15_000 }).toBe(0);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect.poll(() => previewFrames(page).length).toBe(1);
});

// A credit roll measures its travel from the list, so it runs longer than the authored duration
// of its step, which the interpreter treats as a floor (#3337). Replay on a phone shows all of it:
// the preview goes still when the roll has run, not after the authored duration.
test('Replay on a phone runs a credit roll to its end before the preview goes still', async ({ page }) => {
  // The roll alone runs over twenty seconds, which is the point of the test: room for it and the
  // setup, inside the gate's per-test ceiling.
  test.setTimeout(90_000);
  await countFrames(page);
  await toFieldsStep(page, 'Credits', 'Classic Roll Credits');
  await expect.poll(() => previewFrames(page).length).toBe(1);
  const frame = previewFrames(page)[0];
  await expect.poll(() => framesOver(frame, 1000), { timeout: 10_000 }).toBe(0);

  const replayedAt = await frame.evaluate(() => performance.now());
  await page.getByRole('button', { name: '▶ Replay' }).click();
  expect(await framesOver(frame, 300)).toBeGreaterThan(0);
  await expect.poll(() => framesOver(frame, 1000), { timeout: 50_000 }).toBe(0);

  const run = await frame.evaluate(() => {
    const w = window as unknown as {
      __rafLast: number;
      creditsMotionLive: { totalDuration(): number } | null;
      NOACG_ANIM: { speed?: number; steps: { duration: number }[] };
    };
    return {
      lastFrame: w.__rafLast,
      roll: (w.creditsMotionLive?.totalDuration() ?? 0) * 1000,
      authored: (w.NOACG_ANIM.steps[0].duration / (w.NOACG_ANIM.speed || 1)) * 1000,
      track: document.getElementById('credits-track')?.getAttribute('data-credits'),
    };
  });
  // The case this is about: the roll outruns the authored duration.
  expect(run.roll).toBeGreaterThan(run.authored + 1000);
  // It moved for the whole roll, and the list has gone.
  expect(run.lastFrame - replayedAt).toBeGreaterThanOrEqual(run.roll);
  expect(run.track).toBe('ended');
});

// A motion that never reaches an end (here a template chaining its own tweens) still goes still,
// at the bound the play carries. The Replay test above is the ordinary case: an entrance with
// endless loops after it goes still at the end of the entrance, long before any bound.
test('a still play whose motion never ends goes still at its bound', async ({ page }) => {
  await countFrames(page);
  await toFieldsStep(page);
  await expect.poll(() => previewFrames(page).length).toBe(1);
  const frame = previewFrames(page)[0];
  await expect.poll(() => framesOver(frame, 1000), { timeout: 10_000 }).toBe(0);

  await frame.evaluate(() => {
    const w = window as unknown as { play: () => void; gsap: { to(t: object, v: object): unknown } };
    const play = w.play;
    const chain = () => { w.gsap.to({ v: 0 }, { v: 1, duration: 0.2, onComplete: chain }); };
    w.play = () => { play(); chain(); };
  });
  const sentAt = await frame.evaluate(() => performance.now());
  await page.locator('.wz-side iframe').evaluate((el) => {
    (el as HTMLIFrameElement).contentWindow!.postMessage({ type: 'spx-preview-cmd', cmd: 'play', still: { after: 0, within: 2000 } }, '*');
  });
  expect(await framesOver(frame, 300)).toBeGreaterThan(0);
  await expect.poll(() => framesOver(frame, 1000), { timeout: 10_000 }).toBe(0);
  const lastFrame = await frame.evaluate(() => (window as unknown as { __rafLast: number }).__rafLast);
  // It ran until the bound, and no longer than the bound and a beat.
  expect(lastFrame - sentAt).toBeGreaterThanOrEqual(1900);
  expect(lastFrame - sentAt).toBeLessThan(3500);
});
