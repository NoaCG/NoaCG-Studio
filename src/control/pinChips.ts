// THE PIN STRIP'S CHIPS (docs/work-specs/show-control-surfaces/spec.md AC-1, AC-2, D2, D3): what
// each pinned cue or folder of a production draws, worked out from the pin list and the rundown as
// it stands. Plain data in, plain data out, so scripts/pin-chips.test.mjs runs it in Node.
//
// A chip only POINTS. It carries no values of its own and presses the rundown's own paths (the page
// wires them): a cue's Play is the cue shortcut's `trigger-cue`, a graphic cue's Out the Live dock's
// bound Out, a folder's Play and Out its own take and out. This module decides which of those a
// chip offers and when it is greyed, nothing else.

import type { PinnedItem } from '../model/profile.ts';
import type { ShowCue, ShowFolder } from '../model/shows';
import { folderMode } from '../model/showFolders.ts';
import { PLAY_UP, TAKE_STILL_OUT } from './cardWords.ts';
import type { TakeOut } from './takesOut.ts';

export interface PinChip {
  kind: PinnedItem['kind'];
  id: string;
  /** The cue's or folder's current name; for a gone target, the reason in its place. */
  name: string;
  /** Something of it is on air now. */
  live: boolean;
  /** It offers Play: every cue, and a Play-through or All-together folder. */
  play: boolean;
  /** It offers Out: a graphic cue, and every folder. */
  out: boolean;
  /** Out has something to take off now, which is more than `live`: a folder whose OSC cues owe
   *  their On Out messages is not on air (an OSC cue never is) and its Out still sends them. */
  outReady: boolean;
  /** Its target is gone: drawn greyed with this reason, and Play and Out send nothing (D3). */
  gone: string | null;
  /** Why Play would be refused now, said on the greyed Play; Out is never greyed by it. */
  refused: string | null;
}

export interface PinChipInput {
  cues: readonly ShowCue[];
  folders: readonly ShowFolder[];
  /** A graphic cue (not a server, OSC or HTTP cue): it has an Out of its own graphic. */
  isGraphic: (cue: ShowCue) => boolean;
  cueOnAir: (cue: ShowCue) => boolean;
  /** A Take of one of these cues may be on air with no mark (./folderPlayout.ts `takesInDoubt`). */
  mayBeUp: (cues: readonly ShowCue[]) => boolean;
  folderOnAir: (folder: ShowFolder) => boolean;
  /** The folder owes On Out messages for OSC cues its Take sent: its Out is what sends them. */
  folderOwesOut: (folder: ShowFolder) => boolean;
  /** Why a direct Take of the cue would not go now, or null. */
  playRefusal: (cue: ShowCue) => string | null;
  /** Why the folder's own Take would not go now, or null (asked only of a folder with Play). */
  folderRefusal: (folder: ShowFolder) => string | null;
}

/** One cue of a chip's target, as the page has it. */
export interface PinMember {
  up: boolean;
  /** What says so is heard now: the show's log for a graphic, NoaCG Bridge for a server cue. */
  known: boolean;
  /** Not known, and no answer is on its way: no NoaCG Bridge answers this page. */
  unheard?: boolean;
  /** Up and yet not on air: on this page only, in an OBS scene that is not on program, or not confirmed. */
  held?: 'local' | 'offProgram' | 'unsure';
  /** Its Take from this page has no answer yet. */
  taking?: TakeOut;
}

/** What a chip says of its target in words. */
export interface PinState {
  /** `air` is the one that says a viewer sees it; `last`, that it was so when last heard. */
  kind: 'off' | 'air' | 'last' | 'up';
  /** On the chip, which has room for one short word. */
  short: string;
  /** In full, for its hover and a screen reader. */
  words: string;
}

/** What a folder says beside its cues (docs/work-specs/dashboard-pages/folder-rules.md F8). */
export interface PinFolder {
  /** `2 of 3` while only a part is on air (./folderAir.ts `partOnAir`). */
  part: string | null;
  /** It owes a device its Out message. */
  owed: boolean;
  /** Its last Take missed a cue. */
  missed: boolean;
}

/** `members`: the cue itself, or the folder's. On air is said while one of them surely is, and off air only
 *  when every one of them is heard. A gone target has no state: its cue may still be up. */
export function pinState(chip: Pick<PinChip, 'gone' | 'live'>, members: readonly PinMember[], folder?: PinFolder): PinState | null {
  if (chip.gone) return null;
  const up = members.filter((m) => m.up);
  const airing = up.filter((m) => !m.held);
  if (airing.some((m) => m.known)) return folder?.part ? { kind: 'air', short: folder.part, words: `${folder.part} on air` } : { kind: 'air', short: 'On air', words: 'On air' };
  if (airing.length > 0) return { kind: 'last', short: 'On air?', words: 'Last heard on air' };
  if (up.some((m) => m.held === 'unsure')) return { kind: 'up', short: 'On air?', words: 'May be on air' };
  if (up.some((m) => m.held === 'local')) return { kind: 'up', short: 'Not live', words: 'Up, not live' };
  if (up.length > 0) return { kind: 'up', short: 'Not live', words: 'Scene not on program' };
  // A folder's Take on its way is `live` before any of its cues is up.
  if (chip.live || members.some((m) => m.taking === 'sending')) return { kind: 'up', short: 'Sending', words: 'Sending' };
  if (members.some((m) => m.taking)) return { kind: 'up', short: 'No reply', words: 'Not answered yet' };
  if (folder?.owed) return { kind: 'up', short: 'Out owed', words: 'Its Out message is owed' };
  if (members.some((m) => m.unheard)) return { kind: 'off', short: 'Unknown', words: 'Not known on this computer' };
  if (members.some((m) => !m.known)) return { kind: 'off', short: 'Checking', words: 'Checking what is on air' };
  if (folder?.missed) return { kind: 'off', short: 'Not taken', words: 'Its last Take did not put all of it on air' };
  return { kind: 'off', short: 'Off air', words: 'Off air' };
}

