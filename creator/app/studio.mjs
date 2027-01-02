// The window's actions for "Export": src/studio.mjs does the work. When the person opens
// the list, NoaCG Studio is asked only whether they are signed in, and which rundowns they have when they want
// another one. The graphics and the running order go there, for the plan and to be added, when they press the button.
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { setName } from '../src/handedit.mjs';
import { noacg, wentWrong } from '../src/check.mjs';
import { replaceWhole } from '../src/history.mjs';
import { folderName } from '../src/projects.mjs';
import { behind, doubles, fault, isOnly, makeTheRest, labelsOf, missing, moved, nameless, partFor, readRundown, REMEMBERED, renamedSince, RUNDOWN, samePlan, seen, sentWith, stillOld, strip, withTyped, writeRundown } from '../src/show.mjs';
import { makeStinger, PROGRAMS, ratesFor, soundIn, transitionIn } from '../src/stinger.mjs';
import { beforehand, CHANGED, KNOWN_FOR, NOT_FOUND, plainly, sourcesOf, Studio } from '../src/studio.mjs';
import { aboutLayers, layersFor, staying, stayingNow } from '../src/layers.mjs';
import { makeZip } from '../src/zips.mjs';
import { cutShort, lastOn } from './ui/ends.mjs';
import { inLibrary, inLibraryNow, lastFor, lastOf, otherShape, rundownsOf, sameName, wentTo } from '../src/where.mjs';

const HOME = 'https://noacg.studio/app';

/** Upright graphics have a production of their own: one production has one picture, and that would become
 *  a square as large as both. So a project remembers up to two. */
