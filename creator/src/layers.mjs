// Which graphics of a new rundown share a layer. A Take replaces what is up on the same layer, and a template
// set says by its numbers what may be up together. A graphic from a set carries its set and its number in its
// page, so both go wherever its files go: Undo, a version that is chosen, another computer.
import fs from 'node:fs/promises';
import path from 'node:path';
import { baseOf } from './versions.mjs';

const NAME = 'noacg-set';
const MARK = new RegExp(`<meta name="${NAME}" content="([^" ]+) ([^" ]+) (\\d{1,3})" ?/?>`);

/** Where Studio begins to count, and the highest layer that it has. */
const [FIRST, MOST] = [20, 100];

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

/** The layers for a new rundown of these graphics, read from their files.
 *  @param {string[]} folders where they are, in their order
 *  @param {string[]} names their folders as the project calls them */
export const layersFor = async (folders, names) => layersOf(await Promise.all(folders.map((folder, i) => markOf(folder, names[i]))));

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