export { PLAY_UP, TAKE_STILL_OUT };
export const CUE_GONE = 'This cue was deleted';
export const FOLDER_UP = 'On air. Out takes it off.';
export const FOLDER_GONE = 'This folder was removed';

export function pinChips(pins: readonly PinnedItem[], input: PinChipInput): PinChip[] {
  return pins.map((pin): PinChip => {
    if (pin.kind === 'cue') {
      const cue = input.cues.find((c) => c.id === pin.id);
      if (!cue) return { ...pin, name: CUE_GONE, live: false, play: false, out: false, outReady: false, gone: CUE_GONE, refused: null };
      const live = input.cueOnAir(cue);
      return { ...pin, name: cue.label, live, play: true, out: input.isGraphic(cue), outReady: live || input.mayBeUp([cue]), gone: null, refused: input.playRefusal(cue) };
    }
    const folder = input.folders.find((f) => f.id === pin.id);
    if (!folder) return { ...pin, name: FOLDER_GONE, live: false, play: false, out: false, outReady: false, gone: FOLDER_GONE, refused: null };
    // A One-by-one folder takes nothing by itself (its press steps), so its chip is Out only.
    const play = folderMode(folder) !== 'manual';
    const live = input.folderOnAir(folder);
    return { ...pin, name: folder.name, live, play, out: true, outReady: live || input.folderOwesOut(folder) || input.mayBeUp(input.cues.filter((c) => c.folderId === folder.id)), gone: null, refused: play ? input.folderRefusal(folder) : null };
  });
}

/** Why a pinned folder's Play would not go now, as its own Take judges it (control/verbView.ts
 *  `folderBlocked` and `folderCanTake`, for a held folder): while any of it is up or still being sent
 *  it is refused, so a second press never sends the whole folder again; with no cues it has nothing
 *  to take; then its Take's own refusal; and a folder with a server cue waits for NoaCG Bridge. */
export function folderPlayRefusal(f: { up: boolean; members: number; takeBlocked: string | null; serverMembers: boolean; serverDown: boolean }): string | null {
  if (f.up) return FOLDER_UP;
  if (f.members === 0) return 'This folder has no cues yet.';
  return f.takeBlocked ?? (f.serverMembers && f.serverDown ? 'NoaCG Bridge is not connected.' : null);
}

// ── The live card's Play and the one Pin (#4685) ────────────────────────────────────────────────

export const TAKE_NOT_ANSWERED = 'Its Take was not answered yet. Check the output.';

/** One cue's Play on its graphic's card. */
export interface CardPlay {
  cueId: string;
  /** The cue's name, where the graphic has several; null for its only one. */
  name: string | null;
  /** Why it would not go now, said on the greyed button. */
  refused: string | null;
  /** Said in the button's place where this page never plays the cue (the phone page). */
  elsewhere?: string;
}

/** The cues a graphic's card plays: its pinned ones in pin order, else its only one. With several and
 *  none pinned, which is meant is chosen in the rundown. */
export function playedCues(cues: readonly ShowCue[], pins: readonly PinnedItem[]): ShowCue[] {
  const pinned = pins.flatMap((p) => (p.kind === 'cue' ? (cues.find((c) => c.id === p.id) ?? []) : []));
  return pinned.length > 0 || cues.length !== 1 ? pinned : [cues[0]];
}

/** Their Plays: greyed while the cue itself is up, while a Take of the graphic is still out, and for what
 *  a direct Take would be refused for; never because another cue of the graphic is up. `several`: the
 *  graphic has more cues than one, so each Play says which, whichever of them the card's head names. */
export function cardPlays(cues: readonly ShowCue[], now: { several: boolean; up: string | null; out: 'sending' | 'unanswered' | undefined; refusal: (cue: ShowCue) => string | null }): CardPlay[] {
  return cues.map((cue) => ({
    cueId: cue.id,
    name: now.several ? cue.label : null,
    refused: cue.id === now.up ? PLAY_UP : now.out === 'sending' ? TAKE_STILL_OUT : now.out ? TAKE_NOT_ANSWERED : now.refusal(cue),
  }));
}

/** The cues that are pinned, as a row's mark and the one Pin read it: each pinned cue, and every cue of a
 *  graphic whose live controls are pinned and which has no pinned cue of its own. A deleted cue's pin says
 *  nothing. One pass, for a rundown of any length. */
export function pinnedCues(cues: readonly ShowCue[], pins: readonly PinnedItem[], pinnedGraphics: readonly string[], graphicOf: (cue: ShowCue) => string | null): ReadonlySet<string> {
  const own = new Set(pins.flatMap((p) => (p.kind === 'cue' ? [p.id] : [])));
  const pinned = new Set<string>();
  const named = new Set<string | null>();
  for (const cue of cues) {
    if (!own.has(cue.id)) continue;
    pinned.add(cue.id);
    named.add(graphicOf(cue));
  }
  const whole = new Set(pinnedGraphics.filter((graphic) => !named.has(graphic)));
  if (whole.size > 0) for (const cue of cues) if (whole.has(graphicOf(cue) ?? '')) pinned.add(cue.id);
  return pinned;
}
