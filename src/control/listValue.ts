// A LINES FIELD AS A LIST: the one reading of a list every surface shares, and an event's `add` and
// `remove` on it. Here, importing nothing, so the production page's press queue
// (productionDataSession.ts) folds a list press exactly as the panel computes it and the server
// folds it (migration 0137, production_data_listed).

/** A lines field's non-empty lines, trimmed - the one reading of a list every surface shares. */
export function listLines(current: string | number | undefined): string[] {
  return String(current ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

/** A lines field with one value ADDED as its last line - the list twin of `adjustedValue`
 *  (an event's `add`). A value already on the list is not added twice: the list is a set of
 *  lines (a bingo number called once, a letter revealed once), so a second press is a no-op
 *  rather than a duplicate the board would then paint twice. */
export function addedValue(current: string | number | undefined, value: string): string {
  const lines = listLines(current);
  const line = value.trim();
  if (line && !lines.includes(line)) lines.push(line);
  return lines.join('\n');
}

/** A lines field with the LAST line equal to the value taken out (an event's `remove`, the
 *  undo of `addedValue`). A value the list does not hold leaves it as it was. */
export function removedValue(current: string | number | undefined, value: string): string {
  const lines = listLines(current);
  const at = lines.lastIndexOf(value.trim());
  if (at !== -1) lines.splice(at, 1);
  return lines.join('\n');
}
