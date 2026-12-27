// "Add to Studio": a small list below its button. It says what will be added and where, and then does it.
// NoaCG Studio hears of the graphics only after the press.
import { by, make } from './dom.mjs';

const UP = 'Move up';
let act; // how ui.mjs asks the program for something
let view = null;
let graphic = null;
let asked = 0; // only the answer to the last question is shown
let project = null;
let upright = false; // the shape of the graphic on the picture: each shape has a production of its own

const shaped = (one) => one.height > one.width;

const say = (...lines) => {
  const place = by('studioplan');
  // What stands below it does not jump away under the mouse while the answer is on its way.
  place.style.minHeight = lines[0]?.className === 'now' ? `${place.offsetHeight}px` : '';
  place.replaceChildren(...lines.flat().filter(Boolean));
};
const line = (text, props = {}) => make('p', props, text);
const list = (names) => new Intl.ListFormat('en').format(names);
const mb = (bytes) => Math.round(bytes / (1024 * 1024));
const action = (text, onclick, first = true) => make('button', { type: 'button', class: first ? 'first' : '', onclick }, text);
const LEFT = { folders: 'Folders', pins: 'pins', data: 'shared data', cues: 'device cues' };
const STATE = { update: 'gets this version', keep: 'already there', ask: 'already there', blocked: 'cannot be updated' };

const cueList = (cues, moves, again, layer = () => '') => cues.length > 0 && make('ol', {}, cues.map(({ label, graphic: name }, i) => make('li', { title: layer(name) },
  make('span', {}, label),
  moves && make('button', { type: 'button', class: 'quiet', ariaLabel: `${UP}: ${label}`, title: UP, disabled: i === 0, onclick: async () => { await act('cue', i, i - 1, upright); await again(); } }, '↑'))));
const bothShapes = () => new Set(view.graphics.map(shaped)).size > 1 && line(upright ? 'Only the upright graphics. The wide ones have a production of their own.' : 'Only the wide graphics. The upright ones have a production of their own.', { class: 'dim' });
const cannotBeShown = () => view.cannot.length > 0 && line(`${list(view.cannot.map(({ name }) => `“${name}”`))} cannot be shown and ${view.cannot.length > 1 ? 'are' : 'is'} not added`, { class: 'bad' });
const nearlyFull = (storage) => Boolean(storage) && storage.used + storage.adds > 0.8 * storage.limit;

/** What this computer knows by itself. The order can be changed for a production that is not there yet. */
async function drawBefore() {
  const mine = asked += 1;
  const production = by('production').value.trim();
  if (!production) return say();
  const cues = await act('cues', upright);
  if (mine !== asked) return;
  if (!cues) return say();
  const known = production === (upright ? view.uprightInStudio : view.inStudio)?.production;
  say(
    bothShapes(),
    cueList(cues, !known && cues.length > 1, drawBefore),
    cannotBeShown(),
    !known && line('A name that is not there yet makes a new production.', { class: 'dim' }),
    line('This sends your graphics and the rundown, with its texts, values and notes, to NoaCG Studio.', { class: 'dim' }),
    make('div', { class: 'row' }, action('Add to Studio', () => look(null, known ? null : cues))),
  );
}

/** Whether a plan only says what the person saw already: a new production, these cues, and nothing to think about. */
const isPlain = ({ id, plan, ask, error, leftOut, lost = [], typed = [] }, seen) => Boolean(id && plan?.production.isNew && !ask && !error) && !nearlyFull(plan.storage) && !plan.cuesLeftOut
  && plan.cues.length === seen.length && plan.cues.every(({ label, graphic: name }, i) => label === seen[i].label && name === seen[i].graphic)
  && ![leftOut, lost, typed].some((all) => all.length) && plan.graphics.every((one) => one.action === 'add' && one.askedLayer === undefined);

