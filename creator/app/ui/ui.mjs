// Draws what the program tells, and passes on what a person does. It keeps only what belongs to this
// window: which graphic is on the picture and which part of it is selected.
const { creator } = window;
const by = (id) => document.getElementById(id);
const make = (tag, props = {}, ...children) => {
  const { class: name, ...rest } = props;
  const element = Object.assign(document.createElement(tag), rest);
  if (name) element.className = name;
  element.append(...children.flat().filter((child) => child !== null && child !== undefined && child !== false));
  return element;
};
const icon = (path) => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  const line = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  line.setAttribute('d', path);
  svg.append(line);
  return svg;
};
const EYE = 'M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8ZM8 6a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z';
const PEN = 'm3 13 .7-3L11 2.7 13.3 5 6 12.3Z';
const WARN = 'M8 2.5 14.5 13.5h-13ZM8 6.5v3M8 11.6v.1';

let view = null;
let shown = null; // the graphic on the picture
let selected = null; // { graphic, selector, text, box }
let own = null; // a notice of this page itself

const last = {};
/** Whether something is new since it was drawn. What did not change is not drawn again: that would
 *  close an open list and take the focus away. */
function fresh(name, ...what) {
  const now = JSON.stringify(what);
  if (last[name] === now) return false;
  last[name] = now;
  return true;
}

async function act(name, ...args) {
  try {
    own = null;
    return await creator.do(name, ...args);
  } catch (error) {
    own = error.message;
    draw();
    return null;
  }
}

// ── Chat ──

const titleOf = (name) => view.graphics.find((one) => one.name === name)?.title ?? name;
const listOf = (names) => new Intl.ListFormat('en').format(names);
const agentName = (id) => view.agents.find((one) => one.id === id)?.name ?? 'The agent';
const did = (path, text, bad = false) => make('div', { class: bad ? 'did bad' : 'did' }, icon(path), make('span', {}, text));

