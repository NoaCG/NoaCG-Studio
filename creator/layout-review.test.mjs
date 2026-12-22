import { test } from 'node:test';
import { chromium, expect } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { serve } from './server.mjs';
import { storage } from './storage.mjs';

test(
  'Inspect draft values without saving, then prepare a targeted repair with no agent call',
  { timeout: 60000 },
  async (t) => {
    const dir = await mkdtemp(path.join(tmpdir(), 'creator-layout-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const { origin, server } = await serve({ dir });
    t.after(() => server.close());
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined });
    t.after(() => browser.close());
    const p = await browser.newPage({ viewport: { width: 1366, height: 900 } });
    p.setDefaultTimeout(10000);
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('request', (req) => {
      if (/\/(ask|author)(?:\?|$)/.test(req.url())) errors.push('Unexpected request ' + req.url());
    });
    const click = (name) => p.getByRole('button', { name, exact: true }).first().click();
    const repo = storage(dir);
    const sample = p.frameLocator('dialog iframe').locator('#f0');
    await p.goto(origin);
    await click('Lower third');
    await click('Check fit');
    await p.locator('.fitResult').click();
    await expect(sample).toHaveText(/\S/);
    const original = await sample.innerText();
    await click('Long text');
    await expect(sample).toHaveText(/Konstantopoulos/);
    await click('Current');
    await expect(sample).toHaveText(original);
    await p.keyboard.press('Escape');
    expect(await repo.list()).toEqual([]);
    await click('Keep in draft');
    await expect(p.locator('.review')).toHaveCount(0);
    const id = (await repo.list())[0].id;
    const project = await repo.load(id);
    expect(project.graphics[0].template.fields[0].value).toBe(original);
    // A deliberately undersized name in a saved project should open the actual
    // diagnostic and prefill a repair message. No hosted agent is needed.
    project.graphics[0].template.css += '\n#f0 {font-size:10px!important;}';
    project.board = {
      version: 1,
      title: 'Studio guests',
      selector: 'Guest',
      selected: 'a',
      records: [
        { id: 'a', label: 'Host', values: { person: original } },
        { id: 'b', label: 'Guest', values: { person: 'Aino Laaksonen' } },
      ],
      controls: [
        {
          graphic: project.graphics[0].template.name,
          group: 'On stage',
          label: 'Name',
          fields: { f0: 'person' },
        },
      ],
    };
    await repo.save(project);
    const before = await repo.load(id);
    await p.reload();
    await p.getByLabel('Message', { exact: true }).fill('Keep the palette.');
    await click('Studio pack');
    await click('Run Studio checks');
    await expect(p.locator('.fitResult')).toContainText('Review fit');
    await p.locator('.fitResult').click();
    await expect(p.locator('.fitComparison li').first()).toBeVisible();
    await p.getByLabel('Preview dashboard record').selectOption('b');
    await expect(sample).toHaveText('Aino Laaksonen');
    await click('Current');
    await expect(sample).toHaveText(original);
    await p.setViewportSize({ width: 390, height: 844 });
    expect(await p.locator('dialog').evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await click('Prepare agent message');
    await expect(p.getByLabel('Message', { exact: true })).toHaveValue(/^Keep the palette\.[\s\S]*10px/);
    await expect(p.locator('dialog')).toHaveCount(0);
    expect(await repo.load(id)).toEqual(before);
    expect(errors).toEqual([]);
  },
);
