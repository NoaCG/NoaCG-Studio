// The places at the side of "Export", and the one that is open. What each of them does is in studio.mjs.
import { by, fresh, make } from './dom.mjs';

const NAMES = {
  studio: ['NoaCG Studio', 'On air, OBS, vMix'],
  asitcame: ['', 'This graphic'],
  spx: ['SPX', 'The whole show'],
  casparcg: ['CasparCG', 'This graphic'],
  ograf: ['OGraf', 'This graphic'],
  still: ['Picture (PNG)', 'This graphic'],
  stinger: ['Stinger', 'This graphic'],
  pack: ['NoaCG package', 'The whole show'],
};
let there = [];
let place = null;
let goes; // what studio.mjs does when another place opens

export const opens = () => place;

/** @param {string|null} name null for none: the panel does not open with what it showed the last time */
export function openPlace(name) {
  place = name;
  for (const tab of by('places').children) {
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
  by('places').replaceChildren(...there.map((name) => {
    const tab = make('button', { type: 'button', id: `to-${name}`, role: 'tab', ariaSelected: String(name === place), tabIndex: name === place ? 0 : -1, onclick: () => { if (place !== name) openPlace(name); } }, NAMES[name][0] || kind, make('small', {}, NAMES[name][1]));
    tab.dataset.to = name;
    tab.setAttribute('aria-controls', 'place');
    return tab;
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
