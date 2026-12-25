// WHAT A VMIX MEDIA NAME IS, and what keeps the media folder and the players' setup for the adapter. The files
// themselves are ./vmixMedia.ts's. Nothing here may import Node: a practice page runs this same file
// (docs/BRIDGE.md, "The files a practice page runs").

import type { ListItem, VmixPlayer } from './protocol.js';

export const VMIX_PLAYERS: readonly VmixPlayer[] = ['clips', 'audio'];
export const VMIX_PLAYER_TITLE: Record<VmixPlayer, string> = { clips: 'NoaCG Clips', audio: 'NoaCG Audio' };

export class VmixMediaError extends Error {}
export class VmixOutsideFolder extends VmixMediaError {}

export class VmixDeadline extends VmixMediaError {}
export class VmixPublicationUncertain extends VmixMediaError {}

const lookupTimeout = () => new VmixDeadline('Bridge could not finish checking the vMix media files within the action deadline.');
export async function withinVmixDeadline<T>(until: number, read: () => Promise<T>, expired: () => Error = lookupTimeout): Promise<T> {
  if (until === Infinity) return read();
  const remaining = until - Date.now();
  if (remaining <= 0) throw expired();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(expired()), remaining);
    });
    const result = await Promise.race([read(), timeout]);
    if (Date.now() >= until) throw expired();
    return result;
  } finally {
    clearTimeout(timer);
  }
}

export function safePart(part: string): boolean {
  return !!part && !/[<>:"\\|?*\p{Cc}\p{Cs}]/u.test(part) && !/[. ]$/.test(part) &&
    !/^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\s*\.|$)/i.test(part);
}

export function vmixMediaName(name: string): boolean {
  return name.split('/').every(safePart);
}

export interface VmixPlayerSetup {
  key: string;
  ready: boolean;
  /** This Bridge moved the player's volume or gain away from unity: the next Take resets it. */
  levelTouched?: true;
}
export interface VmixPortSetup {
  root?: string;
  players: Partial<Record<VmixPlayer, VmixPlayerSetup>>;
  adding: Partial<Record<VmixPlayer, true | string>>;
}
type SetupChange = (previous: VmixPortSetup) => VmixPortSetup;

/** A player's input is being made (or no longer is), under this attempt's name. */
export const addingMarked = (player: VmixPlayer, attempt: string, adding: boolean): SetupChange => previous => {
  const pending = { ...previous.adding };
  if (adding) {
    if (pending[player]) throw new VmixMediaError('A vMix player creation is already recorded. Check the input in vMix.');
    pending[player] = attempt;
  } else {
    if (pending[player] !== attempt) return previous;
    delete pending[player];
  }
  return { ...previous, adding: pending };
};

/** The input a player is, and whether it is set up. */
export const playerKept = (player: VmixPlayer, key: string, ready: boolean): SetupChange => previous => {
  const adding = { ...previous.adding };
  delete adding[player];
  const kept = previous.players[player];
  const levelTouched = kept?.key === key && kept.levelTouched;
  return { ...previous, adding, players: { ...previous.players, [player]: { key, ready, ...(levelTouched ? { levelTouched } : {}) } } };
};

export const levelKept = (player: VmixPlayer, touched: boolean): SetupChange => previous => {
  const kept = previous.players[player];
  if (!kept || !!kept.levelTouched === touched) return previous;
  const { key, ready } = kept;
  return { ...previous, players: { ...previous.players, [player]: { key, ready, ...(touched ? { levelTouched: true as const } : {}) } } };
};

/** The media folder and each player's setup, per vMix port (./vmixMedia.ts). */
export interface VmixMedia {
  /** Two paths name one file. */
  samePath(a: string, b: string): boolean;
  setup(port: number): Promise<VmixPortSetup>;
  folder(port: number): Promise<string>;
  playerSetups(port: number, player: VmixPlayer, recovery: boolean): Promise<readonly [VmixPortSetup, VmixPortSetup?]>;
  close(): void;
  markAdding(port: number, player: VmixPlayer, attempt: string, adding: boolean, until: number): Promise<void>;
  keepPlayer(port: number, player: VmixPlayer, key: string, ready: boolean, until?: number): Promise<void>;
  /** Kept on disk, so a restarted Bridge still knows to reset the level. */
  keepLevelTouched(port: number, player: VmixPlayer, touched: boolean, until: number): Promise<void>;
  chooseFolder(port: number, publish?: (save: (until: number) => Promise<string>) => Promise<string>): Promise<{ mediaFolder: string; cancelled?: true }>;
  file(port: number, name: string): Promise<string>;
  relativeFile(port: number, file: string, strict?: boolean): Promise<string | undefined>;
  playerSourceFile(port: number, name: string): Promise<string | undefined>;
  list(port: number, name?: string): Promise<ListItem[]>;
}
