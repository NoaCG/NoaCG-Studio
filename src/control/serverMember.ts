// WHAT THE PAGE KNOWS OF ONE CUE ON A PLAYOUT SERVER, for its pin and its dashboard button
// (docs/work-specs/dashboard-pages/clip-rules.md C1 and C2), so the two never say different things of it.
// Each fact comes from its owner: the page's on-air map, the Takes with no answer, and whether the
// source that says what is on has answered. No React: scripts/server-member.test.mjs runs it in Node.

import type { PlayoutItem, ShowCue } from '../model/shows';
import { ografSure } from './ografCues.ts';
import type { PinMember } from './pinChips.ts';
import type { Slot } from './playoutProtocol';
import { slotAddress } from './playoutSlots.ts';
import { serverCueLive } from './serverPlayout.ts';
import { sourceOf, type SourceRead } from './serverPlayoutStore.ts';
import { namesItem, unmarkedFiles, type ServerOwnership } from './serverState.ts';
import type { TakeOut } from './takesOut.ts';

export interface ServerMember extends PinMember {
  /** False while its first answer is on its way: it may be on. */
  read: boolean;
}

export function serverMember(cue: ShowCue, item: PlayoutItem, env: {
  ownership: ServerOwnership;
  /** Where the item plays now. */
  slot: Slot;
  sources: ReadonlyMap<string, SourceRead>;
  /** NoaCG Bridge answers for this cue, by its status; null while nothing has asked for that. */
  answers: boolean | null;
  /** This page asks that source what is on it. */
  asks: boolean;
  /** This page's Takes with no answer (./serverTakesOut.ts). */
  marks: ReadonlyMap<string, TakeOut>;
  /** A Take of this cue holds back a second one (./serverTaking.ts). */
  taking: boolean;
}): ServerMember {
  const { ownership: own, slot } = env;
  const live = own.onAir[item.id];
  const marked = serverCueLive(own.onAir, item, cue);
  const at = slotAddress(slot);
  // Its file is on its place and nobody says whose it is: the Bridge restarted, or another computer's took
  // it. The rundown's own Out reaches it there (./serverVerbs.ts `alreadyOff`).
  const nameless = !marked && unmarkedFiles(own, () => true).some((u) => u.at === at && namesItem(item.name, u.file));
  const up = marked || nameless;
  const answer = env.sources.get(sourceOf(slot));
  // A production with nothing on CasparCG never asks the Bridge for its status: a source that was read says it answers.
  const answers = env.answers ?? (answer === 'read' ? true : null);
  // Nobody can say whether it is on: not on this computer, or not from this source.
  const unheard = answers === false || answer === 'failed' || (!!answers && !env.asks);
  const taking = env.marks.get(cue.id)
    ?? (slot.adapter === 'ograf' && env.taking && own.ograf?.[at]?.taking?.cue === cue.id ? 'sending' : undefined)
    ?? (own.vmixUnsure?.[at]?.cues[cue.id] !== undefined ? 'unanswered' : undefined);
  return {
    up,
    known: answers === true && (answer === 'read' || (marked && answer !== 'late')),
    read: unheard || answer !== undefined,
    ...(unheard && !up ? { unheard: true } : {}),
    ...(nameless ? { held: 'unsure' as const } : up && live?.offProgram ? { held: 'offProgram' as const } : up && !ografSure(live) ? { held: 'unsure' as const } : {}),
    ...(taking ? { taking } : {}),
  };
}
