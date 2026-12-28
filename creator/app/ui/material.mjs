// What a person brings: files beside the message, templates, tables for the fields, and
// projects from earlier test versions.
import { creator } from './bridge.mjs';
import { above, by, fresh, icon, make } from './dom.mjs';

const REFRESH = 'M13 5.5A5.5 5.5 0 1 0 13.5 9M13.5 2.5v3.3h-3.3';

let act; // how ui.mjs asks the program for something
let view = null;

/** What a person could ask for first. A click writes it into the message, where it can still be changed. */
const EXAMPLES = ['A lower third for the host and guests of a talk show', 'A score bug with a match clock for ice hockey', 'A starting soon screen with a countdown'];

/** The ways to start, beside the message and on an empty canvas. */
const ways = () => [
  make('button', { type: 'button', onclick: () => { by('add').hidePopover(); void act('files'); } }, 'Files'),
  make('button', { type: 'button', onclick: () => { by('add').hidePopover(); void openKits(); } }, 'Templates'),
  make('button', { type: 'button', title: 'A template that was made elsewhere, as a ZIP or an HTML file', onclick: () => { by('add').hidePopover(); void act('files', true); } }, 'SPX, OGraf, CasparCG or HTML'),
  make('button', { type: 'button', onclick: () => { by('add').hidePopover(); by('message').focus(); void act('ask', true); } }, 'Ask me questions first'),
];

function drawGiven() {
  const { given, ask, dropped, brand, newer, book } = view;
  const asks = book?.asks;
  if (!fresh('given', view.project.id, given, ask, dropped, brand, newer, asks)) return;
  by('given').hidden = !given.length && !ask && !dropped && brand === null && !newer && !asks;
  const away = (what, onclick) => make('button', { type: 'button', ariaLabel: `Take ${what} out of the message`, onclick }, '×');
  // What the person opened to read stays open when something else in the message changes.
  const open = by('given').querySelector('details')?.open ?? false;
  by('given').replaceChildren(
    ...given.map(({ name, label, use, uses }) => {
      const choice = use && make('select', { ariaLabel: `What ${label} is for`, onchange: () => act('use', name, choice.value) }, Object.entries(uses).map(([id, title]) => make('option', { value: id, selected: id === use }, title)));
      return make('span', { class: 'given' }, make('span', { title: label }, label), choice, away(label, () => act('drop', name)));
    }),
    ...(ask ? [make('span', { class: 'given' }, make('span', {}, 'Ask me questions first'), away('this', () => act('ask', false)))] : []),
    ...(dropped ? [make('span', { class: 'still' }, `${dropped.label} stays in the project.`, make('button', { type: 'button', class: 'quiet', onclick: () => act('erase', dropped.name) }, 'Delete it'))] : []),
    ...(newer ? [make('span', { class: 'still' },
      ...newer.instead.flatMap(({ id, name, graphics }) => [`${graphics === 1 ? '1 graphic still follows' : `${graphics} graphics still follow`} ${name}.`, make('button', { type: 'button', onclick: () => act('newer', newer.id, id) }, `Use ${newer.name} instead`)]),
      make('button', { type: 'button', class: 'quiet', onclick: () => act('newer', newer.id, null) }, 'Keep the old one'))] : []),
    ...(asks ? [make('span', { class: 'still' }, asks.text, ...asks.answers.map(([answer, label], i) => make('button', { type: 'button', class: i ? 'quiet' : '', onclick: () => act('show', answer) }, label)))] : []),
    ...(brand === null ? [] : [make('details', { class: 'still', open }, make('summary', {}, 'This folder has its own brand file'), make('pre', {}, brand), make('button', { type: 'button', onclick: () => act('brand', brand) }, 'Follow it'))]),
  );
}

// ── Tables ──

let turns = 0;
/** What could not be done must not stay chosen. */
const choose = async (...what) => { await act(...what); turns += 1; if (view.project) void drawData(shown); };
let shown = null;

