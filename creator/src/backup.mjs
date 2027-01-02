// The running order in a backup file. The file is the package that NoaCG Playout opens too
// (src/packs/graphicsPack.ts of NoaCG Studio), and it can come from anybody: only what is known here is read, and
// what stays behind has a name.
import { deliveredDuration, readHandover } from './shared/studio.mjs';
import { FIRST, isMarked, layersFrom, partsNow, stayingNow } from './layers.mjs';
import { fault, labelsOf, RUNDOWN } from './show.mjs';

/** More rows than this are no show. */
const MOST = 2000;
/** What is lost where the layers of a file cannot be kept. */
export const OVER = 'which graphic lies over which';
export const REPLACE = 'which graphics replace each other on air';
const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value) => typeof value === 'string';
const list = (names) => new Intl.ListFormat('en').format(names);

/** A cue with the keys that Creator holds, or null for one of no graphic in the file. */
function cueIn(row, titles) {
  if (!isRecord(row) || !isText(row.graphic) || !titles.includes(row.graphic.trim()) || (row.label !== undefined && !isText(row.label))) return null;
  const { graphic, label, values, note, duration } = row;
  const texts = isRecord(values) ? Object.entries(values).filter(([, value]) => isText(value)) : [];
  return {
    graphic: graphic.trim(), label: (label?.trim() || graphic.trim()).slice(0, 120),
    ...(texts.length && { values: Object.fromEntries(texts) }), ...(hasNote(row) && { note }), ...(isTimed(row) && { duration }),
  };
}
/** What Studio takes too. */
const hasNote = ({ note }) => isText(note) && note !== '' && note.length <= 500;
const isTimed = ({ duration }) => deliveredDuration(duration) !== null;

/** What Playout can say of a cue and Creator cannot. */
const ONLY_THERE = ['selection', 'ends', 'delayMs', 'hotkey', 'handOrdered', 'typed', 'typedArgs', 'accentColor'];

/** The running order as far as it stands: what cannot be used of it goes, the least first.
 *  @param {object} show @param {string[]} titles of all graphics
 *  @returns {{ show: object | null, left: string[] }} */
function usable({ cues, folders, pins }, titles, besides = null) {
  const tries = [[{ folders, pins }, []], [{ folders }, ['pins']], [{ pins }, ['folders']], [{}, ['folders', 'pins']]];
  for (const [more, left] of tries) {
    const show = { cues, ...(more.folders?.length && { folders: more.folders }), ...(more.pins?.length && { pins: more.pins }) };
    if (!fault(besides ? together(besides, show) : show, titles)) return { show: cues.length || show.folders || show.pins ? show : null, left: left.filter((one) => ({ folders, pins })[one]?.length) };
  }
  return { show: null, left: ['the running order'] };
}
const together = (one, other) => ({
  ...one, cues: [...one.cues, ...other.cues],
  ...((one.folders ?? other.folders) && { folders: [...one.folders ?? [], ...other.folders ?? []] }),
  ...((one.pins ?? other.pins) && { pins: [...one.pins ?? [], ...other.pins ?? []] }),
});

/** The folders or the pins of a file, in the form of NoaCG Studio, or null when they cannot be read. */
const partIn = (raw, key) => {
  const read = readHandover({ [key]: raw?.[key] });
  return typeof read === 'string' ? null : read[key] ?? [];
};

/**
 * What a package says of its running order.
 * @param {object} raw the package, with the graphics that Creator can open
 * @param {string[]} [others] the names of the other ones
 * @returns {{ show: { cues: object[], folders?: object[], pins?: object[] } | null, left: string[], stays: Record<string, boolean | 'behind'> | null }}
 *   `left`: what does not come along, in words. `stays`: which graphics stay up, as `rundown.json` says it, null
 *   where each of them does, or 'other' where Creator cannot say it. `layers`: those of the file, by the names
 */
