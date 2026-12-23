import type { Page } from '@playwright/test';

/**
 * Move an installed page clock (`page.clock.install()`, before the first load) on by `ms`, a second
 * at a time, instead of sitting through it: a timer armed by the one before it (a send is cut, then
 * the next is scheduled) fires too, as it would in real time. Pages of one context share the clock.
 */
export async function letPass(page: Page, ms: number): Promise<void> {
  for (let left = ms; left > 0; left -= 1_000) await page.clock.fastForward(Math.min(left, 1_000));
}
