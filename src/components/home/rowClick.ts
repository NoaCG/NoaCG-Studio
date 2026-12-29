import type { MouseEvent } from 'react';

/** Whether a click on a rundown row landed beside its buttons: on its marks (ON AIR, PVW, the time) or its
 *  bare edge. It then means what the row's name means (#5009): otherwise the cursor stays where it was
 *  and SPACE takes the row held before. A menu, and a dialog drawn elsewhere, keep their own clicks. */
export function besideButtons(e: MouseEvent<HTMLElement>): boolean {
  return e.target instanceof Element && e.currentTarget.contains(e.target) && !e.target.closest('button, input, select, textarea, a, .pd-cue-menu-host');
}
