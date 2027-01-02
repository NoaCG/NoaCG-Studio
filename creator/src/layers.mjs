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
const MARK = new RegExp(`<meta name="${NAME}" content="([^" ]+) ([^" ]+) (\\d{1,3})( shared)?" ?/?>`);

/** Where Studio begins to count, and the highest layer that it has. What stays behind the others begins lower. */
export const FIRST = 20;
const [MOST, BEHIND] = [100, 10];

/** The page with its mark. A copy in another folder is a graphic of its own.
 *  @param {{ set: string, layer: number, shared?: boolean }} of `shared`: others of the whole set have this number too
 *  @param {string} folder */
export function marked(html, { set, layer, shared }, folder) {
  const mark = `<meta name="${NAME}" content="${set} ${folder} ${layer}${shared ? ' shared' : ''}" />`;
  const head = /<head[^>]*>/i.exec(html);
  return head ? `${html.slice(0, head.index + head[0].length)}\n  ${mark}${html.slice(head.index + head[0].length)}` : `${mark}\n${html}`;
}

/** Whether a set gave this page a number, whatever it is. */
export const isMarked = (html) => MARK.test(String(html));

/** The page of a graphic that comes back from a backup, where its folder can have another name now.
 *  @param {number} layer of the file. A copy that somebody made in another folder has a mark that counts for nothing, and another layer */
export const markedAnew = (html, folder, layer) => html.replace(MARK, (all, set, _of, number, shared = '') => (Number(number) === layer ? `<meta name="${NAME}" content="${set} ${folder} ${number}${shared}" />` : all));

/** The page of a copy in another folder, with the mark that it gets, or with none. */
export const markedAs = (html, folder, mark) => { const plain = html.replace(new RegExp(`\\n? *${MARK.source}`), ''); return mark ? marked(plain, mark, folder) : plain; };

/** What the mark of a page says, or null for a graphic that no set gave a number.
 *  @param {string} folder where the page is. A version counts as what it is a version of */
