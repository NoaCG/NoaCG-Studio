// The canvas while an agent works. Until the first version is there a drawing stands in its place, and turns into
// it. After that it goes on around the graphic, which stays in sight. sketch.mjs draws; this decides what and when.
import { creator } from './bridge.mjs';
import { by, make } from './dom.mjs';
import { Sketch, kindOf, seedOf } from './sketch.mjs';

/** What the agent does now, as one of three things that can be drawn. Anything else changes nothing. */
const PHASE = { Reading: 'plan', 'Looking on the web': 'plan', 'Starting a graphic': 'write', 'Changing files': 'write', 'Making a picture': 'write', 'Putting a picture in': 'write', 'Getting a typeface': 'write', 'Checking the graphic': 'check', 'Looking at a picture': 'check' };
const phaseOf = ({ state, doing }) => (state === 'starting' ? 'plan' : state === 'checking' ? 'check' : PHASE[doing]);
/** How long a new graphic can stay hidden while its parts come to rest, in milliseconds. */
const PATIENCE = 2500;
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const wait = (time) => new Promise((resolve) => { setTimeout(resolve, time); });

/** The drawing for one message. `name` is the graphic on the picture, '' while there is none. */
let now = null;
/** The page of a graphic on the picture. Its record is a new one each time it loads. */
let frameOf = () => null;
export const startBuilding = (find) => { frameOf = find; };

/** Nothing hides a graphic any more. */
function bare() {
  for (const one of document.querySelectorAll('#picture iframe')) { one.classList.remove('unseen'); one.style.clipPath = ''; }
}
/** Nothing of it stays, and no graphic stays hidden. */
function drop() {
  if (!now) return;
  sizes.unobserve(now.canvas);
  now.canvas.remove();
  now = null;
  by('sketch').hidden = true;
  bare();
}

export { drop as leave };

/** @param {object|null|undefined} graphic the one on the picture, null for an empty canvas that waits for one,
 *    undefined where nothing is to be drawn
 *  @param {{ holds: boolean, good: boolean, next?: object, comes?: boolean, besides?: boolean }} how it stands: nothing comes
 *    from the agent now, or all went well. `next` is a message that waits for its turn and whose place is on the picture,
 *    `comes` when the graphic takes the place that was on it, and `besides` when the agent makes another one */
export function drawBuilding(view, graphic, { holds, good, next, comes = false, besides = false }) {
  // Not one that the person only looks at meanwhile.
  if (graphic && !comes && !now?.arrives && (besides || now?.name === '')) { drop(); if (besides) return; }
  const wide = graphic && !graphic.elsewhere && Math.abs(graphic.width / graphic.height - 16 / 9) < 0.01;
  const name = !view.project || graphic === undefined || !view.building || view.opening || (graphic && !wide) ? null : graphic?.name ?? '';
  const message = next || view.entries.findLast(({ type }) => type === 'person');
  const works = Boolean(view.state) && view.state !== 'idle' && Boolean(view.asked);
  const key = `${view.project?.id} ${message?.id}`;
  if (now && (name === null || now.key !== key || (!works && !name) || (now.name && !name) || (now.arrives && now.name !== name))) drop();
  if (name === null || (!works && !now)) return;
  if (!now) {
    now = { key, name, message, look: view.building, canvas: make('canvas'), turn: 0 };
    by(name ? 'picture' : 'sketch').append(now.canvas);
    by('sketch').hidden = Boolean(name);
    sizes.observe(now.canvas);
    if (!name) begin();
  }
  const ends = now.works && !works;
  const steps = `${view.doing} ${view.entries.length}`;
  const news = now.steps !== steps;
  Object.assign(now, { view, holds, works, steps, besides });
  if (!now.name && name) void arrive(graphic);
  else if (name && works && !besides && !now.arrives && (now.name !== name || now.stamp !== graphic.stamp)) void around(graphic);
  if (ends && good && !calm.matches) by('picture').animate([{ outline: '2px solid #7fc98b', outlineOffset: '16px' }, { outline: '2px solid #7fc98b', outlineOffset: '3px', offset: 0.4 }, { outline: '2px solid #7fc98b00', outlineOffset: '3px' }], { duration: 1500, easing: 'ease-out' });
  const { sketch } = now;
  // One that turns into the graphic now comes to its own end.
  if (!works && !now.arrives) { if (sketch?.alive) sketch.fade(); else return drop(); }
  if (sketch) {
    if (phaseOf(view)) sketch.to(phaseOf(view));
    if (news) sketch.pulse();
    if (sketch.hold !== holds) Object.assign(sketch, { hold: holds, dirty: true });
  }
  run();
}

