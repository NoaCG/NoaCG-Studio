// How the last work on a graphic ended. The picture and "Add to Playout" say it in the same words, so the program reads
// this file too: nothing of a page is used in it.

/** Whether a change of that time was undone. What is older than the oldest step cannot be.
 *  @param {string[]} steps the changes that are in the project now, by their time */
export const wasUndone = (at, steps) => at >= steps[0] && !steps.includes(at);

/** The newest message that changed this graphic and was not undone. One that is a chosen version goes by the message
 *  that made that version. One that ended early on a full disk does not say what it changed, so it counts for each
 *  graphic that no later one changed.
 *  @param {{ entries: object[], steps: string[] }} view */
export function lastOn({ entries, steps }, graphic) {
  let name = graphic;
  for (const entry of entries.toReversed()) {
    if (entry.type !== 'done') continue;
    for (const { at, from, to } of (entry.chose ?? []).toReversed()) if (to === name && !wasUndone(at, steps)) name = from;
    if ((entry.changed?.includes(name) ?? entry.end !== 'end_turn') && !wasUndone(entry.kept, steps)) return entry;
  }
  return null;
}

/** Why the graphics of a message are not finished, or null.
 *  @param {string} agent its name */
export const cutShort = ({ end }, agent) => (end === 'end_turn' ? null : end === 'stopped' ? 'It was stopped' : `${agent} stopped before the end`);
