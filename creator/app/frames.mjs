// Small scripts that run inside a graphic's own frames. The control panel is the one NoaCG generated
// for the graphic, so what a person presses here is what an operator gets. Creator only gives it the
// look of the window and keeps the values it remembers in step with the files.

import { written } from '../src/plays.mjs';

const LOOK = `
  :root { color-scheme:dark; scrollbar-width:thin; scrollbar-color:#33394a transparent; --bg:#0d0f13; --panel:#0d0f13; --line:#33394a; --text:#e8edf2; --dim:#8b98a8; --accent:#f6a623; }
  body { font:14px/1.5 "IBM Plex Sans", "Segoe UI", system-ui, sans-serif; }
  header, .nolisten, .card > h2 { display:none !important; }
  main { max-width:none; padding:2px; }
  .card { border:0; padding:0; border-radius:0; box-shadow:none !important; display:flex; flex-wrap:wrap; gap:10px 14px; align-items:flex-end; }
  .card > div:has(> .field) { flex:1 1 380px; min-width:0; display:flex; flex-wrap:wrap; gap:10px 14px; align-items:flex-end; }
  .num-input { min-width:56px; }
  .field:has(.num-input) { flex-basis:250px; }
  .field { flex:1 1 180px; min-width:0; border:0; padding:0; }
  ::placeholder { color:var(--dim); opacity:1; }
  .field > label { text-transform:none; letter-spacing:0; font-size:12.5px; margin-bottom:5px; }
  input, textarea, select, button { border-radius:8px; }
  input, textarea, select { background:#0e1014; border-color:#566074; }
  button { background:transparent; color:#c6ccd6; }
  :focus-visible { outline:2px solid var(--accent); outline-offset:1px; }
  .ftable, .card > div:has(> .ftable), .field:has(.ftable) { flex:1 1 100%; min-width:0; }
  .ftable { overflow-x:auto; }
  .thumb:not([src]), .thumb[src=""] { display:none; }
  .events { flex:1 1 100%; }
  .events h3 { text-transform:none; letter-spacing:0; font-size:12.5px; margin:0 0 5px; }
  .actions { padding:8px 0 2px; position:sticky; bottom:0; z-index:1; background:var(--bg); flex:1 1 100%; }
  .actions button { min-height:39px; padding:8px 16px; }
  /* Beside the picture the panel is narrow, and its buttons still stand in one row. */
  @media (max-width:420px) { .actions { gap:6px; } .actions button { padding:8px 9px; white-space:nowrap; } }
  .creator-off .actions button:not(.primary) { opacity:.45; }
  .creator-cue .field:not(:focus-within), .creator-cue .ftable:not(:focus-within) { opacity:.45; }
  .actions .primary { flex:none; background:transparent; border-color:#5a4620; color:var(--accent); font-weight:600; }
`;

/** Runs in the panel, each time it or its graphic has loaded. `files` holds the values in the files. `kept` holds what
 *  a person typed in it before the project was closed: { opened, fields: { [key]: { value, was } } }, or before an undo.
 *  `kept.field` is the one that then changes, also to nothing typed. */
