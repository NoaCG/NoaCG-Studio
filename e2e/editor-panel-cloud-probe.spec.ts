import { chromium, expect, test } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { evaluateInPage } from './_evaluate';

const layoutKey = 'spx-gfx-editor-layout';

for (const [width, height] of [[1366, 768], [1920, 1080]]) {
  test(`editor dividers at actual 125% zoom in ${width}x${height}`, async ({ baseURL }, info) => {
    const extension = info.outputPath('zoom-extension');
    mkdirSync(extension, { recursive: true });
    writeFileSync(join(extension, 'manifest.json'), JSON.stringify({
      manifest_version: 3, name: 'Editor zoom measurement', version: '1.0',
      permissions: ['tabs'], background: { service_worker: 'worker.js' },
    }));
    writeFileSync(join(extension, 'worker.js'), 'chrome.runtime.onInstalled.addListener(() => {});');
    const context = await chromium.launchPersistentContext(info.outputPath('profile'), {
      channel: 'chromium', headless: false, viewport: null, deviceScaleFactor: undefined, baseURL,
      args: [`--window-size=${width},${height}`, `--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
    });
    try {
      const page = context.pages()[0];
      await page.goto('/app?editor=foundation#/editor-foundation');
      const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
      const zoom = (setting: number | null) => worker.evaluate(async ({ url, setting }) => {
        const api = (globalThis as unknown as { chrome: { tabs: {
          query: (filter: { url: string }) => Promise<Array<{ id: number; url: string }>>;
          setZoom: (id: number, factor: number) => Promise<void>;
          getZoom: (id: number) => Promise<number>;
        } } }).chrome.tabs;
        const tab = (await api.query({ url: 'http://127.0.0.1/*' })).find(tab => tab.url?.startsWith(url));
        if (!tab) throw new Error('Editor tab missing');
        if (setting !== null) await api.setZoom(tab.id, setting);
        return api.getZoom(tab.id);
      }, { url: page.url().split('#')[0], setting });
      const beforeZoom = await zoom(1.25);
      expect(beforeZoom).toBe(1.25);
      const canvas = page.getByTestId('foundation-canvas');
      await expect(page.getByTestId('editor-foundation')).toBeVisible();
      await expect(canvas).toHaveAttribute('data-pending', 'false');
      await expect(page.locator('.ef-stage-error')).toHaveCount(0);
      const snapshot = () => evaluateInPage(page, async () => {
        const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
        const state = useTemplateStore.getState();
        return { source: state.template, history: state.history, redo: state.future };
      });
      const stored = () => page.evaluate(key => localStorage.getItem(key), layoutKey);
      const original = await snapshot();
      const bounds = await page.evaluate(() => ({
        outerWidth, outerHeight, innerWidth, innerHeight, devicePixelRatio,
        visualScale: visualViewport?.scale,
      }));
      await page.screenshot({ path: info.outputPath('before.png') });
      expect(bounds).toMatchObject({ outerWidth: width, outerHeight: height, devicePixelRatio: 1.25, visualScale: 1 });
      await page.getByRole('button', { name: /^Project/ }).first().click();
      const project = page.getByRole('separator', { name: 'Project panel width' });
      await project.press('ArrowRight');
      await expect(project).toHaveAttribute('aria-valuenow', '240');
      const inspector = page.getByRole('separator', { name: 'Inspector panel width' });
      const handle = (await inspector.boundingBox())!;
      const x = handle.x + handle.width / 2;
      const y = handle.y + handle.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x - 25, y, { steps: 4 });
      await page.mouse.up();
      await expect(inspector).toHaveAttribute('aria-valuenow', '305');
      await expect.poll(async () => JSON.parse((await stored()) ?? '{}').sizes?.inspector).toBe(305);
      const timeline = page.getByRole('separator', { name: 'Timeline height' });
      const beforeTimeline = Number(await timeline.getAttribute('aria-valuenow'));
      const beforeTimelineWrite = await stored();
      await timeline.press('ArrowUp');
      const timelineHeight = width === 1366 ? 180 : beforeTimeline + 10;
      await expect(timeline).toHaveAttribute('aria-valuenow', String(timelineHeight));
      if (width !== 1366) await expect.poll(async () => JSON.parse((await stored()) ?? '{}').sizes?.timeline).toBe(timelineHeight);
      const retained = await stored();
      if (width === 1366) expect(retained).toBe(beforeTimelineWrite);
      else expect(retained).not.toBe(beforeTimelineWrite);
      await page.screenshot({ path: info.outputPath('resized.png') });
      expect((await canvas.boundingBox())!.height).toBeGreaterThanOrEqual(180);
      expect(await snapshot()).toEqual(original);
      await page.reload();
      await expect(canvas).toHaveAttribute('data-pending', 'false');
      await page.getByRole('button', { name: /^Project/ }).first().click();
      await expect.poll(async () => (await page.locator('.ef-project').boundingBox())?.width).toBe(240);
      await expect(inspector).toHaveAttribute('aria-valuenow', '305');
      await expect(timeline).toHaveAttribute('aria-valuenow', String(timelineHeight));
      expect(await stored()).toBe(retained);
      expect(await snapshot()).toEqual(original);
      const afterZoom = await zoom(null);
      expect(afterZoom).toBe(1.25);
      writeFileSync(info.outputPath('native-zoom.json'), JSON.stringify({
        beforeZoom, afterZoom, bounds, timelineHeight, retained, canvas: await canvas.boundingBox(),
      }, null, 2));
      await page.getByRole('button', { name: 'Reset layout', exact: true }).click();
      await expect(inspector).toHaveAttribute('aria-valuenow', '280');
      expect(await snapshot()).toEqual(original);
    } finally {
      await context.close();
    }
  });
}
