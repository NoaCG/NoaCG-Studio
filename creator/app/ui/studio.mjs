// "Export": a panel below its button, with a place for everything that a graphic or the show can go to. For NoaCG Studio
// it says what will be added and where, and then does it. Studio hears of the graphics only after the press.
import * as picks from './chosen.mjs';
import { by, draft, fresh, make, parts } from './dom.mjs';
import { drawWayOut, kindOf } from './elsewhere.mjs';
import { drawPlaces, openPlace, opens, startPlaces } from './places.mjs';

const UP = 'Move up';
const DOWN = 'Move down';
let act; // how ui.mjs asks the program for something
let view = null;
let graphic = null;
let asked = 0; // only the answer to the last question is shown
let project = null;
let without = null; // what the person chose to go on without
let here = false; // whether the equipment cues go along though another production has them
let upright = false; // the shape that goes: each shape has a rundown of its own
let tall = null; // the shape that the person pressed, where both are among the chosen ones
let picking = false; // whether the list of graphics to choose from is open
let turned = false; // whether the shape changed while "My graphics" was chosen, which takes both
let had = false; // whether some were chosen when the panel opened
let went = null; // what was chosen when the panel was drawn last
/** Where the person wants the graphics: { kind: 'last' | 'new' | 'another' | 'library', id?, name? }. The list and the
 *  plan below it speak about this one, and are thrown away with it. */
let where = null;
let last = null; // where the graphics of this shape went last
let listing = 0; // only the last list of rundowns is shown
let asking = false; // whether Studio was asked since the panel opened
let rolled = 0; // how far the list of cues was moved. It is drawn again after each press in it

const shaped = (one) => one.height > one.width;
/** Those that Studio can take. One that was made elsewhere stays here. */
const ours = () => view.graphics.filter((one) => !one.elsewhere);
/** Those of them that the person chose, or all. */
const meant = () => (picks.choice() ? ours().filter(({ name }) => picks.isChosen(name)) : ours());
/** The places where the shapes go apart. */
const BY_SHAPE = ['studio', 'spx'];
/** What goes to a place now. */
const going = (place) => (BY_SHAPE.includes(place) && !(place === 'studio' && where?.kind === 'library') ? meant().filter((one) => shaped(one) === upright) : meant());
const namesOf = (those) => those.map(({ name }) => name);
/** Whether some that could go stay here. */
const isPart = (place) => { const all = going(place).length; return all < (BY_SHAPE.includes(place) && where?.kind !== 'library' ? ours().filter((one) => shaped(one) === upright) : ours()).length; };
const NONE = 'Choose a graphic';

const say = (...lines) => {
  const place = by('studioplan');
  // What stands below it does not jump away under the mouse while the answer is on its way.
  place.style.minHeight = lines[0]?.className === 'now' ? `${place.offsetHeight}px` : '';
  rolled = place.querySelector('ol')?.scrollTop ?? rolled;
  place.replaceChildren(...parts(lines).filter(Boolean));
  const cues = place.querySelector('ol');
  if (cues) cues.scrollTop = rolled;
};
const line = (text, props = {}) => make('p', props, text);
const list = (names) => new Intl.ListFormat('en').format(names);
const mb = (bytes) => Math.round(bytes / (1024 * 1024));
const action = (text, onclick, first = true) => make('button', { type: 'button', class: first ? 'first' : '', onclick }, text);
const LEFT = { folders: 'Folders', pins: 'pins', data: 'shared data', cues: 'device cues' };
const STATE = { update: 'gets this version', keep: 'already there', ask: 'already there', blocked: 'cannot be updated' };
const WHY = { missing: 'Not made yet', broken: 'Cannot be shown', fault: 'Needs attention' };
const named = (names) => list(names.map((name) => `“${name}”`));
const row = (...buttons) => make('div', { class: 'row' }, ...buttons);

/** Goes on in the chat with a message that the person can still change. */
const write = (text) => {
  by('studio').hidePopover();
  draft(text);
};
const send = (text) => { by('studio').hidePopover(); void act('send', text); };

/** A long message is folded to its beginning, and opens. It is never cut. */
const whole = (what, value) => {
  const said = `${what}${value}`;
  if (said.length <= 90) return make('small', {}, said);
  return make('details', {}, make('summary', {}, `${[...said].slice(0, 60).join('')}…`), make('small', {}, said));
};

/** What a cue that is no graphic's will send, or what is still to choose for it. */
const equipment = ({ needs, note, to, take, out, file }) => [
  note && make('small', {}, note),
  needs === 'file' ? make('small', { class: 'locked' }, `Choose the file in Playout: ${file}`) : make('small', { class: 'locked' }, 'Locked until you test it in Playout'),
  to && whole('To: ', to), take && whole(out ? 'On Take: ' : 'Sends: ', take), out && whole('On Out: ', out),
];

/** What was held back, before anything else: nothing is added until the person chose. */
function drawHeld({ list: those, key, goes, repair, make: rest, torn = [], later }, changed) {
  say(
    changed && line(changed, { class: 'bad' }),
    line(those.length > 1 ? 'These are not ready:' : 'One is not ready:'),
    make('ul', {}, those.map(({ title, why }) => make('li', {}, make('span', { title }, title), make('small', {}, WHY[why])))),
    goes && torn.map(({ name, without: gone }) => line(`The folder “${name}” would be without ${named(gone)}`, { class: 'bad' })),
    goes && later && line(`Added later, ${those.length > 1 ? 'they come' : 'it comes'} last in the rundown, without folder, pins and shared values.`, { class: 'dim' }),
    row(
      view.agent && (repair ? action('Repair', () => write(repair)) : action('Make the rest', () => send(rest))),
      goes && action(`Add without ${those.length > 1 ? 'them' : 'it'}`, () => { without = key; void drawBefore(); }, false),
    ),
  );
}

/** The answer to an adding was lost. Until it is known, this project adds nothing else. */
function drawUnconfirmed({ production, library, asks, error }) {
  by('account').hidden = by('studiowhere').hidden = true;
  const settled = async (...what) => {
    const mine = asked += 1;
    say(line('One moment…', { class: 'now' }));
    const result = await act(...what);
    if (result?.ok) used('studio');
    if (mine !== asked) return;
    if (!result) return say();
    if (result.none) return opened();
    forget();
    drawResult(result, false);
  };
  say(
    line(`NoaCG has not confirmed the last adding, to ${library ? 'your graphics' : `“${production}”`}.`, { class: 'bad' }),
    error && line(error, { class: 'dim' }),
    asks && line('Creator cannot find out. Look in NoaCG whether the graphics are there.'),
    asks ? row(action('Open NoaCG', () => act('lookinstudio')), action('It is there', () => settled('looked', true), false), action('It is not there', () => settled('looked', false), false), error && action('Check again', () => settled('settle'), false), error && action('Sign in again', signIn, false))
      : row(action('Check again', () => settled('settle')), error && action('Sign in again', signIn, false)),
  );
}

