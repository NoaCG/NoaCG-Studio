// A FOLDER ON AIR (docs/CLIP_PLAYBACK_PLAN.md §6.6, phase 4): every state a folder's header - or a
// hardware button standing for it (https://github.com/NoaCG/NoaCG-Studio/issues/809) - lights, as plain data
// from one function.
//
// It reads what the verbs read and nothing that moves with the clock: the store's OWNERSHIP part
// (./serverState.ts) for the server cues and the page's `liveCue` for the graphics, never the TIMING
// part. So a reading that only moves a clip's position hands the page the same object as before, and
// the page does not re-render twice a second (plan §10, §18 case 15).
//
// Plain functions over plain data that import nothing but types and `.ts` runtime modules, so
// scripts/server-playout.test.mjs runs them in Node without a browser.

import type { PlayoutItem, ShowCue, ShowFolder } from '../model/shows';
import { folderMode, membersByFolder } from '../model/showFolders.ts';
import { effectiveEnd } from './cuePlayback.ts';
import { serverCueLive } from './serverPlayout.ts';
import { ografSure } from './ografCues.ts';
import { slotRun, type ServerOwnership } from './serverState.ts';
import { slotAddress } from './playoutSlots.ts';
import { isControlCue, isGraphicCue, isServerCue } from '../model/controlCue.ts';
import { onlyPressed } from '../model/onlyPressed.ts';
import { said } from './practiceWords.ts';

export interface FolderAir {
  mode: ShowFolder['mode'];
  /** Every cue of the folder, across the runs of a split one. */
  total: number;
  /** Those that can be on air: a message to a device never is (D8), so no count of what is up names it. */
  holds: number;
  /** Its cues on air now, in rundown order, by the same rule every row's ON AIR follows. */
  onAir: readonly string[];
  /** How many of those are outside the folder's order (model/onlyPressed.ts): a press took them, not the
   *  folder, so they do not turn its Take into an Out. Absent when none. */
  extra?: number;
  /** Of those, the graphics up on this page only, before the first publish (D12); absent when none. */
  upHere?: number;
  /** Of those, the cues up in an OBS scene that is not on program; absent when none. */
  offProgram?: readonly string[];
  /** Of those, the cues only loaded or not confirmed on an OGraf server; absent when none. */
  unsure?: readonly string[];
  /** `partial`: All together with only part of it up. A One-by-one or Play-through folder with any of
   *  it up is `on`. */
  lit: 'off' | 'on' | 'partial';
  /** Play through: how many files still follow the one on air on its slot. */
  following: number;
  /** Play through: its run never ends by itself - Loop the folder, a last file that loops, or a
   *  single clip taken to loop. */
  looping: boolean;
  /** Play through, while up: where it plays, `2-10`. */
  slot?: string;
  /** Play through: its run stopped when NoaCG Bridge restarted, and what the server had queued
   *  plays by the server's own rule. */
  stopped: boolean;
}

export interface FolderAirInput {
  folders: readonly ShowFolder[];
  cues: readonly ShowCue[];
  items: readonly PlayoutItem[];
  /** The store's OWNERSHIP part. There is deliberately no timing input. */
  ownership: ServerOwnership;
  /** Which cue is on air on each graphic's layer, by graphic name. */
  liveCue: Readonly<Record<string, string>>;
  graphicName: (cue: ShowCue) => string | null;
  /** The production is published, so a graphic's Take reaches air. False, a graphic that is up plays
   *  on this page only and is counted in `upHere`. Absent reads as published. */
  graphicsAir?: boolean;
}

/** Whether one cue is on air: a server cue by what this page has up on the server, a graphic by its
 *  layer's live cue. */
export function cueOnAir(cue: ShowCue, input: Pick<FolderAirInput, 'items' | 'ownership' | 'liveCue' | 'graphicName'>): boolean {
  // A control cue sends once and is never on air (docs/work-specs/osc-control-cues/spec.md D8).
  if (isControlCue(cue)) return false;
  if (isServerCue(cue)) return serverCueLive(input.ownership.onAir, input.items.find((i) => i.id === cue.sourceId) ?? null, cue);
  const graphic = input.graphicName(cue);
  return !!graphic && input.liveCue[graphic] === cue.id;
}