function panel(look, files, kept) {
  // A page on its way in or out has nothing to work on. It is asked again when it has loaded.
  if (!document.head) return;
  const graphics = typeof GRAPHICS === 'undefined' ? [] : GRAPHICS;
  const pending = () => sessionStorage.getItem('creator-press');
  if (!window.creatorRun && graphics.length) {
    // The graphic loads again whenever its files change, and so can this panel, in any order. The one
    // that comes last finds the other off air. So what was on air before is remembered here, over a
    // load in between, and played again when it does not come back by itself.
    const line = new BroadcastChannel(graphics[0].channel);
    const click = (word) => [...document.querySelectorAll('.actions button')].find((button) => button.textContent.includes(word))?.click();
    let [there, answers, run] = [false, false, null];
    // Many graphics have no states and never say whether they are on air. For those the last press counts, and a
    // mark on their page tells whether it loaded again since.
    const silent = graphics[0].stateNames && !Object.keys(graphics[0].stateNames).length;
    const page = () => {
      for (let at = 0; at < parent.length; at += 1) {
        try { if (parent[at] !== window && parent[at].document.readyState === 'complete') return parent[at]; } catch { /* The page of another graphic. */ }
      }
      return null;
    };
    // The panel keeps only the newest messages, and the last press can be older than those. A cue that was shown since is
    // a way in too, and is not in the log.
    const cueAt = () => Number(localStorage.getItem(`creator-cue-${graphics[0].channel}`) ?? 0);
    const lastPress = () => {
      const kept = `creator-last-${graphics[0].channel}`;
      const pressed = (JSON.parse(localStorage.getItem(`noacg-log-${graphics[0].channel}`) ?? 'null')?.sent ?? []).findLast(({ seq, msg }) => !(seq <= cueAt()) && (msg?.t === 'play' || msg?.t === 'stop'))?.msg.t;
      if (pressed) localStorage.setItem(kept, pressed);
      return pressed ?? localStorage.getItem(kept);
    };
    const end = () => { sessionStorage.removeItem('creator-press'); run = null; };
    window.creatorRun = () => { run ??= { left: 60, waited: 0, plays: 0, pressed: false }; };
    window.creatorEnd = end;
    // A cue of the show on the picture. It goes past the panel, so that what a person typed stays what it is: only the
    // panel's own values are kept and go to Studio.
    let cue = null;
    const markCue = (now) => {
      cue = now;
      if (cue) sessionStorage.setItem('creator-cue', '1'); else sessionStorage.removeItem('creator-cue');
      document.body.classList.toggle('creator-cue', Boolean(cue));
    };
    window.creatorCue = (values) => {
      if (!values) { endCue(); return cue; }
      end();
      const { seq = 0 } = sentNow();
      markCue({ values: { ...values }, read: seq });
      localStorage.setItem(`creator-cue-${channel}`, seq);
      localStorage.setItem(`creator-last-${channel}`, 'play');
      line.postMessage({ t: 'update', data: values });
      line.postMessage({ t: 'play' });
      return true;
    };
    // All the values of the panel, a way in or Stop end it. A button or a clock sends its own fields alone: they come on the
    // picture beside the words of the cue.
    const endCue = (gone) => {
      if (!cue) return;
      let ends = gone;
      for (const { seq, msg } of sentNow().sent ?? []) {
        if (seq <= cue.read) continue;
        cue.read = seq;
        const some = msg?.t === 'event' ? msg.payload : msg?.t === 'update' ? msg.data : null;
        if (some && (msg.t === 'event' || graphics[0].controls.some(({ key }) => !(key in some)))) Object.assign(cue.values, some);
        else if (some || ['play', 'stop', 'snap'].includes(msg?.t)) ends = true;
      }
      if (!ends) return;
      markCue(null);
      parent.postMessage({ creatorBoxes: true }, '*');
    };
    line.onmessage = ({ data }) => {
      if (data?.t === 'state') [there, answers] = [true, answers || data.state !== null];
      if (data?.t !== 'graphic-online') return;
      there = true;
      endCue(true);
      window.creatorRun();
      Object.assign(run, { waited: 0, plays: 0, pressed: run.pressed && answers });
    };
    // What a person presses counts from then on.
    document.addEventListener('click', (event) => { if (event.isTrusted && event.target.closest('.actions, .events')) end(); }, true);
    const [{ channel, setsClock = [], startTime }] = graphics;
    const sentNow = () => JSON.parse(localStorage.getItem(`noacg-log-${channel}`) ?? 'null') ?? {};
    const inBoxes = () => { const { data, typed } = sentNow(); return { ...data, ...(graphics[0].typedNow ? graphics[0].typedNow() : typed) }; };
    // What a person typed comes back when the project is opened again. A button that empties a table or adds to a score
    // is no typing, so it is known by comparing the values before the panel's own handlers and after them. Whatever is
    // sent later of a field that was typed in counts too.
    const CLEAR = '[data-testid="field-table-clear"]';
    const ownHand = `creator-hand-${channel}`;
    const handNow = () => JSON.parse(localStorage.getItem(ownHand) ?? 'null');
    let [before, emptied] = [null, false];
    const noteHand = () => {
      const [hand, { was } = {}] = [handNow(), window.creatorFrom ?? {}];
      if (!hand || !was) return hand;
      const { data = {} } = sentNow();
      const fields = { ...hand.fields };
      if (before) {
        const now = inBoxes();
        for (const key of Object.keys(now)) {
          if (!(key in was) || now[key] === (key in before ? before[key] : was[key])) continue;
          // Half a time is none: a clock's box counts once it is sent. So does a table that was emptied.
          const half = (emptied || setsClock.includes(key) || key === startTime) && now[key] !== data?.[key];
          fields[key] = { ...(half ? { value: fields[key]?.value } : { value: now[key] }), was: was[key], sent: data?.[key] };
        }
        before = null;
      }
      for (const [key, one] of Object.entries(fields)) {
        if (data?.[key] !== undefined && data[key] !== one.sent) fields[key] = { ...one, value: data[key], sent: data[key] };
        if (fields[key].value === one.was) delete fields[key];
      }
      const next = { ...hand, fields };
      if (JSON.stringify(next) !== JSON.stringify(hand)) localStorage.setItem(ownHand, JSON.stringify(next));
      return next;
    };
    const typing = ({ isTrusted, type, target }) => isTrusted && Boolean(target?.closest?.(type === 'click' ? `.field .seg, .names-list [role="option"], .flist tbody button:not(.step), .flist thead button, .flist-order input, ${CLEAR}` : '.field[data-key], .ftable'));
    for (const kind of ['input', 'change', 'blur', 'click', 'keydown']) window.addEventListener(kind, (event) => { before = typing(event) ? inBoxes() : null; emptied = Boolean(before && event.type === 'click' && event.target.closest(CLEAR)); }, true);
    // This page goes when another graphic is chosen, so the window hears of each value that was typed or pressed.
    // A page that has just loaded knows of no cue, but the picture can still have one: this page also loads by itself.
    // Then its own values come on the picture.
    if (sessionStorage.getItem('creator-cue')) {
      sessionStorage.removeItem('creator-cue');
      if (!pending()) sessionStorage.setItem('creator-press', 'Play');
    }
    parent.postMessage({ creatorBoxes: true }, '*');
    let told = null;
    const tell = () => {
      endCue();
      const { files: from, was } = window.creatorFrom ?? {};
      const hand = noteHand();
      const byHand = hand && Object.fromEntries(Object.entries(hand.fields).filter(([, { value }]) => value !== undefined).map(([key, { value, was: old }]) => [key, { value, was: old }]));
      const values = JSON.stringify({ data: inBoxes(), was, files: from, ...(byHand && { byHand, opened: hand.opened, put: hand.put }) });
      if (was && values !== told) { told = values; parent.postMessage({ creatorValues: JSON.parse(values) }, '*'); }
    };
    // At once, after the panel's own handlers: the next click can be the one that takes this page away.
    for (const kind of ['input', 'change', 'focusout', 'click', 'keydown']) window.addEventListener(kind, tell);
    setInterval(() => {
      tell();
      const on = silent ? lastPress() === 'play' : document.querySelector('.card.on-air') !== null;
      // As in Studio: only Play brings a graphic in. A graphic that has states and does not tell them keeps all its buttons.
      document.body.classList.toggle('creator-off', (answers || silent) && !on && !run);
      const shows = silent && page();
      if (shows && !run) shows.creatorSeen = true;
      if (!run) return void (on ? sessionStorage.setItem('creator-air', '1') : sessionStorage.removeItem('creator-air'));
      const word = pending();
      // The next load can come before this one is through.
      if (on && word !== 'Stop') sessionStorage.setItem('creator-air', '1');
      run.left -= 1;
      if (silent) {
        if (!shows && run.left) return;
        // A page that loaded again is empty.
        const again = shows && !shows.creatorSeen && on && !['Play', 'Stop'].includes(word);
        if (shows) shows.creatorSeen = true;
        if (word) click(word);
        if (again) click('Play');
        end();
      } else if (!there) {
        line.postMessage({ t: 'hello' });
        // A graphic without a state never answers.
        if (!run.left) { if (word) click(word); end(); }
      } else if (word && !run.pressed) {
        Object.assign(run, { pressed: true, waited: 0 });
        click(word);
      } else if ((run.waited += 1) < (answers ? 4 : 12)) return;
      else if (answers && !on && run.plays < 3 && (word === 'Play' || sessionStorage.getItem('creator-air'))) {
        Object.assign(run, { plays: run.plays + 1, waited: 0 });
        click('Play');
      } else {
        end();
        // Never came on: its files can be half written yet, and the first Play is for the next load.
        if (word === 'Play' && answers && !on) sessionStorage.setItem('creator-press', word);
      }
    }, 250);
  }
  if (!window.creatorLook) {
    window.creatorLook = true;
    const style = document.createElement('style');
    style.textContent = look;
    document.head.append(style);
    // The window makes room for the fields: how many lines they take depends on its width.
    const main = document.querySelector('main');
    if (main) new ResizeObserver(() => parent.postMessage({ creatorPanel: Math.ceil(main.getBoundingClientRect().bottom + scrollY) }, '*')).observe(main);
  }
  let again = false;
  for (const { channel, controls } of graphics) {
    const own = `creator-${channel}`;
    const now = Object.fromEntries(controls.map(({ key, defaultValue }) => [key, typeof defaultValue === 'string' && typeof files[key] === 'string' ? files[key] : defaultValue]));
    const known = JSON.parse(localStorage.getItem(own) ?? 'null');
    localStorage.setItem(own, JSON.stringify(now));
    if (!known) sessionStorage.setItem('creator-press', 'Play');
    // The panel can be older than the graphic: the check that renews it comes a moment after an edit. While it
    // has not sent anything, it would send its own.
    const sent = JSON.parse(localStorage.getItem(`noacg-log-${channel}`) ?? 'null')?.data;
    const before = (sent ? known : null) ?? Object.fromEntries(controls.map(({ key, defaultValue }) => [key, defaultValue]));
    // A value that changed in the files wins over the one that this panel remembers.
    const changed = Object.keys(now).filter((key) => JSON.stringify(before[key]) !== JSON.stringify(now[key]));
    const hand = JSON.parse(localStorage.getItem(`creator-hand-${channel}`) ?? 'null');
    const first = hand?.opened !== kept?.opened;
    const put = kept && Object.keys({ ...(first && kept.fields), ...kept.put }).filter((key) => key in now && (first || kept.put[key] !== hand.put?.[key]));
    if (kept && (first || put.length)) {
      // The first time since the project was opened, or the program put something into these boxes since. What was typed comes back where the files still say what they said then.
      const fields = Object.fromEntries(Object.entries(first ? {} : hand.fields).filter(([key]) => !changed.includes(key) && !put.includes(key)));
      for (const key of put) {
        const { [key]: { value, was } = {} } = kept.fields;
        if (key in kept.fields && String(now[key]) === String(was)) { fields[key] = { value, was: now[key], sent: value }; now[key] = value; }
        if ((key in fields || key in Object(kept.put)) && !changed.includes(key)) changed.push(key);
      }
      localStorage.setItem(`creator-hand-${channel}`, JSON.stringify({ opened: kept.opened, put: kept.put, fields }));
    } else if (hand && changed.some((key) => key in hand.fields)) {
      localStorage.setItem(`creator-hand-${channel}`, JSON.stringify({ ...hand, fields: Object.fromEntries(Object.entries(hand.fields).filter(([key]) => !changed.includes(key))) }));
    }
    if (!changed.length) continue;
    // Written as the panel goes: until then an answer of the graphic makes it save its old values again.
    addEventListener('pagehide', () => {
      const key = `noacg-log-${channel}`;
      const log = JSON.parse(localStorage.getItem(key) ?? 'null') ?? { v: 1, seq: 0, sent: [], data: null, state: null };
      log.data = { ...log.data, ...Object.fromEntries(changed.map((name) => [name, now[name]])) };
      localStorage.setItem(key, JSON.stringify(log));
    });
    again = true;
  }
  // What the values below the picture started from: only others than these were typed. Not while this page goes,
  // because it still has the values of before.
  const [first] = graphics;
  window.creatorFrom = again || !first ? null : { files, was: JSON.parse(localStorage.getItem(`creator-${first.channel}`)) };
  if (!again) return window.creatorRun?.();
  if (!sessionStorage.getItem('creator-press')) sessionStorage.setItem('creator-press', 'Update');
  location.reload();
}
export const panelLook = (files, kept = null) => `(${panel})(${written(LOOK)}, ${written(files)}, ${written(kept)})`;

