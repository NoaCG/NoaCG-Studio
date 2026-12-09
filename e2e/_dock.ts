import type { Locator, Page } from '@playwright/test';

// THE LIVE DOCK'S FIRST FEEDBACK (docs/work-specs/obs-scene-operations/spec.md AC-2, D1): how long
// from the input event of a press on a cue row to the frame that draws its first new state. Shared by
// the offline dock journey (e2e/playout-folders.spec.ts) and the configured race
// (e2e/configured/panel-lease.spec.ts).

/** Arm the measure on a dock cue row: the next click on its `button` is timed from the event's own
 *  timestamp to the frame after the row first shows Sending or On. Read it with `firstPaintMs`. */
export async function armFirstPaint(row: Locator, button: 'dock-take' | 'dock-out'): Promise<void> {
  await row.evaluate((el, testId) => {
    const w = window as unknown as { __dockPaintMs?: number };
    delete w.__dockPaintMs;
    el.querySelector(`[data-testid="${testId}"]`)!.addEventListener(
      'click',
      (e) => {
        const t0 = e.timeStamp;
        const row = el as HTMLElement;
        const was = row.dataset.on;
        const seen = new MutationObserver(() => {
          if (row.dataset.state !== 'sending' && row.dataset.on === was) return;
          seen.disconnect();
          // The frame that draws it: after the next animation frame's callbacks.
          requestAnimationFrame(() => setTimeout(() => (w.__dockPaintMs = performance.now() - t0)));
        });
        seen.observe(row, { attributes: true });
      },
      { capture: true, once: true },
    );
  }, button);
}

/** The armed press's first painted feedback, in milliseconds after its input event. */
export async function firstPaintMs(page: Page): Promise<number> {
  const handle = await page.waitForFunction(() => (window as unknown as { __dockPaintMs?: number }).__dockPaintMs ?? null);
  return (await handle.jsonValue()) as number;
}
