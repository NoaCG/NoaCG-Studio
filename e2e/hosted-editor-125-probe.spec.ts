// Disposable run of the public, anonymous editor. All authoring stays in this browser profile.
import { chromium, expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import JSZip from 'jszip';

const host = 'https://noacg.studio';
const fixture = 'blank project created through hosted UI';

const editedText = 'Rehearsal Desk';
const operatorText = 'Rehearsal Desk Live';
const artwork = '.imported-design';
const targets = ['SPX export', 'CasparCG export', 'OGraf (EBU) export'] as const;
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const typedError = (value: unknown) => value instanceof Error ? value.message : String(value);
const paintOpacity = (graphic: Locator) => graphic.evaluate(element =>
  Number(getComputedStyle(element).opacity) * Number(getComputedStyle(element.querySelector('.imported-design-box')!).opacity));

async function shot(context: BrowserContext, page: Page, path: string) {
  const session = await context.newCDPSession(page);
  try {
    const { data } = await session.send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false });
    writeFileSync(path, Buffer.from(data, 'base64'));
  } finally { await session.detach(); }
}

function contentType(path: string) {
  const types: Record<string, string> = {
    js: 'application/javascript', mjs: 'application/javascript', css: 'text/css',
    svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', woff2: 'font/woff2', json: 'application/json',
  };
  return types[path.split('.').pop() ?? ''] ?? 'text/html';
}

async function playPackage(context: BrowserContext, bytes: Buffer, target: typeof targets[number], screenshot: string) {
  const zip = await JSZip.loadAsync(bytes);
  const files = Object.fromEntries(await Promise.all(Object.values(zip.files).filter(file => !file.dir).map(async file =>
    [file.name.slice(file.name.indexOf('/') + 1), await file.async('nodebuffer')] as const)));
  const page = await context.newPage();
  const errors: string[] = [];
  const failures: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', response => { if (response.status() >= 400) failures.push(new URL(response.url()).pathname); });
  await page.route('http://walk-output.local/**', route => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname.slice(1));
    const body = files[path];
    return route.fulfill({ status: body || !path ? 200 : 404, contentType: contentType(path), body: body ?? '<!doctype html><body style="margin:0"></body>' });
  });
  const ograf = target.startsWith('OGraf');
  try {
    if (ograf) {
      expect(Object.keys(files).some(path => path.endsWith('.ograf.json'))).toBe(true);
      await page.goto('http://walk-output.local/');
      const loaded = await page.evaluate(async () => {
        const { default: Graphic } = await import('http://walk-output.local/graphic.mjs');
        customElements.define('hosted-receiving-check', Graphic);
        const element = document.createElement('hosted-receiving-check') as HTMLElement & { load(params: unknown): Promise<{ statusCode: number }> };
        document.body.append(element);
        return (await element.load({ data: {} })).statusCode;
      });
      expect(loaded).toBe(200);
    } else {
      const file = Object.keys(files).find(path => path.endsWith('.html') && !path.includes('controlpanel'));
      expect(file).toBeTruthy();
      await page.goto('http://walk-output.local/' + file);
    }
    const root = page.locator(artwork);
    const field = page.locator('#f0');
    const opacity = () => paintOpacity(root);
    const action = (verb: 'play' | 'stop' | 'update', value = '') => page.evaluate(async ({ ograf, verb, value }) => {
      if (ograf) {
        const element = document.querySelector('hosted-receiving-check') as HTMLElement & {
          playAction(params: unknown): Promise<{ statusCode: number }>;
          stopAction(params: unknown): Promise<{ statusCode: number }>;
          updateAction(params: unknown): Promise<{ statusCode: number }>;
        };
        if (verb === 'play') return (await element.playAction({})).statusCode;
        if (verb === 'stop') return (await element.stopAction({})).statusCode;
        return (await element.updateAction({ data: { f0: value } })).statusCode;
      }
      const runtime = window as unknown as { play(): void; stop(): void; update(data: string): void };
      if (verb === 'update') runtime.update(JSON.stringify({ f0: value }));
      else runtime[verb]();
      return 200;
    }, { ograf, verb, value });
    expect(await action('play')).toBe(200);
    await expect.poll(opacity).toBe(1);
    await expect(field).toHaveText(editedText);
    await expect(page.locator('#rectangle-1')).toBeVisible();
    await page.screenshot({ path: screenshot, omitBackground: true });
    expect(await action('update', operatorText)).toBe(200);
    await expect(field).toHaveText(operatorText);
    expect(await action('stop')).toBe(200);
    await expect.poll(opacity).toBe(0);
    expect(await action('play')).toBe(200);
    await expect.poll(opacity).toBe(1);
    await expect(field).toHaveText(operatorText);
    expect(errors).toEqual([]);
    expect(failures).toEqual([]);
    return { target, sha256: hash(bytes), size: bytes.length, files: Object.keys(files).length,
      in: editedText, update: operatorText, outOpacity: 0, replay: operatorText };
  } finally { await page.close(); }
}

