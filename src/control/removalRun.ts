// THE COURSE OF ONE DELETE THAT MAY TAKE SOMETHING OFF AIR (#4924): judge it, ask, send the Outs, look
// again, write. What goes off and what the question says are ./removalAir.ts; the page gives the state,
// the Outs, the question's place and the durable write (components/home/useRundownAuthoring.ts). Every
// wait is a moment in which the show moves on, so each step after one judges again. Only `.ts` runtime
// imports (scripts/removal-run.test.mjs).

import { PRESS_DRAW_MS } from './panelFeedback.ts';
import { answerStands, askedOf, keepsCue, mayWrite, nowSeen, removalCues, removalGrew, removalLeaves, stillUp, whichOf, type Leaves, type Removal, type RemovalAir, type RemovalAsk } from './removalAir.ts';

/** How long the last Outs of a "remove anyway" may take before the cues go regardless. */
export const LAST_OUT_MS = 3000;

/** The delete of some of a graphic's cues: the one that is up or being taken, and all that go. */
export interface PartOf {
  row: string;
  leaving: readonly string[];
}

/** Whether the Out for such a delete goes (#5007): an Out names the graphic, and a cue that stays may hold
 *  it by now. `leave`: one does, or a removed cue was taken again, which is asked about. `unsure`: a Take of
 *  one that stays was not answered in time, so nobody knows which is up. `judge` waits for that answer
 *  (./graphicVerbs.ts `judgeOut`); `newest` is the graphic's newest Take without one (./takesOut.ts). */
export async function partOut({ row, leaving }: PartOf, io: { judge: (row: string) => Promise<{ goes: boolean; up?: string; later?: true }>; newest: () => string | undefined }): Promise<'out' | 'leave' | 'unsure'> {
  const stays = (id: string | undefined) => id !== undefined && !leaving.includes(id);
  const { goes, up, later } = await io.judge(row);
  if (!goes && !later && (up === undefined || stays(up))) return 'leave';
  return stays(io.newest()) || (later && stays(up)) ? 'unsure' : 'out';
}

export interface RemovalIo {
  showId: string;
  /** The page's live state over the rundown as saved. */
  air: () => RemovalAir;
  /** One Out. False when it did not go through. `part`: of a graphic that keeps a cue, judged by
   *  `partOut` first; true with nothing sent when a cue that stays holds it by now. */
  out: (l: Leaves, part?: PartOf) => Promise<boolean>;
  wait: (ms: number) => Promise<void>;
  /** Put a question, or take the standing one away. */
  ask: (next: RemovalAsk | null) => void;
  /** Put a question after a wait: a newer delete that waits for its answer by then keeps its own, and
   *  these cues stay. */
  askLater: (next: RemovalAsk) => void;
  /** The durable write. `may` is asked as it is written, since it may have waited for a save before it. */
  write: (removal: Removal, may: () => boolean) => Promise<void>;
}

export function removalRun(io: RemovalIo) {
  const write = async (removal: Removal, done: { leaves: readonly Leaves[]; missed?: boolean }): Promise<void> => {
    let held = false;
    await io.write(removal, () => {
      held = !mayWrite(removal, io.air(), done);
      return !held;
    });
    if (held) await again(removal, true);
  };

  /** One Out, judged as it is sent: the Outs before it took their time (#5007). */
  const send = async (removal: Removal, l: Leaves): Promise<boolean> => {
    const air = io.air();
    if (l.graphic === undefined || !keepsCue(removal, l.graphic, air)) return io.out(l);
    return l.row === undefined ? true : io.out(l, { row: l.row, leaving: removalCues(removal, air.cues).map((c) => c.id) });
  };

  /** Off air first, then the write. An Out the question was about that did not go through keeps the
   *  cues: with its row gone, nothing would show what is still up. */
  const offThenWrite = async (removal: Removal, leaves: readonly Leaves[]): Promise<void> => {
    const missed: Leaves[] = [];
    let turned = false;
    for (const l of leaves) {
      if (l.how === 'unseen') continue;
      // It went without a question because no viewer saw it. The Outs before it took their time, and an
      // OBS scene can have come on program meanwhile.
      if (nowSeen(l, removal, io.air())) { turned = true; continue; }
      const off = await send(removal, l);
      if (!off && l.how !== 'quiet') missed.push(l);
    }
    // With what could not be seen either, which the answer has to cover too.
    if (missed.length) return io.askLater({ ...removal, showId: io.showId, leaves: [...missed, ...leaves.filter((l) => l.how === 'unseen')], missed: true });
    // Read once more: Take is free while the Outs are on their way. A Take that an Out came after on the
    // server can be let go a moment after that Out's answer, so what looks up is read again a little later.
    let up = stillUp(removal, io.air());
    if (up.length) {
      await io.wait(2 * PRESS_DRAW_MS);
      up = stillUp(removal, io.air());
    }
    if (up.length) return io.askLater({ ...removal, showId: io.showId, leaves: up });
    // Off program again before it was asked about: its Out is still to be sent.
    if (turned) return again(removal, true);
    await write(removal, { leaves });
  };

  /** Every delete of the rundown comes through here. `waited`: it was pressed a while ago, so a question
   *  standing now is another delete's. */
  const remove = async (what: Removal, waited = false): Promise<void> => {
    const air = io.air();
    const cueIds = removalCues(what, air.cues).map((c) => c.id);
    if (!cueIds.length) return waited ? undefined : io.ask(null);
    const removal = { ...what, cueIds };
    const leaves = removalLeaves(removal, air);
    const asked = askedOf(leaves);
    if (asked.length) return (waited ? io.askLater : io.ask)({ ...removal, showId: io.showId, leaves: asked });
    if (!waited) io.ask(null);
    await offThenWrite(removal, leaves);
  };

  /** The same delete once more, after a wait or an answer that no longer covers it. A cue added to the
   *  graphic since is somebody's new work: the delete asks with the new count, also with nothing on air. */
  const again = async (removal: Removal, waited = false): Promise<void> => {
    const air = io.air();
    if (!removalGrew(removal, air.cues)) return remove(removal, waited);
    const cueIds = removalCues(removal, air.cues).map((c) => c.id);
    (waited ? io.askLater : io.ask)({ ...removal, cueIds, showId: io.showId, leaves: askedOf(removalLeaves(removal, air)) });
  };

  /** The question's yes, judged again as things stand now. */
  const confirm = async (ask: RemovalAsk): Promise<void> => {
    const { showId: _show, leaves: named, missed, ...removal } = ask;
    const air = io.air();
    const leaves = removalLeaves(removal, air);
    if (!answerStands(ask, leaves, air.cues)) return again(removal);
    io.ask(null);
    if (!missed) return offThenWrite(removal, leaves);
    // Removed whatever comes of it: the Outs go once more, before the write, since a vMix clip is only
    // cut while its cue is saved, and with a bound, since the server may never answer. Each as it reads now:
    // another of the removed cues may be the one that is up.
    const current = new Map(leaves.map((l) => [whichOf(l), l]));
    await Promise.race([
      Promise.all(named.filter((l) => l.how !== 'unseen').map((l) => send(removal, current.get(whichOf(l)) ?? l).catch(() => false))),
      io.wait(LAST_OUT_MS),
    ]);
    const now = io.air();
    if (!answerStands(ask, removalLeaves(removal, now), now.cues)) return again(removal, true);
    await write(removal, { leaves: named, missed: true });
  };

  return { remove: (what: Removal) => remove(what), confirm };
}