/** What an agent left in the middle can be added, but nobody may take it for finished. */
const drawShort = (short = []) => short.map(({ title, why }) => line(`“${title}” is not finished. ${why}`, { class: 'bad' }));

const PART = { pins: 'the pinned cues', data: 'the shared values', order: 'the order' };
/** What a production that is there has of the running order, and what it does not get from here. */
function drawAgainst(against, ask) {
  const word = ({ what, label }) => (what === 'cue' ? `“${label}”` : what === 'folder' ? `the folder “${label}”` : PART[what]);
  const words = (state) => against.filter((one) => one.state === state && !(ask && one.what === 'cue' && !one.kind)).map(word);
  const [before, changed, fresh] = ['before', 'changed', 'new'].map(words);
  const gone = against.filter(({ state }) => state === 'gone');
  const more = gone.length > 1 || ['pins', 'data'].includes(gone[0]?.what);
  return [
    before.length > 0 && line(`Added before: ${list(before)}`, { class: 'dim' }),
    changed.length > 0 && line(`Changed since, change it in Playout: ${list(changed)}`),
    gone.length > 0 && line(`Added before, but not in the running order any more: ${list(gone.map((one) => (one.what === 'pins' ? 'the pins' : word(one))))}. Remove ${more ? 'them' : 'it'} in Playout if ${more ? 'they are' : 'it is'} still there`),
    fresh.length > 0 && line(`New, not added: ${list(fresh)}`),
    fresh.length > 0 && row(action('Make a new rundown with the whole show', () => {
      by('production').value = '';
      // The shape stays: this is about the rundown that was looked at.
      tall = upright;
      if (picks.choice()) picks.choose(null);
      choose('new');
      here = true;
      say(line('The cues that are in Playout already come along again.', { class: 'dim' }));
      by('production').focus();
    }, false)),
  ];
}

const fromElsewhere = () => view.graphics.filter((one) => one.elsewhere && (!picks.choice() || picks.isChosen(one.name)));
const madeElsewhere = (what = 'Not added') => {
  const those = fromElsewhere().map(({ title }) => title);
  return those.length > 0 && line(`${what}, because ${those.length > 1 ? 'they were' : 'it was'} made elsewhere: ${named(those)}`, { class: 'dim' });
};
/** The same for Playout, with what the person can do instead. */
const notForPlayout = () => {
  const those = fromElsewhere();
  if (!those.length) return [];
  const [more, saves] = [those.length > 1, graphic?.elsewhere && those.includes(graphic)];
  return [madeElsewhere(), line('NoaCG Playout takes graphics made with NoaCG.', { class: 'dim' }), row(
    view.agent && action(more ? 'Make them anew' : 'Make it anew', () => {
      by('studio').hidePopover();
      const names = list(those.map(({ name, title }) => `“${title}” (folder ${JSON.stringify(name)})`));
      draft(more ? `Make a new NoaCG graphic for each of ${names}, with the same look, movement and fields. Leave the old ones as they are.` : `Make a new NoaCG graphic with the same look, movement and fields as ${names}. Leave the old one as it is.`);
    }, false),
    saves && action('Save the file', () => openPlace('asitcame'), false),
  )];
};
const nearlyFull = (storage) => Boolean(storage) && storage.used + storage.adds > 0.8 * storage.limit;

/** The cues, and what the person has to know about them.
 *  @param {object} show @param {boolean} [moves] whether they can be moved
 *  @param {() => unknown} [again] draws the list anew after something in it was pressed
 *  @param {(graphic: string) => string} [layer] */
function drawShow({ rows, torn = [], idle = [], waits = [], equipment: gear }, moves, again, layer = () => '') {
  const move = (label, words, sign, at, by_, last) => make('button', { type: 'button', class: 'quiet', ariaLabel: `${words}: ${label}`, title: words, disabled: at === last, onclick: async () => { await act('cue', at, by_); await again(); } }, sign);
  return [
    rows.length > 0 && make('ol', {}, rows.map((one, i) => make('li', { class: one.needs ? 'gear' : '', title: one.graphic ? layer(one.graphic) : '' },
      make('span', {}, one.label, one.folder && make('small', {}, ` in “${one.folder}”`), one.needs && equipment(one)),
      moves && rows.length > 1 && [move(one.label, UP, '↑', i, -1, 0), move(one.label, DOWN, '↓', i, 1, rows.length - 1)]))),
    torn.map(({ name, without: parts }) => line(`The folder “${name}” is without ${named(parts)}`, { class: 'bad' })),
    waits.map((one) => line(`${named(one.graphics)} can go on air after you settled ${named(one.for)}, since “${one.folder}” is taken all together`)),
    gear && !gear.goes && line(gear.where ? `The equipment cues are in “${gear.where}”` : 'The equipment cues are not in Playout yet', { class: 'dim' }),
    gear?.offer && row(action('Add them here too', () => { here = true; void again(); }, false)),
    idle.length > 0 && line(`${named(idle)} ${idle.length > 1 ? 'are' : 'is'} not added, because no graphic follows ${idle.length > 1 ? 'them' : 'it'}`, { class: 'dim' }),
  ];
}

/** Which graphics stay on air when the next one is taken. Pressed ones do. */
const drawStays = (stays, again) => (stays.length > 0 ? [
  make('div', { class: 'stays', role: 'group', ariaLabel: STAYS_UP }, line(STAYS_UP), stays.map(({ title, says, on, behind }) => make('button', { type: 'button', ariaPressed: String(on), ...(behind && { disabled: true, title: 'It stays behind the others. To change that, ask in the chat' }), onclick: async () => { await act('stays', title, !on); await again(); } }, says))),
  stays.filter((one) => one.with).map((one) => line(`“${one.says}” stays up until you take it off, because it goes up together with ${named(one.with)}`, { class: 'dim' })),
] : []);
const STAYS_UP = 'Stays up until you take it off';

/** What this computer knows by itself, before anything goes to NoaCG Studio. */
async function drawBefore() {
  const mine = asked += 1;
  const asks = question();
  if (!asks) return say();
  // The person's own graphics take both shapes.
  if (!asks.graphics.length) return say(notForPlayout(), row(Object.assign(action(NONE), { disabled: true })));
  const told = await act('before', asks);
  if (mine !== asked) return;
  if (!told) return say();
  if (!told.show) return drawPlan(told);
  const known = asks.where.kind !== 'new';
  const { show, key, short, stays = [], without: gone = [], part } = told;
  // The name can be typed on while the list stands: the key is of what is read here, and the name goes as it is at the press.
  const add = action(counting('Add # to Playout', asks.graphics.length - gone.length), () => look(undefined, undefined, known ? undefined : key));
  add.classList.toggle('named', !known);
  say(
    drawShort(short),
    gone.length > 0 && line(`Without ${named(gone)}`, { class: 'bad' }),
    notForPlayout(),
    // To one that is there go only graphics and their cues. How it differs is known after the press.
    known ? drawShow({ rows: show.rows.filter((one) => one.graphic) }) : drawShow(show, true, drawBefore),
    drawStays(stays, drawBefore),
    !known && isPart('studio') && line(`Graphics that you add later come last in the rundown${part ? ', and folders, pins and shared values go along only now' : ''}.`, { class: 'dim' }),
    line('This sends your graphics and the rundown, with its texts, values and notes, to NoaCG Playout.', { class: 'dim' }),
    row(add),
  );
}

