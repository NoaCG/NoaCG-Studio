// Which graphics of a new rundown share a layer. A Take replaces what is up on the same layer, and a template
// set says by its numbers what may be up together. A graphic from a set carries its set and its number in its
// page, so both go wherever its files go: Undo, a version that is chosen, another computer.
// For a graphic that an agent made, `stays` in the running order says it (docs/work-specs/creator-whole-show/spec.md).
import fs from 'node:fs/promises';
import path from 'node:path';
import { staysIn, togetherWith } from './show.mjs';
import { transitionIn } from './stinger.mjs';
import { baseOf } from './versions.mjs';

const NAME = 'noacg-set';
const MARK = new RegExp(`<meta name="${NAME}" content="([^" ]+) ([^" ]+) (\\d{1,3})" ?/?>`);

/** Where Studio begins to count, and the highest layer that it has. What stays behind the others begins lower. */
const [FIRST, MOST, BEHIND] = [20, 100, 10];

/** The page with its mark. A copy in another folder is a graphic of its own.
 *  @param {{ set: string, layer: number }} of
 *  @param {string} folder */
export function marked(html, { set, layer }, folder) {
  const mark = `<meta name="${NAME}" content="${set} ${folder} ${layer}" />`;
  const head = /<head[^>]*>/i.exec(html);
  return head ? `${html.slice(0, head.index + head[0].length)}\n  ${mark}${html.slice(head.index + head[0].length)}` : `${mark}\n${html}`;
}

/** What the mark of a page says, or null for a graphic that no set gave a number.
 *  @param {string} folder where the page is. A version counts as what it is a version of */
export function markIn(html, folder) {
  const [, set, of, number] = MARK.exec(html) ?? [];
  const layer = Number(number);
  return set && [folder, baseOf(folder)].includes(of) && layer >= 1 && layer <= MOST ? { set, layer } : null;
}

/**
 * A layer for each graphic of a new rundown, or null when Studio can count by itself as ever.
 * @param {({ set: string, layer: number } | null)[]} marks of the graphics, in their order
 * @returns {number[] | null}
 */
export function layersOf(marks) {
  if (!marks.some(Boolean)) return null;
  // Two sets mean different things by one number. The later one moves as a whole, and keeps its own order.
  const used = new Set();
  const places = new Map();
  for (const [set, all] of Map.groupBy(marks.filter(Boolean), (one) => one.set)) {
    const own = [...new Set(all.map(({ layer }) => layer))].sort((a, b) => a - b);
    const above = Math.max(FIRST - 1, ...used) + 1;
    const meets = own.some((layer) => used.has(layer));
    places.set(set, new Map(own.map((layer, i) => [layer, meets ? above + i : layer])));
    for (const layer of places.get(set).values()) used.add(layer);
  }
  const free = () => {
    let layer = FIRST;
    while (used.has(layer)) layer += 1;
    used.add(layer);
    return layer;
  };
  const layers = marks.map((one) => (one ? places.get(one.set).get(one.layer) : free()));
  // More than there are: then Studio says what it can do.
  return layers.every((layer) => layer <= MOST) ? layers : null;
}

/** What becomes of a graphic when the next one is taken: one of `STAYS`, or 'over' for a transition, which lies on all.
 *  What the running order says comes before what the set says, and what nobody says gives way.
 *  @param {{ title: string, mark: { layer: number } | null, transition: boolean }} one
 *  @param {Record<string, true | false | 'behind'>} stays */
function partOf({ title, mark, transition }, stays) {
  if (transition) return 'over';
  if (Object.hasOwn(stays, title)) return stays[title];
  if (!mark || mark.layer === FIRST) return false;
  return mark.layer > FIRST || 'behind';
}

/**
 * The layers where the running order says which graphics stay up: the ones behind, those that replace each other,
 * the ones that stay, and transitions over everything.
 * @param {{ title: string, mark: { set: string, layer: number } | null, transition: boolean }[]} graphics in their order
 * @param {Record<string, true | false | 'behind'>} stays
 * @param {string[][]} [together] the titles of the graphics that one Take puts up at once. Studio takes no two on one layer
 * @returns {{ layers: number[] | null, lifted: { title: string, with: string[] }[] }} `lifted`: those that would give way,
 *   but have a layer of their own because they go up with another one
 */
