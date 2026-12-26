// Draw a transition graphic frame by frame, each at its exact time, until it has cleared itself.

import type { Page } from 'playwright-core';
import type { BridgeClient, SpxTemplate } from '../bridgeClient.js';
import { launchBrowser, newBenchContext, withTimeout } from '../browser.js';
import { openPaused, runOp, step } from '../screenshot.js';
import { readFrame, third, type FrameAlpha } from './alpha.js';
import { frameMs, type FrameRate } from './judge.js';

/** A transition still on screen this long after its Take does not clear itself. */
const GIVE_UP_MS = 6000;
const DEADLINE_MS = 10 * 60_000;

export interface DrawnStinger {
  /** The frames as the movie takes them, each a PNG with an alpha channel. */
  pictures: Buffer[];
  alpha: FrameAlpha[];
  same: boolean[];
  /** Whether it cleared itself. */
  ended: boolean;
  threw: string[];
}

/** `scale`: how much larger than its own size it comes out, sharp at that size. */
export async function drawStinger(bridge: BridgeClient, template: SpxTemplate, rate: FrameRate, values: Record<string, string> | null, scale: number, onFrame?: (n: number) => void): Promise<DrawnStinger> {
  const data = { ...(await bridge.stateData(template, 'onair')), ...(values ?? {}) };
  const html = await bridge.compose(template, 'off');
  const own = await newBenchContext(await launchBrowser(), bridge.origin, [], scale < 1 ? scale * 3 : scale);
  try {
    return await withTimeout((async () => {
      const page = await openPaused(own, bridge.origin, html, template.resolution);
      // A layer the browser keeps ready to move is drawn once, at the size it starts with: a mark
      // that grows would stay as soft as its first frame.
      await page.addStyleTag({ content: '*{will-change:auto !important}' });
      await tick(page);
      const { threw } = await runOp(page, { kind: 'take' }, data, []);
      await picturesReady(page);

      const drawn: DrawnStinger = { pictures: [], alpha: [], same: [], ended: false, threw };
      let last: Buffer | null = null;
      let seen = false;
      for (let n = 0; frameMs(rate, n) <= GIVE_UP_MS; n++) {
        if (n) {
          await step(page, frameMs(rate, n) - frameMs(rate, n - 1));
          await tick(page);
        }
        const shot: Buffer = await page.screenshot({ type: 'png', omitBackground: true });
        const whole = readFrame(shot);
        const { png, alpha } = scale < 1 ? readFrame(third(whole.png)) : whole;
        drawn.pictures.push(png);
        drawn.alpha.push(alpha);
        drawn.same.push(last !== null && last.equals(shot));
        onFrame?.(n + 1);
        last = shot;
        seen ||= !alpha.clear;
        if (seen && alpha.clear) {
          // OBS leaves the movie one frame before its last, so the empty frame is there twice: what
          // it leaves out is then never the end of the way out.
          drawn.pictures.push(png);
          drawn.alpha.push(alpha);
          drawn.same.push(true);
          drawn.ended = true;
          break;
        }
      }
      return drawn;
    })(), DEADLINE_MS, 'drawing the stinger', () => own.close());
  } finally {
    await own.close();
  }
}

/** The page's clock hands out animation frames every 16 ms of its own, so at 50 frames a second GSAP
 *  would stand up to 16 ms behind the picture and the motion would stutter. This brings it there. */
const tick = (page: Page) =>
  page.evaluate(() => (window as unknown as { gsap?: { ticker?: { tick?: () => void } } }).gsap?.ticker?.tick?.());

/** Pictures the Take set load in real time, which the graphic's clock does not see; nor would a
 *  timer in the page, so the wait is capped here. */
const picturesReady = (page: Page) =>
  Promise.race([
    page.evaluate(() => Promise.all(Array.from(document.images).filter((i) => i.src).map((i) => i.decode().catch(() => undefined))).then(() => undefined)),
    new Promise((resolve) => setTimeout(resolve, 5000)),
  ]);
