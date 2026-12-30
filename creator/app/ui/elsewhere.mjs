// Graphics that were made elsewhere, for SPX, as OGraf or as a page for CasparCG: their fields and buttons below the picture, the choice
// when a ZIP holds several, and their way out. What they say of themselves is only ever shown as text.
import { by, draft, fresh, make } from './dom.mjs';

const NAMES = { spx: 'SPX template', ograf: 'OGraf graphic', html: 'HTML template' };
let act; // how ui.mjs asks the program for something
let shown = null;

const list = (names) => new Intl.ListFormat('en').format(names.length > 4 ? [...names.slice(0, 3), `${names.length - 3} more`] : names);
const press = (...button) => () => act('press', shown, ...button);

function field({ key, type, title, value, items, whole, min, max, added }, typed) {
  if (type === 'note') return make('p', { class: 'note' }, title);
  const now = Object.hasOwn(typed, key) ? typed[key] : value;
  const keep = ({ type: when, target }) => {
    // The field shows the number that goes, also when the template takes no such one as was typed.
    if (type === 'number' && when === 'change' && target.value && !target.validity.valid) target.value = Math.max(min ?? -Infinity, Math.min(max ?? Infinity, whole ? Math.round(target.value) : Number(target.value)));
    void act('type', shown, key, type === 'check' ? target.checked : target.value);
  };
  // Each letter counts: Update can be pressed while the field still has the keyboard.
  const props = { oninput: keep, onchange: keep };
  const input = type === 'check' ? make('input', { type: 'checkbox', checked: now === true, ...props })
    : type === 'choice' ? make('select', props, [...(items.some((one) => one.value === now) ? [] : [{ value: now, title: now }]), ...items].map((one) => make('option', { value: one.value, selected: one.value === now }, one.title)))
      : type === 'lines' ? make('textarea', { rows: 2, value: now, ...props })
        : make('input', { type: type === 'color' && /^#[0-9a-f]{6}$/i.test(now) ? 'color' : type === 'number' ? 'number' : 'text', ...(type === 'number' && { step: whole ? 1 : 'any', min: min ?? '', max: max ?? '' }), value: now, ...props });
  const label = make('label', { class: type }, make('span', {}, title), input);
  return added ? make('div', { class: 'added' }, label, make('button', { type: 'button', class: 'quiet', title: 'Remove this field', ariaLabel: `Remove the field ${title}`, onclick: () => act('field', shown, key, false) }, '×')) : label;
}

/** A page does not always say which fields it has. */
function another() {
  const name = make('input', { type: 'text', placeholder: 'Name, such as f0', ariaLabel: 'Name of the field', maxLength: 200, hidden: true, onkeydown: (event) => {
    if (event.key === 'Escape') { event.stopPropagation(); name.hidden = true; button.hidden = false; button.focus(); }
    if (event.key === 'Enter' && name.value.trim()) void act('field', shown, name.value, true);
  } });
  const button = make('button', { type: 'button', class: 'quiet', onclick: () => { button.hidden = true; name.hidden = false; name.focus(); } }, '＋ Field');
  return make('div', { class: 'another' }, button, name);
}

/** What a person has to know of it, and what the agent could do about it. */
function notes(view, { title, elsewhere: { controls, asked, faults, missing, left, empty } }) {
  const lines = [];
  if (controls.wrong) lines.push(`${controls.wrong}.`);
  if (controls.has?.broken) lines.push('What it says about its fields cannot be read, so Creator looked for them.');
  if (controls.has?.update && !controls.fields.length) lines.push('No fields were found. Add one by its name.');
  if (controls.more) lines.push(`${controls.more} more ${controls.more > 1 ? 'fields keep their' : 'field keeps its'} own value.`);
  if (controls.others.length) lines.push(`Not available here: ${list(controls.others)}`);
  if (left.length) lines.push(`Left out when it came in: ${list(left)}`);
  if (missing.length) lines.push(`Not in its files: ${list(missing)}`);
  if (asked.length) lines.push(`Not loaded from the internet: ${list(asked)}`);
  for (const text of faults) lines.push(`Its page reports: “${text}”`);
  if (empty && !faults.length && !controls.wrong) lines.push('Nothing was seen after Play.');
  const wants = [...asked, ...missing];
  return [...lines.map((text) => make('p', { class: 'note' }, text)),
    wants.length > 0 && view.agent && make('button', { type: 'button', class: 'quiet', onclick: () => draft(`“${title}” misses something that it asks for: ${list(wants.map((name) => JSON.stringify(name)))}. Put what it needs into its own files.`) }, 'Ask the agent to bring them in')];
}

/** @param {object|null} graphic the one whose fields are shown */
export function drawElsewhere(view, graphic) {
  drawChoice(view.choosing);
  const about = graphic?.elsewhere;
  by('fields').classList.toggle('foreign', Boolean(about));
  by('outside').hidden = !about?.controls;
  shown = graphic?.name ?? null;
  if (by('outside').hidden) return;
  const { controls, typed, asked, faults, missing, left, empty } = about;
  // Not for each letter that is typed: that would take the keyboard away.
  if (fresh('outsidefields', view.project.id, graphic.name, controls)) {
    const { fields, steps, actions, has = { update: true, stop: true } } = controls;
    by('outsidefields').replaceChildren(...[...fields.map((one) => field(one, typed)), about.format === 'html' && has.update && another()].filter(Boolean));
    by('outsidebuttons').replaceChildren(...[
      make('button', { type: 'button', class: 'play', onclick: press('Play') }, '▶ Play'),
      has.stop && make('button', { type: 'button', onclick: press('Stop') }, '■ Stop'),
      has.update && fields.some(({ type }) => type !== 'note') && make('button', { type: 'button', onclick: press('Update') }, '✎ Update'),
      (steps > 1 || steps === -1) && make('button', { type: 'button', onclick: press('Next') }, '» Continue'),
      ...actions.map(({ key, title }) => make('button', { type: 'button', onclick: press('action', key) }, title)),
    ].filter(Boolean));
  }
  if (fresh('outsidenotes', graphic.name, graphic.title, Boolean(view.agent), controls, asked, faults, missing, left, empty)) by('outsidenotes').replaceChildren(...notes(view, graphic).filter(Boolean));
}

/** One ZIP can hold many graphics. The person says which one is meant. */
function drawChoice(choosing) {
  const dialog = by('several');
  if (!fresh('several', choosing)) return;
  if (!choosing) return dialog.close();
  dialog.replaceChildren(
    make('div', { class: 'row' }, make('h2', {}, choosing.name), make('span', { class: 'space' }), make('button', { type: 'button', class: 'quiet', onclick: () => act('choose', null) }, 'Close')),
    make('ul', {}, choosing.templates.map(({ at, title }) => make('li', {}, make('button', { type: 'button', onclick: () => act('choose', at) }, make('span', {}, title), !choosing.plain && make('small', {}, at))))),
  );
  if (!dialog.open) dialog.showModal();
}

export const kindOf = (graphic) => NAMES[graphic.elsewhere.format];

/** The way out, in "Export": what is different from the way it came. */
export async function drawWayOut(graphic) {
  if (!graphic?.elsewhere) return;
  by('asitcame').parentElement.querySelector('h3').textContent = kindOf(graphic);
  by('asitwas').textContent = '';
  by('asittyped').hidden = !Object.keys(graphic.elsewhere.typed ?? {}).length;
  const how = await act('changes', graphic.name);
  if (shown !== graphic.name || !how) return;
  const { same, changed, added, removed } = how;
  by('asitwas').textContent = same ? 'As it came' : [['Changed', changed], ['New', added], ['Removed', removed]].filter(([, names]) => names.length).map(([what, names]) => `${what}: ${list(names)}`).join('. ');
}

/** @param {(name: string, ...args: unknown[]) => Promise<unknown>} ask */
export function startElsewhere(ask) {
  act = ask;
  // Escape would close it without a word to the program, which then thinks that it is still open.
  by('several').addEventListener('cancel', (event) => { event.preventDefault(); void act('choose', null); });
}