async function drawData(graphic) {
  shown = graphic;
  const { tables, links, sheets, book } = view;
  const data = by('data');
  data.hidden = !graphic;
  if (data.hidden || !fresh('data', view.project.id, graphic.name, graphic.stamp, tables, links, sheets, book?.label, book?.fills, view.graphics.length, turns)) return;
  const name = graphic.name;
  const now = await creator.do('rows', name).catch(() => null);
  if (by('fields').dataset.of !== name) return;
  const quiet = (text, onclick, ...before) => make('button', { type: 'button', class: 'quiet', onclick }, ...before, text);
  const table = tables.length > 0 && make('select', { ariaLabel: 'Spreadsheet', onchange: () => choose('follow', name, table.value || null) },
    make('option', { value: '' }, 'No spreadsheet'), tables.map((one) => make('option', { value: one.name, selected: one.name === now?.table }, one.label)));
  const row = now?.rows?.length > 0 && make('select', { ariaLabel: 'Row', onchange: () => choose('row', name, Number(row.value)) },
    !now.rows.some((one) => one.now) && make('option', { value: '', disabled: true, selected: true }, 'Choose a row'),
    now.rows.map((one) => make('option', { value: String(one.place), selected: one.now }, one.label)));
  const used = tables.find((one) => one.name === now?.table);
  const open = used && make('button', { type: 'button', class: 'quiet', title: used.again ? 'Open the spreadsheet' : 'Open this table as a spreadsheet of your own', onclick: () => act('edit', used.name) }, 'Open');
  const again = used?.again && quiet('Refresh', () => act('refresh', used.name), icon(REFRESH));
  const fill = (another) => () => choose('fill', name, another);
  const own = now?.sheet
    ? [make('span', { title: now.sheet.label }, now.sheet.label), quiet('Open', fill(false)), quiet('Refresh', () => choose('refreshfrom', name), icon(REFRESH)), now.sheet.old && quiet('New spreadsheet', fill(true))]
    : [now?.many && quiet('Fill in a spreadsheet', fill(false))];
  // One file for all graphics. One that came later is not in it, and one alone needs none.
  if (book?.label ? !now?.table && !book.fills.includes(name) : view.graphics.length > 1) own.push(book.label && make('span', {}, `Not in ${book.label}`), quiet(book.label ? 'New spreadsheet for the show' : 'Spreadsheet for the show', () => choose('show')));
  data.replaceChildren(...[table, row, open, again, ...own].filter(Boolean));
  data.hidden = !data.childElementCount;
}

// ── Templates ──

let kits = null;
const pictures = new Map();
/** The site refuses one now and then, or the internet is away for a moment. So what did not come is asked for again. */
async function show(designs, times = 3) {
  const missing = designs.filter((design) => !pictures.has(design));
  if (missing.length) for (const [design, picture] of Object.entries(await act('pictures', missing) ?? {})) if (picture) pictures.set(design, picture);
  for (const image of by('kits').querySelectorAll('img')) if (pictures.has(image.dataset.design)) { image.src = pictures.get(image.dataset.design); image.hidden = false; }
  if (times && designs.some((design) => !pictures.has(design))) setTimeout(() => { if (by('kits').open) void show(designs, times - 1); }, 3000);
}
const cover = (design) => { const image = make('img', { alt: '', hidden: true }); image.dataset.design = design; return make('i', {}, image); };
/** A set of NoaCG's own has one picture for all its graphics. */
const faceOf = (kit) => kit.set ?? kit.graphics[0].design;
const shut = () => make('button', { type: 'button', class: 'quiet', onclick: () => by('kits').close() }, 'Close');

async function openKits() {
  kits ??= await act('kits');
  if (!kits) return;
  by('kits').replaceChildren(
    make('div', { class: 'row' }, make('h2', {}, 'Templates'), make('span', { class: 'space' }), shut()),
    make('div', { class: 'grid' }, kits.map((kit) => make('button', { type: 'button', onclick: () => openKit(kit) }, cover(faceOf(kit)), make('span', {}, kit.name)))),
  );
  if (!by('kits').open) by('kits').showModal();
  void show(kits.map(faceOf));
}

