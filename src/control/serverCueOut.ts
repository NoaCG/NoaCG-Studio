// OUT OF ONE CUE ON A PLAYOUT SERVER, whatever its Take has come to (docs/work-specs/dashboard-pages/
// clip-rules.md C3): a wrong clip that is still opening its file comes off, and nothing else does.
//
//   not sent yet     the Take never leaves the page (./serverTakesOut.ts `outOf`)
//   on air           the rundown's own Out, which names the playback and the cue
//   up with no name  the same Out, at its folder's place when its file is there
//   sent, no answer  an Out where the Take went, naming the cue: the Bridge runs one place's commands in
//                    the order they came, so it lands behind the Take
//   OBS              its Out names nothing, so it waits for every Take still out on the source, and is
//                    not sent once another one took the place
//
// All out's cut is never used here: it clears a layer whatever is on it. Plain and Node-tested
// (scripts/server-takes-out.test.mjs).

import type { DockOutcome } from './dockPress.ts';
import type { Slot } from './playoutProtocol';
import { slotAddress } from './playoutSlots.ts';
import type { ServerVerbOutcome } from './serverPlayout.ts';
import type { ServerTakesOut } from './serverTakesOut.ts';

export async function outServerCue(cueId: string, io: {
  takes: Pick<ServerTakesOut, 'outOf' | 'open'>;
  /** Where the cue is on air as the page last heard (./playoutSlots.ts `slotAddress`), or null. */
  heldAt: () => string | null;
  /** Where its file is up with no name, when that is not its own place (./serverMember.ts `loose`). */
  loose?: () => Slot | undefined;
  /** The cue's own Out; `at`: at a place a Take of it went to. Null when the page may not send. */
  out: (at?: Slot) => Promise<ServerVerbOutcome | null>;
}): Promise<DockOutcome> {
  const held = io.heldAt();
  const takes = io.takes.outOf(cueId, held);
  // Read at the press: a Take made after it is a new one, which this Out must not reach. Only CasparCG's
  // are named by their place: the others' own Out finds a Take still out (./serverVerbs.ts
  // `runVmixAndRecord`, ./ografVerbs.ts).
  const sent = io.takes.open(cueId).flatMap((take) => { const at = take.slot(); return at ? [{ take, at }] : []; });
  if (held === null && takes.onlyWaiting) return { ok: true, note: '' };
  if (takes.obs && !(await takes.obs)) {
    takes.passed();
    return { ok: true, note: '' };
  }
  let first = held !== null || !sent.length ? await io.out(held === null ? io.loose?.() : undefined) : undefined;
  let went = !!first?.ok;
  let failed = '';
  for (const { take, at } of sent) {
    if (take.over() || (first?.ok && held === slotAddress(at))) continue;
    const off = await io.out(at);
    if (off?.ok) went = true;
    // The Out by name found the playback before this Take gone: this one is what counts there.
    if (off?.ok && held === slotAddress(at)) first = off;
    else if (!off || (!off.ok && !off.gone)) failed = off?.note ?? CANNOT_SEND;
  }
  if (went) takes.passed();
  if (first === null) failed ||= CANNOT_SEND;
  else if (first && !first.ok) failed ||= first.note;
  return { ok: !failed, note: failed };
}

const CANNOT_SEND = 'Out was not sent: this page cannot send now.';
