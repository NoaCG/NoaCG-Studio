// ARRANGING THE PAGES OF BUTTONS (docs/work-specs/dashboard-pages/board-rules.md B5 and B6): each edit
// as a function from the pages to the pages after it. The page runs one on the newest saved pages, never
// on those it drew, so an edit whose page, group or button is gone answers null and nothing is written.
//
// Ids are kept wherever a thing moves and never used twice, or the merge of two people's edits
// (./dashboardPages.ts) would take one thing for two.
//
// Pure: runs in Node (scripts/dashboard-edit.test.mjs).

import { FIRST_PAGE_ID, mergeDashboardPages, previewsFirst, type ButtonPoint, type DashboardButton, type DashboardGroup, type DashboardPage } from './dashboardPages.ts';
import { folderMode, membersByFolder } from './showFolders.ts';
import { controlReadOnly, readLocked } from './controlCue.ts';
import type { ShowCue, ShowFolder } from './shows';

export type Pages = readonly DashboardPage[];
/** Null: what it changes is not there any more. */
export type PagesEdit = (pages: Pages) => DashboardPage[] | null;
type NewId = () => string;

/** Earlier (-1) or later (1) among those beside it. */
export type Step = -1 | 1;

const newGroup = (id: string, name = ''): DashboardGroup => ({ id, name, size: 'N', buttons: [] });
/** The size once these are its first buttons (quick-rules.md Q10): a graphic's controls start Small. Large was chosen. */
const startSize = (group: DashboardGroup, first: readonly ButtonPoint[]): DashboardGroup['size'] =>
  group.size === 'N' && !group.buttons.length && first.length > 0 && first.every((p) => p.kind === 'control') ? 'S' : group.size;

/** The name, or the first "Page n" that no page has. */
const freeName = (pages: Pages): string => {
  let n = pages.length + 1;
  while (pages.some((p) => p.name === `Page ${n}`)) n += 1;
  return `Page ${n}`;
};

export const hasButtons = (pages: Pages): boolean => pages.some((p) => p.groups.some((g) => g.buttons.length > 0));

/** The page to show when `open` is gone: the one now in its place, or the last. `was`: the ids in order when it was last there. */
export function nearestPage(pages: Pages, open: string | null, was: readonly string[]): string | null {
  if (pages.some((p) => p.id === open)) return open;
  const at = open === null ? -1 : was.indexOf(open);
  if (at < 0) return pages[0]?.id ?? null;
  const there = (id: string) => pages.some((p) => p.id === id);
  return was.slice(at + 1).find(there) ?? was.slice(0, at).reverse().find(there) ?? pages[0]?.id ?? null;
}

const inPlace = <T extends { id: string }>(list: readonly T[], id: string, change: (item: T) => T | null): T[] | null => {
  const at = list.findIndex((x) => x.id === id);
  if (at < 0) return null;
  const next = change(list[at]);
  return next && list.map((x, i) => (i === at ? next : x));
};
const stepped = <T extends { id: string }>(list: readonly T[], id: string, by: Step): T[] | null => {
  const at = list.findIndex((x) => x.id === id);
  if (at < 0 || !list[at + by]) return null;
  const next = [...list];
  [next[at], next[at + by]] = [next[at + by], next[at]];
  return next;
};
const putBefore = <T extends { id: string }>(list: readonly T[], item: T, before: string | null): T[] => {
  const at = list.findIndex((x) => x.id === before);
  return at < 0 ? [...list, item] : [...list.slice(0, at), item, ...list.slice(at)];
};
/** `patch` over `item`; a member set to undefined goes, so that nothing is saved for it. */
const patched = <T extends object, P extends Partial<T>>(item: T, patch: P): T =>
  Object.fromEntries(Object.entries({ ...item, ...patch }).filter(([, v]) => v !== undefined)) as T;

