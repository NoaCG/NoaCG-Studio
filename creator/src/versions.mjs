// Several versions of one design, to choose from. They are ordinary graphics in folders beside each
// other, and the name of the folder says it. So nothing else has to be kept, an agent can make them on
// its own, and they are still versions after a restart.
const NAMED = /^(.+)-version-(\d{1,2})$/;

/** How an agent makes them, so that the window knows them again. */
export const HOW = 'Make each version a complete graphic, in folders beside each other named "<name>-version-1", "<name>-version-2" and so on. For versions of a graphic that is there, <name> is its folder, and that graphic stays as it is. All get the same title, the same fields and the same texts. Each is a design idea of its own, with another composition, other shapes, type and motion, not one design in other colors. The window calls them Version 1, Version 2 and so on, and gives those with the same title a number. Say in one short line for each what is special about it.';

/** Goes with a message that is sent with "three versions" on. */
export const NOTE = `From Creator: the person wants three versions of this to choose from. ${HOW}`;

/** The same for one agent of several that make them one after the other.
 *  @param {number[]} numbers the versions that this one makes
 *  @param {string|null} base the name that the earlier ones share, once there is one */
export function noteFor(numbers, base) {
  if (numbers.length === 3) return NOTE;
  const mine = numbers.length > 1 ? `versions ${numbers.join(' and ')}` : `version ${numbers[0]}`;
  return `From Creator: the person wants three versions of this to choose from, and several agents make them, one after the other. Make only ${mine}. ${HOW}${base ? ` Another version is there already: <name> is "${base}". Take over its title, its fields and its texts, leave its files as they are, and make a design of your own. What stands in ${numbers.length > 1 ? 'the folders of your versions' : 'the folder of your version'} already is unfinished: make it whole.` : ''} Decide open points of the design yourself instead of asking, because the next agent begins when you are done.`;
}

/** The folder of one version. */
export const nameFor = (base, number) => `${base}-version-${number}`;

/** New versions that have the title of another one in their set, each with a title of its own. A title that was there
 *  before stays, and of the new ones the lowest number keeps it: a cue of the running order means that one.
 *  @param {{ name: string, title: string }[]} graphics all of them
 *  @param {string[]} fresh the folders that are new @param {string[]} [taken] more names that mean something already
 *  @returns {Map<string, string>} by folder */
export function titlesApart(graphics, fresh, taken = []) {
  const plain = (title) => title.trim().toLowerCase();
  const sets = versionsOf(graphics.map(({ name }) => name));
  const titles = new Map(graphics.map(({ name, title }) => [name, title]));
  const used = new Set([...graphics.map(({ title }) => title), ...taken].map(plain));
  const found = new Map();
  for (const name of fresh.filter((one) => sets.get(one)?.number).sort((a, b) => sets.get(a).number - sets.get(b).number)) {
    const { number, all } = sets.get(name);
    const title = titles.get(name);
    const twin = all.some((other) => other !== name && titles.has(other) && plain(found.get(other) ?? titles.get(other)) === plain(title) && (!fresh.includes(other) || sets.get(other).number < number));
    if (!twin) continue;
    let n = number;
    while (used.has(plain(`${title} ${n}`))) n += 1;
    found.set(name, `${title} ${n}`);
    used.add(plain(`${title} ${n}`));
  }
  return found;
}

/** The name that a version shares with the others, or undefined for another graphic. */
export const baseOf = (name) => NAMED.exec(name)?.[1];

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
