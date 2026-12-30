// The places at the side of "Export", and the one that is open. What each of them does is in studio.mjs.
import { by, fresh, make } from './dom.mjs';

const NAMES = {
  studio: ['NoaCG Playout', 'Run your show, in OBS, CasparCG, vMix and more'],
  spx: ['SPX', 'Templates and a rundown'],
  casparcg: ['CasparCG', 'HTML templates'],
  ograf: ['OGraf', 'For other programs with OGraf'],
  asitcame: ['', 'The way it came'],
  still: ['Picture (PNG)', 'Transparent still image'],
  stinger: ['Stinger', 'Transparent transition video'],
  pack: ['Backup file', 'Graphics and cues, to keep or to share'],
};
/** What stands above the first of each kind. */
const KINDS = { 'Other playout programs': ['spx', 'casparcg', 'ograf'], Files: ['asitcame', 'still', 'stinger', 'pack'] };
let there = [];
let place = null;
let goes; // what studio.mjs does when another place opens

export const opens = () => place;

/** @param {string|null} name null for none: the panel does not open with what it showed the last time */
export function openPlace(name) {
  place = name;
  for (const tab of by('places').querySelectorAll('button')) {
    const now = tab.dataset.to === name;
    tab.ariaSelected = String(now);
    // The Tab key goes to the open one, and the arrow keys to the others.
    tab.tabIndex = now ? 0 : -1;
  }
  for (const section of by('place').querySelectorAll('section')) section.hidden = section.dataset.place !== name;
  if (name) by('place').setAttribute('aria-labelledby', `to-${name}`);
  by('place').scrollTop = 0;
  goes(name);
}

/** @param {(name: string) => boolean} can whether a place has something to take
 *  @param {string} [kind] what a graphic that was made elsewhere is called */
export function drawPlaces(can, kind = '') {
  there = Object.keys(NAMES).filter(can);
  if (!fresh('places', there, kind)) return;
  const held = by('places').contains(document.activeElement);
  const headings = new Map(Object.entries(KINDS).map(([heading, those]) => [those.find((name) => there.includes(name)), heading]));
  by('places').replaceChildren(...there.flatMap((name) => {
    const tab = make('button', { type: 'button', id: `to-${name}`, role: 'tab', ariaSelected: String(name === place), tabIndex: name === place ? 0 : -1, onclick: () => { if (place !== name) openPlace(name); } }, NAMES[name][0] || kind, make('small', {}, NAMES[name][1]));
    tab.dataset.to = name;
    tab.setAttribute('aria-controls', 'place');
    return headings.has(name) ? [make('small', { class: 'kind', role: 'presentation' }, headings.get(name)), tab] : [tab];
  }));
  if (held) by(`to-${place}`)?.focus();
}

/** @param {(name: string) => void} to */
export function startPlaces(to) {
  goes = to;
  by('places').addEventListener('keydown', (event) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    openPlace(there.at((there.indexOf(place) + step) % there.length));
    by(`to-${place}`).focus();
  });
}
