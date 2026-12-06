import { expect, test, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import JSZip from 'jszip';
import type { SpxTemplate } from '../src/model/types';

const kit = 'docs/work-specs/editor-r1-5/e6c';
const pin = process.env.R15_PIN!;
const output = process.env.R15_PACKAGES!;
const sourceBytes = readFileSync(join(kit, 'receiving-source.json'));
const source = JSON.parse(sourceBytes.toString()) as SpxTemplate;
const operator = JSON.parse(readFileSync(join(kit, 'operator-data.json'), 'utf8'));
const data = { f0: operator.f0, f1: operator.f1, f2: operator.f2 };
const gsap = readFileSync('src/assets/gsap.min.js');
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const formats = ['spx', 'html-overlay', 'h2r', 'casparcg', 'ograf', 'liveos'] as const;
const origin = 'http://r15-receiving.test';
type Files = Map<string, Buffer>;

function contentType(path: string) {
  const end = path.split('.').pop()!;
  return ({ js: 'text/javascript', mjs: 'text/javascript', json: 'application/json', css: 'text/css',
    woff2: 'font/woff2', svg: 'image/svg+xml', png: 'image/png', html: 'text/html', txt: 'text/plain' } as Record<string, string>)[end] ?? 'application/octet-stream';
}

async function archive(name: string, value: string) {
  const zip = await JSZip.loadAsync(value, { base64: true });
  zip.forEach((_, file) => { file.date = new Date('1980-01-01T00:00:00Z'); });
  const bytes = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  writeFileSync(join(output, name + '.zip'), bytes);
  const files: Files = new Map(await Promise.all(Object.values(zip.files).filter(file => !file.dir).map(async file =>
    [file.name, await file.async('nodebuffer')] as const)));
  const gsapCopies = [...files].filter(([, buffer]) => buffer.includes(gsap)).map(([path]) => path);
  const oflNotices = [...files].filter(([, buffer]) => buffer.includes('SIL OPEN FONT LICENSE')).map(([path]) => path);
  const fonts = [...files].filter(([path, buffer]) => path.endsWith('.woff2') || buffer.includes('data:font/woff2;base64,')).map(([path]) => path);
  const possibleAgplCode = [...files].filter(([path, buffer]) => /\.(m?js|html)$/.test(path)
    && /GNU AFFERO GENERAL PUBLIC LICENSE|SPDX-License-Identifier:\s*AGPL-/i.test(buffer.toString())).map(([path]) => path);
  const receipt = { name, sha256: sha(bytes), bytes: bytes.length, gsapCopies, oflNotices, fonts, possibleAgplCode,
    files: [...files].map(([path, buffer]) => ({ path, bytes: buffer.length, sha256: sha(buffer) })) };
  writeFileSync(join(output, name + '-inventory.json'), JSON.stringify(receipt, null, 2));
  expect(gsapCopies, name + ' standard GSAP bytes and notice').not.toEqual([]);
  expect(oflNotices, name + ' font licence notice').not.toEqual([]);
  expect(fonts, name + ' bundled fonts').not.toEqual([]);
  expect(possibleAgplCode, name + ' AGPL licence markers in executable files').toEqual([]);
  return { files, receipt };
}

async function browserOutput(page: Page, target: typeof formats[number], files: Files) {
  const graphicComponent = target === 'ograf' || target === 'liveos';
  const base = [...files.keys()][0].split('/')[0] + '/';
  const manifestPath = [...files.keys()].find(path => path.endsWith('.ograf.json'));
  const manifest = manifestPath ? JSON.parse(files.get(manifestPath)!.toString()) : null;
  const entry = [...files.keys()].find(path => path.endsWith('.html') && !/controlpanel/i.test(path));
  const errors: string[] = [], missing: string[] = [];
  page.on('pageerror', err => errors.push(err.message));
  await page.route(/.*/, route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) {
      missing.push(url.origin + url.pathname);
      return route.abort();
    }
    const path = decodeURIComponent(url.pathname.slice(1));
    if (!path) return route.fulfill({ contentType: 'text/html', body: '<!doctype html><body style="margin:0"></body>' });
    if (path === 'relay/ping' || /favicon\.ico$|\/relay\/ping$/.test(path)) return route.fulfill({ status: 204 });
    const body = files.get(path);
    if (!body) missing.push(path);
    return route.fulfill({ status: body ? 200 : 404, contentType: contentType(path), body });
  });
  await page.setViewportSize({ width: 1920, height: 1080 });
  if (graphicComponent) {
    expect(manifest?.supportsRealTime).toBe(true);
    await page.goto(origin + '/');
    const address = origin + '/' + manifestPath!.slice(0, manifestPath!.lastIndexOf('/') + 1) + manifest.main.replace(/^\.\//, '');
    const load = await page.evaluate(async url => {
      const Graphic = (await import(url)).default;
      customElements.define('r15-evidence-graphic', Graphic);
      const element = document.createElement('r15-evidence-graphic') as HTMLElement & { load(params: unknown): Promise<unknown> };
      document.body.appendChild(element);
      return element.load({ data: {} });
    }, address);
    expect(load).toMatchObject({ statusCode: 200 });
  } else {
    expect(entry?.startsWith(base) || !!entry).toBe(true);
    await page.goto(origin + '/' + entry);
  }
  const action = async (verb: 'play'|'next'|'stop'|'update'|'dispose') => {
    const result = await page.evaluate(async ({ verb, graphicComponent, target, data }) => {
      if (graphicComponent) {
        const element = document.querySelector('r15-evidence-graphic') as unknown as {
          playAction(arg: unknown): Promise<unknown>; stopAction(arg: unknown): Promise<unknown>;
          updateAction(arg: unknown): Promise<unknown>; dispose(arg: unknown): Promise<unknown>;
        };
        if (verb === 'play' || verb === 'next') return element.playAction(verb === 'next' ? { delta: 1 } : {});
        if (verb === 'update') return element.updateAction({ data });
        if (verb === 'stop') return element.stopAction({});
        return element.dispose({});
      }
      const runtime = window as unknown as { play(): void; next(): void; stop(): void; update(value: string): void };
      if (verb === 'update') return runtime.update(JSON.stringify(data));
      if (verb === 'stop' && target === 'h2r') return runtime.play();
      if (verb === 'dispose') return;
      return runtime[verb]();
    }, { verb, graphicComponent, target, data });
    if (graphicComponent) expect(result).toMatchObject({ statusCode: 200 });
  };
  const root = page.locator('.info-card');
  const box = page.locator('.info-card-box');
  const held = async () => {
    await expect(root).toHaveCSS('opacity', '1');
    await expect(box).toHaveCSS('opacity', '1');
    await expect(box).toHaveCSS('clip-path', 'inset(0px 0% 0px 0px)');
  };
  if (target === 'html-overlay') { await held(); await action('stop'); await expect(root).toHaveCSS('opacity', '0'); }
  await action('update'); await action('play'); await held();
  const field = page.locator('#f0');
  await expect(field).toHaveText(data.f0);
  await page.evaluate(() => document.fonts.ready);
  const fit = await field.evaluate(element => ({
    width: element.getBoundingClientRect().width, room: element.parentElement!.getBoundingClientRect().width,
    font: getComputedStyle(element).fontFamily, size: getComputedStyle(element).fontSize,
    logo: (element.getRootNode() as Document | ShadowRoot).querySelector<HTMLImageElement>('#f5')?.naturalWidth,
  }));
  expect(fit.width).toBeLessThanOrEqual(fit.room);
  expect(fit.font).toContain('Oswald');
  expect(fit.logo).toBe(32);
  await page.screenshot({ path: join(output, target + '-in.png'), omitBackground: true });
  await action('next');
  await expect(page.locator('#f1')).toHaveText(data.f1);
  await expect(page.locator('#f1')).toBeVisible();
  await action('stop'); await expect(root).toHaveCSS('opacity', '0');
  await action('play'); await held(); await expect(field).toHaveText(data.f0);
  if (graphicComponent) await action('dispose');
  expect(errors).toEqual([]); expect(missing).toEqual([]);
  writeFileSync(join(output, target + '-paint.json'), JSON.stringify({ pin, target, fit, errors, missing }, null, 2));
}