/** The page and group a group's or a button's id is in. */
const pageOfGroup = (pages: Pages, groupId: string) => pages.find((p) => p.groups.some((g) => g.id === groupId));
const groupOfButton = (pages: Pages, buttonId: string) => pages.flatMap((p) => p.groups).find((g) => g.buttons.some((b) => b.id === buttonId));

const editGroup = (pages: Pages, groupId: string, change: (g: DashboardGroup) => DashboardGroup | null): DashboardPage[] | null => {
  const page = pageOfGroup(pages, groupId);
  return page ? inPlace(pages, page.id, (p) => {
    const groups = inPlace(p.groups, groupId, change);
    return groups && { ...p, groups };
  }) : null;
};
const editButtons = (pages: Pages, buttonId: string, change: (buttons: DashboardButton[]) => DashboardButton[] | null): DashboardPage[] | null => {
  const group = groupOfButton(pages, buttonId);
  return group ? editGroup(pages, group.id, (g) => {
    const buttons = change(g.buttons);
    return buttons && { ...g, buttons };
  }) : null;
};

/** After `after`, or last where that is gone; the first page of all is `first`. */
export const addPage = (after: string | null, id: string, newId: NewId): PagesEdit => (pages) => {
  const page: DashboardPage = { id: pages.length ? id : FIRST_PAGE_ID, name: pages.length ? freeName(pages) : 'Page 1', groups: [newGroup(newId())] };
  const at = pages.findIndex((p) => p.id === after);
  // It does with a press what the page it is made beside does.
  if (at >= 0 && pages[at].press !== undefined) page.press = pages[at].press;
  return at < 0 ? [...pages, page] : [...pages.slice(0, at + 1), page, ...pages.slice(at + 1)];
};
export const renamePage = (pageId: string, name: string): PagesEdit => (pages) => inPlace(pages, pageId, (p) => ({ ...p, name }));
/** What a press does on this page, for the buttons with no choice of their own (preview-rules.md P6). */
export const setPress = (pageId: string, first: boolean): PagesEdit => (pages) => inPlace(pages, pageId, (p) => (previewsFirst(p) === first ? null : patched(p, { press: first ? 'preview' : undefined })));
export const stepPage = (pageId: string, by: Step): PagesEdit => (pages) => stepped(pages, pageId, by);
export const removePage = (pageId: string): PagesEdit => (pages) => (pages.some((p) => p.id === pageId) ? pages.filter((p) => p.id !== pageId) : null);

export const addGroup = (pageId: string, id: string): PagesEdit => (pages) =>
  inPlace(pages, pageId, (p) => ({ ...p, groups: [...p.groups, newGroup(id, `Group ${p.groups.length + 1}`)] }));
export const patchGroup = (groupId: string, patch: Partial<Pick<DashboardGroup, 'name' | 'size' | 'color'>>): PagesEdit => (pages) =>
  editGroup(pages, groupId, (g) => patched(g, patch));
/** No button of the group has a size of its own any more. */
export const sameSize = (groupId: string): PagesEdit => (pages) =>
  editGroup(pages, groupId, (g) => ({ ...g, buttons: g.buttons.map((b) => patched(b, { size: undefined })) }));
export const stepGroup = (groupId: string, by: Step): PagesEdit => (pages) => {
  const page = pageOfGroup(pages, groupId);
  return page ? inPlace(pages, page.id, (p) => {
    const groups = stepped(p.groups, groupId, by);
    return groups && { ...p, groups };
  }) : null;
};
/** Without the group; a page left with none gets an empty one. */
const withoutGroup = (pages: Pages, groupId: string, newId: NewId): DashboardPage[] =>
  pages.map((p) => {
    if (!p.groups.some((g) => g.id === groupId)) return p;
    const groups = p.groups.filter((g) => g.id !== groupId);
    return { ...p, groups: groups.length ? groups : [newGroup(newId())] };
  });
