// The values of a graphic that a person changes with a slider: where it stands, its colors and sizes,
// how fast it moves, and how it comes in and goes out. What can be changed, and how it is written into
// the files, is the live preview's own part, so both show and do the same.
import fs from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { motionName, motionText, pickMotion, putMotionText, readData, readMotion } from '@noacg/cli/dist/preview/motion.js';
import { formatColor, parseColor, readRootVars } from '@noacg/cli/dist/preview/tune.js';
import { applyTune, readTune } from '@noacg/cli/dist/preview/tuning.js';
import { bringTypeface } from './handedit.mjs';
import { writeWhole } from './history.mjs';

const FILES = { css: path.join('css', 'template.css'), js: path.join('js', 'template.js') };

/** A file that is not there, or in an old encoding that writing would spoil, has nothing to change.
 *  @param {(file: string) => Promise<Uint8Array>} open */
async function textsOf(open) {
  const texts = await Promise.all(Object.entries(FILES).map(async ([kind, file]) => {
    try { return [kind, new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await open(file))]; } catch { return [kind, null]; }
  }));
  return Object.fromEntries(texts);
}
const read = async (folder, { width, height }) => ({ ...await textsOf((file) => fs.readFile(path.join(folder, file))), width, height });

/** @param {{ width: number, height: number }} size of the graphic */
export const tuned = async (folder, size) => readTune(await read(folder, size));

/** Whether a graphic only fades in and out. Tune's names leave out what they have no word for, such as a bar that grows. */
export async function onlyFades(folder, size) {
  const { js } = await read(folder, size);
  const steps = js === null ? undefined : readData(js)?.steps;
  const { in: entrance, out } = js === null ? {} : readMotion(js);
  if (entrance?.motion !== 'fade' || out?.motion !== 'fade') return false;
  return [steps[0], steps.at(-1)].every(({ layers, loops = {} }) => !Object.keys(loops).length
    && Object.values(layers).every((props) => Object.entries(props).every(([prop, keys]) => prop === 'opacity' || (Array.isArray(keys) && keys.length < 2))));
}

// ── The typeface ──
//
// A graphic names its typefaces at the top of its stylesheet: one for everything, and sometimes one for its labels or
// its numbers. What a person chose for a single text, in the bar over it, stays as it is.

