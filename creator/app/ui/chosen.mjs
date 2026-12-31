// Which graphics the person chose, in the row above the picture and in "Export": it is one choice. Without one, all are
// meant. What is on the picture is something else, and choosing does not change it.
let project = null;
/** The folders of the chosen ones, or null for all. An empty one stands where a choice is still to be made. */
let names = null;
/** Those of them that cannot be shown now, as in the middle of a change. They are chosen again when they are back. */
let away = [];
/** Whether the last chosen one was removed: nobody meant all by that. */
let lost = false;
let changed = () => {};

export const onChoice = (then) => { changed = then; };
/** The chosen ones as the program has them, or null for all. */
export const choice = () => names && [...names].filter((name) => !away.includes(name));
export const isChosen = (name) => choice()?.includes(name) === true;
/** How many are chosen: 0 for all. */
export const howMany = () => choice()?.length ?? 0;
/** The chosen ones that cannot go, because they cannot be shown now. */
export const hidden = () => away;

/** @param {string[] | null} to null for all */
export function choose(to) {
  names = to && new Set(to);
  away = away.filter((name) => names?.has(name));
  lost = false;
  changed();
}

/** One more, or one less. After the last one all are meant again, unless `keeps`: in "Export" the person is about to choose another. */
export function toggle(name, keeps = false) {
  const next = new Set(names);
  if (!next.delete(name)) next.add(name);
  choose(next.size || keeps ? [...next] : null);
}

/** A click with Ctrl or ⌘. The first one takes the graphic on the picture along, as a list of files does.
 *  @param {string | null} shown */
export function also(name, shown) {
  if (!names?.size && shown && shown !== name) choose([shown, name]); else toggle(name);
}

/** Follows the project. A choice whose graphics are all gone does not turn into all of them. */
export function follow({ project: now, graphics, cannot = [] }) {
  if (project !== (now?.id ?? null)) { project = now?.id ?? null; names = null; away = []; lost = false; }
  if (!names) return;
  const had = names.size;
  away = cannot.map(({ name }) => name).filter((name) => names.has(name));
  names = new Set([...graphics.map(({ name }) => name).filter((name) => names.has(name)), ...away]);
  if (had && !names.size) lost = true;
}

/** "Export" was closed: nothing chosen there means all again, and so does everything that only the list there had ticked.
 *  @param {string[]} all @param {boolean} before whether some were chosen when it opened */
export function settle(all, before) {
  if (names && ((!names.size && !lost) || (names.size && !before && all.every((name) => names.has(name))))) choose(null);
}

/** The key that chooses, as it is called on this computer. */
export const HOLD = /Mac/.test(navigator.userAgent) ? '⌘' : 'Ctrl';
export const holds = (event) => (HOLD === '⌘' ? event.metaKey : event.ctrlKey);

/** Whether two of these are versions of one graphic, of which only one can be used. */
export const twoVersions = (those) => those.some(({ name, version }) => version && those.some((one) => one.name !== name && version.all.includes(one.name)));
