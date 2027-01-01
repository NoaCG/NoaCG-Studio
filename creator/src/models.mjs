// Which of an agent's models stand first in the window. The agents tell names and no dates, so the number in a name says
// which one is newer. A name that cannot be read that way is always shown.

/** `GPT-6.2-Sol` is of the kind `gpt sol`, with the number 6.2. An agent that offers the models of several companies names
 *  the company first in the value, and each has its own. */
function read({ value, name }) {
  const words = name.toLowerCase().replace(/[\s_-]+/g, ' ').trim();
  const [number] = /\d+(\.\d+)*/.exec(words) ?? [];
  if (!number) return null;
  const from = value.includes('/') ? value.slice(0, value.lastIndexOf('/')) : '';
  const [before, after] = [words.slice(0, words.indexOf(number)), words.slice(words.indexOf(number) + number.length)].map((part) => part.trim());
  return { from, first: before.split(' ')[0], kind: `${before} ${after}`.trim(), number: number.split('.').map(Number) };
}
const newer = (a, b) => { for (let i = 0; i < Math.max(a.length, b.length); i += 1) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0); return false; };

/** The models that have a newer one of the same kind. One without a kind of its own, such as GPT-5.5, is older as soon as
 *  a model of that family has a higher number.
 *  @param {{ value: string, name: string }[]} choices
 *  @returns {Set<string>} their values */
export function olderOnes(choices) {
  const all = choices.map((one) => ({ value: one.value, about: read(one) })).filter(({ about }) => about);
  return new Set(all.filter(({ about }) => all.some(({ about: other }) => other.from === about.from && (other.kind === about.kind || (about.kind === about.first && other.first === about.first)) && newer(other.number, about.number))).map(({ value }) => value));
}

/** Whether a model is one that `which` names. */
export const isOne = (which, { value = '', name = '' } = {}) => Boolean(which && (which.test(value) || which.test(name)));

/** The value of the model that Creator suggests for an agent: the newest of those that were tried with graphics. */
export function suggestedOne(agent, choices) {
  const older = olderOnes(choices);
  return choices.find((one) => isOne(agent.suggests, one) && !older.has(one.value))?.value;
}
