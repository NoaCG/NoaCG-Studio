// WHAT A DELETE ON THE PRODUCTION PAGE TAKES OFF AIR, and what it asks first (#4924). A removed graphic
// or server cue goes off air before its row does (./removalRun.ts), and one press of Delete
// was enough for that. So a delete that takes something out of the picture asks first and names it,
// while one that takes nothing off air asks nothing.
//
// A graphic goes when it loses its last cue, and its LAYER says whether it is up, never a row: the row of
// the cue on air may be deleted already. One that keeps a cue goes when the cue that is up is deleted
// (#5007): with that row gone nothing would show what is on air. A server cue goes by itself, published or not, since it airs
// through NoaCG Bridge. Pure, with only `.ts` runtime imports (scripts/removal-air.test.mjs).

import type { PlayoutItem, ShowCue } from '../model/shows';
import type { LiveCueMap } from './liveCue';
import type { TakeOut } from './takesOut';
import { ografSure } from './ografCues.ts';
import { serverCueLive, type ServerOnAir } from './serverPlayout.ts';

/** What a delete takes: these cues, or with `sourceId` a graphic (or server item) and every cue of it. */
export interface Removal {
  cueIds: readonly string[];
  sourceId?: string;
}

/** The page's live state, read at the press. */
export interface RemovalAir {
  cues: readonly ShowCue[];
  items: readonly PlayoutItem[];
  /** A pool graphic's name on the wire, by its id. */
  graphicNames: ReadonlyMap<string, string>;
  liveCue: LiveCueMap;
  onAir: ServerOnAir;
  /** A Take of this graphic that is still being sent, or was not answered (./takesOut.ts). */
  takingGraphic: (graphic: string) => TakeOut | undefined;
  /** The same by cue. Of a graphic's cues only the one of its newest Take. A server cue may air before
   *  anything marks it (./serverTakesOut.ts), a vMix Take that was not confirmed included (./serverState.ts). */
  takingCue: (cueId: string) => boolean;
  /** The page has read what is on air and hears every change. */
  known: boolean;
  /** Graphics reach viewers: the production is published. */
  published: boolean;
  /** A practice airs nothing. */
  practice: boolean;
}

/** `air`: viewers see it. `maybe`: they may. `unseen`: the page cannot read what is on air, so nothing is
 *  sent for it. Two go without a question: `quiet`, up on this page or in a practice only, and `hidden`,
 *  up in an OBS scene that is not on program, which could still come on. */
export type LeavesHow = 'air' | 'maybe' | 'unseen' | 'quiet' | 'hidden';

/** One thing a delete takes off air: a graphic by its name, or a server cue. */
export interface Leaves {
  how: LeavesHow;
  /** What the operator calls it: the cue's label, else the graphic's name. */
  name: string;
  graphic?: string;
  /** Of a graphic: the removed cue that is up, or being taken. */
  row?: string;
  cue?: ShowCue;
}

export const whichOf = (l: Leaves) => (l.graphic !== undefined ? `g:${l.graphic}` : `c:${l.cue?.id}`);

/** The cues a removal takes, as the rundown stands. */
export const removalCues = (removal: Removal, cues: readonly ShowCue[]): ShowCue[] =>
  cues.filter((c) => (removal.sourceId !== undefined ? c.sourceId === removal.sourceId : removal.cueIds.includes(c.id)));

/** Whether a graphic's (or server item's) delete would take a cue it did not count: one added since. */
export const removalGrew = (removal: Removal, cues: readonly ShowCue[]): boolean =>
  removal.sourceId !== undefined && removalCues(removal, cues).some((c) => !removal.cueIds.includes(c.id));

/** Whether the graphic keeps a cue: its Out is then for the removed one only (`Leaves.row`), since a cue
 *  that stays may be taken before it goes. */
export const keepsCue = (removal: Removal, graphic: string, air: Pick<RemovalAir, 'cues' | 'graphicNames'>): boolean => {
  const own = removalCues(removal, air.cues).filter((c) => air.graphicNames.get(c.sourceId) === graphic);
  return air.cues.some((c) => !own.includes(c) && own.some((o) => o.sourceId === c.sourceId));
};

/** What goes off air with it, graphics first, in the order their Outs are sent. */
export function removalLeaves(removal: Removal, air: RemovalAir): Leaves[] {
  const leaving = removalCues(removal, air.cues);
  const gone = new Set(leaving.map((c) => c.id));
  const staying = new Set(air.cues.filter((c) => !gone.has(c.id)).map((c) => c.sourceId));
  const out: Leaves[] = [];
  for (const sourceId of new Set(leaving.map((c) => c.sourceId))) {
    const graphic = air.graphicNames.get(sourceId);
    if (graphic === undefined) continue;
    const own = leaving.filter((c) => c.sourceId === sourceId);
    const rowUp = own.find((c) => c.id === air.liveCue[graphic]);
    const row = rowUp ?? own.find((c) => air.takingCue(c.id));
    const keeps = staying.has(sourceId);
    const up = keeps ? rowUp : air.liveCue[graphic];
    const taking = keeps ? row : air.takingGraphic(graphic);
    // One that keeps a cue is not asked about unread: Out works from that cue once the page reads again.
    if (!up && !taking && (keeps || air.known || !air.published)) continue;
    const name = (up ? rowUp : row ?? (own.length === 1 ? own[0] : undefined))?.label || graphic;
    const how = air.practice || !air.published ? 'quiet' : up ? 'air' : taking ? 'maybe' : 'unseen';
    out.push({ how, name, graphic, ...(row ? { row: row.id } : {}) });
  }
  for (const cue of leaving) {
    const item = air.items.find((i) => i.id === cue.sourceId);
    if (!item) continue;
    const live = serverCueLive(air.onAir, item, cue) ? air.onAir[item.id] : undefined;
    if (!live && !air.takingCue(cue.id)) continue;
    const how = air.practice ? 'quiet' : live?.offProgram ? 'hidden' : live && ografSure(live) ? 'air' : 'maybe';
    out.push({ how, name: cue.label || item.name, cue });
  }
  return out;
}