const FAMILY = /^(?:"([^"]+)"|'([^']+)'|([\p{L}][\p{L}\p{N} -]*))(?=\s*(?:,|$))/u;
/** The first typeface of a list of them. */
const familyOf = (value) => FAMILY.exec(value)?.slice(1).find(Boolean)?.trim() ?? null;
export const isTypeface = (name) => /(^|-)(font|typeface)(-|$)/.test(name);
const holdsTypeface = ({ name, value, note, control }) => isTypeface(name) && control.kind === 'text' && !note && /["',]/.test(value) && familyOf(value) !== null;

const calls = (name, label) => (name === 'font-heading' ? 'Typeface' : label).replace(/\bfont\b/, 'typeface');
/** @param {{ vars: object[] }} state what `tuned` gives @returns {{ name: string, label: string, family: string }[]} */
export const facesOf = ({ vars }) => vars.filter(holdsTypeface).map(({ name, value, label }) => ({ name, label: calls(name, label), family: familyOf(value) }));

function withValue(css, name, change) {
  const found = readRootVars(css).find((one) => one.name === name && !one.again);
  if (!found) throw new Error('This graphic cannot take that change. Ask the agent for it.');
  return css.slice(0, found.start) + change(found.value) + css.slice(found.end);
}

/** Another typeface in the place of one of these. What stands behind it in the list stays.
 *  @param {(family: string, folder: string) => Promise<void>} add brings it with its licence into the graphic */
export async function setFace(folder, size, name, family, add) {
  if (!facesOf(await tuned(folder, size)).some((one) => one.name === name)) throw new Error('This graphic cannot take that change. Ask the agent for it.');
  await bringTypeface(folder, family, add);
  const { css } = await read(folder, size);
  await writeWhole(path.join(folder, FILES.css), withValue(css, name, (value) => value.replace(FAMILY, () => `"${family}"`)));
}

// ── The way back to how a graphic was made ──
//
// "As it was made" is the value that stood there before the person changed it in Tune. It is kept with each step
// of undo, so undo, redo and a restart know the one of their own moment. It counts for each value alone:
//   - Another change in Tune keeps it: the way back leads past all of them, to the first.
//   - A value that anybody else writes anew, the agent or another program, is how the graphic is made from then on.
//     The values that they leave alone keep their way back.
//   - A graphic that came in ready, as from Templates, was made the way it came.

const PHASE = { '@in': 'in', '@out': 'out' };

/** Every value that Tune can change, as the files write it, by the name that its row has. */
function valuesOf(files) {
  const { vars, speed, place } = readTune(files);
  const values = vars.filter((one) => one.control.kind !== 'text' || holdsTypeface(one)).map(({ name, value }) => [name, value]);
  if (speed) values.push(['@speed', String(speed.value)]);
  // With the side that it counts from: moved to another one it is another value.
  for (const one of place) values.push([`@${one.axis}`, `${one.selector} ${one.prop}: ${one.prefix}${one.value}${one.suffix}`]);
  for (const [key, phase] of Object.entries(PHASE)) {
    const text = files.js === null || !readMotion(files.js)[phase] ? null : motionText(files.js, [phase]);
    if (text) values.push([key, text]);
  }
  return Object.fromEntries(values);
}

/** What a step of undo keeps: by graphic, the values that a person changed, as they were made. History calls it.
 *  @param {{ was: Record<string, Record<string, string>>, tuned: boolean, before: Map<string, { hash?: string }>, after: Map<string, { hash?: string }>,
 *    text: (file?: { hash?: string }) => Promise<Uint8Array|null> }} step `was` is what the step before kept, `tuned` whether this one is a change in Tune */
export async function remembered({ was, tuned, before, after, text }) {
  if (!tuned && !Object.keys(was).length) return {};
  const parts = Object.values(FILES).map((file) => file.split(path.sep).join('/'));
  const inside = (graphic, file) => (graphic === '.' ? file : `${graphic}/${file}`);
  const [css] = parts;
  const graphicsOf = (files) => [...files.keys()].filter((name) => name === css || name.endsWith(`/${css}`)).map((name) => name.slice(0, -css.length - 1) || '.');
  const same = (graphic) => parts.every((file) => before.get(inside(graphic, file))?.hash === after.get(inside(graphic, file))?.hash);
  // No size of a frame is needed: it only says how far a slider goes.
  const at = async (files, graphic) => valuesOf({ ...await textsOf((file) => text(files.get(inside(graphic, file.split(path.sep).join('/'))))), width: 0, height: 0 });
  const made = {};
  for (const graphic of graphicsOf(after)) {
    if (same(graphic)) { made[graphic] = was[graphic]; continue; }
    const now = await at(after, graphic);
    const then = before.has(inside(graphic, css)) ? await at(before, graphic) : {};
    if (tuned) {
      const first = { ...then, ...was[graphic] };
      made[graphic] = Object.fromEntries(Object.keys(now).filter((key) => key in first && first[key] !== now[key]).map((key) => [key, first[key]]));
      continue;
    }
    made[graphic] = Object.fromEntries(Object.entries(was[graphic] ?? {}).filter(([key]) => then[key] === now[key]));
    // A version that was kept has the folder of the first one now, and what was set in it comes along.
    for (const gone of Object.keys(was).filter((name) => !after.has(inside(name, css)))) if (isDeepStrictEqual(await at(before, gone), now)) made[graphic] = was[gone];
  }
  return Object.fromEntries(Object.entries(made).filter(([, values]) => values && Object.keys(values).length));
}

/** Another way out can need a word in the way in: where a part starts from. That alone is no other way in. */
function sameEntrance(a, b) {
  const [one, other] = [a, b].map((text) => JSON.parse(JSON.parse(text)[0]));
  const starts = (step, than) => Object.fromEntries(Object.entries(step.layers).map(([part, tracks]) => [part, Object.fromEntries(Object.entries(tracks).filter(([name, keys]) => keys.length > 1 || keys[0]?.time !== 0 || than.layers[part]?.[name]))]).filter(([, tracks]) => Object.keys(tracks).length));
  return isDeepStrictEqual({ ...one, layers: starts(one, other) }, { ...other, layers: starts(other, one) });
}

/** The values that differ from how the graphic was made, by the name of their row, and what they were in words. */
export async function changedIn(folder, size, made = {}) {
  const files = await read(folder, size);
  const now = valuesOf(files);
  const words = (key, value) => {
    if (PHASE[key]) return motionName(readMotion(putMotionText(files.js, [PHASE[key]], value))[PHASE[key]]);
    if (isTypeface(key)) return familyOf(value) ?? value;
    return key === '@x' || key === '@y' ? value.slice(value.indexOf(': ') + 2) : value;
  };
  return Object.fromEntries(Object.entries(made).filter(([key, value]) => key in now && now[key] !== value && !(key === '@in' && sameEntrance(now[key], value))).map(([key, value]) => [key, words(key, value)]));
}

/** The name of the color in a key that is only about how solid it is. */
export const colorOf = (key) => key.replace(/:alpha$/, '');

/** Puts values back to how they were made, in the graphic's files.
 *  @param {string[]} keys the names of their rows. `<name>:alpha` is only how solid that color is
 *  @param {object[]} parts what the graphic says it is made of, for a way out that needs its word in the way in */
export async function putBack(folder, size, made = {}, keys, parts = []) {
  const files = await read(folder, size);
  const was = { ...files };
  const now = valuesOf(files);
  const change = (body) => {
    const done = applyTune(files, body);
    if (!done.ok) throw new Error('This cannot be put back any more. Undo still goes back step by step.');
    files[done.file] = done.text;
  };
  const motions = keys.filter((key) => PHASE[key] && key in made && key in now);
  if (motions.includes('@out') && !motions.includes('@in') && made['@in'] && sameEntrance(now['@in'], made['@in'])) motions.push('@in');
  for (const key of motions) files.js = putMotionText(files.js, [PHASE[key]], made[key]) ?? files.js;
  if (motions.includes('@in') && !motions.includes('@out') && made['@out']) {
    // Another way out stays, and the way in gets its word for it again.
    const { ease, motion } = readMotion(files.js).out;
    const again = parts.length && (ease || motion) ? pickMotion(files.js, 'out', ease ? { ease } : { motion }, parts) : null;
    if (again) files.js = putMotionText(files.js, again.phases, again.text) ?? files.js;
  }
  for (const key of keys.filter((one) => !PHASE[one] && colorOf(one) in made && colorOf(one) in now)) {
    if (key === '@speed') change({ speed: Number(made[key]) });
    else if (key === '@x' || key === '@y') {
      const place = readTune(files).place.find(({ axis }) => axis === key[1]);
      change({ axis: key[1], value: Number.parseFloat(made[key].slice(`${place.selector} ${place.prop}: ${place.prefix}`.length)) });
    } else if (key !== colorOf(key)) {
      const name = colorOf(key);
      const [is, was] = [parseColor(now[name]), parseColor(made[name])];
      // Written as it was where nothing else about it is new.
      if (is && was) change({ name, value: ['r', 'g', 'b'].every((part) => is[part] === was[part]) ? made[name] : formatColor({ ...is, a: was.a }) });
    } else if (holdsTypeface({ name: key, value: made[key], control: { kind: 'text' } })) files.css = withValue(files.css, key, () => made[key]);
    else change({ name: key, value: made[key] });
  }
  for (const [kind, file] of Object.entries(FILES)) if (files[kind] !== was[kind]) await writeWhole(path.join(folder, file), files[kind]);
}

/** What the row of a value is called. */
export async function rowName(folder, size, key) {
  const named = { '@speed': 'Motion speed', '@x': 'Position', '@y': 'Position', '@in': 'In animation', '@out': 'Out animation' };
  const label = named[key] ?? (await tuned(folder, size)).vars.find(({ name }) => name === key)?.label ?? key;
  return isTypeface(key) ? calls(key, label) : label;
}

/** How often the stylesheet uses each color: the ones that count for the look come first. */
export async function usesOf(folder, size) {
  const { css } = await read(folder, size);
  const uses = {};
  for (const [, name] of (css ?? '').matchAll(/var\(\s*--([\w-]+)/g)) uses[name] = (uses[name] ?? 0) + 1;
  return uses;
}

const colorsOf = ({ vars }) => new Map(vars.filter(({ control }) => control.kind === 'color').map(({ name, value }) => [name, value.toLowerCase()]));

/** Which other graphics have the same color under the same name, so that one change can reach all of them.
 *  @param {{ name: string, folder: string, size: { width: number, height: number } }[]} others
 *  @returns {Promise<Record<string, string[]>>} the graphics by the name of the color */
export async function sharing(folder, size, others) {
  const mine = colorsOf(await tuned(folder, size));
  // One that cannot be read now keeps nobody from the colors of this one.
  const all = await Promise.all(others.map(async (one) => [one.name, await tuned(one.folder, one.size).then(colorsOf, () => new Map())]));
  return Object.fromEntries([...mine].map(([color, value]) => [color, all.filter(([, theirs]) => theirs.get(color) === value).map(([name]) => name)]));
}

const KIND = { speed: () => 'Motion speed', place: () => 'Position', motion: ({ phase }) => (phase === 'in' ? 'In animation' : 'Out animation') };

/** What a change is called in the chat and in Undo. Refused here when the graphic cannot take it. */
export async function nameOf(folder, size, change) {
  const files = await read(folder, size);
  const done = applyTune(files, change);
  if (!done.ok) throw new Error('This graphic cannot take that change. Ask the agent for it.');
  const { target } = done.undo;
  const label = () => readTune(files).vars.find((one) => target.kind === 'var' && one.name === target.name)?.label;
  const what = KIND[target.kind]?.(target) ?? label();
  return `${what}: ${done.to}`;
}

/** Writes one change into the graphic's files. */
export async function tune(folder, size, change) {
  const files = await read(folder, size);
  const done = applyTune(files, change);
  if (!done.ok) throw new Error('This graphic cannot take that change. Ask the agent for it.');
  if (done.text !== files[done.file]) await writeWhole(path.join(folder, FILES[done.file]), done.text);
}