const day = (at) => new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
/** What goes to the person's own graphics. Nobody has to be asked before the press: this is all of it. */
function drawLibrary({ id, library, typed = [], short, without: gone = [] }, changed) {
  const more = library.filter(({ goes }) => goes).length > 1;
  say(
    changed && line(changed, { class: 'bad' }),
    drawShort(short),
    gone.length > 0 && line(`Without ${named(gone)}`, { class: 'bad' }),
    notForPlayout(),
    make('ul', {}, library.map(({ name, title, state, at, goes }) => make('li', { class: goes ? '' : 'dim' }, make('span', { title }, title), state === 'there' && make('small', {}, `Added on ${day(at)}`),
      !goes && action('Add again', () => look('add', undefined, undefined, [name]), false)))),
    library.filter(({ state }) => state === 'changed').map(({ title, before }) => line(`“${title}” comes as a new one. The older ${before === title ? 'version' : `“${before}”`} stays there too`)),
    typed.length > 0 && drawTyped(typed),
    id && line(`This sends ${more ? 'these graphics' : 'this graphic'} to NoaCG Studio. The rundown, with its texts, values and notes, stays on this computer.`, { class: 'dim' }),
    !id && line('Nothing new to add.'),
    row(id && action(counting('Add # to my graphics', library.filter(({ goes }) => goes).length), () => add(id, false))),
  );
}
const drawTyped = (typed) => line(`What you typed in the fields of ${named(typed)} does not go along. Its files keep their own words, and you can type yours in NoaCG`);

/** The name of a new rundown is taken. */
function drawThere({ id, name, team, published }) {
  say(
    line(`A rundown called “${name}” is there already${team ? ', in a team' : ''}${published ? ', and it is published' : ''}.`),
    row(action('Use that one', () => { choose('another', { id, name }, false); void look(); })),
  );
}
function drawSeveral({ name, rundowns }) {
  if (!rundowns.length) return say(line(`Several rundowns are called “${name}”. Rename one of them in NoaCG Playout.`));
  choose('another');
  by('rundowns').hidden = false;
  listing += 1;
  drawRundowns({ rundowns, more: false });
  say(line(`Several rundowns are called “${name}”. Choose one.`));
}

/** Whether an answer has nothing in it that the person did not read before the press. */
const isPlain = ({ id, plan, ask, error, asSeen, leftOut, lost = [], typed = [], follow = [], renamed = [], still = [] }) => Boolean(asSeen && id && plan.production.isNew && !ask && !error) && !nearlyFull(plan.storage) && !plan.cuesLeftOut
  && ![leftOut, lost, typed, follow, renamed, still].some((all) => all.length) && plan.graphics.every((one) => one.action === 'add' && one.askedLayer === undefined);

/** A button says how many it takes, when it is more than one. */
const counting = (words, count) => words.replace(' #', count > 1 ? ` ${count}` : '');
const counted = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

/** What Studio says to it, before anything there changes. */
function drawPlan(told, changed = told.changed) {
  const { id, plan, ask, error, reason, repair, leftOut, held, unconfirmed, there: taken, several, library, show, renamed = [], without: gone = [], lost = [], typed = [], follow = [], still = [], short, meant = [] } = told;
  if (unconfirmed) return drawUnconfirmed(unconfirmed);
  if (taken) return drawThere(taken);
  if (several) return drawSeveral(several);
  if (library) return drawLibrary(told, changed);
  if (held) return drawHeld(held, changed);
  const mend = repair && view.agent && row(action('Ask for the repair', () => write(repair)));
  if (!plan) return say(changed && line(changed, { class: 'bad' }), line(error || 'NoaCG did not answer.', { class: 'bad' }), mend);
  const { production, graphics, storage } = plan;
  const { against, known } = show ?? {};
  const place = plan.position?.beside ? `${plan.position.place === 'first' ? 'Before' : 'After'} “${plan.position.beside}”` : null;
  // The order can be changed while everything is new. What is in a production is moved there.
  const moves = production.isNew && !error;
  const there = graphics.filter((one) => one.action !== 'add');
  const also = [...new Set(graphics.flatMap((one) => one.alsoIn ?? []))];
  const left = against ? [] : leftOut.map((name) => LEFT[name] ?? name);
  const stop = !ask && error;
  // What is there can be updated only while nothing plays it. Then the same can still be added as new.
  const only = ask && production.published && graphics.some((one) => one.action === 'ask' && !one.same);
  const again = action('Add again', () => look('add'), false);
  say(
    changed && line(changed, { class: 'bad' }),
    drawShort(short),
    gone.length > 0 && line(`Without ${named(gone)}`, { class: 'bad' }),
    notForPlayout(),
    line(production.isNew ? 'A new rundown' : `In ${production.team ? 'the team’s ' : ''}“${production.name}”${production.published ? ', which is published' : ''}`),
    renamed.map(({ title, before }) => line(`“${title}” was added before as “${before}”. It would come as a new one`)),
    drawShow(show ?? { rows: plan.cues }, moves, look, (name) => `Layer ${graphics.find((one) => one.name === name)?.layer ?? ''}`),
    there.length > 0 && make('ul', {}, there.map((one) => make('li', {}, make('span', {}, one.poolName), make('small', {}, one.edited ? 'edited in Studio' : STATE[one.action])))),
    told.again && graphics.length > 0 && line(`This adds ${counted(graphics.length, 'graphic')}${plan.cues?.length ? ` and ${counted(plan.cues.length, 'cue')}` : ''} as new. What is in the rundown already stays there as it is`),
    place && line(`${place} in the rundown`, { class: 'dim' }),
    also.length > 0 && line(`Changes in ${also.map((name) => `“${name}”`).join(', ')} too`),
    lost.map((one) => line(`“${one.graphic}” loses ${list(one.fields)}, and what the cues say in ${one.fields.length > 1 ? 'them' : 'it'} no longer shows`, { class: 'bad' })),
    meant.map(({ text }) => line(text, { class: 'bad' })),
    plan.cuesLeftOut > 0 && !known && line(`${plan.cuesLeftOut === 1 ? 'One cue is' : `${plan.cuesLeftOut} cues are`} not added, because ${plan.cuesLeftOut === 1 ? 'its graphic is' : 'their graphics are'} there already`),
    graphics.filter((one) => one.askedLayer !== undefined).map((one) => line(`“${one.poolName}” stays on layer ${one.layer}`, { class: 'dim' })),
    left.length > 0 && line(`Not added, since the rundown is there already: ${left.join(', ').toLowerCase()}`),
    against && drawAgainst(against, ask),
    nearlyFull(storage) && line(`Storage: ${mb(storage.used)} of ${mb(storage.limit)} MB used, this adds ${storage.adds ? `up to ${Math.max(1, mb(storage.adds))} MB` : 'nothing'}`, { class: 'dim' }),
    typed.length > 0 && drawTyped(typed),
    follow.length > 0 && line(`What you typed under the picture of ${named(follow)} does not show where it follows shared data. Change that data in Playout`),
    still.slice(0, 3).map(({ label, text }) => line(`The cue “${label}” still says “${text}”, which was replaced in its graphic`, { class: 'bad' })),
    still.length > 3 && line(`${still.length - 3} more cues still say old texts`, { class: 'bad' }),
    only && line('This rundown is published, so its graphics are not changed from here. They can be added again as new, or stop publishing it in Playout first and then add them here.'),
    stop && line(error, { class: 'bad' }),
    stop && mend,
    stop && ['published', 'unknown'].includes(reason) && row(again, reason === 'unknown' && action('Sign in again', signIn, false)),
    !stop && row(ask
      ? [!only && action('Update', () => look('update')), again]
      : graphics.every((one) => one.action === 'keep') ? line('Nothing new to add.') : action(counting('Add # to Playout', graphics.filter((one) => one.action === 'add').length), () => add(id, production.isNew))),
  );
}

