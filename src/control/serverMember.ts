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
  /** Its file is there with no name, on its folder's place and not its own: an Out must name that place. */
  loose?: Slot;
  /** The place its file is on with no name, by address: the one place that its Out takes it off. */
  nameless?: string;
}

export function serverMember(cue: ShowCue, item: PlayoutItem, env: {
  ownership: ServerOwnership;
  /** Where the item plays now, and its Play through folder's place when it has one. */
  slots: readonly [Slot, Slot?];
  sources: ReadonlyMap<string, SourceRead>;
  /** NoaCG Bridge answers for this cue, by its status; null while nothing has asked for that. */
  answers: boolean | null;
  /** This page asks that source what is on it. */
  asks: boolean;
  /** This page's Takes with no answer (./serverTakesOut.ts). */
  marks: ReadonlyMap<string, TakeOut>;
}): ServerMember {
  const own = env.ownership;
  const slots = env.slots.filter((s) => !!s);
  const live = own.onAir[item.id];
  const marked = serverCueLive(own.onAir, item, cue);
  // Its file is on its place and nobody says whose it is: the Bridge restarted, or another computer's took
  // it. The rundown's own Out reaches it on its own place, and on its folder's only when told (`loose`).
  const files = marked ? [] : unmarkedFiles(own, () => true).filter((u) => namesItem(item.name, u.file));
  const nameless = slots.find((s) => files.some((u) => u.at === slotAddress(s)));
  const up = marked || !!nameless;
  // It is judged by the source of the place it is on, and off only by every place it may be on.
  const said = (marked && live ? [live.slot] : nameless ? [nameless] : slots).map((s) => env.sources.get(sourceOf(s)));
  const answer = said.includes(undefined) ? undefined : (['failed', 'late', 'read'] as const).find((s) => said.includes(s));
  // A production with nothing on CasparCG never asks the Bridge for its status: a source that was read says it answers.
  const answers = env.answers ?? (answer === 'read' ? true : null);
  // Nobody can say whether it is on: not on this computer, or not from this source.
  const unheard = answers === false || answer === 'failed' || (!!answers && !env.asks);
  const taking = env.marks.get(cue.id)
    ?? (own.ograf?.[slotAddress(env.slots[0])]?.taking?.cue === cue.id ? 'sending' : undefined)
    ?? (own.vmixUnsure?.[slotAddress(env.slots[0])]?.cues[cue.id] !== undefined ? 'unanswered' : undefined);
  return {
    up,
    known: answers === true && (answer === 'read' || (marked && answer === undefined)),
    read: unheard || answer !== undefined,
    ...(unheard && !up ? { unheard: true } : {}),
    ...(nameless ? { held: 'unsure' as const } : up && live?.offProgram ? { held: 'offProgram' as const } : up && !ografSure(live) ? { held: 'unsure' as const } : {}),
    ...(nameless && nameless !== env.slots[0] ? { loose: nameless } : {}),
    ...(nameless ? { nameless: slotAddress(nameless) } : {}),
    ...(taking ? { taking } : {}),
  };
}