const isUpright = ({ width, height }) => height > width;
const pageOf = (project, upright, whose) => { const { page } = lastFor(project, upright, whose) ?? {}; return /^https?:\/\//.test(page) ? page : null; };
const inStudio = (project, upright, whose) => (pageOf(project, upright, whose) ? { production: seen(lastOf(project, upright).name) } : null);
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
const open = (sending, more = {}) => ({ ...nothing, unconfirmed: { ...(sending.what?.library ? { library: true } : { production: seen(sending.called) }), at: sending.at, ...more } });
/** Why these graphics do not go to a rundown that has the ones of the other shape. */
const holds = (name, upright) => ({ ...nothing, error: `“${seen(name)}” holds the ${upright ? 'wide' : 'upright'} graphics. Choose another rundown for these.` });

/**
 * @param {object} parts
 * @param {import('../src/workbench.mjs').Workbench} parts.bench
 * @param {string} parts.scratch a folder of Creator's own
 * @param {() => void} parts.onChange
 * @param {(url: string) => unknown} parts.open Electron's shell.openExternal
 * @param {(name: string) => Promise<string | null>} parts.where asks for the place of a file to write
 * @param {() => Promise<string | null>} [parts.sound] asks for a sound file
 * @param {(text: string) => void} [parts.copy] puts text on the clipboard
 * @param {(file: string) => void} [parts.reveal] shows a file in its folder
 * @param {(graphic: string) => Promise<{ data: object, presses: string[] } | null>} [parts.shown] what is on the picture now
 * @param {Studio} [parts.studio]
 * @param {typeof noacg} [parts.command]
 * @param {typeof makeStinger} [parts.draw]
 * @param {typeof makeZip} [parts.zip]
 */
export function studioActions({ bench, scratch, onChange, open: openPage, where, sound = async () => null, copy = () => {}, reveal = () => {}, shown = async () => null, studio = new Studio({ scratch }), command = noacg, draw = makeStinger, zip = makeZip }) {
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
  /** The rundowns that Studio named, by their ids: only one of these can be chosen, or one that this project knows. */
  const offered = new Map();
  const offer = ({ id, name }) => { offered.set(id, name); };
  /** What is being added now, by the project. One project adds one thing at a time. */
  const adding = new Map();
  let page = null;
  /** The account that Studio named last, as a mark. While none is known nothing is held back for it. */
  let whose = null;
  /** The stinger that is being drawn: { graphic, frames, stop }. */
  let drawing = null;
  /** The ZIP that is being made: { project, place, done, all, stop }. */
  let making = null;
  /** The sounds for the stingers, by the graphic's folder: { file, own }. `own`: it lies with the graphic, and the
   *  person has not chosen. The page hears only its name, and that one goes in the movie. */
  const heard = new Map();
  const soundOf = (graphic) => heard.get(folderOf(graphic))?.file ?? null;
  const about = (name) => bench.graphics.find((one) => one.name === String(name));
  // Only graphics that are really there: the names come from the window.
  const folderOf = (name) => bench.graphic(String(name)).folder;
  const pendingOf = (project) => project?.[REMEMBERED.pending] ?? null;
  /** An adding waits for its end, or none does any more. The page hears of it: "Export" opens there. */
  const waits = async (id, sending) => { await bench.rememberFor(id, { [REMEMBERED.pending]: sending }); onChange(); };
  /** Keeps what is being sent with its project. `last` stays right when that project is closed in the meantime. */
  const keeper = (id, last = null) => {
    const kept = { last, keep: (sending) => { kept.last = sending; return waits(id, sending); } };
    return kept;
  };

  /** The names that several graphics have. */
  const twice = () => doubles(ours(bench.graphics));
  /** Whether the person chose some of those that could go. @param {boolean} [upright] left out where both shapes go */
  const isPart = (names, upright) => ours(bench.graphics).some((one) => (upright === undefined || isUpright(one) === upright) && !names.includes(one.name));

  /** What stands in the way of the whole project, or null. The whole file is looked at before anything of it is
   *  left out. */
  const inTheWay = (file, titles, chosen) => {
    // Of those that stay here only the one counts that has the name of a chosen one: its cues would go along.
    const two = twice().find((title) => chosen.filter((name) => about(name).title.trim() === title).length > (file ? 0 : 1));
    if (two !== undefined) return { ...nothing, error: `Two graphics are called ${list([two])}, so ${file ? 'the running order does not say which one it means' : 'nobody could tell them apart there'}. Rename one of them.` };
    if (!file) return null;
    const wrong = fault(file, titles);
    return wrong && { ...nothing, error: seen(wrong.text), repair: `NoaCG Playout cannot use the running order. ${wrong.text} Repair it.` };
  };

  /** The graphics that cannot go along now, each with its reason. One that is not checked yet goes: the save checks it.
   *  `why`: 'missing', 'broken' for one that cannot be shown, or 'fault'. Without `upright` it is about both shapes
   *  @param {string[] | null} chosen the graphics when they are a part: then it is about these alone */
  const heldBack = (file, upright, { cannot = [], checks = {}, show }, chosen = null) => {
    if (chosen) return chosen.map(about).filter(({ name }) => checks[name] === 'fault').map(({ name, title }) => ({ name, title, why: 'fault' }));
    const bare = (show?.tiles ?? []).filter(({ state }) => state === 'bare').map(({ name }) => name);
    const own = ours(bench.graphics).filter((one) => upright === undefined || isUpright(one) === upright);
    const missed = missing(strip(file, bench.graphics, bare)).filter((title) => !bench.graphics.some((one) => one.title.trim() === title && isUpright(one) !== upright));
    return [
      ...missed.map((title) => ({ title, why: 'missing' })),
      // Its shape and its title are not known, so each shape names it.
      ...ours(cannot).map(({ name }) => ({ title: name, why: 'broken' })),
      ...own.filter(({ name, title }) => checks[name] === 'fault' && !missed.includes(title.trim())).map(({ name, title }) => ({ name, title, why: 'fault' })),
    ];
  };
  /** The ones whose agent did not come to its end. They can go all the same: the person reads it first. */
  const unfinished = (going, state) => going.flatMap(({ name, title }) => {
    const last = lastOn(state, name);
    const why = last && cutShort(last, state.agents.find(({ id }) => id === last.agent)?.name ?? state.former?.[last.agent] ?? 'The agent');
    return why ? [{ title: seen(title), why }] : [];
  });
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

  /** The addings that the command still knows, and whose end is known here. */
  const endedOf = (project) => (project?.[REMEMBERED.ended] ?? []).filter(({ at }) => Date.now() - Date.parse(at) < KNOWN_FOR);

  /** Keeps what came of an adding, in one step. */
  const landed = async (id, project, upright, { ok, done, about, production, url, reason }, sending) => {
    if (!ok && !done && !about && !sending) return;
    const went = about?.production ?? (production && { name: production, url });
    const at = new Date().toISOString();
    const all = project?.[REMEMBERED.sent];
    await bench.rememberFor(id, {
      // Studio's own names for what is there now, to find it again later. Only the person's own graphics change no rundown.
      ...(went && (ok || done || about) && wentTo(project, upright, went, about?.graphics, at, about?.account)),
      // What is in a rundown is among the person's graphics too.
      ...(about?.account !== undefined && (reason !== 'deleted' || about.library) && inLibraryNow(project, about.account, about.graphics, at, about.updates)),
      ...(about?.equipment && went?.id && { [REMEMBERED.equipment]: { id: went.id, name: went.name } }),
      ...(about?.sent && went?.id && { [REMEMBERED.sent]: { ...all, [went.id]: sentWith(all?.[went.id], about.sent.rundown, about.sent.titles) } }),
      ...(sending && { [REMEMBERED.pending]: null }),
      ...(ok && sending?.operation && { [REMEMBERED.ended]: [...endedOf(project), { id: sending.operation, at }] }),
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
  const ended = async (id, was, upright, answer, { last }, marks) => {
    // Names as the plan has them.
    const result = { ...answer, ...Object.fromEntries(['notes', 'done', 'left'].filter((key) => answer[key]).map((key) => [key, readable(answer[key])])) };
    // Closed and opened again in the meantime, it is another object.
    const project = bench.project?.id === id ? bench.project : was;
    if (result.unconfirmed && !result.done) return { ok: false, ...open(last ?? {}, { error: result.error }) };
    if (result.asks) return { ok: false, ...open(last, { asks: true, ...(result.error && { error: result.error }) }) };
    if (result.unconfirmed) return result;
    await landed(id, project, upright, result, last);
    const { about: _, refused, changed, ...told } = result;
    if (changed) return { ...told, again: true };
    if (refused) {
      if (marks && bench.project?.id === id) await bench.keepChecks(refused.map((graphic) => ({ graphic, ok: false })), marks);
      return { ...told, again: true };
    }
    if (!result.ok || (result.about && !result.about.production)) return told;
    // Studio reads the same spreadsheet, but only a person can give it the file.
    const { sheets = {} } = bench.project?.id === id ? bench.project : {};
    const filled = bench.graphics.filter((one) => sheets[one.name] && !sheets[one.name].show && isUpright(one) === upright);
    // The spreadsheet of a set fills several.
    const groups = Map.groupBy(filled, ({ name }) => (sheets[name].without ? sheets[name].file ?? sheets[name].sheet.sheetId : name));
    const how = ([{ name, title }, ...more]) => `To fill “${title}” from its spreadsheet in Playout: select its cue, press “Connect data” and choose ${sheets[name].file ? `${sheets[name].label}${sheets[name].without ? ' and its tab “NoaCG”' : ''}. Close it in Excel for that moment` : 'your Google Sheet'}.${more.length ? ` Then press “Fill more graphics” in the Data tab for ${more.map((one) => `“${one.title}”`).join(', ')}.` : ''}`;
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

  /** Where the person wants them: a rundown by its id, or by a name that they typed or that an old project knows.
   *  @param {{ kind: 'new' | 'there' | 'old', id?: string, name?: string }} where */
  const targetOf = (project, upright, { kind, id, name }) => {
    if (kind === 'new') return { kind, production: String(name).trim(), called: String(name).trim() };
    if (kind === 'old') {
      const last = lastOf(project, upright);
      if (last?.name !== name) throw new Error('Choose the rundown again.');
      // Something can have gone there in the meantime, and then its id is known.
      return last.id ? { kind: 'there', production: last.id, id: last.id, called: name } : { kind, production: name, called: name };
    }
    const known = offered.get(id) ?? rundownsOf(project).find((one) => one.id === id)?.name;
    if (kind !== 'there' || known === undefined) throw new Error('Choose the rundown again.');
    return { kind, production: id, id, called: known };
  };

  /** Everything about an adding that this computer knows by itself. `stop` is what the page reads when it goes no further. */
  const prepare = async (asked) => {
    planned = null;
    await ready;
    const { project } = bench;
    await adding.get(project.id)?.done.catch(() => {});
    const library = asked.where.kind === 'library';
    const shapes = new Set(asked.graphics.map((name) => folderOf(name) && isUpright(bench.graphics.find((one) => one.name === name))));
    if (shapes.size > 1 && !library) throw new Error('Upright graphics go to a rundown of their own.');
    const upright = shapes.has(true);
    const sending = pendingOf(project);
    if (sending) {
      // An update can be looked at without sending anything: what landed is there already.
      const told = sending.what.repeat === 'update' ? await settle(project) : open(sending);
      if (told.unconfirmed) return { stop: told };
    }
    if (library) return { project, library: await prepareLibrary(project, asked) };
    const target = targetOf(project, upright, asked.where);
    const other = otherShape(project, upright, { id: target.id, name: target.called });
    if (other) return { stop: holds(other.name, upright) };
    const { production } = target;

    const [file, state, marks] = await Promise.all([readRundown(project.folder), bench.view(), bench.marks()]);
    const known = bench.graphics.map(({ title }) => title);
    const all = [...known, ...(file && state.cannot?.length ? nameless(file, known) : [])];
    const part = isPart(asked.graphics, upright);
    const wrong = inTheWay(file, all, asked.graphics);
    if (wrong) return { stop: wrong };
    const held = heldBack(file, upright, state, part ? asked.graphics : null);
    const { going, titles, stop } = goingOf(asked, held, file, all);
    if (stop) return { stop };

    // The shape of one that cannot be shown is not known, and it can be the wide one.
    const hasWide = ours(bench.graphics).some((one) => !isUpright(one)) || ours(state.cannot).length > 0;
    const what = {
      project: project.folder,
      // Named from the project's folder: one can be that folder itself, or lie deeper in it.
      graphics: going.map(({ name }) => name), titles, all, production, upright, ...(target.kind === 'there' && { there: true }), ...(part && { part }),
      ...(file && { equipment: { upright, hasWide, taken: project[REMEMBERED.equipment] ?? null, here: asked.here === true, ...(part && { part }) }, sent: project[REMEMBERED.sent] ?? {} }),
      ...(asked.repeat === 'update' || asked.repeat === 'add' ? { repeat: asked.repeat } : {}),
    };
    return { project, upright, file, marks, held, going, short: unfinished(going, state), what, target };
  };
  /** Those that the person wants there without the ones that are held back, or what to read before that. */
  const goingOf = (asked, held, file, all) => {
    const stays = (one) => held.some(({ name, title, why }) => (why === 'fault' && name === one.name) || (why === 'missing' && title === one.title.trim()));
    const going = asked.graphics.map((name) => bench.graphics.find((one) => one.name === name)).filter((one) => !stays(one));
    const titles = going.map(({ title }) => title);
    const stop = held.length && (asked.without !== JSON.stringify(held) || !going.length) ? { ...nothing, held: aboutHeld(held, file, titles, all) } : null;
    return { going, titles, stop };
  };
  /** The same for the person's own graphics. Only what cannot go is held back: there the running order means nothing. */
  const prepareLibrary = async (project, asked) => {
    const [state, marks] = await Promise.all([bench.view(), bench.marks()]);
    const held = heldBack(null, undefined, { ...state, show: null }, isPart(asked.graphics) ? asked.graphics : null);
    const { going, titles, stop } = goingOf(asked, held, null, []);
    return { stop, marks, held, going, short: unfinished(going, state), what: { project: project.folder, library: true, graphics: going.map(({ name }) => name), titles } };
  };
  const without = (held) => (held.length ? { without: held.map(({ title }) => seen(title)) } : {});
  /** Names all that would go along when the page showed it, also what the page does not say, such as the words of a cue,
   *  what was typed below the pictures and the files of the graphics. So a press on it is a press on these and on no later ones. */
  const keyOf = async (project, { graphics }, { held, short }, show, typed) => createHash('sha256')
    .update(JSON.stringify([held, short, show, typed, await readRundown(project.folder), await sourcesOf(project.folder, graphics)])).digest('hex');

  /** What the layers of these graphics depend on. */
  const aboutOf = (project, graphics) => aboutLayers(graphics.map(({ name }) => path.join(project.folder, name)), graphics.map(({ name }) => name), graphics.map(({ title }) => title));

  /** What the person reads before anything of the project goes to NoaCG Studio: what a new production would get. */
  const before = async (asked) => {
    const mine = turn += 1;
    const { stop, project, file, held, going, short, what, library } = await prepare(asked);
    if (library) return planLibrary(asked, mine, project, library);
    if (stop) return stop;
    const show = beforehand(file, what);
    const key = await keyOf(project, what, { held, short }, show, await typedOf(project, going));
    const stays = asked.where?.kind === 'new' ? staying(await aboutOf(project, going), file) : [];
    // Only its rows can be moved by this one: there is no plan yet that could be added.
    if (mine === turn) planned = { id: project.id, file, show };
    return { show: readable(show), key, ...(what.part && file && { part: true }), ...(stays.length > 1 && { stays: stays.map((one) => ({ ...one, says: seen(one.title), ...(one.with && { with: one.with.map(seen) }) })) }), ...(short.length && { short }), ...without(held) };
  };

  /** What stood below a picture when its panel was last on the screen, by the address of its preview. That one is new
   *  each time a project is opened, as the panel is. */
  const last = new Map();
  /** Whose panel each address was: the id of the project, and the graphic. */
  const panels = new Map();
  /** What was typed there before the project was closed, for a panel that was not on the screen since. */
  const beforeClosed = (name) => {
    const fields = Object.entries(bench.typedIn?.(name)?.fields ?? {});
    if (!fields.length) return {};
    const was = Object.fromEntries(fields.map(([field, one]) => [field, one.was]));
    return { data: Object.fromEntries(fields.map(([field, { value }]) => [field, value])), was, files: was };
  };
  /** The values below a picture that a person typed or pressed there: others than the ones that its panel started from.
   *  `shown` has nothing to say about a graphic whose panel is not on the screen. */
  const typedIn = async (project, { name, origin }) => {
    // While its panel loads again it does not say yet what it started from.
    // A panel that loads again just then may never answer.
    let end;
    const now = await Promise.race([shown(name), new Promise((resolve) => { end = setTimeout(resolve, 3000, null); })]).finally(() => clearTimeout(end));
    const { data = {}, typed = {}, was, files } = (now?.was ? now : last.get(`${project.id} ${origin}`)) ?? beforeClosed(name);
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

  /** What would go to the person's own graphics. Studio is asked only whose they are: the summary is made here, from the
   *  copy that would go. What went before stays out of it, until the person wants it again.
   *  @param {{ repeat?: 'add' }} asked */
  const planLibrary = async (asked, mine, project, { stop, marks, held, going, short, what }) => {
    if (stop) return stop;
    const told = await studio.plan(what);
    if (!told.library) return told;
    const graphics = inLibrary(project, told.library.account, told.library.graphics);
    const again = asked.repeat === 'add';
    const some = graphics.filter(({ state }) => again || state !== 'there').map(({ name }) => name);
    if (mine === turn) planned = { id: project.id, project, upright: false, marks, file: null, cues: [], more: { graphics: some, again: again && graphics.some(({ state }) => state === 'there') } };
    const typed = Object.keys(await typedOf(project, going.filter(({ name }) => some.includes(name))));
    return { ...told, id: some.length ? told.id : null, library: graphics.map(({ name, title, state, at, before: was }) => ({ name, title: seen(title), state, ...(at && { at }), ...(was && { before: seen(was) }), goes: some.includes(name) })), typed, ...(short.length && { short }), ...without(held) };
  };

  /** What stands between the person's choice and what Studio would do with it, or null. */
  const unlike = async (project, upright, { kind, id, called }, { plan: found, error, reason }) => {
    if (found) {
      const { production } = found;
      const other = production.isNew ? null : otherShape(project, upright, production);
      if (other) return holds(production.name, upright);
      if (kind !== 'new') return production.isNew ? { ...nothing, error: NOT_FOUND } : null;
      if (production.isNew || !production.id) return null;
      offer(production);
      return { ...nothing, there: { id: production.id, name: seen(production.name), ...(production.team && { team: true }), ...(production.published && { published: true }) } };
    }
    if (reason !== 'refused' || !error) return null;
    // Without a plan the list says why: nobody has to read an id.
    const { rundowns, more } = await studio.rundowns();
    if (kind !== 'there') {
      const same = (rundowns ?? []).filter(({ name }) => sameName(name, called));
      if (same.length < 2 && !/\bproductions are named\b/.test(error)) return null;
      same.forEach(offer);
      return { ...nothing, several: { name: seen(called), rundowns: same.map((one) => listed(one, project, upright)) } };
    }
    if (rundowns && !more && !rundowns.some((one) => one.id === id)) return { ...nothing, error: NOT_FOUND };
    return { ...nothing, error: plainly(error, { what: { production: id }, called: seen(called) }) };
  };
  /** A rundown in the list of the window. One that has the other shape cannot be chosen. */
  const listed = ({ id, name, team, updatedAt, published }, project, upright) => ({ id, name: seen(name), ...(team && { team: seen(team) }), ...(updatedAt && { updatedAt }), published, ...(otherShape(project, upright, { id, name }) && { taken: true }) });

  const plan = async (asked, second = false) => {
    const mine = turn += 1;
    const { stop, project, upright, file, marks, held, going, short, what, target, library } = await prepare(asked);
    if (library) return planLibrary(asked, mine, project, library);
    if (stop) return stop;
    const typed = await typedOf(project, going);
    const told = await studio.plan({ ...what, ...(Object.keys(typed).length && { typed }) });
    if (told.refused && !second) {
      await bench.keepChecks(told.refused.map((graphic) => ({ graphic, ok: false })), marks);
      return { ...await plan(asked, true), changed: told.error };
    }
    const stands = await unlike(project, upright, target, told);
    if (stands) return stands;
    if (mine === turn) planned = { id: project.id, project, upright, marks, file, show: told.show, cues: told.plan?.cues ?? [], going, typed };
    // A graphic that is there keeps its cues, and with several nobody can tell which one is meant.
    const stay = Object.keys(typed).filter((title) => !isOnly(file, title) || told.plan?.graphics.some((one) => one.name === title.trim() && one.action !== 'add'));
    // In a new production a shared value stands over the one of the cue.
    const shared = (title) => Object.keys(Object.entries(file?.bindings ?? {}).find(([one]) => one.trim() === title.trim())?.[1] ?? {});
    const follow = told.plan?.production.isNew ? Object.keys(typed).filter((title) => shared(title).some((field) => field in typed[title])) : [];
    // Whether the answer is about a new production, and just the one that the person read about before the press. The
    // copy was made after the press, so the files are looked at again. `add` compares them with the copy.
    const says = asked.seen && told.id && told.plan.production.isNew ? beforehand(file, what) : null;
    const asSeen = Boolean(says) && asked.seen === await keyOf(project, what, { held, short }, says, typed) && (told.show ? isDeepStrictEqual(told.show, says) : samePlan(says.rows, told.plan.cues));
    const had = told.plan?.production.id && rundownsOf(project).find(({ id }) => id === told.plan.production.id);
    const renamed = had ? renamedSince(had.graphics, going) : [];
    const known = file ? project[REMEMBERED.still] ?? [] : [];
    const now = known.length ? Object.fromEntries(await Promise.all(going.map(async ({ name, title }) => [title, await bench.valuesOf(name).catch(() => null)]))) : {};
    const still = stillOld(file, known, now).map(({ label, text }) => ({ label: seen(label), text: seen(text) }));
    return {
      ...told, ...(told.plan && { plan: readable(told.plan), lost: readable(told.lost), ...(told.meant && { meant: readable(told.meant) }) }), typed: stay, ...(short.length && { short }), ...(follow.length && { follow }), ...(says && { asSeen }),
      ...(told.show && { show: readable(told.show), ...(told.error && { error: seen(told.error) }) }),
      ...without(held),
      ...(renamed.length && { renamed }),
      ...(still.length && { still }),
      ...(told.repair && { repair: `NoaCG Playout cannot use the running order. ${told.repair} Repair it.` }),
    };
  };
  const saved = new Map();
  /** Keeps where a file went. @returns {string} its name */
  const written = (file) => { saved.set(path.basename(file), file); return path.basename(file); };
  const write = async (name, graphics, args) => {
    const file = await where(name);
    if (!file) return false;
    // On a copy: the command also renews files of a package, and that would be a change without an undo.
    const result = await studio.onCopy(bench.project.folder, graphics, async (folders, beside) => command(await args(file, folders, beside)));
    if (!result.ok) throw new Error(`It could not be written. ${wentWrong(result)}`);
    return written(file);
  };
  /** Those of the chosen graphics that go into a file. The names come from the window. */
  const goInto = (names, upright) => {
    const own = ours(bench.graphics).filter((one) => names.includes(one.name) && (upright === undefined || isUpright(one) === upright));
    if (!own.length) throw new Error('Choose a graphic first.');
    return own;
  };
  /** What the file is called. A part has another name than the whole, so that it does not take the whole one's place. */
  const calledFor = (own, upright) => {
    const { name } = bench.project;
    if (!isPart(own.map((one) => one.name), upright)) return name;
    return own.length > 1 ? `${name} (${own.length} graphics)` : `${name} (${folderName(own[0].title)})`;
  };
  /** Names a fault in these files. */
  const faultKey = async (folders) => createHash('sha256').update(JSON.stringify(await Promise.all(folders.map((folder) => sourcesOf(folder, ['.']))))).digest('hex');
  /** Those with a fault, for the person to choose what becomes of them.
   *  @param {object[]} faulty of `bench.graphics` @param {number} others how many go without them @param {string} [key] with it they can go all the same */
  const heldFile = (faulty, others, key) => ({ held: {
    list: faulty.map(({ name, title }) => ({ name, title: seen(title) })), others, ...(key && { key }),
    repair: `The check found something in ${new Intl.ListFormat('en').format(faulty.map(({ title }) => `“${title}”`))}. Repair it.`,
  } });
  /** Graphics as one ZIP for a CasparCG server or for programs that play OGraf.
   *  @param {'casparcg' | 'ograf'} place @param {string[]} names @param {string} [anyway] the `key` of the faults that the person read
   *  @returns {Promise<string | false | { stopped: true } | { held: object } | { saved: string, live: string[] }>} `live`: the titles that an editing program cannot play */
  const zipped = async (place, names, anyway) => {
    if (making) throw new Error('Another file is being made. Wait for it, or stop it.');
    const { project } = bench;
    const own = goInto(names);
    const [state, marks] = await Promise.all([bench.view(), bench.marks()]);
    const known = own.filter(({ name }) => state.checks?.[name] === 'fault');
    if (known.length && !anyway) return heldFile(known, own.length - known.length, await faultKey(known.map(({ name }) => folderOf(name))));
    // Not by their titles: versions share one.
    const typed = await Promise.all(own.map((one) => typedIn(project, one)));
    const file = await where(own.length > 1 ? `${calledFor(own)} for ${place === 'ograf' ? 'OGraf' : 'CasparCG'}.zip` : `${path.basename(folderOf(own[0].name))}.zip`);
    if (!file || making || bench.project !== project) return false;
    const mine = { project: project.id, place, done: 0, all: own.length, stop: new AbortController() };
    making = mine;
    onChange();
    try {
      let key;
      const made = await studio.onCopy(project.folder, own.map(({ name }) => name), (folders) => zip(folders, {
        ograf: place === 'ograf', typed: own.map(({ name }, at) => ({ entry: bench.graphic(name).entry, values: typed[at] })), signal: mine.stop.signal, progress: (done) => { mine.done = done; onChange(); },
        // Only with the very faults that the person read about.
        anyway: async (faults) => { key = await faultKey(faults.map((at) => folders[at])); return key === anyway; },
      }));
      if (made.stopped) return { stopped: true };
      if (!made.bytes) {
        const faulty = made.faults.map((at) => own[at]);
        if (bench.project === project) await bench.keepChecks(faulty.map(({ name }) => ({ graphic: name, ok: false })), marks);
        const lost = made.unreadable.map((at) => own[at]);
        if (!lost.length) return heldFile(faulty, own.length - faulty.length, key);
        const { held } = heldFile(faulty, own.length - faulty.length);
        return { held: { ...held, unreadable: lost.map(({ title }) => seen(title)) } };
      }
      await replaceWhole(file, (name) => fs.writeFile(name, made.bytes));
      const [live, unsaid] = [made.live ?? [], made.own ?? []].map((all) => all.map((at) => seen(own[at].title)));
      return live.length || unsaid.length ? { saved: written(file), ...(live.length && { live }), ...(unsaid.length && { unsaid }) } : written(file);
    } finally { making = null; onChange(); }
  };
  /** The layers of the graphics for a package, the same as in a new rundown. */
  const layered = async (folders, own) => { const layers = await layersFor(folders, own.map(({ name }) => name), own.map(({ title }) => title), await readRundown(bench.project.folder).catch(() => null)); return layers ? ['--layer', layers.join(',')] : []; };
  /** The running order of these graphics for a package, with what was `typed` before the place was asked. A package takes only graphics:
   *  a clip or a device has no place in its rundown, and one that is not made yet neither.
   *  @param {boolean} [whole] with the folders and the pins. The file for SPX has no place for them */
  const cuesOf = async (own, typed, beside, whole = false) => {
    const arranged = await readRundown(bench.project.folder).catch((error) => { if (whole) return null; throw error; });
    const made = own.map(({ title }) => title.trim());
    const all = bench.graphics.map(({ title }) => title);
    // Folders and pins of one with a fault can mean anything. The backup is for what there is, so its graphics go all the same.
    if (whole && arranged && fault(arranged, [...all, ...nameless(arranged, all)])) return [];
    const { folders, pins } = whole && arranged ? partFor(arranged, { titles: made, all: [...all, ...nameless(arranged, all)] }).rundown : {};
    const rundown = withTyped(arranged && { cues: arranged.cues.filter(({ graphic }) => made.includes(String(graphic ?? '').trim())) }, made, typed);
    const cues = rundown?.cues.length ? rundown.cues : folders || pins ? made.map((title) => ({ graphic: title, label: title })) : [];
    if (!cues.length) return [];
    const file = path.join(beside, RUNDOWN);
    await fs.writeFile(file, JSON.stringify(whole ? { cues, ...(folders && { folders }), ...(pins && { pins }) } : cues));
    return ['--rundown', file];
  };
  /** The names of the graphics in the backup file, where each one is needed once: versions have one together. The first keeps it. */
  const namesInFile = async (own) => {
    // A name stands for the cue of its graphic too, so it is none that a cue has.
    const rundown = await readRundown(bench.project.folder).catch(() => null);
    const taken = new Set([...own.map(({ title }) => title.trim()), ...labelsOf(rundown)]);
    const had = new Set();
    return own.map(({ title }) => {
      const name = title.trim();
      if (!had.has(name)) { had.add(name); return name; }
      for (let n = 2; ; n += 1) if (!taken.has(`${name} ${n}`)) { taken.add(`${name} ${n}`); return `${name} ${n}`; }
    });
  };
  /** Where an adding goes on or waits for its answer, or null. It can be found again only with the sign-in that sent it. */
  const waitsIn = async () => {
    // One that the person took off the list, or whose folder is gone, would keep the account for good. When it comes back
    // and another account is signed in, that is said, and the person can still look.
    const all = (await bench.projects.list()).filter(({ missing: gone }) => !gone);
    const one = all.find(({ id }) => adding.has(id)) ?? all.find(pendingOf);
    return one ? seen(one.name) : null;
  };
  const mayChange = async () => {
    const waits = await waitsIn();
    if (waits !== null) throw new Error(`NoaCG has not confirmed an adding from “${waits}” yet. Open that project and press “Export” first.`);
  };
  /** The sign-in that waits in the browser. An adding gives it up, since it would take the account away in the middle, and so does a sign-out. */
  let login = null;
  const giveUp = async () => {
    login?.stop.abort();
    await login?.done.catch(() => {});
  };
  /** Nothing that was looked at with one account goes on with another. */
  const another = (mark) => { if (mark !== whose) { whose = mark; onChange(); } };

  return {
    /** Before the window closes. */
    end: () => { drawing?.stop.abort(); making?.stop.abort(); },
    /** What the page has to know besides the view of the workbench. */
    also: () => ({ studio: able, unsettled: Boolean(bench.project && pendingOf(bench.project)), spx, drawing: drawing && { project: drawing.project, graphic: drawing.graphic, title: drawing.title, frames: drawing.frames }, making: making && { project: making.project, place: making.place, done: making.done, all: making.all }, inStudio: inStudio(bench.project, false, whose), uprightInStudio: inStudio(bench.project, true, whose) }),
    actions: {
      /** Who is signed in. The address goes to the panel of “Export” and nowhere else. `waits`: the project whose
       *  adding has no answer yet, so the account stays until it has one. */
      account: async () => {
        const { mark = null, ...told } = await studio.account();
        another(mark);
        return { ...told, ...(told.signedIn && { waits: await waitsIn() }) };
      },
      /** What stands below the picture of a graphic now, told by its panel: see `nowShown` for `told`.
       *  @param {string} origin the address of the panel. One of a project that was closed since is not known any more */
      values: (origin, told) => {
        const one = bench.graphics.find((graphic) => graphic.origin === origin);
        if (one) { last.set(`${bench.project.id} ${origin}`, Object(told)); panels.set(origin, [bench.project.id, one.name]); }
        // The last words can come when their project was left already.
        const [id, name] = panels.get(origin) ?? [];
        // One that was removed since, as a version that was not chosen, has no words.
        const gone = bench.project?.id === id && !bench.graphics.some((graphic) => graphic.name === name);
        if (!id || gone || !told?.byHand) return;
        const typed = Object.fromEntries(Object.entries(told.byHand).map(([field, { value, was }]) => [field, { value: typeof value === 'string' ? unstarted(value) : value, was }]));
        bench.keepTyped(id, name, (id === bench.project?.id && bench.typedBy?.(name, told, typed)) || typed);
      },
      /** @param {boolean} [change] to another account. The one of now stays until the new one is there */
      signinstudio: async (change) => {
        login?.stop.abort();
        const mine = { stop: new AbortController() };
        login = mine;
        const work = async () => {
          if (change === true) await mayChange();
          offered.clear();
          return studio.signIn((address) => { page = address; }, mine.stop.signal);
        };
        mine.done = work().finally(() => { if (login === mine) { page = null; login = null; } });
        return mine.done;
      },
      /** Takes back Creator's own sign-in. */
      signoutstudio: async () => {
        await mayChange();
        await giveUp();
        const told = await studio.signOut();
        if (told.ok) { offered.clear(); planned = null; another(null); }
        return told;
      },
      /** The page of the sign-in once more, for a browser that did not open or was closed. */
      signinpage: () => (page ? openPage(page) : undefined),
      /** Where the graphics of this shape went last, and an adding whose answer is not known. From this computer alone. */
      wentlast: (upright) => {
        const now = () => {
          const last = lastFor(bench.project, upright === true, whose);
          const sending = pendingOf(bench.project);
          return { last: last && { id: last.id, name: last.name, seen: seen(last.name) }, ...(sending && open(sending)) };
        };
        // One that is still under way is not lost.
        const goes = adding.get(bench.project?.id);
        return goes ? goes.done.catch(() => {}).then(now) : now();
      },
      /** The rundowns that the person can choose from. */
      rundowns: async (upright) => {
        const { project } = bench;
        const { rundowns, ...told } = await studio.rundowns();
        if (!rundowns) return told;
        rundowns.forEach(offer);
        return { ...told, rundowns: rundowns.map((one) => listed(one, project, upright === true)) };
      },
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
      /** Says of one graphic whether it stays up until somebody takes it off. */
      stays: async (title, on) => {
        const { id, file, show } = planned ?? {};
        if (!show || id !== bench.project?.id || !isDeepStrictEqual(await readRundown(bench.project.folder), file)) return;
        const all = await aboutOf(bench.project, ours(bench.graphics));
        if (!all.some((one) => one.title === title)) return;
        await bench.step('Which graphics stay up', async ({ project }) => {
          await writeRundown(project.folder, stayingNow(file, all, title, on === true));
          return [];
        });
      },
      /** @param {{ graphics: string[], where: { kind: 'new' | 'there' | 'old' | 'library', id?: string, name?: string }, repeat?: 'update' | 'add', without?: string, here?: boolean, seen?: string }} asked
       *   `where`: a new rundown by its name, one that is there by its id, the last one of an old project by its name, or
       *   only the person's own graphics.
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
        const { id, project, upright, marks, more, going = [], typed = {} } = planned ?? {};
        if (!project || id !== bench.project?.id) throw new Error('Look at what will be added first.');
        await giveUp();
        // It takes a while, and another project can be open by the end.
        return once(id, String(which), async () => {
          // What goes along is what was typed when the person looked.
          if (!isDeepStrictEqual(await typedOf(bench.project, going), typed)) return { ok: false, again: true, error: CHANGED };
          const kept = keeper(id);
          return ended(id, project, upright, await studio.add(String(which), kept.keep, { ...more, ended: endedOf(project).map((one) => one.id) }), kept, marks);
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
          await waits(project.id, null);
          await studio.forget(sending);
          return { ok: false, none: true };
        });
      },
      /** Where to look for it. */
      lookinstudio: () => openPage(pendingOf(bench.project)?.url ?? HOME),
      /** The rundown where the graphics of this shape went last, with the panel open that has “Publish”, the link for OBS
       *  and its steps (src/app/router.ts). */
      openstudio: (upright) => { const at = pageOf(bench.project, upright === true, whose); return at ? openPage(at.replace(/#\/production\/[^/?#]+$/, '$&/obs')) : undefined; },
      /** Graphics as a file for a CasparCG server, or for programs that play OGraf. See `zipped`. */
      zip: (place, names, anyway) => zipped(place === 'ograf' ? 'ograf' : 'casparcg', [names].flat().map(String), anyway),
      stopzip: () => making?.stop.abort(),
      /** Graphics of one shape for SPX, with the cues in their order as an SPX rundown. */
      spx: async (upright, names) => {
        const own = goInto(names, upright === true);
        const { checks = {} } = await bench.view();
        const faulty = own.filter(({ name }) => checks[name] === 'fault');
        if (faulty.length) return heldFile(faulty, own.length - faulty.length);
        const [two] = twice().filter((title) => own.some((one) => one.title.trim() === title));
        if (two !== undefined) throw new Error(`Two graphics are called ${list([two])}, so SPX could not tell them apart. Rename one of them.`);
        const name = calledFor(own, upright === true);
        const typed = await typedOf(bench.project, own);
        return write(`${name} for SPX.zip`, own.map((one) => one.name), async (file, folders, beside) => ['pack', ...folders, '--name', name, ...await layered(folders, own), ...await cuesOf(own, typed, beside), '--for', 'spx', '--out', file]);
      },
      /** One graphic as it stands on the picture, in its full size and with nothing around it. */
      still: async (graphic) => {
        const { data = {}, cue, presses = [] } = await shown(String(graphic)) ?? {};
        const { title } = bench.graphics.find(({ name }) => name === String(graphic)) ?? {};
        return write(`${folderName(title ?? path.basename(folderOf(graphic)))}.png`, [String(graphic)], (file, [folder]) => ['screenshot', folder, '--state', 'onair', '--background', 'transparent',
          ...Object.entries({ ...data, ...cue }).flatMap(([field, value]) => ['--data', `${field}=${value}`]), ...presses.flatMap((press) => ['--event', press]), '--out', file]);
      },
      /** What a stinger of this graphic can be made for, or null: not every graphic hides a cut. */
      stings: async (graphic) => {
        const made = stings && !about(graphic)?.elsewhere && await transitionIn(folderOf(graphic));
        if (!made) return null;
        const folder = folderOf(graphic);
        if (heard.get(folder)?.own !== false) {
          const file = await soundIn(folder);
          // Unless the person chose while the folder was read.
          if (heard.get(folder)?.own !== false) heard.set(folder, { file, own: true });
        }
        const last = bench.project.stinger;
        const programs = Object.entries(PROGRAMS).map(([id, name]) => ({ id, name, rates: ratesFor(id, about(graphic)) }));
        const { rates } = programs.find(({ id }) => id === last?.program) ?? programs[0];
        return { programs, program: last?.program ?? programs[0].id, rate: rates.includes(last?.rate) ? last.rate : made.rate, sound: soundOf(graphic) && path.basename(soundOf(graphic)) };
      },
      /** @param {boolean} wanted false takes the sound away again
       *  @returns {Promise<string | null>} its name */
      stingersound: async (graphic, wanted) => {
        const folder = folderOf(graphic);
        const file = wanted ? await sound() : null;
        // The person closed the list of files: nothing is chosen.
        if (wanted && !file) return soundOf(graphic) && path.basename(soundOf(graphic));
        // Also without one: what the person took away is not offered again.
        heard.set(folder, { file, own: false });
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
        const mine = { project: id, graphic: String(graphic), title, frames: 0, stop: new AbortController() };
        drawing = mine;
        onChange();
        try {
          // Also when nothing comes of it: the list asks for these when it opens again.
          await bench.rememberFor(id, { stinger: { program, rate } });
          const { data: boxes, cue } = await shown(mine.graphic) ?? {};
          const now = { ...boxes, ...cue };
          // The panel also remembers fields that the graphic has no more.
          const data = own && Object.fromEntries(Object.entries(now).filter(([field]) => field in own));
          const made = await studio.onCopy(folder, [mine.graphic], ([copied], beside) => draw(
            { folder: copied, beside, file, size: { width, height }, program, rate, sound: heardNow, ...(data && { data }) },
            { signal: mine.stop.signal, onFrames: (frames) => { mine.frames = frames; onChange(); } },
          ));
          if (made.stopped) return null;
          if (!made.ok) return made;
          return { saved: written(file), setup: made.setup, notes: made.notes };
        } finally { drawing = null; onChange(); }
      },
      stopstinger: () => drawing?.stop.abort(),
      copy: (text) => copy(String(text)),
      /** What a file for SPX or the backup file leaves behind.
       *  @param {boolean | null} upright the shape that goes to SPX, or null for the backup, which takes both
       *  @param {string[]} names the chosen graphics */
      behind: async (upright, names) => {
        const own = ours(bench.graphics).filter((one) => names.includes(one.name) && (upright === null || isUpright(one) === upright));
        const part = isPart(names, upright ?? undefined);
        // In one with a fault it can be unknown what belongs to what. "Add to Playout" says the fault.
        try {
          const { project } = bench;
          const file = await readRundown(project.folder);
          if (!file) return [];
          // With several cues nobody can tell which one is meant.
          const typed = Object.keys(await typedOf(project, own)).filter((title) => !isOnly(file, title));
          return [...typed.map((title) => `what you typed in the fields of “${seen(title)}” (it has several cues)`), ...behind(file, { titles: own.map(({ title }) => title), all: bench.graphics.map(({ title }) => title), part, spx: upright !== null, elsewhere: bench.graphics.filter((one) => one.elsewhere && !ours(bench.graphics).some(({ title }) => title.trim() === one.title.trim())).map(({ title }) => title) })];
        } catch { return []; }
      },
      /** What the person has to know before a backup: it is written whatever there is.
       *  @returns {Promise<{ faulty: string[], numbered: string[], broken: boolean }>} `broken`: the cues stay behind, since their order has a fault */
      aboutbackup: async (names) => {
        const own = goInto(names);
        const { checks = {} } = await bench.view();
        const all = bench.graphics.map(({ title }) => title);
        const broken = await readRundown(bench.project.folder).then((file) => Boolean(file && fault(file, [...all, ...nameless(file, all)])), () => true);
        return { faulty: own.filter(({ name }) => checks[name] === 'fault').map(({ title }) => seen(title)), numbered: (await namesInFile(own)).filter((name, i) => name !== own[i].title.trim()).map(seen), broken };
      },
      /** Graphics in one file to keep, or for NoaCG Studio, with their cues, folders and pins. */
      pack: async (names) => {
        const own = goInto(names);
        const name = calledFor(own);
        const called = await namesInFile(own);
        const typed = await typedOf(bench.project, own);
        return write(`${name}${isPart(own.map((one) => one.name)) ? '' : ' backup'}.json`, own.map((one) => one.name), async (file, folders, beside) => {
          const layers = await layered(folders, own);
          for (const [i, one] of own.entries()) if (called[i] !== one.title.trim()) await setName(folders[i], bench.graphic(one.name).entry, called[i]);
          return ['pack', ...folders, '--name', name, ...layers, ...await cuesOf(own, typed, beside, true), '--out', file];
        });
      },
      /** How one that was made elsewhere differs from the way it came. */
      changes: async (graphic) => { const { same, changed, added, removed } = await bench.goesOut(String(graphic), false); return { same, changed, added, removed }; },
      /** Such a one as a file of the kind it came as. */
      asitcame: async (graphic) => {
        const { file: name, bytes } = await bench.goesOut(String(graphic));
        const file = await where(name);
        if (!file) return false;
        await replaceWhole(file, (name) => fs.writeFile(name, bytes));
        return written(file);
      },
      /** Shows a file that was written since the start where it lies. The page knows only its name. */
      showsaved: (name) => { if (saved.has(String(name))) reveal(saved.get(String(name))); },
    },
  };
}
