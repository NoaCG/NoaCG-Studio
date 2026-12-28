// The window's actions for "Add to Studio" and the exports: src/studio.mjs does the work. When the person opens
// the list, NoaCG Studio is asked only whether they are signed in. The graphics and the rundown go there, for the
// plan and to be added, when they press the button.
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { noacg, wentWrong } from '../src/check.mjs';
import { folderName } from '../src/projects.mjs';
import { besides, doubles, fault, isOnly, makeTheRest, missing, moved, nameless, partFor, readRundown, REMEMBERED, renamedSince, RUNDOWN, samePlan, seen, sentWith, strip, withTyped, writeRundown } from '../src/show.mjs';
import { makeStinger, PROGRAMS, ratesFor, transitionIn } from '../src/stinger.mjs';
import { beforehand, sourcesOf, Studio } from '../src/studio.mjs';
import { versionsOf } from '../src/versions.mjs';

const HOME = 'https://noacg.studio/app';

/** Upright graphics have a production of their own: one production has one picture, and that would become
 *  a square as large as both. So a project remembers up to two. */
const isUpright = ({ width, height }) => height > width;
/** Where the graphics of one shape went last. */
const wentTo = (project, upright) => (upright ? project?.upright : project) ?? {};
const pageOf = (project, upright) => { const { page } = wentTo(project, upright); return /^https?:\/\//.test(page) ? page : null; };
const inStudio = (project, upright) => (pageOf(project, upright) ? { production: wentTo(project, upright).production } : null);
const list = (names) => new Intl.ListFormat('en').format(names.map((name) => `“${seen(name)}”`));
/** Every text in it, so that each character of it can be seen. */
const readable = (value) => (typeof value === 'string' ? seen(value) : Array.isArray(value) ? value.map(readable) : typeof value === 'object' && value !== null ? Object.fromEntries(Object.entries(value).map(([key, one]) => [key, readable(one)])) : value);
/** Those that Studio can take. One that was made elsewhere stays here. */
const ours = (all = []) => all.filter(({ elsewhere }) => !elsewhere);
/** A clock that was tried out carries the moment of its start, and would count from there on. What goes along is the time
 *  that it was set to: the last part, where there is one (src/control/matchClockWire.ts of NoaCG Studio). */
const unstarted = (value) => {
  const [, time, set] = /^\s*([\d:]+)@(?:\d{10,}|[^\s/]*\/[\d:]+\/([\d:]*))$/.exec(value) ?? [];
  return time === undefined ? value : set || time;
};
const nothing = { id: null, leftOut: [], ask: false, lost: [] };
/** What the page needs of an adding whose answer is not known. */
const open = (sending, more = {}) => ({ ...nothing, unconfirmed: { production: sending.called, at: sending.at, ...more } });

/**
 * @param {object} parts
 * @param {import('../src/workbench.mjs').Workbench} parts.bench
 * @param {string} parts.scratch a folder of Creator's own
 * @param {() => void} parts.onChange
 * @param {(url: string) => unknown} parts.open Electron's shell.openExternal
 * @param {(name: string) => Promise<string | null>} parts.where asks for the place of a file to write
 * @param {() => Promise<string | null>} [parts.sound] asks for a sound file
 * @param {(text: string) => void} [parts.copy] puts text on the clipboard
 * @param {(graphic: string) => Promise<{ data: object, presses: string[] } | null>} [parts.shown] what is on the picture now
 * @param {Studio} [parts.studio]
 * @param {typeof noacg} [parts.command]
 * @param {typeof makeStinger} [parts.draw]
 */
export function studioActions({ bench, scratch, onChange, open: openPage, where, sound = async () => null, copy = () => {}, shown = async () => null, studio = new Studio({ scratch }), command = noacg, draw = makeStinger }) {
  /** What the installed `noacg` can do: say what a save would do, write for SPX, and make stingers. A button for the rest is not there. */
  let able = false;
  let spx = false;
  let stings = false;
  // What still waits for its answer keeps its copy, also when Creator was closed in between.
  const ready = Promise.resolve(bench.projects?.list({ removed: true })).then((all = []) => studio.clear?.(all.map((one) => one[REMEMBERED.pending]).filter(Boolean))).catch(() => { /* the next start */ });
  void command(['--help']).then(({ output }) => { able = output.includes('--plan'); spx = output.includes('--for spx'); stings = /^\s*stinger </m.test(output); if (able) onChange(); });
  let turn = 0;
  /** The last plan: its project, and what the page was shown of it. */
  let planned = null;
  /** What is being added now, by the project. One project adds one thing at a time. */
  const adding = new Map();
  let page = null;
  /** The stinger that is being drawn: { graphic, frames, stop }. */
  let drawing = null;
  /** The sound for one graphic's stinger. The page hears only its name. */
  let heard = null;
  const soundOf = (graphic) => (heard?.folder === folderOf(graphic) ? heard.file : null);
  const about = (name) => bench.graphics.find((one) => one.name === String(name));
  // Only graphics that are really there: the names come from the window.
  const folderOf = (name) => bench.graphic(String(name)).folder;
  const pendingOf = (project) => project?.[REMEMBERED.pending] ?? null;
  /** Keeps what is being sent with its project. `last` stays right when that project is closed in the meantime. */
  const keeper = (id, last = null) => {
    const kept = { last, keep: (sending) => { kept.last = sending; return bench.rememberFor(id, { [REMEMBERED.pending]: sending }); } };
    return kept;
  };

  /** What stands in the way of the whole project, or null. The whole file is looked at before anything of it is
   *  left out. */
  const inTheWay = (file, titles) => {
    if (!file) return null;
    const own = ours(bench.graphics);
    const sets = versionsOf(own.map(({ name }) => name));
    const [two] = doubles(own.map(({ name, title }) => ({ title, set: sets.get(name)?.base })));
    if (two !== undefined) return { ...nothing, error: `Two graphics are called ${list([two])}, so the running order does not say which one it means. Rename one of them.` };
    const wrong = fault(file, titles);
    return wrong && { ...nothing, error: seen(wrong.text), repair: `“Add to Studio” cannot use the running order. ${wrong.text} Repair it.` };
  };

  /** The graphics that cannot go along now, each with its reason. One that is not checked yet goes: the save checks it.
   *  `why`: 'missing', 'broken' for one that cannot be shown, or 'fault' */
  const heldBack = (file, upright, { cannot = [], checks = {}, show }) => {
    const bare = (show?.tiles ?? []).filter(({ state }) => state === 'bare').map(({ name }) => name);
    const own = ours(bench.graphics).filter((one) => isUpright(one) === upright);
    const missed = missing(strip(file, bench.graphics, bare)).filter((title) => !bench.graphics.some((one) => one.title.trim() === title && isUpright(one) !== upright));
    return [
      ...missed.map((title) => ({ title, why: 'missing' })),
      // Its shape and its title are not known, so each shape names it.
      ...ours(cannot).map(({ name }) => ({ title: name, why: 'broken' })),
      ...own.filter(({ name, title }) => checks[name] === 'fault' && !missed.includes(title.trim())).map(({ name, title }) => ({ name, title, why: 'fault' })),
    ];
  };
  /** What the person reads about them, and the messages that ask for them. */
  const aboutHeld = (held, file, going, all) => {
    const [missed, broken, faulty] = ['missing', 'broken', 'fault'].map((which) => held.filter(({ why }) => why === which).map(({ title }) => title));
    return {
      list: held.map(({ title, why }) => ({ title: seen(title), why })), key: JSON.stringify(held), goes: going.length > 0,
      // One that cannot be shown may be one of those that seem to be missing, so it comes first.
      ...(broken.length + faulty.length ? { repair: [...broken.map((name) => `The graphic “${name}” cannot be shown. Repair it.`), ...(faulty.length ? [`The check found something in ${new Intl.ListFormat('en').format(faulty.map((name) => `“${name}”`))}. Repair it.`] : [])].join('\n') } : { make: makeTheRest(missed) }),
      ...(file && going.length && { torn: partFor(file, { titles: going, all, equipment: true }).torn.map(({ name, without }) => ({ name: seen(name), without: without.map(seen) })) }),
      later: Boolean(file),
    };
  };

  /** Keeps what came of an adding, in one step. */
  const landed = async (id, project, upright, { ok, done, about, production, url }, waited) => {
    if (!ok && !done && !about && !waited) return;
    const went = about?.production ?? { name: production, url };
    const was = wentTo(project, upright).added;
    // Studio's own names for what is there now, to find it again later.
    const added = went.id && { id: went.id, at: new Date().toISOString(), graphics: { ...(was?.id === went.id && was.graphics), ...about.graphics } };
    const to = { production: went.name, page: went.url, ...(added && { added }) };
    const all = project?.[REMEMBERED.sent];
    await bench.rememberFor(id, {
      ...(ok || done || about ? (upright ? { upright: to } : to) : {}),
      ...(about?.equipment && { [REMEMBERED.equipment]: { id: went.id, name: went.name } }),
      ...(about?.sent && went.id && { [REMEMBERED.sent]: { ...all, [went.id]: sentWith(all?.[went.id], about.sent.rundown, about.sent.titles) } }),
      ...(waited && { [REMEMBERED.pending]: null }),
    });
    onChange();
  };

  /** One adding, or the look at what became of one, from its start until everything of it is kept. */
  const once = (id, name, work) => {
    const same = adding.get(id);
    if (same) return same.name === name ? same.done : same.done.catch(() => {}).then(() => once(id, name, work));
    const done = work().finally(() => adding.delete(id));
    adding.set(id, { name, done });
    return done;
  };

  /** What the page hears of an adding that ended. */
  const ended = async (id, was, upright, result, { last }, marks) => {
    // Closed and opened again in the meantime, it is another object.
    const project = bench.project?.id === id ? bench.project : was;
    if (result.unconfirmed && !result.done) return { ok: false, ...open(last ?? {}, { error: result.error }) };
    if (result.asks) return { ok: false, ...open(last, { asks: true }) };
    if (result.unconfirmed) return result;
    await landed(id, project, upright, result, Boolean(last));
    const { about: _, refused, changed, ...told } = result;
    if (changed) return { ...told, again: true };
    if (refused) {
      if (marks && bench.project?.id === id) await bench.keepChecks(refused.map((graphic) => ({ graphic, ok: false })), marks);
      return { ...told, again: true };
    }
    if (!result.ok) return told;
    // Studio reads the same spreadsheet, but only a person can give it the file.
    const { sheets = {} } = bench.project?.id === id ? bench.project : {};
    const filled = bench.graphics.filter((one) => sheets[one.name] && isUpright(one) === upright);
    // The spreadsheet of a set fills several.
    const groups = Map.groupBy(filled, ({ name }) => (sheets[name].without ? sheets[name].file ?? sheets[name].sheet.sheetId : name));
    const how = ([{ name, title }, ...more]) => `To fill “${title}” from its spreadsheet in Studio: select its cue, press “Connect data” and choose ${sheets[name].file ? `${sheets[name].label}${sheets[name].without ? ' and its tab “NoaCG”' : ''}. Close it in Excel for that moment` : 'your Google Sheet'}.${more.length ? ` Then press “Fill more graphics” in the Data tab for ${more.map((one) => `“${one.title}”`).join(', ')}.` : ''}`;
    const notes = [...told.notes ?? [], ...[...groups.values()].map(how)];
    return { ...told, ...(notes.length && { notes }) };
  };

  /** Finds out about an adding whose answer was lost. */
  const settle = (project) => once(project.id, 'settle', async () => {
    const sending = pendingOf(project);
    if (!sending) return { ok: false, none: true };
    const kept = keeper(project.id, sending);
    return ended(project.id, project, sending.what.upright === true, await studio.settle(sending, kept.keep), kept);
  });

  /** Everything about an adding that this computer knows by itself. `stop` is what the page reads when it goes no further. */
  const prepare = async (asked) => {
    planned = null;
    await ready;
    const { project } = bench;
    await adding.get(project.id)?.done.catch(() => {});
    const shapes = new Set(asked.graphics.map((name) => folderOf(name) && isUpright(bench.graphics.find((one) => one.name === name))));
    if (shapes.size > 1) throw new Error('Upright graphics go to a production of their own.');
    const upright = shapes.has(true);
    const sending = pendingOf(project);
    if (sending) {
      // An update can be looked at without sending anything: what landed is there already.
      const told = sending.what.repeat === 'update' ? await settle(project) : open(sending);
      if (told.unconfirmed) return { stop: told };
    }
    const production = String(asked.production).trim();
    if (production === wentTo(project, !upright).production) return { stop: { ...nothing, error: `“${production}” holds the ${upright ? 'wide' : 'upright'} graphics. Name another production for these.` } };

    const [file, state, marks] = await Promise.all([readRundown(project.folder), bench.view(), bench.marks()]);
    const known = bench.graphics.map(({ title }) => title);
    const all = [...known, ...(file && state.cannot?.length ? nameless(file, known) : [])];
    const wrong = inTheWay(file, all);
    if (wrong) return { stop: wrong };
    const held = heldBack(file, upright, state);
    const stays = (one) => held.some(({ name, title, why }) => (why === 'fault' && name === one.name) || (why === 'missing' && title === one.title.trim()));
    const going = asked.graphics.map((name) => bench.graphics.find((one) => one.name === name)).filter((one) => !stays(one));
    const titles = going.map(({ title }) => title);
    if (held.length && (asked.without !== JSON.stringify(held) || !going.length)) return { stop: { ...nothing, held: aboutHeld(held, file, titles, all) } };

    // The shape of one that cannot be shown is not known, and it can be the wide one.
    const hasWide = ours(bench.graphics).some((one) => !isUpright(one)) || ours(state.cannot).length > 0;
    const what = {
      project: project.folder,
      // Named from the project's folder: one can be that folder itself, or lie deeper in it.
      graphics: going.map(({ name }) => name), titles, all, production, upright,
      ...(file && { equipment: { upright, hasWide, taken: project[REMEMBERED.equipment] ?? null, here: asked.here === true }, sent: project[REMEMBERED.sent] ?? {} }),
      ...(asked.repeat === 'update' || asked.repeat === 'add' ? { repeat: asked.repeat } : {}),
    };
    return { project, upright, file, marks, held, going, what };
  };
  const without = (held) => (held.length ? { without: held.map(({ title }) => seen(title)) } : {});
  /** Names all that would go along when the page showed it, also what the page does not say, such as the words of a cue
   *  and the files of the graphics. So a press on it is a press on these and on no later ones. */
  const keyOf = async (project, { graphics, production }, held, show) => createHash('sha256')
    .update(JSON.stringify([production, held, show, await readRundown(project.folder), await sourcesOf(project.folder, graphics)])).digest('hex');

  /** What the person reads before anything of the project goes to NoaCG Studio: what a new production would get. */
  const before = async (asked) => {
    const mine = turn += 1;
    const { stop, project, file, held, what } = await prepare(asked);
    if (stop) return stop;
    const show = beforehand(file, what);
    const key = await keyOf(project, what, held, show);
    // Only its rows can be moved by this one: there is no plan yet that could be added.
    if (mine === turn) planned = { id: project.id, file, show };
    return { show: readable(show), key, ...without(held) };
  };

  /** What stood below a picture when its panel was last on the screen, by the address of its preview. That one is new
   *  each time a project is opened, as the panel is. */
  const last = new Map();
  /** The values below a picture that a person typed or pressed there: others than the ones that its panel started from.
   *  `shown` has nothing to say about a graphic whose panel is not on the screen. */
  const typedIn = async (project, { name, origin }) => {
    // While its panel loads again it does not say yet what it started from.
    const now = await shown(name);
    const { data = {}, typed = {}, was, files } = (now?.was ? now : last.get(`${project.id} ${origin}`)) ?? {};
    const own = was && files && await bench.valuesOf(name).catch(() => null);
    if (!own || bench.project !== project) return {};
    const text = (value) => String(value ?? '');
    const say = Object.fromEntries(Object.entries({ ...data, ...typed }).map(([field, value]) => [field, unstarted(text(value))]));
    // One that changed in the files since then wins, as it does below the picture.
    return Object.fromEntries(Object.entries(say).filter(([field, value]) => field in own && value !== text(was[field]) && text(files[field]) === text(own[field])));
  };

  /** The same of several graphics, by their titles. */
  const typedOf = async (project, graphics) => {
    const all = await Promise.all(graphics.map((one) => typedIn(project, one)));
    return Object.fromEntries(graphics.map(({ title }, i) => [title, all[i]]).filter(([, values]) => Object.keys(values).length));
  };

  const plan = async (asked, second = false) => {
    const mine = turn += 1;
    const { stop, project, upright, file, marks, held, going, what } = await prepare(asked);
    if (stop) return stop;
    const typed = await typedOf(project, going);
    const told = await studio.plan({ ...what, ...(Object.keys(typed).length && { typed }) });
    if (told.refused && !second) {
      await bench.keepChecks(told.refused.map((graphic) => ({ graphic, ok: false })), marks);
      return { ...await plan(asked, true), changed: told.error };
    }
    if (mine === turn) planned = { id: project.id, project, upright, marks, file, show: told.show, cues: told.plan?.cues ?? [] };
    // A graphic that is there keeps its cues, and with several nobody can tell which one is meant.
    const stay = Object.keys(typed).filter((title) => !isOnly(file, title) || told.plan?.graphics.some((one) => one.name === title.trim() && one.action !== 'add'));
    // In a new production a shared value stands over the one of the cue.
    const shared = (title) => Object.keys(Object.entries(file?.bindings ?? {}).find(([one]) => one.trim() === title.trim())?.[1] ?? {});
    const follow = told.plan?.production.isNew ? Object.keys(typed).filter((title) => shared(title).some((field) => field in typed[title])) : [];
    // Whether the answer is about a new production, and just the one that the person read about before the press. The
    // copy was made after the press, so the files are looked at again. `add` compares them with the copy.
    const says = asked.seen && told.id && told.plan.production.isNew ? beforehand(file, what) : null;
    const asSeen = Boolean(says) && asked.seen === await keyOf(project, what, held, says) && (told.show ? isDeepStrictEqual(told.show, says) : samePlan(says.rows, told.plan.cues));
    const { added } = wentTo(project, upright);
    const renamed = added?.id && added.id === told.plan?.production.id ? renamedSince(added.graphics, going) : [];
    return {
      ...told, typed: stay, ...(follow.length && { follow }), ...(says && { asSeen }),
      ...(told.show && { show: readable(told.show), ...(told.error && { error: seen(told.error) }) }),
      ...without(held),
      ...(renamed.length && { renamed }),
      ...(told.repair && { repair: `“Add to Studio” cannot use the running order. ${told.repair} Repair it.` }),
    };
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
    /** Before the window closes. */
    end: () => drawing?.stop.abort(),
    /** What the page has to know besides the view of the workbench. */
    also: () => ({ studio: able, spx, drawing: drawing && { graphic: drawing.graphic, title: drawing.title, frames: drawing.frames }, inStudio: inStudio(bench.project), uprightInStudio: inStudio(bench.project, true) }),
    actions: {
      account: () => studio.account(),
      /** What stands below the picture of a graphic now, told by its panel: see `nowShown` for `told`.
       *  @param {string} origin the address of the panel. One of a project that was closed since is not known any more */
      values: (origin, told) => {
        if (bench.graphics.some((one) => one.origin === origin)) last.set(`${bench.project.id} ${origin}`, Object(told));
      },
      signinstudio: () => studio.signIn((address) => { page = address; }).finally(() => { page = null; }),
      /** The page of the sign-in once more, for a browser that did not open or was closed. */
      signinpage: () => (page ? openPage(page) : undefined),
      /** Where the graphics of this shape went last. */
      production: (upright) => wentTo(bench.project, upright === true).production ?? null,
      /** Puts one cue of the plan that is shown a place up or down, as one step of undo. When the order changed since
       *  that plan, nothing moves: the row there can be another one.
       *  @param {number} at @param {-1 | 1} by */
      cue: async (at, by) => {
        const { id, file, show, cues } = planned ?? {};
        if (id !== bench.project?.id || !isDeepStrictEqual(await readRundown(bench.project.folder), file)) return;
        const rows = show?.rows ?? cues.map((cue) => ({ ...cue, row: null }));
        await bench.step('Order of the cues', async ({ project }) => {
          await writeRundown(project.folder, moved(file ?? { cues: [] }, rows, Number(at), Number(by) < 0 ? -1 : 1));
          return [];
        });
      },
      /** @param {{ graphics: string[], production: string, repeat?: 'update' | 'add', without?: string, here?: boolean, seen?: string }} asked
       *   `without`: the `key` of what is held back, once the person chose to go on without it. `here`: the equipment
       *   cues go along though another production has them. `seen`: the `key` of what `before` showed. The answer has
       *   `asSeen` for a new production: whether it says nothing else, and nothing changed since */
      plan: (asked) => plan(asked),
      /** The same question answered by this computer alone, for a new production.
       *  @param {object} asked as for `plan` */
      before: (asked) => before(asked),
      /** What was planned, and only that: anything else has to be planned first.
       *  @param {string} plan the id of the plan that the person sees */
      addtostudio: async (which) => {
        const { id, project, upright, marks } = planned ?? {};
        if (!project || id !== bench.project?.id) throw new Error('Look at what will be added first.');
        // It takes a while, and another project can be open by the end.
        return once(id, String(which), async () => {
          const kept = keeper(id);
          return ended(id, project, upright, await studio.add(String(which), kept.keep), kept, marks);
        });
      },
      /** Asks what became of the adding whose answer was lost. */
      settle: () => settle(bench.project),
      /** The person looked in Studio.
       *  @param {boolean} there */
      looked: (there) => {
        const { project } = bench;
        return once(project.id, 'looked', async () => {
          const sending = pendingOf(project);
          if (!sending) return { ok: false, none: true };
          if (there === true) return ended(project.id, project, sending.what.upright === true, await studio.found(sending), { last: sending });
          await bench.rememberFor(project.id, { [REMEMBERED.pending]: null });
          await studio.forget(sending);
          return { ok: false, none: true };
        });
      },
      /** Where to look for it. */
      lookinstudio: () => openPage(pendingOf(bench.project)?.url ?? HOME),
      /** The production where the graphics of this shape went last. */
      openstudio: (upright) => (pageOf(bench.project, upright === true) ? openPage(pageOf(bench.project, upright === true)) : undefined),
      /** One graphic as a file that OGraf players and NoaCG Studio open. */
      ograf: (graphic) => write(`${path.basename(folderOf(graphic))}.zip`, [String(graphic)], (file, [folder]) => ['validate', folder, '--zip', file]),
      /** The graphics of one shape for SPX, with the cues in their order as an SPX rundown. */
      spx: async (upright) => {
        const [own, others] = [true, false].map((mine) => bench.graphics.filter((one) => (!one.elsewhere && isUpright(one) === (upright === true)) === mine));
        const { name } = bench.project;
        const typed = await typedOf(bench.project, own);
        return write(`${name} for SPX.zip`, own.map((one) => one.name), async (file, folders, beside) => {
          const arranged = besides(await readRundown(bench.project.folder), others.map(({ title }) => title));
          const cues = path.join(beside, RUNDOWN);
          const made = own.map(({ title }) => title.trim());
          // SPX plays only graphics: a clip or a device has no place in its rundown, and one that is not made yet neither.
          const plays = arranged && { cues: arranged.cues.filter(({ graphic }) => made.includes(String(graphic ?? '').trim())) };
          const rundown = withTyped(plays, made, typed);
          if (rundown) await fs.writeFile(cues, JSON.stringify(rundown.cues));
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
      /** What a stinger of this graphic can be made for, or null: not every graphic hides a cut. */
      stings: async (graphic) => {
        const made = stings && !about(graphic)?.elsewhere && await transitionIn(folderOf(graphic));
        if (!made) return null;
        const last = bench.project.stinger;
        const programs = Object.entries(PROGRAMS).map(([id, name]) => ({ id, name, rates: ratesFor(id, about(graphic)) }));
        const { rates } = programs.find(({ id }) => id === last?.program) ?? programs[0];
        return { programs, program: last?.program ?? programs[0].id, rate: rates.includes(last?.rate) ? last.rate : made.rate, sound: soundOf(graphic) && path.basename(soundOf(graphic)) };
      },
      /** @param {boolean} wanted false takes the sound away again
       *  @returns {Promise<string | null>} its name */
      stingersound: async (graphic, wanted) => {
        const file = wanted ? await sound() ?? soundOf(graphic) : null;
        heard = file && { folder: folderOf(graphic), file };
        return file && path.basename(file);
      },
      /** A transition graphic as the movie that OBS or CasparCG plays over a cut.
       *  @returns {Promise<{ saved: string, setup: string[], notes: string[] } | { errors: string[], repair?: true } | null>} */
      stinger: async (graphic, program, rate) => {
        if (drawing) throw new Error('A stinger is being drawn already.');
        const { title, width, height } = about(graphic) ?? {};
        const chosen = await where(`${folderName(title ?? path.basename(folderOf(graphic)))}.mov`);
        if (!chosen || drawing) return null;
        const file = /\.mov$/i.test(chosen) ? chosen : `${chosen}.mov`;
        // The save window asked about the name as it was typed.
        if (file !== chosen && await fs.stat(file).catch(() => null)) throw new Error(`“${path.basename(file)}” is there already. Choose another name, or that file itself.`);
        const { id, folder } = bench.project;
        // There it would go along with every later copy of the graphic, and no step of undo knows it.
        const [there, home] = await Promise.all([path.dirname(file), folder].map((one) => fs.realpath(one).catch(() => path.resolve(one))));
        const from = path.relative(home, there);
        if (from !== '..' && !from.startsWith(`..${path.sep}`) && !path.isAbsolute(from)) throw new Error('Save the movie outside the project’s folder.');
        const [heardNow, own] = [soundOf(graphic), await bench.valuesOf(String(graphic)).catch(() => null)];
        const mine = { graphic: String(graphic), title, frames: 0, stop: new AbortController() };
        drawing = mine;
        onChange();
        try {
          // Also when nothing comes of it: the list asks for these when it opens again.
          await bench.rememberFor(id, { stinger: { program, rate } });
          const now = (await shown(mine.graphic))?.data ?? {};
          // The panel also remembers fields that the graphic has no more.
          const data = own && Object.fromEntries(Object.entries(now).filter(([field]) => field in own));
          const made = await studio.onCopy(folder, [mine.graphic], ([copied], beside) => draw(
            { folder: copied, beside, file, size: { width, height }, program, rate, sound: heardNow, ...(data && { data }) },
            { signal: mine.stop.signal, onFrames: (frames) => { mine.frames = frames; onChange(); } },
          ));
          if (made.stopped) return null;
          if (!made.ok) return made;
          return { saved: path.basename(file), setup: made.setup, notes: made.notes };
        } finally { drawing = null; onChange(); }
      },
      stopstinger: () => drawing?.stop.abort(),
      copy: (text) => copy(String(text)),
      /** All the graphics in one file for NoaCG Studio. */
      pack: () => write(`${bench.project.name}.json`, ours(bench.graphics).map(({ name }) => name), (file, folders) => ['pack', ...folders, '--name', bench.project.name, '--out', file]),
      /** How one that was made elsewhere differs from the way it came. */
      changes: async (graphic) => { const { same, changed, added, removed } = await bench.goesOut(String(graphic), false); return { same, changed, added, removed }; },
      /** Such a one as a file of the kind it came as. */
      asitcame: async (graphic) => {
        const { file: name, bytes } = await bench.goesOut(String(graphic));
        const file = await where(name);
        if (!file) return false;
        await fs.writeFile(file, bytes);
        return path.basename(file);
      },
    },
  };
}
