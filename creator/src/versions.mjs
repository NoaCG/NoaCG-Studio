// Several versions of one design, to choose from. They are ordinary graphics in folders beside each
// other, and the name of the folder says it. So nothing else has to be kept, an agent can make them on
// its own, and they are still versions after a restart.
const NAMED = /^(.+)-version-(\d{1,2})$/;

/** How an agent makes them, so that the window knows them again. */
export const HOW = 'Make each version a complete graphic, in folders beside each other named "<name>-version-1", "<name>-version-2" and so on. For versions of a graphic that is there, <name> is its folder, and that graphic stays as it is. All get the same title, the same fields and the same texts. Each is a design idea of its own, with another composition, other shapes, type and motion, not one design in other colors. The window calls them Version 1, Version 2 and so on, and has a button that keeps one and removes the others. Say in one short line for each what is special about it.';

/** Goes with a message that is sent with "three versions" on. */
export const NOTE = `From Creator: the person wants three versions of this to choose from. ${HOW}`;

/** The graphics that are versions of the same design.
 *  @param {string[]} names the folders of all graphics
 *  @returns {Map<string, { base: string, number: number, all: string[] }>} by folder. `number` is 0 for the
 *   graphic that the versions were made of, and `all` holds the whole set in its order */
export function versionsOf(names) {
  const sets = new Map();
  for (const name of names) {
    const [, base, number] = NAMED.exec(name) ?? [];
    if (base) sets.set(base, [...sets.get(base) ?? [], { name, number: Number(number) }]);
  }
  const found = new Map();
  for (const [base, set] of sets) {
    if (names.includes(base)) set.push({ name: base, number: 0 });
    // One that is alone has nothing to choose from.
    if (set.length < 2) continue;
    set.sort((a, b) => a.number - b.number);
    // A version can have versions of its own. Those are chosen first.
    for (const { name, number } of set) if (!found.has(name) || number) found.set(name, { base, number, all: set.map((one) => one.name) });
  }
  return found;
}
