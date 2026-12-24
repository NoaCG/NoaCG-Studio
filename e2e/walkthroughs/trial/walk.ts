// Both rounds of the packed trial, done as an operator would, so nobody is handed a request that the
// page cannot do. Reads walkthrough-output/trial, which ./pack.mjs makes.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type FrameLocator } from '@playwright/test';

const folder = fileURLToPath(new URL('../../../walkthrough-output/trial/', import.meta.url));

test('both rounds, from the packed folder', async ({ page }, info) => {
  test.setTimeout(180_000);
  const server = spawn(process.execPath, ['server.mjs'], { cwd: folder });
  await new Promise((ready) => server.stdout.once('data', ready));
  const outside: string[] = [];
  const errors: string[] = [];
  page.on('request', (r) => { if (/^(http|ws)/.test(r.url()) && !/^http:\/\/127\.0\.0\.1:459[89]\//.test(r.url())) outside.push(r.url()); });
  page.on('pageerror', (e) => errors.push(e.message));
  try {
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.goto('http://127.0.0.1:4599/');
    await page.getByRole('button', { name: 'Start' }).click();
    const s: FrameLocator = page.frameLocator('#studio');
    const bar = (name: string) => page.locator('#bar').getByRole('button', { name, exact: true }).click();
    const air = (graphic: string) => s.frameLocator(`[data-testid="program-stage"] iframe[title="${graphic}"]`).locator('#f0');
    const cue = (label: string) => s.getByTestId('select-cue').filter({ hasText: label }).first();
    const key = async (name: string) => { await page.waitForTimeout(750); await s.locator('.pd-key').filter({ has: s.locator('.pd-key-name', { hasText: new RegExp(`^${name}`) }) }).getByTestId('dashboard-key').click(); };
    const choice = (name: string) => s.getByTestId('dashboard-choice').filter({ has: page.locator('strong', { hasText: new RegExp(`^${name}$`) }) });
    const take = async (label: string) => { await cue(label).click(); await s.getByTestId('verb-take').click(); };
    const out = async (label: string) => { await cue(label).click(); await s.getByTestId('verb-out').click(); };
    const pick = async (label: string, row: RegExp) => {
      await cue(label).click();
      const select = s.getByTestId('cue-candidate-pick');
      const text = (await select.locator('option').allInnerTexts()).find((t) => row.test(t));
      await select.selectOption({ label: text! });
    };
    const says = (text: string) => expect(page.locator('#bar b')).toContainText(text);
    const request = async (text: string, act: () => Promise<void>) => {
      await bar('Show the request');
      await says(text);
      await act();
      await bar('Done');
      await bar('Yes');
    };

    await expect(s.getByTestId('select-cue').first()).toBeVisible({ timeout: 30_000 });
    await bar('Start');
    await expect(s.getByTestId('select-cue').first()).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(1500);
    await request('count status', async () => { await take('Count status'); await take('Headlines'); });
    await request('Maria Lind', async () => { await take('Host: Maria Lind'); await expect(air('Uutishuone name strap')).toHaveText('Maria Lind'); await out('Host: Maria Lind'); });
    await request('district map', async () => { await take('District map'); await take('District result'); await expect(air('District map')).toHaveText('Northfield'); });
    await request('Southport', async () => {
      for (const c of ['District map', 'District result']) { await pick(c, /Southport/); await s.getByTestId('verb-update').click(); await expect(air(c)).toHaveText('Southport'); }
      await page.screenshot({ path: info.outputPath('rundown.png') });
    });
    await request('Aino Example', async () => { await out('District map'); await out('District result'); await take('Aino Example, Northfield'); await expect(air('Candidate card')).toHaveText('Aino Example'); });
    await request('Emma Salo', async () => { await pick('Any candidate', /Emma Salo .*05 109/); await s.getByTestId('verb-take').click(); await expect(air('Candidate card')).toHaveText('Emma Salo'); });
    await request('Sara Laine', async () => { await take('Sara Laine, Northfield'); await expect(air('Candidate card')).toHaveText('Sara Laine'); });
    await request('Nora Falk', async () => { await cue('Guest: Eva Sand').click(); await s.getByTestId('cue-field-f0').fill('Nora Falk'); await s.getByTestId('cue-field-f1').fill('Deputy mayor'); await s.getByTestId('verb-take').click(); await expect(air('Uutishuone name strap')).toHaveText('Nora Falk'); });
    await request('Nora Falck', async () => { await s.getByTestId('cue-field-f0').fill('Nora Falck'); await s.getByTestId('verb-update').click(); await expect(air('Uutishuone name strap')).toHaveText('Nora Falck'); });
    await request('everything off', async () => { await s.getByTestId('verb-out-all').click(); });

    await expect(s.getByTestId('dashboard')).toBeVisible({ timeout: 30_000 });
    await bar('Start');
    await expect(s.getByTestId('dashboard')).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(1500);
    const tab = (name: string) => s.getByTestId('dashboard-tab').filter({ hasText: name }).click();
    await request('headlines', async () => { await key('Headlines'); await key('Count status'); });
    await request('Tom Aalto', async () => { await key('Analyst'); await expect(air('Uutishuone name strap')).toHaveText('Tom Aalto'); await key('Analyst'); });
    await request('district map', async () => { await tab('Results'); await key('District'); await expect(air('District map')).toHaveText('Northfield'); });
    await request('Riverbend', async () => {
      await choice('Districts').getByTestId('choice-item').filter({ hasText: 'Riverbend' }).click();
      await page.screenshot({ path: info.outputPath('dashboard.png') });
      await choice('Districts').getByTestId('choice-update').click();
      for (const c of ['District map', 'District result']) await expect(air(c)).toHaveText('Riverbend');
    });
    await request('Aino Example', async () => {
      await key('District');
      while (!(await s.getByTestId('dashboard-at').innerText()).startsWith('Aino Example')) await s.getByTestId('dashboard-next').click();
      await s.getByTestId('verb-take').click();
      await expect(air('Candidate card')).toHaveText('Aino Example');
    });
    await request('Sara Mäki', async () => { await choice('Candidates').getByTestId('choice-find').fill('08 103'); await choice('Candidates').getByTestId('choice-item').first().click(); await key('Any candidate|^08|^Sara Mäki'); await expect(air('Candidate card')).toHaveText('Sara Mäki'); });
    await request('Sara Laine', async () => { await s.getByTestId('dashboard-next').click(); await s.getByTestId('verb-take').click(); await expect(air('Candidate card')).toHaveText('Sara Laine'); });
    await request('Pia Lindh', async () => { await tab('Show'); await s.locator('.pd-key').filter({ hasText: 'Guest: Eva Sand' }).getByTestId('dashboard-open').click(); await s.getByTestId('cue-field-f0').fill('Pia Lindh'); await s.getByTestId('cue-field-f1').fill('City manager'); await key('Guest: '); await expect(air('Uutishuone name strap')).toHaveText('Pia Lindh'); });
    await request('Pia Lind.', async () => { await s.getByTestId('cue-field-f0').fill('Pia Lind'); await s.getByTestId('verb-update').click(); await expect(air('Uutishuone name strap')).toHaveText('Pia Lind'); });
    await request('everything off', async () => { await s.getByTestId('verb-out-all').click(); });

    await page.locator('textarea').first().fill('The dashboard.');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.locator('#out')).toBeVisible();
    const text = readFileSync(`${folder}result.txt`, 'utf8');
    console.log(text);
    expect(text.match(/, ok$/gm)).toHaveLength(20);
    expect(outside).toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    server.kill();
  }
});
