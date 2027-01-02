// PAGES OF BUTTONS (docs/work-specs/dashboard-pages/spec.md D8): what `Show.dashboardPages` holds, and
// how two people's edits of it are merged.
//
// A page holds groups and a group holds buttons, each with an id of its own. A button points at a cue,
// a folder, one control of a graphic (quick-rules.md), a table (list-rules.md) or a verb (preview-rules.md) and carries no values. The list is an arrangement:
// no output reads it, so it is no unpublished change (./publishedRecord.ts).
//
// THE MERGE works on the pages, the groups and the buttons rather than on whole pages, so two people can
// arrange one page. Each of them is one thing with a place, and each member of it and its place get the
// three-way rule of ./teamShowMerge.ts: the side that changed it wins, and where both did, the saved
// side's stands and the loss is said. So whatever was moved where, a button is there exactly once.
//
//   removed by them            it goes; our change to it, if any, is the loss
//   removed by us              it goes, unless they changed it, moved it or put something in it
//   moved by us into a page
//   or group they removed      it returns to its saved place
//   added by us in one         that page or group stays, with only what was added
//   made by both, not in base  the first page, which has one fixed id: theirs stands, with our buttons of what it has none for
//
// Pure, no imports, run by scripts/dashboard-pages.test.mjs in Node.

/** Small, Normal, Large. */
export type DashboardSize = 'S' | 'N' | 'L';
/** The own colours. None is red or amber: those say what is live. */
export type DashboardColor = 'blue' | 'teal' | 'green' | 'purple' | 'sand' | 'white';

export interface DashboardButton {
  id: string;
  kind: 'cue' | 'folder' | 'control' | 'list' | 'verb';
  /** The cue's or the folder's id, the pool graphic's that has the control, the table's, or the verb (control/boardVerbs.ts). */
  target: string;
  /** A graphic's control by its lasting id: `event:…`, `step:…`, `foreign:…` (control/panelActions.ts) or `next`. */
  control?: string;
  /** One value of a choice; of a list, the side of a two-sided graphic that it fills. */
  option?: string;
  /** How much one press of a figure moves it. Absent: 1. */
  by?: number;
  /** What the minus and plus of a figure do (waiting-rules.md S1). Absent: they count on air at once. Apart from `press`, which
   *  may be left from when the button was a cue's. */
  counts?: 'preview';
  /** The cues that a list fills. */
  cues?: string[];
  /** Absent: the colour the cue has in the rundown. */
  color?: DashboardColor;
  /** Absent: as the group. */
  size?: DashboardSize;
  /** What a press of a cue or a folder does (preview-rules.md P1). Absent: as the page. */
  press?: 'air' | 'preview';
}

/** What a button is for. */
export type ButtonPoint = Pick<DashboardButton, 'kind' | 'target' | 'control' | 'option' | 'by' | 'cues'>;

/** One text for what a button is for: two buttons of one cue, or of one control, share it. Never its step: that moves the same figure. */
export const pointKey = (b: ButtonPoint): string => (b.kind === 'control' ? [b.target, b.control ?? '', b.option ?? ''].join('\n') : b.kind === 'list' ? [b.target, b.option ?? '', ...(b.cues ?? [])].join('\n') : b.target);

/** What a button's state is kept by: what it points at, which other buttons of it share. Any other kind is
 *  its own, so that it neither shows nor takes away the state of a cue it points at. */
export const buttonKey = (b: Pick<DashboardButton, 'id' | 'kind' | 'target'>): string => (b.kind === 'cue' || b.kind === 'folder' ? b.target : b.id);

export interface DashboardGroup {
  id: string;
  /** May be empty. */
  name: string;
  size: DashboardSize;
  color?: DashboardColor;
  buttons: DashboardButton[];
}

export interface DashboardPage {
  id: string;
  name: string;
  /** What a press of a cue or a folder does here, where its button has no choice of its own. Absent: straight to air. */
  press?: 'preview';
  groups: DashboardGroup[];
}

/** The page's choice. A value that only a newer version knows is PREVIEW, which sends nothing. */
export const previewsFirst = (page: Pick<DashboardPage, 'press'>): boolean => page.press !== undefined;
/** Whether a press of this button goes to PREVIEW and sends nothing. What is no cue and no folder has no choice. */
export const toPreview = (page: Pick<DashboardPage, 'press'>, b: Pick<DashboardButton, 'kind' | 'press'>): boolean =>
  (b.kind === 'cue' || b.kind === 'folder') && (b.press === undefined ? previewsFirst(page) : b.press !== 'air');

