// What the running order of a show means (docs/work-specs/creator-whole-show/spec.md). The file is
// rundown.json in the project, in the format of `noacg save --rundown`. The strip, the chat and "Add to
// Studio" all ask here and hold no rule about rows of their own, so they cannot say different things.
//
// Without the clock and without the window. Only `readRundown`, `writeRundown` and `follow` touch the file.
// A row is known by its place in the project's file, counted from 0, also where fewer rows are shown or
// folders gather them.
import fs from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { writeWhole } from './history.mjs';
import { deliveredDuration, deliveredProduction, DURATION_RULE, handoverRows, midiDataNames, readDeliveredData, readDeliveredSheets, readDevices, readHandover, readShowRow, resolveBindings, resolveHandover, SHOW_ROW_KINDS, STUDIO_KEYS } from './shared/studio.mjs';

/** In the project's folder, so that the agent can read and change it, and undo covers it. The format is
 *  the one of `noacg save --rundown`: { cues, folders?, pins?, data?, bindings?, sheets?, devices? }. Creator's
 *  own is `stays`, by the title of a graphic: see `STAYS`. It decides the layers, and the command never gets it. */
export const RUNDOWN = 'rundown.json';

/** What Creator remembers with a project, outside undo, by the names in the workbench's `rememberFor`. */
export const REMEMBERED = {
  /** Folders of starting templates that no agent looked at and no person changed. */
  bare: 'bare',
  /** Those that a change by hand made the person's, by the time of its step: Undo takes that back. */
  byHand: 'byHand',
  /** The adding whose answer is not known yet. */
  pending: 'pending',
  /** The production that took the equipment cues: { id, name }. */
  equipment: 'equipment',
  /** What each production got, by its id: see `sentWith`. */
  sent: 'sent',
  /** The operations of the command whose end is known, for as long as it knows them itself. */
  ended: 'ended',
  /** Texts that were replaced in a graphic while one of its several cues kept them: see `stillOld`. */
  still: 'still',
  /** What undo puts back into the boxes below the pictures, by the time of its step. */
  boxes: 'boxes',
  /** What undo puts back below whole graphics, in the same way: the words by their folders, or null for none. */
  words: 'words',
  /** What a person typed below the pictures, by the folder of the graphic. */
  typed: 'typed',
  /** The folder of the graphic that the person looked at last. */
  shown: 'shown',
};

const text = (value) => (typeof value === 'string' ? value.trim() : '');
const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const titleOf = (row) => text(row?.graphic);
/** The kind of a row that is no graphic's, or undefined. */
export const kindOf = (row) => (isRecord(row) ? SHOW_ROW_KINDS.find((kind) => row[kind] !== undefined) : undefined);
const labelOf = (row) => text(row?.label) || titleOf(row);
/** The names of the rows. */
export const labelsOf = (rundown) => (rundown?.cues ?? []).map(labelOf);
const unique = (list) => [...new Set(list)];
const list = (names) => new Intl.ListFormat('en').format(names.map((name) => `“${name}”`));
/** Without the keys that hold nothing. */
const filled = (object) => Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined && !(Array.isArray(value) && !value.length) && !(isRecord(value) && !Object.keys(value).length)));

// ── The file ───────────────────────────────────────────────────────────────────────────────────

/** A cue that only shows a graphic has the graphic's name when nobody gave it another. */
const named = (row) => (isRecord(row) && titleOf(row) && !kindOf(row) && (row.label === undefined || row.label === '') ? { ...row, label: titleOf(row) } : row);

/** @returns {Promise<object | null>} what the person or the agent arranged; null when nobody has */
export async function readRundown(project) {
  const text = await fs.readFile(path.join(project, RUNDOWN), 'utf8').catch((error) => (error.code === 'ENOENT' ? null : Promise.reject(error)));
  if (text === null) return null;
  try {
    const read = JSON.parse(text);
    const rundown = Array.isArray(read) ? { cues: read } : read;
    if (Array.isArray(rundown?.cues)) return { ...rundown, cues: rundown.cues.map(named) };
  } catch { /* said below */ }
  throw new Error(`${RUNDOWN} in the project's folder cannot be read. Ask the agent to repair it, or delete it to start from the graphics.`);
}

/** Call it inside `history.turn()`, so that it can be undone. */
export const writeRundown = (project, rundown) => writeWhole(path.join(project, RUNDOWN), `${JSON.stringify(rundown, null, 2)}\n`);

/** The rundown after a graphic got another name. A cue that had the graphic's name gets the new one too,
 *  unless another cue has it. */
export function renamed(rundown, from, to) {
  const same = (label) => label === from && !rundown.cues.some((cue) => cue.label === to || (cue.label === from && cue.graphic !== from));
  const said = (label) => (same(label) ? to : label);
  return {
    ...rundown,
    cues: rundown.cues.map((cue) => (cue.graphic === from ? { ...cue, graphic: to, ...(cue.label && { label: said(cue.label) }) } : cue)),
    ...(rundown.folders && { folders: rundown.folders.map((one) => ({ ...one, ...(one.cues && { cues: one.cues.map(said) }) })) }),
    ...(rundown.pins && { pins: rundown.pins.map((pin) => ({ ...pin, ...(pin.cue && { cue: said(pin.cue) }) })) }),
    ...(rundown.bindings && { bindings: Object.fromEntries(Object.entries(rundown.bindings).map(([title, one]) => [title === from ? to : title, one])) }),
    ...(isRecord(rundown.stays) && { stays: Object.fromEntries(Object.entries(rundown.stays).map(([title, one]) => [title === from ? to : title, one])) }),
  };
}

/** The rundown after a graphic was duplicated. The copy gets one cue, with what the first one of the original says, right
 *  after the original's and in the same folder, and it follows the same live values. A folder that goes up with one Take
 *  stays as it is, and the cue comes after it: the copy would go up on top of the original.
 *  @param {true | false | 'behind'} [stays] what `stays` says of the copy */
export function duplicated(rundown, from, to, stays) {
  const at = rundown.cues.findLastIndex((cue) => titleOf(cue) === text(from));
  const bound = Object.entries(rundown.bindings ?? {}).find(([title]) => text(title) === text(from))?.[1];
  const next = { ...rundown, ...(bound && { bindings: { ...rundown.bindings, [to]: bound } }), ...(stays !== undefined && { stays: { ...rundown.stays, [to]: stays } }) };
  if (at < 0) return next;
  const last = labelOf(rundown.cues[at]);
  const first = rundown.cues.find((cue) => titleOf(cue) === text(from));
  const whole = readHandover(rundown).folders?.find(({ mode, cues }) => mode === 'together' && cues.includes(last));
  const after = whole ? rundown.cues.findLastIndex((cue) => whole.cues.includes(labelOf(cue))) : at;
  return {
    ...next,
    cues: rundown.cues.toSpliced(after + 1, 0, { ...first, graphic: to, label: to }),
    ...(rundown.folders && !whole && { folders: rundown.folders.map((one) => (one.cues?.includes(last) ? { ...one, cues: one.cues.toSpliced(one.cues.indexOf(last) + 1, 0, to) } : one)) }),
  };
}

