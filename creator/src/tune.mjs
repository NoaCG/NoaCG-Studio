// The values of a graphic that a person changes with a slider: where it stands, its colors and sizes,
// how fast it moves, and how it comes in and goes out. What can be changed, and how it is written into
// the files, is the live preview's own part, so both show and do the same.
import fs from 'node:fs/promises';
import path from 'node:path';
import { applyTune, readTune } from '@noacg/cli/dist/preview/tuning.js';
import { writeWhole } from './history.mjs';

const FILES = { css: path.join('css', 'template.css'), js: path.join('js', 'template.js') };

/** A file that is not there, or in an old encoding that writing would spoil, has nothing to change. */
async function read(folder, { width, height }) {
  const texts = await Promise.all(Object.entries(FILES).map(async ([kind, file]) => {
    try { return [kind, new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await fs.readFile(path.join(folder, file)))]; } catch { return [kind, null]; }
  }));
  return { ...Object.fromEntries(texts), width, height };
}

/** @param {{ width: number, height: number }} size of the graphic */
export const tuned = async (folder, size) => readTune(await read(folder, size));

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