export const removeGroup = (groupId: string, newId: NewId): PagesEdit => (pages) => (pageOfGroup(pages, groupId) ? withoutGroup(pages, groupId, newId) : null);
export const groupToPage = (groupId: string, pageId: string, newId: NewId): PagesEdit => (pages) => {
  const group = pageOfGroup(pages, groupId)?.groups.find((g) => g.id === groupId);
  return group ? inPlace(withoutGroup(pages, groupId, newId), pageId, (p) => ({ ...p, groups: [...p.groups, group] })) : null;
};

export const addButton = (groupId: string, point: ButtonPoint, id: string): PagesEdit => (pages) =>
  editGroup(pages, groupId, (g) => ({ ...g, size: startSize(g, [point]), buttons: [...g.buttons, { id, ...point }] }));
/** A group to be made: a graphic's name and its controls. */
export interface GroupOf { name: string; points: readonly ButtonPoint[] }

/** A new group of these buttons, last on the page, or in the place of `into` while that one has none. */
export const addGroupOf = (pageId: string, { name, points }: GroupOf, into: string | null, newId: NewId): PagesEdit => (pages) => {
  const buttons = points.map((point) => ({ id: newId(), ...point }));
  const started = (group: DashboardGroup) => ({ ...group, name, size: startSize(group, points), buttons });
  return inPlace(pages, pageId, (p) => {
    const empty = p.groups.find((g) => g.id === into && g.buttons.length === 0);
    return { ...p, groups: empty ? p.groups.map((g) => (g === empty ? started(g) : g)) : [...p.groups, started(newGroup(newId()))] };
  });
};
/** The same onto the page `open` was, or the nearest, for a press away from the board; a first page where there is none. */
export const putGroup = (open: string | null, group: GroupOf, newId: NewId): PagesEdit => (pages) => {
  const page = nearestPage(pages, open, []);
  return addGroupOf(page ?? FIRST_PAGE_ID, group, null, newId)(page ? pages : [{ id: FIRST_PAGE_ID, name: 'Page 1', groups: [] }]);
};
/** The button is for something else now. Its place, size and colour stay. */
export const pointButton = (buttonId: string, point: ButtonPoint): PagesEdit => (pages) =>
  editButtons(pages, buttonId, (buttons) => inPlace(buttons, buttonId, (b) => patched(b, { control: undefined, option: undefined, by: undefined, cues: undefined, ...point })));
export const patchButton = (buttonId: string, patch: Partial<Pick<DashboardButton, 'color' | 'size' | 'by' | 'cues' | 'press'>>): PagesEdit => (pages) =>
  editButtons(pages, buttonId, (buttons) => inPlace(buttons, buttonId, (b) => patched(b, patch)));
export const stepButton = (buttonId: string, by: Step): PagesEdit => (pages) => editButtons(pages, buttonId, (buttons) => stepped(buttons, buttonId, by));
export const removeButton = (buttonId: string): PagesEdit => (pages) => editButtons(pages, buttonId, (buttons) => buttons.filter((b) => b.id !== buttonId));
/** Last in another page's first group. */
export const buttonToPage = (buttonId: string, pageId: string): PagesEdit => (pages) => {
  const button = groupOfButton(pages, buttonId)?.buttons.find((b) => b.id === buttonId);
  const to = pages.find((p) => p.id === pageId)?.groups[0]?.id;
  const without = button && to ? removeButton(buttonId)(pages) : null;
  return without && editGroup(without, to!, (g) => ({ ...g, buttons: [...g.buttons, button!] }));
};

/** Into a group of any page, before `before`, or last where that is null or gone. */
export const moveButton = (buttonId: string, groupId: string, before: string | null): PagesEdit => (pages) => {
  const button = groupOfButton(pages, buttonId)?.buttons.find((b) => b.id === buttonId);
  const without = button && removeButton(buttonId)(pages);
  return without ? editGroup(without, groupId, (g) => ({ ...g, buttons: putBefore(g.buttons, button!, before) })) : null;
};
/** To a place among the groups of any page, as `moveButton`. */
export const moveGroup = (groupId: string, pageId: string, before: string | null, newId: NewId): PagesEdit => (pages) => {
  const from = pageOfGroup(pages, groupId);
  const group = from?.groups.find((g) => g.id === groupId);
  if (!group) return null;
  return inPlace(from!.id === pageId ? pages : withoutGroup(pages, groupId, newId), pageId, (p) => ({ ...p, groups: putBefore(p.groups.filter((g) => g.id !== groupId), group, before) }));
};