/** The rundown after a version of a graphic took the place of the original, and with it the original's cues.
 *  Cues that say nothing but the name are there for each version, and one of them is enough. */
export function replaced(rundown, original, kept) {
  if (original === kept) return rundown;
  const next = cuesReplaced(rundown, original, kept);
  if (!isRecord(rundown.stays)) return next;
  // Whether it stays up belongs to the place, so what is said of the original counts.
  const said = [original, kept].find((title) => Object.hasOwn(rundown.stays, title));
  return { ...next, stays: { ...without(rundown.stays, [original, kept]), ...(said !== undefined && { [kept]: rundown.stays[said] }) } };
}
function cuesReplaced(rundown, original, kept) {
  const of = (title) => rundown.cues.filter((cue) => cue.graphic === title);
  const plain = (title) => of(title).every((cue) => cue.label === title && Object.keys(cue).length === 2);
  if (!of(original).length) return rundown;
  if (plain(kept)) return renamed(besides(rundown, [kept]), original, kept);
  return plain(original) ? besides(rundown, [original]) : renamed(rundown, original, kept);
}

const without = (map, titles) => Object.fromEntries(Object.entries(map).filter(([title]) => !titles.includes(title)));

const cuesFor = (rundown, title) => (rundown?.cues ?? []).filter((row) => titleOf(row) === text(title));
/** A value of a cue that is no text for a reader: a color, a file or an address. */
const isPlainText = (value) => !/^(#[\da-f]{3,8}|data:\S*|https?:\S*|\S+\.(png|jpe?g|svg|gif|webp|avif|mp4|webm|woff2?))$/i.test(value);
/** The cues of a graphic for the screen, when it has several. The words of an only one stand below the picture.
 *  @returns {{ label: string, says: string }[]} */
export function cuesOf(rundown, title) {
  const own = cuesFor(rundown, title);
  return own.length < 2 ? [] : own.map((row) => ({
    label: seen(labelOf(row)),
    says: seen(Object.values(isRecord(row.values) ? row.values : {}).filter((value) => ['string', 'number'].includes(typeof value)).map((value) => String(value).replace(/\s+/g, ' ').trim()).filter((value) => value && isPlainText(value)).join(' · ').slice(0, 300)),
  }));
}

/** What the picture gets for one cue: the values in the graphic's files with those of the cue over them, and over both
 *  the shared ones, as in a new production.
 *  @param {number} at its place among the cues of this graphic
 *  @param {Record<string, unknown>} own the values in the files of the graphic
 *  @returns {Record<string, unknown> | null} null when there is no such cue */
export function valuesOfCue(rundown, title, at, own) {
  const row = cuesFor(rundown, title)[at];
  if (!row) return null;
  const paths = Object.entries(isRecord(rundown.bindings) ? rundown.bindings : {}).find(([one]) => one.trim() === text(title))?.[1];
  const { shared = {} } = resolveBindings(rundown.data, { shared: isRecord(paths) ? paths : {} });
  const said = [...Object.entries(isRecord(row.values) ? row.values : {}), ...Object.entries(shared)].filter(([field, value]) => Object.hasOwn(own, field) && ['string', 'number', 'boolean'].includes(typeof value));
  return { ...own, ...Object.fromEntries(said.map(([field, value]) => [field, String(value)])) };
}

/** Whether a graphic has no more than one cue, so that it is known which one is meant. */
export const isOnly = (rundown, title) => cuesFor(rundown, title).length < 2;

/** The rundown with the values that a person typed below a picture, in the cue of that graphic. With several
 *  cues nobody can tell which one is meant, so they stay as they are. A graphic without a cue gets the one that
 *  Studio would make, at the end.
 *  @param {string[]} titles the graphics that go, in their order
 *  @param {Record<string, Record<string, string>>} [typed] by the title of the graphic, then by field */
export function withTyped(rundown, titles, typed = {}) {
  if (!Object.keys(typed).length) return rundown;
  const own = titles.filter((title) => !cuesFor(rundown, title).length).map((title) => ({ graphic: text(title), label: text(title) }));
  const values = new Map(Object.entries(typed).filter(([title]) => isOnly(rundown, title)).map(([title, all]) => [text(title), all]));
  return { ...rundown, cues: [...rundown?.cues ?? [], ...own].map((row) => (values.has(titleOf(row)) ? { ...row, values: { ...row.values, ...values.get(titleOf(row)) } } : row)) };
}

/** The other way, for a graphic that comes with a running order: what its only cue says instead of its files goes into the
 *  boxes below its picture. It leaves the cue, or it would come back once the person types there what the files say.
 *  @param {Record<string, unknown>} own the values in the files of the graphic
 *  @returns {{ rundown: object | null, fields: Record<string, { value: string, was: unknown }> }} `fields` as `keepTyped` takes them */
export function toBoxes(rundown, title, own) {
  const [row, ...more] = cuesFor(rundown, title);
  if (more.length || !isRecord(row?.values)) return { rundown, fields: {} };
  const fields = Object.fromEntries(Object.entries(row.values).filter(([field, value]) => Object.hasOwn(own, field) && typeof value === 'string' && value !== String(own[field] ?? '')).map(([field, value]) => [field, { value, was: own[field] }]));
  const { values, ...others } = row;
  const rest = without(values, Object.keys(fields));
  return { rundown: { ...rundown, cues: rundown.cues.map((one) => (one === row ? { ...others, ...(Object.keys(rest).length && { values: rest }) } : one)) }, fields };
}

/** The names that an agent planned and then gave its graphics only as a part, as in "Salt and Smoke: Name Strap" for "Name
 *  Strap". Only where one graphic alone can be meant, or one with its versions.
 *  @param {{ name: string, title: string, set?: string }[]} graphics all of them. Those of one `set` are versions of each other
 *  @param {(name: string) => boolean} isNew
 *  @returns {Map<string, string>} the planned name by folder */
export function plannedNames(rundown, graphics, isNew) {
  const words = (title) => text(title).toLowerCase();
  const all = graphics.map(({ title }) => text(title));
  const named = unique((rundown?.cues ?? []).map(titleOf).filter(Boolean));
  const planned = named.filter((title) => !all.includes(title));
  const open = graphics.filter(({ title }) => !named.includes(text(title)));
  // A sign has to stand between the two parts: "Guest name strap" and "Co-Host" are others.
  const ends = ({ title }, plan) => words(title) === words(plan) || words(title).endsWith(words(plan)) && /(:\s*|\s[\-–—|/·•]\s+)$/.test(words(title).slice(0, -words(plan).length));
  const pairs = planned.flatMap((plan) => open.filter((one) => ends(one, plan)).map((one) => ({ ...one, set: one.set ?? one.name, plan })));
  const clear = ({ set, plan }) => pairs.every((other) => (other.set === set) === (other.plan === plan) && (other.set !== set || isNew(other.name)));
  return new Map(pairs.filter(clear).map(({ name, plan }) => [name, plan]));
}

/** After the words in a graphic's files changed: its only cue says the new ones too, where it said the old. */
export function rewritten(rundown, title, was, is) {
  if (!isOnly(rundown, title)) return rundown;
  const said = (values) => Object.fromEntries(Object.entries(values).map(([field, value]) => [field, field in is && value === String(was[field] ?? '') ? String(is[field] ?? '') : value]));
  return { ...rundown, cues: rundown.cues.map((row) => (titleOf(row) === text(title) && isRecord(row.values) ? { ...row, values: said(row.values) } : row)) };
}

/** The cues that still say a text which was replaced in the graphic: one of several, so nobody can tell whether it is meant.
 *  @returns {{ label: string, text: string }[]} */
export const stillSaying = (rundown, title, was, is) => cuesFor(rundown, title).flatMap((row) => Object.entries(isRecord(row.values) ? row.values : {})
  .filter(([field, value]) => field in is && String(was[field] ?? '').trim() && value === String(was[field]) && value !== String(is[field] ?? ''))
  .map(([, value]) => ({ label: text(row.label), text: value })));

/** Of the texts that were replaced earlier, those that a cue still says and its graphic does not.
 *  @param {{ title: string, label: string, text: string }[]} known
 *  @param {Record<string, Record<string, string>>} now the values of the graphics, by title */
export const stillOld = (rundown, known, now) => known.filter(({ title, label, text: old }, at) => now[title] && !Object.values(now[title]).some((value) => String(value) === old)
  && cuesFor(rundown, title).some((row) => text(row.label) === label && Object.values(isRecord(row.values) ? row.values : {}).includes(old))
  && known.findIndex((one) => one.title === title && one.label === label && one.text === old) === at);

/** Call it inside `history.turn()`: the rundown of a project follows its graphics, because it knows them by
 *  name. One that is not as it should be stays as it is, and "Add to Playout" says so. */
export async function follow(project, change) {
  let next;
  try {
    const rundown = await readRundown(project);
    next = rundown && change(rundown);
    if (isDeepStrictEqual(next, rundown)) return;
  } catch { return; }
  await writeRundown(project, next);
}

/** The rundown for a part of the graphics: without the cues of the others, which go to another production.
 *  @param {string[]} apart the titles of the others */
export function besides(rundown, apart = []) {
  if (!rundown || !apart.length) return rundown;
  const others = (cue) => apart.includes(cue.graphic);
  const labels = new Set(rundown.cues.filter((cue) => !others(cue)).map(({ label }) => label));
  const gone = new Set(rundown.cues.filter(others).map(({ label }) => label).filter((label) => !labels.has(label)));
  // A folder that held nothing else goes too, and what is pinned with it.
  const empty = new Set((rundown.folders ?? []).filter(({ cues }) => cues?.length && cues.every((label) => gone.has(label))).map(({ name }) => name));
  // A Google Sheet that only the others follow goes with them: Studio takes none that nothing follows.
  const follows = (titles, name) => titles.some((title) => Object.values(rundown.bindings?.[title] ?? {}).some((where) => String(where).startsWith(`sheet.${name}.`)));
  const [away, rest] = [true, false].map((is) => Object.keys(rundown.bindings ?? {}).filter((title) => apart.includes(title) === is));
  return {
    ...rundown,
    cues: rundown.cues.filter((cue) => !others(cue)),
    ...(rundown.sheets && { sheets: rundown.sheets.filter(({ name }) => follows(rest, name) || !follows(away, name)) }),
    ...(rundown.folders && { folders: rundown.folders.filter(({ name }) => !empty.has(name)).map((one) => ({ ...one, ...(one.cues && { cues: one.cues.filter((label) => !gone.has(label)) }) })) }),
    ...(rundown.pins && { pins: rundown.pins.filter(({ cue, folder }) => !gone.has(cue) && !empty.has(folder)) }),
    ...(rundown.bindings && { bindings: without(rundown.bindings, apart) }),
    ...(isRecord(rundown.stays) && { stays: without(rundown.stays, apart) }),
  };
}

// ── What is there and what is missing ──────────────────────────────────────────────────────────

/**
 * The graphics of a show in its order: by the first row that names them, then the ones that no row names.
 * @param {object | null} rundown null for a project without a running order, or with one that cannot be read
 * @param {{ name: string, title: string }[]} graphics the ones that can be shown, in the order of their folders
 * @param {string[]} [bare] the folders of untouched starting templates
 * @param {string[]} [making] the folders of those that an agent is making now
 * @returns {{ title: string, name?: string, state: 'made' | 'making' | 'bare' | 'planned' }[]} `planned` has no folder yet
 */
export function strip(rundown, graphics, bare = [], making = []) {
  const tile = ({ name, title }) => ({ title: text(title), name, state: making.includes(name) ? 'making' : bare.includes(name) ? 'bare' : 'made' });
  const named = unique((rundown?.cues ?? []).map(titleOf).filter(Boolean));
  return [
    ...named.flatMap((title) => {
      const found = graphics.filter((one) => text(one.title) === title);
      return found.length ? found.map(tile) : [{ title, state: 'planned' }];
    }),
    ...graphics.filter(({ title }) => !named.includes(text(title))).map(tile),
  ];
}

/** The titles that still have to be made. */
export const missing = (tiles) => unique(tiles.filter(({ state }) => state !== 'made').map(({ title }) => title));

/** "4 of 6 graphics made", as numbers. Versions of one graphic are one. */
export function count(tiles) {
  const all = unique(tiles.map(({ title }) => title));
  return { made: all.length - missing(tiles).length, all: all.length };
}

/** The message that asks an agent for them. */
export const makeTheRest = (titles) => `Make the rest: ${list(titles.map(seen))}. ${titles.length > 1 ? 'They are' : 'It is'} not made yet.`;

/** The titles that several graphics have.
 *  @param {{ title: string }[]} graphics */
export function doubles(graphics) {
  const all = graphics.map(({ title }) => text(title));
  return [...new Set(all.filter((title, i) => all.indexOf(title) !== i))];
}

// ── Whether it can be used ─────────────────────────────────────────────────────────────────────

/** What the file may hold. Another key would be lost without a word. */
export const KEYS = ['cues', 'folders', 'pins', 'data', 'bindings', 'devices', 'sheets', 'stays'];
/** What `stays` says of a graphic: it stays up over the others, stays up behind them, or gives way to the next one. */
export const STAYS = [true, 'behind', false];
/** Studio's own limits for a cue. */
const LONGEST = { label: 120, note: 500 };
const spaced = (name) => name !== name.trim();

const rowFault = (row, devices) => {
  if (!isRecord(row)) return 'is not an object.';
  const studio = STUDIO_KEYS.find((key) => row[key] !== undefined);
  if (studio) return `has \`${studio}\`, which only NoaCG Studio writes.`;
  if (!text(row.label)) return 'needs a `label`.';
  if (row.note !== undefined && typeof row.note !== 'string') return '`note` is a text.';
  if (text(row.label).length > LONGEST.label) return `has a \`label\` of more than ${LONGEST.label} characters.`;
  if (row.note?.length > LONGEST.note) return `has a \`note\` of more than ${LONGEST.note} characters.`;
  if (kindOf(row)) {
    const read = readShowRow(row, devices);
    return typeof read === 'string' ? read : null;
  }
  if (!titleOf(row)) return `needs a \`graphic\`, or one of ${SHOW_ROW_KINDS.map((kind) => `\`${kind}\``).join(', ')}.`;
  if (spaced(row.graphic)) return 'has a space before or after the name in `graphic`.';
  if (row.values !== undefined && row.values !== null && (!isRecord(row.values) || Object.values(row.values).some((value) => typeof value !== 'string'))) return '`values` holds texts only.';
  return row.duration !== undefined && deliveredDuration(row.duration) === null ? DURATION_RULE : null;
};

/** A row as a person and an agent find it in the project's file. */
const placed = (rundown, row) => `Row ${row + 1} of rundown.json (“${labelOf(rundown.cues[row]) || 'no label'}”)`;

/**
 * What is wrong with the whole file, before anything of it is left out: a name must not come to mean
 * another row because its own went.
 * @param {string[]} titles of all the graphics of the project, with `nameless` when one cannot be read
 * @returns {{ text: string, row?: number } | null}
 */
export function fault(rundown, titles) {
  if (!rundown) return null;
  const stray = Object.keys(rundown).find((key) => !KEYS.includes(key));
  if (stray) return { text: `rundown.json has "${stray}", which means nothing there. It takes ${KEYS.map((key) => `"${key}"`).join(', ')}.` };
  const devices = readDevices(rundown.devices);
  if (typeof devices === 'string') return { text: `rundown.json: ${devices}` };
  for (const [row, cue] of rundown.cues.entries()) {
    const said = rowFault(cue, devices);
    if (said) return { row, text: `${placed(rundown, row)} ${said}` };
  }
  const handover = readHandover(rundown);
  const resolved = typeof handover === 'string' ? handover : resolveHandover(rowsOf(rundown, titles), handover);
  const sheets = readDeliveredSheets(rundown.sheets);
  const data = readDeliveredData(rundown);
  const said = [resolved, sheets, data].find((one) => typeof one === 'string');
  if (said) return { text: `rundown.json: ${said}` };
  const known = [...titles, ...rundown.cues.map(titleOf)].map(text);
  const { stays = {} } = rundown;
  if (!isRecord(stays) || Object.values(stays).some((value) => !STAYS.includes(value))) return { text: 'rundown.json: `stays` is { "title of a graphic": true, false or "behind" }.' };
  for (const [key, names] of Object.entries({ bindings: rundown.bindings ?? {}, stays })) {
    const lost = Object.keys(names).find((name) => spaced(name) || !known.includes(name));
    if (lost !== undefined) return { text: `rundown.json: \`${key}\` names “${lost}”, and no graphic has exactly that name.` };
  }
  return null;
}

