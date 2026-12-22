import test from 'node:test';
import { chromium, expect } from '@playwright/test';
import { serve } from './server.mjs';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer } from 'vite';
import { createServer as http } from 'node:http';
import offline from '../playwright.config.ts';
import '../scripts/lib/tsResolve.mjs';
const { sampleTour } = await import('../src/control/tourFeed.ts');

test(
  'Disc golf scorecard survives Creator handoff, Studio stages changes until Update',
  { timeout: 110000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'tour-check-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const { origin, server } = await serve({ dir });
    t.after(() => server.close());
    const { url, env } = offline.webServer[0];
    Object.assign(process.env, env);
    const studio = await createServer({
      logLevel: 'error',
      server: { host: '127.0.0.1', port: Number(new URL(url).port), open: false, strictPort: true },
    });
    await studio.listen();
    t.after(() => studio.close());
    const b = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined });
    t.after(() => b.close());
    const p = await b.newPage({ viewport: { width: 1600, height: 1000 } });
    p.setDefaultTimeout(7500);
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    const data = structuredClone(sampleTour);
    const feed = http((_, res) => {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.end(JSON.stringify(data));
    });
    await new Promise((r) => feed.listen(0, '127.0.0.1', r));
    t.after(() => feed.close());
    const api = 'http://127.0.0.1:' + feed.address().port;
    await p.route('**/*', (r) =>
      [url, origin, api].includes(new URL(r.request().url()).origin) ? r.continue() : r.abort(),
    );
    const btn = (name) => p.getByRole('button', { name, exact: true }).first();
    const click = async (n) => btn(n).click();
    const desk = p.locator('.tour-desk');
    const choose = async () => desk.getByRole('button', { name: /Mika Laine/ }).click();
    const loadFeed = async () => {
      await click('Data source');
      await p.getByLabel('Public JSON URL').fill(api + '/scores.json');
      await click('Read feed');
      await click('Stage scores');
    };
    const pack = join(dir, 'Pine-Open.noacgpack.json');
    try {
      await p.goto(origin);
      await click('Projects');
      await p.getByLabel('New project name').fill('Pine Open');
      await click('Create project');
      await click('Browse templates and packages');
      await click('Disc golf');
      await click('Keep in draft');
      await click('Collapse chat');
      await click('Controls');
      await expect(desk).toContainText('PINE OPEN');
      await p.getByLabel('Playing group').selectOption('B');
      await expect(desk).toContainText('Kerttu Heikkilä');
      await p.getByLabel('Playing group').selectOption('A');
      await expect(desk).toContainText('Aino Koskinen');
      await click('Edit card');
      await desk.getByLabel('hole', { exact: true }).fill('15');
      await click('Stage edits');
      await expect(desk).toContainText('Hole 15');
      await loadFeed();
      await expect(desk).toContainText('Hole 14');
      await choose();
      await expect(desk.getByRole('button', { name: /Mika Laine/ })).toHaveAttribute('aria-pressed', 'true');
      await click('Take Player');
      const trial = p.frameLocator('.nc-monitor:last-child iframe[title="Player"]');
      await expect(trial.locator('#f0')).toHaveText('Mika Laine');
      await click('Take Hole');
      await click('Take Lead card');
      await expect(
        p.frameLocator('.nc-monitor:last-child iframe[title="Lead card"]').locator('#f7'),
      ).toHaveText('Mika Laine');
      await desk.getByTitle('Preview Player').click();
      await click('Fields');
      await p.locator('.nc-fields').getByLabel('Event').fill('Private draft');
      await click('Fields');
      const bulk = btn('Update all (2)');
      const trialGroup = p.frameLocator('.nc-monitor:last-child iframe[title="Lead card"]');
      await expect(bulk).toHaveCount(0);
      await click('+1');
      await expect(bulk).toBeEnabled();
      await expect(trial.locator('#f2')).toHaveText('−10');
      await expect(trialGroup.locator('#f8')).toHaveText('−10');
      await bulk.click();
      await expect(trial.locator('#f2')).toHaveText('−9');
      await expect(trialGroup.locator('#f8')).toHaveText('−9');
      await expect(trial.locator('#f5')).toHaveText('PINE OPEN');
      await expect(desk.locator('.td-edited')).toHaveCount(1);
      await expect(bulk).toHaveCount(0);
      await expect(btn('Out Hole')).toBeVisible();
      await expect(btn('Take Leaderboard')).toBeVisible();
      await click('−1');
      await bulk.click();
      await expect(trial.locator('#f2')).toHaveText('−10');
      await click('Studio pack');
      const down = p.waitForEvent('download');
      await click('Download Studio pack');
      await (await down).saveAs(pack);
      expect((await readFile(pack, 'utf8')).includes(api)).toBe(false);
      await p.goto(url + '/app#/home/productions');
      const card = p.getByTestId('import-pack-card');
      await card.waitFor({ timeout: 40000 });
      await card.getByTestId('import-pack-file').setInputFiles(pack);
      await expect(p.getByTestId('production-page')).toContainText('Pine Open');
      await expect(desk).toContainText('PINE OPEN');
      await click('Take Player');
      const air = (name) => p.frameLocator('[data-testid="program-stage"] iframe[title="' + name + '"]');
      await expect(air('Player').locator('#f2')).toHaveText('−10');
      await click('Take Lead card');
      await desk.getByTitle('Preview Player').click();
      await loadFeed();
      data.players[1].score = -13;
      await click('Refresh');
      await expect(desk).toContainText('−10 → −13');
      await click('Stage scores');
      await expect(desk).toContainText('−13');
      await expect(air('Player').locator('#f2')).toHaveText('−10');
      await expect(desk.locator('.td-edited')).toHaveCount(2);
      await expect(bulk).toBeEnabled();
      await p.getByTestId('verb-update').click();
      await expect(bulk).toHaveCount(0);
      await expect(desk.locator('.td-edited')).toHaveCount(1);
      await expect(air('Player').locator('#f2')).toHaveText('−13');
      await expect(air('Lead card').locator('#f8')).toHaveText('−10');
      await desk.getByTitle('Preview Lead card').click();
      await p.getByTestId('verb-update').click();
      await expect(air('Lead card').locator('#f8')).toHaveText('−13');
      // Preview an unrelated graphic while updating two live layers.
      await click('Take Hole');
      await desk.getByTitle('Preview Leaderboard').click();
      await click('+1');
      await expect(bulk).toBeEnabled();
      await expect(desk.locator('.td-batch')).toContainText('Player + Lead card');
      const stage = p.getByTestId('program-stage');
      const plays = await stage.getAttribute('data-plays');
      await expect(air('Player').locator('#f2')).toHaveText('−13');
      await expect(air('Lead card').locator('#f8')).toHaveText('−13');
      await bulk.click();
      await expect(air('Player').locator('#f2')).toHaveText('−12');
      await expect(air('Lead card').locator('#f8')).toHaveText('−12');
      await expect(air('Player').locator('#f3')).toHaveText('T1');
      await expect(air('Lead card').locator('#f9')).toHaveText('T1');
      await expect(air('Hole').locator('#f0')).toHaveText('14');
      await expect(desk.locator('.td-edited')).toHaveCount(0);
      await expect(desk.getByTitle('Preview Leaderboard')).toHaveAttribute('aria-pressed', 'true');
      await expect(btn('Take Leaderboard')).toBeVisible();
      expect(plays).not.toBeNull();
      expect(await stage.getAttribute('data-plays')).toBe(plays);
      await click('−1');
      await bulk.click();
      await expect(air('Lead card').locator('#f8')).toHaveText('−13');
      await click('Out Hole');
      await click('Out Player');
      await click('Out Lead card');
      await click('Take Leaderboard');
      await expect(air('Leaderboard').locator('#f2')).toHaveText('Mika Laine');
      await expect(air('Leaderboard').locator('#f3')).toHaveText('−13');
      for (const field of ['f2', 'f3', 'f6', 'f7']) {
        await expect(air('Leaderboard').locator('#' + field)).toHaveCSS('opacity', '1');
      }
      await click('Out Leaderboard');
      await click('Refresh');
      await click('Cancel');
      await click('Data source');
      await p
        .getByLabel('Scorecard file')
        .setInputFiles({ name: 'invalid.json', mimeType: 'application/json', buffer: Buffer.from('{}') });
      await expect(desk.getByRole('alert')).toContainText('players');
      await expect(desk).toContainText('−13');
      await p.reload();
      await expect(desk).toContainText('−13', { timeout: 20000 });
      expect(errors).toEqual([]);
    } catch (e) {
      console.log((await p.locator('body').innerText()).slice(0, 800));
      throw e;
    }
  },
);
