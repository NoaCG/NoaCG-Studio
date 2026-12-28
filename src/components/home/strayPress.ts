// A PRESS THAT TAKES ITS OWN BUTTON OFF THE PAGE. Unpinning a card removes it at once and what stood
// below moves up under a pointer that has not moved, so the next press of a quick series would land on
// another card's Play or plus; from the keyboard the focus falls to the page, where Space is Take. For a
// moment after such a press, a press in the same place that would meet another button does nothing.

/** Longer than between two presses of a quick series, shorter than a press on what is seen there now. */
const STRAY_MS = 600;
/** However fast the presses keep coming, the place works again after this. */
const SERIES_MS = 2000;

/** Call as `button` is pressed. A press elsewhere, or on the same button where it still stands, goes. */
export function holdPlaceOf(button: HTMLElement, pressedAt: number): void {
  const place = button.getBoundingClientRect();
  let last = pressedAt;
  const stop = () => {
    clearTimeout(timer);
    window.removeEventListener('click', judge, true);
    window.removeEventListener('keydown', judge, true);
  };
  /** The button still stands where it was pressed: nothing moved under the pointer. */
  const stands = () => {
    const now = button.getBoundingClientRect();
    return button.isConnected && Math.abs(now.left - place.left) < 1 && Math.abs(now.top - place.top) < 1;
  };
  const judge = (e: MouseEvent | KeyboardEvent) => {
    // By when it was pressed: a busy page hands a press over late.
    if (e.timeStamp - last > STRAY_MS || e.timeStamp - pressedAt > SERIES_MS || stands()) return stop();
    const stray =
      'key' in e
        ? (e.key === ' ' || e.key === 'Enter') && (!document.activeElement || document.activeElement === document.body)
        : e.detail > 0 && !button.contains(e.target as Node) && e.clientX >= place.left && e.clientX <= place.right && e.clientY >= place.top && e.clientY <= place.bottom;
    if (!stray) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    last = e.timeStamp;
    timer = renew();
  };
  // The listeners outlive the moment by a second, for a press the page was too busy to hand over in time.
  const renew = () => {
    clearTimeout(timer);
    return setTimeout(stop, STRAY_MS + 1000);
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  timer = renew();
  window.addEventListener('click', judge, true);
  window.addEventListener('keydown', judge, true);
}