/** A graphic without a panel, because it was never checked or is out of sight: it still shows itself.
 *  @param {Record<string, unknown>|null} [values] other ones than its files hold, which a panel would send it before Play */
export const firstPlay = (values = null) => `(() => { if (window.creatorPlayed) return; window.creatorPlayed = true; setTimeout(() => { const values = ${written(values)}; try { if (values && typeof update === "function") update(JSON.stringify(values)); } catch { /* it still plays */ } if (typeof play === "function") play(); }, 200); })()`;

/** Clicks what a graphic shows at a place, and tells whether there is anything. Its wide empty boxes
 *  let the click through to the graphic behind. */
function click(x, y) {
  const shows = (element) => {
    if (element === document.documentElement || element === document.body) return false;
    if (element.matches('img, video, canvas, svg *') || [...element.childNodes].some((node) => node.nodeType === 3 && node.data.trim())) return true;
    const { backgroundColor, backgroundImage, borderTopWidth } = getComputedStyle(element);
    return backgroundImage !== 'none' || !/^(transparent|rgba\(.*, 0\))$/.test(backgroundColor) || Number.parseFloat(borderTopWidth) > 0;
  };
  const on = document.elementsFromPoint(x, y).find((element) => element.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && shows(element));
  on?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y }));
  return Boolean(on);
}
export const clickAt = (x, y) => `(${click})(${Number(x)}, ${Number(y)})`;