/** What the file says of which graphics stay up, by title, or null where it says nothing or something that has a fault. */
export const staysIn = (rundown) => (isRecord(rundown?.stays) && Object.values(rundown.stays).every((value) => STAYS.includes(value)) ? rundown.stays : null);

/** The graphics that one Take puts up at once, by the folders of the file. @returns {string[][]} their titles */
export function togetherWith(rundown) {
  const { folders = [] } = readHandover(rundown);
  return folders.filter(({ mode }) => mode === 'together').map(({ cues }) => unique(rundown.cues.filter((row) => titleOf(row) && cues.includes(labelOf(row))).map(titleOf)));
}

/** The names in the file that neither a row nor a graphic has. When the project has a graphic whose title cannot
 *  be read, one of them may be its: they then count as titles that do not go, and hold up nothing else. */
export function nameless(rundown, titles) {
  const { folders = [], pins = [] } = readHandover(rundown);
  const named = [...folders.flatMap(({ cues }) => cues), ...pins.flatMap(({ cue, graphic }) => [cue ?? graphic]), ...Object.keys({ ...rundown.bindings, ...rundown.stays }).map(text)].filter(Boolean);
  const known = rowsOf(rundown, titles).flatMap(({ label, graphic }) => [label, graphic]);
  return unique(named).filter((name) => !known.includes(name));
}

