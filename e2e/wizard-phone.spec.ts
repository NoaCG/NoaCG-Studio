// covers: src/components/wizard/**, !src/components/wizard/import/**
// covers: src/preview/composeDocument.ts, src/preview/previewProtocol.ts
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
import { chooseType } from './_browse';

// `defaultBrowserType` would ask for WebKit, which this suite does not run.
const { defaultBrowserType: _webkit, ...iphone } = devices['iPhone 13'];
test.use(iphone);

/** Count every requestAnimationFrame each document asks for, the preview's included. */
async function countFrames(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __rafCalls: number; requestAnimationFrame: typeof requestAnimationFrame };
    w.__rafCalls = 0;
    const raf = w.requestAnimationFrame.bind(window);
    w.requestAnimationFrame = (cb) => {
      w.__rafCalls += 1;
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

async function toFieldsStep(page: Page) {
  await page.goto('/app#/new');
  await page.locator('[data-entry="template"]').click();
  // The reporter wanted a starting-soon screen for OBS: the holding screens are that shelf.
  await chooseType(page, 'Holding');
  await page.locator('.wz-variant').first().click();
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

  // The Animation step is about the motion: there the preview plays it once, then goes still.
  await page.getByRole('button', { name: 'Next →' }).click(); // Style
  await page.getByRole('button', { name: 'Next →' }).click(); // Animation
  await expect(page).toHaveURL(/#\/new\/step\/animation$/);
  await expect.poll(() => framesOver(previewFrames(page)[0], 300), { timeout: 10_000 }).toBeGreaterThan(0);
  await expect.poll(() => framesOver(previewFrames(page)[0], 1000), { timeout: 15_000 }).toBe(0);
});