export function markIn(html, folder) {
  const [, set, of, number, shared] = MARK.exec(html) ?? [];
  const layer = Number(number);
  return set && [folder, baseOf(folder)].includes(of) && layer >= 1 && layer <= MOST ? { set, layer, ...(shared && { shared: true }) } : null;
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

/** Whether the set says it of this one, because the running order does not. */
const bySet = ({ title, mark, transition }, stays) => Boolean(mark) && !transition && !Object.hasOwn(stays, title);

/** What becomes of each graphic when the next one is taken: one of `STAYS`, or 'over' for a transition, which lies on all.
 *  What the running order says comes before what the set says, and what nobody says gives way. In a set, graphics with
 *  one number replace each other. One that is alone on its number stays, on its side of those.
 *  @param {{ title: string, mark: { set: string, layer: number, shared?: boolean } | null, transition: boolean }[]} graphics
 *  @param {Record<string, true | false | 'behind'>} stays */
const partsOf = (graphics, stays) => graphics.map(({ title, mark, transition }) => {
  if (transition) return 'over';
  if (Object.hasOwn(stays, title)) return stays[title];
  if (!mark || mark.shared) return false;
  const shared = graphics.filter((one) => one.mark?.shared && one.mark.set === mark.set).map((one) => one.mark.layer);
  return mark.layer > Math.min(...(shared.length ? shared : [FIRST])) || 'behind';
});

/**
 * The layers where the running order says which graphics stay up: the ones behind, those that replace each other,
 * the ones that stay, and transitions over everything. A set keeps all its own layers while nothing else replaces its graphics.
 * @param {Parameters<typeof partsOf>[0]} graphics in the order in which they are first used
 * @param {Record<string, true | false | 'behind'>} stays
 * @param {string[][]} [together] the titles of the graphics that one Take puts up at once. Studio takes no two on one layer
 * @returns {{ layers: number[] | null, lifted: { title: string, with: string[] }[] }} `lifted`: those that would give way,
 *   but have a layer of their own because they go up with another one
 */
export function layersBy(graphics, stays, together = []) {
  const parts = partsOf(graphics, stays);
  const found = new Map();
  const of = (part) => graphics.filter((_, i) => parts[i] === part);
  const own = (one) => bySet(one, stays);
  const placeIn = ({ mark }) => `${mark.set} ${mark.layer}`;
  let next = BEHIND;
  const each = (those) => {
    // As the set has them, and then the others as they are first used.
    const sets = those.filter(own).sort((a, b) => a.mark.layer - b.mark.layer);
    for (const group of Map.groupBy([...sets, ...those.filter((one) => !own(one))], (one) => (own(one) ? placeIn(one) : one)).values()) {
      for (const one of group) found.set(one, next);
      next += 1;
    }
  };
  const gives = of(false);
  const clash = together.some((all) => { const places = gives.filter(({ title }) => all.includes(title)).map((one) => own(one) && placeIn(one)); return new Set(places).size < places.length; });
  const whole = gives.length > 0 && gives.every((one) => own(one) && one.mark.set === gives[0].mark.set) && !clash ? gives[0].mark.set : null;
  const inWhole = (one) => own(one) && one.mark.set === whole;
  each(of('behind').filter((one) => !inWhole(one)));
  next = Math.max(next, FIRST);
  const lifted = [];
  if (whole) each(graphics.filter(inWhole));
  else {
    const [shared, lanes] = [next, new Map()];
    for (const one of gives) {
      const { title } = one;
      const beside = [...new Set(together.filter((all) => all.includes(title)).flat())].filter((other) => other !== title && lanes.has(other));
      let lane = lanes.get(title) ?? 0;
      while (!lanes.has(title) && beside.some((other) => lanes.get(other) === lane)) lane += 1;
      lanes.set(title, lane);
      if (lane) lifted.push({ title, with: beside.filter((other) => lanes.get(other) < lane) });
      found.set(one, shared + lane);
      next = Math.max(next, shared + lane + 1);
    }
  }
  each(of(true).filter((one) => !inWhole(one)));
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

/** The graphics in the order in which the running order first has them, and then the others as they are. */
function asUsed(graphics, { cues }) {
  const at = ({ title }) => cues.findIndex(({ graphic }) => String(graphic ?? '').trim() === title);
  return [...graphics].sort((a, b) => (at(a) >>> 0) - (at(b) >>> 0));
}

/** The layers for a new rundown of these graphics.
 *  @param {object[]} graphics of `aboutLayers`
 *  @param {object | null} rundown the whole running order of the project. In one with a fault `stays` says nothing */
export function layersFrom(graphics, rundown) {
  const stays = staysIn(rundown);
  if (!stays) return layersOf(graphics.map(({ mark }) => mark));
  // An export for SPX has them in another order than the window.
  const used = asUsed(graphics, rundown);
  const { layers } = layersBy(used, stays, togetherWith(rundown));
  return layers && graphics.map((one) => layers[used.indexOf(one)]);
}

/** The same, read from their files. */
export const layersFor = async (folders, names, titles, rundown) => layersFrom(await aboutLayers(folders, names, titles), rundown);

/** Whether each graphic stays up until somebody takes it off, for the person. Without transitions, which never do.
 *  @returns {{ title: string, on: boolean, behind?: boolean, with?: string[] }[]} `behind`: the running order says that it
 *   stays behind the others, which a press could not give back. `with`: it stays because it goes up with these */
export function staying(graphics, rundown) {
  const stays = staysIn(rundown);
  const { lifted } = stays ? layersBy(asUsed(graphics, rundown), stays, togetherWith(rundown)) : { lifted: [] };
  const parts = partsOf(graphics, stays ?? {});
  return graphics.flatMap((one, i) => {
    if (one.transition) return [];
    const beside = lifted.find(({ title }) => title === one.title);
    return [{ title: one.title, on: (!stays && !one.mark) || parts[i] !== false, ...(stays?.[one.title] === 'behind' && { behind: true }), ...(beside && { with: beside.with }) }];
  });
}

/** What the next Take does to each graphic as things are: true where it stays up, false where it goes, 'behind' where it
 *  stays behind the others, and 'over' for a transition. Unlike in `staying` the word of a set counts for 'behind' too.
 *  @param {object[]} graphics of `aboutLayers`, all of the project @param {object | null} rundown */
export function partsNow(graphics, rundown) {
  const stays = staysIn(rundown);
  const parts = partsOf(graphics, stays ?? {});
  return graphics.map(({ mark, transition }, i) => (stays || mark || transition ? parts[i] : true));
}

/** The running order after the person said it of one graphic. Before the first time each one that no set gave a number
 *  stayed up, so that is written for the others.
 *  @param {object | null} rundown @param {object[]} graphics of `aboutLayers`, all of the project */
export function stayingNow(rundown, graphics, title, on) {
  const were = staysIn(rundown) ?? Object.fromEntries(graphics.filter(({ mark, transition }) => !mark && !transition).map((one) => [one.title, true]));
  const { [title]: _, ...others } = were;
  // What its set says anyway needs no word, and so it gets its place in the set back.
  const at = graphics.findIndex((one) => one.title === title);
  const same = graphics[at]?.mark && (partsOf(graphics, others)[at] !== false) === on;
  return { ...rundown ?? { cues: [] }, stays: same ? others : { ...others, [title]: on } };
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

/** A graphic was duplicated: on air the copy behaves as the original does, and the others stay as they are among themselves.
 *  What the running order says of the original it says of the copy too. One that a set gave a number gets the same when that is
 *  for taking turns, and otherwise the next free one on its side, because two on one number would replace each other.
 *  @param {object[]} graphics of `aboutLayers`, all that were there before, with the original at `at`
 *  @param {object | null} rundown
 *  @returns {{ mark: object | null, stays: true | false | 'behind' | undefined }} `mark` for its page, and the word for the running order */
export function asOriginal(graphics, at, rundown) {
  const { title, mark, transition } = graphics[at];
  const stays = staysIn(rundown);
  if (stays && Object.hasOwn(stays, title)) return { mark: null, stays: stays[title] };
  if (!mark || transition || mark.shared) return { mark, stays: undefined };
  const part = partsOf(graphics, {})[at];
  const before = layersFrom(graphics, rundown);
  // Graphics without a number get what is free, so a new number can move them. One that changes who covers whom is no place for a copy.
  const fits = (layer) => {
    const all = [...graphics, { title: '', mark: { set: mark.set, layer }, transition: false }];
    const after = layersFrom(all, rundown);
    return partsOf(all, {}).at(-1) === part && after && after.indexOf(after.at(-1)) === graphics.length
      && before?.every((a, i) => before.every((b, j) => Math.sign(a - b) === Math.sign(after[i] - after[j])));
  };
  // Away from those that take turns first. At the end of the range, between it and them.
  const below = Array.from({ length: mark.layer - 1 }, (_, i) => mark.layer - 1 - i);
  const above = Array.from({ length: MOST - mark.layer }, (_, i) => mark.layer + 1 + i);
  const layer = (part === 'behind' ? [...below, ...above] : [...above, ...below]).find(fits);
  if (!layer) throw new Error(`There is no free layer for a copy of ${title}.`);
  return { mark: { set: mark.set, layer }, stays: undefined };
}