/** What the minus and plus of this button do. One that a newer version chose counts nowhere: it never goes to air by itself. */
export const countsTo = (b: { counts?: string }): 'air' | 'preview' | 'newer' => (b.counts === undefined ? 'air' : b.counts === 'preview' ? 'preview' : 'newer');

/** The id of a production's first page, whoever makes it: two people who fill an empty dashboard at the
 *  same moment then made one page, and the merge keeps one. Every later page has a random id. */
export const FIRST_PAGE_ID = 'first';

/** One page, group or button without what stands in it. `parent`: what it stands in, '' for a page. */
interface Part {
  members: Record<string, unknown>;
  parent: string;
}
/** A list of pages taken apart: each level's parts by id, in reading order. */
type Level = Map<string, Part>;
type Levels = [pages: Level, groups: Level, buttons: Level];

const HOLDS = ['groups', 'buttons'] as const;

/** Null where the list is not pages, groups and buttons with an id each, once each. */
function takeApart(list: unknown): Levels | null {
  const levels: Levels = [new Map(), new Map(), new Map()];
  const read = (items: unknown, depth: number, parent: string): boolean =>
    Array.isArray(items) && items.every((item: unknown) => {
      const id = (item as { id?: unknown } | null)?.id;
      if (typeof id !== 'string' || levels[depth].has(id)) return false;
      const { [HOLDS[depth] ?? '']: held, ...members } = item as Record<string, unknown>;
      levels[depth].set(id, { members, parent });
      return depth === HOLDS.length || read(held, depth + 1, id);
    });
  return read(list ?? [], 0, '') ? levels : null;
}

/** What stands in each page or group, in order. Made once a level: 99 full pages merge while presses go on. */
function idsByParent(level: Level): Map<string, string[]> {
  const ids = new Map<string, string[]>();
  for (const [id, { parent }] of level) {
    const beside = ids.get(parent);
    if (beside) beside.push(id);
    else ids.set(parent, [id]);
  }
  return ids;
}

/** Key order is no difference: the database hands a record back with its keys in another order. */
const text = (value: unknown): string =>
  JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v) ?? '';
const same = (a: unknown, b: unknown): boolean => a === b || text(a) === text(b);

/** What a button points at is one choice, in several members. What its press does is part of it: a choice made for one
 *  cue never lands on another that somebody pointed the button at meanwhile. */
const TOGETHER: readonly string[] = ['kind', 'target', 'control', 'option', 'by', 'cues', 'press', 'counts'];

/**
 * Merge our pages onto the saved ones, from the version both started from. `lost`: something we changed
 * did not stand. Null where one of the three is not a list this build can take apart.
 */
export function mergeDashboardPages(base: unknown, ours: unknown, theirs: unknown): { pages: DashboardPage[]; lost: boolean } | null {
  const [b, o, t] = [takeApart(base), takeApart(ours), takeApart(theirs)];
  if (!b || !o || !t) return null;
  // Before anything of ours is put back: that is no order we gave.
  const ourOrder = o.map(idsByParent);
  let lost = dropPagesBothMade(b, o, t);

  // WHAT STAYS, from the buttons up: a page or group stays while anything that stays is in it.
  const kept: Levels = [new Map(), new Map(), new Map()];
  /** What must stay on a level because something on the level below it stands in it. */
  let needed = new Set<string>();
  for (const depth of [2, 1, 0]) {
    const [was, our, their] = [b[depth], o[depth], t[depth]];
    /** Whether they left a page or group out that we put something in. */
    const gone = (parent: string) => depth > 0 && b[depth - 1].has(parent) && !t[depth - 1].has(parent);
    for (const id of new Set([...their.keys(), ...our.keys()])) {
      const [w, m, s] = [was.get(id), our.get(id), their.get(id)];
      if (m && s) {
        const merged = mergePart(w, m, s, gone);
        lost ||= merged.lost;
        kept[depth].set(id, merged.part);
      } else if (!w) {
        kept[depth].set(id, (m ?? s)!);
      } else if (m) {
        // They removed it.
        if (needed.has(id)) kept[depth].set(id, m);
        else lost ||= !same(m, w);
      } else if (s && (needed.has(id) || !same(s, w))) {
        // We removed it, and they changed it or something they put in it stays.
        kept[depth].set(id, s);
        lost = true;
      }
    }
    needed = new Set([...kept[depth].values()].map((part) => part.parent));
  }

  const [wasOrder, theirOrder, keptOrder] = [b, t, kept].map((levels) => levels.map(idsByParent));
  const build = (depth: number, parent: string): Record<string, unknown>[] => {
    const inside = (levels: Map<string, string[]>[]) => levels[depth].get(parent) ?? [];
    const order = mergeOrder(inside(wasOrder), inside(ourOrder), inside(theirOrder), inside(keptOrder));
    lost ||= order.lost;
    return order.ids.map((id) => {
      const { members } = kept[depth].get(id)!;
      return depth === HOLDS.length ? members : { ...members, [HOLDS[depth]]: build(depth + 1, id) };
    });
  };
  const pages = build(0, '') as unknown as DashboardPage[];
  return { pages, lost };
}