/** What Studio says to it, before anything there changes. */
function drawPlan({ id, plan, ask, error, reason, leftOut, lost = [], typed = [] }, changed) {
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
    bothShapes(),
    line(production.isNew ? 'A new production' : `In ${production.team ? 'the team’s ' : ''}“${production.name}”${production.published ? ', which is published' : ''}`),
    cueList(cues, moves, look, (name) => `Layer ${graphics.find((one) => one.name === name)?.layer ?? ''}`),
    there.length > 0 && make('ul', {}, there.map((one) => make('li', {}, make('span', {}, one.poolName), make('small', {}, one.edited ? 'edited in Studio' : STATE[one.action])))),
    place && line(`${place} in the rundown`, { class: 'dim' }),
    also.length > 0 && line(`Changes in ${also.map((name) => `“${name}”`).join(', ')} too`),
    lost.map((one) => line(`“${one.graphic}” loses ${list(one.fields)}, and what the cues say in ${one.fields.length > 1 ? 'them' : 'it'} no longer shows`, { class: 'bad' })),
    plan.cuesLeftOut > 0 && line(`${plan.cuesLeftOut === 1 ? 'One cue is' : `${plan.cuesLeftOut} cues are`} not added, because ${plan.cuesLeftOut === 1 ? 'its graphic is' : 'their graphics are'} there already`),
    graphics.filter((one) => one.askedLayer !== undefined).map((one) => line(`“${one.poolName}” stays on layer ${one.layer}`, { class: 'dim' })),
    left.length > 0 && line(`Not added, since the production exists already: ${left.join(', ').toLowerCase()}`),
    nearlyFull(storage) && line(`Storage: ${mb(storage.used)} of ${mb(storage.limit)} MB used, this adds ${storage.adds ? `up to ${Math.max(1, mb(storage.adds))} MB` : 'nothing'}`, { class: 'dim' }),
    typed.length > 0 && line(`What you typed under the picture of ${list(typed.map((name) => `“${name}”`))} does not go along. Its files keep their own words, and you can type yours in Studio`),
    cannotBeShown(),
    only && line('This production is published, so its graphics are not changed from here. They can be added again as new, or stop publishing it in Studio first and then add them here.'),
    stop && line(error, { class: 'bad' }),
    stop && ['published', 'unknown'].includes(reason) && make('div', { class: 'row' }, again, reason === 'unknown' && action('Sign in again', signIn, false)),
    !stop && make('div', { class: 'row' }, ask
      ? [!only && action('Update', () => look('update')), again]
      : graphics.every((one) => one.action === 'keep') ? line('Nothing new to add.') : action('Add to Studio', () => add(id, production.isNew))),
  );
}

/** Asks what would happen, for the name that is there now.
 *  @param {'update'|'add'|null} [repeat] for what is there already
 *  @param {{ label: string, graphic: string }[]|null} [seen] the cues above the button that was pressed: when the
 *    answer says nothing else, they are added at once */
async function look(repeat, seen = null) {
  const mine = asked += 1;
  const production = by('production').value.trim();
  if (!production) return say();
  say(line('Looking at the production…', { class: 'now' }));
  const plan = await act('plan', { graphics: view.graphics.filter((one) => shaped(one) === upright).map(({ name }) => name), production, ...(repeat && { repeat }) });
  if (mine !== asked) return;
  if (!plan) return drawBefore();
  if (seen && isPlain(plan, seen)) return add(plan.id, true);
  drawPlan(plan);
}

/** @param {string} id of the plan that is shown */
async function add(id, isNew) {
  const mine = asked += 1;
  by('production').disabled = true;
  say(line('Adding…', { class: 'now' }));
  const result = await act('addtostudio', id);
  by('production').disabled = false;
  if (mine !== asked) return;
  if (result?.next) return drawPlan(result.next, result.error);
  if (result?.done) return say(line(`Updated: ${list(result.done)}`), line(`Not updated yet: ${list(result.left)}`, { class: 'bad' }), line(result.error, { class: 'dim' }), make('div', { class: 'row' }, action('Finish', () => finish(result.left))));
  if (!result?.ok) return say(line(result?.error ?? 'It was not added.', { class: 'bad' }), action('Try again', () => look(), false));
  say(line(result.message), ...(result.notes ?? []).map((note) => line(note)),
    isNew && line('For OBS: open it in Studio, press “Publish”, then click the playout status and copy its “Browser source” link.', { class: 'dim' }));
}

