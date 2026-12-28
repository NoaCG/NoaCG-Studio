// Finds the fields of a page that does not say which it has, as most templates for CasparCG do not. The first
// function runs in a copy of the page that nobody sees and that is thrown away after it. It gives the page test
// values, hears which ones the page reads, and looks where they turn up. Nothing of its answer is believed as it is.

/** So many fields are looked for, and shown. */
export const FIELDS = 200;
const VALUE = 10_000;

/** What a page has of the functions that a playout server calls. It is written before the code of each that asks. */
function calls() {
  // A server runs a line of code in the page, so one that is only a "const" there counts too.
  const at = (name) => { try { return (0, eval)(name); } catch { return undefined; } };
  /** The browser has a "stop" of its own, and many a template has an empty function because its guide had one. */
  const has = (name) => {
    const work = at(name);
    if (typeof work !== 'function') return false;
    const heard = work.webcg && at('webcg')?._listeners;
    if (heard) return Boolean(heard[name]?.length || (name === 'update' && heard.data?.length));
    const code = Function.prototype.toString.call(work);
    return !/^function stop\(\)\s*\{\s*\[native code\]\s*\}$/.test(code) && !/^[^{]*\{\s*\}$/.test(code.replace(/\/\*[^]*?\*\/|\/\/[^\n]*/g, ''));
  };
  const xml = (value) => value.replace(/[&<>"\n]/g, (sign) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\n': '&#10;' })[sign]);
  /** Texts as a program sends them. */
  const inForm = (form, values) => (form === 'xml'
    ? `<templateData>${Object.entries(values).map(([name, value]) => `<componentData id="${xml(name)}"><data id="text" value="${xml(String(value))}"/></componentData>`).join('')}</templateData>`
    : JSON.stringify(values));
  const send = (text) => (0, eval)(`update(${JSON.stringify(text)})`);
  return { at, has, inForm, send };
}
export const callsOf = `(${calls})()`;

/** One attempt, in a page that has just loaded.
 *  @param {'json'|'xml'} form of the text
 *  @param {boolean} guess whether names are tried that the page does not show, but only its scripts
 *  @param {boolean} past whether what the page says of its fields is passed over, because it cannot be used
 *  @param {number} most how many fields, and how long one text
 *  @returns `seen`: names whose value turned up, `read`: that it asked for by themselves, `sure`: that count anyway */
async function listen({ at, has, inForm, send }, form, guess, past, most, long) {
  const later = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
  const plain = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
  // Large ones by Adobe Animate begin a while after they have loaded.
  for (let left = 30; left && at('createjs') && !at('exportRoot'); left -= 1) await later(50);
  const answer = { has: Object.fromEntries(['update', 'play', 'next', 'stop'].map((name) => [name, has(name)])), others: Object.keys(window).filter((name) => !['update', 'play', 'next', 'stop', 'data', 'remove'].includes(name) && window[name]?.webcg === true).slice(0, 20) };

  // The page says it by itself, in the way that is the standard for it.
  const block = document.querySelector('script[name="graphics-data-definition"]');
  if (past) answer.broken = true;
  else if (block) {
    try {
      const said = JSON.parse((block.src ? await (await fetch(block.src)).text() : block.textContent).slice(0, 1e6));
      if (!plain(said?.properties)) throw new Error('No fields');
      return { ...answer, said: JSON.stringify(said) };
    } catch { answer.broken = true; }
  }
  if (!answer.has.update) return answer;

  const all = () => [...document.querySelectorAll('body *')].filter((one) => !/^(script|style|template|noscript)$/i.test(one.tagName)).slice(0, 5000);
  const words = (one) => [...one.childNodes].filter(({ nodeType, nodeName }) => (nodeType === 1 && !/^(script|style)$/i.test(nodeName)) || nodeType === 3).map((node) => (node.nodeName === 'BR' ? '\n' : node.textContent.replace(/\s+/g, ' '))).join('').replace(/ *\n */g, '\n').trim();
  /** Where each element is in the page: which child it is, from the outside in. */
  const placesOf = (elements) => {
    const [places, children] = [new Map(), new Map()];
    for (const one of elements) {
      const above = one.parentElement;
      children.set(above, (children.get(above) ?? 0) + 1);
      places.set(one, `${places.get(above) ?? ''}/${one.tagName}${children.get(above)}`);
    }
    return places;
  };
  const before = new Map();
  for (const [one, place] of placesOf(all())) {
    const was = { text: words(one), styled: one.children.length > 0, attributes: Object.fromEntries([...one.attributes].map(({ name, value }) => [name, value])) };
    before.set(one, was).set(place, was);
  }
  /** Names to try, each with what stands there now. Some are fields also when the page takes no notice of them. */
  const names = new Map();
  const add = (name, start, sure = false, styled = false) => { if (name && name.length <= 200 && (names.size < most || names.has(name))) { const known = names.get(name); names.set(name, { start: known?.start ?? start, sure: known?.sure || sure, styled: known?.styled || styled }); } };
  const NUMBERED = /^_?f\d{1,3}$/;
  const example = plain(window.debugData) ? window.debugData : {};
  try { answer.examples = JSON.stringify(example); } catch { /* it cannot be sent */ }
  if (answer.examples?.length > 1e6) delete answer.examples;
  for (const [name, value] of Object.entries(example)) if (!value || typeof value !== 'object' || typeof value.text === 'string') add(name, String(value?.text ?? value ?? ''), true);
  for (const [one, { text, styled }] of before) if (typeof one !== 'string' && one.id && (NUMBERED.test(one.id) || (text && [...one.children].every(({ tagName }) => tagName === 'BR')))) add(one.id, text, NUMBERED.test(one.id), styled);
  /** The texts of a page by Adobe Animate are no elements. */
  const drawn = (root, depth = 0) => (depth < 4 && plain(root) ? Object.entries(root).flatMap(([name, one]) => (name === 'parent' || !plain(one) ? [] : typeof one.text === 'string' ? [[name, one]] : one.children ? drawn(one, depth + 1) : [])) : []);
  const texts = drawn(at('exportRoot'));
  for (const [name, { text }] of texts) add(name, text);
  // Those that Creator put into the page say nothing of it.
  const scripts = await Promise.all([...document.scripts].filter((one) => !/creatorTemplate|noacgPreview/.test(one.textContent)).map(async (one) => { try { return one.src ? await (await fetch(one.src)).text() : one.textContent; } catch { return ''; } }));
  const shown = new Set(names.keys());
  for (const text of scripts) if (text.length < 1e6) for (const [name] of text.matchAll(/(?<![\w#$])_?f\d{1,3}(?!\w)/g)) if (!shown.has(name)) { if (guess) add(name, null); else answer.more = true; }
  answer.xml = scripts.some((text) => /componentData|templateData/.test(text));

  // Numbers, because a template can write its texts in capitals or count with them.
  const marks = [];
  const markOf = (name) => { if (!marks.includes(name)) marks.push(name); return `9041${1000 + marks.indexOf(name)}7`; };
  const [read, seen] = [new Set(), new Map()];
  const sent = inForm(form, Object.fromEntries([...names.keys()].map((name) => [name, markOf(name)])));
  const OTHERS = /^(__|\$\$|_is|\d)|^(nodeType|nodeName|jquery|window|then|toJSON)$/;
  const { parse } = JSON;
  /** Only what the page makes of this one text is heard. What it asks it for gets a mark too. */
  JSON.parse = function (text, ...more) {
    const data = parse.call(this, text, ...more);
    if (typeof text !== 'string' || text.trim() !== sent || !plain(data)) return data;
    const want = (name) => {
      if (typeof name !== 'string' || name.length > 200 || OTHERS.test(name) || name in Array.prototype) return;
      const there = Object.hasOwn(data, name);
      // One that goes through all of them asks for each. One that is not there it wants by itself.
      if (there && answer.lists) return;
      if (!there && marks.length < most) data[name] = markOf(name);
      if (Object.hasOwn(data, name)) read.add(name);
    };
    return new Proxy(data, {
      get: (from, name, self) => { want(name); return Reflect.get(from, name, self); },
      has: (from, name) => { want(name); return Reflect.has(from, name); },
      getOwnPropertyDescriptor: (from, name) => { want(name); return Reflect.getOwnPropertyDescriptor(from, name); },
      ownKeys: (from) => { answer.lists = true; return Reflect.ownKeys(from); },
    });
  };

  /** What stood where the mark stands now. Two values in one text cannot be told apart, and an empty one looks better than "undefined". */
  const startOf = (was, now, mark) => {
    const [head, tail] = [now.slice(0, now.indexOf(mark)), now.slice(now.indexOf(mark) + mark.length)];
    return was.length >= head.length + tail.length && was.startsWith(head) && was.endsWith(tail) ? was.slice(head.length, was.length - tail.length) : '';
  };
  const look = () => {
    const note = (now, was, styled = false) => { for (const [mark, number] of now.matchAll(/9041(\d{4})7/g)) { const name = marks[number - 1000]; if (name !== undefined && !seen.has(name)) seen.set(name, { start: was === undefined ? null : startOf(was, now, mark), styled }); } };
    let places;
    // A page can make its elements anew. Then the one that stood there tells what it was.
    const wasOf = (one) => before.get(one) ?? before.get((places ??= placesOf(all())).get(one));
    for (const one of all()) {
      if (one.textContent.includes('9041') && ![...one.children].some((child) => child.textContent.includes('9041'))) {
        const was = wasOf(one);
        note(words(one), was?.text, was?.styled);
      }
      for (const { name, value } of one.attributes) if (value.includes('9041')) { const was = wasOf(one); note(value, was && (was.attributes[name] ?? '')); }
    }
    for (const [name, one] of texts) if (one.text.includes?.('9041')) note(one.text, names.get(name).start);
    return seen.size > 0;
  };
  /** Some write their texts, or a part of them, only while they come in. */
  const allSeen = () => look() && [...read].every((name) => seen.has(name));
  for (const work of [() => send(sent), () => answer.has.play && (0, eval)('play()')]) {
    try { await Promise.race([work(), later(300)]); } catch { /* a fault that the person hears of when it plays */ }
    for (let left = 6; left && !allSeen(); left -= 1) await later(50);
  }
  await later(50);
  look();
  const sure = [...names.keys()].filter((name) => names.get(name).sure);
  const about = (name) => { const [known, found] = [names.get(name), seen.get(name)]; return { name, start: (known?.start ?? found?.start ?? null)?.slice(0, long) ?? null, styled: Boolean(known?.styled || found?.styled) }; };
  return { ...answer, sure: sure.map(about), seen: [...seen.keys()].slice(0, most).map(about), read: [...read].slice(0, most).map(about) };
}
export const listens = (form, guess, past) => `(${listen})(${callsOf}, ${JSON.stringify(form)}, ${guess === true}, ${past === true}, ${FIELDS}, ${VALUE})`;

const list = (value) => (Array.isArray(value) ? value : []);
/**
 * Listens as often as it takes.
 * @param {(form: 'json'|'xml', guess: boolean, past: boolean) => Promise<object|null|undefined>} attempt one in a page that has just loaded
 * @param {(said: object) => boolean} fits whether what the page says of its fields can be used
 * @returns {Promise<object|null>} for `pageControls`, null when the page did not answer
 */
export async function hear(attempt, fits) {
  let past = false;
  const both = async (form) => {
    const first = await attempt(form, false, past);
    if (!first) return null;
    const second = first.more === true && await attempt(form, true, past);
    const of = (what) => [...list(first[what]).slice(0, FIELDS), ...list(second?.[what]).slice(0, FIELDS)];
    return { ...first, seen: of('seen'), read: of('read'), lists: first.lists === true || second?.lists === true };
  };
  let json = await both('json');
  if (typeof json?.said === 'string') {
    if (fits(json)) return json;
    past = true;
    json = await both('json');
  }
  if (json) json.sure = list(json.sure);
  if (!json || json.has?.update !== true) return json;
  if (json.seen.length) return { ...json, form: 'json', fields: [...json.sure, ...json.seen, ...json.read] };
  // One that stops here has at least said what it is.
  const xml = await both('xml');
  if (xml?.seen.length) return { ...xml, form: 'xml', lists: false, fields: [...list(xml.sure), ...xml.seen] };
  const form = json.read.length || json.xml !== true ? 'json' : 'xml';
  return { ...json, form, fields: [...json.sure, ...json.read] };
}
