// covers: src/components/home/{AirClock,PlayoutMonitors,CueRundown}.tsx, src/styles/playout-dashboard.css
//
// THE TIME OF DAY WITH PROGRAM (#4925), and no time on air for a graphic of a production that is not
// published. A published one's is e2e/configured/on-air-time.spec.ts.

import { test, expect } from '@playwright/test';
import { bootstrapGraphic, openProductionWithCurrent } from './_create';
import { settleDurableWrites } from './_durable';

test('PROGRAM shows this computer\'s time of day, and a graphic up on this page only has no time on air', async ({ page }, info) => {
  await page.clock.install({ time: new Date('2026-12-28T21:43:07') });
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
  await openProductionWithCurrent(page, 'Evening News');
  const time = page.getByTestId('time-of-day');
  await page.clock.pauseAt(new Date('2026-12-28T22:00:00'));
  await page.clock.runFor(1_000);
  await expect(time).toHaveText(/^10:00:01\sPM$/);
  await page.clock.runFor(1_000);
  await expect(time).toHaveText(/^10:00:02\sPM$/);
  await page.clock.resume();
  const row = page.getByTestId('cue-list').locator('.pd-cue').first();
  await row.getByTestId('select-cue').click();
  await page.getByTestId('verb-take').click();
  await expect(row.getByTestId('cue-up-here')).toBeVisible();
  await expect(page.getByTestId('cue-air-time')).toHaveCount(0);
  for (const width of [1440, 1024, 800]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(time).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: info.outputPath(`time-${width}.png`) });
  }
  // On a phone the monitor's name keeps its room.
  await page.setViewportSize({ width: 360, height: 780 });
  await expect(time).toBeHidden();
  await page.screenshot({ path: info.outputPath('time-360.png') });
  await settleDurableWrites(page);
});
