// The window for the person's own API key: to save it, to take it away, and to say what one message may cost. The key
// goes from the field to Creator's program and never comes back: the page only knows its last four characters.
import { creator } from './bridge.mjs';
import { by, fresh, make } from './dom.mjs';

/** What a project has cost. `more`: some of it is not told, as while a message works or when one was stopped. */
export const costSaid = ({ dollars, more }, works) => (more && dollars < 0.005 ? (works ? 'The cost comes when it is done' : 'The cost is not known yet') : `${more ? 'At least' : 'About'} $${dollars.toFixed(2)} in this project`);

let said = null; // { text, good } what came of the last press
let busy = false;
let redraw = () => {};

const field = () => by('ownkey').querySelector('input');

/** @param {() => void} draw draws the whole window again */
export function startKey(draw) {
  redraw = draw;
  // What was typed and not saved does not stay on the page.
  by('ownkey').addEventListener('close', () => { said = null; if (field()) field().value = ''; });
}

export function openKey() {
  redraw();
  by('ownkey').showModal();
  field()?.focus();
}

async function press(work, good) {
  busy = true;
  said = null;
  redraw();
  try { said = { text: await work() ?? good, good: true }; } catch (error) { said = { text: error.message, good: false }; }
  busy = false;
  redraw();
}

async function save() {
  await press(() => creator.do('savekey', field().value), 'Saved. The key works.');
  if (said?.good) field().value = '';
  else field().focus();
}

/** Whether a message works that this agent bills. Who works is told a moment later than that somebody does. */
export const billsNow = ({ state, by: who }, agent) => state !== 'idle' && (!who || who === agent);

export function drawKey(view) {
  const { agents, cost } = view;
  const one = agents.find(({ key }) => key);
  const works = billsNow(view, one?.id);
  if (!one || !fresh('ownkey', one.company, one.key, cost, works, said, busy)) return;
  const { ends, kept, lost, limit, limits } = one.key;
  // What is typed stays when something else changes.
  const typed = field() ?? make('input', { type: 'password', autocomplete: 'off', spellcheck: false, ariaLabel: 'API key', placeholder: 'sk-ant-…' });
  typed.disabled = busy;
  by('ownkey').querySelector('.body').replaceChildren(...[
    make('p', {}, `${one.company} bills each message to your API key. A Claude plan cannot pay for it in Creator.`),
    lost && make('p', {}, 'The key that was kept here cannot be read any more. Enter it again.'),
    ends && make('div', { class: 'row' }, make('span', {}, `Your key ends in ${ends}`), make('span', { class: 'space' }), make('button', { type: 'button', disabled: busy, onclick: () => press(() => creator.do('removekey'), 'Removed. The key works on until you delete it in the Claude Console.') }, 'Remove key')),
    make('form', { class: 'row', onsubmit: (event) => { event.preventDefault(); if (typed.value.trim()) void save(); } }, typed, make('button', { class: 'first', disabled: busy }, busy ? 'One moment…' : 'Save key')),
    make('small', {}, `Creator asks ${one.company} whether the key works. Nothing of your work goes along.`),
    !kept && make('small', {}, 'This computer cannot keep the key safely, so Creator forgets it when you close it.'),
    said && make('p', { class: said.good ? 'good' : 'bad', role: 'status' }, said.text),
    !ends && make('button', { type: 'button', class: 'quiet', onclick: () => creator.do('keypage') }, 'Make a key in the Claude Console'),
    !ends && make('small', {}, 'Under “Scope”, choose one workspace.'),
    make('label', { class: 'row' }, make('span', {}, 'One message may cost about'), make('span', { class: 'space' }), make('select', { ariaLabel: 'Limit for one message', onchange: ({ target }) => creator.do('keylimit', Number(target.value)) }, limits.map((value) => make('option', { value, selected: value === limit }, `$${value}`)))),
    cost && make('div', { class: 'row' }, make('span', {}, costSaid(cost, works)), make('span', { class: 'space' }), make('button', { type: 'button', class: 'quiet', onclick: () => creator.do('spentpage') }, 'See the bill')),
  ].filter(Boolean));
}
