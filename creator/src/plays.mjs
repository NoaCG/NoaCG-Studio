// Plays a template from elsewhere the way its own program does: an SPX server, an OGraf player, or CasparCG. The first
// functions run in the page of the template. Nothing that comes back from there is believed before it is looked at.

import { callsOf, FIELDS } from './listen.mjs';

export { FIELDS };

const CHOICES = 200;
const VALUE = 10_000;

/** What both share. It is written into the page before each of them. */
function around() {
  const [asked, faults] = [new Set(), []];
  const short = (value) => String(value).slice(0, 200);
  const waiting = [];
  let news = 0; // so many times there was something new to say
  const tell = () => { news += 1; for (const answer of waiting.splice(0)) answer(news); };
  const fault = (value) => {
    let words = 'An error without words';
    // What was interrupted on purpose is no fault, and neither is a word of the browser about its own layout.
    try { words = value?.name === 'AbortError' ? null : short(value?.message ?? value); } catch { /* it has none */ }
    if (!words || words.startsWith('ResizeObserver loop') || faults.length >= 5 || faults.includes(words)) return;
    faults.push(words);
    tell();
  };
  // A picture or a script that cannot be had has no words, and is named among the missing files.
  addEventListener('error', (event) => { if (event.message) fault(event.error?.name === 'AbortError' ? event.error : event.message); else tell(); }, true);
  addEventListener('unhandledrejection', ({ reason }) => fault(reason));
  addEventListener('securitypolicyviolation', ({ blockedURI }) => { const known = asked.size; if (known < 20) asked.add(short(blockedURI)); if (asked.size > known) tell(); });
  // No page keeps a server from loading it again.
  addEventListener('beforeunload', (event) => event.stopImmediatePropagation(), true);
  let own; // how many faults the page had before anything was pressed
  let turn = 0;
  /** @param {object} does by the names of the buttons */
  const offer = (does, more) => Object.defineProperty(window, 'creatorTemplate', { value: Object.freeze({
    ...more,
    /** Presses a button. An animation can take longer than anybody waits here.
     *  @returns {Promise<boolean>} false only for a page that loads again first */
    async press(what, ...args) {
      // What an earlier press brought is over. A Stop also comes by itself, and nobody has read it then.
      if (what !== 'stop') faults.length = Math.min(faults.length, own ??= faults.length);
      const work = (async () => does[what](...args))();
      const mine = turn += 1;
      // Also one that fails after nobody waits for it any more, unless another press came in between and ended it.
      work.catch((error) => { if (mine === turn) fault(error); });
      try { return await Promise.race([work, new Promise((resolve) => { setTimeout(resolve, 1000); })]) !== false; } catch { return true; }
    },
    /** Answers once there is more to say than after `seen` times. */
    news: (seen) => (news > seen ? news : new Promise((resolve) => { waiting.push(resolve); })),
    said: () => ({ asked: [...asked], faults: [...faults] }),
  }) });
  return { offer, short };
}

