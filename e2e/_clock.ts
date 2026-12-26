import type { Page } from '@playwright/test';

/**
 * Move an installed page clock (`page.clock.install()`, before the first load) on by `ms`, a second
 * at a time, instead of sitting through it: a timer armed by the one before it (a send is cut, then
 * the next is scheduled) fires too, as it would in real time. Pages of one context share the clock.
 */
export async function letPass(page: Page, ms: number): Promise<void> {
  for (let left = ms; left > 0; left -= 1_000) await page.clock.fastForward(Math.min(left, 1_000));
}

/**
 * Play an installed page clock on by `ms`, frame by frame: for a graphic whose own animation keeps
 * the time, which a jump of a second would lose. A second at a time, so that what the graphic says
 * of itself reaches the page as it goes. The clock also keeps real time, so what the playing itself
 * takes is part of `ms`, on a slow machine too.
 */
export async function playFor(page: Page, ms: number): Promise<void> {
  const now = () => page.evaluate(() => Date.now());
  const end = (await now()) + ms;
  for (let left = ms; left > 0; left = end - (await now())) await page.clock.runFor(Math.min(left, 1_000));
}
