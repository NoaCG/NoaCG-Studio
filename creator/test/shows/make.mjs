#!/usr/bin/env node
// Builds the finished shows of shows.mjs as folders, by the same way as Creator's templates: NoaCG's own
// maker, so it needs noacg.studio (or NOACG_URL) and a browser. A test builds them once and copies them.
//   node test/shows/make.mjs <folder> [hockey|talk-show|election ...] [--check]
// Each show becomes <folder>/<show>/first, the project after the first request, and <folder>/<show>/second,
// after the second one. --check runs the installed `noacg validate` on every graphic and running order.
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { noacgEntry } from '../../src/agents.mjs';
import { setValues } from '../../src/handedit.mjs';
import { maker } from '../../src/starts.mjs';
import { SHOWS } from './shows.mjs';

const run = promisify(execFile);

/** The page of a graphic's folder. */
const pageIn = async (folder) => (await fs.readdir(folder)).find((name) => /\.html$/i.test(name) && name !== 'controlpanel.html');

const writeRundown = (project, rundown) => fs.writeFile(path.join(project, 'rundown.json'), `${JSON.stringify(rundown, null, 2)}\n`);

async function add(project, one, open) {
  const folder = path.join(project, one.folder);
  for (const [name, data] of await open.files(await open.scaffold(one))) {
    const at = path.join(folder, ...name.split('/'));
    await fs.mkdir(path.dirname(at), { recursive: true });
    await fs.writeFile(at, data);
  }
  await setValues(folder, await pageIn(folder), one.values);
}

/** @param {string} into a folder that is there @param {string[]} [names] */
export async function makeShows(into, names = Object.keys(SHOWS)) {
  const open = await maker();
  try {
    for (const name of names) {
      const { graphics, rundown, second } = SHOWS[name];
      const [first, after] = ['first', 'second'].map((one) => path.join(into, name, one));
      await fs.mkdir(first, { recursive: true });
      for (const one of graphics) await add(first, one, open);
      await writeRundown(first, rundown);
      await fs.cp(first, after, { recursive: true });
      for (const one of second.graphics ?? []) await add(after, one, open);
      await writeRundown(after, second.rundown(rundown));
    }
  } finally { await open.close(); }
}

/** What the installed `noacg` says about one graphic or running order. */
async function checked(args) {
  const { stdout } = await run(process.execPath, [noacgEntry(), 'validate', ...args, '--json'], { maxBuffer: 1e8 }).catch((error) => error);
  return JSON.parse(stdout);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [into, ...rest] = process.argv.slice(2).filter((one) => one !== '--check');
  if (!into) throw new Error('Name a folder to write to.');
  await fs.mkdir(into, { recursive: true });
  const names = rest.length ? rest : Object.keys(SHOWS);
  await makeShows(into, names);
  for (const name of process.argv.includes('--check') ? names : []) {
    for (const which of ['first', 'second']) {
      const project = path.join(into, name, which);
      const { ok, error } = await checked(['--rundown', path.join(project, 'rundown.json')]);
      if (!ok) process.exitCode = 1;
      console.log(`${ok ? 'ok   ' : 'FAULT'} ${name}/${which}/rundown.json ${error ?? ''}`);
    }
    // The second request changes no graphic that is there, so each is checked once.
    const { graphics, second } = SHOWS[name];
    for (const { folder } of [...graphics, ...second.graphics ?? []]) {
      const result = await checked([path.join(into, name, 'second', folder)]);
      if (!result.ok) process.exitCode = 1;
      console.log(`${result.ok ? 'ok   ' : 'FAULT'} ${name}/${folder}${result.ok ? '' : ` ${JSON.stringify(result).slice(0, 700)}`}`);
    }
  }
}