/** The little formatting that agents use in an answer. Nothing in it is ever run as HTML. */
function formatted(text) {
  const words = (line) => line.split(/(\*\*[^*]+\*\*|`[^`]+`)/).filter(Boolean).map((part) => (part.startsWith('**') && part.length > 4 ? make('b', {}, part.slice(2, -2)) : part.startsWith('`') && part.length > 2 ? make('code', {}, part.slice(1, -1)) : part));
  const out = [];
  for (const block of text.trim().split(/\n{2,}/)) {
    let list = null;
    for (const line of block.split('\n')) {
      const item = /^\s*(?:[-*•]|\d+\.)\s+(.*)/.exec(line);
      if (!item) { list = null; out.push(make('p', {}, words(line.replace(/^#+\s*/, '')))); continue; }
      if (!list) out.push(list = make('ul'));
      list.append(make('li', {}, words(item[1])));
    }
  }
  return out;
}

const ENDS = {
  stopped: () => 'Stopped',
  refused: (name) => `${name} stopped at your no`,
  lost: (name) => `${name} is gone. Your next message starts it again.`,
  timeout: (name) => `${name} took too long and was stopped`,
};

function done(entry) {
  const name = agentName(entry.agent);
  const { changed = [], untouched = [], gone = [], checks = [] } = entry;
  const bad = checks.filter((check) => !check.ok);
  const lines = [];
  if (entry.end !== 'end_turn') lines.push(did(WARN, ENDS[entry.end]?.(name) ?? `${name} ended early`));
  if (changed.length) lines.push(did(PEN, `Changed ${listOf(changed.map(titleOf))}.${untouched.length ? ` Untouched: ${listOf(untouched.map(titleOf))}.` : ''}`));
  if (gone.length) lines.push(did(PEN, `Removed ${listOf(gone)}.`));
  if (changed.length && entry.looked === 'after') lines.push(did(EYE, 'Looked at the result'));
  if (changed.length && entry.looked === 'before') lines.push(did(EYE, 'Did not look again after its last change', true));
  if (changed.length && entry.looked === 'never') lines.push(did(EYE, 'Did not look at the result', true));
  for (const check of bad) lines.push(did(WARN, `The check found problems in ${titleOf(check.graphic)}`, true), more(check.output));
  if (entry.end === 'refused') lines.push(make('button', { onclick: () => act('send', 'Go on without that.') }, 'Go on without it'));
  return lines.length ? make('div', { class: 'done' }, lines) : null;
}
const more = (text) => make('details', {}, make('summary', {}, 'Details'), make('pre', {}, text));

const DRAW = {
  person: (entry) => make('div', { class: 'person' }, entry.selected && make('small', {}, entry.selected.text || titleOf(entry.selected.graphic)), entry.text),
  agent: (entry) => make('div', { class: 'agent' }, formatted(entry.text)),
  question: (entry, open) => make('div', { class: open ? 'question open' : 'question' },
    open && make('strong', {}, 'Waiting for your answer'),
    make('div', {}, entry.text, entry.may.length ? `. It may ${listOf(entry.may)}.` : '.'),
    entry.places.length > 0 && make('div', { class: 'places' }, entry.places.join('\n')),
    open
      ? make('div', { class: 'row' }, make('button', { class: 'first', onclick: () => act('answer', entry.id, true) }, 'Allow once'), make('button', { onclick: () => act('answer', entry.id, false) }, 'Don’t allow'))
      : make('div', { class: 'did' }, { allow: 'Allowed once', refuse: 'Not allowed' }[entry.answer] ?? 'Not answered'),
    more(entry.details)),
  done,
  noticed: (entry) => did(PEN, `Changed outside Creator: ${listOf([...new Set([...entry.added, ...entry.removed, ...entry.changed].map((file) => titleOf(file.split('/')[0])))])}`),
  forgot: (entry) => did(WARN, `${agentName(entry.agent)} started a new conversation and does not know the earlier one`),
  trouble: (entry) => make('div', { class: 'done' }, did(WARN, entry.text, true), entry.details && more(entry.details)),
};
const WORKING = { starting: 'Starting', working: 'Working', waiting: null, checking: 'Checking the graphics' };

const drawn = new Map();
function drawTalk() {
  const talk = by('talk');
  const atEnd = talk.scrollHeight - talk.scrollTop - talk.clientHeight < 60;
  let place = 0;
  for (const entry of view.entries) {
    const open = view.waiting.includes(entry.id);
    const key = JSON.stringify([entry, open, view.graphics.map((one) => one.title)]);
    let was = drawn.get(entry.id);
    if (was?.key !== key) {
      // What a person opened stays open while the text grows.
      const unfolded = was?.element?.querySelector?.('details')?.open;
      const element = DRAW[entry.type]?.(entry, open) ?? null;
      if (unfolded && element.querySelector('details')) element.querySelector('details').open = true;
      if (was?.element) { if (element) was.element.replaceWith(element); else was.element.remove(); }
      drawn.set(entry.id, was = { key, element });
    }
    if (!was.element) continue;
    if (talk.children[place] !== was.element) talk.insertBefore(was.element, talk.children[place] ?? null);
    place += 1;
  }
  while (talk.children[place]) talk.children[place].remove();
  if (WORKING[view.state]) talk.append(make('div', { class: 'now' }, WORKING[view.state]));
  if (atEnd) talk.scrollTop = talk.scrollHeight;
}

// ── Picture ──

let frame = null; // { graphic, element, src, ready }
let panel = null;
const current = () => view?.graphics.find((one) => one.name === shown) ?? null;

function show(host, was, graphic, src) {
  if (!src) { was?.element.remove(); return null; }
  if (was?.graphic === graphic.name && was.src === src) return was;
  let element = was?.element;
  if (was?.graphic !== graphic.name) {
    was?.element.remove();
    element = make('iframe', { title: graphic.title });
    element.setAttribute('sandbox', 'allow-scripts allow-same-origin');
    element.setAttribute('allow', 'autoplay');
    host.append(element);
  }
  element.src = src;
  return { graphic: graphic.name, element, src, origin: graphic.origin };
}

function drawPicture() {
  const names = view.graphics.map((one) => one.name);
  if (!names.includes(shown)) { shown = names[0] ?? null; select(null); }
  const graphic = current();
  by('empty').hidden = Boolean(graphic);
  for (const id of ['strip', 'room', 'fields']) by(id).hidden = !graphic;
  if (fresh('strip', shown, view.graphics)) by('strip').replaceChildren(...(names.length > 1 ? view.graphics : []).map((one) => {
    const picture = make('i');
    if (one.thumbnail) picture.append(make('img', { src: one.thumbnail, alt: '' }));
    const button = make('button', { onclick: () => { shown = one.name; select(null); draw(); } }, picture, make('span', {}, one.title));
    button.setAttribute('aria-pressed', String(one.name === shown));
    return button;
  }));
  // The part after the question mark only makes the frame load again when files changed.
  frame = show(by('picture'), frame, graphic, graphic && `${graphic.origin}/${encodeURIComponent(graphic.entry)}?v=${graphic.stamp}`);
  panel = show(by('fields'), panel, graphic, graphic?.panel && `${graphic.origin}/controlpanel.html?v=${graphic.panelStamp}`);
  fit();
}

let scale = 1;
function fit() {
  const graphic = current();
  if (!graphic || !frame) return;
  const { clientWidth, clientHeight } = by('room');
  scale = Math.max(0.02, Math.min(clientWidth / graphic.width, clientHeight / graphic.height));
  const [width, height] = [graphic.width * scale, graphic.height * scale];
  Object.assign(by('picture').style, { width: `${width}px`, height: `${height}px`, left: `${(clientWidth - width) / 2}px`, top: `${(clientHeight - height) / 2}px` });
  Object.assign(frame.element.style, { width: `${graphic.width}px`, height: `${graphic.height}px`, transform: `scale(${scale})` });
  tell({ scale });
  placeBar();
}
const tell = (message) => frame?.ready && frame.element.contentWindow?.postMessage({ noacgPreview: 1, ...message }, frame.origin);

// The graphic's side of this is in the preview (cli/src/preview/frame.ts).
window.addEventListener('message', ({ source, origin, data }) => {
  if (!frame || source !== frame.element.contentWindow || origin !== frame.origin || data?.noacgPreview !== 1) return;
  if (data.ready) { frame.ready = true; tell({ scale, select: selected?.graphic === frame.graphic ? selected.selector : null }); if (selected?.graphic === frame.graphic) void readAbout(); }
  if (!data.seen) return;
  const now = data.seen.selected;
  if (data.acted) {
    // So that Ctrl+Z after a click on the picture is Creator's undo.
    frame.element.blur();
    window.focus();
    select(now && { graphic: frame.graphic, selector: String(now.selector), text: String(now.text), box: now.box });
  } else if (now && selected && now.selector === selected.selector) {
    Object.assign(selected, { box: now.box, text: String(now.text) });
    nameSelected();
    placeBar();
  }
});

// ── Selecting and editing by hand ──

let about = null; // what can be edited of the selected part
function select(next) {
  const same = next && selected && next.selector === selected.selector && next.graphic === selected.graphic;
  selected = next;
  if (!same) about = null;
  nameSelected();
  if (selected) void readAbout();
  placeBar();
}

function nameSelected() {
  by('pointed').hidden = !selected;
  by('pointed').textContent = selected ? `${selected.text || 'Selected part'} ×` : '';
}

async function readAbout() {
  const at = selected;
  const now = await creator.do('about', at.graphic, at.selector).catch(() => null);
  if (selected?.selector !== at.selector || selected.graphic !== at.graphic) return;
  about = now;
  if (now) {
    const text = by('text');
    text.hidden = now.text === null || now.text === '';
    if (document.activeElement !== text) text.value = now.text ?? '';
    text.dataset.was = now.text ?? '';
    by('typeface').replaceChildren(...[...new Set([now.typeface, ...now.typefaces])].filter(Boolean).map((name) => make('option', { value: name, selected: name === now.typeface }, name)));
    for (const id of ['smaller', 'larger']) by(id).disabled = !now.size;
  }
  placeBar();
}

function placeBar() {
  const bar = by('bar');
  const words = Boolean(selected?.text);
  bar.hidden = !selected || !about || !words || view.state !== 'idle';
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
by('typeface').addEventListener('change', () => edit('typeface', by('typeface').value));
for (const [id, step] of [['smaller', -1], ['larger', 1]]) by(id).addEventListener('click', () => {
  if (!about?.size) return;
  const pixels = about.size + step * Math.max(1, Math.round(about.size * 0.06));
  about.size = pixels;
  void edit('size', pixels);
});
by('pointed').addEventListener('click', () => { select(null); tell({ select: null }); });

// ── The rest ──

function drawProjects() {
  if (fresh('list', view.projects)) by('list').replaceChildren(...view.projects.map((one) => make('li', {}, make('button', { onclick: () => act(one.missing ? 'find' : 'open', one.id) },
    one.name, make('small', {}, one.missing ? 'Folder not found. Show where it is' : new Date(one.opened).toLocaleDateString())))));
  if (fresh('agents', view.agents)) by('agents').replaceChildren(
    ...view.agents.map((one) => make('div', { class: 'row' }, one.name, make('small', {}, one.problem ?? 'Ready'), one.help && make('button', { onclick: () => act('help', one.id) }, 'Install'))),
    ...(view.agents.some((one) => one.problem) ? [make('button', { onclick: () => act('agents') }, 'Look again')] : []),
  );
}

function draw() {
  if (!view) return;
  const { project, state } = view;
  by('projects').hidden = Boolean(project);
  by('work').hidden = !project;
  by('title').textContent = project?.name ?? 'NoaCG Creator';
  for (const id of ['undo', 'redo']) {
    by(id).hidden = !project;
    by(id).disabled = !view[id];
    by(id).title = view[id] ?? '';
  }
  const notice = own ?? view.notice;
  by('notice').hidden = !notice;
  by('notice').textContent = notice ?? '';
  if (!project) {
    drawProjects();
    if (frame) { frame.element.remove(); panel?.element.remove(); frame = panel = null; }
    drawn.clear();
    by('talk').replaceChildren();
    shown = null;
    if (selected) select(null);
    return;
  }
  drawTalk();
  drawPicture();
  if (fresh('agent', view.agents, view.agent)) by('agent').replaceChildren(...view.agents.map((one) => make('option', { value: one.id, selected: one.id === view.agent, disabled: Boolean(one.problem), title: one.problem ?? '' }, one.name)));
  by('agent').disabled = state !== 'idle';
  by('send').disabled = !view.agent;
  by('send').hidden = state !== 'idle';
  by('stop').hidden = state === 'idle' || state === 'checking';
}

let project = null;
creator.onView((next) => {
  view = next;
  // Another project: nothing of the last one stays.
  if (project !== view.project?.id) { project = view.project?.id; shown = null; selected = null; about = null; }
  draw();
});
new ResizeObserver(fit).observe(by('room'));

const send = () => {
  const text = by('message').value;
  if (!text.trim() || view.state !== 'idle') return;
  by('message').value = '';
  by('talk').scrollTop = by('talk').scrollHeight;
  void act('send', text, selected && { graphic: selected.graphic, selector: selected.selector, text: selected.text });
};
by('write').addEventListener('submit', (event) => { event.preventDefault(); send(); });
by('message').addEventListener('keydown', (event) => { if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); send(); } });
by('stop').addEventListener('click', () => act('stop'));
by('agent').addEventListener('change', () => act('agent', by('agent').value));
by('undo').addEventListener('click', () => act('undo'));
by('redo').addEventListener('click', () => act('redo'));
by('home').addEventListener('click', () => act('close'));
by('folder').addEventListener('click', () => act('folder'));
by('new').addEventListener('submit', (event) => { event.preventDefault(); const name = by('name').value; by('name').value = ''; void act('create', name); });
window.addEventListener('keydown', (event) => {
  if (!(event.ctrlKey || event.metaKey) || /^(INPUT|TEXTAREA)$/.test(event.target.tagName)) return;
  const key = event.key.toLowerCase();
  if (key !== 'z' && key !== 'y') return;
  event.preventDefault();
  void act(key === 'y' || event.shiftKey ? 'redo' : 'undo');
});

view = await act('view');
project = view?.project?.id;
draw();
