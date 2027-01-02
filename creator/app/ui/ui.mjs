// Draws what the program tells, and passes on what a person does. It keeps only what belongs to this
// window: which graphic is on the picture and which part of it is selected.
import { creator } from './bridge.mjs';
import * as picks from './chosen.mjs';
import { drawBuilding, leave as leaveBuilding, startBuilding } from './building.mjs';
import { boxesAgain, drawCues } from './cues.mjs';
import { above, by, draft, fresh, icon, make, parts as flat } from './dom.mjs';
import { drawElsewhere, startElsewhere } from './elsewhere.mjs';
import { cutShort, lastOn, wasUndone } from './ends.mjs';
import { chooseFirst, perhaps, ready } from './first.mjs';
import { drawHouse, openHouse, startHouse } from './house.mjs';
import { billsNow, costSaid, drawKey, openKey, startKey } from './key.mjs';
import { drawMaterial, startMaterial } from './material.mjs';
import { sound, tell as say } from './news.mjs';
import { inOrder } from './order.mjs';
import { busy as speaking, drawSpeaking, keepsUndo, leave as leaveSpeech, sent as spokenSent, startSpeaking, stop as stopListening } from './speak.mjs';
import { drawStudio, startStudio } from './studio.mjs';
import { drawTune, heard, startTune, tuneKept } from './tune.mjs';

const EYE = 'M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8ZM8 6a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z';
const UNDO = 'M6 3 2.5 6.5 6 10M3 6.5h6.5a4 4 0 0 1 0 8H7';
const PEN = 'm3 13 .7-3L11 2.7 13.3 5 6 12.3Z';
const NOTE = 'M8 1.8a6.2 6.2 0 1 0 0 12.4A6.2 6.2 0 0 0 8 1.8ZM8 7.5v3.3M8 5v.1';
const CHECK = 'm3 8.5 3.3 3.3L13 5';
const CROSS = 'm4 4 8 8M12 4l-8 8';
const BIN = 'M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5M6.8 7v3.8M9.2 7v3.8';
const WARN = 'M8 2.5 14.5 13.5h-13ZM8 6.5v3M8 11.6v.1';

let view = null;
let shown = null; // the graphic on the picture, or the one whose fields are shown
let seen = null; // the graphics that were there last time
let stays = null; // true while the picture stays what the person chose during work, then the last message until there is another one
let brought; // the last message whose changed graphic came to the front
let together = false; // the chosen graphics are on the picture at once
let blank = null; // an empty canvas beside graphics: 'new' until its message is sent, then 'sent'
let large = false; // only the picture is shown, for as long as there is one
let place = null; // { key, text }: the place on the picture of a graphic that is still being made, by one of `placesNow`
const unseen = new Set(); // graphics that were done while another one was on the picture
let came = null; // the graphic that took its place on the picture just now
let finished = false; // an agent works, and what it made was not told of yet
let selected = null; // { graphic, selector, text, box }
let points = []; // other parts that go with the message, chosen with Ctrl or Shift
let own = null; // a notice of this page itself
const pressed = { messages: null, sounds: null, building: null, updates: null }; // the last press, until a view shows it

/** Every message names the project that it is for, also one that a button writes. */
const named = (text, points = [], versions = false, canvas = {}) => [text, points, versions, canvas, project];
const act = (name, ...args) => told(() => creator.do(name, ...(name === 'send' ? named(...args) : args)));
/** Does something, and shows what went wrong. */
async function told(work) {
  try {
    own = null;
    return await work();
  } catch (error) {
    own = error.message;
    draw();
    return null;
  }
}

// ── Signing in to an agent ──

let signing = null; // the agent whose own sign-in is open
let wanted = null; // what its program says once that worked, null when it says so already
const since = new Map(); // by agent: when this window last heard that the sign-in worked
/** The agent's own program does it, in a window of its own. What came of it is said here, always. */
async function signIn(id, way) {
  if (signing) return;
  signing = id;
  const one = view.agents.find((agent) => agent.id === id);
  wanted = one.signedIn === one.ways[way].is ? null : one.ways[way].is;
  draw();
  const done = await act('signin', id, way);
  if (signing !== id) return; // said already, when the person came back
  signing = null;
  if (done) signedIn(id, done.known);
  draw();
}
function signedIn(id, known) {
  const name = agentName(id);
  if (known) since.set(id, new Date().toISOString());
  if (known) say({ kind: 'done', title: `You are signed in to ${name}` });
  else if (known === false) say({ kind: 'failed', title: `You are not signed in to ${name} yet` });
  else say({ kind: 'waiting', title: `${name} does not tell whether that worked`, body: 'Your first message shows it' });
}
/** The program may stay open after the sign-in worked. */
function hearSignIn() {
  if (!signing || wanted === null || view.agents.find(({ id }) => id === signing)?.signedIn !== wanted) return;
  const id = signing;
  signing = null;
  signedIn(id, true);
}
/** One for each way in which an agent can be paid that is not in use now. None of them stands out. */
const signInButtons = (id, how = 'quiet') => {
  const one = view.agents.find((agent) => agent.id === id);
  if (one?.key) return one.problem || one.key.ends ? [] : [make('button', { class: how, onclick: () => { by('who').hidePopover(); openKey(); } }, one.ways[0].name)];
  return (one?.ways ?? []).flatMap(({ name, is }, way) => (is === one.signedIn ? [] : make('button', { class: how, disabled: Boolean(signing), onclick: () => { by('who').hidePopover(); void signIn(id, way); } }, name)));
};

// ── Chat ──

const labelOf = (number) => (number ? `Version ${number}` : 'Original');
/** A version goes by its number until the person gives it a name. */
const versionOf = ({ title, version }) => (version.named ? title : labelOf(version.number));
/** What a graphic is called in the row. With versions of several designs its own name goes along. */
const calledOf = (one) => {
  const { title, version } = one;
  if (!version || version.named) return title;
  const sets = new Set(view.graphics.map((one) => one.version?.all[0]).filter(Boolean));
  return sets.size > 1 ? `${title}, ${labelOf(version.number)}` : labelOf(version.number);
};
const titleOf = (name, titles) => {
  const one = view.graphics.find((graphic) => graphic.name === name);
  if (one) return one.version ? versionOf(one) : one.title;
  // One that was not chosen.
  const number = /-version-(\d+)$/.exec(name)?.[1];
  // One that is gone, by an undo or because it was removed, keeps the name that the person knows.
  return number ? labelOf(number) : titles?.[name] ?? name;
};
const listOf = (names) => new Intl.ListFormat('en').format(names);
/** The three versions of a message, and who makes them when that was chosen. */
const threeOf = (versions) => (Array.isArray(versions) ? `${versions.length === 3 ? '3 versions' : versions.map(({ number }) => labelOf(number)).join(', ')}: ${versions.map(({ agent, model }) => { const one = view.agents.find(({ id }) => id === agent); return one?.offers?.find(({ value }) => value === model)?.name ?? agentName(agent); }).join(', ')}` : '3 versions');
const agentName = (id) => view.agents.find((one) => one.id === id)?.name ?? view.former[id] ?? 'The agent';
const did = (path, text, how = '') => make('div', { class: `did ${how === true ? 'bad' : how}` }, icon(path), make('span', {}, text));