/** What the program is asked, or null while the person has not said where. */
const question = (repeat, only) => {
  const { kind, id, name } = where ?? {};
  const target = kind === 'new' ? { kind, name: by('production').value.trim() } : kind === 'library' ? { kind } : id ? { kind: 'there', id } : { kind: 'old', name };
  if (!kind || (kind === 'new' && !target.name) || (kind === 'another' && !id)) return null;
  return { graphics: only ?? namesOf(going('studio')), where: target, ...(repeat && { repeat }), ...(without && { without }), ...(here && { here }) };
};

/** Asks what would happen there.
 *  @param {'update' | 'add'} [repeat] for what is there already
 *  @param {string} [changed] why the person looks again
 *  @param {string} [seen] the `key` of what stood above the button. When the answer says nothing else, it is added at once
 *  @param {string[]} [only] these graphics and no others */
async function look(repeat, changed, seen, only) {
  const mine = asked += 1;
  const asks = question(repeat, only);
  if (!asks) return say();
  say(line(asks.where.kind === 'library' ? 'One moment…' : 'Looking at the rundown…', { class: 'now' }));
  const plan = await act('plan', { ...asks, ...(seen && { seen }) });
  if (mine !== asked) return;
  if (!plan) return drawBefore();
  if (isPlain(plan)) return add(plan.id, true);
  drawPlan({ ...plan, again: repeat === 'add' }, changed ?? (plan.asSeen === false ? 'Something changed since you looked. Look again:' : undefined));
}

/** @param {string} id of the plan that is shown */
async function add(id, isNew) {
  const mine = asked += 1;
  const other = [by('studiowhere'), by('whichones'), ...by('account').querySelectorAll('button')];
  for (const one of other) one.disabled = true;
  say(line('Adding…', { class: 'now' }));
  const result = await act('addtostudio', id);
  for (const one of other) one.disabled = false;
  if (result?.ok) used('studio');
  if (mine !== asked) return;
  if (result?.again) return look(undefined, result.error);
  drawResult(result, isNew);
}

function drawResult(result, isNew) {
  if (typeof result?.unconfirmed === 'object') return drawUnconfirmed(result.unconfirmed);
  if (result?.done) return say(line(`Updated: ${list(result.done)}`), (result.notes ?? []).map((note) => line(note)), line(`Not updated yet: ${list(result.left)}`, { class: 'bad' }), line(result.error, { class: 'dim' }), make('div', { class: 'row' }, action('Finish', () => finish(result.left))));
  if (!result?.ok) return say(line(result?.error ?? 'It was not added.', { class: 'bad' }), action('Try again', () => (where ? look() : opened()), false));
  say(line(result.message), ...(result.notes ?? []).map((note) => line(note)),
    result.leftToDo?.length > 0 && line('Left to do in Playout:'),
    result.leftToDo?.length > 0 && make('ul', { class: 'todo' }, result.leftToDo.map((one) => make('li', {}, one))),
    isNew && line('For OBS: open it in Playout and press “Publish”. The link for OBS and the steps stand there.', { class: 'dim' }));
}

/** Does the rest of an update that stopped half way. The person saw its plan already, so another look is
 *  only for what that did not say. */
async function finish(left) {
  if (!where) return opened();
  const mine = asked += 1;
  say(line('Adding…', { class: 'now' }));
  const plan = await act('plan', question('update'));
  if (mine !== asked) return;
  if (!plan) return say();
  if (plan.id && !plan.error && !plan.lost?.length && !plan.meant && !plan.renamed && plan.plan.graphics.every((one) => one.action === 'keep' || left.includes(one.poolName))) return add(plan.id, false);
  drawPlan(plan);
}

/** @param {boolean} [change] to another account, while one is signed in */
async function signIn(change = false) {
  const mine = asked += 1;
  by('signed').textContent = '';
  forget();
  say(line('Go on in your browser…', { class: 'now' }), change === true && line('To use another account, sign out of NoaCG in your browser first.'), make('div', { class: 'row' }, action('Open the page again', () => act('signinpage'), false)));
  const result = await act('signinstudio', change === true);
  if (mine !== asked) return;
  by('signed').textContent = result?.signedIn ? '' : 'The sign-in was not finished.';
  await opened();
}

async function signOut() {
  const mine = asked += 1;
  forget();
  say(line('One moment…', { class: 'now' }));
  const result = await act('signoutstudio');
  if (mine !== asked) return;
  by('signed').textContent = !result ? '' : !result.ok ? 'You could not be signed out.' : result.confirmed ? 'Signed out' : 'Signed out here. NoaCG did not confirm it, so look there in Settings, Account, Agent access.';
  await opened();
}

async function opened() {
  const mine = asked += 1;
  forget();
  if (!ours().length) return say(notForPlayout());
  say(line('One moment…', { class: 'now' }));
  const [account, went] = [act('account'), await act('wentlast', upright)];
  if (mine !== asked) return;
  // What waits is known on this computer, and it comes before everything else.
  if (went?.unconfirmed) return drawUnconfirmed(went.unconfirmed);
  const who = await account;
  if (mine !== asked) return;
  // Where they went last is said only for the account that they went to.
  await drawWhere(who, (await act('wentlast', upright))?.last ?? null, mine);
}