/** A sentence of the command about "cue 3" counts the rows it was given. In the project's file that is
 *  another one as soon as something was left out.
 *  @param {number[]} rows the places in the project's file of the rows that were sent */
export const inTheFile = (sentence, rundown, rows) => String(sentence).replace(/(?:\bProduction|--rundown(?: "[^"]*"| \S+)??) cue (\d+)(?: \("[^"]*"\))?/g,
  (all, n) => (rundown.cues[rows[n - 1]] ? placed(rundown, rows[n - 1]) : all));

/** The rows that a production gets: the file's, then one for each graphic that no row names. */
const rowsOf = (rundown, titles) => handoverRows(rundown.cues.map((row) => ({ label: labelOf(row), ...(titleOf(row) && { graphic: titleOf(row) }) })), titles.map(text));

// ── What one production gets ───────────────────────────────────────────────────────────────────

/**
 * The part of a running order that goes along with some of the graphics.
 * @param {object} rundown one without a `fault`
 * @param {object} what
 * @param {string[]} what.titles the graphics that go, in their order
 * @param {string[]} what.all every title of the project, these included
 * @param {boolean} [what.equipment] whether the rows without a graphic go to this production: see `equipmentGoes`
 * @param {boolean} [what.existing] a production that is there takes graphics and their cues, and nothing else.
 *   The titles are then the ones that `addedBy` finds in the plan: an updated graphic brings no cues
 * @param {boolean} [what.part] the person chose some of the graphics: shared data goes only where one of them follows it
 * @returns {{ rundown: object, rows: number[], torn: { name: string, without: string[] }[], idle: string[] }}
 *   `rows`: the places in the project's file of the rows that go. `torn`: folders that lost a part, and what.
 *   `idle`: sheets that nothing in the whole file follows, so Studio would refuse them.
 */
export function partFor(rundown, { titles, all, equipment = false, existing = false, part = false }) {
  const going = new Set(titles.map(text));
  const built = rowsOf(rundown, all);
  const goes = (row) => (built[row].graphic ? going.has(built[row].graphic) : equipment && !existing);
  const rows = rundown.cues.flatMap((_, row) => (goes(row) ? [row] : []));
  const cues = rows.map((row) => rundown.cues[row]);
  const sheets = rundown.sheets ?? [];
  const follows = (name, only) => Object.entries(rundown.bindings ?? {}).some(([title, fields]) => only(text(title)) && Object.values(fields).some((at) => String(at).trim().startsWith(`sheet.${text(name)}.`)));
  const idle = sheets.map(({ name }) => text(name)).filter((name) => !follows(name, () => true));
  if (existing) return { rundown: { cues }, rows, torn: [], idle };

  const { folders = [], pins = [] } = readHandover(rundown);
  const { folders: held } = resolveHandover(built, { folders });
  const kept = folders.flatMap((folder, i) => {
    const stay = held[i].rows.filter(goes);
    return stay.length ? [{ ...folder, cues: folder.cues.filter((label) => stay.some((row) => built[row].label === label)) }] : [];
  });
  const torn = kept.flatMap((folder) => {
    const without = folders.find(({ name }) => name === folder.name).cues.filter((label) => !folder.cues.includes(label));
    return without.length ? [{ name: folder.name, without }] : [];
  });
  const pinned = pins.filter((pin) => (pin.cue ? built.some(({ label }, row) => label === pin.cue && goes(row)) : pin.folder ? kept.some(({ name }) => name === pin.folder) : going.has(pin.graphic)));
  // Studio takes folders and pins only beside rows, and all that is left can be graphics without one.
  const own = !cues.length && (kept.length || pinned.length) ? titles.map((title) => ({ graphic: text(title), label: text(title) })) : cues;
  const bindings = Object.fromEntries(Object.entries(rundown.bindings ?? {}).filter(([title]) => going.has(text(title))));
  return {
    rundown: { cues: own, ...filled({
      folders: kept,
      pins: pinned,
      devices: equipment ? rundown.devices : [],
      sheets: sheets.filter(({ name }) => follows(name, (title) => going.has(title))),
      data: part && !Object.keys(bindings).length ? undefined : rundown.data,
      bindings,
    }) },
    rows, torn, idle,
  };
}

