// The window's actions for "Add to Studio" and the exports: src/studio.mjs does the work. Nothing is
// asked of NoaCG Studio before the person opens the list, and nothing is added before they saw the plan.
import fs from 'node:fs';
import path from 'node:path';
import { noacg } from '../src/check.mjs';
import { moved, readRundown, Studio, writeRundown } from '../src/studio.mjs';

/** The page of the production that a project was added to. */
const pageOf = (project) => (/^https?:\/\//.test(project?.page) ? project.page : null);

/**
 * @param {object} parts
 * @param {import('../src/workbench.mjs').Workbench} parts.bench
 * @param {string} parts.scratch a folder of Creator's own
 * @param {() => void} parts.onChange
 * @param {(url: string) => unknown} parts.open Electron's shell.openExternal
 * @param {(name: string) => Promise<string | null>} parts.where asks for the place of a file to write
 * @param {() => Promise<string | null>} parts.folder asks for the folder where a new one goes
 * @param {(folder: string) => unknown} parts.show Electron's shell.openPath
 * @param {Studio} [parts.studio]
 * @param {typeof noacg} [parts.command]
 */
export function studioActions({ bench, scratch, onChange, open, where, folder, show, studio = new Studio({ scratch }), command = noacg }) {
  /** Whether the installed `noacg` can say what a save would do. Without that the button is not there. */
  let able = false;
  void studio.clear?.();
  void command(['--help']).then(({ output }) => { able = output.includes('--plan'); if (able) onChange(); });
  /** The folder for OBS that was made last. */
  let made = null;
  /** The project that the last plan was made for. */
  let planned = null;
  let page = null;
  // Only graphics that are really there: the names come from the window.
  const folderOf = (name) => bench.graphic(String(name)).folder;
  const what = ({ graphics, production, repeat }) => ({
    project: bench.project.folder,
    // Named from the project's folder: one can be that folder itself, or lie deeper in it.
    graphics: graphics.map((name) => folderOf(name) && String(name)),
    production: String(production).trim(),
    ...(repeat === 'update' || repeat === 'add' ? { repeat } : {}),
  });
  const write = async (name, graphics, args) => {
    const file = await where(name);
    if (!file) return false;
    // On a copy: the command also renews files of a package, and that would be a change without an undo.
    const { ok, output } = await studio.onCopy(bench.project.folder, graphics, (folders) => command(args(file, folders)));
    if (!ok) throw new Error(`It could not be written. ${output.split('\n')[0]}`);
    return path.basename(file);
  };
  return {
    /** What the page has to know besides the view of the workbench. */
    also: () => ({ studio: able, inStudio: pageOf(bench.project) && { production: bench.project.production } }),
    actions: {
      account: () => studio.account(),
      signinstudio: () => studio.signIn((address) => { page = address; }).finally(() => { page = null; }),
      /** The page of the sign-in once more, for a browser that did not open or was closed. */
      signinpage: () => (page ? open(page) : undefined),
      /** Where the graphics of this project went last. */
      production: () => bench.project?.production ?? null,
      /** Puts one cue in another place, as one step of undo. */
      cue: (from, to) => bench.step('Order of the cues', async ({ project }) => {
        const rundown = await readRundown(project.folder) ?? { cues: bench.graphics.map(({ title }) => ({ graphic: title, label: title })) };
        await writeRundown(project.folder, moved(rundown, Number(from), Number(to)));
        return [];
      }),
      /** @param {{ graphics: string[], production: string, repeat?: 'update' | 'add' }} asked */
      plan: async (asked) => {
        planned = bench.project.id;
        return studio.plan(what(asked));
      },
      /** What was planned, and only that: anything else has to be planned first.
       *  @param {string} plan the id of the plan that the person sees */
      addtostudio: async (plan) => {
        const id = planned;
        if (!id || id !== bench.project?.id) throw new Error('Look at what will be added first.');
        const result = await studio.add(String(plan));
        if (result.ok) {
          const went = { production: result.production, page: result.url };
          // It takes a while, and another project can be open by now.
          await (bench.project?.id === id ? bench.remember(went) : bench.projects.update(id, went));
          onChange();
        }
        return result;
      },
      /** The production where the graphics of this project went last. */
      openstudio: () => (pageOf(bench.project) ? open(pageOf(bench.project)) : undefined),
      /** One graphic as a file that OGraf players and NoaCG Studio open. */
      ograf: (graphic) => write(`${path.basename(folderOf(graphic))}.zip`, [String(graphic)], (file, [folder]) => ['validate', folder, '--zip', file]),
      /** All the graphics in a folder that plays them in OBS on this computer, without an account. */
      obs: async () => {
        const { project, graphics } = bench;
        const chosen = await folder();
        if (!chosen) return false;
        // The folder of the time before can be chosen itself, or the one that holds it.
        const out = fs.existsSync(path.join(chosen, 'payload.json')) ? chosen : path.join(chosen, `${project.name.replace(/[\\/:*?"<>|\s]+/g, ' ').trim()} for OBS`);
        const { sources, notices, leftOut } = await studio.forObs({ project: project.folder, graphics: graphics.map(({ name }) => name), name: project.name, out });
        made = out;
        return { folder: path.basename(out), sources, notices, leftOut };
      },
      obsfolder: () => (made ? show(made) : undefined),
      /** All the graphics in one file for NoaCG Studio. */
      pack: () => write(`${bench.project.name}.json`, bench.graphics.map(({ name }) => name), (file, folders) => ['pack', ...folders, '--name', bench.project.name, '--out', file]),
    },
  };
}
