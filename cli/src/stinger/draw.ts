// Draw a transition graphic frame by frame, each at its exact time, until it has cleared itself.

import type { Page } from 'playwright-core';
import type { BridgeClient, SpxTemplate } from '../bridgeClient.js';
import { launchBrowser, newBenchContext, withTimeout } from '../browser.js';
import { openPaused, runOp, step } from '../screenshot.js';
import { readFrame, third, type FrameAlpha } from './alpha.js';
import { frameMs, type FrameRate } from './judge.js';

/** A transition still on screen this long after its Take does not clear itself. */
const GIVE_UP_MS = 6000;
/** Empty for this long is the end. A gap shorter than it, before a last streak, is part of the design. */
const EMPTY_MS = 400;
/** One frame, however large, is drawn well within this. */
const FRAME_DEADLINE_MS = 60_000;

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
export async function drawStinger(bridge: BridgeClient, template: SpxTemplate, rate: FrameRate, data: Record<string, string>, scale: number, onFrame?: (n: number) => void): Promise<DrawnStinger> {
  const html = await bridge.compose(template, 'off');
  const own = await newBenchContext(await launchBrowser(), bridge.site, [], scale < 1 ? scale * 3 : scale);
  try {
    const inTime = <T>(work: Promise<T>) => withTimeout(work, FRAME_DEADLINE_MS, 'drawing a frame of the stinger', () => own.close());
    const { page, threw } = await inTime((async () => {
      const page = await openPaused(own, bridge.origin, html, template.resolution);
      // A layer the browser keeps ready to move is drawn once, at the size it starts with: a mark
      // that grows would stay as soft as its first frame.
      await page.addStyleTag({ content: '*{will-change:auto !important}' });
      await tick(page);
      const { threw } = await runOp(page, { kind: 'take' }, data, []);
      // CSS motion runs in real time until it is held, and the pictures below take real time.
      await step(page, 0);
      await picturesReady(page);
      return { page, threw };
    })());

    const drawn: DrawnStinger = { pictures: [], alpha: [], same: [], ended: false, threw };
    let last: Buffer | null = null;
    let lastSeen = -1;
    for (let n = 0; frameMs(rate, n) <= GIVE_UP_MS; n++) {
      const shot = await inTime((async () => {
        if (n) {
          await step(page, frameMs(rate, n) - frameMs(rate, n - 1));
          await tick(page);
        }
        return page.screenshot({ type: 'png', omitBackground: true });
      })());
      const whole = readFrame(shot);
      const { png, alpha } = scale < 1 ? readFrame(third(whole.png)) : whole;
      drawn.pictures.push(png);
      drawn.alpha.push(alpha);
      drawn.same.push(last !== null && last.equals(shot));
      onFrame?.(n + 1);
      last = shot;
      if (!alpha.clear) lastSeen = n;
      else if (lastSeen >= 0 && frameMs(rate, n - lastSeen) >= EMPTY_MS) {
        drawn.ended = true;
        break;
      }
    }
    if (drawn.ended) {
      // OBS leaves the movie one frame before its last, so two empty frames stay: what it leaves out
      // is then never the end of the way out.
      for (const list of [drawn.pictures, drawn.alpha, drawn.same]) list.length = lastSeen + 3;
    }
    return drawn;
  } finally {
    await own.close();
    // A font lost on the way is in no frame, and nothing in the frames says so.
    own.unbroken();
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