/** The delete waiting for its answer. */
export interface RemovalAsk extends Removal {
  showId: string;
  /** What the question names. */
  leaves: readonly Leaves[];
  /** Their Outs were sent and did not go through. */
  missed?: true;
}

/** What of it is asked about: none and the delete just goes. */
export const askedOf = (leaves: readonly Leaves[]): Leaves[] => leaves.filter((l) => l.how !== 'quiet' && l.how !== 'hidden');

const seenUp = (l: Leaves) => l.how === 'air' || l.how === 'maybe';
/** Whether "remove anyway" was about `l`: its Out was sent, or the page could not see it and still cannot. */
const missedCovers = (named: readonly Leaves[], l: Leaves) => named.some((n) => whichOf(n) === whichOf(l) && !(n.how === 'unseen' && seenUp(l)));

/** Whether the answer to `ask` still covers the delete as it stands: nothing goes off that the question
 *  did not name that way, and no cue joined it. After a missed Out the question said it may be up, and
 *  that covers however it reads by now. */
export function answerStands(ask: RemovalAsk, leaves: readonly Leaves[], cues: readonly ShowCue[]): boolean {
  const keyOf = (l: Leaves) => `${whichOf(l)}:${l.how}`;
  const named = new Set(ask.leaves.map(keyOf));
  return askedOf(leaves).every((l) => (ask.missed ? missedCovers(ask.leaves, l) : named.has(keyOf(l)))) && !removalGrew(ask, cues);
}

/** What is up, or may be, once every Out went through: a Take pressed meanwhile, or one still on its way
 *  to the server. */
export const stillUp = (removal: Removal, air: RemovalAir): Leaves[] => askedOf(removalLeaves(removal, air)).filter((l) => l.how !== 'unseen');

/** Whether `l`, which goes without a question, is seen by viewers by now, or may be: then it is asked about. */
export const nowSeen = (l: Leaves, removal: Removal, air: RemovalAir): boolean =>
  !askedOf([l]).length && stillUp(removal, air).some((n) => whichOf(n) === whichOf(l));

/** Whether the delete may be written as things stand: what it takes off now was answered for, or its Out
 *  was sent. A delete can wait for the save before it, and more can go off by then than when it was
 *  judged: another cue of the graphic deleted meanwhile, or a Take. Nor does it take a cue added since. */
export function mayWrite(removal: Removal, air: RemovalAir, done: { leaves: readonly Leaves[]; missed?: boolean }): boolean {
  if (removalGrew(removal, air.cues)) return false;
  const settled = new Set(done.leaves.filter((l) => !seenUp(l)).map(whichOf));
  return removalLeaves(removal, air).every((l) => (done.missed ? missedCovers(done.leaves, l) : settled.has(whichOf(l)) && !seenUp(l)));
}

const NAMED = 3;
/** A name in the question, short enough that its buttons and the rest of it stay in view. */
const short = (name: string) => (name.length > 28 ? `${name.slice(0, 27).trimEnd()}…` : name);
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
function listed(all: readonly Leaves[]): string {
  const names = all.map((l) => `“${short(l.name)}”`);
  const shown = names.length > NAMED ? [...names.slice(0, NAMED - 1), `${names.length - NAMED + 1} more`] : names;
  return shown.length < 2 ? shown.join('') : `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}`;
}

/** The question. `graphic`: the graphic removed by name; `pictures`: the uploads that go with it, which
 *  are nowhere else. */
export function removalQuestion(ask: RemovalAsk, also: { graphic?: string; pictures?: number } = {}): string {
  const of = (how: LeavesHow) => ask.leaves.filter((l) => l.how === how);
  const n = ask.cueIds.length;
  const what = also.graphic !== undefined ? `“${short(also.graphic)}” and its ${plural(n, 'cue')}` : n > 1 ? plural(n, 'cue') : 'it';
  const remove = `remove ${what}${also.pictures ? ` with ${plural(also.pictures, 'picture')}` : ''}`;
  const air = of('air'), maybe = of('maybe'), unseen = of('unseen');
  const blind = unseen.length ? `NoaCG cannot see what is on air now. If ${listed(unseen)} is up, it stays up.` : '';
  if (ask.missed) return ['Out did not go through.', `${listed(ask.leaves.filter((l) => l.how !== 'unseen'))} may still be on air.`, blind, `R${remove.slice(1)} anyway?`].filter(Boolean).join(' ');
  const off = air.length + maybe.length;
  return [
    air.length ? `${listed(air)} ${air.length === 1 ? 'is' : 'are'} on air.` : '',
    maybe.length ? `${listed(maybe)} may be on air.` : '',
    blind,
    off ? `Take ${off === 1 ? 'it' : 'them'} off air and ${remove}?` : `R${remove.slice(1)}?`,
  ].filter(Boolean).join(' ');
}