function begin() {
  const { canvas, look, message } = now;
  const sketch = new Sketch(canvas, { look, kind: kindOf(message?.text ?? ''), seed: seedOf(message?.id ?? '') + now.turn, still: calm.matches });
  now.turn += 1;
  sketch.onGone = () => {
    if (now?.sketch !== sketch) return;
    bare();
    Object.assign(now, { sketch: null, arrives: false });
    const graphic = now.view.graphics.find((one) => one.name === now.name);
    if (now.works && !now.besides && graphic) void around(graphic); else drop();
  };
  now.sketch = sketch;
  return sketch;
}

/** Where the parts of a graphic are once it stands still, or as far as it came in that time. */
async function partsOf(name) {
  let before = null;
  let same = 0;
  for (const end = performance.now() + PATIENCE; performance.now() < end;) {
    await wait(120);
    if (!frameOf(name)?.onAir) continue;
    const parts = await creator.do('shapes', name).catch(() => null);
    if (!parts?.length) continue;
    // Not at the first two that are the same: the texts of an entrance often wait for its box.
    same = JSON.stringify(parts) === JSON.stringify(before) ? same + 1 : 0;
    if (same === 4) return parts;
    before = parts;
  }
  return before;
}

/** The first version is there: the drawing goes to its place and turns into it. */
async function arrive({ name, stamp, width }) {
  const mine = now;
  const { canvas } = mine;
  const { element } = frameOf(name);
  Object.assign(mine, { name, stamp, arrives: true });
  element.classList.add('unseen');
  const from = canvas.getBoundingClientRect();
  by('picture').append(canvas);
  by('sketch').hidden = true;
  const to = by('picture').getBoundingClientRect();
  if (!calm.matches && from.width) by('picture').animate([{ transformOrigin: '0 0', transform: `translate(${from.x - to.x}px, ${from.y - to.y}px) scale(${from.width / to.width})` }, { transformOrigin: '0 0', transform: 'none' }], { duration: 450, easing: 'ease-in-out' });
  const parts = await partsOf(name);
  if (now !== mine) return;
  const size = (one) => `${one * width / 1920}px`;
  const show = (how, at) => {
    element.classList.remove('unseen');
    // The lights open in a ring. It is in the units of the drawing, and the page has its own. Set for each picture:
    // a page inside this one is not painted before the end of an animation of its clip-path.
    if (how === 'ring') element.style.clipPath = `circle(${size(at.r)} at ${size(at.x)} ${size(at.y)})`;
    else if (how !== 'under') element.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 400 });
  };
  // One that cannot be measured is only shown.
  if (parts) mine.sketch.reveal(parts, show);
  else { show('fade'); mine.sketch.fade(); }
  run();
}

/** Something is still done to a graphic that is there. */
async function around({ name, stamp }) {
  const mine = now;
  Object.assign(mine, { name, stamp });
  const parts = await partsOf(name);
  if (now !== mine || mine.stamp !== stamp || mine.name !== name || !mine.works || !parts) return;
  const sketch = mine.sketch ?? begin();
  sketch.hold = mine.holds;
  sketch.to(phaseOf(mine.view) ?? sketch.phase, parts);
  run();
}

// ── The clock ──

let asked = false;
let last = 0;
/** Nothing is asked for while nothing moves, and nobody is given a picture while the window is hidden. */
function run() {
  if (asked) return;
  asked = true;
  last = performance.now();
  requestAnimationFrame(tick);
}
function tick(at) {
  const sketch = now?.sketch;
  asked = Boolean(sketch) && !sketch.rests;
  if (!asked) return;
  const time = (at - last) / 1000;
  // 60 pictures a second while it turns into the graphic, 30 else. One that stands still is looked at now and then.
  const drew = time > (sketch.revealing ? 0.012 : 0.03) && sketch.step(Math.min(0.5, time));
  if (time > 0.012 && (drew || time > 0.03)) last = at;
  if (sketch.revealing) requestAnimationFrame(tick);
  else setTimeout(() => requestAnimationFrame(tick), sketch.still && !drew && !sketch.busy ? 400 : 20);
}
const sizes = new ResizeObserver(() => { if (!now?.sketch?.alive) return; now.sketch.size(); now.sketch.dirty = true; run(); });
calm.addEventListener('change', () => { now?.sketch?.calm(calm.matches); run(); });
