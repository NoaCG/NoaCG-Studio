// WHEN THE LINE "Take: Opening, 3 of 3 on air" ENDS (#5010): once nothing that Take put up is on air. It
// follows the cues of that Take, so one moved out of the folder or removed from it still counts.

import type { ShowCue } from '../model/shows';

export interface FolderLine {
  text: string;
  cues: readonly ShowCue[];
  /** One of them was seen on air while the line stood. */
  seen: boolean;
}

/** `known`: the page can tell what is on air now. While it cannot, the line stays. */
export function folderLineOver(line: FolderLine, onAir: (cue: ShowCue) => boolean, known: boolean): boolean {
  if (line.cues.some(onAir)) line.seen = true;
  else return line.seen && known;
  return false;
}