/** What a file of these graphics leaves behind of the running order, in the person's words.
 *  @param {{ titles: string[], all: string[], part?: boolean, spx?: boolean, elsewhere?: string[] }} which as for `partFor`. The file for SPX takes only
 *    the cues, without the notes, and every cue in it stays until it is taken out. The backup file takes folders and pins too */
export function behind(rundown, { spx, elsewhere = [], ...which }) {
  // Cues of what is not made yet, cannot be shown or was made elsewhere. Of a part nobody expects them.
  const others = which.part ? [] : unique(rundown.cues.filter((row) => !kindOf(row)).map(titleOf).filter((title) => title && (!which.all.map(text).includes(title) || elsewhere.map(text).includes(title))));
  // Nobody who chose some graphics expects the equipment in the file.
  const { cues, folders, pins, bindings, data } = partFor(rundown, { ...which, equipment: !which.part }).rundown;
  const [clips, devices] = [cues.some((one) => kindOf(one) === 'clip'), cues.some((one) => kindOf(one) && kindOf(one) !== 'clip')];
  return [...others.map((title) => `the cues of “${title}”`), spx && folders && 'folders', spx && pins && 'pins', devices && 'device cues', clips && 'clips', (bindings || data) && 'shared values', spx && cues.some(({ note }) => note) && 'notes', spx && cues.some(({ duration }) => duration) && 'how long cues stay'].filter(Boolean);
}

/** The graphics that come into a production as new ones, by the command's plan. */
export const addedBy = (plan) => plan.graphics.filter(({ action }) => action === 'add').map(({ name }) => name);

/**
 * Whether the equipment cues of a project go along with this adding. They belong to one production.
 * @param {object} now
 * @param {boolean} now.upright whether this adding is the one of the upright graphics
 * @param {boolean} now.hasWide whether the project has a wide graphic
 * @param {{ id: string, name: string } | null} now.taken the production that took them before
 * @param {boolean} [now.existing] whether this adding goes to a production that is there
 * @param {boolean} [now.here] whether the person pressed "Add them here too"
 * @param {boolean} [now.part] whether the person chose some of the graphics: then they go only by that press
 * @returns {{ goes: boolean, where: string | null, offer: boolean }} `where`: the production that has them; null
 *   when none has them yet. `offer`: whether "Add them here too" can be pressed
 */
export function equipmentGoes({ upright, hasWide, taken, existing = false, here = false, part = false }) {
  const goes = !existing && (here || (!part && !taken && upright !== hasWide));
  return { goes, where: taken?.name ?? null, offer: !existing && !goes };
}

// ── What a person reads before it is added ─────────────────────────────────────────────────────

// What joins the parts of an emoji is left alone there, and only there.
const HIDDEN = /(?!(?<=\p{Extended_Pictographic})\uFE0F)(?!(?<=[\p{Extended_Pictographic}\p{Emoji_Modifier}]\uFE0F?)\u200D(?=\p{Extended_Pictographic}))(?:[\p{C}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800]|[^\S ])/gu;
/** A text in which every character can be seen: one that cannot, or that turns the others around, is its code. */
export const seen = (value) => String(value).replace(HIDDEN, (one) => `⟨U+${one.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}⟩`);

/** A row of `rowsInStudio` for the screen. */
export const shown = (row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, typeof value === 'string' ? seen(value) : value]));

/** In quotation marks that the text itself cannot close. */
const quoted = (value) => `“${value.replace(/[“”\\]/g, '\\$&')}”`;
const oscWords = ({ address, args }) => [address, ...args.map(({ type, value }) => (type === 's' ? quoted(value) : type === 'f' ? `${value} (decimal)` : value))].join(' ');
const MIDI = { 'note-on': 'Note on', 'note-off': 'Note off', control: 'Controller', program: 'Program change' };
const FORMAT = { lighting: 'lighting', sound: 'sound', all: 'every kind of device' };
/** What each kind of message sends, in words. What the file left out is said as Studio filled it in. */
const WORDS = {
  osc: (message, devices) => {
    const { name, host, port } = devices.find(({ id }) => id === message.destinationId);
    return { to: `${name}, ${host ? `${host}, port ${port}` : `address to fill in, port ${port}`}`, take: oscWords(message), ...(message.out?.address && { out: oscWords(message.out) }) };
  },
  http: ({ method, url, body }) => ({ to: url, take: `${method}${body ? `, with the text: ${body}` : ''}` }),
  midi: ({ port, type, channel, data1, data2, show }) => {
    const to = port || 'MIDI output to choose in Playout';
    if (type === 'show') {
      const what = show.cue ? `cue ${show.cue}${show.list ? ` of list ${show.list}` : ''}` : 'the desk\'s next cue';
      return { to, take: `Show Control: ${show.command}, ${show.command !== 'go' && !show.cue ? 'everything that runs' : what}, ${FORMAT[show.format]}, ${Number(show.device) === 127 ? 'every device' : `device ${show.device}`}` };
    }
    const [first, second] = midiDataNames(type);
    return { to, take: `${MIDI[type]}, channel ${channel}, ${first.toLowerCase()} ${data1}${second ? `, ${second.toLowerCase()} ${data2}` : ''}` };
  },
  companion: ({ address, page, row, column, name, pageName, anyName }) => ({
    to: `Companion, ${address}`,
    take: `Press the button in row ${row}, column ${column} of page ${page}, ${quoted(pageName)}: ${anyName ? 'whatever its text is then' : quoted(name)}`,
  }),
};

/**
 * The rows as Studio will have them in a new production, or the ones that come to one that is there, made by Studio's own function from what will be
 * sent. The message of a cue is read there and not in the file, so that what the file leaves out is seen too.
 * @param {object} rundown the `rundown` of `partFor`
 * @param {string[]} titles the graphics that go, in their order
 * @param {number[]} [places] the `rows` of `partFor`
 * @returns {{ row: number | null, label: string, graphic?: string, duration?: number, note?: string, folder?: string,
 *   needs?: 'approval' | 'file', kind?: string, to?: string, take?: string, out?: string, file?: string }[]}
 *   `row`: its place in the project's file; null for the one that Studio makes for a graphic without a row.
 *   The texts are as they are sent: `shown` makes them ready for the screen.
 */