/** The little formatting that agents use in an answer. Nothing in it is ever run as HTML. */
function formatted(text) {
  const words = (line) => line.split(/(\*\*[^*]+\*\*|`[^`]+`|\[[^\][]+\]\((?:[^\s()]|\([^\s()]*\))+\)|https?:\/\/[^\s<>"')\]]+)/).filter(Boolean).flatMap((part) => {
    if (part.startsWith('**') && part.length > 4) return make('b', {}, words(part.slice(2, -2)));
    if (part.startsWith('`') && part.length > 2) return make('code', {}, part.slice(1, -1));
    const [, name, to] = /^\[([^\][]+)\]\((.*)\)$/.exec(part) ?? [];
    const url = to ?? (/^https?:/.test(part) ? part.replace(/[.,;:!?]+$/, '') : null);
    if (!url) return part;
    // Anything else than a web address, such as a file, is only named.
    if (!/^https?:\/\//i.test(url)) return name;
    return [make('a', { href: url, title: url, onclick: (event) => { event.preventDefault(); void act('link', url); } }, name ?? url), name ? '' : part.slice(url.length)];
  });
  const out = [];
  const cells = (line) => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((cell) => cell.trim().replaceAll('\\|', '|'));
  // Every second piece stood between two lines of ```.
  const blocks = text.trim().split(/^[ \t]*```.*$/m).flatMap((piece, i) => (i % 2 ? [{ code: piece.replace(/^\n|\n$/g, '') }] : piece.trim().split(/\n{2,}/)));
  for (const block of blocks) {
    if (block.code !== undefined) { if (block.code) out.push(make('pre', {}, block.code)); continue; }
    if (!block) continue;
    let list = null;
    const lines = block.split('\n');
    while (lines.length) {
      const line = lines.shift();
      // A table: its heads, a line of dashes, and its rows.
      if (line.includes('|') && /^[\s|:-]*-[\s|:-]*$/.test(lines[0] ?? '') && lines[0].includes('|')) {
        const row = (tag, one) => make('tr', {}, cells(one).map((cell) => make(tag, {}, words(cell))));
        const table = make('table', {}, make('thead', {}, row('th', line)));
        lines.shift();
        const body = make('tbody');
        while (lines[0]?.includes('|')) body.append(row('td', lines.shift()));
        table.append(body);
        out.push(make('div', { class: 'table' }, table));
        list = null;
        continue;
      }
      const item = /^\s*(?:[-*•]|(\d+)\.)\s+(.*)/.exec(line);
      if (!item) { list = null; out.push(make('p', {}, words(line.replace(/^#+\s*/, '')))); continue; }
      const [, number, said] = item;
      const kind = number ? 'OL' : 'UL';
      if (list?.tagName !== kind) out.push(list = make(kind));
      // Its own number: empty lines between the steps would start each one at 1.
      list.append(make('li', number ? { value: number } : {}, words(said)));
    }
  }
  return out;
}

const ENDS = {
  stopped: () => 'Stopped',
  refused: (name) => `You said no, so ${name} stopped there`,
  lost: (name) => `${name} is gone. Your next message starts it again.`,
  interrupted: (name) => `Creator was closed before ${name} was done. What it had changed is kept`,
  timeout: (name) => `${name} took too long and was stopped`,
};

const endOf = ({ end, agent }) => ENDS[end]?.(agentName(agent)) ?? `${agentName(agent)} ended early`;

/** Why a check could not run, by the names of src/check.mjs. */
const NOT_RUN = {
  studio: 'noacg.studio could not be reached',
  browser: 'Google Chrome or Microsoft Edge was not found. Install one of them',
  blocked: 'Google Chrome or Microsoft Edge could not start. Restart the computer',
  old: 'noacg.studio needs a newer version of Creator',
  slow: 'the check took too long',
};
const notRun = (how) => `Not checked yet, because ${NOT_RUN[how] ?? NOT_RUN.studio}`;

/** That the check had to do with the copy of the page, or ''. Of several copies it names the oldest. */
function withCopy(dates) {
  const [made] = dates.filter(Boolean).sort();
  if (!made) return '';
  const day = new Date(made);
  return `Checked without noacg.studio, with the page of ${day.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', ...(day.getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) })}`;
}

const LOOKED = [
  ['after', 'Looked at the result', false],
  ['unsure', 'Looked at a picture, maybe not of its last change', false],
  // Creator knows only what the agent's program reports.
  ['before', 'No sign that it looked again after its last change', 'ask'],
  ['never', 'No sign that it looked at the result', 'ask'],
];

/** Whether what a message changed was undone. */
const undone = (entry) => wasUndone(entry.kept, view.steps);

/** It ended with a question before it had changed anything. */
const asksOnly = ({ asks, changed = [], gone = [], rows = [] }) => Boolean(asks && !changed.length && !gone.length && !rows.length);
/** The newest answer, while nothing was asked after it. */
const newest = (entry) => entry === view.entries.findLast(({ type }) => ['done', 'person'].includes(type));

/** The message that an answer belongs to: what was stopped early can have no graphic to name yet. */
function what(entry) {
  const text = view.entries.slice(0, view.entries.indexOf(entry)).findLast(({ type }) => type === 'person')?.text.trim() ?? '';
  return `“${text.length > 60 ? `${text.slice(0, 59).trimEnd()}…` : text}”`;
}

function done(entry, open, last) {
  const name = agentName(entry.agent);
  const { changed = [], untouched = [], gone = [], checks = [], rows = [], missing = [], lost, titles } = entry;
  const named = (names) => listOf(names.map((one) => titleOf(one, titles)));
  // One that could not run then can have run since, while no other message changed the graphic.
  const now = ({ graphic, away }) => (away && !view.entries.slice(view.entries.indexOf(entry) + 1).some((one) => one.changed?.includes(graphic)) && ['passed', 'fault'].find((how) => how === view.checks[graphic])) || null;
  const how = (check) => (check.ok ? 'passed' : now(check) ?? (check.away ? 'away' : 'fault'));
  const bad = checks.filter((check) => how(check) === 'fault');
  const away = checks.find((check) => how(check) === 'away');
  let told = false;
  const lines = [];
  // Not while the check still runs, and an answer without a change needs it only until the next one.
  if (entry.nothing && !undone(entry)) return make('div', { class: 'done' }, did(WARN, `Nothing was made. ${entry.nothing}`, true));
  const lacking = view.unmade.filter((one) => one.entry === entry.id);
  if (asksOnly(entry)) { if (last && view.state === 'idle') lines.push(did(NOTE, `${name} waits for your answer`, 'ask')); }
  // Closed by the person, and still not made.
  else if (entry.end === 'end_turn' && !entry.left && (last ? view.state === 'idle' : changed.length + rows.length || lost)) {
    const [mark, text, kind] = bad.length ? [WARN, 'Needs attention', true] : missing.length || lost || (lacking.length && !(entry.maker && changed.length)) ? [WARN, 'Not finished', true] : away ? [WARN, notRun(away.away), 'ask'] : [CHECK, 'Done', 'good'];
    lines.push(did(mark, entry.asks && last ? `${text}. ${name} also has a question for you` : text, kind));
    told = !bad.length && !missing.length && !lost && !lacking.length;
  }
  // What failed is told just above.
  if (!['end_turn', 'failed'].includes(entry.end)) lines.push(did(WARN, endOf(entry)));
  const rest = newest(entry) && view.state === 'idle' && view.show?.rest;
  // One that cannot be shown may be one of those that seem to be missing, so its repair comes first.
  const offer = rest && make('div', { class: 'row' },
    view.cannot.length > 0 && make('button', { class: 'first', onclick: () => act('send', view.cannot.map(({ name }) => repair(name)).join('\n')) }, 'Repair'),
    make('button', { class: view.cannot.length ? '' : 'first', onclick: () => act('send', rest) }, 'Make the rest'));
  if (undone(entry)) return make('div', { class: 'done' }, lines, did(UNDO, `Undone: ${changed.length || gone.length ? named([...changed, ...gone]) : what(entry)}`), offer);
  if (changed.length) lines.push(did(PEN, `Changed ${named(changed)}.${untouched.length ? (untouched.length > 3 ? ` The other ${untouched.length} are untouched.` : ` Untouched: ${named(untouched)}.`) : ''}`));
  if (gone.length) lines.push(did(PEN, `Removed ${named(gone)}.`));
  for (const row of rows) lines.push(did(PEN, row));
  const { added = [], removed = [] } = entry.house ?? {};
  for (const rule of added) lines.push(did(PEN, `House rule: ${rule}`, 'rule'));
  for (const rule of removed) lines.push(did(PEN, `No house rule any more: ${rule}`, 'rule'));
  if (added.length && newest(entry)) lines.push(make('button', { onclick: openHouse }, 'House rules'));
  if (lost) lines.push(did(WARN, lost === 'deleted' ? 'The running order was deleted.' : 'The running order cannot be read.', true));
  if (missing.length) lines.push(did(WARN, `Not made yet: ${listOf(missing)}.`, true));
  // One line for all when they fare alike, and else one for each kind.
  const looks = changed.map((name) => [name, entry.looks ? entry.looks[name] ?? 'never' : entry.looked]);
  // And those of the message before, looked at in this one. One that was only written again as it was needs no look.
  for (const [name, look] of Object.entries(entry.looks ?? {})) if (!changed.includes(name) && look === 'after') looks.push([name, look]);
  for (const [kind, text, bad] of LOOKED) {
    const those = looks.filter(([, look]) => look === kind).map(([name]) => titleOf(name));
    if (those.length) lines.push(did(EYE, those.length === changed.length && looks.length === changed.length ? text : `${listOf(those)}: ${text[0].toLowerCase()}${text.slice(1)}`, bad));
  }
  for (const check of bad) lines.push(did(WARN, `The check found problems in ${titleOf(check.graphic)}`, true), check.output && more(check.output));
  if (away && !told) lines.push(did(WARN, notRun(away.away)));
  const copy = withCopy(checks.filter((check) => how(check) !== 'away').map((check) => (check.away ? view.kept[check.graphic] : check.kept)));
  if (copy) lines.push(did(NOTE, copy));
  if (entry.end === 'refused' && last && view.state === 'idle') lines.push(make('button', { onclick: () => act('send', 'Go on without that.') }, 'Go on without it'));
  if (offer) lines.push(offer);
  // What was cut off has it beside the picture, until it is closed there.
  else if ((entry.end === 'lost' || (entry.end === 'interrupted' && entry.left)) && last && view.state === 'idle') lines.push(make('button', { onclick: () => act('send', 'Go on with it.') }, 'Go on with it'));
  const fields = !offer && !bad.length && !lacking.length && buttonsOf(entry);
  if (fields) lines.push(make('div', { class: 'row' }, make('span', {}, 'Do the buttons work for you too?'), make('button', { onclick: () => draft(`Change the buttons${fields.length === 1 ? ` of “${fields[0].title}”` : ''}: `) }, 'Change them')));
  if (fields && !lost && !view.cannot.length) lines.push(make('button', { title: 'The agent works on how it comes in and goes out. The look and the texts stay', onclick: ({ target }) => once(target, 'send', betterMovement(fields)) }, 'Better movement'));
  for (const { number } of lacking) lines.push(did(WARN, `${labelOf(number)} was not made`, true));
  if (!told || lines.length < 2) return lines.length ? make('div', { class: 'done' }, lines) : null;
  // All is well, so it is one line, and what was done stands behind it. Buttons and new rules stay in sight.
  const [well, ...others] = lines;
  const quiet = others.filter((one) => one.classList.contains('did') && !one.classList.contains('bad') && !one.classList.contains('rule'));
  return make('div', { class: 'done' }, quiet.length ? make('details', { class: 'well' }, make('summary', {}, well), quiet) : well, others.filter((one) => !quiet.includes(one)));
}
/** A press that starts a whole piece of work counts once: the button is there until the next view comes. */
async function once(button, ...what) {
  button.disabled = true;
  if (await act(...what) === null) button.disabled = false;
}
/** Asked as plainly as this, an agent improves the movement as much as with a motion skill. */
const betterMovement = (those) => `Make the movement of ${listOf(those.map(({ title }) => `“${title}”`))} better: how ${those.length === 1 ? 'it comes in and goes' : 'they come in and go'} out should look as if a motion designer had made it for television. Keep the look, the texts and the places as they are.`;
/** The graphics that a message made, once somebody can try their buttons: asked about once, after that message. */
function buttonsOf(entry) {
  if (entry.end !== 'end_turn' || entry.asks || !newest(entry) || view.state !== 'idle') return null;
  const made = new Set((entry.made ?? []).map((name) => view.graphics.find((one) => one.name === name) ?? view.graphics.find((one) => one.name === name.replace(/-version-\d+$/, ''))));
  made.delete(undefined);
  return made.size && [...made].every(({ panel }) => panel) ? [...made] : null;
}
const more = (text) => make('details', {}, make('summary', {}, 'Details'), make('pre', {}, text));

/** The list of a whole show, before the first graphic of it is made. Another answer is written as any message. */
function listed({ id, list, questions, answer, given }, open) {
  return make('div', { class: open ? 'question open' : 'question' }, open && make('strong', {}, 'Waiting for your answer'),
    make('div', {}, `${list.length} graphics to make. ${questions[0].text}`), make('ol', { class: 'list' }, list.map((title) => make('li', {}, title))),
    open ? make('div', { class: 'row' }, make('button', { class: 'first', onclick: () => act('reply', id, { go: { picks: [0] } }) }, questions[0].choices[0].name), make('button', { onclick: () => by('message').focus() }, 'Change the list'))
      : make('div', { class: 'did' }, [answer?.[0]?.answer ?? 'Not answered', ...given ?? []].join(', ')));
}

/** The agent's own question. A click on the only list of choices is the answer. */
function asked(entry, open) {
  const { questions, answer } = entry;
  if (entry.list) return listed(entry, open);
  const card = (...parts) => make('div', { class: open ? 'question open' : 'question' }, open && make('strong', {}, 'Waiting for your answer'), make('div', {}, entry.text || `${agentName(entry.agent)} has a question`), ...parts);
  if (!open) {
    const asks = questions.map(({ text }) => text || entry.text);
    return card(asks.map((ask) => [ask !== entry.text && (asks.length > 1 || !entry.text) && make('div', {}, ask), make('div', { class: 'did' }, answer?.find((one) => one.question === ask)?.answer ?? 'Skipped')]).flat());
  }
  const answers = Object.fromEntries(questions.map(({ id }) => [id, { picks: [], own: '' }]));
  const reply = () => act('reply', entry.id, answers);
  const atOnce = questions.length === 1 && !questions[0].many;
  return card(questions.map(({ id, text, choices, many, own }) => {
    const now = answers[id];
    const buttons = choices.map(({ name, about }, i) => make('button', {
      onclick: () => {
        if (!many) now.picks = [i];
        else now.picks = now.picks.includes(i) ? now.picks.filter((one) => one !== i) : [...now.picks, i];
        if (atOnce) return reply();
        buttons.forEach((button, n) => button.setAttribute('aria-pressed', String(now.picks.includes(n))));
      },
    }, make('span', {}, name, about && make('small', {}, about))));
    const field = own && make('input', { ariaLabel: text || 'Answer', placeholder: choices.length ? 'Something else' : 'Your answer', oninput: () => { now.own = field.value; }, onkeydown: (event) => { if (event.key === 'Enter' && !event.isComposing && questions.length === 1) void reply(); } });
    return make('div', { class: 'asks' }, text && text !== entry.text && make('div', { class: 'places' }, text), buttons, field);
  }), !entry.creator && make('div', { class: 'row' }, make('button', { class: 'first', onclick: reply }, 'Answer'), make('button', { onclick: () => act('reply', entry.id, null) }, 'Skip')));
}

/** The other agents that can go on at once with what one of them could not do. */
const othersFor = (...without) => view.agents.filter((one) => !without.includes(one.id) && !one.problem && (one.signedIn !== false || one.pays === 'key')).slice(0, 3);
const goOnWith = (entry, number, ...without) => othersFor(...without).map(({ id, name }) => make('button', { title: 'It reads the graphics itself, but not this chat', onclick: ({ target }) => once(target, 'resend', entry, number, id) }, `Go on with ${name}`));
/** The faults that another agent does not have. */
const OWN_FAULT = ['limit', 'plan', 'sign-in', 'pays', 'gone', 'busy'];

/** What a person can do about a fault, while it is the last thing that happened. */
function trouble(entry, _open, last, onCanvas = false, lacking = false) {
  const again = view.entries.slice(chatFrom()).findLast((one) => one.type === 'person');
  // Some of the versions may be there. What lacks then is offered by itself.
  const whole = entry.kind && again && !lacking && !(again.versions && view.entries.slice(view.entries.indexOf(again)).some(({ changed }) => changed?.length));
  return make('div', { class: 'done' }, did(WARN, entry.text, true), entry.details && more(entry.details),
    // Beside the picture it has its buttons, until it is closed there.
    last && view.state === 'idle' && (onCanvas || dismissed.has(entry.id)) && make('div', { class: 'row' },
      ['sign-in', 'pays'].includes(entry.kind) && (signing === entry.agent ? make('span', { class: 'did' }, GO_ON) : since.get(entry.agent) > entry.at ? did(CHECK, 'Signed in now', 'good') : signInButtons(entry.agent, 'first')),
      entry.kind === 'long' && make('button', { class: 'first', onclick: newChat }, 'New chat'),
      whole && make('button', { onclick: ({ target }) => {
        const gone = Array.isArray(again.versions) && again.versions.find((one) => view.former[one.agent]);
        if (!gone) return void once(target, 'resend', entry.id);
        if (view.agent) say({ kind: 'waiting', title: `${view.former[gone.agent]} makes no versions any more`, body: `${view.agents.find(({ id }) => id === view.agent).name} makes all of them` });
        void once(target, 'send', again.text, again.points, true, { fresh: again.fresh, like: again.like, on: again.on, again: again.id });
      } }, 'Try again'),
      whole && OWN_FAULT.includes(entry.kind) && goOnWith(entry.id, null, entry.agent),
      onCanvas && [make('span', { class: 'space' }), make('button', { class: 'quiet', onclick: () => { dismissed.add(entry.id); draw(); } }, 'Close')]));
}

/** What the picture does not show by itself: a message for a new graphic that ended before there was any of it, and work
 *  that Creator's own end cut off. A fault, and an answer that says why nothing was made, have a card of their own. */
function cutOff(entry) {
  if (entry.left || view.state !== 'idle' || !newest(entry) || undone(entry)) return null;
  if (entry.end === 'interrupted') return [`${ENDS.interrupted(agentName(entry.agent))}.`];
  const asked = view.entries.slice(0, view.entries.indexOf(entry)).findLast(({ type }) => type === 'person');
  // Of several agents each has an answer of its own.
  const none = view.entries.slice(view.entries.indexOf(asked)).every(({ changed, gone, rows }) => ![changed, gone, rows].some((one) => one?.length));
  if (['end_turn', 'failed'].includes(entry.end) || !asked || !none || !(asked.fresh || !view.graphics.length)) return null;
  // Three versions are asked for again as a whole: going on in words would lose who makes which.
  return entry.nothing && (entry.end !== 'refused' || asked.versions) ? null : [endOf(entry), 'Nothing was made yet.'];
}

/** What a message asked for and did not bring, with the reason. */
function lacks(entry) {
  if (undone(entry)) return null;
  const now = view.unmade.filter((one) => one.entry === entry.id);
  const idle = view.state === 'idle';
  // One with a fault of its own in this message does not take over from the others.
  const from = view.entries.slice(0, view.entries.indexOf(entry)).findLastIndex(({ type }) => type === 'person');
  const next = view.entries.findIndex(({ type }, i) => i > from && type === 'person');
  const faulty = view.entries.slice(from, next < 0 ? undefined : next).filter(({ type, kind }) => type === 'trouble' && OWN_FAULT.includes(kind)).map((one) => one.agent);
  const card = (title, why, number, agent) => make('div', { class: 'lacks' }, did(WARN, title, true), make('p', {}, why),
    idle && make('div', { class: 'row' }, make('button', { class: 'first', onclick: ({ target }) => once(target, 'resend', entry.id, number) }, 'Try again'), goOnWith(entry.id, number, agent, ...faulty), make('span', { class: 'space' }), make('button', { class: 'quiet', onclick: () => act('letgo', entry.id, number) }, 'Leave it')));
  const cut = cutOff(entry);
  if (cut) {
    const [title, why] = cut;
    const [words, ...wayOn] = { refused: ['Go on without it', 'send', 'Go on without that.'], interrupted: ['Go on with it', 'send', 'Go on with it.'] }[entry.end] ?? ['Try again', 'resend', entry.id];
    return make('div', { class: 'lacks cut' }, did(WARN, title), why && make('p', {}, why), make('div', { class: 'row' },
      make('button', { class: 'first', onclick: ({ target }) => once(target, ...wayOn) }, words),
      make('span', { class: 'space' }), make('button', { class: 'quiet', onclick: () => act('letgo', entry.id, null) }, 'Leave it')));
  }
  if (entry.nothing && newest(entry)) return card('Nothing was made', entry.nothing, null, entry.agent);
  return now.length ? now.map(({ number, why, agent }) => card(`${labelOf(number)} was not made`, `${agentName(agent)}: ${why}`, number, agent)) : null;
}

/** What needs the person, where they look: a question, a fault, or something that was not made. The chat has it too. */
function drawAttention() {
  const { entries, waiting, state } = view;
  const open = entries.find(({ id }) => waiting.includes(id));
  const last = entries.findLast(({ type }) => ['person', 'done', 'trouble', 'fresh'].includes(type));
  // A fault that ended a message is followed by the summary of that message.
  const fault = state !== 'idle' ? null : last?.type === 'trouble' ? last : last?.end === 'failed' ? entries.slice(0, entries.indexOf(last)).findLast(({ type }) => ['person', 'trouble'].includes(type)) : null;
  const wrong = fault?.type === 'trouble' && !dismissed.has(fault.id) ? fault : null;
  // The last of several agents can have had its fault before it began: what lacks stands with the answer before it.
  const lack = open || state !== 'idle' ? null : last?.type === 'done' ? last : last?.type === 'trouble' ? entries.slice(entries.findLastIndex(({ type }) => type === 'person')).findLast(({ type }) => type === 'done') : null;
  // A question has nothing of these, and what is half typed in it stays.
  const about = open?.type !== 'asked' && view.agents.map(({ id, signedIn, problem, pays, autoMissing }) => [id, signedIn, problem, pays, autoMissing]);
  if (!fresh('attention', project, open, wrong, lack && [lack.id, lack.nothing, undone(lack), cutOff(lack)], view.unmade, state, about, about && [view.auto, signing], wrong && since.get(wrong.agent))) return;
  const box = by('attention');
  const missing = [lack && lacks(lack)].flat().filter(Boolean);
  // The reason stands with each of these. A fault that needs more than another try stays beside them.
  const cards = open ? [DRAW[open.type](open, true)] : [...(wrong && (!missing.length || lack.nothing || ['sign-in', 'pays', 'long'].includes(wrong.kind)) ? [make('div', { class: 'lacks' }, trouble(wrong, false, true, true, missing.length > 0))] : []), ...missing];
  box.replaceChildren(...cards);
  box.hidden = !cards.length;
}
const dismissed = new Set();

/** Of what an agent thinks right now, one or two whole sentences, and each long enough to read them. */
const glimpsed = { id: null, text: '', until: 0, next: null };
function glimpse({ id, text }) {
  const now = Date.now();
  clearTimeout(glimpsed.next);
  if (glimpsed.id === id && now < glimpsed.until) {
    // What came meanwhile is shown then, also when nothing else follows.
    glimpsed.next = setTimeout(() => { if (drawn.has(id)) drawn.get(id).key = null; draw(); }, glimpsed.until - now);
    return glimpsed.text;
  }
  const said = text.trim().split(/(?<=[.!?:]\**)\s+|\n+/).filter(Boolean);
  // The last one may still be coming.
  if (said.length > 1 && !/[.!?:]\**$/.test(said.at(-1))) said.pop();
  let next = said.pop() ?? '';
  while (said.length && next.length + said.at(-1).length < 160) next = `${said.pop()} ${next}`;
  if (next.length > 240) next = `${next.slice(0, 240).replace(/\s\S*$/, '')}…`;
  if (next === glimpsed.text && glimpsed.id === id) return next;
  Object.assign(glimpsed, { id, text: next, until: now + Math.max(3000, next.length * 40) });
  return next;
}

/** Why an agent asks although Auto is on. */
const whyAsked = ({ agent }) => (!view.auto || view.asks ? '' : view.agents.find(({ id }) => id === agent)?.autoMissing ? `${agentName(agent)} has no Auto here, so it asks` : `Auto is on. ${agentName(agent)} was not sure about this step`);

/** An answer without its length: what comes after the first lines opens. */
function answered(entry) {
  const all = entry.text.trim().split(/\n\s*\n/);
  let n = 1;
  const end = view.entries.slice(view.entries.indexOf(entry)).find(({ type }) => type === 'done' || type === 'person');
  // After a change the picture tells the most.
  const room = end?.changed?.length ? 0 : 320;
  while (n < all.length && all.slice(0, n + 1).join('').length < room) n += 1;
  const rest = all.slice(n).join('\n\n');
  // What it asks at its end has to be seen.
  if (end?.asks || rest.length < (room ? 120 : 1)) return make('div', { class: 'agent' }, formatted(entry.text));
  return make('div', { class: 'agent' }, formatted(all.slice(0, n).join('\n\n')), make('details', {}, make('summary', {}, 'More'), make('div', { class: 'agent' }, formatted(rest))));
}

const DRAW = {
  person: (entry) => make('div', { class: 'person' }, entry.points && make('small', {}, entry.points.map((one) => one.text || titleOf(one.graphic)).join(', ')), entry.given && make('small', {}, entry.given.join(', ')), entry.fresh && make('small', {}, entry.like ? `New graphic, like “${titleOf(entry.like)}”` : 'New graphic'), entry.versions && make('small', {}, threeOf(entry.versions)), entry.text),
  // While it works only what it says now, a sentence or two.
  agent: (entry, _open, last) => (last && view.state === 'working' ? make('div', { class: 'agent thought' }, formatted(glimpse(entry))) : answered(entry)),
  question: (entry, open) => make('div', { class: open ? 'question open' : 'question' },
    open && make('strong', {}, 'Waiting for your answer'),
    make('div', {}, entry.text, entry.may.length ? `. It may ${listOf(entry.may)}.` : '.'),
    entry.places.length > 0 && make('div', { class: 'places' }, entry.places.join('\n')),
    open && whyAsked(entry) && make('div', { class: 'did' }, whyAsked(entry)),
    open && entry.command && make('pre', {}, entry.command),
    open
      ? make('div', { class: 'answers' }, make('button', { class: 'first', onclick: () => act('answer', entry.id, 'allow') }, 'Allow once'), make('button', { onclick: () => act('answer', entry.id, 'refuse') }, 'Don’t allow'))
      : make('div', { class: 'did' }, { allow: 'Allowed once', until: 'Allowed until done', refuse: 'Not allowed' }[entry.answer] ?? 'Not answered'),
    more(entry.details)),
  asked,
  ran: (entry) => make('details', {}, make('summary', {}, entry.web ? 'Used the web' : entry.count ? `Ran ${entry.count} commands` : 'Ran a command'), make('pre', {}, entry.command || entry.details)),
  // Read along while it is thought. After that it is one line that opens.
  thought: (entry, _open, last) => (last && view.state === 'working'
    ? make('div', { class: 'thought' }, formatted(glimpse(entry)))
    : make('details', {}, make('summary', {}, 'What it thought'), make('div', { class: 'thought' }, formatted(entry.text)))),
  made: (entry) => make('img', { class: 'made', src: entry.picture, alt: `A picture that ${agentName(entry.agent)} made` }),
  done,
  fresh: (entry) => (entry.all ? make('div', { class: 'did' }, STAYS) : did(PEN, `New conversation with ${agentName(entry.agent)}. The graphics stay.`)),
  noticed: (entry) => did(PEN, `${entry.late ? 'Changed after the stop' : 'Changed outside Creator'}: ${listOf([...new Set([...entry.added, ...entry.removed, ...entry.changed].map((file) => titleOf(view.graphics.find((one) => file.startsWith(`${one.name}/`))?.name ?? file.split('/')[0])))])}`),
  forgot: (entry) => did(WARN, `${agentName(entry.agent)} started a new conversation and does not know the earlier one`),
  trouble,
  warned: (entry) => make('div', { class: 'done' }, did(WARN, entry.details ? entry.text : `${agentName(entry.agent)}: ${entry.text}`), entry.details && more(entry.details)),
};
const GO_ON = 'Go on in the window that opened';
const WORKING = { starting: 'Starting', working: 'Working', checking: 'Checking the graphics' };

/** Whether a graphic is only the start that its agent left. */
const begun = (graphic) => view.show?.tiles.some(({ name, state }) => name === graphic && state === 'bare');
/** The graphics on the picture. */
const pictured = () => (together ? layers().map((one) => one.name) : [shown]);

/** How it stands with the last message, for the picture: a change that is not finished must not look like the result. */
function standing() {
  const { state, entries, graphics } = view;
  const last = entries.findLast(({ type }) => type === 'done' || type === 'trouble' || type === 'person');
  const name = agentName((state === 'idle' ? last : null)?.agent ?? view.by ?? view.agent);
  if (state === 'waiting') return ['ask', `Not finished yet. ${name} waits for your answer`];
  const { made, all } = view.show?.count ?? {};
  if (WORKING[state]) {
    if (view.stops) return ['now', 'Stopped. Looking at what is there'];
    if (made < all) return ['now', `${made} of ${all} graphics made. ${name} is still working`];
    if (besides()) return ['now', `${name} is making “${placesNow()[0].title}”`];
    return ['now', current() ? `Not finished yet. ${name} is still working` : `${name} is working. It shows here when it is done`];
  }
  if (last?.type === 'done' && last.nothing && newest(last)) return ['bad', 'Nothing was made'];
  // Of several agents the last can have had only its fault.
  const answers = entries.slice(entries.findLastIndex(({ type }) => type === 'person')).map(({ id }) => id);
  const missing = view.unmade.filter(({ entry }) => answers.includes(entry));
  if (missing.length) return ['bad', `${listOf(missing.map(({ number }) => labelOf(number)))} not made`];
  if (last?.type === 'done' && asksOnly(last)) return ['ask', `${name} waits for your answer`];
  if (!graphics.length || blank) return [];
  if (!together && begun(shown)) return ['bad', 'Not finished'];
  // A finished message is done only when the files as they are now passed the check.
  const those = pictured().map((one) => view.checks[one]);
  const waits = those.find((how) => NOT_RUN[how]);
  const checked = those.includes('fault') ? ['bad', 'Needs attention: the check found a problem']
    : waits ? ['ask', notRun(waits)]
      : those.includes('owed') ? ['', 'Still to check']
        : null;
  const passed = those.every((how) => how === 'passed');
  // Without a message about it, as after an edit by hand of a template, there is still a word when the check passed.
  const alone = checked ?? (passed ? ['good', 'Checked, no problem found'] : []);
  if (!last || last.type === 'person') return alone;
  // What counts is the last message that changed the graphic on the picture. One that was undone does not.
  const ends = entries.filter((one) => one.type === 'done' && !undone(one)).reverse();
  if (!ends.length) return alone;
  const [latest] = ends;
  // This message came to nothing. Work that was cut off has a card, and one that took something away is seen.
  if (latest.end !== 'end_turn' && !latest.changed?.length && latest === last) return latest.end === 'interrupted' || latest.gone?.length || latest.rows?.length ? [] : ['', latest.step ? endOf(latest) : `${endOf(latest).replace(/\.$/, '')}. Nothing was changed`];
  const about = (together ? ends.find(({ changed = [] }) => changed.length) : lastOn(view, shown)) ?? ends.find(({ end }) => end === 'end_turn');
  if (!about) return alone;
  if (about.end !== 'end_turn' && (!about.changed || about.changed.length)) return ['bad', `Not finished. ${cutShort(about, agentName(about.agent))}`];
  return checked ?? (!passed ? ['', 'Not checked'] : made < all ? ['ask', `${made} of ${all} graphics made`] : ['good', 'Done']);
}
/** An agent makes a new graphic, and another one is on the picture. */
const besides = () => Boolean(current()) && placesNow().some(({ waits }) => !waits);
const offline = () => view.state !== 'checking' && !navigator.onLine;
const minutesSince = (time) => Math.floor((Date.now() - time) / 60_000);
/** For how many minutes nothing came from the agent. A file that changed is a sign of it too. */
const silent = () => (view.quiet ? minutesSince(Math.max(view.quiet, view.latest?.at ?? 0)) : 0);
/** What the agent does, in words that say what it is for. */
function doingWhat() {
  const { doing, about } = view;
  if (about?.file) return `looking at your picture “${about.file}”`;
  const title = about && view.show?.tiles.find(({ name }) => name === about.graphic)?.title;
  const say = title && { 'Changing files': `changing “${title}”`, 'Checking the graphic': `checking “${title}”`, 'Looking at a picture': `checking how “${title}” looks` }[doing];
  // Of which one it is nobody can tell, but it is its own.
  return say || (about && doing === 'Looking at a picture' ? 'checking how its work looks' : doing?.toLowerCase());
}
function doingNow() {
  const { state } = view;
  if (view.stops) return WORKING.checking.toLowerCase();
  if (offline()) return 'waits for the internet connection';
  const minutes = silent();
  if (minutes >= 2) return `nothing heard for ${minutes} minutes`;
  return (state !== 'checking' && doingWhat()) || WORKING[state].toLowerCase();
}
/** How long it works already, and what changed last. */
function soFar() {
  if (view.stops) return '';
  if (!offline() && silent() >= 2) return 'It can be thinking, or its connection is lost';
  const { since, latest, graphics, state } = view;
  const minutes = since ? minutesSince(since) : 0;
  if (!minutes) return '';
  // The line above names the graphic that the agent is at.
  const title = latest?.name !== view.about?.graphic && graphics.find(({ name }) => name === latest?.name)?.title;
  const ago = latest && (minutesSince(latest.at) ? `${minutesSince(latest.at)} min ago` : 'just now');
  return `${minutes} min on your message${latest && state === 'working' ? `. Last change${title ? `: “${title}”,` : ''} ${ago}` : ''}`;
}
function drawState() {
  const [how, text] = standing();
  const now = by('now');
  now.hidden = !WORKING[view.state];
  now.className = 'now';
  now.textContent = now.hidden ? '' : `${agentName(view.by ?? view.agent)}: ${doingNow()}`;
  now.title = now.textContent;
  // Beside the line that is read aloud: this one changes every minute.
  by('far').textContent = now.hidden ? '' : soFar();
  by('far').title = by('far').textContent;
  by('far').hidden = !by('far').textContent;
  by('state').hidden = !text;
  by('canvas').classList.toggle('making', (how === 'now' || how === 'ask') && !besides());
  by('starts').hidden = view.state !== 'idle';
  by('examples').hidden = view.state !== 'idle' || !view.agent;
  const next = here()?.waits && view.later.find(({ id }) => id === place.key);
  drawBuilding(view, together || blank === 'new' ? undefined : current(), { holds: Boolean(next) || view.state === 'waiting' || offline() || silent() >= 2, good: how === 'good' && (together || Boolean(view.entries.findLast(({ type }) => type === 'done')?.changed?.includes(shown))), next, comes: came !== null && came === shown, besides: besides() });
  came = null;
  drawReady(how);
  const copy = view.state === 'idle' && text ? withCopy(pictured().map((one) => view.kept[one])) : '';
  if (!fresh('state', how, text, copy)) return;
  by('state').className = how ?? '';
  by('state').replaceChildren(...({ good: [icon(CHECK)], bad: [icon(WARN)], ask: [icon(NOTE)] }[how] ?? []), text ?? '', ...(copy ? [make('small', {}, copy)] : []));
}

/** What the check of a graphic said, also while an agent works on another one: null when it did not run. */
const checkOf = (name) => {
  if (view.state === 'idle') return ['passed', 'fault'].find((how) => how === view.checks[name]) ?? null;
  const about = view.entries.findLast(({ type, checks }) => type === 'done' && checks?.some(({ graphic }) => graphic === name))?.checks.find(({ graphic }) => graphic === name);
  return !about || about.away ? null : about.ok ? 'passed' : 'fault';
};
/** Says over the picture that the work is done, and leads to it where another graphic is on the picture. */
function drawReady(how) {
  const { state, entries, graphics } = view;
  const ready = by('ready');
  if (state !== 'idle') { finished = true; ready.hidden = true; return; }
  const [name] = ready.hidden ? [] : [ready.dataset.name];
  // Seen, or gone.
  if (name && (shown === name || !graphics.some((one) => one.name === name))) ready.hidden = true;
  if (!finished) return;
  finished = false;
  const last = entries.findLast(({ type }) => type === 'done' || type === 'trouble');
  if (last?.type !== 'done' || last.end !== 'end_turn' || !last.changed?.length || last.asks) return;
  const other = !last.changed.includes(shown) && !together && graphics.find((one) => last.changed.includes(one.name));
  if (!other && how !== 'good') return;
  const bad = other && checkOf(other.name) !== 'passed';
  ready.replaceChildren(icon(bad ? WARN : CHECK), other ? `“${other.title}” ${!bad ? 'is done' : checkOf(other.name) ? 'needs attention' : 'is there, but not checked yet'}` : 'Done', ...(other ? [make('button', { type: 'button', class: 'first', onclick: () => { ready.hidden = true; lookAt(other.name); } }, 'Show it')] : []));
  ready.dataset.name = other ? other.name : '';
  ready.classList.toggle('passes', !other);
  ready.classList.toggle('bad', Boolean(bad));
  ready.hidden = false;
}
by('ready').addEventListener('animationend', ({ animationName }) => { if (animationName === 'passes') by('ready').hidden = true; });
above(by('morerules'), by('rules'));

// A lost connection tells nothing, so this looks by itself.
setInterval(() => { if (view) drawState(); }, 10_000);
for (const change of ['online', 'offline']) addEventListener(change, () => { if (view) drawState(); });

/** What an agent does in a project that is not on the screen. */
const WORK = { working: ['now', 'Working'], waiting: ['ask', 'Waits for your answer'], done: ['good', 'Done'], fault: ['bad', 'Needs attention'], unchecked: ['ask', 'Not checked yet'], unfinished: ['bad', 'Not finished'], failed: ['bad', 'Not finished'] };
const workOf = (work) => make('span', { class: `work ${WORK[work][0]}` }, WORK[work][1]);

// ── A new chat ──

const STAYS = 'Your graphics and project files stay. All agents start fresh. Earlier messages remain available to read.';
/** Where the chat of now begins: behind the line that a new one starts with. */
const chatFrom = () => view.entries.findLastIndex(({ type, all }) => type === 'fresh' && all) + 1;
let earlier = false; // whether the chats before this one are open to read
async function newChat() {
  earlier = false;
  if (await act('fresh')) by('message').focus();
}
function drawChats() {
  const from = chatFrom();
  // Before the first words there is nothing to leave behind.
  const can = view.entries.slice(from).some(({ type }) => type === 'person');
  by('chats').hidden = !can && !from;
  by('old').hidden = !from;
  by('old').ariaExpanded = String(earlier);
  by('old').textContent = earlier ? 'Hide earlier chats' : 'Earlier chats';
  by('anew').hidden = !can;
  by('freshly').hidden = !can || blank !== 'new';
  for (const id of ['anew', 'freshly']) {
    by(id).disabled = !view.renews;
    by(id).title = view.renews ? STAYS : 'Available when work finishes';
  }
}
by('old').addEventListener('click', () => {
  earlier = !earlier;
  draw();
  // They are read from their end.
  if (earlier) drawn.get(view.entries[chatFrom() - 1].id)?.element?.scrollIntoView({ block: 'end' });
  else by('talk').scrollTop = by('talk').scrollHeight;
});
for (const id of ['anew', 'freshly']) by(id).addEventListener('click', newChat);

const drawn = new Map();
/** The messages whose steps the person opened, by the first step. */
const unfoldedSteps = new Set();
/** What an agent thought, said and ran on its way, by entry: the first and the last of each piece of work, and whether that
 *  piece goes on `now`. Its last words are the answer and no step. */
function stepsIn(entries) {
  const found = new Map();
  let part = [];
  const end = (now) => {
    const answer = now ? null : part.findLast(({ type }) => type === 'agent');
    const those = part.filter((entry) => entry !== answer);
    for (const entry of those) found.set(entry, { first: those[0], last: those.at(-1), now });
    part = [];
  };
  for (const entry of entries) {
    if (['agent', 'thought', 'ran'].includes(entry.type)) part.push(entry);
    else if (['person', 'done', 'trouble', 'fresh'].includes(entry.type)) end(false);
  }
  end(['starting', 'working', 'waiting'].includes(view.state));
  return found;
}
function drawTalk() {
  drawChats();
  const talk = by('talk');
  const atEnd = talk.scrollHeight - talk.scrollTop - talk.clientHeight < 60;
  let place = 0;
  const titles = view.graphics.map((one) => one.title);
  const all = earlier ? view.entries : view.entries.slice(Math.max(0, chatFrom() - 1));
  const steps = stepsIn(all);
  const put = (element) => {
    if (talk.children[place] !== element) talk.insertBefore(element, talk.children[place] ?? null);
    place += 1;
  };
  for (const entry of all) {
    const part = steps.get(entry);
    if (part?.first === entry && !part.now) {
      const key = `steps ${entry.id}`;
      if (!drawn.has(key)) drawn.set(key, { key, element: make('button', { class: 'fold', type: 'button', onclick: () => { if (!unfoldedSteps.delete(entry.id)) unfoldedSteps.add(entry.id); draw(); } }) });
      const { element } = drawn.get(key);
      element.textContent = unfoldedSteps.has(entry.id) ? 'Hide how it was made' : 'How it was made';
      element.ariaExpanded = String(unfoldedSteps.has(entry.id));
      put(element);
    }
    if (part && (part.now ? part.last !== entry : !unfoldedSteps.has(part.first.id))) continue;
    const open = view.waiting.includes(entry.id);
    // A fault that ended a message is followed by the summary of that message.
    const [before, end] = view.entries.slice(-2);
    const last = entry === view.entries.at(-1) || (entry === before && entry.type === 'trouble' && end.end === 'failed');
    // A picture never changes, and it is long.
    const { picture: _, ...told } = entry;
    const key = JSON.stringify([told, open, last && view.state, titles, undone(entry), entry.type === 'done' && newest(entry) && [view.state, view.show?.rest, view.cannot, view.graphics.map(({ name, panel, version }) => [name, Boolean(panel), Boolean(version)])], entry.checks?.some(({ away }) => away) && [view.checks, view.kept], entry.type === 'trouble' && last && [dismissed.has(entry.id), signing, since.get(entry.agent), view.agents.map(({ id, signedIn, problem, pays }) => [id, signedIn, problem, pays])], open && [view.auto, view.asks, view.agents.find(({ id }) => id === entry.agent)?.autoMissing], (entry.unmade || entry.nothing) && [view.state, view.unmade, newest(entry), view.agents.map(({ id, problem, signedIn }) => [id, problem, signedIn])]]);
    let was = drawn.get(entry.id);
    if (was?.key !== key) {
      // What a person opened stays open while the text grows.
      const unfolded = was?.element?.querySelector?.('details')?.open;
      // The question itself stands beside the picture.
      const element = (open ? did(NOTE, 'Waiting for your answer', 'ask') : DRAW[entry.type]?.(entry, open, last)) ?? null;
      if (unfolded && element?.querySelector('details')) element.querySelector('details').open = true;
      if (was?.element) { if (element) was.element.replaceWith(element); else was.element.remove(); }
      drawn.set(entry.id, was = { key, element });
    }
    if (!was.element) continue;
    put(was.element);
  }
  while (talk.children[place]) talk.children[place].remove();
  // What is written while the agent works. After a stop it waits until the person sends it.
  for (const { id, text, material, versions, fresh: another, like, held, again } of view.later) {
    const back = async () => {
      const of = project;
      const was = await act('back', id);
      if (was && of !== project) { keepFor(of, was); return was; }
      if (was) by('message').value = [was, by('message').value].filter(Boolean).join('\n');
      if (was && versions) {
        const gone = Array.isArray(versions) && versions.find((one) => view.former[one.agent]);
        // One that was tried again is no set of three.
        if (!Array.isArray(versions) || versions.length === 3) wantVersions(true, gone ? null : versions);
        if (gone) say({ kind: 'waiting', title: `${view.former[gone.agent]} makes no versions any more`, body: 'Choose again who makes each one' });
      }
      if (was && another) { clear(); likes = like && view.graphics.some(({ name }) => name === like) ? like : null; drawLook(); }
      return was;
    };
    talk.append(make('div', { class: 'person later' }, make('button', { title: 'Take it back', ariaLabel: 'Take it back', onclick: back }, '×'),
      // After a stop or a fault nothing goes by itself.
      held && make('button', { onclick: () => act('sendwaiting', id) }, 'Send'), material?.names.length > 0 && make('small', {}, material.names.join(', ')), again && make('small', {}, ['Not finished in the earlier chat', material?.gone?.length && `Add again: ${material.gone.join(', ')}`].filter(Boolean).join('. ')), another && make('small', {}, like ? `New graphic, like “${titleOf(like)}”` : 'New graphic'), versions && make('small', {}, threeOf(versions)), text));
  }
  if (atEnd) talk.scrollTop = talk.scrollHeight;
}

// ── Picture ──

const frames = new Map(); // by graphic: { element, src, origin, ready }
const panels = new Map();
const current = () => view?.graphics.find((one) => one.name === shown) ?? null;
/** The chosen graphics, which "Show together" puts on the picture at once. */
const layers = () => view.graphics.filter(({ name }) => picks.isChosen(name));
/** Why they cannot be there at once, or null. */
const apart = (those) => (those.some(({ width, height }) => width !== those[0].width || height !== those[0].height) ? 'These have different shapes' : null);

/** Keeps one frame for each wanted page. A page whose address changed loads again in its frame. */
function keep(host, kept, wanted) {
  for (const [name, { element }] of kept) if (!wanted.some((one) => one.name === name)) { element.remove(); kept.delete(name); }
  for (const { name, title, origin, src } of wanted) {
    const was = kept.get(name);
    if (was) was.element.title = title;
    if (was?.src === src) continue;
    const element = was?.element ?? make('iframe', { title });
    if (!was) {
      element.setAttribute('sandbox', 'allow-scripts allow-same-origin');
      element.setAttribute('allow', 'autoplay');
      host.append(element);
    }
    element.src = src;
    kept.set(name, { element, src, origin, ready: false });
  }
}

/** Who made a version, when several agents made them. */
const madeBy = (name) => view.entries.findLast(({ maker, changed }) => maker && changed.includes(name))?.maker;

function tile(title, src, pressed, onclick) {
  const button = make('button', { title, onclick }, make('i', {}, src && make('img', { src, alt: '' })), make('span', {}, title));
  button.setAttribute('aria-pressed', String(pressed));
  return button;
}

/** The row is one place for the keyboard, however many pictures it has: Tab goes to one of them, its box and its bin, and then
 *  to the plus. The arrow keys go from picture to picture. */
const placesIn = () => [...by('strip').querySelectorAll('.t, button:not(#another)')].filter((one) => one.matches('.t') || !one.closest('.t'));
const partsOf = (place) => (place.matches('button') ? [place] : [...place.querySelectorAll('button, input')]);
function oneStop(at = by('strip').querySelector('[aria-pressed=true]')) {
  const places = placesIn();
  const here = places.find((place) => place.contains(at)) ?? places[0];
  for (const place of places) for (const part of partsOf(place)) part.tabIndex = place === here ? 0 : -1;
}
by('strip').addEventListener('focusin', ({ target }) => {
  if (target.id !== 'another') oneStop(target);
  // Not after a press with the mouse: the picture would move away from under it.
  if (target.matches(':focus-visible')) (target.closest('.t') ?? target).scrollIntoView({ block: 'nearest', inline: 'nearest' });
});
by('strip').addEventListener('keydown', (event) => {
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
  const all = [...placesIn(), by('another')];
  const at = all.findIndex((one) => one.contains(event.target));
  const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: all.length - 1 }[event.key];
  if (at < 0 || to === undefined) return;
  event.preventDefault();
  if (all[to]) partsOf(all[to])[0].focus();
});
inOrder(by('strip'), () => view.state === 'idle', (graphic, before) => act('arrange', graphic, before));

const repair = (name) => `The graphic “${name}” cannot be shown. Repair it.`;
/** A place in the show whose graphic is not made yet. */
const planned = ({ title }) => make('div', { class: 'planned', title: 'Not made yet' }, make('i'), make('span', {}, title));
/** A place of the show in the row, and with `name` one that can be moved (order.mjs). */
const placed = (element, { title }, name) => { element.dataset.place = title; if (name) element.dataset.moves = name; return element; };
/** A graphic without a picture is still there. A click gets the words ready that ask for its repair. */
const broken = ({ name, why }) => make('button', { class: 'broken', title: why, onclick: () => draft(repair(name)) }, make('i', {}, icon(WARN), 'Cannot be shown'), make('span', {}, name));

/** The empty canvas has a place beside the graphics, so that it is seen where they went. */
const openPlace = () => {
  const place = make('div', { class: 'planned' }, make('i'), make('span', {}, 'New graphic'));
  place.setAttribute('aria-current', 'true');
  return place;
};

const lastMessage = () => view.entries.findLast(({ type }) => type === 'person')?.id ?? null;
/** What the person chose stays on the picture for as long as the agent works or has a message waiting. */
const stay = () => { if (view.state !== 'idle') stays = true; };

/** The places of the graphics that are still being made, and of those whose message waits for its turn. */
function placesNow() {
  if (!view?.project) return [];
  const { show, later, asked, entries } = view;
  const text = entries.find(({ id }) => id === asked)?.text ?? null;
  return [
    ...(show?.tiles ?? []).filter(({ state }) => state === 'making').map(({ name, title }) => ({ key: name, title: /-version-\d+$/.test(name) ? titleOf(name) : title, text })),
    ...(show?.awaited ? [{ key: 'asked', title: 'New graphic', text }] : []),
    ...later.filter(({ fresh: another, held }) => another && !held).map((one) => ({ key: one.id, title: 'New graphic', text: one.text, waits: true })),
  ];
}
/** The one of them that is on the picture. */
const here = () => (place ? placesNow().find(({ key }) => key === place.key) ?? null : null);
/** Follows a place from the message to the graphic, which takes it when it is done. */
function followPlace() {
  if (!place || here()) return;
  const { key, text } = place;
  if (view.graphics.some(({ name }) => name === key)) { place = blank = null; shown = came = key; return; }
  const all = placesNow();
  const next = all.find((one) => one.text === text && !one.waits) ?? all.findLast((one) => one.text === text);
  // The message that was just sent is not in the conversation yet.
  if (next) { place = { key: next.key, text }; blank = null; } else if (view.state === 'idle' && !(view.entries.length <= place.after)) { place = null; blank = 'sent'; } else blank = 'sent';
}
function lookAt(name) {
  together = false;
  place = blank = null;
  shown = name;
  stay();
  select(null);
  draw();
}
/** The one whose fields stand below the picture while several are on it. */
function lookAtFirst(name) {
  place = blank = null;
  shown = name;
  stay();
}
function lookAtPlace({ key, text }) {
  together = false;
  shown = blank = null;
  place = { key, text };
  stay();
  points = [];
  select(null);
  draw();
}

/** Above the row: what is chosen there, and what a person can do with it. */
function drawPicked(chosen, several) {
  const { graphics } = view;
  const place = by('choice');
  place.hidden = graphics.length < 2;
  const no = several && apart(chosen);
  if (!fresh('choice', graphics.length, chosen.map(({ name }) => name), no, together, view.state === 'idle') || place.hidden) return;
  const { activeElement } = document;
  const held = place.contains(activeElement) ? activeElement.id : null;
  const press = (id, text, onclick, more = {}) => make('button', { type: 'button', id, class: 'quiet', onclick, ...more }, text);
  const how = `Tick or ${picks.HOLD}-click pictures to choose several`;
  place.replaceChildren(...flat([
    chosen.length ? make('b', {}, `${chosen.length} chosen`) : make('span', {}, how),
    several && press('together', 'Show together', () => { together = !together; select(null); draw(); }, { class: '', ariaPressed: String(together), disabled: Boolean(no), title: no || '' }),
    chosen.length < graphics.length && press('pickall', 'Select all', () => picks.choose(graphics.map(({ name }) => name))),
    chosen.length > 0 && press('pickbin', 'Remove', () => throwAway(chosen.map(({ name }) => name)), { disabled: view.state !== 'idle', title: view.state === 'idle' ? '' : 'The agent is still working' }),
    chosen.length > 0 && press('picknone', 'Clear', () => picks.choose(null)),
  ]));
  if (held) (by(held) ?? place.querySelector('button'))?.focus();
}

function drawPicture() {
  const { graphics, opening } = view;
  if (!opening) picks.follow(view);
  followPlace();
  // One that was not there before comes to the front, but not while the project is still being opened.
  const names = graphics.map((one) => one.name);
  const added = !opening && seen?.length && names.find((name) => !seen.includes(name));
  // Until the person chose one while the agent works. Then it stays until all is done and another message comes.
  if (stays === true && view.state === 'idle' && !view.later.some((one) => !one.held)) stays = lastMessage();
  const held = stays === true || (stays !== null && stays === lastMessage());
  if (added && !(together && picks.isChosen(added)) && (place || blank === 'sent' ? !here() : !held)) { if (place || blank) came = added; place = blank = null; shown = added; together = false; select(null); }
  // So does one that a message changed, once, when the message is through.
  const through = view.entries.findLast((one) => one.type === 'done');
  if (!opening && view.state === 'idle' && (through?.id ?? null) !== brought) {
    const changed = (through?.changed ?? []).filter((name) => names.includes(name));
    if (brought !== undefined && !added && !place && !held && changed.length && !(together ? changed.some(picks.isChosen) : changed.includes(shown))) { shown = changed[0]; together = false; select(null); }
    brought = through?.id ?? null;
  }
  // What came by a template, a file or an undo is not news.
  if (!opening && seen) for (const name of names) if (!seen.includes(name) && (view.state !== 'idle' || through?.changed?.includes(name))) unseen.add(name);
  if (!opening) seen = names;
  // The one that was open here before is waited for.
  const making = placesNow();
  if (shown || (!graphics.length && !making.length && !place)) blank = null;
  if (!blank && !place && !graphics.some((one) => one.name === shown) && !(opening && shown)) {
    shown = graphics[0]?.name ?? null;
    if (!shown && making.length) place = { key: making[0].key, text: making[0].text };
    select(null);
  }
  if (!opening && shown && fresh('looked', project, shown)) void creator.do('shown', project, shown).catch(() => { /* the next start shows the first one */ });
  const layered = layers();
  const several = layered.length > 1;
  if (!several || apart(layered)) together = false;
  if (together && !picks.isChosen(shown)) lookAtFirst(layered[0].name);
  const graphic = current();
  by('empty').hidden = Boolean(graphic);
  by('empty').querySelector('p').textContent = blank === 'new' ? 'The new graphic appears here.' : here()?.waits ? 'This one starts when the one before it is done.' : view.state === 'idle' ? 'Your graphics appear here.' : 'Your graphic shows here when it is done. That often takes 5 to 10 minutes.';
  for (const id of ['room', 'fields', 'large']) by(id).hidden = !graphic;
  if (!graphic) large = false;
  drawLarge();
  by('versions').hidden = Boolean(graphic?.elsewhere);
  if (by('versions').hidden && versions) wantVersions(false);
  by('message').placeholder = view.entries.some(({ id, list }) => list && view.waiting.includes(id)) ? 'What should change in the list?' : blank === 'new' ? 'Describe the new graphic' : 'Describe a graphic or a change';
  const { cannot, show } = view;
  const places = show?.tiles ?? [];
  const last = view.state === 'idle' ? view.entries.findLast(({ type }) => type === 'done' || type === 'person') : null;
  unseen.delete(shown);
  const ended = [...last?.type === 'done' && last.end === 'end_turn' && !undone(last) ? last.changed ?? [] : [], ...unseen];
  drawPicked(layered, several);
  drawLook();
  if (fresh('strip', view.unmade, shown, together, picks.choice(), blank, place?.key, making, ended.map((name) => [name, checkOf(name)]), view.entries.filter(({ maker }) => maker).map(({ maker, changed }) => [maker, changed]), graphics.map(({ elsewhere: _, ...one }) => one), cannot, show, view.state)) {
    const pictured = (one) => {
      const button = tile(one.version ? versionOf(one) : one.title, one.thumbnail, together ? picks.isChosen(one.name) : one.name === shown, (event) => {
        // After the mouse, the space bar plays the picture. By key the small one keeps the keyboard.
        if (event.detail) event.currentTarget.blur();
        if (picks.holds(event) && graphics.length > 1) picks.also(one.name, shown); else lookAt(one.name);
      });
      button.id = `see-${one.name}`;
      const how = ended.includes(one.name) && checkOf(one.name);
      if (how) button.firstChild.append(how === 'fault' ? make('b', { class: 'bad', title: 'Needs attention' }, icon(WARN)) : make('b', { title: 'Done' }, icon(CHECK)));
      const mark = begun(one.name) ? 'Not finished' : show?.twice?.includes(one.title) && 'Same name twice';
      if (mark) button.append(make('small', {}, mark));
      const maker = one.version && madeBy(one.name);
      if (maker) button.append(make('small', { class: 'by' }, maker));
      const tick = graphics.length > 1 && make('input', { type: 'checkbox', class: 'tick', id: `pick-${one.name}`, checked: picks.isChosen(one.name), title: 'Choose', ariaLabel: `Choose ${button.title}`, onchange: () => picks.toggle(one.name) });
      const bin = one.name !== '.' && make('button', { type: 'button', class: 'bin', id: `bin-${one.name}`, disabled: view.state !== 'idle', title: view.state === 'idle' ? 'Remove' : 'The agent is still working', ariaLabel: `Remove ${button.title}`, onclick: () => throwAway([one.name]) }, icon(BIN));
      const whole = make('div', { class: 't' }, ...flat(button, tick, bin));
      whole.dataset.of = one.name;
      return whole;
    };
    const lacking = ({ entry, number, why, agent }) => make('div', { class: 't lack', title: `${agentName(agent)}: ${why}` }, make('i', {}, icon(WARN), 'Not made'), make('span', {}, labelOf(number)), make('small', { class: 'by' }, agentName(agent)),
      make('button', { type: 'button', class: 'again', onclick: ({ target }) => once(target, 'resend', entry, number) }, 'Try again'),
      make('button', { type: 'button', class: 'bin', title: 'Leave it', ariaLabel: `Leave out ${labelOf(number)}`, onclick: () => act('letgo', entry, number) }, '×'));
    const held = by('strip').contains(document.activeElement) ? document.activeElement.id : null;
    by('strip').classList.toggle('choosing', picks.howMany() > 0);
    const inWork = (one) => {
      const button = make('button', { class: one.waits ? 'waits' : 'making', title: one.text ?? '', onclick: () => lookAtPlace(one) }, make('i'), make('span', {}, one.title), make('small', {}, one.waits ? 'Next' : 'Being made'));
      button.setAttribute('aria-pressed', String(one.key === place?.key));
      return button;
    };
    by('strip').replaceChildren(...places.flatMap((place) => {
      const [now] = making.filter(({ key }) => key === place.name);
      if (now) return [placed(inWork(now), place)];
      const one = graphics.find(({ name }) => name === place.name);
      if (!one) return [placed(planned(place), place)];
      const those = view.unmade.filter(({ base }) => one.name === base || one.name.startsWith(`${base}-version-`));
      if (!one.version && !those.length) return [placed(pictured(one), place, one.name)];
      // The versions of one design stand together, in the place of the first, with those that were not made.
      const set = one.version ? one.version.all.map((name) => graphics.find((other) => other.name === name)).filter(Boolean) : [one];
      if (set[0] !== one) return [];
      const numberOf = ({ name, version }) => version?.number ?? Number(/-version-(\d+)$/.exec(name)?.[1] ?? 0);
      const all = [...set.map((each) => [numberOf(each), pictured(each)]), ...those.map((each) => [each.number, lacking(each)])].sort(([a], [b]) => a - b);
      return [placed(make('div', { class: 'set', role: 'group', ariaLabel: `Versions of ${one.title}` }, all.map(([, element]) => element)), place, one.name)];
    }), ...making.filter(({ key }) => !places.some(({ name }) => name === key)).map(inWork), ...cannot.map(broken), ...(!graphic && !here() ? [openPlace()] : []),
    make('button', { type: 'button', id: 'another', ariaLabel: 'New graphic', title: 'New graphic', onclick: clear }, make('i', {}, icon('M8 3v10M3 8h10'))));
    oneStop();
    if (held) by(held)?.focus();
  }
  // A long show does not fit, and the one on the picture is seen in it too.
  if (fresh('front', shown, blank, place?.key)) by('strip').querySelector('[aria-pressed=true], [aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  const drawn = together ? layered : graphics.filter((one) => one === graphic);
  // The part after the question mark only makes the frame load again when files changed.
  keep(by('picture'), frames, drawn.map((one) => ({ ...one, src: `${one.address}?v=${one.stamp}` })));
  keep(by('panels'), panels, drawn.filter((one) => one.panel).map((one) => ({ ...one, src: `${one.origin}/controlpanel.html?v=${one.panelStamp}` })));
  for (const [name, { element }] of panels) element.classList.toggle('behind', name !== shown);
  drawCues(act, graphic?.panel ? show?.cues : {}, shown, (name) => panels.has(name));
  roomForPanel();
  by('whose').hidden = !together;
  by('whose').textContent = graphic?.title ?? '';
  by('glass').hidden = !together;
  fit();
}

function drawLarge() {
  document.body.classList.toggle('large', large);
  by('large').ariaPressed = String(large);
  by('large').title = large ? 'Back to the usual size (Esc)' : 'Large picture';
}
const setLarge = (on) => { large = on; drawLarge(); };

/** An empty canvas for the next graphic. The others stay in the strip, and the chat goes on. */
function clear() {
  before = shown ?? before;
  likes = null;
  blank = 'new';
  shown = place = null;
  together = false;
  // What the agent still works on does not take its place.
  stay();
  points = [];
  select(null);
  draw();
  by('message').focus();
}

/** Asks before something goes. The way back is the button that the keyboard is on. */
function sure(what, how, yes) {
  by('surewhat').textContent = what;
  by('surehow').textContent = how;
  by('sureyes').textContent = yes;
  const box = by('sure');
  box.returnValue = '';
  box.showModal();
  return new Promise((resolve) => { box.addEventListener('close', () => resolve(box.returnValue === 'yes'), { once: true }); });
}
/** Removes graphics once the person said yes, and offers them back. */
async function throwAway(names) {
  const those = view.graphics.filter(({ name }) => names.includes(name));
  if (!those.length) return;
  const called = those.length > 1 ? `${those.length} graphics` : `“${calledOf(those[0])}”`;
  const of = project;
  if (!await sure(`Remove ${called}?`, `${those.length > 1 ? `${listOf(those.map((one) => `“${calledOf(one)}”`))}. ` : ''}Undo brings ${those.length > 1 ? 'them' : 'it'} back.`, 'Remove') || of !== project) return;
  const gone = await act('remove', those.map(({ name }) => name));
  if (!gone?.at) return;
  say({ kind: 'done', title: `${called} removed` }, undefined, { name: 'Undo', press: () => { if (of === project) void act('undo', gone.at); } });
}
/** Keeps one version under the name that they share. */
async function keepOnly(one) {
  const { name, version } = one;
  const others = version.all.length - 1;
  if (!await sure(`Keep only ${versionOf(one)}?`, `The other ${others > 1 ? `${others} go` : 'one goes'}. Undo brings ${others > 1 ? 'them' : 'it'} back.`, 'Keep only this')) return;
  const kept = await act('keepversion', name);
  if (!kept || !view.graphics.some((one) => one.name === kept)) return;
  shown = kept;
  draw();
}

// ── The look of a new graphic ──

/** The graphic whose look the next one takes over, or null for a look of its own. It counts for one message. */
let likes = null;
/** The one that was on the picture before the empty canvas. */
let before = null;
const likable = () => (view.project && blank === 'new' ? view.graphics.filter(({ name, elsewhere }) => !elsewhere && !begun(name)) : []);
function drawLook() {
  const those = likable();
  if (likes && !those.some(({ name }) => name === likes)) likes = null;
  const one = those.find(({ name }) => name === (likes ?? before)) ?? those[0];
  by('look').hidden = !those.length;
  if (!fresh('look', likes, one?.name, those.map(({ name, title }) => [name, title])) || !one) return;
  by('newlook').ariaChecked = String(!likes);
  by('likelook').ariaChecked = String(Boolean(likes));
  by('likelook').textContent = likes && those.length > 1 ? 'Like' : `Like “${calledOf(one)}”`;
  by('likewhich').hidden = !likes || those.length < 2;
  by('likewhich').replaceChildren(...those.map((each) => make('option', { value: each.name, selected: each.name === one.name }, calledOf(each))));
}
by('newlook').addEventListener('click', () => { likes = null; drawLook(); by('message').focus(); });
by('likelook').addEventListener('click', () => { likes ??= (likable().find(({ name }) => name === before) ?? likable()[0])?.name ?? null; drawLook(); by('message').focus(); });
by('likewhich').addEventListener('change', ({ target }) => { likes = target.value; drawLook(); });

/** How high the controls of each graphic were, so that one chosen again has its room at once. */
const heights = new Map();
const heightOf = (name) => `${project}/${name}`;
let roomLater = null;
function giveRoom() {
  clearTimeout(roomLater);
  roomLater = null;
  const height = heights.get(heightOf(shown));
  if (height) by('panels').style.setProperty('--panel', `${height}px`);
}
/** The controls tell their height a moment after the graphic was chosen. The tabs above them don't move from under a mouse that
 *  is about to press one. It can leave them unheard, because the picture is a page of its own, so they wait no longer than that. */
function roomForPanel() {
  if (by('side').matches(':hover')) roomLater ??= setTimeout(giveRoom, 1500); else giveRoom();
}
by('side').addEventListener('mouseleave', giveRoom);

let scale = 1;
function fit() {
  const drawn = view?.graphics.filter((one) => frames.has(one.name)) ?? [];
  if (!drawn.length) return;
  const [full, tall] = ['width', 'height'].map((side) => Math.max(...drawn.map((one) => one[side])));
  const { clientWidth, clientHeight } = by('room');
  scale = Math.max(0.02, Math.min(clientWidth / full, clientHeight / tall));
  const [width, height] = [full * scale, tall * scale];
  Object.assign(by('picture').style, { width: `${width}px`, height: `${height}px`, left: `${(clientWidth - width) / 2}px`, top: `${(clientHeight - height) / 2}px` });
  drawn.forEach((one, i) => {
    // Never moved in the page to be in front: that would load it again.
    Object.assign(frames.get(one.name).element.style, { width: `${one.width}px`, height: `${one.height}px`, transform: `scale(${scale})`, zIndex: i });
    tell(one.name, { scale });
  });
  placeBar();
  nameSelected();
}
function tell(name, message) {
  const frame = frames.get(name);
  if (frame?.ready) frame.element.contentWindow?.postMessage({ noacgPreview: 1, ...message }, frame.origin);
}

// The graphic's side of this is in the preview (cli/src/preview/frame.ts).
window.addEventListener('message', ({ source, origin, data }) => {
  const [under, panel] = [...panels].find(([, one]) => one.element.contentWindow === source) ?? [];
  if (panel) {
    if (origin === panel.origin && data?.creatorBoxes) boxesAgain(under);
    if (origin === panel.origin && data?.creatorValues) void act('values', origin, data.creatorValues);
    if (origin === panel.origin && Number.isFinite(data?.creatorPanel)) { heights.set(heightOf(under), data.creatorPanel); roomForPanel(); }
    return;
  }
  const [name, frame] = [...frames].find(([, one]) => one.element.contentWindow === source) ?? [];
  // The code of a stranger can say that somebody clicked on it. Then the person did something just now, and not in a field.
  const byHand = () => !view.graphics.some((one) => one.name === name && one.elsewhere) || (navigator.userActivation.isActive && [frame.element, document.body].includes(document.activeElement));
  if (frame && origin === frame.origin && Array.isArray(data?.creatorBox)) return byHand() ? void drag(data.creatorBox, data.end === true && [name]) : undefined;
  if (!frame || origin !== frame.origin || data?.noacgPreview !== 1) return;
  heard(name, data);
  if (data.ready) {
    frame.ready = true;
    tell(name, { scale, select: selected?.graphic === name ? selected.selector : null });
    if (selected?.graphic === name) void readAbout();
  }
  if (!data.seen) return;
  frame.onAir = data.seen.live?.onAir === true;
  const now = data.seen.selected;
  if (data.acted) {
    if (now && !byHand()) return;
    // So that Ctrl+Z after a click on the picture is Creator's undo.
    frame.element.blur();
    window.focus();
    if (now) void pick({ graphic: name, selector: String(now.selector), text: String(now.text), box: now.box });
    else void letGo(name);
  } else if (now && selected?.graphic === name && now.selector === selected.selector) {
    // A text that changed by itself can be a clock, which nobody can type into.
    const changed = selected.text !== String(now.text);
    Object.assign(selected, { box: now.box, text: String(now.text) });
    if (changed && !by('text').hidden && document.activeElement !== by('text')) void readAbout();
    nameSelected();
    placeBar();
  }
});

// Several graphics lie on top of each other, each as large as the picture. The program finds the one
// that shows something at this place, and clicks there.
let from = null; // where a drag over the glass began
let dragged = false;
const boxTo = ({ clientX, clientY }) => { const { left, top } = by('glass').getBoundingClientRect(); return [...from, (clientX - left) / scale, (clientY - top) / scale]; };
by('glass').addEventListener('pointerdown', ({ offsetX, offsetY, button }) => { dragged = false; from = button === 0 ? [offsetX / scale, offsetY / scale] : null; });
by('glass').addEventListener('pointermove', (event) => {
  if (!from) return;
  const box = boxTo(event);
  if (!dragged && Math.hypot(box[2] - box[0], box[3] - box[1]) * scale < 5) return;
  if (!dragged) by('glass').setPointerCapture(event.pointerId);
  dragged = true;
  void drag(box, false);
});
by('glass').addEventListener('pointerup', (event) => { if (from && dragged) void drag(boxTo(event), layers().map((one) => one.name)); from = null; });
by('glass').addEventListener('click', async ({ offsetX, offsetY }) => {
  if (dragged) return;
  const name = await act('click', layers().map((one) => one.name).reverse(), offsetX / scale, offsetY / scale);
  if (!name) { points = []; return select(null); }
  if (name !== shown) { shown = name; draw(); }
});

// ── Selecting and editing by hand ──

/** A box drawn over the picture selects what lies whole in it.
 *  @param {number[]} box two corners, in the graphic's own pixels
 *  @param {string[]|false} names the graphics to look in, once the box is done */
async function drag([a, b, c, d], names) {
  const [left, top, right, bottom] = [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)];
  by('box').hidden = Boolean(names);
  Object.assign(by('box').style, { left: `${left * scale}px`, top: `${top * scale}px`, width: `${(right - left) * scale}px`, height: `${(bottom - top) * scale}px` });
  if (!names) return;
  const parts = await act('within', names, [left, top, right, bottom]) ?? [];
  const next = parts.at(-1) ?? null;
  if (next && next.graphic !== shown) { shown = next.graphic; draw(); }
  select(next);
  points = parts.slice(0, -1);
  if (next) tell(next.graphic, { select: next.selector });
  nameSelected();
  placeBar();
}

const same = (a, b) => Boolean(a && b) && a.graphic === b.graphic && a.selector === b.selector;
let about = null; // what can be edited of the selected part
/** Selects a part. With Ctrl or Shift the one before it stays with the message. */
async function pick(next) {
  const before = selected;
  select(next);
  const more = await creator.do('more', next.graphic).catch(() => false);
  points = more ? [...points, before].filter((one) => one && !same(one, next)) : [];
  nameSelected();
  placeBar();
}
/** A click on empty ground, or on the selected part once more. Without Ctrl nothing stays selected. */
async function letGo(name) {
  if (!await creator.do('more', name).catch(() => false)) points = [];
  select(null);
}
function select(next) {
  const again = same(next, selected);
  if (selected && selected.graphic !== next?.graphic) tell(selected.graphic, { select: null });
  selected = next;
  if (!again) about = null;
  nameSelected();
  if (selected) void readAbout();
  placeBar();
}

function nameSelected() {
  const all = [...points, selected].filter(Boolean);
  // The selected one has its frame from the preview. The others get theirs here.
  by('marks').replaceChildren(...points.filter(({ box }) => box).map(({ box }) => { const mark = make('i'); Object.assign(mark.style, { left: `${box.x * scale}px`, top: `${box.y * scale}px`, width: `${box.width * scale}px`, height: `${box.height * scale}px` }); return mark; }));
  by('points').hidden = !all.length;
  if (!fresh('points', all.map(({ graphic, selector, text }) => [graphic, selector, text]))) return;
  by('points').replaceChildren(...all.map((one) => make('button', {
    type: 'button', class: 'chip', title: `Take this part out of the message. ${navigator.platform.startsWith('Mac') ? 'Cmd' : 'Ctrl'} and a click on another part adds it`,
    onclick: () => { if (same(one, selected)) select(null); else { points = points.filter((other) => other !== one); nameSelected(); placeBar(); } },
  }, `${one.text || 'Selected part'} ×`)));
}

let chosen = null; // the size that somebody chose, until the graphic shows it
let reads = 0;
async function readAbout() {
  const [at, mine] = [selected, reads += 1];
  let now = await creator.do('about', at.graphic, at.selector).catch(() => null);
  if (!same(selected, at) || mine !== reads) return;
  // The graphic loads again, and is asked anew once it is there. What is known of it stays until then.
  if (!now && about) return;
  // Measured before the graphic had the size that was chosen just now, or while it loads: the next press goes on
  // from the chosen one.
  const holds = chosen && same(chosen, at) && (chosen.saving || Date.now() < chosen.until || view.undo === `Size: ${chosen.size}`);
  if (now && holds && now.size !== chosen.size) now = { ...(now.size ? now : about ?? now), size: chosen.size };
  else chosen = null;
  about = now;
  if (now) {
    const text = by('text');
    text.hidden = now.text === null || now.text === '';
    if (document.activeElement !== text) text.value = now.text ?? '';
    text.dataset.was = now.text ?? '';
    by('typeface').replaceChildren(...[...new Set([now.typeface, ...now.typefaces])].filter(Boolean).map((name) => make('option', { value: name, selected: name === now.typeface }, name)));
    for (const id of ['smaller', 'larger']) by(id).disabled = !now.size;
    by('color').disabled = !now.color;
    if (now.color && document.activeElement !== by('color')) by('color').value = now.color;
  }
  placeBar();
}

function placeBar() {
  const bar = by('bar');
  const words = Boolean(selected?.text);
  // One part at a time. Several go into a message.
  bar.hidden = !selected || points.length > 0 || !about || !words || view.state !== 'idle';
  if (bar.hidden) return;
  const picture = by('picture');
  const { x, y, height } = selected.box;
  const above = picture.offsetTop + y * scale - bar.offsetHeight - 12;
  const top = above >= 0 ? above : picture.offsetTop + (y + height) * scale + 12;
  bar.style.top = `${Math.min(top, by('room').clientHeight - bar.offsetHeight)}px`;
  bar.style.left = `${Math.max(0, Math.min(picture.offsetLeft + x * scale, by('room').clientWidth - bar.offsetWidth))}px`;
}

const edit = async (name, value) => {
  if (!selected) return;
  await act(name, selected.graphic, selected.selector, value);
  if (selected) await readAbout();
};
const commitText = () => {
  const text = by('text');
  if (!selected || text.hidden || !text.value.trim() || text.value === text.dataset.was) return;
  text.dataset.was = text.value;
  void edit('text', text.value);
};
by('text').addEventListener('change', commitText);
by('bar').addEventListener('submit', (event) => { event.preventDefault(); commitText(); });
by('typeface').addEventListener('change', async () => {
  // The first time it comes from the internet.
  by('bar').classList.add('getting');
  try { await edit('typeface', by('typeface').value); } finally { by('bar').classList.remove('getting'); }
});
for (const [id, step] of [['smaller', -1], ['larger', 1]]) by(id).addEventListener('click', () => {
  if (!about?.size) return;
  const pixels = about.size + step * Math.max(1, Math.round(about.size * 0.06));
  about.size = pixels;
  const mine = chosen = { ...selected, size: pixels, saving: true };
  void act('size', selected.graphic, selected.selector, pixels).then(() => { Object.assign(mine, { saving: false, until: Date.now() + 300 }); if (selected) return readAbout(); });
});
by('color').addEventListener('change', () => edit('color', by('color').value));

// ── How far the look and the movement may go ──

const STRENGTHS = { Extra: 'Bolder, and something keeps moving while it is on air', 'Over the top': 'Goes far on purpose, and can fill the whole picture while it comes in' };
function drawStyle() {
  const { rules, strange } = view.house;
  if (!fresh('style', view.project.id, view.style, rules.length, strange === null)) return;
  const set = [...Object.values(view.style).filter((value) => value !== 'Normal'), strange !== null && 'New rules', rules.length && `${rules.length} rule${rules.length > 1 ? 's' : ''}`].filter(Boolean).join(' · ');
  by('style').replaceChildren(icon('M2 5h5M11 5h3M2 11h2M8 11h6M9 3v4M6 9v4'), make('span', {}, set || 'Style'));
  // Where there is no room for its name, the color says that something other than Normal is on.
  by('style').classList.toggle('on', view.style.strength !== 'Normal');
  by('style').ariaLabel = `Style and house rules: ${set || 'Normal'}`;
  if (by('styles').childElementCount > 1) {
    for (const input of by('styles').querySelectorAll('input[type=radio]')) input.checked = view.style[input.name] === input.value;
    return;
  }
  by('styles').prepend(...Object.entries(view.choices).map(([name, values]) => make('fieldset', {}, make('legend', {}, 'Style'),
    values.map((value) => make('label', { title: STRENGTHS[value] ?? '' }, make('input', { type: 'radio', name, value, checked: view.style[name] === value, onchange: () => act('style', name, value) }), value)))));
}
above(by('style'), by('styles'));

// ── Agent, model and conversation ──

/** Who goes on, where the agent of before is not one of Creator's any more. */
function drawChoose() {
  const { choose, agents } = view;
  by('choose').hidden = !choose;
  if (!fresh('choose', choose, agents) || !choose) return;
  const held = by('choose').contains(document.activeElement);
  by('choose').replaceChildren(...[
    make('p', {}, choose.name ? `This project was made with ${choose.name}, which Creator does not work with. Who goes on?` : 'Choose an agent for this project.'),
    choose.name && make('small', {}, `It sees the graphics, but not the chat with ${choose.name}.${choose.cut ? ' What was not answered goes along with your next message.' : ''}`),
    make('div', { class: 'ways' }, agents.map(({ id, name, company, problem, starting }) => make('button', { type: 'button', disabled: Boolean(problem), onclick: () => act('agent', id) }, make('span', {}, name), make('small', {}, starting ? 'Starting…' : problem ? 'Not ready' : isBilled(id) ? 'Billed by use' : `Messages go to ${company}`)))),
    agents.some(({ problem, starting }) => problem && !starting) && make('button', { type: 'button', class: 'quiet', onclick: () => by('options').showModal() }, 'Set up an agent'),
  ].filter(Boolean));
  if (held) by('choose').querySelector('button:enabled')?.focus();
}
const isBilled = (id) => { const one = view.agents.find((agent) => agent.id === id); return Boolean(one) && (one.signedIn === 'key' || !['account', undefined].includes(one.pays)); };
/** Whether the lists show the models that have a newer one of their kind. */
let olderModels = false;
const OLDER = 'older';
/** The rows of a list of models. The one in use is always there. */
const modelRows = (rows, now) => [
  ...rows.filter(([value, , old]) => !old || olderModels || value === now).map(([value, name]) => make('option', { value, selected: value === now }, name)),
  ...(!olderModels && rows.some(([value, , old]) => old && value !== now) ? [make('option', { value: OLDER }, 'Older models…')] : []),
];
/** The row that opens the older ones was picked: the list comes again with all of them. */
function showsOlder(list) {
  if (list.value !== OLDER) return false;
  const { id } = list;
  olderModels = true;
  draw();
  const next = by(id);
  next?.focus();
  try { next?.showPicker(); } catch { /* it opens with the next press */ }
  return true;
}
function drawAgent() {
  const { agent, agents, models, model, reasoning, state } = view;
  const one = agents.find(({ id }) => id === agent);
  by('how').hidden = !one;
  // The choice is for all agents. This one shows what it does.
  const auto = view.auto && !one?.autoMissing;
  for (const [id, on] of [['ask', !auto], ['auto', auto]]) by(id).ariaChecked = String(on);
  by('auto').disabled = Boolean(one?.autoMissing || view.asks);
  const billed = isBilled(agent);
  // One line, whatever stands in it. The rest is behind "More".
  const works = state === 'idle' ? null : view.by;
  // Of those that work now or next, the ones that ask although Auto is on.
  const asking = view.auto && !view.asks ? agents.filter(({ id, autoMissing }) => autoMissing && (id === agent || id === works || (versions && chosenMakers().some((each) => JSON.parse(each)[0] === id)))).map(({ name }) => name) : [];
  by('rule').textContent = [works && works !== agent && one && `${one.name} takes your next message.`, billed && (one.key && view.cost ? `Billed by use. ${costSaid(view.cost, billsNow(view, agent))}.` : 'Billed by use.'), view.asks ? 'Asks: made elsewhere.' : asking.length ? `No Auto for ${listOf(asking)} here, so it asks.` : one?.brief, !billed && !(works && works !== agent) && 'Check its facts.'].filter(Boolean).join(' ');
  if (fresh('rules', one?.name, billed, view.asks, one?.autoMissing, one?.rules, one?.more)) by('rules').replaceChildren(...[billed && (one.key ? `Billed by use to your ${one.company} account.` : `${one.name} is billed by use.`), view.asks ? 'It asks, because a graphic here was made elsewhere.' : one?.autoMissing && `${one.name} has no Auto here, so it asks.`, one?.rules, one?.more].filter(Boolean).map((text) => make('p', {}, text)));
  by('agent').hidden = !agent;
  drawChoose();
  by('noagent').hidden = Boolean(agent || view.choose) || !agents.length || agents.some(({ starting }) => starting);
  const spoke = state === 'idle' ? view.entries.slice(chatFrom()).findLast((entry) => entry.type === 'done')?.agent : view.by;
  const other = spoke && spoke !== agent ? agentName(spoke) : null;
  if (!fresh('agent', agents, agent, models, model, reasoning, signing, state === 'idle', other, olderModels) || !one) return;
  const chosen = models?.find(({ value }) => value === model);
  // The line under the message always names the agent.
  by('agent').textContent = [chosen?.name ?? one.name, chosen && reasoning?.name].filter(Boolean).join(' · ');
  by('agent').title = [one.name, chosen?.name, chosen && reasoning?.name && `${reasoning.name} reasoning`].filter(Boolean).join(' · ');
  by('who').replaceChildren(
    make('fieldset', {}, make('legend', {}, 'Agent'), agents.map(({ id, name, problem, note }) => make('label', { title: problem ?? note ?? '' }, make('input', { type: 'radio', name: 'agent', value: id, checked: id === agent, disabled: Boolean(problem), onchange: () => act('agent', id).then(() => act('models')) }), name, (problem || note) && make('small', {}, problem ? 'Not ready' : 'Newer'))),
      (other || state !== 'idle') && make('small', { class: 'uses' }, [state !== 'idle' && 'Counts from your next message.', other && `${one.name} reads the graphics itself, but not the chat with ${other}.`].filter(Boolean).join(' ')),
      // Only for one that may need it.
      one.pays !== 'key' && !one.asking && signInButtons(agent),
      make('small', { class: 'uses' }, `Your messages and pictures go to ${isBilled(agent) && !one.key ? `the service that bills you for ${one.name}` : one.company}. `, usesOf([one])),
      one.credit && make('small', { class: 'uses' }, one.credit),
      one.key?.ends && make('small', { class: 'uses' }, `Billed by use to your ${one.company} account. `, make('button', { type: 'button', class: 'quiet', onclick: () => { by('who').hidePopover(); openKey(); } }, 'API key and limit'))),
    ...(one.hasKey ? [make('fieldset', {}, make('legend', {}, 'Pays with'), [['My account', 'account'], ['My API key', 'key']].map(([name, pays]) => make('label', {}, make('input', { type: 'radio', name: 'key', checked: one.pays === pays, onchange: () => act('key', agent, pays === 'key') }), name)))] : []),
    ...(models ? [make('fieldset', {}, make('legend', {}, 'Model'), make('select', { id: 'model', ariaLabel: 'Model', onchange: ({ target }) => { if (!showsOlder(target)) void act('model', target.value); } }, modelRows(models.map((row) => [row.value, row.usual ? `${row.name} (${row.usual})` : row.name, row.old]), chosen?.value)),
      make('small', {}, [chosen?.about && `${chosen.about.replace(/\.$/, '')}.`, chosen?.usual === 'recommended' && `${one.name} recommends it for your account.`, chosen?.usual === 'default' && `${one.name} takes it by itself.`].filter(Boolean).join(' ')))] : []),
    ...(models && reasoning?.choices ? [make('fieldset', {}, make('legend', {}, 'Reasoning'),
      reasoning.choices.length ? make('select', { id: 'level', ariaLabel: 'Reasoning', onchange: ({ target }) => act('level', target.value) },
        [!reasoning.value && make('option', { value: '', selected: true, disabled: true }, `${one.name} decides`), ...reasoning.choices.map(({ value, name, usual, begins }) => make('option', { value, selected: value === reasoning.value }, begins ? `${name} (suggested for graphics)` : usual ? `${name} (default)` : name))].filter(Boolean)) : null,
      make('small', {}, reasoning.choices.length ? `A higher level thinks longer and ${isBilled(agent) ? 'costs more' : 'uses more of your plan'}.` : 'This model sets its reasoning itself.'))] : []),
  );
}
above(by('agent'), by('who'));
for (const id of ['ask', 'auto']) by(id).addEventListener('click', () => act('auto', id === 'auto'));
by('who').addEventListener('toggle', ({ newState }) => { if (newState === 'open' && (!view.models || (view.model && !view.reasoning?.choices))) void act('models'); });

// ── Names, and taking away ──

let naming = null; // { rename, take, upright, folder, only, duplicate }
function openAbout(button, name, remove, title, rename, take, { upright = null, folder = null, only = null, duplicate = null } = {}) {
  naming = { rename, take, upright, folder, only, duplicate };
  by('duplicate').hidden = !duplicate;
  by('onlythis').hidden = !only;
  by('upright').hidden = !upright;
  by('showfolder').hidden = !folder;
  by('called').value = name;
  by('remove').textContent = remove;
  by('remove').title = title;
  by('about').showPopover();
  const { left, right, bottom } = button.getBoundingClientRect();
  Object.assign(by('about').style, { left: `${Math.min(left, right - 40, innerWidth - by('about').offsetWidth - 12)}px`, top: `${bottom + 6}px` });
  by('called').select();
}
by('about').addEventListener('submit', (event) => { event.preventDefault(); by('about').hidePopover(); if (by('called').value.trim()) void naming.rename(by('called').value.trim()); });
by('remove').addEventListener('click', () => { by('about').hidePopover(); void naming.take(); });
function openMenu(button) {
  const { name, title, width, height, version, elsewhere } = current();
  openAbout(button, title, 'Remove', 'Undo brings it back', (next) => act('rename', name, next), () => throwAway([name]),
    { only: version && (() => keepOnly({ name, version })), duplicate: !elsewhere && name !== '.' && (() => duplicate(name)), upright: width > height && !elsewhere && view.agent && (() => act('send', `Make “${title}” for upright video too, as a second graphic.`)) });
}
by('which').addEventListener('click', () => openMenu(by('which')));
// The same for a small picture. The press puts that graphic on the picture first.
by('strip').addEventListener('contextmenu', (event) => {
  const { of } = event.target.closest('.t')?.dataset ?? {};
  if (!of || !view.graphics.some(({ name }) => name === of)) return;
  event.preventDefault();
  lookAt(of);
  if (current()?.name === of && !by('which').disabled) openMenu([...by('strip').children].flatMap((one) => [one, ...one.children]).find((one) => one.dataset.of === of) ?? by('which'));
});
async function duplicate(name) {
  const made = await act('duplicate', name);
  if (view.graphics.some((one) => one.name === made)) lookAt(made);
}
by('duplicate').addEventListener('click', () => { by('about').hidePopover(); void naming.duplicate(); });
by('upright').addEventListener('click', () => { by('about').hidePopover(); void naming.upright(); });
by('onlythis').addEventListener('click', () => { by('about').hidePopover(); void naming.only(); });
by('showfolder').addEventListener('click', () => { by('about').hidePopover(); void naming.folder(); });

// ── The rest ──

function drawProjects() {
  if (fresh('list', view.projects)) by('list').replaceChildren(...view.projects.map((one) => make('li', {}, make('button', { onclick: () => act(one.missing ? 'find' : 'open', one.id) },
    make('span', {}, one.name), make('small', {}, one.work ? workOf(one.work) : one.missing ? 'Folder not found. Show where it is' : new Date(one.opened).toLocaleDateString())),
    make('button', { class: 'quiet about', ariaLabel: `Rename or remove ${one.name}`, onclick: ({ currentTarget }) => openAbout(currentTarget, one.name, 'Take off the list', 'The folder with the graphics stays', (next) => act('renameproject', one.id, next), () => act('removeproject', one.id), { folder: !one.missing && (() => act('showfolder', one.id)) }) }, '⋯'))));
}

// ── The first screen ──

/** 'agents' is the page to sign in on, 'projects' the list. Null until it is known which one this start needs. */
let first = null;
let late = false; // the agents' programs took too long to say anything
let began = false; // the first show was asked for
let making = false; // and is not there yet
let unmade = null; // why it did not come
function makeFirst() {
  began = making = true;
  unmade = null;
  void act('begin').finally(() => { making = false; unmade = own; draw(); if (unmade) by('notice').querySelector('button')?.focus(); });
}
function goTo(where) {
  first = where;
  draw();
  begin();
}

/** Who gets the messages, and whether they learn from them. Who pays by use has no such setting, and can pay
 *  another company than the agent's own. */
const usesOf = (agents) => [agents.every(({ id }) => isBilled(id)) ? '' : 'Your plan and settings there decide if they may be used to improve its AI. ', agents.length > 1 ? 'Read more: ' : '',
  ...agents.flatMap(({ name, company, uses }, index) => [index ? ', ' : '', make('a', { href: uses }, agents.length > 1 ? (/^the /.test(company) ? name : company) : 'Read more')])];

let installing = null; // the agent whose steps are open
/** What to do in the terminal of this computer. Creator installs nothing itself: the line is the makers' own. */
const stepsOf = (one) => make('div', { class: 'steps' }, make('ol', {},
  make('li', {}, /Win/.test(navigator.platform) ? 'Press the Windows key, type PowerShell and press Enter.' : /Mac/.test(navigator.platform) ? 'Press Command and the space bar, type Terminal and press Enter.' : 'Open a terminal.'),
  /^npm /.test(one.get) && make('li', {}, 'This line needs Node.js. If you do not have it, install it from nodejs.org first.'),
  make('li', {}, 'Paste this line there and press Enter.', make('div', { class: 'line' }, make('code', {}, one.get), make('button', { type: 'button', class: 'copy', onclick: async ({ target }) => { await act('copy', one.get); if (!own) target.textContent = 'Copied'; } }, 'Copy'))),
  make('li', {}, 'When it is done, come back here to sign in.')),
make('button', { type: 'button', class: 'quiet', onclick: () => act('help', one.id) }, 'More about installing it'));
const wayOf = (one) => {
  if (one.part) return make('button', { disabled: one.getting !== null, onclick: () => act('getprogram') }, one.getting === null ? 'Get it (about 170 MB)' : `Getting it… ${Math.round(one.getting * 100)}%`);
  if (one.key?.ends && !one.problem) return make('button', { onclick: openKey }, 'API key and limit');
  if (one.get) return make('button', { ariaExpanded: String(installing === one.id), onclick: () => { installing = installing === one.id ? null : one.id; draw(); by('agents').querySelector('.copy')?.focus(); } }, 'Install');
  if (one.help) return make('button', { onclick: () => act('help', one.id) }, 'Install');
  return !one.problem && !one.signedIn && one.pays !== 'key' && !one.asking && signInButtons(one.id, '');
};
function stateOf(one, needed) {
  if (signing === one.id) return one.during ?? GO_ON;
  if (one.part) return one.getting === null ? one.needs : `It comes from ${one.company}, through registry.npmjs.org`;
  if (one.key && !one.problem) return one.key.ends ? `Billed by use. Your key ends in ${one.key.ends}` : one.needs;
  if (one.problem) return one.help && one.needs ? `${one.problem}. ${one.needs}` : one.problem;
  if (one.asking) return 'Installed. One moment…';
  if (one.hasKey && !one.pays && one.signedIn !== 'key') return `${one.signedIn ? 'Signed in' : 'Not signed in'}. Your API key was found too, and your first message asks which to use`;
  if (needed && one.signedIn === false && one.needs) return one.needs;
  return [{ true: 'Signed in', key: 'Signed in with an API key', false: 'Not signed in' }[one.signedIn] ?? one.unknown ?? 'Installed. The first message shows whether you are signed in', one.note].filter(Boolean).join('. ');
}

let at = null; // the button in the list that the keyboard was on last
let early = false; // the keyboard is on "Continue" only because the list had no button yet
for (const press of ['keydown', 'pointerdown']) document.addEventListener(press, () => { early = false; }, true);
function drawAgents(needed) {
  const list = by('agents');
  const { activeElement } = document;
  const held = list.contains(activeElement);
  if (held && activeElement.closest('.row')) at = { id: activeElement.closest('.row').dataset.id, text: activeElement.textContent };
  if (needed !== by('needed').contains(list)) { if (needed) by('tip').before(list); else by('heard').before(list); }
  const tip = !needed ? '' : !view.agents.length ? 'Looking for them on this computer…' : !navigator.onLine ? 'There is no internet now. Signing in needs it.' : view.agents.some((one) => one.help && !one.get) ? 'On the page of the agent, take the version for the terminal. Then come back here.' : '';
  if (fresh('tip', tip)) { by('tip').textContent = tip; by('tip').hidden = !tip; }
  // It may turn out that one is signed in after all.
  by('without').textContent = perhaps(view) || !view.agents.length || view.agents.some((one) => one.asking) ? 'Continue' : 'Continue without an agent';
  by('browser').hidden = view.browser !== false;
  by('reaches').hidden = !view.agents.length;
  if (fresh('reaches', view.agents.map(({ id, pays, signedIn }) => [id, pays, signedIn]))) by('reaches').replaceChildren('Your messages and pictures go to the company of the agent you use. ', ...usesOf(view.agents));
  if (!fresh('settings', view.agents, needed, signing, installing)) return;
  list.replaceChildren(
    ...view.agents.map((one) => {
      const good = !one.problem && one.signedIn;
      const row = make('div', { class: 'row' }, make('b', {}, one.name), make('small', { class: good ? 'good' : '' }, good && icon(CHECK), stateOf(one, needed)), make('div', { class: 'ways' }, wayOf(one)));
      row.dataset.id = one.id;
      if (one.get && installing === one.id) row.append(stepsOf(one));
      return row;
    }),
    ...(view.agents.some((one) => one.problem) ? [make('button', { class: 'quiet', onclick: () => act('agents') }, 'Look again')] : []),
  );
  // The keyboard stays where it was, though the buttons are new ones.
  const lost = document.activeElement === document.body || (early && document.activeElement === by('without'));
  if (signing || !lost || !(held || needed) || (needed && document.querySelector('dialog[open]'))) return;
  const buttons = [...list.querySelectorAll('.row button:enabled')];
  (buttons.find((one) => at && one.closest('.row').dataset.id === at.id && one.textContent === at.text) ?? buttons.find((one) => at && one.closest('.row').dataset.id === at.id) ?? (needed ? buttons[0] : null))?.focus();
}

function draw() {
  if (!view) return;
  const { project, state } = view;
  const before = first;
  first = chooseFirst(view, first, late);
  const needed = first === 'agents';
  // The very first start: a finished show opens by itself.
  if (first === 'projects' && view.begins && !began) makeFirst();
  by('wait').hidden = Boolean(project) || (Boolean(first) && !making);
  by('needed').hidden = !needed;
  by('projects').hidden = Boolean(project) || first !== 'projects' || making;
  by('tosignin').hidden = ready(view) || !view.agents.length || view.agents.some((one) => one.asking);
  by('work').hidden = !project;
  by('title').textContent = project?.name ?? 'NoaCG Creator';
  by('home').hidden = !project;
  const last = !project && backTo();
  by('goback').hidden = !last;
  by('goback').lastChild.textContent = last ? `Back to ${last.name}` : '';
  for (const id of ['undo', 'redo']) {
    by(id).hidden = !project;
    by(id).disabled = !view[id];
    by(id).title = view[id] ?? (id === 'undo' ? 'Undo' : 'Redo');
  }
  const others = view.runs.filter(({ here, work }) => project && !here && work);
  if (fresh('others', others.map(({ id, name, work }) => [id, name, work]))) by('others').replaceChildren(...others.map(({ id, name, work }) => make('button', { class: 'quiet', title: `Open ${name}`, onclick: () => act('open', id) }, make('span', {}, name), workOf(work))));
  drawAgents(needed);
  drawKey(view);
  if (first !== before && !project) begin();
  for (const what of Object.keys(pressed)) {
    // A view from before a press would take the press back for a moment.
    if (pressed[what]?.taken && pressed[what].on === Boolean(view[what])) pressed[what] = null;
    if (!pressed[what]) by(what).checked = Boolean(view[what]);
  }
  // It stays until it is tried again or there is a project, also while the agents are looked for once more.
  const missed = view.begins && !making ? unmade : null;
  const notice = own ?? view.busy ?? view.notice ?? missed;
  by('notice').hidden = !notice;
  const failed = Boolean(missed) && notice === missed;
  const closes = Boolean(notice) && !failed && notice !== view.busy;
  if (fresh('notice', notice, failed, closes)) by('notice').replaceChildren(notice ?? '', ...(failed ? [make('button', { type: 'button', onclick: () => { makeFirst(); draw(); } }, 'Try again')] : []),
    ...(closes ? [make('button', { type: 'button', class: 'quiet', ariaLabel: 'Close', title: 'Close', onclick: () => { void act('unsay', notice); draw(); } }, icon(CROSS))] : []));
  by('version').textContent = `Version ${view.version}`;
  by('build').textContent = view.build ? `Build ${view.build.commit.slice(0, 7)}, ${new Date(`${view.build.date}T12:00`).toLocaleDateString()}` : 'A developer’s own copy';
  by('newversions').hidden = view.updates === null;
  const { newer, withdrawn, step } = view.release;
  const quiet = step === 'fetching' && view.updates && !withdrawn;
  by('release').hidden = quiet || (!newer && !withdrawn);
  by('release').classList.toggle('bad', withdrawn);
  by('release').querySelector('span').textContent = [
    withdrawn && `This version, ${view.version}, was withdrawn because of a fault.`,
    newer && ({ link: `Version ${newer} is out.`, offered: `Version ${newer} is out.`, fetching: `Getting version ${newer}…`, ready: `Version ${newer} is ready. It installs when you close Creator.` })[step],
  ].filter(Boolean).join(' ');
  by('getnewer').hidden = Boolean(newer) && step === 'fetching';
  by('newin').hidden = !newer;
  by('getnewer').textContent = newer ? { offered: 'Update', ready: 'Restart now' }[step] ?? 'Get it' : 'Read more';
  drawSpeaking(view);
  if (!project) {
    picks.follow(view);
    drawProjects();
    drawMaterial(view, null);
    drawStudio(view, null);
    drawElsewhere(view, null);
    leaveBuilding();
    keep(null, frames, []);
    keep(null, panels, []);
    drawn.clear();
    by('talk').replaceChildren();
    shown = null;
    together = false;
    if (selected) select(null);
    points = [];
    by('which').hidden = true;
    return;
  }
  drawTalk();
  drawAttention();
  drawPicture();
  drawState();
  drawStyle();
  drawHouse(view);
  const graphic = !together && view.graphics.find((one) => one.name === shown);
  by('which').hidden = !graphic;
  by('which').disabled = state !== 'idle';
  by('which').textContent = graphic ? `${graphic.title} ⋯` : '';
  drawAgent();
  drawThree();
  const tunable = current()?.elsewhere ? null : current();
  drawMaterial(view, tunable);
  drawStudio(view, current());
  drawTune(view, tunable);
  drawElsewhere(view, current());
  // Where somebody has to be chosen first, a press says so.
  by('send').disabled = !view.agent && !view.choose;
  by('stop').hidden = state === 'idle' || state === 'checking' || view.stops;
}

let project = null;
/** The project that was left last, and what was on the picture. */
let left = null;
/** What is written and not sent yet, for each project. The program keeps it too, for the next start. */
const drafts = new Map();
const keepDraft = (id, text) => {
  if ((drafts.get(id) ?? '') === text) return;
  drafts.set(id, text);
  void creator.do('draft', id, text).catch(() => { /* it is still here until Creator closes */ });
};
/** How many changes the project had since Undo by key emptied the message, or null when it did not. With fewer now, some
 *  were undone later than the message. */
let emptied = null;
/** Redo by key in a message that Undo emptied: what was undone last comes back first. */
const redoHere = async () => {
  const of = project;
  const how = await act('redo', emptied);
  if (how?.none && project === of && document.activeElement === by('message')) document.execCommand('redo');
};
by('message').addEventListener('input', ({ inputType }) => {
  emptied = inputType === 'historyUndo' && !by('message').value ? view.steps.length : null;
  if (project) keepDraft(project, by('message').value);
});
/** Puts a text back into the message of a project that is not on the screen any more. */
const keepFor = (id, text) => keepDraft(id, [text, drafts.get(id)].filter(Boolean).join('\n'));
const backTo = () => view.projects.find((one) => one.id === left?.id && !one.missing);
const goBack = () => { if (backTo()) void act('open', left.id); };
const take = (next) => {
  if (view?.project && !next.project) left = { id: view.project.id, shown };
  view = next;
  // Another project: nothing of the last one stays.
  const other = project !== view.project?.id;
  if (other) {
    leaveSpeech();
    // What is written stays with its project.
    if (project) keepDraft(project, by('message').value);
    project = view.project?.id;
    if (project && !drafts.has(project)) drafts.set(project, view.draft);
    by('message').value = drafts.get(project) ?? '';
    emptied = null;
    shown = (project && project === left?.id ? left.shown : null) ?? view.shown;
    together = false;
    selected = null;
    points = [];
    blank = place = came = null;
    earlier = false;
    unseen.clear();
    finished = false;
    by('ready').hidden = true;
    wantVersions(false);
    about = null;
    seen = null;
    brought = undefined;
  }
  if (emptied !== null) emptied = Math.max(emptied, view.steps.length);
  hearSignIn();
  draw();
  // Sent, or put back without a key.
  if (project) keepDraft(project, by('message').value);
  if (other) begin();
};
creator.onView(take);
creator.onNews((news) => say(news, () => act('open', news.project)));
creator.onSound(sound);
new ResizeObserver(fit).observe(by('room'));

/** The keyboard starts at the first thing to do on each screen. */
function begin() {
  if (document.querySelector('dialog[open]')) return;
  askName(false);
  early = first === 'agents' && !by('agents').querySelector('.row button:enabled');
  if (first === 'agents') (early ? by('without') : by('agents').querySelector('.row button:enabled')).focus();
  else by(project ? 'message' : 'newproject').focus();
}
/** The name is asked for once a new project is wanted. */
function askName(on) {
  by('new').hidden = !on;
  by('newproject').hidden = on;
  if (on) by('name').focus();
}

/** Whether the next message asks for three versions. It counts for one message. */
let versions = false;
function wantVersions(on, who = null) {
  versions = on;
  if (Array.isArray(who)) makers = who.map(({ agent, model = null }) => makerOf(agent, model));
  by('versions').ariaPressed = String(on);
  by('versions').querySelector('span').hidden = !on;
  drawThree();
}
/** Who makes each version, as the lists below name it. Null for the agent and model of the message. */
let makers = [null, null, null];
const makerOf = (agent, model) => JSON.stringify([agent, model]);
const usual = () => makerOf(view.agent, view.agents.find(({ id }) => id === view.agent)?.model ?? null);
/** The agents that can be used now, each with the models that it named last. */
const canMake = () => view.agents.filter((one) => !one.problem && (one.id === view.agent || one.signedIn !== false || one.pays === 'key')).map(({ id, name, offers, model }) => ({ id, name, billed: isBilled(id), choices: offers?.length ? offers.map(({ value, name: called, old }) => [makerOf(id, value), called, old]) : [[makerOf(id, model), name]] }));
function chosenMakers() {
  const known = canMake().flatMap(({ choices }) => choices.map(([value]) => value));
  return makers.map((one) => (known.includes(one) ? one : usual()));
}
function drawThree() {
  const those = view?.agent ? canMake() : [];
  const chosen = view?.agent ? chosenMakers() : [];
  // With one agent and one model there is nothing to choose.
  by('three').hidden = !versions || those.flatMap(({ choices }) => choices).length < 2;
  if (!fresh('three', by('three').hidden, those, chosen, olderModels) || by('three').hidden) return;
  const billed = those.filter(({ id, billed: yes }) => yes && chosen.some((one) => JSON.parse(one)[0] === id)).map(({ name }) => name);
  by('three').replaceChildren(...chosen.map((now, i) => make('label', {}, `Version ${i + 1}`, make('select', { id: `maker-${i + 1}`, onchange: ({ target }) => { if (showsOlder(target)) return; makers[i] = target.value; drawThree(); } },
    those.map(({ name, choices }) => {
      const options = choices.filter(([value, , old]) => !old || olderModels || value === now).map(([value, called]) => make('option', { value, selected: value === now }, called));
      return choices.length > 1 ? make('optgroup', { label: name }, options) : options;
    }).flat(), !olderModels && those.some(({ choices }) => choices.some(([value, , old]) => old && value !== now)) && make('option', { value: OLDER }, 'Older models…')))), ...(billed.length ? [make('small', {}, `Billed by use: ${listOf(billed)}`)] : []));
}
by('versions').addEventListener('click', () => { wantVersions(!versions); by('message').focus(); });

const send = async () => {
  // What was said is read before it goes: this press only ends listening, and the next one sends.
  if (speaking()) return stopListening();
  // With only the button pressed it is about the graphic on the picture.
  const text = by('message').value.trim() ? by('message').value : versions && current() ? `Make versions of “${current().title}”.` : '';
  if (!text) return;
  if (!view.agent) return void told(async () => { throw new Error(view.choose ? 'Choose an agent first.' : 'No agent is ready yet.'); });
  by('message').value = '';
  emptied = null;
  // Before it goes, so that it is never both sent and still to be sent.
  keepDraft(project, '');
  spokenSent();
  const of = project;
  const who = chosenMakers();
  const three = versions && (who.every((one) => one === usual()) || who.map((one) => { const [agent, model] = JSON.parse(one); return { agent, model }; }));
  wantVersions(false);
  // Without a part of it the agent does not know which one is meant.
  const about = { fresh: blank === 'new', ...(blank === 'new' && likes && { like: likes }), ...(!together && view.graphics.length > 1 && { on: shown }) };
  if (blank) { blank = 'sent'; place = { key: null, text: text.trim(), after: view.entries.length }; draw(); }
  by('talk').scrollTop = by('talk').scrollHeight;
  const sent = await act('send', text, [...points, selected].filter(Boolean).map((one) => ({ graphic: one.graphic, selector: one.selector, text: one.text })), three, about);
  if (sent === true) return;
  // It was refused before it was sent: the words are not lost, and stay with their project.
  if (of !== project) return keepFor(of, text);
  by('message').value = [text, by('message').value].filter(Boolean).join('\n');
  keepDraft(project, by('message').value);
  wantVersions(Boolean(three), three);
  if (about.fresh) { clear(); likes = about.like ?? null; drawLook(); }
};
// A press beside the text is meant for the text.
by('write').addEventListener('mousedown', (event) => { if (event.target.closest('button, select, textarea')) return; event.preventDefault(); by('message').focus(); });
by('write').addEventListener('submit', (event) => { event.preventDefault(); void send(); });
by('message').addEventListener('keydown', (event) => { if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); if (!event.repeat) void send(); } });
by('stop').addEventListener('click', () => act('stop'));
for (const way of ['undo', 'redo']) by(way).addEventListener('click', () => void act(way));
by('nobody').addEventListener('click', () => by('options').showModal());
by('settings').addEventListener('click', () => by('options').showModal());
by('home').addEventListener('click', () => act('close'));
by('goback').addEventListener('click', goBack);
by('large').addEventListener('click', ({ detail }) => {
  setLarge(!large);
  // After the mouse, the space bar plays the picture. By key the button keeps the keyboard.
  if (detail) by('large').blur();
});
by('folder').addEventListener('click', () => act('folder'));
for (const what of Object.keys(pressed)) by(what).addEventListener('change', async ({ target }) => {
  if (what === 'sounds' && target.checked) sound('done');
  const press = pressed[what] = { on: target.checked, taken: false };
  press.taken = await act('news', what, press.on) === true;
  if (press.taken || press !== pressed[what]) return;
  pressed[what] = null;
  draw();
});
for (const [button, box] of Object.entries({ tokeys: 'keys', toreport: 'reporting', toprivacy: 'privacy', tolicences: 'licences', toabout: 'aboutcreator' })) by(button).addEventListener('click', () => by(box).showModal());
by('helps').addEventListener('click', () => by('helps').hidePopover());
by('helps').addEventListener('toggle', ({ newState }) => {
  if (newState !== 'open') return;
  const { right, bottom } = by('help').getBoundingClientRect();
  Object.assign(by('helps').style, { right: `${innerWidth - right}px`, top: `${bottom + 6}px` });
});
const mac = picks.HOLD === '⌘';
by('keys').querySelector('dl').append(...[
  ['Space', 'Play, or Stop when it is on air'], ['R', 'Play'], ['U', 'Update'], ['N', 'Next'], ['0', 'Stop'],
  ['Enter', 'Send the message'], ['Shift Enter', 'New line in the message'],
  [`${picks.HOLD} and click`, 'Choose several graphics'], [`${picks.HOLD} Z`, 'Undo'], [mac ? '⇧ ⌘ Z' : 'Ctrl Y', 'Redo'], [`${picks.HOLD} + and −`, 'Everything larger or smaller'], [`${picks.HOLD} 0`, 'The usual size'], [mac ? '⌥ ← and →' : 'Alt ← and →', 'Move the graphic in the row'], ['Esc', 'Back'],
].flatMap(([keys, does]) => [make('dt', {}, keys), make('dd', {}, does)]));
for (const button of document.querySelectorAll('.details')) button.addEventListener('click', async () => { if (await act('details')) { button.textContent = 'Copied'; setTimeout(() => { button.textContent = 'Copy details'; }, 2000); } });
for (const button of by('licences').querySelectorAll('[value]')) button.addEventListener('click', () => act('licence', button.value));
for (const what of ['error', 'unhandledrejection']) window.addEventListener(what, (event) => { const { name, message, stack } = Object(event.error ?? event.reason); void creator.do('fault', { name, message, stack }).catch(() => {}); });
for (const what of ['getnewer', 'report', 'whatsnew', 'guide', 'showlog']) by(what).addEventListener('click', () => act(what));
by('newin').addEventListener('click', () => act('whatsnew'));
for (const box of ['privacy', 'who', 'reaches']) by(box).addEventListener('click', (event) => { const to = event.target.closest('a'); if (to) { event.preventDefault(); void act('link', to.getAttribute('href')); } });
by('datafolder').addEventListener('click', () => act('datafolder'));
by('newproject').addEventListener('click', () => askName(true));
by('notnew').addEventListener('click', () => { askName(false); by('newproject').focus(); });
by('new').addEventListener('keydown', (event) => { if (event.key !== 'Escape' || event.isComposing) return; event.stopPropagation(); askName(false); by('newproject').focus(); });
by('new').addEventListener('submit', async (event) => { event.preventDefault(); const name = by('name').value; by('name').value = ''; await act('create', name); if (own) by('name').value = name; });
by('getbrowser').addEventListener('click', () => act('link', 'https://www.google.com/chrome/'));
by('without').addEventListener('click', () => goTo('projects'));
by('tosignin').addEventListener('click', () => goTo('agents'));
for (const what of ['online', 'offline']) window.addEventListener(what, () => draw());
/** Studio's keys. The space bar plays, and takes off what is on air. */
const KEYS = { ' ': 'Play', r: 'Play', u: 'Update', n: 'Next', 0: 'Stop' };
window.addEventListener('keydown', (event) => {
  // An open list or window closes first.
  if (event.key === 'Escape' && !view.project && !event.isComposing && !document.querySelector(':popover-open:not(#news), dialog[open]')) return first === 'agents' ? goTo('projects') : goBack();
  if (event.key === 'Escape' && large && !event.isComposing && !event.target.closest?.('#bar') && !document.querySelector(':popover-open:not(#news), dialog[open]')) return setLarge(false);
  // A key that is held down presses a button once. The next screen has another one in its place.
  if (event.key === 'Enter' && event.repeat && event.target.closest?.('button')) return event.preventDefault();
  const name = KEYS[event.key.toLowerCase()];
  const typing = event.target.closest?.('input, textarea, select, button, summary, [popover]');
  if (name && shown && view.project && !typing && !event.ctrlKey && !event.metaKey && !event.altKey && !event.repeat) {
    event.preventDefault();
    return void act('press', shown, event.key === ' ' && (current()?.elsewhere?.on ?? frames.get(shown)?.onAir) ? 'Stop' : name);
  }
  if ('zyZY'.includes(event.key) && keepsUndo(event.target)) return;
  // In a field these keys belong to its text. An empty message has none.
  if (!(event.ctrlKey || event.metaKey) || (/^(INPUT|TEXTAREA)$/.test(event.target.tagName) && !(event.target.id === 'message' && !event.target.value) && !tuneKept(event.target))) return;
  const key = event.key.toLowerCase();
  if (key !== 'z' && key !== 'y') return;
  const again = key === 'y' || event.shiftKey;
  event.preventDefault();
  // The rows leave a number alone that somebody is in. It has to show what comes back.
  if (event.target.type === 'number') event.target.blur();
  if (again && event.target.id === 'message' && emptied !== null) void redoHere(); else void act(again ? 'redo' : 'undo');
});

// Someone who installed an agent comes back to the window.
window.addEventListener('focus', () => { if (view?.agents.length && !signing && (!view.agent || (first === 'agents' && view.agents.some((one) => one.problem)))) void act('agents'); });

startBuilding((name) => frames.get(name));
startHouse(act);
startKey(() => draw());
startMaterial(act, (files) => told(() => creator.add(files)));
startSpeaking(act, say);
startStudio(act);
picks.onChoice(() => draw());
startElsewhere(act);
startTune(act, tell, (name, hidden) => frames.get(name)?.element.classList.toggle('entering', hidden), draw);
// A project is open already when the page was loaded again, and what is not sent yet comes with it.
take(await act('view'));
setTimeout(() => { late = true; draw(); }, 5000);
begin();
