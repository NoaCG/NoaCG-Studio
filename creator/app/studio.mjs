// The window's actions for "Add to Studio" and the exports: src/studio.mjs does the work. When the person opens
// the list, NoaCG Studio is asked only whether they are signed in. The graphics and the rundown go there, for the
// plan and to be added, when they press the button.
import fs from 'node:fs/promises';
import path from 'node:path';
import { noacg, wentWrong } from '../src/check.mjs';
import { folderName } from '../src/projects.mjs';
import { besides, moved, readRundown, RUNDOWN, Studio, writeRundown } from '../src/studio.mjs';

/** Upright graphics have a production of their own: one production has one picture, and that would become
 *  a square as large as both. So a project remembers up to two. */
const isUpright = ({ width, height }) => height > width;
/** Where the graphics of one shape went last. */
const wentTo = (project, upright) => (upright ? project?.upright : project) ?? {};
const pageOf = (project, upright) => { const { page } = wentTo(project, upright); return /^https?:\/\//.test(page) ? page : null; };
const inStudio = (project, upright) => (pageOf(project, upright) ? { production: wentTo(project, upright).production } : null);
/** The cues as Studio would make them: a graphic that nobody arranged gets one at the end. */
const cuesOf = async (bench) => {
  const rundown = await readRundown(bench.project.folder) ?? { cues: [] };
  const rest = bench.graphics.filter(({ title }) => !rundown.cues.some((cue) => cue.graphic === title));
  return { ...rundown, cues: [...rundown.cues, ...rest.map(({ title }) => ({ graphic: title, label: title }))] };
};

/**
 * @param {object} parts
 * @param {import('../src/workbench.mjs').Workbench} parts.bench
 * @param {string} parts.scratch a folder of Creator's own
 * @param {() => void} parts.onChange
 * @param {(url: string) => unknown} parts.open Electron's shell.openExternal
 * @param {(name: string) => Promise<string | null>} parts.where asks for the place of a file to write
 * @param {(graphic: string) => Promise<{ data: object, presses: string[] } | null>} [parts.shown] what is on the picture now
 * @param {Studio} [parts.studio]
 * @param {typeof noacg} [parts.command]
 */
export function studioActions({ bench, scratch, onChange, open, where, shown = async () => null, studio = new Studio({ scratch }), command = noacg }) {
  /** What the installed `noacg` can do: say what a save would do, and write for SPX. A button for the rest is not there. */
  let able = false;
  let spx = false;
  void studio.clear?.();
  void command(['--help']).then(({ output }) => { able = output.includes('--plan'); spx = output.includes('--for spx'); if (able) onChange(); });
  /** The project that the last plan was made for. */
  let planned = null;
  let page = null;
  // Only graphics that are really there: the names come from the window.
  const folderOf = (name) => bench.graphic(String(name)).folder;
  const apart = (upright) => bench.graphics.filter((one) => isUpright(one) !== upright).map(({ title }) => title);
  const what = ({ graphics, production, repeat }, upright) => ({
    project: bench.project.folder,
    // Named from the project's folder: one can be that folder itself, or lie deeper in it.
    graphics: graphics.map((name) => folderOf(name) && String(name)),
    production: String(production).trim(),
    ...(apart(upright).length && { apart: apart(upright) }),
    ...(repeat === 'update' || repeat === 'add' ? { repeat } : {}),
  });
  /** Whether the picture shows other values than the files have. What is typed below it stays there.
   *  `shown` has nothing to say about a graphic whose panel is not on the screen: all but one of a set. */
  const onlyTyped = async (name) => {
    const now = await shown(name);
    const own = now && await bench.valuesOf(name).catch(() => null);
    return Boolean(own) && Object.entries(now.data).some(([field, value]) => field in own && String(value ?? '') !== String(own[field] ?? ''));
  };
  const write = async (name, graphics, args) => {
    const file = await where(name);
    if (!file) return false;
    // On a copy: the command also renews files of a package, and that would be a change without an undo.
    const result = await studio.onCopy(bench.project.folder, graphics, async (folders, beside) => command(await args(file, folders, beside)));
    if (!result.ok) throw new Error(`It could not be written. ${wentWrong(result)}`);
    return path.basename(file);
  };
  return {
    /** What the page has to know besides the view of the workbench. */
    also: () => ({ studio: able, spx, inStudio: inStudio(bench.project), uprightInStudio: inStudio(bench.project, true) }),
    actions: {
      account: () => studio.account(),
      signinstudio: () => studio.signIn((address) => { page = address; }).finally(() => { page = null; }),
      /** The page of the sign-in once more, for a browser that did not open or was closed. */
      signinpage: () => (page ? open(page) : undefined),
      /** Where the graphics of this shape went last. */
      production: (upright) => wentTo(bench.project, upright === true).production ?? null,
      /** The cues of this shape as they would be added, from the files on this computer. */
      cues: async (upright) => {
        const others = apart(upright === true);
        return (await cuesOf(bench)).cues.filter((cue) => !others.includes(cue.graphic)).map(({ label, graphic }) => ({ label: label || graphic, graphic }));
      },
      /** Puts one cue in another place, as one step of undo. The places are those of one shape. */
      cue: (from, to, upright) => bench.step('Order of the cues', async ({ project }) => {
        const rundown = await cuesOf(bench);
        const others = apart(upright === true);
        const places = rundown.cues.flatMap((cue, i) => (others.includes(cue.graphic) ? [] : [i]));
        await writeRundown(project.folder, moved(rundown, places[Number(from)], places[Number(to)]));
        return [];
      }),
      /** @param {{ graphics: string[], production: string, repeat?: 'update' | 'add' }} asked */
      plan: async (asked) => {
        const shapes = new Set(asked.graphics.map((name) => folderOf(name) && isUpright(bench.graphics.find((one) => one.name === name))));
        if (shapes.size > 1) throw new Error('Upright graphics go to a production of their own.');
        const [upright] = shapes;
        const wanted = what(asked, upright);
        if (wanted.production === wentTo(bench.project, !upright).production) return { id: null, leftOut: [], ask: false, lost: [], error: `“${wanted.production}” holds the ${upright ? 'wide' : 'upright'} graphics. Name another production for these.` };
        planned = { id: bench.project.id, upright };
        const told = await studio.plan(wanted);
        const typed = await Promise.all(asked.graphics.map(async (name) => (await onlyTyped(String(name)) ? bench.graphics.find((one) => one.name === name).title : null)));
        return { ...told, typed: typed.filter(Boolean) };
      },
      /** What was planned, and only that: anything else has to be planned first.
       *  @param {string} plan the id of the plan that the person sees */
      addtostudio: async (plan) => {
        const { id, upright } = planned ?? {};
        if (!id || id !== bench.project?.id) throw new Error('Look at what will be added first.');
        const result = await studio.add(String(plan));
        const { graphics, production = { name: result.production, url: result.url } } = result.about ?? {};
        // An update that stopped half way did a part of it, too.
        if (result.ok || result.done) {
          const was = wentTo(bench.project?.id === id ? bench.project : null, upright).added;
          // Studio's own names for what is there now, to find it again later.
          const added = production.id && { id: production.id, at: new Date().toISOString(), graphics: { ...(was?.id === production.id && was.graphics), ...graphics } };
          const to = { production: production.name, page: production.url, ...(added && { added }) };
          const went = upright ? { upright: to } : to;
          // It takes a while, and another project can be open by now.
          await bench.rememberFor(id, went);
          onChange();
          if (!result.ok) return result;
          // Studio reads the same spreadsheet, but only a person can give it the file.
          const { sheets = {} } = bench.project?.id === id ? bench.project : {};
          const filled = bench.graphics.filter((one) => sheets[one.name] && isUpright(one) === upright);
          // The spreadsheet of a set fills several.
          const groups = Map.groupBy(filled, ({ name }) => (sheets[name].without ? sheets[name].file ?? sheets[name].sheet.sheetId : name));
          const how = ([{ name, title }, ...more]) => `To fill “${title}” from its spreadsheet in Studio: select its cue, press “Connect data” and choose ${sheets[name].file ? `${sheets[name].label}${sheets[name].without ? ' and its tab “NoaCG”' : ''}. Close it in Excel for that moment` : 'your Google Sheet'}.${more.length ? ` Then press “Fill more graphics” in the Data tab for ${more.map((one) => `“${one.title}”`).join(', ')}.` : ''}`;
          if (filled.length) return { ...result, notes: [...result.notes ?? [], ...[...groups.values()].map(how)] };
        }
        return result;
      },
      /** The production where the graphics of this shape went last. */
      openstudio: (upright) => (pageOf(bench.project, upright === true) ? open(pageOf(bench.project, upright === true)) : undefined),
      /** One graphic as a file that OGraf players and NoaCG Studio open. */
      ograf: (graphic) => write(`${path.basename(folderOf(graphic))}.zip`, [String(graphic)], (file, [folder]) => ['validate', folder, '--zip', file]),
      /** The graphics of one shape for SPX, with the cues in their order as an SPX rundown. */
      spx: (upright) => {
        const others = apart(upright === true);
        const { name } = bench.project;
        return write(`${name} for SPX.zip`, bench.graphics.filter(({ title }) => !others.includes(title)).map((one) => one.name), async (file, folders, beside) => {
          const rundown = besides(await readRundown(bench.project.folder), others);
          const cues = path.join(beside, RUNDOWN);
          // SPX plays only graphics: a clip or a device has no place in its rundown.
          if (rundown) await fs.writeFile(cues, JSON.stringify(rundown.cues.filter(({ graphic }) => graphic !== undefined)));
          return ['pack', ...folders, '--name', name, ...(rundown ? ['--rundown', cues] : []), '--for', 'spx', '--out', file];
        });
      },
      /** One graphic as it stands on the picture, in its full size and with nothing around it. */
      still: async (graphic) => {
        const { data = {}, presses = [] } = await shown(String(graphic)) ?? {};
        const { title } = bench.graphics.find(({ name }) => name === String(graphic)) ?? {};
        return write(`${folderName(title ?? path.basename(folderOf(graphic)))}.png`, [String(graphic)], (file, [folder]) => ['screenshot', folder, '--state', 'onair', '--background', 'transparent',
          ...Object.entries(data).flatMap(([field, value]) => ['--data', `${field}=${value}`]), ...presses.flatMap((press) => ['--event', press]), '--out', file]);
      },
      /** All the graphics in one file for NoaCG Studio. */
      pack: () => write(`${bench.project.name}.json`, bench.graphics.map(({ name }) => name), (file, folders) => ['pack', ...folders, '--name', bench.project.name, '--out', file]),
    },
  };
}
