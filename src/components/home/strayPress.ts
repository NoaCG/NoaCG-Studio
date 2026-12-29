// A PRESS THAT TAKES ITS OWN BUTTON OFF THE PAGE. Unpinning a card removes it at once and what stood
// below moves up under a pointer that has not moved, so the next press of a quick series would land on
// another card's Play or plus; from the keyboard the focus falls to the page, where Space is Take. For a
// moment after such a press, a press in the same place that would meet another button does nothing.

/** Longer than between two presses of a quick series, shorter than a press on what is seen there now. */
const STRAY_MS = 600;
/** However fast the presses keep coming, the place works again after this. */
const SERIES_MS = 2000;

interface Hold {
  /** Is something pressed at this moment held back? If so, the moment starts again. */
  held: (at: number, inPlace: boolean) => boolean;
  /** Does it hold Space back too? */
  keys: boolean;
  stop: () => void;
}
const holds = new Set<Hold>();

/** Call as `button` is pressed. A press elsewhere, or on the same button where it still stands, goes.
 *  `keys` false: Space stays Take at once, for a button that keeps no series of presses going. */
export function holdPlaceOf(button: HTMLElement, pressedAt: number, keys = true): void {
  const place = button.getBoundingClientRect();
  let last = pressedAt;
  /** The button still stands where it was pressed: nothing moved under the pointer. */
  const stands = () => {
    const now = button.getBoundingClientRect();
    return button.isConnected && Math.abs(now.left - place.left) < 1 && Math.abs(now.top - place.top) < 1;
  };
  const hold: Hold = {
    keys,
    held: (at, inPlace) => {
      // By when it was pressed: a busy page hands a press over late.
      if (at - last > STRAY_MS || at - pressedAt > SERIES_MS || stands()) hold.stop();
      else if (inPlace) {
        last = at;
        renew();
        return true;
      }
      return false;
    },
    stop: () => {
      clearTimeout(timer);
      window.removeEventListener('click', judge, true);
      holds.delete(hold);
    },
  };
  const judge = (e: MouseEvent) => {
    const inPlace = e.detail > 0 && !button.contains(e.target as Node) && e.clientX >= place.left && e.clientX <= place.right && e.clientY >= place.top && e.clientY <= place.bottom;
    if (!hold.held(e.timeStamp, inPlace)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  // The hold outlives the moment by a second, for a press the page was too busy to hand over in time.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const renew = () => {
    clearTimeout(timer);
    timer = setTimeout(hold.stop, STRAY_MS + 1000);
  };
  renew();
  holds.add(hold);
  window.addEventListener('click', judge, true);
}

/** Space pressed with the focus on the bare page, where the button's focus fell. Asked through
 *  `strayKey` (../spaceKey.ts) by the surface that acts on the key; asking twice answers the same. */
export const bareKeyHeld = (at: number): boolean => [...holds].filter((hold) => hold.keys && hold.held(at, true)).length > 0;

/** The surface the buttons stood on is gone, and its moments with it. */
export function releasePlaces(): void {
  for (const hold of [...holds]) hold.stop();
}