function openKit(kit) {
  const choice = (one, ...before) => make('label', {}, ...before, make('span', {}, make('input', { type: 'checkbox', value: one.design, checked: Boolean(one.starter) }), one.name));
  const add = make('button', { class: 'first' });
  const form = make('form', { onsubmit: (event) => {
    event.preventDefault();
    by('kits').close();
    void act('start', kit.id, chosen());
  } },
  make('div', { class: 'row' }, make('button', { type: 'button', class: 'quiet', onclick: openKits }, 'All templates'), make('h2', {}, kit.name), make('span', { class: 'space' }), shut(), add),
  kit.set
    ? make('div', { class: 'set' }, cover(kit.set), make('div', {}, make('p', {}, kit.description), kit.graphics.map((one) => choice(one)), kit.note && make('small', {}, kit.note)))
    : make('div', { class: 'grid' }, kit.graphics.map((one) => choice(one, cover(one.design)))));
  const chosen = () => [...form.querySelectorAll('input:checked')].map((input) => input.value);
  const count = () => { add.textContent = `Add ${chosen().length}`; add.disabled = !chosen().length; };
  form.addEventListener('change', count);
  count();
  by('kits').replaceChildren(form);
  void show(kit.set ? [kit.set] : kit.graphics.map((one) => one.design));
}

// ── What ui.mjs calls ──

/** @param {(name: string, ...args: unknown[]) => Promise<unknown>} ask
 *  @param {(files: File[]) => Promise<unknown>} add */
export function startMaterial(ask, add) {
  act = ask;
  by('add').append(...ways());
  by('starts').append(...ways());
  by('examples').append(...EXAMPLES.map((text) => make('button', { type: 'button', class: 'chip', onclick: () => {
    const message = by('message');
    // As typed: the program keeps an unsent message, and the person can take this back.
    message.focus();
    message.select();
    document.execCommand('insertText', false, text);
  } }, text)));
  above(by('more'), by('add'));

  const take = (files) => { if (files.length && view?.project) void add([...files]); };
  by('message').addEventListener('paste', (event) => {
    const { files } = event.clipboardData;
    const text = event.clipboardData.getData('text/plain').trim();
    // Spreadsheet programs put a picture of the cells beside their text.
    if (files.length && !text) { event.preventDefault(); take(files); }
    else if (/^https:\/\/docs\.google\.com\/spreadsheets\/\S+$/.test(text)) { event.preventDefault(); void act('sheet', text); }
  });
  // A file can be dropped anywhere in the window. The pictures would take it for themselves.
  const over = (on) => document.body.classList.toggle('over', on && Boolean(view?.project));
  window.addEventListener('dragenter', ({ dataTransfer }) => { if (dataTransfer.types.includes('Files')) over(true); });
  window.addEventListener('dragleave', ({ relatedTarget }) => { if (!relatedTarget) over(false); });
  window.addEventListener('dragover', (event) => { if (event.dataTransfer.types.includes('Files')) event.preventDefault(); });
  window.addEventListener('drop', (event) => { if (!event.dataTransfer.types.includes('Files')) return; event.preventDefault(); over(false); take(event.dataTransfer.files); });
}

/** @param {object} next what the program shows
 *  @param {object|null} graphic the one whose fields are shown */
export function drawMaterial(next, graphic) {
  view = next;
  if (!view.project) {
    if (by('kits').open) by('kits').close();
    by('earlier').hidden = !view.old.length;
    if (fresh('earlier', view.old, view.busy)) by('earlier').querySelector('ul').replaceChildren(...view.old.map((one) => make('li', {}, make('button', { disabled: Boolean(view.busy), onclick: () => act('earlier', one.id) }, one.name, make('small', {}, new Date(one.opened).toLocaleDateString())))));
    return;
  }
  by('fields').dataset.of = graphic?.name ?? '';
  drawGiven();
  void drawData(graphic);
}
