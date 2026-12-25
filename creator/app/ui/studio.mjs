// "Add to Studio": a small list below its button. It says what will be added and where, and then does it.
import { by, make } from './dom.mjs';

const UP = 'Move up';
let act; // how ui.mjs asks the program for something
let view = null;
let graphic = null;
let asked = 0; // only the answer to the last question is shown
let project = null;

const say = (...lines) => by('studioplan').replaceChildren(...lines.flat().filter(Boolean));
const line = (text, props = {}) => make('p', props, text);
const list = (names) => new Intl.ListFormat('en').format(names);
const mb = (bytes) => Math.round(bytes / (1024 * 1024));
const action = (text, onclick, first = true) => make('button', { type: 'button', class: first ? 'first' : '', onclick }, text);
const LEFT = { folders: 'Folders', pins: 'pins', data: 'shared data', bindings: 'fields that follow it', devices: 'cues for devices', sheets: 'live tables' };
const STATE = { update: 'gets this version', keep: 'already there', ask: 'already there', blocked: 'cannot be updated' };

/** What the person reads before they press the button. */
function drawPlan({ id, plan, ask, error, reason, leftOut, lost = [] }, changed) {
  if (!plan) return say(line(error ?? 'NoaCG Studio did not answer.', { class: 'bad' }));
  const { production, graphics, cues, storage } = plan;
  const place = plan.position?.beside ? `${plan.position.place === 'first' ? 'Before' : 'After'} “${plan.position.beside}”` : null;
  // The order can be changed while everything is new. What is in a production is moved there.
  const moves = production.isNew && cues.length > 1;
  const there = graphics.filter((one) => one.action !== 'add');
  const also = [...new Set(graphics.flatMap((one) => one.alsoIn ?? []))];
  const left = leftOut.map((name) => LEFT[name] ?? name);
  const stop = !ask && error;
  // What is there can be updated only while nothing plays it. Then the same can still be added as new.
  const only = ask && production.published && graphics.some((one) => one.action === 'ask' && !one.same);
  const again = action('Add again', () => look('add'), false);
  say(
    changed && line(changed, { class: 'bad' }),
    line(production.isNew ? 'A new production' : `In ${production.team ? 'the team’s ' : ''}“${production.name}”${production.published ? ', which is published' : ''}`),
    cues.length > 0 && make('ol', {}, cues.map(({ label, graphic: name }, i) => make('li', { title: `Layer ${graphics.find((one) => one.name === name)?.layer ?? ''}` },
      make('span', {}, label),
      moves && make('button', { type: 'button', class: 'quiet', ariaLabel: `${UP}: ${label}`, title: UP, disabled: i === 0, onclick: async () => { await act('cue', i, i - 1); await look(); } }, '↑')))),
    there.length > 0 && make('ul', {}, there.map((one) => make('li', {}, make('span', {}, one.poolName), make('small', {}, one.edited ? 'edited in Studio' : STATE[one.action])))),
    place && line(`${place} in the rundown`, { class: 'dim' }),
    also.length > 0 && line(`Changes in ${also.map((name) => `“${name}”`).join(', ')} too`),
    lost.map((one) => line(`“${one.graphic}” loses ${list(one.fields)}, and what the cues say in ${one.fields.length > 1 ? 'them' : 'it'} no longer shows`, { class: 'bad' })),
    plan.cuesLeftOut > 0 && line(`${plan.cuesLeftOut === 1 ? 'One cue is' : `${plan.cuesLeftOut} cues are`} not added, because ${plan.cuesLeftOut === 1 ? 'its graphic is' : 'their graphics are'} there already`),
    graphics.filter((one) => one.askedLayer !== undefined).map((one) => line(`“${one.poolName}” stays on layer ${one.layer}`, { class: 'dim' })),
    left.length > 0 && line(`Not added, since the production exists already: ${left.join(', ').toLowerCase()}`),
    storage && storage.used + storage.adds > 0.8 * storage.limit && line(`Storage: ${mb(storage.used)} of ${mb(storage.limit)} MB used, this adds ${storage.adds ? `up to ${Math.max(1, mb(storage.adds))} MB` : 'nothing'}`, { class: 'dim' }),
    view.cannot.length > 0 && line(`${list(view.cannot.map(({ name }) => `“${name}”`))} cannot be shown and ${view.cannot.length > 1 ? 'are' : 'is'} not added`, { class: 'bad' }),
    only && line('This production is published, so its graphics are not changed from here. They can be added again as new.'),
    stop && line(error, { class: 'bad' }),
    stop && ['published', 'unknown'].includes(reason) && make('div', { class: 'row' }, again, reason === 'unknown' && action('Sign in again', signIn, false)),
    !stop && make('div', { class: 'row' }, ask
      ? [!only && action('Update', () => look('update')), again]
      : graphics.every((one) => one.action === 'keep') ? line('Nothing new to add.') : action('Add to Studio', () => add(id))),
  );
}

/** Asks what would happen, for the name that is there now. */
async function look(repeat) {
  const mine = asked += 1;
  const production = by('production').value.trim();
  if (!production) return say();
  say(line('Looking at the production…', { class: 'now' }));
  const plan = await act('plan', { graphics: view.graphics.map(({ name }) => name), production, ...(repeat && { repeat }) });
  if (mine === asked) { if (plan) drawPlan(plan); else say(); }
}

