// "Tune" below the picture: sliders, colors and lists for what a person often changes a little. The rows
// are the live preview's own. Around them stand Play and Stop, and what lies behind the graphic.
import { by, fresh, make } from './dom.mjs';
import { TUNE_LISTS, tuneRows } from './tune-rows.js';

let act; // how ui.mjs asks the program for something
let rows = null;
let open = false;
let ground = null;
let now = null; // the graphic that the rows are about
let read = ''; // what they were read from
const names = []; // the rows know a graphic by its number
const pieces = new Map(); // by name: what the graphic says it is made of
const ready = new Map(); // by name: called when the graphic has loaded again

const numberOf = (name) => (names.includes(name) ? names.indexOf(name) : names.push(name) - 1);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let playing = 0;
/** Plays the half that was changed, once the graphic is there again. After it went out it comes back,
 *  so that it stands there for the next choice. */
async function replay(half, name, hide) {
  const mine = playing += 1;
  const goes = async (ms) => { await wait(ms); return mine === playing; };
  // An entrance starts from nothing: the graphic does not stand there first.
  hide(name, half === 'in');
  await Promise.race([new Promise((resolve) => ready.set(name, resolve)), wait(4000)]);
  const { motion } = await act('tuned', name) ?? {};
  const seconds = (which) => (motion?.[which]?.seconds ?? 1) * 1000;
  if (await goes(250)) await act('press', name, 'Play');
  await wait(60);
  hide(name, false);
  if (half === 'in' || !await goes(seconds('in') + 900)) return;
  await act('press', name, 'Stop');
  if (await goes(seconds('out') + 700)) await act('press', name, 'Play');
}

/** @param {(name: string, ...args: unknown[]) => Promise<unknown>} ask
 *  @param {(name: string, message: object) => void} show tells a graphic a value before it is kept
 *  @param {(name: string, hidden: boolean) => void} hide
 *  @param {() => void} changed the page has to be drawn again */
export function startTune(ask, show, hide, changed) {
  act = ask;
  rows = tuneRows({
    rows: by('rows'),
    lists: TUNE_LISTS,
    read: (at) => act('tuned', names[at]),
    keep: async (change, at) => await act('tune', names[at], change) === true,
    show: (message, at) => show(names[at], message),
    parts: (at) => pieces.get(names[at]) ?? [],
    replay: (half, at) => void replay(half, names[at], hide),
  });
  for (const type of ['focusin', 'change']) by('rows').addEventListener(type, ({ target }) => { settled = target.value; });
  for (const [id, on] of [['tocontrols', false], ['totune', true]]) by(id).addEventListener('click', () => { open = on; changed(); });
  for (const button of by('tune').querySelectorAll('[data-press]')) button.addEventListener('click', () => { playing += 1; if (now) void act('press', now, button.dataset.press); });
}

let settled = null; // the number that somebody is in, as it was last kept
/** Whether an undo in this control is about the graphic. A number that is being typed has an undo of its own. */
export const tuneKept = (control) => by('rows').contains(control) && (control.type !== 'number' || control.value === settled);

/** What a graphic told of itself. */
export function heard(name, { ready: loaded, parts }) {
  if (loaded) { ready.get(name)?.(); ready.delete(name); }
  if (!parts) return;
  // What the parts can show decides what is offered; how long their text is now does not.
  const can = (all = []) => JSON.stringify(all.map((one) => ({ ...one, text: one.text > 0 })));
  const others = can(parts) !== can(pieces.get(name));
  pieces.set(name, parts);
  if (others && open && name === now) void rows.refresh(false, numberOf(name));
}

/** @param {{ name: string, stamp: number }|null} graphic whose values are shown */
export function drawTune(view, graphic) {
  // An earlier graphic of the same name, in another project, was made of something else.
  if (fresh('tuneproject', view.project?.id)) { pieces.clear(); read = ''; }
  by('fields').classList.toggle('tuning', open);
  for (const id of ['tune', 'rows']) by(id).hidden = !open;
  by('tocontrols').ariaSelected = String(!open);
  by('totune').ariaSelected = String(open);
  now = graphic?.name ?? null;
  // An agent that works writes the same files.
  by('rows').disabled = view.state !== 'idle';
  if (fresh('grounds', ground)) {
    // The first is the window's own, quiet enough to work before.
    by('grounds').replaceChildren(...[{ id: null, name: 'Plain' }, ...view.grounds].map(({ id, name, css }) => {
      const sample = make('i');
      if (css) sample.style.background = css;
      return make('button', { type: 'button', class: 'quiet', ariaPressed: String(id === ground), onclick: () => { ground = id; by('picture').style.background = css ?? ''; drawTune(view, graphic); } }, sample, name);
    }));
  }
  if (!open || !graphic) return;
  const from = `${view.project.id} ${graphic.name} ${graphic.stamp} ${view.state === 'idle'}`;
  if (from === read) return;
  const at = numberOf(graphic.name);
  if (!read.startsWith(`${view.project.id} ${graphic.name} `)) rows.pick(at);
  read = from;
  void rows.refresh(false, at);
}