/** Stands in for an SPX server. */
function asSpx({ offer, short }, most, choices) {
  const heard = {};
  const definition = () => (typeof SPXGCTemplateDefinition === 'undefined' ? null : SPXGCTemplateDefinition);
  const fields = () => { const all = definition()?.DataFields; return Array.isArray(all) ? all.filter((one) => one && typeof one === 'object') : []; };
  const lines = (value) => value.replace(/\r?\n/g, '<br>');
  const SIGNS = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;', '\\': '&#92;' };
  /** SPX sends every text in this form, and its templates read it so: docs/SPX_ON_A_REAL_SERVER.md. */
  const safe = (value) => value.replace(/[&<>"'\\]/g, (sign) => SIGNS[sign]);
  const KEPT = 'creatorTyped';
  let typed = {};
  try { typed = JSON.parse(sessionStorage.getItem(KEPT)) ?? {}; } catch { /* nothing was typed */ }
  const began = JSON.stringify(typed);
  let played = false;
  /** SPX loads the page for each Play: a template can count its steps, or read its texts only then. The first Play
   *  is for the page as it is. One that cannot be told of new texts is loaded again with them.
   *  Who asked for the Play hears that the page has loaded, and asks again. */
  const anew = (values, again) => {
    typed = values;
    const now = JSON.stringify(values);
    if (!again && (now === began || typeof window.update === 'function' || heard.update?.length)) return false;
    try {
      sessionStorage.setItem(KEPT, now);
      if (sessionStorage.getItem(KEPT) !== now) return false;
      location.reload();
      return true;
    } catch { return false; }
  };
  const written = () => ({
    ...Object.fromEntries(fields().flatMap((one) => { try { return one.field === undefined ? [] : [[String(one.field), lines(String(one.value ?? ''))]]; } catch { return []; } })),
    ...Object.fromEntries(Object.entries(typed).map(([field, value]) => [field, lines(value)])),
  });
  const data = () => Object.fromEntries(Object.entries(written()).map(([field, value]) => [field, safe(value)]));
  const xml = () => definition()?.dataformat === 'xml';
  const inForm = () => (xml() ? `<templateData>${Object.entries(data()).map(([field, value]) => `<componentData id="${safe(field)}"><data id="text" value="${value}"/></componentData>`).join('')}</templateData>` : JSON.stringify(data()));
  const asPage = () => {
    const all = document.implementation.createDocument(null, 'spxData');
    for (const [field, value] of Object.entries(written())) try { all.documentElement.append(Object.assign(all.createElement(field), { textContent: value })); } catch { /* no name for an element */ }
    return all;
  };
  window.spxRenderer = { on: (name, work) => { (heard[name] ??= []).push(work); }, off: (name, work) => { heard[name] = (heard[name] ?? []).filter((one) => one !== work); }, fps: 25 };
  let own;
  Object.defineProperty(window, 'spxData', { configurable: true, get: () => own ?? (xml() ? asPage() : data()), set: (value) => { own = value; } });
  // The browser has a function of its own for "stop".
  const call = (name, ...args) => { if (typeof window[name] === 'function' && !/\{\s*\[native code\]\s*\}\s*$/.test(Function.prototype.toString.call(window[name]))) return window[name](...args); return undefined; };
  const tell = (name) => { for (const work of heard[name] ?? []) work(data()); };
  offer({
    play(values) { if (anew(values, played)) return false; played = true; call('update', inForm()); call('play'); tell('play'); return true; },
    update(values) { if (anew(values)) return; call('update', inForm()); tell('update'); },
    next() { call('next'); tell('continue'); },
    stop() { call('stop'); tell('stop'); },
    // What a button does is a line of code in the definition.
    action(values, at) { return (0, eval)(String(fields().filter((one) => one.ftype === 'button')[at].fcall)); },
  }, {
    read() {
      try {
        if (!definition()) return { none: true };
        const all = fields();
        const read = (one) => { try { return { field: one.field === undefined ? null : short(one.field), ftype: short(one.ftype), title: short(one.title ?? ''), value: String(one.value ?? '').slice(0, 10_000), items: Array.isArray(one.items) ? one.items.slice(0, choices).map((item) => ({ text: short(item?.text ?? ''), value: short(item?.value ?? '') })) : null }; } catch { return null; } };
        return { steps: Number(definition().steps), out: short(definition().out), count: all.length, fields: all.slice(0, most).map(read) };
      } catch (error) { return { wrong: short(error?.message ?? error) }; }
    },
  });
}
export const spxServer = `() => (${asSpx})((${around})(), ${FIELDS}, ${CHOICES})`;

/** Stands in for an OGraf player. */
function asOgraf({ offer }, { main, width, height }) {
  let element;
  let name;
  const place = () => {
    element?.remove();
    element = document.createElement(name);
    Object.assign(element.style, { position: 'absolute', inset: 0 });
    document.body.append(element);
  };
  const made = (async () => {
    if (!main) throw new Error('Its script is outside of the graphic.');
    const { default: Graphic } = await import(main);
    if (typeof Graphic !== 'function') throw new Error('Its script exports no graphic.');
    let known = 'creator-graphic';
    try { customElements.define(known, Graphic); } catch (error) { known = customElements.getName(Graphic); if (!known) throw error; }
    name = known;
    place();
  })();
  const good = (answer) => { if (answer?.statusCode >= 400) throw new Error(`${answer.statusCode} ${answer.statusMessage ?? ''}`.trim()); };
  let loaded = null;
  let on = false;
  let plays = 0; // a Play waits before it begins, and only the last one does
  /** Nothing is asked of a graphic before it has loaded. One that refused what it was given starts anew at the next press. */
  const ready = (data) => {
    loaded ??= made.then(() => element.load({ data, renderType: 'realtime', renderCharacteristics: { resolution: { width, height }, frameRate: 50 } })).then(good).catch((error) => {
      if (name) { place(); loaded = null; }
      throw error;
    });
    return loaded;
  };
  offer({
    async play(data) {
      const mine = plays += 1;
      const first = !loaded;
      await ready(data);
      // So that it comes in again. Whether it went off by itself since then is its own affair. One that is on its way
      // out still would take the new one with it.
      if (on && mine === plays) await Promise.race([(async () => element.stopAction({ skipAnimation: true }))().catch(() => {}), new Promise((resolve) => { setTimeout(resolve, 2000); })]);
      if (!first && mine === plays) good(await element.updateAction({ data, skipAnimation: true }));
      // A Stop, or another Play, came in the meantime.
      if (mine !== plays) return;
      on = true;
      // From its first step, also after a Stop: that leaves a graphic behind its last one.
      good(await element.playAction({ goto: 0 }));
    },
    async update(data) { await ready(data); good(await element.updateAction({ data })); },
    async next(data) { await ready(data); on = true; good(await element.playAction({ delta: 1 })); },
    async stop() { plays += 1; if (!loaded) return; await loaded; on = false; good(await element.stopAction({})); },
    async action(data, id) { await ready(data); good(await element.customAction({ id, payload: {} })); },
  });
}
export const ografPlayer = `(size) => (${asOgraf})((${around})(), size)`;

/** Stands in for CasparCG, or for any program that shows a page and calls its functions. */
function asServer({ offer }, { has, inForm, send }) {
  // Many templates look for these to know that they are on air, and show their own test buttons without them.
  window.caspar = window.casparcg = {};
  // Each is a call of its own there: a fault in one does not keep the next from it.
  const call = async (name) => (has(name) ? (0, eval)(`${name}()`) : undefined);
  let fresh = true;
  const tell = async (what) => { if (what && has('update')) return send(inForm(what.form, what.values)); return undefined; };
  offer({
    // The server loads the page for each new Play. Who asked hears of that, and asks again.
    async play(what) { if (!fresh) { location.reload(); return false; } fresh = false; await Promise.all([tell(what), call('play')]); return true; },
    async update(what) { fresh = false; await tell(what); },
    async next() { fresh = false; await call('next'); },
    async stop() { fresh = false; await call('stop'); },
  });
}
export const pageServer = `() => (${asServer})((${around})(), ${callsOf})`;

// ── In Creator ──

const text = (value, most) => (typeof value === 'string' ? value.replace(/\r\n?/g, '\n').replace(/[^\P{Cc}\n]+/gu, ' ').slice(0, most) : '');
/** Text of a template on one line, shortened. */
export const line = (value, most = 120) => text(value, most).replace(/\s+/g, ' ').trim();
/** Text as it is typed: a template has its lines divided for a page. */
const typed = (value) => text(value, VALUE).replace(/<br\s*\/?>/gi, '\n');

const KINDS = { textfield: 'text', textarea: 'lines', dropdown: 'choice', number: 'number', checkbox: 'check', color: 'color', filelist: 'text', caption: 'note', instruction: 'note' };

/** The controls of an SPX template, from what its page said about its definition.
 *  @returns {{ fields: object[], more: number, steps: number, actions: object[], others: string[], leaves?: number, wrong?: string }}
 *   `leaves`: after how many milliseconds a server takes it off by itself */
export function spxControls(said) {
  const none = { fields: [], more: 0, steps: 1, actions: [], others: [] };
  if (!said || typeof said !== 'object' || !Array.isArray(said.fields)) return { ...none, wrong: said?.none ? 'Its definition is missing' : `Its definition cannot be read${typeof said?.wrong === 'string' ? `: ${JSON.stringify(line(said.wrong))}` : ''}` };
  const fields = [];
  const actions = [];
  let more = Number.isInteger(said.count) ? Math.max(0, said.count - said.fields.length) : 0;
  let buttons = 0;
  for (const one of said.fields.slice(0, FIELDS)) {
    if (!one || typeof one !== 'object') { more += 1; continue; }
    const title = line(one.title);
    if (one.ftype === 'button') { actions.push({ key: buttons, title: title || `Button ${buttons + 1}` }); buttons += 1; continue; }
    const type = Object.hasOwn(KINDS, one.ftype) ? KINDS[one.ftype] : ['hidden', 'divider', 'spacer'].includes(one.ftype) ? null : 'text';
    if (!type) continue;
    if (type === 'note') { const note = line(one.value, 400) || title; if (note) fields.push({ type, title: note }); continue; }
    const key = typeof one.field === 'string' ? one.field.slice(0, 200) : '';
    if (!key || fields.some((other) => other.key === key)) continue;
    const items = type === 'choice' && Array.isArray(one.items) ? one.items.slice(0, CHOICES).map((item) => ({ title: line(item?.text) || line(item?.value), value: text(item?.value, 200) })) : null;
    const value = type === 'choice' ? text(one.value, 200) : typed(one.value);
    fields.push({ key, type: type === 'choice' && !items?.length ? 'text' : type === 'text' && value.includes('\n') ? 'lines' : type, title: title || key, value: type === 'check' ? value === '1' : value, ...(items?.length && { items }) });
  }
  const leaves = typeof said.out === 'string' && /^\s*[1-9]\d{0,8}\s*$/.test(said.out) && Number(said.out);
  return { fields, more, steps: Number.isInteger(said.steps) && said.steps > 1 ? said.steps : said.out === 'none' ? 0 : 1, actions, others: [], ...(leaves && { leaves }) };
}

/** Whether a field can have this name. */
export const mayName = (name) => typeof name === 'string' && name !== '' && name.length <= 200 && line(name, 200) === name && !(name in Object.prototype);

/** The controls of a page, from what was heard in it.
 *  @param {object} said the answer of `listens`, null when there was none
 *  @param {string[]} added fields that the person named */
export function pageControls(said, added = []) {
  const has = record(said?.has);
  let about = { fields: [], more: 0, starts: {} };
  let broken = said?.broken === true;
  const parsed = (value) => { try { return record(JSON.parse(value)); } catch { return {}; } };
  let form = said?.form === 'xml' ? 'xml' : 'json';
  if (typeof said?.said === 'string') {
    const schema = parsed(said.said);
    if (record(record(schema.gddPlayoutOptions).client).dataformat === 'casparcg-xml') form = 'xml';
    // It is a stranger's word, and can be anything.
    try {
      const { fields, more } = ografControls({ schema });
      const good = fields.filter(({ key }) => mayName(key));
      const starts = startsOf({ schema });
      JSON.stringify(starts);
      about = { fields: good, more: more + fields.length - good.length, starts, schema };
    } catch { broken = true; }
  } else if (Array.isArray(said?.fields)) {
    const starts = parsed(said.examples);
    const fields = [];
    for (const one of said.fields.slice(0, 5 * FIELDS)) {
      const key = typeof one?.name === 'string' ? one.name : '';
      if (fields.length === FIELDS || !mayName(key) || fields.some((other) => other.key === key)) continue;
      const start = own(starts, key);
      const value = typeof start === 'boolean' ? start : text(one.start, VALUE);
      fields.push({ key, type: typeof value === 'boolean' ? 'check' : value.includes('\n') ? 'lines' : 'text', title: key, value, ...(typeof one.start !== 'string' && { unknown: true }), ...(one.styled === true && { styled: true }) });
    }
    // The usual names have an order of their own.
    if (fields.every(({ key }) => /^_?f\d+$/.test(key))) fields.sort((a, b) => a.key.replace(/\D/g, '') - b.key.replace(/\D/g, ''));
    about = { fields, lists: said.lists === true, more: Object.keys(starts).filter((key) => !fields.some((one) => one.key === key)).length, starts };
  }
  const more = added.filter((key) => mayName(key) && !about.fields.some((one) => one.key === key)).map((key) => ({ key, type: 'text', title: key, value: '', unknown: true, added: true }));
  return {
    ...about, form, fields: [...about.fields, ...more], steps: has.next === true ? -1 : 1, actions: [], others: (Array.isArray(said?.others) ? said.others : []).slice(0, 20).map((name) => line(name)).filter(Boolean),
    has: { update: has.update === true, stop: has.stop === true, broken },
    ...(!said && { wrong: 'It stopped answering while Creator looked for its fields' }),
  };
}

const own = (all, key) => (Object.hasOwn(all, key) ? all[key] : undefined);
const record = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {});
/** What a schema permits of a number: whole ones only, and from where to where. */
const limitsOf = ({ type, minimum, maximum }) => {
  const whole = type === 'integer';
  return { ...(whole && { whole }), ...(Number.isFinite(minimum) && { min: whole ? Math.ceil(minimum) : minimum }), ...(Number.isFinite(maximum) && { max: whole ? Math.floor(maximum) : maximum }) };
};
/** The nearest number that is permitted. */
const within = (value, { whole, min = -Infinity, max = Infinity }) => Math.max(min, Math.min(max, whole ? Math.round(value) : value));
/** What a schema starts with, also for the parts that Creator has no field for. */
const startOf = (schema) => {
  const { type, default: start, properties, enum: allowed, minLength, pattern, format, minItems } = record(schema);
  if (start !== undefined) return start;
  // Nothing else than one of these is right, and the list on the screen begins with the same one.
  if (Array.isArray(allowed) && allowed.length) return allowed.find((one) => ['string', 'number'].includes(typeof one)) ?? allowed[0];
  if (properties) return Object.fromEntries(Object.entries(record(properties)).map(([key, one]) => [key, startOf(one)]).filter(([, value]) => value !== undefined));
  if (type === 'number' || type === 'integer') return within(0, limitsOf(record(schema)));
  // An empty one goes only where it is permitted.
  if (minLength > 0 || pattern !== undefined || format !== undefined || minItems > 0) return undefined;
  return { string: '', boolean: false, array: [] }[type];
};
/** What the whole of a graphic starts with. Its schema can have a default of its own, for some of the fields. */
const startsOf = (manifest) => {
  const schema = record(manifest.schema);
  return { ...record(startOf({ ...schema, default: undefined, type: 'object', properties: record(schema.properties) })), ...record(schema.default) };
};

/** The controls of an OGraf graphic, from its manifest. */
export function ografControls(manifest) {
  const starts = startsOf(manifest);
  const all = Object.entries(record(record(manifest.schema).properties)).filter(([, one]) => record(one).hidden !== true);
  const fields = [];
  for (const [key, raw] of all) {
    const one = record(raw);
    const start = own(starts, key);
    const choices = Array.isArray(one.enum) ? one.enum.filter((value) => ['string', 'number'].includes(typeof value)) : [];
    const gdd = typeof one.gddType === 'string' ? one.gddType : '';
    const type = choices.length ? 'choice' : one.type === 'boolean' ? 'check' : ['number', 'integer'].includes(one.type) ? 'number' : one.type !== 'string' ? null : /^color-rrggbb$/.test(gdd) ? 'color' : /^multi-line/.test(gdd) || String(start).includes('\n') ? 'lines' : 'text';
    if (!type || fields.length === FIELDS) continue;
    const labels = record(record(one.gddOptions).labels);
    fields.push({ key, type, title: line(one.title) || line(key), value: type === 'check' ? start === true : text(String(start ?? ''), VALUE), ...(type === 'number' && limitsOf(one)), ...(choices.length && { items: choices.slice(0, CHOICES).map((value) => ({ title: line(labels[value]) || line(String(value)), value: String(value).slice(0, 200) })) }) });
  }
  const named = (Array.isArray(manifest.customActions) ? manifest.customActions : []).filter((one) => typeof record(one).id === 'string').slice(0, 50);
  const needs = (one) => Object.keys(record(record(one.schema).properties)).length > 0;
  const titleOf = (one) => line(one.name) || line(one.id);
  return {
    fields, more: all.length - fields.length, steps: Number.isInteger(manifest.stepCount) ? manifest.stepCount : 1,
    actions: named.filter((one) => !needs(one)).map((one) => ({ key: one.id, title: titleOf(one) })), others: named.filter(needs).map(titleOf),
  };
}

/** Whether what a page says of its fields can be used. */
export const fits = (said) => !pageControls(said).has.broken;

/** What the person typed, for the fields that are there, in the form that the template takes.
 *  @param {{ format: string, manifest?: object }} about */
export function valuesFor({ format, manifest }, controls, wanted) {
  const { fields } = controls;
  if (format === 'html') return pageValues(controls, wanted);
  const told = fields.filter(({ key }) => key !== undefined && Object.hasOwn(wanted, key));
  if (format === 'spx') return Object.fromEntries(told.map(({ key, type }) => [key, type === 'check' ? (wanted[key] === true ? '1' : '0') : text(String(wanted[key]), VALUE)]));
  const starts = startsOf(manifest);
  return { ...starts, ...Object.fromEntries(told.map((one) => [one.key, typedFor(one, manifest.schema, starts, wanted)])) };
}

/** What was typed, as the schema wants it. */
function typedFor({ key, type }, schema, starts, wanted) {
  const properties = record(record(schema).properties);
  if (type === 'check') return wanted[key] === true;
  const value = text(String(wanted[key]), VALUE);
  if (type === 'choice') return record(properties[key]).enum.find((one) => String(one) === value) ?? own(starts, key);
  if (type !== 'number') return value;
  return value.trim() && Number.isFinite(Number(value)) ? within(Number(value), limitsOf(record(properties[key]))) : own(starts, key);
}

/** What a page gets, and in which form, or null for nothing. Texts that stand in it already are not sent until the
 *  person typed something: until then it shows its own. After that the others go with it, or the page would write
 *  "undefined" there. One that goes through all that it gets can do without those that would lose their line breaks. */
function pageValues({ fields, starts, schema, form, lists }, wanted) {
  const typed = fields.filter(({ key }) => Object.hasOwn(wanted, key));
  /** An example shows in which form the page wants a value. */
  const like = (start, value) => (typeof start?.text === 'string' ? { ...start, text: value } : typeof start === 'number' && String(value).trim() && Number.isFinite(Number(value)) ? Number(value) : value);
  const values = {
    ...starts,
    ...(typed.length && !schema && Object.fromEntries(fields.filter(({ key, unknown, styled }) => !unknown && !(lists && styled) && !Object.hasOwn(starts, key)).map(({ key, value }) => [key, value]))),
    ...Object.fromEntries(typed.map((one) => { const value = typedFor(one, schema, starts, wanted); return [one.key, schema ? value : like(own(starts, one.key), value)]; })),
  };
  // A list or a table has no place in the older form.
  const all = form === 'xml' ? Object.fromEntries(Object.entries(values).map(([key, value]) => [key, record(value).text ?? value]).filter(([, value]) => typeof value !== 'object')) : values;
  return Object.keys(all).length ? { form, values: all } : null;
}

/** What the page of a template said of itself: addresses that it asked for, and its errors. */
export const saidOf = (raw) => {
  const list = (all) => [...new Set((Array.isArray(all) ? all : []).slice(0, 20).map((one) => line(one, 200)).filter(Boolean))];
  const address = (one) => { try { return new URL(one).host || one; } catch { return one; } };
  return { asked: [...new Set(list(raw?.asked).filter((one) => !['inline', 'eval', 'data', 'blob', 'self'].includes(one)).map(address))], faults: list(raw?.faults) };
};
/** A value in code that runs in a page. */
export const written = (value) => JSON.stringify(value ?? null).replace(/[<>\u2028\u2029]/g, (sign) => `\\u${sign.charCodeAt(0).toString(16).padStart(4, '0')}`);
export const reads = () => 'globalThis.creatorTemplate?.read()';
export const says = () => 'globalThis.creatorTemplate?.said()';
/** Waits until the page has more to say than after so many times, which can be never. Only the page with this mark is asked. */
export const hears = (mark, seen) => `globalThis.creatorBegun === ${Number(mark)} ? globalThis.creatorTemplate?.news(${Number(seen)}) : null`;
export const presses = (what, values, key) => `globalThis.creatorTemplate?.press(${written(what)}, ${written(values)}, ${written(key)})`;
