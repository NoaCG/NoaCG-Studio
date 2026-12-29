// The cues that one graphic has in the show, under its picture. A press shows one on the picture with its own words.
// What stands in the boxes below stays as it is, and the next press or word there is on the picture again.
import { by, fresh, make } from './dom.mjs';

/** Which cue is on the picture of a graphic, as it was when it was pressed. */
const on = new Map();
const keyOf = (cue, at) => JSON.stringify([at, cue]);

/** The boxes below that picture are on it again. */
export function boxesAgain(name) { if (on.delete(name)) mark(name); }

function mark(name) {
  for (const button of by('cues').querySelectorAll('button')) if (button.dataset.of === name) button.ariaPressed = String(on.get(name) === button.dataset.key);
}

/** @param {(name: string, ...args: unknown[]) => Promise<unknown>} act asks the program for something
 *  @param {Record<string, { label: string, says: string }[]>} [cues] by the graphic
 *  @param {string | null} name the graphic whose boxes are shown
 *  @param {(name: string) => boolean} there whether its picture is still the same page */
export function drawCues(act, cues = {}, name, there) {
  for (const one of on.keys()) if (!there(one)) on.delete(one);
  const all = cues[name] ?? [];
  by('cues').hidden = !all.length;
  if (fresh('cues', name, all)) {
    by('cues').replaceChildren(...all.map((cue, at) => {
      const key = keyOf(cue, at);
      const button = make('button', { type: 'button', title: [cue.label, cue.says].filter(Boolean).join('\n'), onclick: async () => {
        // Pressed once more, the boxes are back on the picture.
        if (on.get(name) === key) return void await act('press', name, 'Play');
        if (await act('showcue', name, at, cue)) { on.set(name, key); mark(name); }
      } }, make('span', {}, cue.label));
      Object.assign(button.dataset, { of: name, key });
      return button;
    }));
  }
  // The one on the picture is no longer among them, or has other words or another place now.
  if (on.has(name) && !all.some((cue, at) => keyOf(cue, at) === on.get(name))) {
    on.delete(name);
    void act('press', name, 'Play');
  }
  mark(name);
}