export function rowsInStudio(rundown, titles, places = rundown.cues.map((_, row) => row)) {
  const devices = readDevices(rundown.devices);
  const names = titles.map(text);
  const { folders, pins } = readHandover(rundown);
  const cues = rundown.cues.map((cue) => ({
    label: text(cue.label), ...(cue.note && { note: cue.note }),
    ...(kindOf(cue) ? readShowRow(cue, devices) : { graphic: titleOf(cue), values: cue.values ?? {}, ...(cue.duration !== undefined && { duration: deliveredDuration(cue.duration) }) }),
  }));
  let last = 0;
  const made = deliveredProduction({
    id: 'show', at: '1970-01-01T00:00:00.000Z', mintId: () => String(last += 1),
    request: filled({ name: 'Show', cues, folders, pins, devices }),
    graphics: names.map((name) => ({ id: name, name, template: { name, type: 'blank', fields: [] } })),
  });
  // The ids count up in the order in which the rows were read, before a folder gathered any.
  const read = made.cues.map(({ id }) => Number(id)).sort((a, b) => a - b);
  return made.cues.map(({ id, label, note, sourceId, control, auto, folderId }) => {
    const about = {
      row: places[read.indexOf(Number(id))] ?? null, label, ...(note && { note }),
      ...(folderId && { folder: made.folders.find((one) => one.id === folderId).name }),
    };
    if (!control) return { ...about, graphic: made.graphics.find((one) => one.id === sourceId).name, ...(auto && { duration: auto.after }) };
    if (control.kind === 'wanted') return { ...about, needs: 'file', kind: control.file, file: control.name };
    return { ...about, needs: 'approval', kind: control.message.kind, ...WORDS[control.message.kind](control.message, made.oscDestinations ?? []) };
  });
}

/** Whether the command plans the very rows that the person sees. Its Studio may be newer than this Creator.
 *  @param {object[]} rows of `rowsInStudio` @param {object[]} planned `plan.cues` of the command */
export const samePlan = (rows, planned) => isDeepStrictEqual(rows.map(({ graphic, label, duration, needs }) => filled({ graphic, label, duration, needs })), (planned ?? []).map(({ graphic, label, duration, needs }) => filled({ graphic, label, duration, needs })));

/** The graphics that a Take leaves off air until something else in their folder is settled.
 *  @param {object} rundown the `rundown` of `partFor` @param {object[]} rows of `rowsInStudio` for it */
export function waiting(rundown, rows) {
  const together = new Set((readHandover(rundown).folders ?? []).filter(({ mode }) => mode === 'together').map(({ name }) => name));
  const open = (folder) => rows.filter((row) => row.folder === folder && row.needs);
  return [...together].filter((folder) => open(folder).length && rows.some((row) => row.folder === folder && row.graphic)).map((folder) => ({
    folder, graphics: unique(rows.filter((row) => row.folder === folder && row.graphic).map(({ graphic }) => graphic)), for: open(folder).map(({ label }) => label),
  }));
}

/** The running order after a row went one place up or down, as the person sees the rows: rows that are not
 *  shown stay where they are, and a folder is passed, or taken along, as a whole.
 *  @param {object[]} rows of `rowsInStudio`
 *  @param {number} at the place among them @param {-1 | 1} by */
export function moved(rundown, rows, at, by) {
  const blocks = [];
  for (const [i, { folder }] of rows.entries()) {
    if (folder && blocks.at(-1)?.folder === folder) blocks.at(-1).rows.push(i);
    else blocks.push({ folder, rows: [i] });
  }
  const swap = (those, i) => { [those[i], those[i + by]] = [those[i + by], those[i]]; };
  const block = blocks.findIndex((one) => one.rows.includes(at));
  if (block < 0) return rundown;
  const within = blocks[block].rows.indexOf(at);
  if (blocks[block].rows[within + by] !== undefined) swap(blocks[block].rows, within);
  else if (blocks[block + by]) swap(blocks, block);
  else return rundown;
  // A graphic without a row gets one now, because its place says something.
  const cues = [...rundown.cues];
  const places = rows.map(({ row, graphic, label }) => row ?? cues.push({ graphic, label }) - 1);
  const slots = [...places].sort((a, b) => a - b);
  const order = blocks.flatMap((one) => one.rows).map((i) => cues[places[i]]);
  slots.forEach((slot, i) => { cues[slot] = order[i]; });
  return { ...rundown, cues };
}

/** The running order after one graphic got another place in the row of the window, where each one stands by its first cue.
 *  Of its cues those go along that would hold it back, or that stand together with the first. A graphic without a cue gets one
 *  where its place would not be known otherwise. Folders are as Studio has them: one that goes up with one Take stays whole,
 *  and out of another one a cue can be taken, or put into it.
 *  @param {object | null} rundown @param {string[]} order the titles in the row, of `strip`
 *  @param {string[]} titles of the graphic, or of all its versions @param {string | null} before the title of the next place, or null for the last
 *  @returns {object | null} `rundown` itself when nothing changes */
