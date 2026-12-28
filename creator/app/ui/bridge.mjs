// The program, as this page speaks with it.
//
// Nothing moves under a press. An answer can come between mouse down and mouse up, and what it draws can
// take the button away or push another one under the mouse: the press is lost then, or it lands on the other
// one. So an answer or a view that comes during a press reaches the page right after it.

const PRESSED = 'button, summary, label';
// These are held for as long as somebody uses them, and they need the answers meanwhile.
const HELD = 'select, textarea, input:not([type=radio], [type=checkbox])';

const waiting = [];
let pressing = false;
let ending = null;

/** @param {() => void} go runs now, or after the press. The order stays. */
const after = (go) => { if (pressing) waiting.push(go); else go(); };
const end = () => {
  pressing = false;
  for (const go of waiting.splice(0)) queueMicrotask(go);
};
// The click comes right after the mouse went up, before anything else has its turn.
const ends = () => { if (pressing) ending ??= setTimeout(end, 0); };

window.addEventListener('pointerdown', ({ button, target }) => {
  clearTimeout(ending);
  ending = null;
  pressing = pressing || (button === 0 && Boolean(target.closest(PRESSED)) && !target.matches(HELD));
}, true);
for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, ends, true);
// It went up where this page could not see it. Only the window's own blur counts: a press also takes the
// keyboard from the field that had it.
window.addEventListener('blur', ends);
window.addEventListener('pointermove', ({ buttons }) => { if (!buttons) ends(); }, true);

const answered = (ask) => async (...args) => {
  try { return await ask(...args); } finally { await new Promise(after); }
};
const { creator: program } = window;
export const creator = {
  ...program,
  do: answered(program.do),
  add: answered(program.add),
  onView: (show) => program.onView((view) => after(() => show(view))),
};
