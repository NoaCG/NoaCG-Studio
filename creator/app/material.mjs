// The window's actions for what a person brings: src/own.mjs does the work.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { dialog, Menu, net, shell } from 'electron';
import { dictation } from '../src/dictate.mjs';
import { FINISHED, USES } from '../src/material.mjs';
import { typefaceIn } from '../src/page.mjs';
import { KITS, PACKS } from '../src/starts.mjs';

const SETS = new Set(KITS.map((kit) => kit.set).filter(Boolean));
const DESIGNS = new Set(KITS.filter((kit) => !kit.set).flatMap((kit) => kit.graphics.map((one) => one.design)));
const ONCE = 200;

/** A small picture of a design, or of a whole set, from noacg.studio, for the page, which loads nothing itself. */
const kept = new Map();
async function pictureOf(design) {
  const at = SETS.has(design) ? `${PACKS}/${design}.webp` : DESIGNS.has(design) && `https://noacg.studio/template-previews/${design}.jpg`;
  if (!at) return null;
  if (!kept.has(design)) {
    const answer = await net.fetch(at, { credentials: 'omit' }).catch(() => null);
    if (!answer?.ok) return null;
    kept.set(design, `data:image/${at.endsWith('webp') ? 'webp' : 'jpeg'};base64,${Buffer.from(await answer.arrayBuffer()).toString('base64')}`);
  }
  return kept.get(design);
}

/** @param {{ bench: import('../src/workbench.mjs').Workbench, window: import('electron').BrowserWindow, start?: (() => void)|null, open?: Pick<typeof shell, 'openPath'|'openExternal'|'showItemInFolder'> }} parts */
export function materialActions({ bench, window, start = dictation(Menu), open = shell }) {
  const { own } = bench;
  /** @param {{ url?: string, file?: string } | null} where null when something is asked first */
  const opened = async (where) => {
    if (!where) return;
    const { url, file } = where;
    if (url) await open.openExternal(url);
    // Without a program for spreadsheets the person at least sees where the file is.
    else if (await open.openPath(file)) open.showItemInFolder(file);
  };
  return {
    /** What the page has to know besides the view of the workbench. */
    also: (view) => ({ dictation: Boolean(start), ...(view.given && { given: view.given.map((one) => ({ ...one, ...(one.uses && { uses: Object.fromEntries(one.uses.map((use) => [use, USES[use]])) }) })) }) }),

    /** Files that a person dropped or pasted: only the preload script can call this. A pasted picture
     *  has no place on the disk yet. */
    take: async (files) => {
      const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'noacg-creator-'));
      try {
        const [places, passing] = [[], []];
        for (const [i, { place, name, bytes }] of files.slice(0, ONCE).entries()) {
          if (place) { places.push(place); continue; }
          await fs.mkdir(path.join(scratch, String(i)));
          passing.push(path.join(scratch, String(i), path.basename(name === 'image.png' ? 'Pasted picture.png' : name)));
          await fs.writeFile(passing.at(-1), Buffer.from(bytes));
        }
        await own.add([...places, ...passing], passing);
      } finally { await fs.rm(scratch, { recursive: true, force: true }); }
    },

    actions: {
      files: async (packed) => {
        const { canceled, filePaths } = await dialog.showOpenDialog(window, { properties: ['openFile', 'multiSelections'], ...(packed === true && { filters: [{ name: 'ZIP or HTML', extensions: ['zip', 'html', 'htm'] }] }) });
        if (!canceled) await own.add(filePaths);
      },
      /** A finished graphic that becomes one with fields. @returns {Promise<number>} how many came */
      finished: async () => {
        const { canceled, filePaths } = await dialog.showOpenDialog(window, { properties: ['openFile', 'multiSelections'], filters: [{ name: 'Pictures, SVG, PDF, Photoshop and Illustrator', extensions: FINISHED }] });
        return canceled ? 0 : own.add(filePaths, [], 'artwork');
      },
      sheet: (text) => own.sheet(String(text)),
      use: (name, use) => own.use(String(name), String(use)),
      pictured: (name) => own.look(String(name)),
      stands: (name, place) => own.place(String(name), Object(place)),
      drop: (name) => own.drop(String(name)),
      erase: (name) => own.erase(String(name)),
      brand: (text) => own.takeBrand(String(text)),
      ask: (on) => own.ask(on === true),
      rows: (graphic) => own.rows(String(graphic)),
      follow: (graphic, table) => own.follow(String(graphic), table === null ? null : String(table)),
      newer: (id, from) => own.takeNewer(String(id), from === null ? null : String(from)),
      row: (graphic, place) => own.row(String(graphic), Number(place)),
      refresh: (table) => own.refresh(String(table)),
      edit: async (table) => opened(await own.edit(String(table))),
      fill: async (graphic, another) => opened(await own.sheetFor(String(graphic), another === true)),
      show: async (answer) => opened(await own.showSheet(answer === undefined || answer === null ? undefined : String(answer))),
      refreshfrom: (graphic) => own.refreshFrom(String(graphic)),
      kits: () => own.kits(),
      pictures: async (designs) => Object.fromEntries(await Promise.all(designs.slice(0, ONCE).map(async (design) => [design, await pictureOf(design)]))),
      begin: () => own.begin(),
      /** The letters for the small pictures that the page draws itself. */
      letters: (file) => typefaceIn(String(file)),
      start: (kit, designs, look) => own.start(String(kit), designs.map(String), look && Object(look)),
      choose: (at) => own.choose(at === null ? null : String(at)),
      earlier: (id) => own.openEarlier(String(id)),
      dictate: () => start?.(),
    },
  };
}