export function showIn(raw, others = []) {
  const all = Array.isArray(raw.graphics) ? raw.graphics.filter(isRecord) : [];
  // A graphic can bring its own cues where the file has no order of all of them.
  const rows = Array.isArray(raw.cues) && raw.cues.length ? raw.cues : all.flatMap(({ name, cues }) => (Array.isArray(cues) ? cues.map((one) => (isRecord(one) ? { ...one, graphic: name } : one)) : []));
  const titles = all.map(({ name }) => String(name).trim());
  const cues = rows.slice(0, MOST).map((row) => cueIn(row, titles));
  const lost = rows.length - cues.filter(Boolean).length;
  const [folders, pins] = ['folders', 'pins'].map((key) => partIn(raw, key));
  const { show, left } = usable({ cues: cues.filter(Boolean), folders: folders ?? [], pins: pins ?? [] }, titles);
  const { stays, over } = staysBy(all, show?.cues ?? []);
  // A file that names none means the order of its graphics.
  const named = all.some(({ layer }) => Number.isFinite(layer));
  return {
    show, stays, layers: new Map(all.flatMap(({ name, layer }, i) => (named && !Number.isFinite(layer) ? [] : [[String(name).trim(), named ? layer : FIRST + i]]))),
    left: [
      !over && OVER,
      ...others.map((name) => `“${name}”, which opens only in NoaCG Playout`),
      ...left, folders === null && 'folders', pins === null && 'pins', lost > 0 && show && (lost > 1 ? `${lost} cues` : 'one cue'),
      (raw.data !== undefined || raw.bindings !== undefined || raw.collections !== undefined) && 'shared data',
      // Where there are any, the file is of version 4.
      Array.isArray(raw.tables) && raw.tables.length > 0 && 'tables',
      raw.dashboard !== undefined && 'the dashboard',
      rows.some((row) => isRecord(row) && isText(row.note) && row.note !== '' && !hasNote(row)) && 'notes that are too long',
      raw.brand !== undefined && 'the brand',
      (raw.soundAssets !== undefined || all.some((one) => one.sounds !== undefined)) && 'sounds',
      rows.some((row) => isRecord(row) && ONLY_THERE.some((key) => row[key] !== undefined)) && 'settings of cues that only Playout has',
    ].filter(Boolean),
  };
}

/** Which graphics stay up, by the layers of the file: a Take replaces what is on the same one.
 *  @param {object[]} all the graphics of the file @param {object[]} cues
 *  @returns {{ stays: object | 'other' | null, over: boolean }} `over`: whether they lie over each other here as in the file */
function staysBy(all, cues) {
  const on = all.filter(({ layer }) => Number.isFinite(layer)).map(({ name, layer, html, type }) => ({ name: String(name).trim(), layer, set: isMarked(html), free: type !== 'transition' && !isMarked(html) }));
  const shared = [...Map.groupBy(on, ({ layer }) => layer)].filter(([, those]) => those.length > 1).map(([layer]) => layer);
  // Creator knows one layer whose graphics replace each other. With two of them nobody can say it here.
  if (shared.length > 1) return { stays: 'other', over: true };
  const [middle = FIRST] = shared;
  const at = ({ name }) => cues.findIndex(({ graphic }) => graphic === name) >>> 0;
  // Those that stay lie over each other as they are first used, and without a word about any as they are in the project.
  const rises = (those) => those.every(({ layer }, i) => !i || layer > those[i - 1].layer);
  const by = (gives) => {
    const stays = Object.fromEntries(on.map(({ name, layer }) => [name, gives(layer) ? false : layer >= middle || 'behind']));
    const free = on.filter((one) => one.free && stays[one.name] !== false).sort((a, b) => at(a) - at(b));
    return { stays, over: [true, 'behind'].every((how) => rises(free.filter(({ name }) => stays[name] === how))) };
  };
  if (shared.length) return by((layer) => layer === middle);
  // A transition lies on all once anything is said, and without a word where its folder has it.
  const plain = on.filter((one) => !one.set);
  if (!plain.some(({ layer }) => layer < FIRST) && rises(plain)) return { stays: null, over: true };
  // The only one that gives way lies below those that stay, whenever it is used.
  const [every, but] = [by(() => false), by((layer) => layer === middle)];
  return every.over || !but.over ? every : but;
}

/** Whether one of them stays up or goes other than `stays` says. */
function partsDiffer(rundown, about, stays, names) {
  const now = partsNow(about, rundown);
  return [...names].some(([was, title]) => { const part = now[about.findIndex((one) => one.title === title)]; return part !== 'over' && stays && Object.hasOwn(stays, was) && stays[was] !== part; });
}

/** Whether the graphics of a backup have the very layers of the file, and stay up as it says, without a word about them, as
 *  a whole set does.
 *  @param {object | null} rundown with their cues @param {object[]} about of `aboutLayers`
 *  @param {{ stays: object | null, layers: Map<string, number> }} said of `showIn` @param {Map<string, string>} names of those that came: in the file, and here */
export function lieAsThere(rundown, about, { stays, layers }, names) {
  const now = layersFrom(about, rundown);
  return now !== null && !partsDiffer(rundown, about, stays, names) && [...names].every(([was, title]) => layers.get(was) === now[about.findIndex((one) => one.title === title)]);
}

/**
 * The running order after graphics of a backup came to it, with a word for those that stay up where one is needed.
 * @param {object | null} rundown with their cues
 * @param {object[]} about of `aboutLayers`, all of the project now, in the order of their folders
 * @param {{ stays: object | null, layers: Map<string, number> }} said of `showIn`
 * @param {Map<string, string>} names of those that came: in the file, and in the project now
 * @returns {{ rundown: object | null, over: boolean, said: boolean }} `over`: whether they lie over each other as in the
 *   file. `said`: whether what the file says of those that stay up could be written
 */
