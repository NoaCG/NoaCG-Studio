// Where a person's own graphic stands on the screen. A picture of the whole screen shows that itself. One of
// only the graphic does not, so it stands on a small screen beside the message, where the person moves it.
import { by, make } from './dom.mjs';
import { firstPlace, HIGH, moved, resized, WIDE, wholeFrame } from './places-on-screen.mjs';

let act;
let view;
/** What was read of each picture: null while it is read, false when there is nothing to ask. */
const read = new Map();
const boxes = new Map();

const put = (box, { x, y, width, height }) => Object.assign(box.style, { left: `${(x / WIDE) * 100}%`, top: `${(y / HIGH) * 100}%`, width: `${(width / WIDE) * 100}%`, height: `${(height / HIGH) * 100}%` });

async function look(key, name) {
  read.set(key, null);
  const seen = await act('pictured', name);
  const image = make('img', { alt: '', draggable: false, src: seen?.src ?? '' });
  const there = seen && await image.decode().then(() => true, () => false);
  const [width, height] = there ? [seen.width ?? image.naturalWidth, seen.height ?? image.naturalHeight] : [0, 0];
  read.set(key, width && height && !wholeFrame(width, height) ? { src: seen.src, shape: width / height, first: firstPlace(name, width, height) } : false);
  if (view.project) drawScreen(view);
}

/** One picture on the small screen: its middle moves it, a corner changes its size. */
function boxOf(name, label, { src, shape, first }) {
  let place = first;
  let held = false;
  let sent = null;
  const set = (next) => { place = next; put(box, place); };
  const keep = async () => {
    const mine = sent = place;
    await act('stands', name, mine);
    // A refused one never comes back.
    setTimeout(() => { if (sent === mine) sent = null; }, 1000);
  };
  const box = make('div', { tabIndex: 0, role: 'group', ariaLabel: `${label} on the screen. Arrow keys move it, plus and minus change its size.` },
    make('img', { alt: '', draggable: false, src }), ...['nw', 'ne', 'sw', 'se'].map((corner) => make('b', { class: corner })));
  box.addEventListener('pointerdown', (event) => {
    if (event.button) return;
    const { width } = box.parentElement.getBoundingClientRect();
    const [from, corner] = [place, event.target.closest('b')?.className];
    held = true;
    box.setPointerCapture(event.pointerId);
    const go = ({ clientX, clientY }) => {
      const [dx, dy] = [clientX - event.clientX, clientY - event.clientY].map((one) => (one / width) * WIDE);
      set(corner ? resized(from, corner, dx, shape) : moved(from, dx, dy));
    };
    box.addEventListener('pointermove', go);
    box.addEventListener('lostpointercapture', () => { box.removeEventListener('pointermove', go); held = false; void keep(); }, { once: true });
  });
  box.addEventListener('keydown', (event) => {
    const { key, shiftKey } = event;
    const step = shiftKey ? 1 : 10;
    const way = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[key];
    if (way) set(moved(place, ...way));
    else if (key === '+' || key === '=') set(resized(place, 'se', step, shape));
    else if (key === '-') set(resized(place, 'se', -step, shape));
    else return;
    event.preventDefault();
    void keep();
  });
  set(first);
  // What the program shows can be older than what the hand did last.
  return { box, follow: (next) => {
    if (held) return;
    // The person sees this place, and sending the message says yes to it.
    if (!next) { if (!sent) void keep(); return; }
    if (sent && Object.keys(sent).some((side) => sent[side] !== next[side])) return;
    sent = null;
    set(next);
  } };
}

/** @param {(name: string, ...args: unknown[]) => Promise<unknown>} ask */
export const startScreen = (ask) => { act = ask; };

/** @param {object} next what the program shows */
export function drawScreen(next) {
  view = next;
  const own = view.given.filter(({ use, finished }) => use === 'artwork' && finished);
  const key = (name) => `${view.project.id}/${name}`;
  // A file taken out of the message can come again with another content under the same name.
  for (const one of read.keys()) if (read.get(one) !== null && !view.given.some(({ name }) => key(name) === one)) read.delete(one);
  for (const { name } of own) if (!read.has(key(name))) void look(key(name), name);
  const asked = own.filter(({ name }) => read.get(key(name)));
  // One that stays is left alone: a hand may hold it, or the keyboard be on it.
  for (const [one, { box }] of boxes) if (!asked.some(({ name }) => key(name) === one)) { box.remove(); boxes.delete(one); }
  const [title, screen] = by('screen').children;
  for (const { name, label } of asked.filter((one) => !boxes.has(key(one.name)))) {
    boxes.set(key(name), boxOf(name, label, read.get(key(name))));
    screen.append(boxes.get(key(name)).box);
  }
  title.textContent = asked.length > 1 ? 'Where are they on the screen?' : 'Where is it on the screen?';
  by('screen').hidden = !asked.length;
  for (const { name, place } of asked) boxes.get(key(name)).follow(place);
}