for (const [width, height] of [[1366, 768], [1920, 1080]]) {
  test('hosted blank project to playout at native 125% in ' + width + 'x' + height, async ({}, info) => {
    const extension = info.outputPath('zoom-extension');
    mkdirSync(extension, { recursive: true });
    writeFileSync(join(extension, 'manifest.json'), JSON.stringify({
      manifest_version: 3, name: 'Hosted editor zoom measurement', version: '1.0',
      permissions: ['tabs'], background: { service_worker: 'worker.js' },
    }));
    writeFileSync(join(extension, 'worker.js'), 'chrome.runtime.onInstalled.addListener(() => {});');
    const context = await chromium.launchPersistentContext(info.outputPath('profile'), {
      channel: 'chromium', headless: false, viewport: null, baseURL: host,
      args: ['--window-size=' + width + ',' + height, '--disable-extensions-except=' + extension, '--load-extension=' + extension],
    });
    const page = context.pages()[0];
    page.setDefaultTimeout(12_000);
    const record = { target: host, fixture, width, height,
      browser: await page.evaluate(() => navigator.userAgent), stages: [] as string[], outputs: [] as Awaited<ReturnType<typeof playPackage>>[],
      pageErrors: [] as string[], assetFailures: [] as string[], browserRequests: [] as string[],
    } as Record<string, unknown> & { stages: string[]; outputs: Awaited<ReturnType<typeof playPackage>>[]; pageErrors: string[];
      assetFailures: string[]; browserRequests: string[] };
    page.on('pageerror', error => record.pageErrors.push(error.message));
    page.on('response', response => {
      const url = new URL(response.url());
      if (url.origin === host && url.pathname.startsWith('/assets/') && response.status() >= 400) {
        record.assetFailures.push(response.status() + ' ' + url.pathname);
      }
    });
    page.on('request', request => {
      const url = new URL(request.url());
      if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method())) {
        record.browserRequests.push(request.method() + ' ' + url.origin + url.pathname);
      }
    });
    const version = async () => {
      const reply = await context.request.get('/version.json?walkthrough=' + Date.now(), { headers: { 'cache-control': 'no-cache' } });
      expect(reply.ok()).toBe(true);
      return await reply.json() as { commit: string; lastDeployAffectingCommit: string };
    };
    try {
      const before = await version();
      record.initialVersion = before;
      expect(before.commit).toBe(process.env.HOSTED_REVISION);
      await page.goto('/app?editor=foundation#/home');
      const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
      const zoom = (factor?: number) => worker.evaluate(async ({ origin, factor }) => {
        const api = (globalThis as unknown as { chrome: { tabs: {
          query(filter: { url: string }): Promise<Array<{ id: number; url: string }>>;
          setZoom(id: number, scale: number): Promise<void>;
          getZoom(id: number): Promise<number>;
        } } }).chrome.tabs;
        const tab = (await api.query({ url: origin + '/*' })).find(tab => tab.url?.startsWith(origin + '/app'));
        if (!tab) throw new Error('Public editor tab missing');
        if (factor !== undefined) await api.setZoom(tab.id, factor);
        return api.getZoom(tab.id);
      }, { origin: host, factor });
      expect(await zoom(1.25)).toBe(1.25);
      const geometry = () => page.evaluate(() => ({
        outerWidth, outerHeight, innerWidth, innerHeight, devicePixelRatio, visualScale: visualViewport?.scale,
      }));
      await expect.poll(geometry).toMatchObject({ outerWidth: width, outerHeight: height, devicePixelRatio: 1.25, visualScale: 1 });
      record.geometry = await geometry();
      record.stages.push('native 125%');
      const noThanks = page.getByRole('button', { name: 'No thanks', exact: true });
      await page.addLocatorHandler(noThanks, () => noThanks.click());
      const projectName = 'Blank rehearsal project ' + width;
      const savedName = 'Blank rehearsal graphic ' + width;
      const projects = page.getByTestId('home-projects');
      await projects.getByRole('button', { name: 'New project', exact: true }).click();
      const starter = page.getByTestId('project-starter');
      const collection = starter.getByLabel('Starter collection', { exact: true });
      await expect(collection).toHaveValue('');
      await collection.selectOption({ index: 1 });
      const offeredStarter = starter.locator('.project-starter-list .dlg-check').first();
      await expect(offeredStarter.locator('strong')).toHaveText(/\S/);
      await expect(offeredStarter.locator('small')).toHaveText(/\S/);
      await expect(offeredStarter.locator('iframe')).toBeVisible();
      await shot(context, page, info.outputPath('01-starter-choices.png'));
      await collection.selectOption('');
      await starter.getByLabel('Project name', { exact: true }).fill(projectName);
      await starter.getByRole('button', { name: 'Create blank project', exact: true }).click();

      const editor = page.getByTestId('editor-foundation');
      const canvas = page.getByTestId('foundation-canvas');
      const frame = page.frameLocator('iframe[title="Foundation graphic preview"]');
      const field = frame.locator('#f0');
      const rectangle = frame.locator('#rectangle-1');
      const artboard = page.locator('.ef-artboard');
      const ready = async () => {
        await expect(canvas).toBeVisible();
        await expect(canvas).toHaveAttribute('data-pending', 'false');
        await expect(page.locator('.ef-stage-error')).toHaveCount(0);
      };
      const placement = {
        x: page.getByRole('textbox', { name: 'Graphic position X', exact: true }),
        y: page.getByRole('textbox', { name: 'Graphic position Y', exact: true }),
        scale: page.getByRole('textbox', { name: 'Graphic scale %', exact: true }),
      };
      const wholeGraphic = editor.locator('.ef-track[data-selector=".imported-design"] .ef-layer');
      const undo = editor.getByRole('button', { name: 'Undo', exact: true });
      const redo = editor.getByRole('button', { name: 'Redo', exact: true });
      const newGraphic = editor.getByRole('button', { name: /New graphic/ }).first();
      const timeline = page.getByRole('separator', { name: 'Timeline height', exact: true });
      const inspector = page.getByRole('separator', { name: 'Inspector panel width', exact: true });
      const dividerSize = async (divider: Locator) => Number(await divider.getAttribute('aria-valuenow'));
      const resetLayout = editor.getByRole('button', { name: 'Reset layout', exact: true });
      const project = projects.locator('.home-project').filter({ has: page.getByRole('heading', { name: projectName, exact: true }) });
      const dragBox = async (fromX: number, fromY: number, toX: number, toY: number) => {
        const bounds = await artboard.boundingBox();
        if (!bounds) throw new Error('Artwork canvas unavailable');
        await page.mouse.move(bounds.x + bounds.width * fromX, bounds.y + bounds.height * fromY);
        await page.mouse.down();
        await page.mouse.move(bounds.x + bounds.width * toX, bounds.y + bounds.height * toY, { steps: 6 });
        await page.mouse.up();
      };
      const setPlacement = async (input: Locator, value: string) => {
        await input.fill(value);
        await input.press('Enter');
        await expect(input).toHaveValue(value);
      };

      await ready();
      await expect(editor).toBeVisible();
      await expect(placement.scale).toHaveValue('100');
      await expect(frame.locator(artwork)).toBeAttached();
      await expect(field).toHaveCount(0);
      await expect(rectangle).toHaveCount(0);
      record.stages.push('blank project default, named starter thumbnails available, empty canvas opens directly');
      await shot(context, page, info.outputPath('02-blank.png'));

      await editor.getByRole('button', { name: 'rectangle tool', exact: true }).click();
      await dragBox(.12, .64, .62, .83);
      await expect(rectangle).toBeVisible();
      await ready();
      await editor.getByRole('button', { name: 'text tool', exact: true }).click();
      await dragBox(.18, .67, .58, .80);
      const originalText = await field.textContent();
      expect(originalText).toBeTruthy();
      await page.getByRole('textbox', { name: 'Artwork text', exact: true }).fill(editedText);
      await page.getByRole('button', { name: 'Apply text', exact: true }).click();
      await expect(field).toHaveText(editedText);
      await undo.click();
      await expect(field).toHaveText(originalText);
      await redo.click();
      await expect(field).toHaveText(editedText);

      await newGraphic.click();
      await expect(page.getByTestId('confirm-switch')).toBeVisible();
      await page.getByTestId('switch-cancel').click();
      await expect(field).toHaveText(editedText);
      await expect(rectangle).toBeVisible();
      record.stages.push('draw rectangle, add editable text, Undo and Redo, cancel unsafe departure');

      await wholeGraphic.click();
      const placementRegion = page.getByRole('region', { name: 'Whole graphic placement' });
      await expect(placementRegion).toBeVisible();
      const drawnWidth = await rectangle.evaluate(element => element.getBoundingClientRect().width);
      expect(drawnWidth).toBeGreaterThan(0);
      await setPlacement(placement.x, '96');
      await setPlacement(placement.y, '30');
      await setPlacement(placement.scale, '90');
      await expect.poll(() => rectangle.evaluate(element => element.getBoundingClientRect().width)).toBeCloseTo(drawnWidth * 0.9, 1);
      await undo.click();
      await expect(placement.scale).toHaveValue('100');
      await redo.click();
      await expect(placement.scale).toHaveValue('90');
      record.stages.push('whole-graphic placement and scaling after adding text, with rendered geometry and Undo/Redo');
      await shot(context, page, info.outputPath('03a-whole-graphic-placement.png'));
      const baseline = { timeline: await dividerSize(timeline), inspector: await dividerSize(inspector) };
      const dragDivider = async (divider: Locator, deltaX: number, deltaY: number) => {
        const handle = await divider.boundingBox();
        if (!handle) throw new Error('Editor divider unavailable');
        const x = handle.x + handle.width / 2;
        const y = handle.y + handle.height / 2;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + deltaX, y + deltaY, { steps: 6 });
        await page.mouse.up();
      };
      await dragDivider(inspector, 25, 0);
      await expect.poll(() => dividerSize(inspector)).toBeLessThan(baseline.inspector);
      const pointerWidth = await dividerSize(inspector);
      await inspector.press('ArrowLeft');
      await expect.poll(() => dividerSize(inspector)).toBeGreaterThan(pointerWidth);
      const timelineMax = Number(await timeline.getAttribute('aria-valuemax'));
      if (timelineMax > baseline.timeline) {
        await dragDivider(timeline, 0, -27);
        await expect.poll(() => dividerSize(timeline)).toBeGreaterThan(baseline.timeline);
      } else {
        expect(baseline.timeline).toBe(Number(await timeline.getAttribute('aria-valuemin')));
        await dragDivider(timeline, 0, -27);
        await expect.poll(() => dividerSize(timeline)).toBe(baseline.timeline);
      }
      expect((await canvas.boundingBox())!.height).toBeGreaterThanOrEqual(180);
      const resized = { timeline: await dividerSize(timeline), inspector: await dividerSize(inspector) };
      await expect(field).toHaveText(editedText);
      record.layout = { baseline, resized, timelineMax };
      await shot(context, page, info.outputPath('03-authored.png'));

      await page.getByTestId('save-graphic').click();
      await page.getByTestId('save-name').fill(savedName);
      await page.getByTestId('save-confirm').click();
      await expect(page.getByTestId('save-status')).toHaveText('Saved');
      await page.getByTestId('open-home').click();
      await expect(project.getByRole('button', { name: new RegExp(savedName) })).toBeVisible();
      await page.reload();
      await project.getByRole('button', { name: new RegExp(savedName) }).click();
      await ready();
      await wholeGraphic.click();
      await expect(placement.x).toHaveValue('96');
      await expect(placement.y).toHaveValue('30');
      await expect(placement.scale).toHaveValue('90');
      await expect.poll(() => rectangle.evaluate(element => element.getBoundingClientRect().width)).toBeCloseTo(drawnWidth * 0.9, 1);
      await expect(field).toHaveText(editedText);
      await expect(rectangle).toBeVisible();
      await expect.poll(() => dividerSize(timeline)).toBe(resized.timeline);
      await expect.poll(() => dividerSize(inspector)).toBe(resized.inspector);
      await resetLayout.click();
      await expect.poll(() => dividerSize(timeline)).toBe(baseline.timeline);
      await expect.poll(() => dividerSize(inspector)).toBe(baseline.inspector);
      expect(await zoom()).toBe(1.25);
      record.stages.push('save, reload, reopen from same project with art and placement intact');
      record.stages.push('pointer and keyboard divider behavior, compact timeline clamp, reload and reset');
      await shot(context, page, info.outputPath('04-reopened.png'));
      await page.getByTestId('open-home').click();

      await page.getByTestId('home-nav-graphics').click();
      const saved = page.locator('.lib-row', { hasText: savedName });
      await saved.getByTestId('open-graphic').click();
      const rehearsal = page.frameLocator('.control-page-preview iframe');
      const opacity = () => paintOpacity(rehearsal.locator(artwork));
      await expect(rehearsal.locator('#f0')).toHaveText(editedText);
      await page.getByTestId('control-play').click();
      await expect.poll(opacity).toBe(1);
      await page.getByTestId('control-stop').click();
      await expect.poll(opacity).toBe(0);
      await page.getByTestId('control-play').click();
      await expect.poll(opacity).toBe(1);
      await expect(rehearsal.locator('#f0')).toHaveText(editedText);
      expect(await zoom()).toBe(1.25);
      await shot(context, page, info.outputPath('05-rehearsal.png'));
      record.stages.push('hosted rehearsal In, Out and replay');

      await page.getByTestId('control-add-production').click();
      await page.getByTestId('control-new-production-name').fill('Off-air blank rehearsal ' + width);
      await page.getByTestId('control-new-production').click();
      await expect(page.getByTestId('production-page')).toBeVisible();
      await expect(page.getByTestId('production-status')).toHaveAttribute('data-started', 'false');
      const cues = page.getByTestId('cue-list').locator('.pd-cue');
      await expect(cues).toHaveCount(1);
      await cues.first().getByTestId('select-cue').click();
      const program = page.frameLocator('[data-testid="program-stage"] iframe');
      const programOpacity = () => paintOpacity(program.locator(artwork));
      await page.getByTestId('verb-take').click();
      await expect.poll(programOpacity).toBe(1);
      await expect(program.locator('#f0')).toHaveText(editedText);
      await expect(cues.first()).toHaveClass(/up-here/);
      await page.getByTestId('cue-field-f0').fill(operatorText);
      await page.getByTestId('verb-update').click();
      await expect(program.locator('#f0')).toHaveText(operatorText);
      await page.getByTestId('verb-out').click();
      await expect.poll(programOpacity).toBe(0);
      await expect(cues.first()).not.toHaveClass(/up-here/);
      await page.getByTestId('verb-take').click();
      await expect.poll(programOpacity).toBe(1);
      await expect(program.locator('#f0')).toHaveText(operatorText);
      await expect(page.getByTestId('production-status')).toHaveAttribute('data-started', 'false');
      expect(await zoom()).toBe(1.25);
      await shot(context, page, info.outputPath('06-program.png'));
      await page.getByTestId('verb-out').click();
      await expect.poll(programOpacity).toBe(0);
      record.stages.push('unpublished rundown Program monitor Take, Update, Out and replay');

      await page.getByTestId('production-home').click();
      await page.getByTestId('home-nav-graphics').click();
      await saved.getByTestId('row-menu').click();
      await saved.getByTestId('export-graphic').click();
      const dialog = page.getByTestId('export-window');
      const receiver = await chromium.launch({ headless: true });
      const receiverContext = await receiver.newContext({ viewport: { width: 1920, height: 1080 } });
      try {
        for (const target of targets) {
          await dialog.getByRole('radio', { name: target, exact: false }).check();
          const pending = page.waitForEvent('download');
          await dialog.getByRole('button', { name: 'Validate & download (' + target + ')', exact: true }).click();
          const file = await pending;
          expect(await file.failure()).toBeNull();
          const bytes = readFileSync((await file.path())!);
          const screenshot = info.outputPath('07-export-' + target.split(' ')[0].toLowerCase() + '.png');
          record.outputs.push(await playPackage(receiverContext, bytes, target, screenshot));
          writeFileSync(info.outputPath(file.suggestedFilename()), bytes);
        }
      } finally { await receiver.close(); }
      record.stages.push('downloaded SPX, CasparCG and OGraf play, data update, stop and replay');
      await dialog.getByTitle('Close', { exact: true }).click();
      await saved.getByTestId('open-graphic').click();
      await page.getByTestId('control-open-editor').click();
      await ready();
      await newGraphic.click();
      await page.getByRole('button', { name: 'Blank graphic', exact: true }).click();
      await ready();
      await expect(frame.locator(artwork)).toBeAttached();
      await expect(field).toHaveCount(0);
      await expect(rectangle).toHaveCount(0);
      await page.getByTestId('open-home').click();
      await expect(project.getByRole('button', { name: new RegExp(savedName) })).toBeVisible();
      const otherProject = projects.locator('.home-project').filter({ has: page.getByRole('heading', { name: 'Untitled project', exact: true }) });
      await expect(otherProject.getByRole('button', { name: /Untitled graphic/ })).toHaveCount(1);
      await expect(project.getByRole('button')).toHaveCount(1);
      record.stages.push('second blank graphic is independent in its new project');
      expect(await zoom()).toBe(1.25);
      expect(record.pageErrors).toEqual([]);
      expect(record.assetFailures).toEqual([]);
      const after = await version();
      record.finalVersion = after;
      expect(after.commit).toBe(before.commit);
    } catch (error) {
      record.failure = typedError(error);
      await shot(context, page, info.outputPath('failure.png')).catch(() => {});
      writeFileSync(info.outputPath('failure-aria.txt'), await page.locator('body').ariaSnapshot().catch(typedError));
      throw error;
    } finally {
      writeFileSync(info.outputPath('receipt.json'), JSON.stringify(record, null, 2));
      await context.close();
    }
  });
}
