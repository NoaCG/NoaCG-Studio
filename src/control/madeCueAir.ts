// WHY UNDO LEAVES A CUE THAT A NEW BUTTON MADE IN THE RUNDOWN (docs/work-specs/dashboard-pages/new-button-rules.md N5):
// what viewers see of it, or may. With the cue and its item gone, the page would not even look at its layer any more.
//
// Runtime imports carry `.ts`, so scripts/button-cue.test.mjs runs it in Node.

import type { ShowCue } from '../model/shows';
import type { ServerOwnership } from './serverState';
import { isGraphicCue, isServerCue } from '../model/controlCue.ts';

export function cueHeldOnAir(cue: Pick<ShowCue, 'id' | 'source' | 'sourceId'>, air: {
  /** A Take of it is on its way, or was never confirmed. */
  taking: boolean;
  up: boolean;
  /** Whether this page hears what the published output shows; true before the first publish. */
  heard: boolean;
  owesOut: boolean;
  server: Pick<ServerOwnership, 'unidentified' | 'sequences'>;
}): string | null {
  if (air.up) return 'it is on air';
  if (air.taking || (isGraphicCue(cue) && !air.heard)) return 'it may be on air';
  // After NoaCG Bridge started again, nobody can say whose clip a layer plays.
  if (isServerCue(cue) && (air.server.unidentified.length > 0 || Object.values(air.server.sequences).some((s) => s.next.some((n) => n.cueId === cue.id)))) return 'it may be on air';
  return air.owesOut ? 'its Out is still to be sent' : null;
}