/** What a person chose, the list and the plan do not outlive the project, the shape or the account. */
function forget() {
  [where, last, without, here, turned] = [null, null, null, false, false];
  listing += 1;
  by('account').hidden = by('studiowhere').hidden = by('studioname').hidden = by('rundowns').hidden = true;
  by('rundowns').replaceChildren();
}

async function drawWhere(account, went, mine) {
  if (mine !== asked) return;
  if (account?.problem) return say(line(account.problem, { class: 'bad' }), action('Try again', opened, false));
  if (!account?.signedIn) return say(line('NoaCG Playout plays these graphics on air, for example through OBS or CasparCG. Sign in to NoaCG to add them.'), make('div', { class: 'row' }, action('Sign in', signIn)));
  const whose = by('account');
  whose.hidden = false;
  whose.querySelector('span').textContent = account.address ? `Signed in as ${account.address}` : 'Signed in';
  whose.querySelector('span').title = account.address ?? '';
  for (const button of whose.querySelectorAll('button')) button.disabled = Boolean(account.waits);
  whose.querySelector('small').textContent = account.waits ? `NoaCG has not confirmed an adding from “${account.waits}” yet` : '';
  last = went;
  by('studiowhere').hidden = false;
  by('wentlast').hidden = !last;
  by('wentlast').querySelector('span').textContent = last?.seen ?? '';
  by('wentlast').title = last?.seen ?? '';
  if (!by('production').value) by('production').value = `${view.project.name}${upright && ours().some((one) => !shaped(one)) ? ' upright' : ''}`;
  choose(last ? 'last' : 'new');
}

/** @param {'last' | 'new' | 'another' | 'library'} kind @param {{ id: string, name: string }} [one] the one from the list
 *  @param {boolean} [draws] whether what is known about it here is shown */
function choose(kind, one, draws = true) {
  where = kind === 'last' ? { kind, id: last.id, name: last.name } : { kind, ...one };
  [without, here] = [null, false];
  for (const input of by('studiowhere').querySelectorAll('input[type=radio]')) input.checked = input.value === kind;
  by('studioname').hidden = kind !== 'new';
  by('picked').textContent = one?.name ?? 'Another rundown…';
  by('picked').title = one?.name ?? '';
  by('rundowns').hidden = true;
  drawWhich();
  asked += 1;
  say();
  rolled = 0;
  if (kind === 'new' && by('studiowhere').contains(document.activeElement)) by('production').select();
  if (draws) void drawBefore();
}

/** Asks for the person's rundowns. This is about the account: nothing of the project goes with it. */
async function fetchRundowns() {
  const mine = listing += 1;
  by('rundowns').hidden = false;
  by('rundowns').replaceChildren(line('One moment…'));
  const told = await act('rundowns', upright);
  if (mine !== listing) return;
  drawRundowns(told ?? { problem: 'NoaCG did not answer.' });
}
function drawRundowns({ rundowns, more, problem }) {
  if (problem) return by('rundowns').replaceChildren(line(problem), row(action('Try again', fetchRundowns, false), action('Sign in again', signIn, false)));
  by('rundowns').replaceChildren(
    ...rundowns.map(({ id, name, team, updatedAt, published, taken }) => make('button', { type: 'button', class: 'quiet', disabled: Boolean(taken), title: name, onclick: () => choose('another', { id, name }) },
      make('span', {}, name), make('small', {}, [taken && `Has the ${upright ? 'wide' : 'upright'} graphics`, team, updatedAt && day(updatedAt), published && 'published'].filter(Boolean).join(', ')))),
    ...(rundowns.length ? [] : [line('No rundowns yet.')]),
    ...(more ? [line('These are the newest ones. For another one, type its name under “New rundown”.')] : []),
  );
}

/** The next time the panel opens where something went last. */
const used = (place) => { if (view.place !== place) void act('place', place); };

const savedAs = (file) => [line(`Saved as ${file}`), row(action('Show in folder', () => act('showsaved', file), false))];
/** What the person reads below the button of a file. */
const tell = (...lines) => by('saved').replaceChildren(...parts(lines));
/** What the person has to read of a file, until its place was open: `draw` writes it there, and `short` stands beside the
 *  button of the list. */
let unread = null;

/** A file is written where the person says.
 *  @param {string} place */
const exported = async (place, ...what) => {
  by(place).disabled = by('whichones').disabled = true;
  tell();
  unread = null;
  const of = view.project?.id;
  const told = await act(...what);
  by(place).disabled = by('whichones').disabled = false;
  drawButtons();
  if (view.project?.id !== of) return;
  if (told?.held) {
    unread = { place, of, held: told.held, what, draw: drawFaulty, short: `${FILES[place]} is not saved: a graphic needs attention` };
    if (opens() === place) drawFaulty(); else drawProgress();
    return;
  }
  // The window says why, and nothing is on its way any more.
  if (!told) return void tell();
  const saved = told.saved ?? told;
  const draw = () => tell(...(told.stopped ? ['Stopped. No file was written.'] : savedAs(saved)), told.live && line(`${named(told.live)} ${told.live.length > 1 ? 'play' : 'plays'} only in live programs. DaVinci Resolve would show nothing.`), told.unsaid && line(`What you typed below ${named(told.unsaid)} is not in the file, because Creator cannot write it there. Ask the agent to put it in.`));
  if (told.unsaid) unread = { place, of, draw, short: `${FILES[place]} is without what you typed` };
  if (opens() === place) draw(); else drawProgress();
  if (typeof saved === 'string' && LAST.includes(place)) used(place);
};
/** The places that the panel opens at again. The others are about one graphic, and seldom the next thing too. */
const LAST = ['spx', 'casparcg', 'ograf', 'pack'];

/** Some have a fault, and nothing was written: the person says what becomes of them. */
function drawFaulty() {
  const { place, held: { list: those, others, key, repair: asks, unreadable }, what } = unread;
  const them = those.length > 1 ? 'them' : 'it';
  // The names stand second or third in what was asked.
  const without = what.map((one) => (Array.isArray(one) ? one.filter((name) => !those.some((faulty) => faulty.name === name)) : one));
  tell(
    line(`Not saved. ${those.length > 1 ? 'These need' : 'This one needs'} attention:`, { class: 'bad' }),
    make('ul', {}, those.map(({ title }) => make('li', {}, title))),
    unreadable?.length > 0 && line(`In ${named(unreadable)} the list of fields cannot be read, and a file would be without them.`),
    row(
      view.agent && action('Repair', () => write(asks)),
      others > 0 && action(`Save without ${them}`, () => exported(place, ...without.slice(0, 3)), false),
      key && action('Save anyway', () => exported(place, ...what.slice(0, 3), key), false),
    ),
  );
}