/** @param {string} id of the plan that is shown */
async function add(id) {
  const mine = asked += 1;
  by('production').disabled = true;
  say(line('Adding…', { class: 'now' }));
  const result = await act('addtostudio', id);
  by('production').disabled = false;
  if (mine !== asked) return;
  if (result?.next) return drawPlan(result.next, result.error);
  if (!result?.ok) return say(line(result?.error ?? 'It was not added.', { class: 'bad' }), action('Try again', () => look(), false));
  say(line(result.message), ...(result.notes ?? []).map((note) => line(note)));
}

async function signIn() {
  const mine = asked += 1;
  by('signed').textContent = '';
  say(line('Go on in your browser…', { class: 'now' }), make('div', { class: 'row' }, action('Open the page again', () => act('signinpage'), false)));
  const result = await act('signinstudio');
  if (mine !== asked) return;
  by('signed').textContent = result?.signedIn ? 'Signed in' : 'The sign-in was not finished.';
  await opened();
}

async function opened() {
  const mine = asked += 1;
  by('studioname').hidden = true;
  say(line('One moment…', { class: 'now' }));
  const [account, last] = await Promise.all([act('account'), act('production')]);
  if (mine !== asked) return;
  if (!account?.signedIn) return say(line('Add these graphics to a production in NoaCG Studio.'), make('div', { class: 'row' }, action('Sign in', signIn)));
  by('studioname').hidden = false;
  if (!by('production').value) by('production').value = last ?? view.project.name;
  await look();
}

/** A file is written where the person says. */
const exported = async (button, ...what) => {
  button.disabled = true;
  by('saved').textContent = '';
  const file = await act(...what);
  button.disabled = false;
  if (file) by('saved').textContent = `Saved as ${file}`;
};

/** The folder for OBS is there: what the person does with it. */
async function forObs() {
  const button = by('obs');
  button.disabled = true;
  by('saved').textContent = 'One moment…';
  const result = await act('obs').finally(() => { button.disabled = false; by('saved').textContent = ''; });
  if (!result) return;
  const { folder, sources, notices, leftOut } = result;
  const sizes = [...new Set(sources.map(({ width, height }) => `${width} × ${height}`))];
  const copy = (url) => action('Copy address', async ({ currentTarget: at }) => { await act('copy', url); at.textContent = 'Copied'; }, false);
  by('saved').replaceChildren(
    line(`“${folder}” is ready.`),
    make('ol', {},
      make('li', {}, 'Start “Start controller” in the folder, and keep its window open. ', action('Open the folder', () => act('obsfolder'), false)),
      make('li', {}, `In your OBS scene, add a Browser source for ${sources.length > 1 ? 'each graphic' : 'the graphic'}${sizes.length === 1 ? `, ${sizes[0]}` : ''}:`,
        make('ul', {}, sources.map(({ name, url, width, height }) => make('li', {}, make('span', { title: url }, sizes.length > 1 ? `${name}, ${width} × ${height}` : name), copy(url))))),
      make('li', {}, 'Take and Out are on the page that opened.')),
    ...leftOut.length ? [line(`Not in the folder: ${leftOut.map((name) => LEFT[name] ?? name).join(', ').toLowerCase()}`)] : [],
    ...notices.map((notice) => line(notice)),
  );
  // In a low window the steps would be below the edge of the list.
  by('saved').scrollIntoView({ block: 'nearest' });
}

/** @param {(name: string, ...args: unknown[]) => Promise<unknown>} ask */
export function startStudio(ask) {
  act = ask;
  const list = by('studio');
  list.addEventListener('toggle', ({ newState }) => {
    by('saved').textContent = by('signed').textContent = '';
    if (newState !== 'open') { asked += 1; return; }
    const { right, bottom } = by('tostudio').getBoundingClientRect();
    Object.assign(list.style, { right: `${innerWidth - right}px`, top: `${bottom + 8}px` });
    void opened();
  });
  by('production').addEventListener('input', () => { asked += 1; say(); });
  const typed = () => { if (!by('studioplan').childElementCount) void look(); };
  by('studioname').addEventListener('submit', (event) => { event.preventDefault(); typed(); });
  by('production').addEventListener('blur', typed);
  by('openstudio').addEventListener('click', () => { list.hidePopover(); void act('openstudio'); });
  by('ograf').addEventListener('click', () => exported(by('ograf'), 'ograf', (graphic ?? view.graphics[0]).name));
  by('obs').addEventListener('click', forObs);
  by('pack').addEventListener('click', () => exported(by('pack'), 'pack'));
}

/** @param {object} next what the program shows
 *  @param {object|null} current the graphic that is chosen, for the export of one */
export function drawStudio(next, current) {
  view = next;
  graphic = current;
  if (project !== view.project?.id) { project = view.project?.id; by('production').value = ''; }
  by('openstudio').hidden = !view.inStudio;
  by('openstudio').textContent = view.inStudio ? `Open “${view.inStudio.production}” in Studio` : '';
  const ready = Boolean(view.studio && view.project && view.graphics.length);
  by('tostudio').hidden = !ready;
  by('tostudio').disabled = view.state !== 'idle';
  if ((!ready || by('tostudio').disabled) && by('studio').matches(':popover-open')) by('studio').hidePopover();
}