export function stayingAs(rundown, about, { stays, layers }, names) {
  const write = (all) => {
    let next = rundown;
    for (const [was, title] of names) if (Object.hasOwn(all, was)) {
      next = stayingNow(next, about, title, all[was] !== false);
      if (all[was] === 'behind') next = { ...next, stays: { ...next.stays, [title]: 'behind' } };
    }
    return next;
  };
  const isOver = (next) => {
    const now = layersFrom(about, next) ?? about.map((_, i) => i);
    // A transition lies on all, whatever the file had.
    const came = [...names].filter(([was]) => layers.has(was)).map(([was, title]) => { const at = about.findIndex((one) => one.title === title); return { was: layers.get(was), now: now[at], passes: about[at]?.transition }; });
    return came.every((low) => low.passes || came.every((high) => high.was <= low.was || high.now > low.now));
  };
  // The first word about any changes how Studio counts all. The ones that were there stay as they lay.
  const own = about.flatMap(({ title, transition }, i) => (transition || [...names.values()].includes(title) ? [] : [i]));
  const moves = (next) => {
    const [had, has] = [rundown, next].map((one) => layersFrom(about, one) ?? about.map((_, i) => i));
    return own.some((a) => own.some((b) => Math.sign(had[a] - had[b]) !== Math.sign(has[a] - has[b])));
  };
  // A set says it by itself, as long as its graphics have their folders.
  const wanted = partsDiffer(rundown, about, stays, names) ? write(stays) : rundown;
  const said = !moves(wanted);
  const next = said ? wanted : rundown;
  if (isOver(next)) return { rundown: next, over: true, said };
  // Beside others a word about these would move those too.
  const all = about.length === names.size && write(stays ?? Object.fromEntries([...names].map(([was]) => [was, true])));
  return all && isOver(all) ? { rundown: all, over: true, said } : { rundown: next, over: false, said };
}

const numbered = (name, taken) => {
  for (let n = 1; ; n += 1) {
    // Studio takes no longer label than this.
    const one = n === 1 ? name : `${name.slice(0, 114)} ${n}`;
    if (!taken.has(one)) { taken.add(one); return one; }
  }
};

/**
 * The names under which graphics come into a project: a cue finds its graphic by the name.
 * @param {string[]} names of those that come @param {string[]} titles of those that are there @param {object | null} rundown the project's
 * @returns {string[]}
 */
export function namesFor(names, titles, rundown) {
  // One that is only planned has its name too: the one that comes is not it.
  const taken = new Set([...titles.map((one) => one.trim()), ...labelsOf(rundown), ...(rundown?.cues ?? []).map(({ graphic }) => String(graphic ?? '').trim())]);
  return names.map((name) => numbered(name.trim(), taken));
}

/**
 * The running order of a project after the one of a file came to it, at its end.
 * @param {object | null} rundown the project's
 * @param {{ cues: object[], folders?: object[], pins?: object[] }} show of `showIn`
 * @param {Map<string, string>} names of the graphics that came: in the file, and in the project now
 * @param {string[]} before the titles of the graphics that were there
 * @returns {{ rundown: object | null, left: string[] }} null when nothing of it can be used
 */
export function joined(rundown, show, names, before) {
  const titles = [...before, ...names.values()];
  // One that is there and has no cue would go behind those that come, so it gets the one that Studio would make.
  const own = [...new Set(before.map((one) => one.trim()))].filter((title) => !rundown?.cues.some(({ graphic }) => String(graphic ?? '').trim() === title));
  const into = { ...rundown, cues: [...rundown?.cues ?? [], ...own.map((title) => ({ graphic: title, label: title }))] };
  const labels = new Set(labelsOf(into));
  const folders = new Set((partIn(into, 'folders') ?? []).map(({ name }) => name));
  // A graphic without a cue is found by its name, so its new one goes for a label too.
  const said = new Map();
  for (const [was, now] of names) { said.set(was, now); labels.add(now); }
  for (const { label } of show.cues) if (!said.has(label)) said.set(label, numbered(label, labels));
  const held = new Map((show.folders ?? []).map(({ name }) => [name, numbered(name, folders)]));
  const to = (map, name) => map.get(name) ?? name;
  const comes = {
    cues: show.cues.map((cue) => ({ ...cue, graphic: to(names, cue.graphic), label: to(said, cue.label) })),
    folders: show.folders?.map((one) => ({ ...one, name: to(held, one.name), cues: one.cues.map((label) => to(said, label)) })),
    pins: show.pins?.map((pin) => ({ ...pin, ...(pin.cue && { cue: to(said, pin.cue) }), ...(pin.folder && { folder: to(held, pin.folder) }), ...(pin.graphic && { graphic: to(names, pin.graphic) }) })),
  };
  // One that has a fault already is not made worse, and not repaired here either.
  if (fault(into, titles)) return { rundown: null, left: [`the running order, because ${RUNDOWN} in this project needs a repair first`] };
  const { show: fits, left } = usable(comes, titles, into);
  return { rundown: fits && together(into, fits), left };
}

/** @param {string[]} left of `showIn` and `joined` */
export const leftBehind = (left) => (left.length ? `Not taken from the file: ${list([...new Set(left)])}.` : undefined);
