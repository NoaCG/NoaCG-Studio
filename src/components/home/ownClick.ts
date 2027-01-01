/** How long a page that has nothing else to do waits for the click of a press: a slice at a time, and one that a busy
 *  page runs late still counts as one. */
const SLICE_MS = 50;
const SLICES = 10;

/** A mouse, a finger or a pen made this click, so its press was heard. A key's, a screen reader's and a program's say
 *  nothing here, and neither does any click in an older Safari. */
export const pointerMade = (e: MouseEvent): boolean => !!(e as Partial<PointerEvent>).pointerType;

/**
 * THE CLICK OF A PRESS THAT WAS HEARD ALREADY (docs/work-specs/dashboard-pages/board-rules.md B4): the browser makes one
 * after the up. The clock does not tell which belong together: a page that is busy as the finger comes up hears the
 * click late, and one press of plus counted twice. So only the time in which the page is free counts.
 * `ended`: the wait is over, and no click came.
 *
 * Runs in Node (scripts/own-click.test.mjs). src/control/askHoldPage.ts has its own, as it is sent as text.
 */
export function createOwnClick(ended?: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const over = () => { clearTimeout(timer); timer = undefined; };
  const wait = (left: number) => {
    timer = setTimeout(() => {
      if (left > 1) return wait(left - 1);
      over();
      ended?.();
    }, SLICE_MS);
  };
  return {
    /** A press went down or up. */
    heard: () => { over(); wait(SLICES); },
    over,
    /** A click now is that press's own. */
    waits: () => timer !== undefined,
  };
}