/** What the file does not hold, or what is to be known of it. Nothing is said where nothing is missing. */
async function drawBehind(place) {
  const says = by(`${place}behind`);
  const names = namesOf(going(place));
  const mine = `${place} ${names}`;
  says.dataset.of = mine;
  const [left = [], about] = names.length ? await Promise.all([act('behind', place === 'spx' ? upright : null, names), place === 'pack' ? act('aboutbackup', names) : null]) : [];
  if (says.dataset.of !== mine) return;
  const cannot = place === 'pack' && !picks.choice() ? view.cannot.map(({ name }) => name) : [];
  says.replaceChildren(...parts([
    left?.length > 0 && line(`Not in this file: ${list(left)}.`),
    about?.broken && line('The cues are not in it, because their order in rundown.json needs a repair first.', { class: 'bad' }),
    about?.faulty.length > 0 && line(`${named(about.faulty)} ${about.faulty.length > 1 ? 'need' : 'needs'} attention, and ${about.faulty.length > 1 ? 'go' : 'goes'} in as ${about.faulty.length > 1 ? 'they are' : 'it is'}. NoaCG Playout may refuse the file until ${about.faulty.length > 1 ? 'they are' : 'it is'} repaired.`),
    cannot.length > 0 && line(`Not in this file, because it cannot be shown: ${named(cannot)}.`, { class: 'bad' }),
    about?.numbered.length > 0 && line(`A name that is there twice gets a number: ${named(about.numbered)}.`),
    madeElsewhere('Not in this file'),
  ]));
}

// ── Which graphics ──

/** "All", only the one on the picture, or some: the same choice as in the row above the picture. */
function drawWhich() {
  const place = opens();
  const host = by('whichones');
  const all = ours();
  const chosen = meant();
  const mixed = BY_SHAPE.includes(place) && new Set(chosen.map(shaped)).size > 1;
  const byShape = mixed && !(place === 'studio' && where?.kind === 'library');
  const takes = by('studio').matches(':popover-open') && [...BY_SHAPE, 'casparcg', 'ograf', 'pack'].includes(place);
  const shows = takes && all.length > 1;
  const own = graphic && !graphic.elsewhere ? graphic : null;
  const only = Boolean(own) && !picking && picks.howMany() === 1 && picks.isChosen(own.name);
  if (!fresh('whichones', shows, takes, place, all.map(({ name, title, thumbnail }) => [name, title, thumbnail]), picks.choice(), picks.hidden(), picking, own?.name, byShape, upright)) return;
  const { activeElement } = document;
  const held = host.contains(activeElement) ? activeElement.id : null;
  const rolledTo = host.querySelector('ul')?.scrollTop ?? 0;
  const press = (id, text, on, onclick) => make('button', { type: 'button', id, ariaPressed: String(on), title: text, onclick }, text);
  const some = Boolean(picks.choice()) && !only;
  const gone = takes ? picks.hidden() : [];
  const away = gone.length > 0 && line(`Chosen, but cannot be shown now, so ${gone.length > 1 ? 'they do' : 'it does'} not go: ${named(gone)}`, { class: 'bad' });
  host.replaceChildren(...parts(!shows ? [away] : [
    away,
    make('div', { class: 'seg', role: 'group', ariaLabel: 'Which graphics' },
      press('goall', all.length === 2 ? 'Both' : `All ${all.length}`, !picks.choice(), () => { picking = false; picks.choose(null); }),
      own && press('goonly', `Only “${own.title}”`, only, () => { picking = false; picks.choose([own.name]); }),
      press('gosome', some ? `${chosen.length} chosen` : 'Choose…', some, () => { picking = true; picks.choose(picks.howMany() ? picks.choice() : namesOf(all)); })),
    some && make('div', { class: 'pick' },
      make('div', { class: 'row' }, make('span', {}, `${chosen.length} of ${all.length}`), make('span', { class: 'space' }),
        make('button', { type: 'button', id: 'goevery', onclick: () => picks.choose(namesOf(all)) }, 'Select all'), make('button', { type: 'button', id: 'gonone', onclick: () => { picking = true; picks.choose([]); } }, 'Clear')),
      make('ul', {}, all.map(({ name, title, version, thumbnail }) => make('li', {}, make('label', { title }, make('input', { type: 'checkbox', id: `go-${name}`, checked: picks.isChosen(name), onchange: () => { picking = true; picks.toggle(name, true); } }), thumbnail ? make('img', { src: thumbnail, alt: '' }) : make('i'), make('span', {}, version ? `${title}, ${version.number ? `version ${version.number}` : 'original'}` : title))))),
      line(`${picks.HOLD}-click on the pictures above the canvas does the same.`)),
    byShape && line('Wide and upright graphics go separately.'),
    byShape && make('div', { class: 'seg', role: 'group', ariaLabel: 'Shape' }, [false, true].map((is) => press(is ? 'goupright' : 'gowide', `${chosen.filter((one) => shaped(one) === is).length} ${is ? 'upright' : 'wide'}`, upright === is, () => { tall = is; drawStudio(view, graphic); }))),
  ]));
  const [ul] = host.querySelectorAll('ul');
  if (ul) ul.scrollTop = rolledTo;
  if (held) (by(held) ?? host.querySelector('button'))?.focus();
}

/** The buttons of the files say how many they take. */
function drawButtons() {
  for (const [place, words] of Object.entries({ spx: 'Save # for SPX', casparcg: 'Save # for CasparCG', ograf: 'Save # as OGraf', pack: 'Save the backup file' })) {
    const those = going(place);
    by(place).textContent = !those.length ? NONE : counting(words, those.length);
    by(place).disabled = !those.length || Boolean(view.making);
    for (const zips of by('place').querySelectorAll(`[data-place=${place}] .zips`)) zips.hidden = those.length < 2;
  }
}

/** Something else goes than what the panel speaks about: what it said of the other is thrown away, and where it goes stays. */
function chosenAnew(shape) {
  const now = JSON.stringify([view.project?.id, upright, namesOf(meant()).sort()]);
  const same = went === now;
  went = now;
  drawWhich();
  drawButtons();
  if (same || !by('studio').matches(':popover-open')) return;
  tell();
  unread = null;
  if (['spx', 'pack'].includes(opens())) void drawBehind(opens());
  if (!asking) return;
  if (shape || !where) return void opened();
  [without, here] = [null, false];
  asked += 1;
  say();
  void drawBefore();
}

// ── A stinger ──

