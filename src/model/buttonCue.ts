// A CUE MADE WITH ITS BUTTON (docs/work-specs/dashboard-pages/new-button-rules.md N2 to N5): what a new button makes, and
// what Undo takes away and puts back of it. The writes are in ./shows.ts (`makeCueButtons`, `takeBackDashboard`), each of
// them one write of the whole show, so there is never a button here whose cue was not saved.
//
// Pure: runs in Node (scripts/button-cue.test.mjs).

import type { PagesStep } from './dashboardEdit';
import type { DashboardPage } from './dashboardPages';
import type { ControlRecord } from './controlCue';
import type { OgrafItemData, OgrafPlace } from './ografItem';
import type { PlayoutItem, Show, ShowCue, ShowFolder } from './shows';
import { pinnedItemsOf } from './profile.ts';
import { readResultCues } from './resultCues.ts';

export type PickedItem = Omit<PlayoutItem, 'id' | 'layer'> & { layer?: number };

/** What a new button is of. Each is an entry of the rundown's own + Add. */
export type NewCue =
  | { kind: 'graphic'; sourceId: string }
  | { kind: 'control'; label: string; control: ControlRecord }
  | { kind: 'items'; items: readonly PickedItem[]; output?: { channel: number; layer: number } }
  | { kind: 'ograf'; graphic: { id: string; name?: string; manifest: OgrafItemData['manifest']; place?: OgrafPlace } };

/** What a step made besides its buttons, and while it is taken back, what went. */
export interface MadeCues {
  cues: string[];
  /** Server items that were new to the show. */
  items: string[];
  gone?: { cues: { cue: ShowCue; after: string | null }[]; items: PlayoutItem[]; folders: ShowFolder[] };
}
export interface MadeStep extends PagesStep {
  made?: MadeCues;
}

/** A cue that Undo left in the rundown. */
export interface CueStays {
  label: string;
  why: string;
}

/** What else uses the cue, or null. `pages`: as they are without the button. */
export function cueUsed(show: Pick<Show, 'profile' | 'resultCues' | 'cues'>, pages: readonly DashboardPage[], cueId: string): string | null {
  if (pages.some((p) => p.groups.some((g) => g.buttons.some((b) => (b.kind === 'cue' && b.target === cueId) || (b.kind === 'list' && b.cues?.includes(cueId)))))) return 'another button uses it';
  if (pinnedItemsOf(show.profile).some((p) => p.kind === 'cue' && p.id === cueId)) return 'it is pinned';
  if (show.cues?.find((c) => c.id === cueId)?.hotkey) return 'it has a shortcut';
  if (Object.values(readResultCues(show.resultCues)).includes(cueId)) return 'a question uses it';
  return null;
}

/** The graphic or item of the show that would go with the cue: the rundown is the only list of what a show holds. */
export function goesWith(show: Pick<Show, 'cues' | 'graphics' | 'playoutItems'>, cueId: string): { id: string; name: string } | null {
  const cue = show.cues?.find((c) => c.id === cueId);
  if (!cue?.sourceId || show.cues!.some((c) => c.id !== cueId && c.sourceId === cue.sourceId)) return null;
  return show.graphics.find((g) => g.id === cue.sourceId) ?? show.playoutItems?.find((i) => i.id === cue.sourceId) ?? null;
}

/** Take the cues of `made` out of `show`, but for those that something still needs. Folders are left to the writer. */
export function takeOutMade(show: Show, made: MadeCues, held: (cueId: string) => string | null): { gone: NonNullable<MadeCues['gone']>; stays: CueStays[] } {
  const gone: NonNullable<MadeCues['gone']> = { cues: [], items: [], folders: [] };
  const stays: CueStays[] = [];
  for (const id of made.cues) {
    const cues = show.cues ?? [];
    const at = cues.findIndex((c) => c.id === id);
    // Somebody removed it since.
    if (at < 0) continue;
    const cue = cues[at];
    const source = goesWith(show, id);
    const own = !!source && made.items.includes(source.id);
    const why = held(id) ?? cueUsed(show, show.dashboardPages ?? [], id) ?? (source && !own ? `it is the last cue of ${source.name}` : null);
    if (why) {
      stays.push({ label: cue.label, why });
      continue;
    }
    gone.cues.push({ cue: structuredClone(cue), after: cues[at - 1]?.id ?? null });
    show.cues = cues.filter((c) => c.id !== id);
    if (own) {
      gone.items.push(structuredClone(show.playoutItems!.find((i) => i.id === source.id)!));
      show.playoutItems = show.playoutItems!.filter((i) => i.id !== source.id);
    }
    const folder = cue.folderId && !show.cues.some((c) => c.folderId === cue.folderId) ? show.folders?.find((f) => f.id === cue.folderId) : undefined;
    if (folder) gone.folders.push(structuredClone(folder));
  }
  return { gone, stays };
}

/** The same cues back with what was typed into them, in the folder and after the cue they stood by. Or why not. */
export function putBackMade(show: Show, { gone }: MadeCues): string | null {
  if (!gone) return null;
  for (const item of gone.items) if (!show.playoutItems?.some((i) => i.id === item.id)) show.playoutItems = [...(show.playoutItems ?? []), structuredClone(item)];
  // The last to go comes back first, so each finds the one it stood after.
  for (const { cue, after } of [...gone.cues].reverse()) {
    if (show.cues?.some((c) => c.id === cue.id)) continue;
    if (cue.sourceId && !show.graphics.some((g) => g.id === cue.sourceId) && !show.playoutItems?.some((i) => i.id === cue.sourceId)) return `${cue.label} cannot come back: what it plays was removed.`;
    const folder = cue.folderId && !show.folders?.some((f) => f.id === cue.folderId) ? gone.folders.find((f) => f.id === cue.folderId) : undefined;
    if (folder) show.folders = [...(show.folders ?? []), structuredClone(folder)];
    const cues = show.cues ?? [];
    const at = cues.findIndex((c) => c.id === after);
    show.cues = at < 0 && after !== null ? [...cues, structuredClone(cue)] : [...cues.slice(0, at + 1), structuredClone(cue), ...cues.slice(at + 1)];
  }
  return null;
}
