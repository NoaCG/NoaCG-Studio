// THE ANSWER TO A PRESS IS DRAWN BEFORE THE LONG WORK IT STARTS (docs/PLAYOUT_DASHBOARD.md §1b).
//
// State set by a press reaches the screen only when the page lets the browser draw, and work started
// in the same press, or after an await that never leaves the page, runs before that.

/** A page that stops being drawn (hidden, minimised) still starts the work, this much later at most. */
const LIMIT_MS = 100;

/** Run `work` once what this step has set is on screen. Answers how to call it off. */
export function afterPaint(work: () => void): () => void {
  let frame = 0;
  let drawn: ReturnType<typeof setTimeout> | undefined;
  const cancel = () => {
    cancelAnimationFrame(frame);
    clearTimeout(drawn);
    clearTimeout(limit);
  };
  const go = () => {
    cancel();
    work();
  };
  // A frame's callbacks run just before it is drawn, so the work is the task after them. A hidden
  // page draws nothing: it waits for no frame.
  const limit = setTimeout(go, document.hidden ? 0 : LIMIT_MS);
  frame = requestAnimationFrame(() => { drawn = setTimeout(go); });
  return cancel;
}