/** A page both sides made since `base` is theirs, with the buttons of ours that it has none for, in our groups: two
 *  *Fills* give one set, and two people's first new buttons both stay. True where one of ours went. */
function dropPagesBothMade(b: Levels, o: Levels, t: Levels): boolean {
  let dropped = false;
  const inside = (level: Level, parents: readonly string[]) => [...level].filter(([, part]) => parents.includes(part.parent)).map(([id]) => id);
  for (const id of o[0].keys()) {
    if (b[0].has(id) || !t[0].has(id)) continue;
    const point = (part: Part) => `${String(part.members.kind)} ${pointKey(part.members as unknown as ButtonPoint)}`;
    const theirs = new Set(inside(t[2], inside(t[1], [id])).map((x) => point(t[2].get(x)!)));
    const groups = inside(o[1], [id]);
    const buttons = inside(o[2], groups);
    const adds = new Set(buttons.filter((x) => !b[2].has(x) && !t[2].has(x) && !theirs.has(point(o[2].get(x)!))));
    const stays = new Set([...adds].map((x) => o[2].get(x)!.parent));
    // Anything else of ours goes with our page: its name, a group's or a button's own, one of theirs that we have not.
    const differs = (depth: number, ids: readonly string[]) => ids.some((x) => t[depth].has(x) && !same(o[depth].get(x), t[depth].get(x)));
    dropped ||= differs(0, [id]) || differs(1, groups) || differs(2, buttons) || buttons.some((x) => !adds.has(x) && !t[2].has(x))
      || inside(t[2], groups).some((x) => !o[2].has(x));
    const held = [[id], groups.filter((x) => !stays.has(x)), buttons.filter((x) => !adds.has(x))];
    held.forEach((ids, depth) => {
      for (const x of ids) {
        const saved = t[depth].get(x);
        if (saved) o[depth].set(x, saved);
        // Made there, so not theirs either. One from before that we moved there is judged as any other.
        else if (!b[depth].has(x)) o[depth].delete(x);
      }
    });
  }
  return dropped;
}

/** One page, group or button that both sides still have. */
function mergePart(was: Part | undefined, ours: Part, theirs: Part, gone: (parent: string) => boolean): { part: Part; lost: boolean } {
  let lost = false;
  const members = { ...theirs.members };
  const differs = (key: string, a: Part, c: Part | undefined) => !same(a.members[key], c?.members[key]);
  for (const key of new Set([...Object.keys(was?.members ?? {}), ...Object.keys(ours.members), ...Object.keys(theirs.members)])) {
    const keys = TOGETHER.includes(key) ? TOGETHER : [key];
    if (!keys.some((k) => differs(k, ours, was)) || !keys.some((k) => differs(k, ours, theirs))) continue;
    if (keys.some((k) => differs(k, theirs, was))) lost = true;
    else if (ours.members[key] === undefined) delete members[key];
    else members[key] = ours.members[key];
  }
  let { parent } = theirs;
  if (ours.parent !== was?.parent && ours.parent !== theirs.parent) {
    if (theirs.parent !== was?.parent || gone(ours.parent)) lost = true;
    else ({ parent } = ours);
  }
  return { part: { members, parent }, lost };
}

/** The order of what stands in one page or group: theirs, or ours where they left theirs alone, with
 *  what only we put there after what it followed. */
function mergeOrder(base: string[], ours: string[], theirs: string[], kept: string[]): { ids: string[]; lost: boolean } {
  const stays = new Set(kept);
  const common = (list: string[]) => list.filter((id) => stays.has(id) && base.includes(id) && ours.includes(id) && theirs.includes(id));
  const [was, mine, saved] = [common(base), common(ours), common(theirs)];
  const reordered = !same(mine, was) && !same(mine, saved);
  const lost = reordered && !same(saved, was);
  let next = 0;
  const ids = theirs.filter((id) => stays.has(id)).map((id) => (reordered && !lost && mine.includes(id) ? mine[next++] : id));
  ours.forEach((id, at) => {
    if (!stays.has(id) || ids.includes(id)) return;
    const before = ours.slice(0, at).reverse().find((prev) => ids.includes(prev));
    const after = ours.slice(at).find((later) => ids.includes(later));
    ids.splice(before !== undefined ? ids.indexOf(before) + 1 : after !== undefined ? ids.indexOf(after) : ids.length, 0, id);
  });
  return { ids, lost };
}