/** Every folder that reads as present, by id; a folder no cue names has no entry. */
export function folderAir(input: FolderAirInput): Readonly<Record<string, FolderAir>> {
  const out: Record<string, FolderAir> = {};
  const byFolder = membersByFolder(input.cues, input.folders);
  for (const folder of input.folders) {
    const members = byFolder.get(folder.id);
    if (!members || out[folder.id]) continue;
    const onAir = members.filter((c) => cueOnAir(c, input));
    let following = 0;
    let looping = false;
    let slot: string | undefined;
    const mode = folderMode(folder);
    if (mode === 'through') {
      for (const cue of onAir) {
        const item = input.items.find((i) => i.id === cue.sourceId);
        const live = item ? input.ownership.onAir[item.id] : undefined;
        if (!item || item.kind !== 'media' || !live || onlyPressed(cue)) continue;
        const run = slotRun(input.ownership, live, effectiveEnd(cue, item));
        following = run.following;
        looping = run.loops;
        slot = slotAddress(live.slot);
      }
    }
    // A cue outside the folder's order counts while it is up, and is not missed while it is not.
    const holds = members.filter((c) => !isControlCue(c) && (!onlyPressed(c) || onAir.includes(c))).length;
    const lit = !onAir.length ? 'off' : mode === 'together' && onAir.length < holds ? 'partial' : 'on';
    const ids = new Set(members.map((c) => c.id));
    const stopped = mode === 'through' && input.ownership.unidentified.some((u) => u.sequenceStopped && !!u.cueId && ids.has(u.cueId));
    const extra = onAir.filter(onlyPressed).length;
    const upHere = input.graphicsAir === false ? onAir.filter(isGraphicCue).length : 0;
    const offProgram = onAir.filter((c) => isServerCue(c) && input.ownership.onAir[c.sourceId]?.offProgram).map((c) => c.id);
    const unsure = onAir.filter((c) => isServerCue(c) && !ografSure(input.ownership.onAir[c.sourceId])).map((c) => c.id);
    out[folder.id] = { mode, total: members.length, holds, onAir: onAir.map((c) => c.id), ...(extra ? { extra } : {}), ...(upHere ? { upHere } : {}), ...(offProgram.length ? { offProgram } : {}), ...(unsure.length ? { unsure } : {}), lit, following, looping, ...(slot ? { slot } : {}), stopped };
  }
  return out;
}

/** Whether the folder itself is up: a cue of its order is, not only one that a press took. */
export const folderOrderUp = (air: FolderAir | undefined): boolean => (air?.onAir.length ?? 0) > (air?.extra ?? 0);

const cues = (n: number) => `${n} cue${n === 1 ? '' : 's'}`;

/**
 * What a folder's header says about air, in the tag's words and its tooltip's, or null for nothing:
 * `ON AIR`, `2 OF 3 ON AIR` for part of an All-together folder, `2 ON AIR` for a One-by-one folder,
 * and `NOT TAKEN` when the last Take of it put nothing up (`missed` of its cues failed), so a
 * collapsed folder never hides a failure.
 */
export function folderAirWords(air: FolderAir | undefined, missed: number): FolderWords | null {
  const words = airWords(air, missed);
  return words && { ...words, tag: said(words.tag), title: said(words.title) };
}

interface FolderWords { tag: string; tone: 'air' | 'part' | 'miss' | 'up' | 'off' | 'unsent'; title: string }

function airWords(air: FolderAir | undefined, missed: number): FolderWords | null {
  if (!air) return null;
  const up = air.onAir.length;
  if (!up) return missed ? { tag: 'NOT TAKEN', tone: 'miss', title: 'The last Take of this folder put nothing on air. Each cue says why.' } : null;
  // Before the first publish a graphic plays on this page only (playout-workflow-simplification
  // D12). A folder with only such graphics up reads UP, as their rows do. Once anything in it airs
  // (a server cue does either way) it keeps its usual short ON AIR words, which leave the folder's
  // name the room it had, and the tooltip says how many are only up here.
  // Cues up in an OBS scene that is not on program read the same way: said in the tag when nothing of
  // the folder airs, in the tooltip when something does.
  const off = air.offProgram?.length ?? 0;
  const local = Math.min(air.upHere ?? 0, up);
  const here = `${cues(local)} up on this page only: the production is not published.`;
  if (local === up) {
    const tag = air.mode === 'together' && up < air.holds ? `${up} OF ${air.holds} UP` : air.mode === 'manual' ? `${up} UP` : 'UP';
    return { tag, tone: 'up', title: here };
  }
  const offHere = `${cues(off)} up in an OBS scene that is not on program.`;
  if (off && local + off === up) return { tag: 'Scene not on program', tone: 'off', title: local ? `${offHere} ${here}` : offHere };
  // A cue only loaded or not confirmed on an OGraf server is never counted as on air, as in its row.
  const unsure = air.unsure?.length ?? 0;
  const rest = [...(local ? [here] : []), ...(off ? [offHere] : []), ...(unsure ? [`${cues(unsure)} may be on air. Look at the output.`] : [])];
  if (unsure && local + off + unsure === up) return { tag: 'May be on air', tone: 'unsent', title: rest.join(' ') };
  const words = onAirWords(air, up - off - unsure);
  return { ...words, title: [words.title, ...rest].join(' ') };
}