let sting = null; // what one graphic's stinger can be made for, and which graphic that is
let told = null; // what came of the last one, and of which graphic
let drew = null; // what was being drawn when the page was drawn last
const chosen = () => graphic ?? ours()[0];
const which = () => `${view.project?.id} ${chosen()?.name}`;
const isDrawn = () => Boolean(view.drawing) && `${view.drawing.project} ${view.drawing.graphic}` === which();

/** Draws one part of the form again, with the keyboard where it was: on the button with this id. */
function redraw(place, children) {
  const { activeElement } = document;
  const held = place.contains(activeElement) ? activeElement.id : null;
  place.replaceChildren(...parts(children).filter(Boolean));
  if (held !== null) (by(held) ?? by('sting').querySelector('button'))?.focus();
}
const button = (id, ...rest) => Object.assign(action(...rest), { id });

function drawSting() {
  drawSide();
  if (!can('stinger')) return;
  const pick = (id, label, options, value, onchange) => make('label', {}, label, make('select', { id, ariaLabel: label, disabled: Boolean(view.drawing), onchange: ({ target }) => { onchange(target.value); told = null; drawSting(); } }, options.map(([one, name]) => make('option', { value: one, selected: one === value }, name))));
  const { rates } = sting.programs.find(({ id }) => id === sting.program);
  redraw(by('stingset'), [
    pick('stingprogram', 'Program', sting.programs.map(({ id, name }) => [id, name]), sting.program, (id) => {
      sting.program = id;
      const { rates: now } = sting.programs.find((one) => one.id === id);
      if (!now.includes(sting.rate)) sting.rate = sting.rate.replace('i', '');
    }),
    pick('stingrate', 'Frame rate of the show', rates.map((rate) => [rate, rate]), sting.rate, (rate) => { sting.rate = rate; }),
    // One id for both, and one for the two below: the keyboard stays there.
    !view.drawing && make('div', { class: 'row' }, sting.sound ? [make('span', { class: 'sound' }, sting.sound), button('stingsound', 'Remove', () => sound(false), false)] : button('stingsound', 'Add a sound (WAV)', () => sound(true), false)),
    make('div', { class: 'row' }, view.drawing ? button('stingsave', 'Stop', () => act('stopstinger'), false) : make('button', { id: 'stingsave', class: 'first' }, 'Save the movie'),
      !view.drawing && make('span', { class: 'heard' }, sting.sound ? 'With sound' : 'This movie has no sound')),
  ]);
  const now = told?.of === which() ? told : {};
  redraw(by('stingtold'), view.drawing ? [line(drawingNow(), { class: 'now' })] : [
    ...(now.errors ?? []).map((error) => line(error, { class: 'bad' })),
    now.repair && view.agent && make('div', { class: 'row' }, button('stingrepair', 'Let the agent repair it', repair, false)),
    ...(now.saved ? [line(`Saved as ${now.saved}`), make('div', { class: 'row' }, button('stingshow', 'Show in folder', () => act('showsaved', now.saved), false))] : []),
    ...(now.setup ?? []).map((text) => line(text)),
    ...(now.notes ?? []).map((text) => line(text, { class: 'dim' })),
    now.setup?.length > 0 && make('div', { class: 'row' }, button('stingcopy', 'Copy the steps', async ({ target }) => { await act('copy', now.setup.join('\n')); target.textContent = 'Copied'; }, false)),
  ]);
}

const drawingNow = () => `Drawing${isDrawn() ? '' : ` “${view.drawing.title}”`}…${view.drawing.frames ? ` ${view.drawing.frames} frames` : ''}`;

/** What there is to export now, by the name of its place. */
const can = (place) => {
  const own = ours().length > 0;
  if (place === 'studio') return own || view.graphics.length > 0;
  // These take the chosen ones, whatever is on the picture.
  if (['casparcg', 'ograf'].includes(place)) return own;
  if (place === 'asitcame') return Boolean(graphic?.elsewhere);
  if (place === 'spx') return own && view.spx;
  if (place === 'pack') return own;
  if (place === 'stinger') return sting?.of === which();
  return place === 'still' && own && !graphic?.elsewhere;
};

/** Where the panel opens: at what waits for the person, else where something went last, else at Studio. */
function first() {
  if (view.unsettled) return 'studio';
  if (unread && unread.of === view.project?.id) return unread.place;
  if (can('stinger') && hasNews()) return 'stinger';
  const place = can(view.place) ? view.place : 'studio';
  if (place !== 'studio' || ours().length) return place;
  return graphic?.elsewhere ? 'asitcame' : 'studio';
}

/** Whether the stinger of this graphic is being drawn, or something came of it that was not read yet. */
const hasNews = () => isDrawn() || Boolean(told?.of === which() && told.short);

async function openFirst() {
  // Whether this graphic can be a stinger is asked anew, and only one that wants its place waits for the answer.
  const about = stings();
  if (view.place === 'stinger' || hasNews()) await about;
  // The person can have chosen one in the meantime, or closed the panel.
  if (!by('studio').matches(':popover-open') || opens()) return;
  openPlace(first());
  // What went well needs no reading. What did not waits until its place was open.
  if (told?.saved) delete told.short;
  if (unread?.place === opens()) unread.draw();
  drawProgress();
}

function drawSide() {
  drawPlaces(can, graphic?.elsewhere && kindOf(graphic));
  // The open one can go away, with its graphic.
  if (by('studio').matches(':popover-open') && opens() && !can(opens())) openPlace(first());
}

/** Beside the button of the list, so that it can be seen and stopped wherever the person is. */
function drawProgress() {
  const place = by('drawing');
  const [text, stop] = place.children;
  const open = by('studio').matches(':popover-open');
  if (open && opens() === 'stinger' && told?.of === which()) delete told.short;
  // What came of it belongs to its project, and waits there as long as its graphic is there.
  const held = unread && !open && unread.of === view.project?.id ? unread.short : null;
  const said = held ?? (told?.project === view.project?.id && view.graphics.some(({ name }) => told.of === `${told.project} ${name}`) ? told.short : null);
  const makes = view.making?.project === view.project?.id ? view.making : null;
  place.hidden = !view.drawing && !makes && (open || !said);
  stop.hidden = !view.drawing && !makes;
  const words = view.drawing ? drawingNow() : makes ? checkingNow() : said ?? '';
  if (text.textContent !== words) text.textContent = words;
}

const FILES = { spx: 'The file for SPX', casparcg: 'The file for CasparCG', ograf: 'The OGraf file', pack: 'The backup file' };
/** The ZIP that is being made, where it was asked for. */
const checkingNow = () => (view.making.done < view.making.all ? `Checking the graphics, ${view.making.done} of ${view.making.all}…` : 'Writing the file…');
function drawMaking() {
  if (!view.making || view.making.project !== view.project?.id || opens() !== view.making.place) return;
  const [was] = by('saved').querySelectorAll('.now');
  if (was) was.textContent = checkingNow(); else tell(line(checkingNow(), { class: 'now' }), row(action('Stop', () => act('stopzip'), false)));
}

