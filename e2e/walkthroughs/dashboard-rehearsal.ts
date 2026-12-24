// THE DASHBOARD REHEARSAL (docs/work-specs/operator-dashboards/spec.md, "Proof"): the 30-minute
// election show of ./_rehearsal.ts run from a dashboard, minute by minute in compressed time, on the
// offline production page with a faked NoaCG Bridge. PROGRAM's own frames say what is on air. Not a
// spec of any suite: ./rehearsal.config.ts says how to run it. PICTURES names a folder for screenshots.

import { mkdirSync } from 'node:fs';
import { test, expect, type Page } from '@playwright/test';
import { awaitDurableReady, settleDurableWrites } from '../_durable';
import { fakeBridge, seedSettings, type Fake } from '../_fakeBridge';
import { Operator, selectOf } from './_operator';
import { DISTRICTS, SERVER, districtResults, newCount, openRehearsal } from './_rehearsal';

const PICTURES = process.env.PICTURES;
const shot = async (page: Page, name: string) => {
  if (!PICTURES) return;
  mkdirSync(PICTURES, { recursive: true });
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${PICTURES}/${name}.png` });
};
const program = (page: Page, graphic: string) => page.frameLocator(`[data-testid="program-stage"] iframe[title="${graphic}"]`);
const preview = (page: Page) => page.frameLocator('[data-testid="production-preview"] iframe[title="Cue preview"]');
const key = (page: Page, name: string) => page.getByTestId('dashboard').locator('.pd-key').filter({ has: page.locator('.pd-key-name', { hasText: new RegExp(`^${name}`) }) });
/** Longer than a key's settle time after its action changed, as a person who has read it is. */
const settled = (page: Page) => page.waitForTimeout(750);
const press = async (page: Page, name: string) => { await settled(page); await key(page, name).getByTestId('dashboard-key').click(); };
const choice = (page: Page, name: string) => page.getByTestId('dashboard-choice').filter({ has: page.locator('strong', { hasText: new RegExp(`^${name}$`) }) });
const tab = (page: Page, name: string) => page.getByTestId('dashboard-tab').filter({ hasText: name }).click();
const place = (page: Page) => page.getByTestId('dashboard-at');
const live = (page: Page, name: string, on = true) => (on ? expect(key(page, name)).toHaveAttribute('data-live', 'true') : expect(key(page, name)).not.toHaveAttribute('data-live', 'true'));

async function open(page: Page, dir: string, size = { width: 1366, height: 768 }): Promise<{ id: string; fake: Fake; errors: string[] }> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.setViewportSize(size);
  await seedSettings(page);
  const fake = await fakeBridge(page, SERVER);
  const consent = page.getByTestId('analytics-consent');
  await page.addLocatorHandler(consent, () => consent.getByRole('button', { name: 'No thanks' }).click());
  const id = await openRehearsal(page, dir);
  return { id, fake, errors };
}
/** The rundown's next cue, taken with the page's own keys. */
async function next(page: Page, label: string) {
  await page.keyboard.press('ArrowDown');
  await expect(place(page)).toHaveText(label);
  await page.keyboard.press(' ');
}

test('the 30-minute show, from the dashboard', async ({ page, context }, info) => {
  const { id, fake, errors } = await open(page, info.outputDir);
  await page.getByTestId('look-dashboard').click();
  await page.getByTestId('dashboard-fold').click();

  await test.step('00:00 lights, film, music', async () => {
    await expect(place(page)).toHaveText('Studio lights up');
    await page.keyboard.press(' ');
    await expect.poll(() => fake.osc.length).toBe(1);
    await next(page, 'Opening film');
    await live(page, 'Opening film');
    await next(page, 'Opening music');
    await live(page, 'Opening music');
    await expect(page.getByTestId('clip-clock-time')).toBeVisible();
    await shot(page, '01-opening');
  });

  await test.step('00:40 studio: host, bug, ticker', async () => {
    await next(page, 'Host: Maria Lind');
    await expect(program(page, 'Uutishuone name strap').locator('#f0')).toHaveText('Maria Lind');
    await press(page, 'Opening film');
    await live(page, 'Opening film', false);
    await press(page, 'Opening music');
    await live(page, 'Opening music', false);
    // SPACE after a key was clicked is still the rundown's Take, never a second press of that key.
    await next(page, 'Count status');
    await live(page, 'Count status');
    await live(page, 'Opening music', false);
    await next(page, 'Headlines');
    await expect(place(page)).toHaveText('Headlines');
  });

  await test.step('05:00 the district map: staging, then Update all', async () => {
    await tab(page, 'Results');
    await next(page, 'National result');
    await next(page, 'Analyst: Tom Aalto');
    await press(page, 'National result');
    await live(page, 'National result', false);
    await press(page, 'District');
    await live(page, 'District');
    await expect(program(page, 'District map').locator('#f0')).toHaveText('Northfield');
    await expect(program(page, 'District result').locator('#f0')).toHaveText('Northfield');
    await choice(page, 'Districts').getByTestId('choice-item').filter({ hasText: 'Lakeside' }).click();
    await expect(choice(page, 'Districts').getByTestId('choice-update')).toHaveText('Update all (2)');
    await shot(page, '02-district-staged');
    await expect(program(page, 'District map').locator('#f0')).toHaveText('Northfield');
    await expect(program(page, 'District result').locator('#f0')).toHaveText('Northfield');
    await choice(page, 'Districts').getByTestId('choice-update').click();
    await expect(program(page, 'District map').locator('#f0')).toHaveText('Lakeside');
    await expect(program(page, 'District result').locator('#f0')).toHaveText('Lakeside');
    await expect(choice(page, 'Districts').getByTestId('choice-update')).toBeDisabled();
    await expect(place(page)).toHaveText('Analyst: Tom Aalto');
    await shot(page, '03-district-on-air');
  });

  await test.step('09:00 new figures arrive for the district on air', async () => {
    const before = districtResults(0)[3];
    const after = districtResults(1)[3];
    expect(after.s1).not.toBe(before.s1);
    await expect(program(page, 'District result').locator('#f2')).toHaveText(before.s1);
    await newCount(context, id, 1);
    await expect(program(page, 'District result').locator('#f2')).toHaveText(after.s1);
    await expect(program(page, 'Count bug').locator('#f2')).toHaveText('53 of 100 areas counted');
    await expect(program(page, 'District map').locator('#f0')).toHaveText('Lakeside');
  });

  await test.step('10:00 planned candidates, in order', async () => {
    await press(page, 'District');
    await live(page, 'District', false);
    await page.keyboard.press('ArrowDown'); // the District folder's own row
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await expect(place(page)).toHaveText('Aino Example, Northfield');
    await page.keyboard.press(' ');
    await expect(program(page, 'Candidate card').locator('#f0')).toHaveText('Aino Example');
  });

  await test.step('12:00 interruption: a candidate nobody planned, and back', async () => {
    const at = await place(page).innerText();
    await choice(page, 'Candidates').getByTestId('choice-find').fill('emma salo 05');
    const match = choice(page, 'Candidates').getByTestId('choice-item');
    test.skip((await match.count()) !== 1, 'the made-up list no longer has one such person');
    const name = (await match.innerText()).split(' · ')[0];
    await page.keyboard.press('Enter');
    await settled(page);
    await page.getByTestId('dashboard').locator('.pd-key').filter({ hasText: /Any candidate|05 / }).getByTestId('dashboard-key').click();
    await expect(program(page, 'Candidate card').locator('#f0')).toHaveText(name);
    await expect(place(page)).toHaveText(at);
    await shot(page, '04-interruption');
  });

  await test.step('14:00 a late guest: the text changed on a key, and back to the running order', async () => {
    await tab(page, 'Show');
    const at = await place(page).innerText();
    await key(page, 'Guest: Eva Sand').getByTestId('dashboard-open').click();
    await expect(preview(page).locator('#f0')).toHaveText('Eva Sand');
    await page.getByTestId('cue-field-f0').fill('Nora Falk');
    await page.getByTestId('cue-field-f1').fill('Deputy mayor');
    await shot(page, '05-late-guest');
    // The rundown is folded away, so the editor stands over the last keys: TAKE airs the open cue.
    await page.getByTestId('verb-take').click();
    await expect(program(page, 'Uutishuone name strap').locator('#f0')).toHaveText('Nora Falk');
    await page.getByTestId('dashboard-back').click();
    await expect(place(page)).toHaveText(at);
    await expect(page.getByTestId('dashboard-back')).toBeHidden();
  });

  await test.step('16:00 a typing error corrected on air', async () => {
    await key(page, 'Guest: ').getByTestId('dashboard-open').click();
    await page.getByTestId('cue-field-f0').fill('Nora Falck');
    await expect(program(page, 'Uutishuone name strap').locator('#f0')).toHaveText('Nora Falk');
    await page.getByTestId('verb-update').click();
    await expect(program(page, 'Uutishuone name strap').locator('#f0')).toHaveText('Nora Falck');
    // Down goes on from the running order's place, not from the guest.
    await page.keyboard.press('Escape');
    await page.getByTestId('dashboard-next').click();
    await expect(place(page)).toHaveText('Sara Laine, Northfield');
  });

  await test.step('18:00 the countdown, and a report over it', async () => {
    await press(page, 'Next count');
    await live(page, 'Next count');
    const stood = await key(page, 'Credits').boundingBox();
    await press(page, 'Report: the long count');
    await live(page, 'Report: the long count');
    // A clip's clock comes up under the verbs, and no key moves for it.
    await expect(page.getByTestId('clip-clock-time')).toBeVisible();
    expect(await key(page, 'Credits').boundingBox()).toEqual(stood);
    const clock = program(page, 'Clean Clock').locator('.game-timer-clock');
    const first = await clock.innerText();
    await expect.poll(() => clock.innerText(), { timeout: 5000 }).not.toBe(first);
    await shot(page, '06-countdown-and-report');
  });

  await test.step('changing the view never reloads what is on air', async () => {
    const clock = program(page, 'Clean Clock').locator('.game-timer-clock');
    await page.locator('[data-testid="program-stage"] iframe').evaluateAll((all) => all.forEach((f) => ((f as HTMLIFrameElement & { mark?: boolean }).mark = true)));
    const before = await clock.innerText();
    for (const look of ['look-rundown', 'look-dashboard', 'dashboard-fold', 'dashboard-fold']) {
      await page.getByTestId(look).click();
      if (look !== 'look-dashboard') await shot(page, `07-${look}-${await page.getByTestId('dashboard-fold').count() ? await page.getByTestId('dashboard-fold').getAttribute('aria-pressed') : 'none'}`);
      expect(await page.locator('[data-testid="program-stage"] iframe').evaluateAll((all) => all.every((f) => (f as HTMLIFrameElement & { mark?: boolean }).mark === true))).toBe(true);
    }
    const seconds = (t: string) => t.trim().split(':').reduce((s, n) => s * 60 + Number(n), 0);
    expect(seconds(await clock.innerText())).toBeLessThanOrEqual(seconds(before));
    await live(page, 'Next count');
  });

  await test.step('27:00 closing: final result, music, credits, lights', async () => {
    await press(page, 'Report: the long count');
    await press(page, 'Next count');
    await press(page, 'Closing music');
    await live(page, 'Closing music');
    await press(page, 'Credits');
    await live(page, 'Credits');
    await press(page, 'Studio lights down');
    await expect.poll(() => fake.osc.map((o) => o.args[0].value)).toEqual(['1', '0']);
    await shot(page, '08-credits');
    await page.getByTestId('verb-out-all').click();
    await live(page, 'Credits', false);
    await live(page, 'Closing music', false);
  });
  expect(errors).toEqual([]);
});

test('when something is wrong: double taps, gone cues, reload, another person editing', async ({ page, context }, info) => {
  const { id } = await open(page, info.outputDir);
  await page.getByTestId('look-dashboard').click();

  await test.step('two quick taps are one Take', async () => {
    await key(page, 'Host: Maria Lind').getByTestId('dashboard-key').dblclick();
    await live(page, 'Host: Maria Lind');
    await settled(page);
    await live(page, 'Host: Maria Lind');
    await press(page, 'Host: Maria Lind');
    await live(page, 'Host: Maria Lind', false);
  });

  await test.step('long names and changing states never move a key', async () => {
    const boxes = () => page.getByTestId('dashboard-key').evaluateAll((all) => all.map((k) => { const b = k.getBoundingClientRect(); return [b.x, b.y, b.width, b.height].map(Math.round).join(); }));
    const before = await boxes();
    await press(page, 'Guest: Eva Sand');
    await live(page, 'Guest: Eva Sand');
    await press(page, 'Count status');
    await live(page, 'Count status');
    expect(await boxes()).toEqual(before);
  });

  await test.step('a colleague removes one cue and renames another; the place in the rundown stays', async () => {
    const other = await context.newPage();
    await other.goto('/app#/home');
    await other.evaluate(async (show) => {
      const m = await __noacgImport('/src/model/shows.ts');
      const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
      const cue = (label: string) => m.loadShows().find((s) => s.id === show)!.cues!.find((c) => c.label === label)!.id;
      m.removeShowCuesChecked(show, [cue('Reporter: Ida Berg')]);
      m.updateShowCueChecked(show, cue('Reporter: Oskar Holm'), { label: 'Reporter: Otto Holm' });
      await commitDurableWrites();
    }, id);
    await other.close();
    await expect(page.locator('.pd-key.gone')).toContainText('This cue was deleted');
    await expect(page.locator('.pd-key.gone').getByTestId('dashboard-key')).toBeDisabled();
    await expect(key(page, 'Reporter: Otto Holm')).toBeVisible();
    await live(page, 'Count status');
    await shot(page, '10-missing-cue');
  });

  await test.step('arranged by hand, saved, and there after a reload', async () => {
    await page.getByTestId('dashboard-arrange').click();
    await expect(page.locator('.pd-key-press').first()).toBeDisabled();
    await page.locator('.pd-board-tile').filter({ hasText: 'This cue was deleted' }).getByTestId('tile-remove').click();
    await page.getByTestId('tile-add').first().click();
    await page.getByTestId('tile-options').getByRole('searchbox').fill('national');
    await shot(page, '11-arrange');
    await page.getByTestId('tile-option').first().click();
    await page.getByTestId('dashboard-arrange').click();
    await expect(key(page, 'National result').first()).toBeVisible();
    await settleDurableWrites(page);
    await page.reload();
    await awaitDurableReady(page);
    await expect(page.getByTestId('look-dashboard')).toHaveAttribute('aria-pressed', 'true');
    await expect(key(page, 'National result').first()).toBeVisible();
    await expect(page.locator('.pd-key.gone')).toHaveCount(0);
  });

  await test.step('the source goes away: the choice says so and offers nothing', async () => {
    await tab(page, 'Results');
    await newCount(context, id, 2, (tree) => { delete tree.external.election.districts; });
    await expect(page.getByTestId('dashboard-choice').first().getByTestId('choice-item')).toHaveCount(0);
    await shot(page, '12-source-gone');
    await newCount(context, id, 2);
    await expect(choice(page, 'Districts').getByTestId('choice-item')).toHaveCount(DISTRICTS.length);
  });

  await test.step('a tablet', async () => {
    for (const [name, width, height] of [['13-tablet', 1180, 820], ['14-tablet-upright', 820, 1180], ['15-desktop', 1920, 1080]] as const) {
      await page.setViewportSize({ width, height });
      await page.getByTestId('look-dashboard').click();
      await shot(page, name);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
  });
});

test('how many keys fit without scrolling', async ({ page }, info) => {
  const { id } = await open(page, info.outputDir);
  await page.evaluate(async (show) => {
    const m = await __noacgImport('/src/model/shows.ts');
    const { withDashboards } = await __noacgImport('/src/model/profile.ts');
    const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
    const now = m.loadShows().find((s) => s.id === show)!;
    const tiles = [...now.cues!.map((c) => ({ kind: 'cue' as const, id: c.id }))];
    const names = ['Opening and results', 'Candidates and people', 'Closing'];
    m.setShowProfile(show, withDashboards(now.profile, [{ id: 'full', name: 'Everything', groups: names.map((name, i) => ({ name, tiles: tiles.slice(i * 12, i * 12 + 12) })) }]));
    await commitDurableWrites();
  }, id);
  await page.getByTestId('look-dashboard').click();
  await expect(page.getByTestId('dashboard-key')).toHaveCount(32);
  for (const [name, width, height] of [['20-full-laptop', 1366, 768], ['21-full-desktop', 1920, 1080], ['22-full-tablet', 1180, 820]] as const) {
    await page.setViewportSize({ width, height });
    if (width === 1180) await page.getByTestId('dashboard-fold').click();
    const room = await page.locator('.pd-board-body').evaluate((body) => {
      const box = body.getBoundingClientRect();
      const keys = [...body.querySelectorAll('.pd-key')].map((k) => k.getBoundingClientRect());
      const columns = new Set(keys.map((k) => Math.round(k.left))).size;
      return { whole: keys.filter((k) => k.bottom <= box.bottom).length, columns, rowsOfRoom: Math.floor((box.height - 18) / (keys[0].height + 6)), key: `${Math.round(keys[0].width)}x${Math.round(keys[0].height)}` };
    });
    console.log(`ROOM ${name} | ${JSON.stringify(room)}`);
    await shot(page, name);
  }
});

/** One request during the show: the map and the result on air move to another district, and the
 *  planned cue stays the next one. Counted by ./_operator.ts, today's page against the dashboard. */
for (const who of ['set it up', 'second operator'] as const) {
  test(`changing the district on air, counted, ${who}`, async ({ page }, info) => {
    await open(page, info.outputDir);
    const op = new Operator(page, who === 'second operator');
    const planned = 'Aino Example, Northfield';
    const shown = async (name: string) => {
      for (const g of ['District map', 'District result']) await expect(program(page, g).locator('#f0')).toHaveText(name);
    };
    for (const cue of ['District map', 'District result', planned]) {
      await selectOf(page, cue).click();
      if (cue !== planned) await page.getByTestId('verb-take').click();
    }
    await shown('Northfield');
    await op.rest();
    const today = await op.task('today', async () => {
      op.decide();
      for (const cue of ['District map', 'District result']) {
        await op.click(selectOf(page, cue));
        await op.choose(page.getByTestId('cue-candidate-pick'), (t) => t.includes('Southport'));
        await op.click(page.getByTestId('verb-update'));
      }
      await op.click(selectOf(page, planned));
      await shown('Southport');
    });
    await page.getByTestId('look-dashboard').click();
    await tab(page, 'Results');
    await op.rest();
    const board = await op.task('dashboard', async () => {
      op.decide();
      await op.click(choice(page, 'Districts').getByTestId('choice-item').filter({ hasText: 'Lakeside' }));
      await op.click(choice(page, 'Districts').getByTestId('choice-update'));
      await shown('Lakeside');
    });
    for (const r of [today, board]) console.log(`COUNTED ${who} | ${r.task} | ${r.presses} presses | ${r.moves} moves | ${r.scrolls + r.modelledScrolls} scrolls | ${r.estimateS} s`);
    expect(board.presses).toBeLessThan(today.presses);
  });
}
