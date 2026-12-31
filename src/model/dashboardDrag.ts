// WHERE A DRAGGED BUTTON OR GROUP WOULD LAND (docs/work-specs/dashboard-pages/drag-rules.md G3), from the
// boxes as they are drawn. Pure: runs in Node (scripts/dashboard-edit.test.mjs).

export interface Box { left: number; top: number; right: number; bottom: number }
export interface Placed { id: string; box: Box }
export interface PlacedGroup extends Placed { buttons: readonly Placed[] }

/** `before`: what it lands before, null for last. `line`: where that is shown. */
export interface Landing { before: string | null; line: { x: number; top: number; bottom: number } }
export interface ButtonLanding extends Landing { group: string }

/** Half of the space between two groups, so that there is no dead strip between them. */
const NEAR = 5;

const within = ({ x, y }: { x: number; y: number }, b: Box, by = 0) => x >= b.left - by && x <= b.right + by && y >= b.top - by && y <= b.bottom + by;
const offRow = (y: number, row: readonly Placed[]) => Math.max(Math.min(...row.map((i) => i.box.top)) - y, y - Math.max(...row.map((i) => i.box.bottom)), 0);

/** Among things that stand in rows, in their order. Null where it would stay where it is, or there is nothing. */
export function landAmong(point: { x: number; y: number }, items: readonly Placed[], dragged: string): Landing | null {
  const rows: Placed[][] = [];
  for (const item of items) {
    const row = rows[rows.length - 1];
    if (row && item.box.left > row[row.length - 1].box.left) row.push(item);
    else rows.push([item]);
  }
  if (!rows.length) return null;
  const row = rows.reduce((best, r) => (offRow(point.y, r) < offRow(point.y, best) ? r : best));
  const next = row.find((i) => point.x < (i.box.left + i.box.right) / 2);
  const beside = next ?? row[row.length - 1];
  const at = items.indexOf(beside) + (next ? 0 : 1);
  if (items[at]?.id === dragged || items[at - 1]?.id === dragged) return null;
  return { before: items[at]?.id ?? null, line: { x: next ? beside.box.left - NEAR : beside.box.right + NEAR, top: beside.box.top, bottom: beside.box.bottom } };
}

/** A button lands only in a group. */
export function landButton(point: { x: number; y: number }, groups: readonly PlacedGroup[], dragged: string): ButtonLanding | null {
  const group = groups.find((g) => within(point, g.box)) ?? groups.find((g) => within(point, g.box, NEAR));
  if (!group) return null;
  if (!group.buttons.length) return { group: group.id, before: null, line: { x: group.box.left + 9, top: group.box.top + 15, bottom: group.box.bottom - 9 } };
  const landing = landAmong(point, group.buttons, dragged);
  return landing && { ...landing, group: group.id };
}
