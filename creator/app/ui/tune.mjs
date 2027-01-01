// "Tune" below the picture: sliders, colors and lists for what a person often changes a little. The rows
// are the live preview's own. Here they are put in order: how it comes and goes, a few colors, where it
// stands. The rest waits behind "More". Around them stand Play and Stop, and what lies behind the graphic.
import { alike, moved } from './alike.mjs';
import { by, fresh, icon, make } from './dom.mjs';
import { TUNE_LISTS, tuneRows } from './tune-rows.js';
import { formatColor, parseColor } from './tune.js';

let act; // how ui.mjs asks the program for something
let tell; // and how it tells a graphic a value before it is kept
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
  tell = show;
  hideOf = hide;
  rows = tuneRows({
    rows: by('rows'),
    lists: TUNE_LISTS,
    read: async (at) => {
      const state = await act('tuned', names[at]);
      if (names[at] === now) about = state;
      return state;
    },
    keep: async (change, at) => {
      const press = presses.find((one) => one.at === at && isOf(one, change));
      const how = await press?.settled;
      presses = presses.filter((one) => one !== press);
      return how === 'twice' || keep(change, at);
    },
    show: (message, at) => show(names[at], message),
    parts: (at) => pieces.get(names[at]) ?? [],
    replay: (half, at) => void replay(half, names[at], hide),
  });
  // Rows that are drawn anew start at the top of the list.
  by('rows').addEventListener('scroll', () => { scrolled = by('rows').scrollTop; });
  watch = new MutationObserver(arrange);
  watch.observe(by('rows'), { childList: true });
  window.addEventListener('pointerdown', () => { inUse = null; }, true);
  window.addEventListener('focusin', ({ target }) => { inUse = by('rows').contains(target) ? target.dataset.key ?? null : null; });
  window.addEventListener('pointerdown', ({ target, clientX }) => {
    from = by('rows').contains(target) && target.type === 'range' ? clientX : null;
    settle((one) => one.key !== target.dataset?.key);
  }, true);
  window.addEventListener('keydown', () => settle(() => true), true);
  window.addEventListener('pointerup', ({ clientX }) => { still = from !== null && Math.abs(clientX - from) < 4; setTimeout(() => { still = false; }); }, true);
  // Before the row's own listener, which asks to keep the value.
  by('rows').addEventListener('change', ({ target }) => { if (still && target.type === 'range') pressed(target); }, true);
  by('rows').addEventListener('dblclick', ({ target }) => {
    if (target.type !== 'range') return;
    settle((one) => one.key === target.dataset.key, 'twice');
    // The slider of a color is only about how solid it is. The color itself stays.
    back([target.dataset.key.endsWith(':alpha') ? target.dataset.key : keyOf(target)]);
  });
  by('tuneback').addEventListener('click', () => back(null));
  for (const type of ['focusin', 'change']) by('rows').addEventListener(type, ({ target }) => { settled = target.value; });
  for (const [id, on] of [['tocontrols', false], ['totune', true]]) by(id).addEventListener('click', () => { open = on; changed(); });
  for (const button of by('tune').querySelectorAll('[data-press]')) button.addEventListener('click', () => { playing += 1; if (now) void act('press', now, button.dataset.press); });
}

// The first press of a double click moves the slider to where the pointer is. That is no change of its own, so a
// press waits until it is clear that no second one follows: a while, or until the person does anything else.
const TWICE = 500; // milliseconds
let from = null;
let still = false; // a slider was let go where it was pressed
let presses = [];
function pressed({ dataset: { key }, value }) {
  const press = { key, at: numberOf(now), value: Number(value) };
  press.settled = new Promise((resolve) => { press.settle = resolve; });
  presses.push(press);
  setTimeout(() => settle((one) => one === press), TWICE);
}
function settle(which, how) {
  for (const one of presses.filter(which)) one.settle(how);
}
/** Whether a change that is to be kept is the one of this press. */
function isOf({ key, value }, change) {
  const [name, control] = [key.replace(/:\w+$/, ''), key.split(':').at(-1)];
  if ((change.axis ? `@${change.axis}` : change.name ?? '@speed') !== name) return false;
  const number = change.axis ? change.value : change.speed ?? (control === 'alpha' ? parseColor(change.value).a : Number.parseFloat(change.value));
  return Math.abs(number - value) < 0.001;
}

