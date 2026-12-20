import { test } from 'node:test';
import { chromium, expect } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { serve } from './server.mjs';
import { storage } from './storage.mjs';

// A real browser and local server. No CLI conversation, paid or otherwise, in CI.
test(
  'Blank draft, manual reviews, history after restart, table updates and Studio pack',
  { timeout: 80000 },
  async (t) => {
    const dir = await mkdtemp(path.join(tmpdir(), 'creator-review-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const b = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined });
    t.after(() => b.close());
    const p = await b.newPage({ viewport: { width: 1366, height: 768 } });
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    p.setDefaultTimeout(7500);
    const button = (name) => p.getByRole('button', { name, exact: true }).first();
    const click = async (name) => button(name).click();
    const field = (name) => p.getByLabel(name, { exact: true });
    const repo = storage(dir);
    const snapshot = async () => repo.load((await repo.list())[0].id);
    async function boot() {
      const { server, origin } = await serve({ dir });
      t.after(() => server.close());
      await p.goto(origin);
      await button('Projects').waitFor();
      return server;
    }
    const first = await boot();
    await click('Interview me');
    await click('Sports broadcast');
    await click('A lower third');
    await click('Bold and animated');
    await expect(field('Message')).toHaveValue(/Sports broadcast/);
    await field('Message').fill('');
    await click('Lower third');
    await click('Discard');
    expect(await repo.list()).toEqual([]);
    await click('Lower third');
    await click('Keep in draft');
    await click('Adjust');
    await field('Name').fill('Mari Järvinen');
    await field('Graphic name').fill('Roster');
    await field('Layer').fill('6');
    await click('Review changes');
    await click('Before');
    await click('View changes');
    await click('Keep in draft');
    await button('Adjust').waitFor({ state: 'visible' });
    await expect(p.locator('.review')).toHaveCount(0);
    const changed = (await snapshot()).graphics[0];
    expect(changed.template.settings.webplayout).toBe('6');
    expect(changed.template.html).toContain('<title>Roster</title>');
    expect(changed.template.fields[0].value).toBe('Mari Järvinen');
    await click('Undo');
    await expect(button('Redo')).toBeEnabled();
    await p.goto('about:blank');
    first.close();
    await boot();
    await click('Undo');
    await expect(button('Lower third')).toBeVisible();
    await click('Redo');
    await expect(p.locator('.tile')).toHaveCount(1);
    await click('Redo');
    await expect(button('Redo')).toHaveCount(0);
    expect((await snapshot()).graphics[0].template.fields[0].value).toBe('Mari Järvinen');
    await click('Add');
    await click('Connect data');
    await field('Import data file').setInputFiles({
      name: 'roster.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('Name,Title\nTytti Koivu,Reporter\nLumi Järvi,Host'),
    });
    await field('Use row 2').check();
    await click('Save data');
    await expect(p.locator('dialog')).toHaveCount(0);
    await p.reload();
    await click('Open Roster');
    await expect(p.frameLocator('iframe').locator('#f0')).toHaveText('Lumi Järvi');
    // A fade resets inline props. Assert final logo placement after entrance
    // and after a replay, with an image larger than the strap itself.
    await click('Adjust');
    await p.getByRole('combobox', { name: 'Motion', exact: true }).selectOption('Essential');
    await click('Review changes');
    await click('Keep in draft');
    await click('Add');
    const chooser = p.waitForEvent('filechooser');
    await click('Upload files');
    await (await chooser).setFiles('public/noacg-mark-512.png');
    await click('Use as logo');
    await click('Keep in draft');
    const mark = p.frameLocator('iframe').locator('#creator-mark');
    await expect(mark).toHaveJSProperty('naturalWidth', 512);
    await click('Out');
    await click('In');
    await expect(p.frameLocator('iframe').locator('.lower-third')).toHaveCSS('opacity', '1');
    expect(
      await mark.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return r.height >= 80 && r.height < 110 && r.bottom < el.parentElement.getBoundingClientRect().top;
      }),
    ).toBe(true);
    await click('Controls');
    await expect(p.frameLocator('.nc-monitor:first-child iframe').locator('.lower-third')).toHaveCSS(
      'opacity',
      '1',
    );
    await click('Take Roster');
    await expect(p.frameLocator('.nc-picture >> nth=1 >> iframe').locator('#f0')).toHaveText('Lumi Järvi');
    await click('Studio pack');
    const download = p.waitForEvent('download');
    await click('Download Studio pack');
    const stream = await (await download).createReadStream();
    let raw = '';
    stream.setEncoding('utf8');
    for await (const part of stream) raw += part;
    const pack = JSON.parse(raw);
    expect(pack.version).toBe(3);
    expect(pack.graphics[0].layer).toBe(6);
    expect(raw).not.toContain('Tytti Koivu');
    expect(raw).not.toContain('Mari Järvinen');
    expect(pack.graphics[0].html).toMatch(/id="f0"[^>]*>Lumi Järvi</);
    expect(raw).not.toContain('roster.csv');
    expect(raw).toContain('Lumi Järvi');
    await click('Close');
    await click('Projects');
    await field('New project name').fill('Next broadcast');
    await click('Create project');
    await expect(button('Lower third')).toBeVisible();
    await click('Projects');
    await p.locator('button.projectRow').filter({ hasText: 'Untitled show' }).click();
    await expect(p.locator('.tile')).toHaveCount(1);
    expect(errors).toEqual([]);
  },
);