test('rebuild R1.5 packages from the pinned candidate', async ({ page }) => {
  expect(pin).toMatch(/^[a-f0-9]{40}$/); expect(output).toBeTruthy();
  mkdirSync(output, { recursive: true });
  await page.goto('/app?editor=foundation#/home');
  const emitted = await page.evaluate(async ({ source, formats }) => {
    const { EXPORT_TARGETS } = await __noacgImport('/src/export/registry.ts');
    const { buildGraphicPackage } = await __noacgImport('/src/export/noacgPackage.ts');
    const { buildShowZip } = await __noacgImport('/src/export/showExport.ts');
    const { exportPackage } = await __noacgImport('/src/bridge/bridgeApi.ts');
    const { composeDocument } = await __noacgImport('/src/preview/composeDocument.ts');
    const input = JSON.stringify(source);
    const outputs: Record<string, string> = {};
    for (const id of formats) {
      const target = EXPORT_TARGETS.find(target => target.id === id)!;
      outputs[id] = await (await target.build(source)).generateAsync({ type: 'base64' });
    }
    outputs.combined = await (await buildGraphicPackage(source)).generateAsync({ type: 'base64' });
    const graphic = { id: 'r15-package-fixture', name: source.name, type: source.type, savedAt: '2026-11-13T00:00:00Z', template: source, layer: 20 };
    const show = { id: 'r15-disposable-show', name: 'R1.5 receiving production', graphics: [graphic], updatedAt: '2026-11-13T00:00:00Z' };
    outputs['production-spx'] = await (await buildShowZip(show as never)).generateAsync({ type: 'base64' });
    return { outputs, bridge: Array.from(await exportPackage(source)), sourcePreserved: input === JSON.stringify(source), preview: composeDocument(source) };
  }, { source, formats });
  expect(emitted.sourcePreserved).toBe(true);
  expect(Buffer.from(emitted.preview).includes(gsap)).toBe(true);
  const packages = [];
  for (const [name, value] of Object.entries(emitted.outputs)) packages.push((await archive(name, value)).receipt);
  const bridge = await archive('bridge-combined', Buffer.from(emitted.bridge).toString('base64'));
  expect(bridge.receipt.sha256).toBe(packages.find(item => item.name === 'combined')!.sha256);
  writeFileSync(join(output, 'receipt.json'), JSON.stringify({ pin, sourceSha256: sha(sourceBytes), gsapSha256: sha(gsap), sourcePreserved: emitted.sourcePreserved,
    previewCarriesGsap: true, bridgeMatchesCombinedPackage: true, packages, bridge: bridge.receipt }, null, 2));
});

for (const target of formats) {
  test('exercise ' + target + ' package in Chromium', async ({ browser }) => {
    const zip = await JSZip.loadAsync(readFileSync(join(output, target + '.zip')));
    const files: Files = new Map(await Promise.all(Object.values(zip.files).filter(file => !file.dir).map(async file =>
      [file.name, await file.async('nodebuffer')] as const)));
    const page = await browser.newPage();
    try { await browserOutput(page, target, files); } finally { await page.close(); }
  });
}
