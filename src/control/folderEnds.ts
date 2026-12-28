// THE MESSAGE THAT ENDS A FOLDER ON EVERY PAGE (#4862; docs/work-specs/live-publishing/evidence/fix-4862.md).
//
// An All-together folder's delayed members wait in the page that pressed Take. Out on that folder, or
// All out, pressed on another page tells that page through the rows it writes anyway: each `stop` and
// cleared marker carries `ends`, and the graphics the folder may still send get a `stop` too, so a
// page that never hears the message is refused by the server, its revision being old (F5).
//
// The other half is `seen`: every Take's marker names the ending presses its page knew of, so a page
// that tries a refused `stop` again can tell a member of the old run from a new Take (F8).

import type { ControlSendItem } from './hostedControl';
import type { ShowCue, ShowFolder } from '../model/shows';
import { folderMode, togetherDelayMs } from '../model/showFolders.ts';
import { isServerCue } from '../model/controlCue.ts';
import { uuid } from '../model/id.ts';

export interface FolderEnds {
  /** The folder that is over, or every one of them (All out). */
  of: string;
  /** One id per press. */
  id: string;
  /** The graphic was off as far as the page knew: the lists leave the Out out (F11). */
  idle?: true;
}

export const ALL_FOLDERS = 'all';
/** How many ending presses a Take names. */
const SEEN_MAX = 8;

export const newEnds = (of: string): FolderEnds => ({ of, id: uuid().slice(0, 13) });

export function readEnds(msg: unknown): FolderEnds | null {
  const ends = (msg as { ends?: Partial<FolderEnds> } | null)?.ends;
  return ends && typeof ends === 'object' && typeof ends.of === 'string' && typeof ends.id === 'string' ? (ends as FolderEnds) : null;
}

const readSeen = (msg: unknown): readonly string[] => {
  const seen = (msg as { seen?: unknown } | null)?.seen;
  return Array.isArray(seen) ? seen.filter((id): id is string => typeof id === 'string') : [];
};

/** Whether a Take of the folder can leave members waiting in its page (F3): one with a delay, or
 *  anything beside a server clip, which goes first. */
export function canWait(folder: ShowFolder, members: readonly ShowCue[]): boolean {
  return folderMode(folder) === 'together' && members.length > 0 && (members.some((c) => togetherDelayMs(c) > 0) || (members.length > 1 && members.some(isServerCue)));
}

/** The rows of an Out, saying what they end. */
export function withEnds(batches: ControlSendItem[][], ends: FolderEnds | null): ControlSendItem[][] {
  if (!ends) return batches;
  return batches.map((batch) => batch.map((item) => (item.msg.t === 'stop' || item.msg.t === 'cue' ? { ...item, msg: { ...item.msg, ends } } : item)));
}

/** What one page knows of ending presses. */
export function createEndsBook() {
  const known: string[] = [];
  const rows = new Map<string, number>();
  const takes = new Map<string, readonly string[]>();
  const learn = (id: string): boolean => {
    if (known.includes(id)) return false;
    known.push(id);
    // Longer than what a Take names: a replay of an older press still counts once.
    if (known.length > 64) known.shift();
    return true;
  };
  return {
    /** This page's own ending press. */
    made: (ends: FolderEnds) => void learn(ends.id),
    /** Rows of the log or its fast road, in order: the ending presses of other pages heard for the
     *  first time. */
    hear(items: readonly { graphic: string; msg: unknown }[], own: (msg: unknown) => boolean): FolderEnds[] {
      const fresh: FolderEnds[] = [];
      for (const { graphic, msg } of items) {
        rows.set(graphic, (rows.get(graphic) ?? 0) + 1);
        const { t, cue } = msg as { t?: unknown; cue?: unknown };
        if (t === 'cue' && cue) takes.set(graphic, readSeen(msg));
        const ends = readEnds(msg);
        if (ends && !own(msg) && learn(ends.id)) fresh.push(ends);
      }
      return fresh;
    },
    /** What a Take sent now names; nothing in a production where no press ended a folder. */
    seen: (): readonly string[] => known.slice(-SEEN_MAX),
    /** How many rows of a graphic were heard: it moves when the log says more of it. */
    rowsOf: (graphic: string): number => rows.get(graphic) ?? 0,
    /** Whether the graphic's newest Take was sent by a page that knew of this press. */
    takenAfter: (graphic: string, ends: FolderEnds): boolean => takes.get(graphic)?.includes(ends.id) ?? false,
  };
}

/** What an All out sends to end the folders of every page: the graphics they may still send, and the
 *  message its rows carry. `missed`: it did not arrive whole, so the next All out sends it all again. */
export interface Ending {
  graphics: string[];
  ends: FolderEnds;
  missed: () => void;
}