async function keep(change, at) {
  const kept = await act('tune', names[at], change, everywhere) === true;
  // It has a way back now, and other graphics can have the same color, or none.
  if (kept && names[at] === now) { about = await act('tuned', now) ?? about; if (names[at] === now) renew(); }
  // Colors stand there together with those that are like them, so these are read again once nobody is at them.
  if (kept && [change].flat().some(({ name }) => about?.vars.find((one) => one.name === name)?.control.kind === 'color')) void rows.refresh(false, at);
  return kept;
}

const keyOf = (control) => control.dataset.key.replace(/:\w+$/, '');
/** Back to how the graphic was made: these values, or all of them. */
function back(keys) {
  if (!now) return;
  const at = numberOf(now);
  const half = ['in', 'out'].find((one) => (keys ? keys[0] === `@${one}` : about?.made?.[`@${one}`]));
  void rows.inTurn(() => act('tuneBack', names[at], keys, everywhere, pieces.get(names[at]) ?? []).then((done) => done === true), at)
    .then((done) => { void rows.refresh(true, at); if (done && half) void replay(half, names[at], hideOf); });
}

let everywhere = true; // a color is changed in all graphics that have the same one
let count = 0; // of all graphics
let about = null; // what the rows were read from, with what is kept beside them
let watch;
let scrolled = 0; // how far down in the list the person is
let hideOf;
let inUse = null; // the control that somebody is at. Rows that are drawn anew take it away
const more = { colors: false, sizes: false }; // what stands open

const COLORS = 4; // how many stand there at once
/** The ones that every NoaCG graphic has, the most important first. Then the ones that are used most. */
const FIRST = ['accent', 'text-color', 'panel-bg'];
const SHORT = { '@in': 'In', '@out': 'Out', '@speed': 'Speed' };
const SIDES = { 'From the left edge': 'From left', 'From the right edge': 'From right', 'From the top edge': 'From top', 'From the bottom edge': 'From bottom' };
const BACK = 'M3.2 6.2h6.3a3.6 3.6 0 0 1 0 7.2H6M6 3.2l-3 3 3 3';

/** The colors as a person thinks of them: each with those that are nearly the same, the main ones first. */
function paletteOf({ vars, made = {}, uses = {} }) {
  const colors = vars.filter(({ control }) => control.kind === 'color').map((one) => ({ ...one, first: made[one.name] ?? one.value }));
  const rank = ({ name }) => (FIRST.includes(name) ? 1000 - FIRST.indexOf(name) : uses[name] ?? 0);
  const left = colors.toSorted((a, b) => rank(b) - rank(a));
  const groups = [];
  while (left.length) {
    const [lead] = left.splice(0, 1);
    const like = left.filter((one) => alike(lead, one));
    for (const one of like) left.splice(left.indexOf(one), 1);
    groups.push([lead, ...like]);
  }
  return groups;
}

