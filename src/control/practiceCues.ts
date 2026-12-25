// A LOCKED CUE IN PRACTICE (docs/work-specs/practice-run/spec.md Q7). Nothing sends a locked device cue
// until a person tests it or allows it. In a practice page nothing leaves the computer, so such a cue can be
// taken with its message in the open. It stays locked in the show: a pretend answer never counts as a
// test (src/model/shows.ts `recordCueTest`).
//
// This is the one module beside ./controlSend.ts that may read a locked message on the way to a send, and it
// asks for the proof only a practice page that passed its start check has.

import { openedCue } from '../model/heldCue.ts';
import { practiceProof, type PracticeProof } from './practiceSeal.ts';

/** The cue as a Take in this page sends it: a locked one with its message in the open while the page
 *  practises, and the cue as it is on every ordinary page. */
export const cueToSend = <T extends { control?: unknown }>(cue: T, proof: PracticeProof | null = practiceProof()): T =>
  proof ? openedCue(cue) : cue;
