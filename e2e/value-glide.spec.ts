// covers: src/templates/shared/valueGlide.ts, src/templates/infographics/**, src/templates/poll/**
//
// AN UPDATE ON AIR MOVES A DATA BOARD TO ITS NEW VALUES (docs/DATA_BOARD_GLIDE.md, issue #973):
// bars run from the old length to the new one, figures count, rows travel to their new place, and
// the entrance never plays again. Each board is the document /output and the preview run
// (composeDocument) and the CasparCG package's own file, on a paused clock, so every frame looked
// at is one the case asked for. The OGraf package's case is in ograf-lifecycle.spec.ts.

import { test, expect, type Page } from '@playwright/test';
import { installDoor } from './_door';

test.beforeEach(({ context }) => installDoor(context));

const ORIGIN = 'http://value-glide.local';

/** One frame: every row by its name, and the board's own figures. */
interface Frame { rows: Record<string, { width: number; figure: string; y: number }>; figure: string; ring: number; box: number }

const READ = `(() => {
  const text = (el) => (el ? el.textContent.trim() : '');
  const rows = {};
  for (const row of document.querySelectorAll('.infographic-row, .poll-row')) {
    rows[text(row.querySelector('.infographic-party, .infographic-bar-label, .poll-row-label'))] = {
      width: parseFloat(row.querySelector('.infographic-bar-fill, .poll-bar-fill').style.width),
      figure: text(row.querySelector('.infographic-bar-num, .infographic-bar-value, .poll-row-value')),
      y: Math.round(row.offsetTop + Number(gsap.getProperty(row, 'y'))),
    };
  }
  const ring = document.querySelector('.infographic-ring-fill');
  return {
    rows, figure: text(document.querySelector('.infographic-value, .infographic-seats')),
    ring: ring ? parseFloat(getComputedStyle(ring).strokeDashoffset) : 0,
    box: Number(getComputedStyle(document.querySelector('.infographic-box, .poll-box')).opacity),
  };
})()`;

/** Open the designs, each as the studio's document or as its CasparCG file, on a paused clock. */
async function open(page: Page, id: string, as: 'studio' | 'casparcg' = 'studio') {
  await page.goto('/app');
  const html = await page.evaluate(async ({ id, as }) => {
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const { composeDocument } = await __noacgImport('/src/preview/composeDocument.ts');
    const { casparTarget } = await __noacgImport('/src/export/targets/casparcg.ts');
    const template = variantById(id)!.create({});
    if (as === 'studio') return composeDocument(template, {});
    const zip = await casparTarget.build(template);
    const name = Object.keys(zip.files).find((n) => n.endsWith('.html') && !n.endsWith('controlpanel.html'))!;
    return zip.file(name)!.async('string');
  }, { id, as });
  await page.route(`${ORIGIN}/**`, (route) =>
    new URL(route.request().url()).pathname === '/' ? route.fulfill({ contentType: 'text/html', body: html }) : route.abort());
  await page.clock.install({ time: new Date('2026-12-24T18:00:00Z') });
  await page.goto(`${ORIGIN}/`);
  await page.clock.pauseAt(new Date('2026-12-24T18:01:00Z'));
}
const read = (page: Page) => page.evaluate(READ) as Promise<Frame>;
const run = (page: Page, ms: number) => page.clock.runFor(ms);
const update = (page: Page, data: Record<string, string | null>) => page.evaluate((d) => (window as unknown as { update(d: string): void }).update(d), JSON.stringify(data));
const call = (page: Page, name: 'play' | 'stop' | 'next') => page.evaluate((n) => { (window as unknown as Record<string, () => void>)[n](); }, name);

const FIRST = { f0: 'Reds | 40\nBlues | 30\nGreens | 10' };
const SECOND = { f0: 'Blues | 45\nReds | 40\nGreens | 18' };
const THIRD = { f0: 'Greens | 50\nBlues | 45\nReds | 40' };