export function arranged(rundown, order, titles, before) {
  const all = unique(order.map(text).filter(Boolean));
  const moving = unique(titles.map(text)).filter((title) => all.includes(title));
  const next = before === null ? null : text(before);
  if (!moving.length || moving.length === all.length || moving.includes(next) || (next !== null && !all.includes(next))) return rundown;
  const file = rundown ?? { cues: [] };
  const named = new Set(file.cues.map(titleOf));
  const read = readHandover(file);
  const held = typeof read === 'string' ? read : resolveHandover(rowsOf(file, all), { folders: read.folders ?? [] });
  const folders = typeof held === 'string' ? [] : held.folders;
  const whole = new Set(folders.filter(({ mode }) => mode === 'together').map(({ name }) => name));
  /** As Studio has them: the cues of a folder stand together, where the first of them stands. */
  const gathered = (those) => folders.reduce((now, { name }) => {
    const at = now.findIndex(({ folder }) => folder === name);
    return at < 0 ? now : now.filter(({ folder }) => folder !== name).toSpliced(at, 0, ...now.filter(({ folder }) => folder === name));
  }, those);
  let rows = gathered([...file.cues, ...all.filter((title) => !named.has(title)).map((title) => ({ graphic: title, label: title }))]
    .map((cue, i) => ({ cue, title: titleOf(cue), new: i >= file.cues.length, folder: folders.find((one) => one.rows.includes(i))?.name ?? null })));

  let to = next === null ? rows.findLastIndex(({ title }) => title && !moving.includes(title)) + 1 : rows.findIndex(({ title }) => title === next);
  const mine = new Set(moving.flatMap((title) => {
    const first = rows.findIndex((row) => row.title === title);
    const end = rows.findIndex((row, i) => i > first && (row.title !== title || row.folder !== rows[first].folder));
    return rows.filter((row, i) => row.title === title && (first < to ? i < to : i < (end < 0 ? rows.length : end)));
  }));
  const beside = () => [rows.findLast((row, i) => i < to && !mine.has(row)), rows.find((row, i) => i >= to && !mine.has(row))].map((row) => row?.folder ?? null);
  // Out of a folder that goes up with one Take nothing is taken: the whole folder goes, unless all that moves stays within it.
  const around = beside();
  const [one, ...others] = new Set([...mine].map(({ folder }) => folder));
  const within = !others.length && around.includes(one);
  const taken = new Set(within ? [] : [...mine].map(({ folder }) => folder).filter((folder) => whole.has(folder)));
  for (const row of rows) if (taken.has(row.folder)) mine.add(row);
  let into = around[0] === around[1] ? around[0] : null;
  const stayWhole = [...mine].some(({ folder }) => whole.has(folder) && folder !== into);
  const clear = [...mine].every(({ cue }) => rows.filter((row) => labelOf(row.cue) === labelOf(cue)).length === 1);
  // Another folder that would be empty by it, and lose its pin, stays beside it.
  const emptied = [...mine].some(({ folder }) => folder && folder !== into && rows.every((row) => row.folder !== folder || mine.has(row)));
  if (into && (stayWhole || emptied || !clear || (whole.has(into) && [...mine].some(({ folder }) => folder !== into)))) {
    // Past it, from where the graphic comes.
    const first = rows.findIndex(({ folder }) => folder === into);
    to = rows.findIndex((row) => mine.has(row)) < first ? rows.findLastIndex(({ folder }) => folder === into) + 1 : first;
    into = null;
  }
  const near = beside();
  const folderNow = ({ folder }) => into ?? (near.includes(folder) || rows.every((row) => row.folder !== folder || mine.has(row)) ? folder : null);
  // A whole folder keeps its own order. Versions stand in theirs.
  const along = (taken.size ? rows.filter((row) => mine.has(row)) : [...mine]).map((row) => ({ ...row, folder: folderNow(row) }));
  // Versions with cues in and out of a folder can come between its cues.
  rows = gathered([...rows.slice(0, to).filter((row) => !mine.has(row)), ...along, ...rows.slice(to).filter((row) => !mine.has(row))]);

  // The ones at the end that no row named stand there without one too, in their own order.
  for (let last = Infinity; rows.at(-1)?.new && !rows.at(-1).folder && all.indexOf(rows.at(-1).title) < last;) last = all.indexOf(rows.pop().title);
  if (isDeepStrictEqual(unique([...rows.map(({ title }) => title).filter(Boolean), ...all]), all)) return rundown;
  // A name can be longer than a cue's may be. What is pinned by it follows.
  const short = (label) => label.slice(0, LONGEST.label).trim();
  const long = rows.filter(({ cue, folder, new: isNew }) => isNew && !folder && cue.label.length > LONGEST.label).map(({ cue }) => cue);
  const cues = rows.map(({ cue }) => (long.includes(cue) ? { ...cue, label: short(cue.label) } : cue));
  const pins = long.length && file.pins && { pins: file.pins.map((pin) => (long.some(({ label }) => label === text(pin?.cue)) ? { ...pin, cue: short(text(pin.cue)) } : pin)) };
  if (!folders.length) return { ...file, ...pins, cues };
  const now = file.folders.map((one) => {
    const has = rows.filter(({ folder }) => folder === text(one.name)).map(({ cue }) => labelOf(cue));
    const kept = one.cues.filter((label) => has.includes(text(label)));
    return { ...one, cues: [...kept, ...has.filter((label) => !kept.map(text).includes(label))] };
  });
  return { ...file, ...pins, cues, folders: now };
}

// ── What changed ───────────────────────────────────────────────────────────────────────────────

const of = (row) => titleOf(row) || kindOf(row);
/** What each row does, with what the file leaves out filled in, and with the address that its message goes to.
 *  An agent may have written anything: a row that cannot be read is compared as it stands. */
function doing({ cues, devices }) {
  const there = readDevices(devices);
  return cues.map((row) => {
    if (!kindOf(row)) return { graphic: titleOf(row), values: row?.values ?? {}, duration: deliveredDuration(row?.duration) ?? row?.duration };
    const read = row.osc && typeof there === 'string' ? there : readShowRow(row, typeof there === 'string' ? [] : there);
    if (typeof read === 'string') return row;
    if (!read.osc) return read;
    const { device, ...message } = read.osc;
    const { name, host, port = 8000 } = there.find((one) => one.name === device);
    return { osc: message, sentTo: host ? { host, port } : { name, port } };
  });
}

/** Finds each row again in another version of the file. First by its label and kind, then one that does the
 *  same under another label. @returns {Map<number, number>} the place now, and the place before */
function pairs(before, now) {
  const found = new Map();
  const free = new Set(before.cues.keys());
  const [did, does] = [doing(before), doing(now)];
  const look = (same) => {
    for (const [i, row] of now.cues.entries()) {
      if (found.has(i)) continue;
      const at = [...free].find((one) => of(before.cues[one]) === of(row) && same(one, i));
      if (at !== undefined) { found.set(i, at); free.delete(at); }
    }
  };
  const label = (a, b) => labelOf(before.cues[a]) === labelOf(now.cues[b]);
  const deed = (a, b) => isDeepStrictEqual(did[a], does[b]);
  look((a, b) => label(a, b) && deed(a, b));
  look(label);
  look(deed);
  return found;
}
const inOrder = (places) => places.every((place, i) => !i || places[i - 1] < place);

/** What a message changed in the running order. Null when nothing did.
 *  @param {object | null} before @param {object | null} now
 *  @returns {{ added: string[], removed: string[], order: boolean, messages: { label: string, file: boolean }[], also: string[] } | null}
 *   `also`: the other parts that changed, in words */
export function changes(before, now) {
  if (isDeepStrictEqual(before, now)) return null;
  const [was, is] = [before ?? { cues: [] }, now ?? { cues: [] }];
  const same = pairs(was, is);
  const kept = new Set(same.values());
  const [did, does] = [doing(was), doing(is)];
  const changed = (row) => !isDeepStrictEqual(does[row], did[same.get(row)]);
  const told = {
    added: is.cues.filter((_, row) => !same.has(row)).map(labelOf),
    removed: was.cues.filter((_, row) => !kept.has(row)).map(labelOf),
    order: !inOrder([...same.keys()].sort((a, b) => a - b).map((row) => same.get(row))),
    messages: [...same.keys()].filter((row) => kindOf(is.cues[row]) && changed(row)).sort((a, b) => a - b).map((row) => ({ label: labelOf(is.cues[row]), file: kindOf(is.cues[row]) === 'clip' })),
  };
  const some = (differs) => [...same].some(([row, at]) => differs(is.cues[row], was.cues[at], does[row], did[at]));
  const other = (...keys) => keys.some((key) => !isDeepStrictEqual(is[key], was[key]));
  const graphic = (key) => (a, _, now, then) => !kindOf(a) && !isDeepStrictEqual(now[key], then[key]);
  // A device that a cue sends to is told with that cue.
  const used = new Set([...was.cues, ...is.cues].map((row) => text(row?.osc?.device)));
  const spare = ({ devices }) => (Array.isArray(devices) ? devices.filter((one) => !used.has(text(one?.name))) : devices);
  const also = !before || !now ? [] : Object.entries({
    'the names of cues': some((a, b) => labelOf(a) !== labelOf(b)),
    'the texts of cues': some(graphic('values')),
    'the times on air': some(graphic('duration')),
    'the notes': some((a, b) => text(a?.note) !== text(b?.note)),
    'the folders': other('folders'),
    'the pinned cues': other('pins'),
    'the shared values': other('data', 'bindings', 'sheets'),
    'which graphics stay up': other('stays'),
    'the devices': !isDeepStrictEqual(spare(is) ?? [], spare(was) ?? []),
  }).filter(([, differs]) => differs).map(([words]) => words);
  return told.added.length || told.removed.length || told.order || told.messages.length || also.length ? { ...told, also } : null;
}