async function sound(wanted) {
  const of = sting;
  of.sound = await act('stingersound', chosen().name, wanted);
  told = null;
  drawSting();
}

function repair() {
  const { title } = chosen();
  by('studio').hidePopover();
  void act('send', `“${title}” does not work as a stinger yet:\n${told.errors.map((error) => `- ${error}`).join('\n')}\nRepair it.`);
}

async function saveSting() {
  if (view.drawing) return;
  const [of, project, { name, title, changes }] = [which(), view.project?.id, chosen()];
  told = null;
  drawSting();
  const result = await act('stinger', name, sting.program, sting.rate);
  // It waits here for its graphic, also when the list was closed or another graphic was chosen since.
  told = result && { ...result, of, project, changes, short: result.saved ? `${result.saved} is saved` : `No stinger of “${title}” yet` };
  if (result?.saved) used('stinger');
  drawSting();
  drawProgress();
}

/** Asked again each time the list opens: the agent can have made it a transition since. */
async function stings() {
  const of = which();
  drawProgress();
  drawSting();
  const got = chosen() ? await act('stings', chosen().name) : null;
  if (of !== which()) return;
  sting = got && { ...got, of };
  // What was wrong is said only until the graphic is another one, or no transition any more.
  if (told?.of === of && (!got || (told.errors && told.changes !== chosen().changes))) told = null;
  drawSting();
  drawProgress();
}

/** @param {(name: string, ...args: unknown[]) => Promise<unknown>} ask */
export function startStudio(ask) {
  act = ask;
  const list = by('studio');
  startPlaces((place) => {
    tell();
    by('placename').textContent = by(`to-${place}`)?.firstChild.textContent ?? '';
    drawWhich();
    drawButtons();
    if (unread?.place === place) unread.draw();
    drawMaking();
    drawProgress();
    if (['spx', 'pack'].includes(place)) void drawBehind(place);
    // Nobody who only wants a file is told to sign in, and Studio is not asked for them either.
    if (place !== 'studio' || asking) return;
    asking = true;
    void opened();
  });
  // The choice is not there from the first moment, only once it is known who is signed in.
  list.addEventListener('beforetoggle', ({ newState }) => { if (newState !== 'open') return; forget(); [asking, picking, tall] = [false, false, null]; had = picks.howMany() > 0; openPlace(null); drawStudio(view, graphic); });
  list.addEventListener('toggle', ({ newState }) => {
    by('signed').textContent = '';
    if (newState !== 'open') { asked += 1; [picking, tall] = [false, null]; if (unread?.place === opens()) unread = null; picks.settle(namesOf(ours()), had); drawWhich(); drawProgress(); return; }
    const { right, bottom } = by('tostudio').getBoundingClientRect();
    Object.assign(list.style, { right: `${innerWidth - right}px`, top: `${bottom + 8}px` });
    void drawWayOut(graphic);
    void openFirst();
  });
  for (const input of by('studiowhere').querySelectorAll('input[type=radio]')) input.addEventListener('click', () => {
    // The rundowns that stand here are the ones of the other shape.
    if (turned) void opened().then(() => { if (!by('studiowhere').hidden && where?.kind !== input.value && (input.value !== 'last' || last)) press(input.value); });
    else press(input.value);
  });
  const press = (kind) => {
    if (kind === 'another') { if (where?.kind !== 'another' || by('rundowns').hidden) { choose('another'); void fetchRundowns(); } } else if (where?.kind !== kind) choose(kind);
  };
  by('otheraccount').addEventListener('click', () => signIn(true));
  by('signout').addEventListener('click', signOut);
  by('production').addEventListener('input', ({ target }) => {
    asked += 1;
    const add = by('studioplan').querySelector('.named');
    // What Studio said was about another name.
    if (add) add.disabled = !target.value.trim(); else say();
  });
  const typed = () => { if (!by('studioplan').childElementCount) void drawBefore(); };
  by('studioname').addEventListener('submit', (event) => { event.preventDefault(); typed(); });
  by('production').addEventListener('blur', typed);
  by('openstudio').addEventListener('click', () => { list.hidePopover(); void act('openstudio', upright); });
  by('still').addEventListener('click', () => exported('still', 'still', chosen().name));
  for (const place of ['ograf', 'casparcg']) by(place).addEventListener('click', () => exported(place, 'zip', place, namesOf(going(place))));
  by('asitcame').addEventListener('click', () => exported('asitcame', 'asitcame', graphic.name));
  by('spx').addEventListener('click', () => exported('spx', 'spx', upright, namesOf(going('spx'))));
  by('sting').addEventListener('submit', (event) => { event.preventDefault(); void saveSting(); });
  by('drawing').querySelector('button').addEventListener('click', () => act(view.drawing ? 'stopstinger' : 'stopzip'));
  by('pack').addEventListener('click', () => exported('pack', 'pack', namesOf(going('pack'))));
}

/** @param {object} next what the program shows
 *  @param {object|null} current the graphic that is chosen, for the export of one */
export function drawStudio(next, current) {
  view = next;
  graphic = current;
  // With an empty canvas no graphic is chosen. The shape stays while the project has graphics of it.
  const has = (tall) => ours().some((one) => shaped(one) === tall);
  const on = (is) => meant().some((one) => shaped(one) === is);
  const shape = on(true) !== on(false) ? on(true)
    : tall ?? (graphic && !graphic.elsewhere ? shaped(graphic) : project === view.project?.id && has(upright) ? upright : has(true) && !has(false));
  const other = project !== view.project?.id || upright !== shape;
  // The person's own graphics take both shapes, so that place stays.
  const keeps = project === view.project?.id && where?.kind === 'library';
  if (other) { if (project !== view.project?.id) unread = null; project = view.project?.id; upright = shape; by('production').value = ''; if (keeps) turned = true; else forget(); }
  for (const name of by('place').querySelectorAll('.which')) name.textContent = chosen() ? `“${chosen().title}”` : '';
  const there = upright ? view.uprightInStudio : view.inStudio;
  by('openstudio').hidden = !there;
  by('openstudio').textContent = there ? `Open “${there.production}” in Playout` : '';
  drawSide();
  const draws = JSON.stringify([view.drawing, view.making, which()]);
  if (draws !== drew) { drawSting(); drawProgress(); }
  drew = draws;
  const ready = Boolean(view.studio && view.project && view.graphics.length);
  by('tostudio').hidden = !ready;
  by('tostudio').disabled = view.state !== 'idle';
  by('tostudio').textContent = picks.howMany() ? `Export (${picks.howMany()})` : 'Export';
  if ((!ready || by('tostudio').disabled) && by('studio').matches(':popover-open')) by('studio').hidePopover();
  chosenAnew(other && !keeps);
  drawMaking();
}