const marked = (element, key) => { element.dataset.key = key; return element; };
let ways = []; // the buttons that lead back, each with the names of its values
const backTo = (keys) => {
  const button = marked(make('button', { type: 'button', class: 'quiet wayback', ariaLabel: 'Back to how it was made', onclick: () => back(keys) }, icon(BACK)), `${keys[0]}:back`);
  ways.push([button, keys]);
  return button;
};
/** What leads back, after a change was kept. The rows stay as they are: somebody can be at another one already. */
function renew() {
  for (const [button, keys] of ways) {
    const was = keys.map((key) => about.made?.[key]).filter((one) => one !== undefined);
    button.disabled = !was.length;
    button.classList.toggle('none', !was.length);
    button.title = was.length === 1 ? `Back to how it was made: ${was[0]}` : 'Back to how it was made';
  }
  const ticked = tick();
  if (ticked) by('everywhere') ? by('everywhere').lastChild.replaceWith(ticked.lastChild) : by('rows').querySelector('[aria-label=Colors]')?.append(ticked);
  else by('everywhere')?.remove();
  by('tuneback').disabled = by('rows').disabled || !Object.keys(about.made ?? {}).length;
}

/** One color of the few, together with those that are nearly the same. They keep what sets them apart. */
function tint(group) {
  const [lead] = group;
  const at = numberOf(now);
  const input = marked(make('input', { type: 'color', value: lead.control.hex, ariaLabel: lead.label }), `${lead.name}:tint`);
  const changes = () => group.map((one) => ({ name: one.name, value: formatColor({ ...parseColor(one.value), ...moved(one.control.hex, lead.control.hex, input.value) }) }));
  input.addEventListener('input', () => { tell(names[at], { vars: Object.fromEntries(changes().map(({ name, value }) => [name, value])) }); });
  input.addEventListener('change', () => void rows.inTurn(() => keep(changes(), at), at).then(() => rows.refresh(true, at)));
  return make('div', { class: 'row tint' }, make('label', { title: group.map(({ label }) => label).join(', ') }, input, make('span', {}, lead.label), group.length > 1 && make('small', {}, `+${group.length - 1} alike`)), backTo(group.map(({ name }) => name)));
}

/** One typeface of the graphic. Another one shows at once, the first time it comes from the internet. */
function face({ name, label, family }) {
  const at = numberOf(now);
  const choose = ({ target }) => {
    row.classList.add('getting');
    void rows.inTurn(async () => await act('face', names[at], name, target.value) === true, at).then(() => rows.refresh(true, at));
  };
  const list = [...new Set([family, ...about.typefaces])].map((one) => make('option', { value: one, selected: one === family }, one));
  const row = make('div', { class: 'row face' }, make('div', { class: 'what' }, make('span', {}, label)), make('div', { class: 'ctl' }, marked(make('select', { ariaLabel: label, onchange: choose }, list), `${name}:face`), make('small', { role: 'status' }, 'Getting it…')), backTo([name]));
  return row;
}

