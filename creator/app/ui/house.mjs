// The house rules of the project, below look and motion: each one can be changed, removed, and added by hand.
import { by, fresh, make } from './dom.mjs';

let act; // how ui.mjs asks the program for something

const field = (was, idle) => {
  const input = make('input', { value: was ?? '', maxLength: 300, disabled: !idle, ariaLabel: was === null ? 'New house rule' : 'House rule', title: was ?? '', placeholder: was === null ? 'Team names always in capitals' : '' });
  const keep = () => {
    if (input.value.trim() === (was ?? '')) return;
    // Emptied by mistake or not, it goes only by its own button.
    if (!input.value.trim()) { input.value = was; return; }
    void act('rule', was, input.value);
  };
  input.addEventListener('change', keep);
  return input;
};

/** @param {(name: string, ...args: unknown[]) => Promise<unknown>} ask */
export function startHouse(ask) { act = ask; }

/** Opens the list, as from a line in the chat that names a rule. */
export function openHouse() {
  by('styles').showPopover();
  by('house').querySelector('input')?.focus();
}

export function drawHouse({ project, house: { rules, strange }, state }) {
  const idle = state === 'idle';
  if (!fresh('house', project.id, rules, strange, idle)) return;
  const typing = by('house').contains(document.activeElement) && document.activeElement.ariaLabel === 'New house rule';
  by('house').replaceChildren(make('legend', {}, 'House rules'), ...(strange === null ? [
    ...rules.map((rule) => make('div', {}, field(rule, idle), make('button', { type: 'button', class: 'quiet', disabled: !idle, ariaLabel: `Remove the rule: ${rule}`, title: 'Remove', onclick: () => act('rule', rule, '') }, '×'))),
    field(null, idle),
  ] : [
    make('pre', {}, strange),
    make('div', {}, make('button', { type: 'button', disabled: !idle, onclick: () => act('rules', strange, true) }, 'Follow them'), make('button', { type: 'button', class: 'quiet', disabled: !idle, onclick: () => act('rules', strange, false) }, 'Remove them')),
  ]));
  // One rule after another can be typed.
  if (typing) by('house').querySelector('input:last-child')?.focus();
}