export interface Fill {
  edit: PagesEdit;
  /** How many cues have no button after it: those of a kind that this version cannot read. */
  left: number;
}
/** Whether a cue can be a button (clip-rules.md C5). A locked message can: its press says why it does not go. */
export const isBoardCue = (cue: ShowCue): boolean => !controlReadOnly(cue) || readLocked(cue.control) !== null;

/** Whether a folder can be a button (folder-rules.md F1): each press on a One-by-one folder would take another cue. */
export const isBoardFolder = (folder: Pick<ShowFolder, 'mode'>): boolean => folderMode(folder) !== 'manual';

/** B6: the rundown's cues as buttons, a group for each folder that has any, its own button first, then the other ones.
 *  Last come `controls`: a group for each graphic that has controls of its own (quick-rules.md Q7).
 *  Two people's Fill at one moment names the page alike, and the merge keeps the saved one. */
export function fillFromRundown(cues: readonly ShowCue[], folders: readonly ShowFolder[] | undefined, open: string | null, newId: NewId, controls: readonly GroupOf[] = []): Fill {
  const usable = cues.filter(isBoardCue);
  const byFolder = membersByFolder(usable, folders);
  const inFolder = new Set([...byFolder.values()].flat().map((c) => c.id));
  const byId = new Map((folders ?? []).map((f) => [f.id, f]));
  const group = (name: string, members: readonly ShowCue[], folder?: ShowFolder): DashboardGroup => ({
    ...newGroup(newId(), name),
    buttons: [
      ...(folder && isBoardFolder(folder) ? [{ id: newId(), kind: 'folder' as const, target: folder.id }] : []),
      ...members.map((c) => ({ id: newId(), kind: 'cue' as const, target: c.id })),
    ],
  });
  const others = usable.filter((c) => !inFolder.has(c.id));
  // The map is in the order each folder's first member stands in the rundown.
  const groups = [...byFolder].filter(([, members]) => members.length > 0).map(([id, members]) => group(byId.get(id)?.name ?? '', members, byId.get(id)));
  if (others.length) groups.push(group(groups.length ? 'Other cues' : 'Cues', others));
  for (const { name, points } of controls) {
    const made = newGroup(newId(), name);
    groups.push({ ...made, size: startSize(made, points), buttons: points.map((point) => ({ id: newId(), ...point })) });
  }
  return {
    left: cues.length - usable.length,
    edit: (pages) => {
      if (hasButtons(pages) || !groups.length) return null;
      if (!pages.length) return [{ id: FIRST_PAGE_ID, name: 'Page 1', groups }];
      return inPlace(pages, pages.some((p) => p.id === open) ? open! : pages[0].id, (p) => ({ ...p, groups }));
    },
  };
}

// ── UNDO AND REDO OF ONE ARRANGE ─────────────────────────────────────────────

/** One edit of this Arrange: the pages it found and what it made of them. */
export interface PagesStep {
  was: Pages;
  now: Pages;
}

/** The edit that takes `step` back on the newest pages. What somebody else changed since stays theirs;
 *  `lost()` says whether something of the step was not taken back for that. */
export function takeBack(step: PagesStep): { edit: PagesEdit; lost: () => boolean } {
  let lost = false;
  return {
    edit: (pages) => {
      const merged = mergeDashboardPages(step.now, step.was, pages);
      lost = !merged || merged.lost;
      return merged?.pages ?? null;
    },
    lost: () => lost,
  };
}