/** A folder's words while something of it is on air: `up` of its cues are. */
function onAirWords(air: FolderAir, up: number): { tag: string; tone: 'air' | 'part'; title: string } {
  if (air.mode === 'through' && up > (air.extra ?? 0)) {
    const where = air.slot ?? 'its slot';
    const title = air.looping
      ? `Plays through on ${where} and starts over after its last clip, until Out.`
      : air.following
        ? `Plays through on ${where}; ${air.following === 1 ? 'one more clip follows' : `${air.following} more clips follow`}.`
        : `The last clip plays on ${where}.`;
    return { tag: 'ON AIR', tone: 'air', title };
  }
  if (air.mode !== 'together') return { tag: `${up} ON AIR`, tone: 'air', title: `${cues(up)} of this folder ${up === 1 ? 'is' : 'are'} on air. Out takes ${up === 1 ? 'it' : 'them'} off.` };
  if (up < air.holds) return { tag: `${up} OF ${air.holds} ON AIR`, tone: 'part', title: `${up} of the ${cues(air.holds)} of this folder ${up === 1 ? 'is' : 'are'} on air. Out takes ${up === 1 ? 'it' : 'them'} off.` };
  return { tag: 'ON AIR', tone: 'air', title: `All ${cues(air.holds)} of this folder are on air.` };
}

/** `2 of 3` while only a part of an All-together folder is on air, else null: the row's count, for its pin and its
 *  dashboard button (docs/work-specs/dashboard-pages/folder-rules.md F3 and F8). `up`: how many surely are. */
export function partOnAir(air: FolderAir, up = air.onAir.length - (air.upHere ?? 0) - (air.offProgram?.length ?? 0) - (air.unsure?.length ?? 0)): string | null {
  return air.mode === 'together' && up > 0 && up < air.holds ? `${up} of ${air.holds}` : null;
}

/** One cue of a folder as its panel lists it (data-sources C6, AC-16). */
export interface FolderChild {
  id: string;
  label: string;
  /** Where it plays: `2-10` on the server, `L20` for a graphic. */
  address: string;
  /** On air now, up on this page only (a graphic before the first publish), up in an OBS scene that
   *  is not on program, only loaded or not confirmed on an OGraf server, missed by the folder's last Take (with why), or neither. */
  outcome: 'air' | 'up' | 'offProgram' | 'unsure' | 'miss' | 'off';
  why?: string;
  /** All together: the other cues of this folder on the same address. */
  sharesWith?: string[];
}

/**
 * EVERY CHILD OF A FOLDER, so a partial Take never reads as a green group: each cue's own outcome
 * from the same facts its rundown row shows (`cueOnAir`, the page's per-cue Take misses), and in an
 * All-together folder the known collisions. All together never replaces one cue with another: two
 * cues on one address (two clips on a slot, two graphics on a layer) are refused before anything is
 * sent (control/serverPlayout.ts says why), and this names which children collide. One by one and
 * Play through use one place in turn by design, so nothing there is a collision.
 */
export function folderChildren(
  members: readonly ShowCue[],
  input: {
    mode: ShowFolder['mode'];
    address: (cue: ShowCue) => string;
    onAir: readonly string[];
    offProgram?: readonly string[];
    unsure?: readonly string[];
    misses: Readonly<Record<string, string>>;
    /** The production is published, so a graphic that is up airs. False, it is up on this page
     *  only, as its rundown row says (D12). */
    graphicsAir: boolean;
  },
): FolderChild[] {
  const at = members.map((cue) => input.address(cue));
  return members.map((cue, i) => {
    const live = input.onAir.includes(cue.id);
    const why = live ? undefined : input.misses[cue.id];
    const shares = input.mode === 'together' && at[i] ? members.filter((_, j) => j !== i && at[j] === at[i]).map((other) => other.label) : [];
    return {
      id: cue.id,
      label: cue.label,
      address: at[i],
      outcome: live ? (!input.graphicsAir && isGraphicCue(cue) ? 'up' : input.offProgram?.includes(cue.id) ? 'offProgram' : input.unsure?.includes(cue.id) ? 'unsure' : 'air') : why ? 'miss' : 'off',
      ...(why ? { why } : {}),
      ...(shares.length ? { sharesWith: shares } : {}),
    };
  });
}