for (const as of ['studio', 'casparcg'] as const) {
  test(`two Updates on air: bars, figures and rows move to the new values (${as})`, async ({ page }) => {
    await open(page, 'ig34', as);
    await update(page, FIRST);
    await call(page, 'play');
    await run(page, 4_000);
    let before = await read(page);
    expect(before.rows).toMatchObject({ Reds: { width: 100, figure: '40' }, Blues: { width: 75, figure: '30' }, Greens: { width: 25, figure: '10' } });

    for (const [data, figures] of [[SECOND, ['45', '40', '18']], [THIRD, ['45', '40', '50']]] as const) {
      await update(page, data);
      await run(page, 160);
      const middle = await read(page);
      await run(page, 1_200);
      const after = await read(page);
      expect([after.rows.Blues.figure, after.rows.Reds.figure, after.rows.Greens.figure]).toEqual(figures);
      expect(middle.box, 'the entrance did not play again').toBe(1);
      const between = (key: 'width' | 'y', name: string) => {
        const [low, high] = [before.rows[name][key], after.rows[name][key]].sort((a, b) => a - b);
        expect(middle.rows[name][key], `${name} ${key}`).toBeGreaterThan(low);
        expect(middle.rows[name][key], `${name} ${key}`).toBeLessThan(high);
      };
      between('width', 'Greens');
      between('y', 'Blues');
      expect([before.rows.Greens.figure, after.rows.Greens.figure]).not.toContain(middle.rows.Greens.figure);
      before = after;
    }
  });
}

test('an Update meanwhile lands on the newest values: during a glide, the entrance and an Out', async ({ page }) => {
  await open(page, 'ig34');
  await update(page, FIRST);
  await call(page, 'play');
  await run(page, 900);
  const growing = await read(page);
  expect(growing.rows.Reds.width, 'the bars are still growing').toBeLessThan(100);
  await update(page, SECOND);
  expect((await read(page)).rows.Reds.width, 'the bar goes on from where it was').toBeCloseTo(growing.rows.Reds.width, 0);
  await run(page, 4_000);
  expect((await read(page)).rows).toMatchObject({ Blues: { width: 100, figure: '45' }, Reds: { figure: '40' }, Greens: { width: 40, figure: '18' } });

  await update(page, THIRD);
  await run(page, 160);
  const moving = await read(page);
  await update(page, { ...THIRD, f1: 'RIKSDAGEN' });
  expect((await read(page)).rows, 'the same figures again leave the glide on its clock').toEqual(moving.rows);
  await update(page, SECOND);
  expect((await read(page)).rows.Greens.width).toBeCloseTo(moving.rows.Greens.width, 0);
  await run(page, 1_200);
  expect((await read(page)).rows.Greens).toMatchObject({ width: 40, figure: '18' });

  await update(page, THIRD);
  await run(page, 60);
  await call(page, 'stop');
  await run(page, 60);
  await update(page, FIRST);
  await run(page, 2_000);
  expect((await read(page)).rows).toMatchObject({ Reds: { width: 100, figure: '40' }, Greens: { width: 25, figure: '10' } });
});

test('a figure and its ring move together, and an Update off air is there at once', async ({ page }) => {
  await open(page, 'ig36');
  await update(page, { f0: '60' });
  expect((await read(page)).figure, 'off air there is nothing to watch').toBe('60');
  await call(page, 'play');
  await run(page, 4_000);
  expect(await read(page)).toMatchObject({ figure: '60', ring: 40 });
  await update(page, { f0: '71.4' });
  await run(page, 160);
  const middle = await read(page);
  expect(Number(middle.figure)).toBeGreaterThan(60);
  expect(Number(middle.figure)).toBeLessThan(71.4);
  expect(100 - middle.ring).toBeCloseTo(Number(middle.figure), 0);
  await run(page, 1_200);
  expect(await read(page)).toMatchObject({ figure: '71.4', ring: 28.6 });
});