/** What lies whole in a box and shows something: the texts and pictures, or else the shapes. */
function inBox(left, top, right, bottom) {
  const all = [...document.body.querySelectorAll('*')].filter((element) => {
    const { x, y, width, height } = element.getBoundingClientRect();
    return width > 0 && height > 0 && x >= left && y >= top && x + width <= right && y + height <= bottom && element.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  });
  const told = (element) => {
    const parts = [];
    for (let at = element; at && at !== document.documentElement; at = at.parentElement) {
      if (at.id && document.querySelectorAll(`#${CSS.escape(at.id)}`).length === 1) { parts.unshift(`#${CSS.escape(at.id)}`); break; }
      if (at === document.body) { parts.unshift('body'); break; }
      const alike = [...at.parentElement?.children ?? []].filter((one) => one.tagName === at.tagName);
      parts.unshift(`${at.tagName.toLowerCase()}${alike.length > 1 ? `:nth-of-type(${alike.indexOf(at) + 1})` : ''}`);
    }
    const { x, y, width, height } = element.getBoundingClientRect();
    return { selector: parts.join(' > '), text: (element.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 160), box: { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) } };
  };
  const words = all.filter((element) => element.matches('img, video, canvas, svg image') || [...element.childNodes].some((node) => node.nodeType === 3 && node.data.trim()));
  // A text cut into letters or words is one part, not many.
  const whole = words.map((element) => { let at = element; while (!at.id && at.parentElement && all.includes(at.parentElement) && [...at.parentElement.children].every((one) => /^(SPAN|B|I|EM|STRONG)$/.test(one.tagName))) at = at.parentElement; return at; });
  const shapes = () => all.filter((element) => { const { backgroundColor, backgroundImage } = getComputedStyle(element); return element.matches('svg *') || backgroundImage !== 'none' || !/^(transparent|rgba\(.*, 0\))$/.test(backgroundColor); });
  return [...new Set(whole.length ? whole : shapes())].slice(0, 20).map(told);
}
export const within = (box) => `(${inBox})(${box.map(Number).join(', ')})`;

