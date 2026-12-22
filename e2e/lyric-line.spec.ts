// covers: src/templates/**

import { test, expect } from '@playwright/test';
import { toApp } from './_bench';

test('only new lyrics settle in and a cut leaves the next Take still', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-11-12T10:00:00Z') });
  await toApp(page);
  await page.clock.pauseAt(new Date('2026-11-12T10:01:00Z'));
  const player = await page.evaluateHandle(async () => {
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const { composeDocument } = await __noacgImport('/src/preview/composeDocument.ts');
    const variant = variantById('card51');
    const frame = document.createElement('iframe');
    document.body.appendChild(frame);
    await new Promise<void>(resolve => {
      frame.onload = () => resolve();
      frame.srcdoc = composeDocument(variant.create({}));
    });
    return frame.contentWindow as Window & {
      update(data: string): void; play(): void; stop(): void;
    };
  });
  const edit = (f1: string) => player.evaluate((w, text) => w.update(JSON.stringify({ f1: text })), f1);
  const lines = () => player.evaluate(w => Array.from(w.document.querySelectorAll('.info-card-mask'),
    mask => ({ text: mask.textContent, opacity: Number(w.getComputedStyle(mask).opacity) })));
  await player.evaluate(w => {
    w.update(JSON.stringify({ f0: 'First line', f1: 'Second line' }));
    w.play();
  });
  await page.clock.runFor(2000);
  const first = { text: 'First line', opacity: 1 };
  await edit('Third line');
  await page.clock.runFor(48);
  const [steady, changing] = await lines();
  expect(steady).toEqual(first);
  expect(changing.text).toBe('Third line');
  expect(changing.opacity).toBeGreaterThan(0.5);
  expect(changing.opacity).toBeLessThan(1);
  await page.clock.runFor(400);
  const settled = [first, { text: 'Third line', opacity: 1 }];
  expect(await lines()).toEqual(settled);
  await edit('Third line');
  await page.clock.runFor(48);
  expect(await lines()).toEqual(settled);
  await edit('Fourth line');
  await page.clock.runFor(64);
  await player.evaluate(w => w.stop());
  await page.clock.runFor(1600);
  await player.evaluate(w => w.play());
  await page.clock.runFor(2000);
  expect(await lines()).toEqual([first, { text: 'Fourth line', opacity: 1 }]);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await edit('Fifth line');
  await page.clock.runFor(48);
  expect(await lines()).toEqual([first, { text: 'Fifth line', opacity: 1 }]);
});