/** Does the rest of an update that stopped half way. The person saw its plan already, so another look is
 *  only for what that did not say. */
async function finish(left) {
  const mine = asked += 1;
  say(line('Adding…', { class: 'now' }));
  const plan = await act('plan', { graphics: view.graphics.filter((one) => shaped(one) === upright).map(({ name }) => name), production: by('production').value.trim(), repeat: 'update' });
  if (mine !== asked) return;
  if (!plan) return say();
  if (plan.id && !plan.error && !plan.lost?.length && plan.plan.graphics.every((one) => one.action === 'keep' || left.includes(one.poolName))) return add(plan.id, false);
  drawPlan(plan);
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
  if (view.graphics.some((one) => one.version && shaped(one) === upright)) return say(line('Choose one of the versions first.'));
  say(line('One moment…', { class: 'now' }));
  const [account, last] = await Promise.all([act('account'), act('production', upright)]);
  if (mine !== asked) return;
  if (account?.problem) return say(line(account.problem, { class: 'bad' }), action('Try again', opened, false));
  if (!account?.signedIn) return say(line('NoaCG Studio plays these graphics on air, for example through OBS. Sign in to add them to a production.'), make('div', { class: 'row' }, action('Sign in', signIn)));
  by('studioname').hidden = false;
  if (!by('production').value) by('production').value = last ?? `${view.project.name}${upright && view.graphics.some((one) => !shaped(one)) ? ' upright' : ''}`;
  await drawBefore();
}

/** A file is written where the person says. */
const exported = async (button, ...what) => {
  button.disabled = true;
  by('saved').textContent = '';
  const file = await act(...what);
  button.disabled = false;
  if (file) by('saved').textContent = `Saved as ${file}`;
};

/** @param {(name: string, ...args: unknown[]) => Promise<unknown>} ask */
export function startStudio(ask) {
  act = ask;
  const list = by('studio');
  // The name is not there to type in from the first moment, only once it is known who is signed in.
  list.addEventListener('beforetoggle', ({ newState }) => { if (newState === 'open') by('studioname').hidden = true; });
  list.addEventListener('toggle', ({ newState }) => {
    by('saved').textContent = by('signed').textContent = '';
    if (newState !== 'open') { asked += 1; return; }
    const { right, bottom } = by('tostudio').getBoundingClientRect();
    Object.assign(list.style, { right: `${innerWidth - right}px`, top: `${bottom + 8}px` });
    void opened();
  });
  by('production').addEventListener('input', () => { asked += 1; say(); });
  const typed = () => { if (!by('studioplan').childElementCount) void drawBefore(); };
  by('studioname').addEventListener('submit', (event) => { event.preventDefault(); typed(); });
  by('production').addEventListener('blur', typed);
  by('openstudio').addEventListener('click', () => { list.hidePopover(); void act('openstudio', upright); });
  for (const what of ['still', 'ograf']) by(what).addEventListener('click', () => exported(by(what), what, (graphic ?? view.graphics[0]).name));
  by('spx').addEventListener('click', () => exported(by('spx'), 'spx', upright));
  by('pack').addEventListener('click', () => exported(by('pack'), 'pack'));
}

/** @param {object} next what the program shows
 *  @param {object|null} current the graphic that is chosen, for the export of one */
export function drawStudio(next, current) {
  view = next;
  graphic = current;
  const shape = Boolean(graphic && shaped(graphic));
  if (project !== view.project?.id || upright !== shape) { project = view.project?.id; upright = shape; by('production').value = ''; }
  const there = upright ? view.uprightInStudio : view.inStudio;
  by('openstudio').hidden = !there;
  by('openstudio').textContent = there ? `Open “${there.production}” in Studio` : '';
  by('spx').hidden = !view.spx;
  const ready = Boolean(view.studio && view.project && view.graphics.length);
  by('tostudio').hidden = !ready;
  by('tostudio').disabled = view.state !== 'idle';
  if ((!ready || by('tostudio').disabled) && by('studio').matches(':popover-open')) by('studio').hidePopover();
}