/** Where the texts and the filled shapes of a graphic are, in the units of a picture 1920 wide, for the drawing
 *  that turns into it. `c` is 1 for a shape in a strong color. */
function shapes() {
  const parts = [];
  const [full, tall] = [innerWidth, innerHeight];
  const add = (k, c, { x, y, width, height }) => {
    if (width < 4 || height < 4 || x >= full || y >= tall || x + width <= 0 || y + height <= 0 || (width >= full * 0.98 && height >= tall * 0.98)) return;
    parts.push({ k, c, ...Object.fromEntries(Object.entries({ x, y, w: width, h: height }).map(([name, value]) => [name, Math.round(value * 1920 / full)])) });
  };
  for (const element of document.body?.querySelectorAll('*') ?? []) {
    if (!element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const box = element.getBoundingClientRect();
    // The ground of a box is often drawn by its own ::before or ::after, as large as the box.
    const own = getComputedStyle(element);
    const grounds = [own, ...['::before', '::after'].map((part) => getComputedStyle(element, part)).filter(({ content, position, width, height }) => content !== 'none' && position === 'absolute' && Number.parseFloat(width) >= element.offsetWidth * 0.9 && Number.parseFloat(height) >= element.offsetHeight * 0.9)];
    const color = grounds.map(({ backgroundColor }) => (backgroundColor.match(/[\d.]+/g) ?? []).map(Number)).find(([, , , a = 1]) => a > 0.05);
    if (color || grounds.some(({ backgroundImage }) => backgroundImage !== 'none') || element.matches('img, video, canvas, svg')) {
      const corner = Number.parseFloat(own.borderTopLeftRadius);
      const round = Math.abs(box.width - box.height) < 4 && (own.borderTopLeftRadius.endsWith('%') ? corner >= 50 : corner >= box.width * 0.45);
      const [r, g, b] = color ?? [0, 0, 0];
      add(round ? 'dot' : 'box', Math.max(r, g, b) - Math.min(r, g, b) > 70 ? 1 : 0, box);
    }
    for (const node of element.childNodes) {
      if (node.nodeType !== 3 || !node.data.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      add('text', 0, range.getBoundingClientRect());
    }
  }
  return parts.slice(0, 60);
}
export const shapesOf = () => `(${shapes})()`;

/** The size, typeface and color of an element, at the graphic's own size. */
function look(selector) {
  const element = document.querySelector(selector);
  if (!element) return {};
  const style = getComputedStyle(element);
  const root = getComputedStyle(document.documentElement);
  const factor = ['--scale', '--type-scale'].map((name) => Number.parseFloat(root.getPropertyValue(name)) || 1).reduce((a, b) => a * b);
  const plain = element instanceof HTMLElement;
  // Any way to write a color becomes #rrggbb.
  const pen = document.createElement('canvas').getContext('2d');
  pen.fillStyle = style.color;
  return {
    color: plain && /^#[0-9a-f]{6}$/.test(pen.fillStyle) ? pen.fillStyle : null,
    // A size that the graphic sets itself, to make a text fit, cannot be set from outside.
    size: element.style.fontSize || !plain ? null : Math.round(Number.parseFloat(style.fontSize) / factor),
    typeface: style.fontFamily.split(',')[0].trim().replace(/^["']|["']$/g, ''),
    shows: element.hasAttribute('data-count') ? null : (element.textContent ?? '').replace(/\s+/g, ' ').trim(),
  };
}
export const measure = (selector) => `(${look})(${written(selector)})`;

/** Takes the stylesheet of a graphic as its file is now, in place of the one it began with, so that it need not begin
 *  again. False when the page has no such stylesheet, or the typeface did not come. */
async function wear(family) {
  const old = [...document.querySelectorAll('link[rel~=stylesheet]')].find(({ href }) => new URL(href).pathname.endsWith('/css/template.css'));
  if (!old) return false;
  const next = old.cloneNode();
  const address = new URL(old.href);
  address.searchParams.set('creator', Date.now());
  next.href = address.href;
  const late = new Promise((resolve) => { setTimeout(resolve, 3000, false); });
  const there = await Promise.race([new Promise((resolve) => { next.onload = () => resolve(true); next.onerror = () => resolve(false); old.after(next); }), late]);
  if (!there) { next.remove(); return false; }
  old.remove();
  return Promise.race([document.fonts.load(`40px "${family}"`).then((faces) => faces.length > 0, () => false), late]);
}
export const wearing = (family) => `(${wear})(${written(family)})`;

/** Remembers whether the last click was one that adds to what is selected: the preview does not tell.
 *  And a drag over the graphic is a box, which the window draws. */
function clicks() {
  if (window.creatorClicks) return;
  window.creatorClicks = true;
  let [from, dragged] = [null, false];
  const tell = (event, end) => parent.postMessage({ creatorBox: [from.x, from.y, event.clientX, event.clientY], end }, '*');
  addEventListener('pointerdown', (event) => { dragged = false; from = event.isTrusted && event.button === 0 ? { x: event.clientX, y: event.clientY } : null; }, true);
  addEventListener('pointermove', (event) => {
    if (!from) return;
    if (!dragged && Math.hypot(event.clientX - from.x, event.clientY - from.y) < 12) return;
    if (!dragged) { dragged = true; document.documentElement.setPointerCapture?.(event.pointerId); getSelection()?.removeAllRanges(); }
    event.preventDefault();
    tell(event, false);
  }, true);
  addEventListener('pointerup', (event) => { if (from && dragged) tell(event, true); from = null; }, true);
  addEventListener('dragstart', (event) => event.preventDefault(), true);
  addEventListener('selectstart', (event) => { if (from) event.preventDefault(); }, true);
  addEventListener('click', (event) => {
    // The end of a drag is no click.
    if (dragged && event.isTrusted) { dragged = false; event.stopImmediatePropagation(); event.preventDefault(); return; }
    window.creatorMore = event.ctrlKey || event.metaKey || event.shiftKey;
  }, true);
}
export const hearClicks = () => `(${clicks})()`;
export const clickedMore = () => 'Boolean(window.creatorMore)';

/** Presses a button of the panel by its name, as the keys of Studio do. */
export const pressPanel = (name) => `window.creatorEnd?.(); [...document.querySelectorAll('.actions button')].find((button) => button.textContent.includes(${written(String(name))}))?.click()`;

/** The text of a selected part, for the bar on the picture: what the picture shows, and not what the files say when a
 *  person typed another word for it below. `told` is what `nowShown` answers, and `kept` what Creator knows of the boxes: a
 *  panel that loads again says nothing, and it can be older than the last change.
 *  @param {string|null} text what the files say, or null when it cannot be typed into
 *  @param {{ opened?: string, fields: Record<string, { value: unknown, was: unknown }>, put?: Record<string, number>, files?: Record<string, unknown> }} [kept] `files`: the values in them now
 *  @returns {{ text: string|null, field?: string, over?: { value: unknown } }} `over`: another word stands in its box `field` */
export function wordsOf(selector, text, told, kept = { fields: {} }) {
  const field = /^#([\w-]+)$/.exec(selector)?.[1];
  if (text === null || !field) return { text };
  const plain = (value) => (['string', 'number'].includes(typeof value) ? String(value).replace(/\s+/g, ' ').trim() : undefined);
  const typed = kept.fields[field];
  const file = kept.files?.[field];
  const known = told && told.opened === kept.opened && told.put?.[field] === kept.put?.[field] && String(told.files?.[field]) === String(file);
  const box = known ? { ...told.data, ...told.typed }[field] : typed && String(typed.was) === String(file) ? typed.value : undefined;
  const seen = told?.cue ? told.cue[field] : known ? told.data?.[field] : box ?? file;
  const other = (value) => plain(value) !== undefined && plain(value) !== text;
  const over = other(box) && { over: { value: box } };
  // A cue has words of its own, which are not changed here. Lines would be lost in a bar with one line.
  if (/\n/.test(String(seen ?? '').trim()) || (told?.cue && other(seen))) return { text: null, field, ...over };
  return { text: other(seen) ? String(seen) : text, field, ...over };
}

/** Shows a cue on the picture: its values, and then its way in. */
export const showCue = (values) => `Boolean(window.creatorCue?.(${written(values)}))`;

/** What the graphic on the picture got from its panel: its values, and what was pressed since it came in.
 *  A press that brought values is in the values already, so it is not pressed again. `cue`: the values of a cue of the
 *  show, while one is on the picture instead. They are never what the person typed. */
function shownNow() {
  // A panel that is still loading has nothing to say yet.
  if (typeof GRAPHICS === 'undefined') return null;
  const log = JSON.parse(localStorage.getItem(`noacg-log-${GRAPHICS[0].channel}`) ?? 'null');
  // A cue that was shown began the graphic from its start, as Play does, and is not in the log.
  const cueAt = Number(localStorage.getItem(`creator-cue-${GRAPHICS[0].channel}`) ?? 0);
  const sent = (log?.sent ?? []).filter(({ seq }) => !(seq <= cueAt)).map(({ msg }) => msg);
  const cue = window.creatorCue?.();
  const since = sent.slice(sent.findLastIndex(({ t }) => t === 'play' || t === 'stop') + 1);
  // What is typed and not sent waits beside the rest, and is not on the picture yet. A panel from before it could
  // tell that itself keeps a row of a list that is still being typed in its log.
  const typed = GRAPHICS[0].typedNow ? GRAPHICS[0].typedNow() : log?.typed ?? {};
  const { opened, put } = JSON.parse(localStorage.getItem(`creator-hand-${GRAPHICS[0].channel}`) ?? 'null') ?? {};
  return { data: log?.data ?? {}, typed, opened, put, ...window.creatorFrom, ...(cue && { cue: cue.values }), presses: since.filter(({ t, payload }) => t === 'next' || (t === 'event' && !payload)).map(({ t, event }) => event ?? t) };
}
export const nowShown = () => `(${shownNow})()`;

const originOf = (url) => URL.parse(url)?.origin.replace(/^ws:/, 'http:');

/** Whether a page may ask for this: Creator's own for what its policy lets through, and a graphic only for what
 *  its own address has. Other programs on this computer listen at addresses of the same kind. */
export function mayAsk({ url, resourceType, frame }, origins) {
  if (!/^(http|ws)s?:/.test(url) || resourceType === 'mainFrame') return true;
  const to = originOf(url);
  let from;
  try {
    let one = resourceType === 'subFrame' ? frame.parent : frame;
    // An empty frame in a graphic has no address of its own, and it asks for that graphic.
    while (one.parent && !/^https?:/.test(one.url)) one = one.parent;
    from = one.url;
  } catch { /* A frame on its way out has no address any more. It is told apart below. */ }
  return from && /^https?:/.test(from) ? to === originOf(from) : origins().includes(to);
}

/** What goes with every answer to a page. The addresses of the graphics differ only in their port, which is not enough for
 *  a process of its own: the first asks for one. The second keeps a page and the frames in it to its own address, and
 *  Chromium ends a page that tries a call between browsers (WebRTC). */
const ANSWERS = { 'Origin-Agent-Cluster': ['?1'], 'Connection-Allowlist': ['(response-origin);webrtc=block'] };
/** All that a page may do but open a window of the system, such as Print. It stands beside the policy that the answer has. */
const NO_DIALOGS = 'sandbox allow-downloads allow-forms allow-orientation-lock allow-pointer-lock allow-popups allow-popups-to-escape-sandbox allow-presentation allow-same-origin allow-scripts allow-top-navigation';

/** Keeps the pages of a session to the graphics that are open: what else they ask for goes to a proxy that does not exist.
 *  Chromium takes all of this computer for an exception until `<-loopback>`, so each graphic is named, before the first
 *  request to it goes out.
 *  @param {import('electron').Session} own
 *  @param {() => string[]} origins the addresses of the graphics */
export function only(own, origins) {
  let named;
  let set;
  const name = (hosts) => {
    if (named !== hosts) set = own.setProxy({ proxyRules: 'http://127.0.0.1:9', proxyBypassRules: ['<-loopback>', ...hosts ? [hosts] : []].join(';') });
    named = hosts;
    return set;
  };
  void name('');
  own.webRequest.onHeadersReceived({ urls: ['http://127.0.0.1/*'] }, ({ responseHeaders }, done) => {
    const policy = (name) => name.toLowerCase() === 'content-security-policy';
    const [policies, others] = [true, false].map((are) => Object.entries(responseHeaders ?? {}).filter(([name]) => policy(name) === are));
    done({ responseHeaders: { ...Object.fromEntries(others), ...ANSWERS, 'Content-Security-Policy': [...policies.flatMap(([, held]) => held), NO_DIALOGS] } });
  });
  own.webRequest.onBeforeRequest((details, done) => {
    if (!mayAsk(details, origins)) return void done({ cancel: true });
    if (!/^(http|ws):/.test(details.url)) return void done({ cancel: false });
    void name(origins().map((one) => new URL(one).host).join(';')).then(() => done({ cancel: false }), () => done({ cancel: true }));
  });
}