export function layersBy(graphics, stays, together = []) {
  const found = new Map();
  const of = (part) => graphics.filter((one) => partOf(one, stays) === part);
  let next = BEHIND;
  const each = (those) => {
    const own = (one) => one.mark && !one.transition && !Object.hasOwn(stays, one.title);
    // As the set has them, and then the others as they are first used.
    const sets = those.filter(own).sort((a, b) => a.mark.layer - b.mark.layer);
    for (const group of Map.groupBy([...sets, ...those.filter((one) => !own(one))], (one) => (own(one) ? `${one.mark.set} ${one.mark.layer}` : one)).values()) {
      for (const one of group) found.set(one, next);
      next += 1;
    }
  };
  each(of('behind'));
  next = Math.max(next, FIRST);
  const [shared, lanes, lifted] = [next, new Map(), []];
  for (const one of of(false)) {
    const { title } = one;
    const beside = [...new Set(together.filter((all) => all.includes(title)).flat())].filter((other) => other !== title && lanes.has(other));
    let lane = lanes.get(title) ?? 0;
    while (!lanes.has(title) && beside.some((other) => lanes.get(other) === lane)) lane += 1;
    lanes.set(title, lane);
    if (lane) lifted.push({ title, with: beside.filter((other) => lanes.get(other) < lane) });
    found.set(one, shared + lane);
    next = Math.max(next, shared + lane + 1);
  }
  each(of(true));
  each(of('over'));
  const layers = graphics.map((one) => found.get(one));
  return layers.every((layer) => layer <= MOST) ? { layers, lifted } : { layers: null, lifted: [] };
}

/** The mark in the files of a graphic.
 *  @param {string} folder where they are @param {string} name its folder as the project calls it */
async function markOf(folder, name) {
  const pages = (await fs.readdir(folder).catch(() => [])).filter((one) => /\.html$/i.test(one) && one !== 'controlpanel.html');
  for (const page of pages) {
    const mark = markIn(await fs.readFile(path.join(folder, page), 'utf8'), name);
    if (mark) return mark;
  }
  return null;
}

/** What the files say of these graphics.
 *  @param {string[]} folders where they are, in their order
 *  @param {string[]} names their folders as the project calls them
 *  @param {string[]} titles */
export const aboutLayers = (folders, names, titles) => Promise.all(folders.map(async (folder, i) => {
  const [mark, transition] = await Promise.all([markOf(folder, names[i]), transitionIn(folder)]);
  return { title: titles[i].trim(), mark, transition: Boolean(transition) };
}));

/** The layers for a new rundown of these graphics.
 *  @param {object[]} graphics of `aboutLayers`
 *  @param {object | null} rundown the whole running order of the project. In one with a fault `stays` says nothing */
export function layersFrom(graphics, rundown) {
  const stays = staysIn(rundown);
  return stays ? layersBy(graphics, stays, togetherWith(rundown)).layers : layersOf(graphics.map(({ mark }) => mark));
}

/** The same, read from their files. */
export const layersFor = async (folders, names, titles, rundown) => layersFrom(await aboutLayers(folders, names, titles), rundown);

/** Whether each graphic stays up until somebody takes it off, for the person. Without transitions, which never do.
 *  @returns {{ title: string, on: boolean, with?: string[] }[]} `with`: it stays because it goes up with these */
export function staying(graphics, rundown) {
  const stays = staysIn(rundown);
  const { lifted } = layersBy(graphics, stays ?? {}, stays ? togetherWith(rundown) : []);
  return graphics.filter(({ transition }) => !transition).map((one) => {
    const beside = stays && lifted.find(({ title }) => title === one.title);
    return { title: one.title, on: (!stays && !one.mark) || partOf(one, stays ?? {}) !== false, ...(beside && { with: beside.with }) };
  });
}

/** The running order after the person said it of one graphic. Before the first time each one that no set gave a number
 *  stayed up, so that is written for the others.
 *  @param {object | null} rundown @param {object[]} graphics of `aboutLayers`, all of the project */
export function stayingNow(rundown, graphics, title, on) {
  const were = staysIn(rundown) ?? Object.fromEntries(graphics.filter(({ mark, transition }) => !mark && !transition).map((one) => [one.title, true]));
  return { ...rundown ?? { cues: [] }, stays: { ...were, [title]: on } };
}


/** Another graphic comes into the place of one, and keeps its layer there. An agent can have made it without the mark.
 *  @param {string} folder of the one that goes
 *  @param {string} name its folder as the project calls it
 *  @returns {Promise<(entry: string) => Promise<void>>} to call with the page once the other one is there */
export async function handedOn(folder, name) {
  const mark = await markOf(folder, name);
  return async (entry) => {
    if (!mark || await markOf(folder, name)) return;
    const page = path.join(folder, entry);
    await fs.writeFile(page, marked(await fs.readFile(page, 'utf8'), mark, name));
  };
}