/** Puts the rows in their places, each time they are drawn anew or something about them changed. */
function arrange() {
  const place = by('rows');
  const all = [...place.querySelectorAll('.row:not(.tint, .face)')];
  if (!about || !all.length) return;
  ways = [];
  const rowOf = new Map(all.map((row) => [row, row.querySelector('[data-key]')]).filter(([, control]) => control).map(([row, control]) => [keyOf(control), row]));
  const take = (...keys) => keys.map((key) => rowOf.get(key)).filter(Boolean);
  for (const [key, row] of rowOf) {
    row.querySelector('.wayback')?.remove();
    row.append(backTo([key]));
    const label = row.querySelector('.what span');
    label.textContent = SHORT[key] ?? SIDES[label.textContent] ?? label.textContent;
  }
  const kind = (which) => about.vars.filter(({ control }) => control.kind === which).map(({ name }) => name);
  const [main, numbers] = [['scale', 'type-scale'], kind('number')];
  const groups = paletteOf(about);
  const colors = kind('color');
  const opens = (what, words) => words && marked(make('button', { type: 'button', class: 'quiet opens', id: `more${what}`, ariaExpanded: String(more[what]), onclick: () => { more[what] = !more[what]; arrange(); } }, more[what] ? 'Fewer' : words), `more${what}:button`);
  const part = (name, button, ...inside) => {
    const own = inside.flat().filter(Boolean);
    return own.length > 0 && make('section', { ariaLabel: name }, make('div', { class: 'head' }, make('h3', {}, name), button), ...own);
  };
  const others = numbers.filter((name) => !main.includes(name));
  // The one for everything stands at the size of the text.
  const faces = about.faces ?? [];
  const whole = faces.find(({ name }) => name === 'font-heading') ?? faces[0];
  const ownFaces = faces.filter((one) => one !== whole);
  const settings = others.length + ownFaces.length;
  const unseen = colors.length - Math.min(groups.length, COLORS);
  const clear = about.vars.some(({ control }) => control.kind === 'color' && (control.alpha < 1 || control.form === 'rgb'));
  const rest = make('div', { hidden: true }, more.colors ? [] : take(...colors), more.sizes ? [] : take(...others));
  const shown = [
    part('Animation', null, take('@in', '@out', '@speed')),
    part('Colors', opens('colors', unseen > 0 ? `More colors (${unseen})` : clear && 'Opacity'), more.colors ? take(...colors) : groups.slice(0, COLORS).map(tint)),
    part('Position and size', opens('sizes', settings > 0 && `More settings (${settings})`), take('@x', '@y', main[0]), whole && face(whole), take(main[1]), more.sizes && [...ownFaces.map(face), ...take(...others)]),
  ].filter(Boolean);
  place.replaceChildren(...shown, rest);
  renew();
  // This was no news about the rows.
  watch.takeRecords();
  place.scrollTop = scrolled;
  // What was in use is there again. A way back that was taken leaves the person at its value.
  if (!inUse || !(document.activeElement === document.body || place.contains(document.activeElement))) return;
  const find = (key) => [...place.querySelectorAll('[data-key]')].find((one) => one.dataset.key === key && !one.disabled && one.checkVisibility());
  const own = inUse.replace(/:\w+$/, '');
  const again = find(inUse) ?? ['range', 'motion', 'tint', 'face', 'color'].map((part) => find(`${own}:${part}`)).find(Boolean);
  if (again === document.activeElement) return;
  again?.focus({ preventScroll: true });
  if (again?.type === 'number') again.select();
}

/** The tick under the colors when several graphics share one. */
function tick() {
  const colors = about.vars.filter(({ control }) => control.kind === 'color').map(({ name }) => name);
  const shared = colors.map((name) => about.shared?.[name] ?? []).filter((others) => others.length);
  return shared.length > 0 && make('label', { id: 'everywhere' }, marked(make('input', { type: 'checkbox', checked: everywhere, onchange: ({ target }) => { everywhere = target.checked; } }), 'everywhere:tick'), colors.every((name) => about.shared?.[name]?.length === count - 1) ? `In all ${count} graphics` : 'In all graphics with the same color');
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
  count = view.graphics.length;
  // An agent that works writes the same files.
  by('rows').disabled = view.state !== 'idle';
  by('tuneback').disabled = view.state !== 'idle' || !Object.keys(about?.made ?? {}).length;
  if (fresh('grounds', ground)) {
    // The first is the window's own, quiet enough to work before.
    by('grounds').replaceChildren(...[{ id: null, name: 'Plain' }, ...view.grounds].map(({ id, name, css }) => {
      const sample = make('i');
      if (css) sample.style.background = css;
      return make('button', { type: 'button', class: 'quiet', ariaPressed: String(id === ground), title: name, onclick: () => { ground = id; by('picture').style.background = css ?? ''; drawTune(view, graphic); } }, sample, make('span', {}, name));
    }));
  }
  if (!open || !graphic) return;
  const from = `${view.project.id} ${graphic.name} ${graphic.stamp} ${view.state === 'idle'}`;
  if (from === read) return;
  const at = numberOf(graphic.name);
  if (!read.startsWith(`${view.project.id} ${graphic.name} `)) { about = null; scrolled = 0; Object.assign(more, { colors: false, sizes: false }); rows.pick(at); }
  read = from;
  void rows.refresh(false, at);
}