test('on a Finnish board "1,234" glides as the whole number it reads as', async ({ page }) => {
  await open(page, 'ig01');
  const style = await page.evaluate(() => document.querySelector('[data-number-style]')!.id);
  await update(page, { f0: '950', [style]: 'Finnish' });
  await call(page, 'play');
  await run(page, 4_000);
  await update(page, { f0: '1,234' });
  await run(page, 160);
  const middle = Number((await read(page)).figure.replace(/[^0-9]/g, ''));
  expect(middle).toBeGreaterThan(950);
  expect(middle).toBeLessThan(1234);
  await run(page, 1_200);
  expect((await read(page)).figure).toBe('1,234');
});

test('an Update during the entrance finishes what it does not draw, and lands on a hidden page too', async ({ page }) => {
  // House Forecast's day cards arrive in the entrance and are nobody's row: they must still arrive.
  await open(page, 'ig37');
  await call(page, 'play');
  await run(page, 500);
  await update(page, { f0: 'TOMORROW' });
  await run(page, 3_000);
  expect(await page.evaluate(() => [...document.querySelectorAll('.infographic-day')].map((el) => getComputedStyle(el).opacity))).toEqual(['1', '1', '1']);

  for (const id of ['ig35', 'ig36']) {
    for (const [hidden, at] of [[false, 0], [false, 500], [true, 0], [true, 500]] as const) {
      await open(page, id);
      await update(page, { f0: '60' });
      await call(page, 'play');
      if (at) await run(page, at);
      if (hidden) await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); });
      await update(page, { f0: '72' });
      if (hidden) expect((await read(page)).figure, 'a hidden page is there at once').toBe('72');
      await run(page, 4_000);
      expect((await read(page)).figure, `${id} hidden ${hidden} at ${at}`).toBe('72');
      if (id === 'ig36') expect((await read(page)).ring).toBeCloseTo(28, 1);
      else expect(await page.evaluate(() => parseFloat((document.querySelector('.infographic-bar-fill') as HTMLElement).style.width)), 'the bar is drawn').toBeCloseTo(36, 0);
    }
  }
  // Settled, and the page hidden still: the ring has no rebuild of its own to follow the figure.
  await update(page, { f0: '20' });
  expect(await read(page)).toMatchObject({ figure: '20', ring: 80 });
  await update(page, { f0: null });
  await run(page, 1_200);
  expect((await read(page)).figure, 'a cleared figure is empty').toBe('');
});

test('a row that stays in the document through an Update is in its place on the next Take', async ({ page }) => {
  await open(page, 'ig07');
  await update(page, { f0: 'Ann', f2: '60', f3: 'Bob', f5: '30' });
  await call(page, 'play');
  await run(page, 4_000);
  const at = () => page.evaluate(() => [...document.querySelectorAll('.infographic-row')].map((el) => [Number(gsap.getProperty(el, 'y')), getComputedStyle(el).opacity]));
  const settled = await at();
  await update(page, { f0: 'Bob', f2: '55', f3: 'Ann', f5: '35' });
  await run(page, 100);
  await call(page, 'stop');
  await run(page, 100);
  await update(page, { f0: 'Ann', f2: '70', f3: 'Bob', f5: '20' });
  await run(page, 2_000);
  await call(page, 'play');
  await run(page, 4_000);
  expect(await at()).toEqual(settled);
});

test('a vote board moves once its result is showing, its growth included', async ({ page }) => {
  await open(page, 'pl01');
  await update(page, { f1: 'Yes | 400\nNo | 600' });
  await call(page, 'play');
  await run(page, 2_000);
  await update(page, { f1: 'Yes | 500\nNo | 500' });
  expect((await read(page)).rows.Yes.width, 'no result while voting is open').toBeNaN();
  await call(page, 'next');
  await run(page, 500);
  const growing = await read(page);
  expect(growing.rows.Yes.width).toBeLessThan(50);
  await update(page, { f1: 'Yes | 750\nNo | 250' });
  expect((await read(page)).rows.Yes.width).toBeCloseTo(growing.rows.Yes.width, 0);
  await run(page, 3_000);
  expect((await read(page)).rows).toMatchObject({ Yes: { width: 75, figure: '75%' }, No: { width: 25, figure: '25%' } });
});
