// WHERE THE FOCUS STAYS when the box being typed in is taken away. On the operator's page letters typed
// without a box in focus are verbs: Space takes a graphic on or off air, R plays it again
// (../playoutKeys.ts). So a box that can no longer be typed in keeps the focus, or hands it to a place
// that takes no letters, until its operator presses elsewhere.

/** Another window or tab in front: the same place has the focus again on the way back. */
const elsewhere = (e: Event) => e.type === 'blur' && !document.hasFocus();

/** The box takes no more letters until it is entered again. */
export function hush(box: HTMLElement): void {
  if (!(box instanceof HTMLInputElement)) return box.blur();
  const by = ['blur', 'pointerdown'];
  const free = (e: Event) => {
    if (elsewhere(e)) return;
    box.readOnly = false;
    for (const event of by) box.removeEventListener(event, free);
  };
  box.readOnly = true;
  for (const event of by) box.addEventListener(event, free);
}

const HOLDING = 'typing-gone';
/** The place that holds the focus. */
export const isHolding = (target: EventTarget | null): boolean => target instanceof Element && target.classList.contains(HOLDING);

/** Its person left: the keys are the operator's again. */
export function releaseFocus(): void {
  for (const place of document.querySelectorAll<HTMLElement>(`.${HOLDING}`)) {
    place.blur(); // removes it, unless another window is in front
    place.remove();
  }
}

/** Holds the focus of a box that is gone, or closed to edits. */
export function holdFocus(): void {
  releaseFocus();
  const place = document.createElement('input');
  place.readOnly = true;
  place.className = HOLDING;
  place.value = 'Editing closed. Esc for keys';
  place.setAttribute('aria-label', 'The box you typed in closed. Escape gives the keys back.');
  place.addEventListener('blur', (e) => elsewhere(e) || place.remove());
  place.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') place.blur();
  });
  document.body.append(place);
  place.focus({ preventScroll: true });
}
