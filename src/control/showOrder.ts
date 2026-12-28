// THE ORDER OF A SUGGESTION (docs/work-specs/change-show/spec.md P4, H2): which rows and folders it moves, and
// where each goes in the running order as it is now. Pure, over ids alone.

/** A row and the folder it is in. */
export type Spot = readonly [id: string, folder: string | null];

/** A row and a folder as the lists here name them. */
export const rowKey = (id: string) => `row:${id}`;
export const folderKey = (id: string) => `folder:${id}`;

interface Unit { folder: string | null; rows: string[] }

/** A show is a list of units: a loose row, or a folder with its rows where its first one stands. */
function unitsOf(spots: readonly Spot[]): Unit[] {
  const units: Unit[] = [];
  const folders = new Map<string, Unit>();
  for (const [id, folder] of spots) {
    const there = folder === null ? undefined : folders.get(folder);
    if (there) { there.rows.push(id); continue; }
    const unit = { folder, rows: [id] };
    units.push(unit);
    if (folder !== null) folders.set(folder, unit);
  }
  return units;
}

const keyOf = (u: Unit) => (u.folder === null ? rowKey(u.rows[0]) : folderKey(u.folder));

/** What left the longest run that keeps its order, the earlier ones staying where two are equal; and what
 *  may have: everything that is not in every longest run. */
function runs(before: readonly string[], after: readonly string[]): { moved: string[]; unsure: string[] } {
  const at = new Map(after.map((key, i) => [key, i]));
  const keys = before.filter((key) => at.has(key));
  const place = keys.map((key) => at.get(key)!);
  const to = place.map(() => 1), from = place.map(() => 1);
  for (let i = 0; i < place.length; i++) for (let j = 0; j < i; j++) if (place[j] < place[i]) to[i] = Math.max(to[i], to[j] + 1);
  for (let i = place.length - 1; i >= 0; i--) for (let j = i + 1; j < place.length; j++) if (place[j] > place[i]) from[i] = Math.max(from[i], from[j] + 1);
  const longest = Math.max(0, ...from);
  const could = (i: number) => to[i] + from[i] - 1 === longest;
  const often = new Map<number, number>();
  place.forEach((_, i) => could(i) && often.set(to[i], (often.get(to[i]) ?? 0) + 1));
  const stay = new Set<number>();
  let last = -1;
  place.forEach((p, i) => { if (p > last && from[i] === longest - stay.size) { stay.add(i); last = p; } });
  return { moved: keys.filter((_, i) => !stay.has(i)), unsure: keys.filter((_, i) => !could(i) || often.get(to[i]) !== 1) };
}

/** What moved between two orders: rows that change folder, and rows and folders outside the longest run. */
export function shifts(before: readonly Spot[], after: readonly Spot[]): { moved: Set<string>; unsure: Set<string> } {
  const was = new Map(before), is = new Map(after);
  const crossed = before.filter(([id, folder]) => is.has(id) && is.get(id) !== folder).map(([id]) => rowKey(id));
  const moved = new Set(crossed), unsure = new Set(crossed);
  const add = (a: readonly string[], b: readonly string[]) => {
    const found = runs(a, b);
    for (const key of found.moved) moved.add(key);
    for (const key of found.unsure) unsure.add(key);
  };
  const then = unitsOf(before), now = unitsOf(after);
  // A row that is loose on one side alone has crossed already, and its key is in one list only.
  add(then.map(keyOf), now.map(keyOf));
  for (const unit of then) {
    const same = unit.folder !== null && now.find((u) => u.folder === unit.folder);
    if (same) add(unit.rows.filter((id) => is.get(id) === unit.folder).map(rowKey), same.rows.filter((id) => was.get(id) === unit.folder).map(rowKey));
  }
  return { moved, unsure };
}

export interface Placing {
  /** Keys of the rows and folders that move. */
  moves: ReadonlySet<string>;
  /** New rows. */
  adds: ReadonlySet<string>;
  /** Rows that are shown but are not there: nothing is placed by them. */
  ghosts: ReadonlySet<string>;
}

/**
 * THE RUNNING ORDER with these moves and new rows in it. Each goes after the nearest row before it in the
 * suggested order that is there, or else before the nearest one after it; a row with a folder inside that
 * folder, one without after the whole of a folder. Everything else keeps the order it has now.
 */
export function place(now: readonly Spot[], wanted: readonly Spot[], { moves, adds, ghosts }: Placing): Spot[] {
  const rank = new Map(wanted.map(([id], i) => [id, i]));
  const all = unitsOf(now);
  const lifted = new Map(all.flatMap((u) => (u.folder !== null && moves.has(folderKey(u.folder)) ? [[u.folder, u] as const] : [])));
  for (const u of all) u.rows = u.rows.filter((id) => !moves.has(rowKey(id)));
  const units = all.filter((u) => (u.folder === null ? u.rows.length > 0 : !lifted.has(u.folder)));
  const here = new Set(now.map(([id]) => id));

  const solid = (rows: readonly string[]) => rows.some((id) => !ghosts.has(id));
  const comes = (id: string) => !ghosts.has(id) && (adds.has(id) || (moves.has(rowKey(id)) && here.has(id)));
  /** Where rank `i` goes among `list`, a list of rows' groups. A folder that lost its rows stands where it
   *  was for the ones that come into it (`emptied`). */
  const spot = (list: readonly (readonly string[])[], i: number, emptied: (folder: string) => number): number => {
    const holds = (at: number) => {
      const [id, folder] = wanted[at];
      const found = ghosts.has(id) ? -1 : list.findIndex((rows) => rows.includes(id));
      return found < 0 && folder !== null && comes(id) ? emptied(folder) : found;
    };
    const ghost = (at: number) => (list[at]?.length && !solid(list[at]) ? Math.min(...list[at].map((id) => rank.get(id) ?? -1)) : null);
    for (let j = i - 1; j >= 0; j--) {
      let at = holds(j);
      if (at < 0) continue;
      for (at += 1; ghost(at) !== null && ghost(at)! < i; at += 1);
      return at;
    }
    for (let j = i + 1; j < wanted.length; j++) {
      let at = holds(j);
      if (at < 0) continue;
      while (at > 0 && ghost(at - 1) !== null && ghost(at - 1)! > i) at -= 1;
      return at;
    }
    let at = list.length;
    while (at > 0 && ghost(at - 1) !== null && ghost(at - 1)! > i) at -= 1;
    return at;
  };
  const put = (unit: Unit, i: number) => void units.splice(spot(units.map((u) => u.rows), i, (f) => units.findIndex((u) => u.folder === f && !solid(u.rows))), 0, unit);

  wanted.forEach(([id, folder], i) => {
    const whole = folder === null ? undefined : lifted.get(folder);
    if (whole) { lifted.delete(folder!); put(whole, i); }
    if (!(adds.has(id) || (moves.has(rowKey(id)) && here.has(id)))) return;
    if (folder === null) { put({ folder, rows: [id] }, i); return; }
    let unit = units.find((u) => u.folder === folder);
    if (!unit) put((unit = { folder, rows: [] }), i);
    unit.rows.splice(spot(unit.rows.map((r) => [r]), i, () => -1), 0, id);
  });
  return units.flatMap((u) => u.rows.map((id) => [id, u.folder] as const));
}