/** The same in words, a line each, for the chat. */
export function changeWords(change) {
  if (!change) return [];
  const { added, removed, order, messages, also } = change;
  return [
    ...(added.length ? [`Added to the running order: ${list(added.map(seen))}.`] : []),
    ...(removed.length ? [`Removed from the running order: ${list(removed.map(seen))}.`] : []),
    ...(order ? ['Order changed.'] : []),
    ...messages.map(({ label, file }) => `${list([seen(label)])} ${file ? 'waits for another file' : 'sends something else'} now.`),
    ...(also.length ? [`Changed in the running order: ${new Intl.ListFormat('en').format(also)}.`] : []),
  ];
}

/** What a production has got so far. A later adding is put to it and takes nothing away.
 *  @param {object | undefined} was from an earlier adding
 *  @param {object} rundown the `rundown` of `partFor` that was sent now
 *  @param {string[]} titles the graphics that went with it. Studio makes a row for one without any */
export function sentWith(was, rundown, titles) {
  const { cues: _, ...rest } = rundown;
  const now = { ...rest, cues: rowsOf(rundown, titles).map((row, i) => rundown.cues[i] ?? row) };
  if (!was) return now;
  const known = pairs(was, now);
  const cues = [...was.cues];
  // A graphic that was added again came with its cues as they are now.
  now.cues.forEach((row, i) => { if (known.has(i)) cues[known.get(i)] = row; else cues.push(row); });
  return { ...was, cues };
}

/**
 * How the running order differs from what a production that is there got. Folders, pins, shared values,
 * the order and equipment do not go to it any more, so a person changes them in Studio.
 * @param {object} rundown the project's, one without a `fault`
 * @param {object | undefined} sent of `sentWith`
 * @param {object} what
 * @param {string[]} what.titles the graphics that come now or are updated. The ones in `sent` count too
 * @param {string[]} what.all every title of the project
 * @param {string[]} [what.adding] the ones that come now, with their cues
 * @param {boolean} [what.equipment] whether the equipment cues belong to this production
 * @returns {{ what: 'cue' | 'folder' | 'pins' | 'data' | 'order', row?: number, kind?: string, label?: string, state: 'before' | 'changed' | 'new' | 'gone' }[]}
 *   `row`: its place in the project's file. `kind`: of a cue that is no graphic's. 'gone': in the production, and
 *   not in the file any more
 */
export function againstSent(rundown, sent, { titles, all, adding = [], equipment = (sent?.cues ?? []).some(kindOf) }) {
  const was = sent ?? { cues: [] };
  // One that went there before and is left out now is still there.
  const there = new Set([...titles, ...was.cues.filter((cue) => !kindOf(cue)).map(titleOf)].map(text));
  const { rundown: now, rows } = partFor(rundown, { titles: all.filter((title) => there.has(text(title))), all, equipment });
  const same = pairs(was, now);
  const brought = new Set(adding.map(text));
  const [did, does] = [doing(was), doing(now)];
  const found = rows.flatMap((row, i) => {
    const cue = now.cues[i];
    if (!kindOf(cue) && brought.has(titleOf(cue))) return [];
    const before = same.has(i) && was.cues[same.get(i)];
    const alike = before && labelOf(before) === labelOf(cue) && text(before.note) === text(cue.note) && isDeepStrictEqual(did[same.get(i)], does[i]);
    return [{ what: 'cue', row, ...(kindOf(cue) && { kind: kindOf(cue) }), label: labelOf(cue), state: !before ? 'new' : alike ? 'before' : 'changed' }];
  });
  // By the whole file: a cue whose graphic is left out now is not one that somebody took away.
  const whole = { ...rundown, cues: rowsOf(rundown, all).map((row, i) => rundown.cues[i] ?? row) };
  const still = new Set(pairs(was, whole).values());
  const gone = was.cues.filter((_, i) => !still.has(i)).map((cue) => ({ what: 'cue', ...(kindOf(cue) && { kind: kindOf(cue) }), label: labelOf(cue), state: 'gone' }));
  const [asked, had, left] = [now, was, whole].map(readHandover);
  const compare = (one, before) => (before === undefined ? 'new' : isDeepStrictEqual(one, before) ? 'before' : 'changed');
  const shared = ({ data, bindings, sheets }) => filled({ data, bindings, sheets });
  const [values, got, kept] = [now, was, whole].map((one) => shared(one));
  const some = (one) => Object.keys(one).length > 0;
  // What Studio has and this part of the file does not. By the whole file too: what only waits for a graphic is not gone.
  const lost = (had.folders ?? []).filter(({ name }) => !asked.folders?.some((folder) => folder.name === name)).flatMap(({ name, cues }) => {
    const folder = left.folders?.find((one) => one.name === name);
    if (folder && cues.every((cue) => folder.cues.includes(cue))) return [];
    return [{ what: 'folder', label: name, state: folder ? 'changed' : 'gone' }];
  });
  const stays = (one, there) => (there ?? []).some((other) => isDeepStrictEqual(one, other));
  if (had.pins && !asked.pins && !had.pins.every((pin) => stays(pin, left.pins))) lost.push({ what: 'pins', state: 'gone' });
  if (some(got) && !some(values) && !(isDeepStrictEqual(got.data, kept.data) && Object.keys(got.bindings ?? {}).every((name) => kept.bindings?.[name]))) lost.push({ what: 'data', state: 'gone' });
  return [
    ...found, ...gone, ...lost,
    ...(asked.folders ?? []).map((folder) => ({ what: 'folder', label: folder.name, state: compare(folder, had.folders?.find(({ name }) => name === folder.name)) })),
    ...(asked.pins ? [{ what: 'pins', state: compare(asked.pins, had.pins) }] : []),
    ...(some(values) ? [{ what: 'data', state: compare(values, some(got) ? got : undefined) }] : []),
    ...(inOrder([...same.keys()].sort((a, b) => a - b).map((row) => same.get(row))) ? [] : [{ what: 'order', state: 'changed' }]),
  ];
}

/** Graphics that were added under another name: Studio would take them for new ones.
 *  @param {Record<string, { title?: string }>} added by folder @param {{ name: string, title: string }[]} graphics */
export const renamedSince = (added, graphics) => graphics.flatMap(({ name, title }) => (added?.[name]?.title && text(added[name].title) !== text(title) ? [{ name, title, before: added[name].title }] : []));
