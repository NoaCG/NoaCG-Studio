// WHAT THIS PAGE'S PRESSES MOVED HERE, so that one that never left can be taken back (#5062;
// docs/CLOUD_PLAYOUT.md "A dropped press leaves PROGRAM").
//
// A published press moves this page's PROGRAM at once, before the server answers. When it is dropped
// (./latePress.ts) and no copy of it can have reached the server, nothing of it is on air, and PROGRAM
// must not go on showing it.
//
// THE RULES
// 1. While a press of this page is out on a graphic, the page keeps what stood before the oldest one
//    (the BASE: the record of what was aired, and where the graphic stood) and every command that
//    moved the graphic here since, in order, whoever pressed it.
// 2. A press that ends leaves the list, or stays in it as landed. One the server refused or left alone,
//    or that never left, is nothing on air: it leaves. The list goes with the last press still out.
// 3. Only a DROPPED press moves the picture: it is the base with what the list still holds played onto
//    it. A Take or an Out still in the list after the press already is the picture, so nothing is run
//    again then.
// 4. A press whose outcome is not known may be on air, and a wire that answered anew made the base
//    old: nothing is taken back on that graphic until no press of it is out, or the row of the press
//    in doubt is heard.
//
// A fold over the session's `air` part, run in Node by scripts/own-picture.test.mjs. Nothing is sent,
// and the ON AIR marker is the sender's to give back (./markerSender.ts), before this is asked.

import type { ControlSendItem } from './hostedControl';
import type { ReplayItem } from './outputRecovery';
import type { AirPart } from './playoutSession';
import { programAndRemember, restoreProgram, type ClockSpecs } from './airState.ts';
import { oidOf } from './commandRoads.ts';
import { appearanceEquals, IDENTITY } from './cueAdjust.ts';
import { reportedTypedAir } from './outputRecovery.ts';

/** Where a graphic stood: the pose its stage last reported, if no command is newer, and the `next`s
 *  no stage took since (./multiview.ts `PoseClock`). */
export interface Stood {
  pose?: Parameters<typeof restoreProgram>[1][string];
  steps?: readonly ReplayItem[];
}

/** What a press came to on one graphic: on air, nothing of it on air, or not known. */
export type Came = 'landed' | 'nothing' | 'unknown';

/** What a dropped press leaves here. `clear`: nothing of it is on PROGRAM any more. */
export interface TakenBack {
  clear: boolean;
  air: AirPart;
  out: ControlSendItem[];
  /** The graphics rebuilt on air, each with the pose it was rebuilt from. */
  stood: ReadonlyMap<string, Stood>;
}

export interface OwnPicture {
  /** Commands about to move PROGRAM, those not applied here yet: `press` when they are this page's
   *  own, before the server answers. `air` is the record they are applied to. */
  moving(air: AirPart, items: readonly { graphic: string; msg: { t: string } }[], now: number, stood: (graphic: string) => Stood, press?: string): void;
  /** The record of this graphic was corrected with no command (`airState.ts` `placedLook`). */
  corrected(graphic: string, fold: (air: AirPart) => AirPart): void;
  /** Commands that came back from the server: a press of this page among them landed. */
  heard(items: readonly { msg: unknown }[]): void;
  /** A press ended. `came` says what it came to on each graphic it moved here. */
  ended(press: string, came: (graphic: string) => Came): void;
  /** A press was dropped and none of it can be on air: end it, and take it back (rule 3). */
  dropped(press: string, air: AirPart, specs: ClockSpecs, now: number): TakenBack;
}

/** The record's maps that a command moves and that say what is on air. Its counters (`moves`,
 *  `commandsBy`, `carried`, `holdBy`) guard reads that are out, and never go back. */
const KEPT = ['aired', 'looks', 'clocks', 'speaking', 'stands', 'typedAired', 'typedSteps', 'steps'] as const;
type Kept = Partial<Record<(typeof KEPT)[number], unknown>>;

const keptOf = (air: AirPart, graphic: string): Kept =>
  Object.fromEntries(KEPT.filter((key) => air[key] && graphic in air[key]!).map((key) => [key, (air[key] as Record<string, unknown>)[graphic]]));

function withKept(air: AirPart, graphic: string, kept: Kept): AirPart {
  const maps = Object.fromEntries(
    KEPT.filter((key) => air[key] || key in kept).map((key) => {
      const { [graphic]: _was, ...rest } = (air[key] ?? {}) as Record<string, unknown>;
      return [key, key in kept ? { ...rest, [graphic]: kept[key] } : rest];
    }),
  );
  return { ...air, ...maps };
}

interface Move {
  /** The press of this page it came with, until that press is known to have landed. */
  press: string | null;
  /** That press ended with an outcome this page does not know (rule 4), until its own row says it landed. */
  doubt: boolean;
  oids: readonly string[];
  replaces: boolean;
  plays: boolean;
  fold: (air: AirPart, specs: ClockSpecs) => { air: AirPart; out: ControlSendItem[] };
}
interface List {
  base: Kept;
  stood: Stood;
  /** The wire's answer the base belongs to (rule 4). */
  wire: AirPart['bootLive'];
  moves: Move[];
  /** The graphic was held for typed data this build cannot read when the list began. */
  unread: boolean;
}

/** A graphic held for typed data this build cannot read: PROGRAM does not draw what the record says. */
const heldUnread = (air: AirPart, graphic: string): boolean => air.holdBy?.[graphic]?.held ?? reportedTypedAir(air.reports?.[graphic])?.envelope === null;

const STATUS = ['cue', 'staged', 'live', 'ping'];

export function createOwnPicture(): OwnPicture {
  const lists = new Map<string, List>();
  /** The list goes with the last press still out. */
  const prune = (graphic: string) => {
    if (!lists.get(graphic)?.moves.some((move) => move.press !== null)) lists.delete(graphic);
  };
  const ended: OwnPicture['ended'] = (press, came) => {
    for (const [graphic, list] of [...lists]) {
      if (!list.moves.some((move) => move.press === press)) continue;
      const how = came(graphic);
      if (how === 'nothing') list.moves = list.moves.filter((move) => move.press !== press);
      else for (const move of list.moves) if (move.press === press) Object.assign(move, { press: null, doubt: how === 'unknown' });
      prune(graphic);
    }
  };
  return {
    moving(air, items, now, stood, press) {
      const program = items.filter((item) => !STATUS.includes(item.msg.t)) as ReplayItem[];
      for (const graphic of new Set(program.map((item) => item.graphic))) {
        let list = lists.get(graphic);
        if (!list) {
          if (press === undefined) continue;
          list = { base: keptOf(air, graphic), stood: stood(graphic), wire: air.bootLive, moves: [], unread: heldUnread(air, graphic) };
          lists.set(graphic, list);
        }
        const mine = program.filter((item) => item.graphic === graphic);
        list.moves.push({
          press: press ?? null,
          doubt: false,
          oids: mine.map((item) => oidOf(item.msg)).filter((oid): oid is string => oid !== null),
          replaces: mine.some(({ msg }) => msg.t === 'play' || msg.t === 'stop'),
          plays: mine.some(({ msg }) => msg.t === 'play'),
          fold: (from, specs) => programAndRemember(from, mine, specs, now),
        });
      }
    },
    corrected(graphic, fold) {
      lists.get(graphic)?.moves.push({ press: null, doubt: false, oids: [], replaces: false, plays: false, fold: (air) => ({ air: fold(air), out: [] }) });
    },
    heard(items) {
      const oids = new Set(items.map((item) => oidOf(item.msg)).filter((oid) => oid !== null));
      for (const [graphic, list] of [...lists]) {
        for (const move of list.moves) if (move.oids.some((oid) => oids.has(oid))) Object.assign(move, { press: null, doubt: false });
        prune(graphic);
      }
    },
    ended,
    dropped(press, air, specs, now) {
      const mine = [...lists].filter(([, list]) => list.moves.some((move) => move.press === press));
      let next = air;
      const out: ControlSendItem[] = [];
      const stood = new Map<string, Stood>();
      let clear = true;
      for (const [graphic, list] of mine) {
        const last = list.moves.map((move) => move.press === press).lastIndexOf(true);
        const stands = list.moves.slice(last + 1).some((move) => move.replaces);
        const rest = list.moves.filter((move) => move.press !== press);
        if (list.unread || list.moves.some((move) => move.doubt) || list.wire !== air.bootLive) {
          clear = false;
          continue;
        }
        if (stands) continue;
        const cue = air.liveCue[graphic];
        /** The stage holds the place and size of the press: what it goes back to, or the plain one. */
        const place = (look = IDENTITY): ControlSendItem[] => (appearanceEquals(air.looks?.[graphic] ?? IDENTITY, look) ? [] : [{ graphic, msg: { t: 'update', data: {}, appearance: look } }]);
        let from: AirPart = { ...withKept(air, graphic, list.base), bootReplay: null };
        const drawn: ControlSendItem[] = [];
        // A Take in the list brings its whole picture: what stood before it need not be drawn.
        if (cue && !rest.some((move) => move.plays)) {
          const run = restoreProgram(from, { [graphic]: list.stood.pose }, specs, now, { [graphic]: cue }, new Map([[graphic, list.stood.steps ?? []]]));
          from = run.air;
          drawn.push(...run.out);
          stood.set(graphic, list.stood);
        }
        for (const move of rest) {
          const run = move.fold(from, specs);
          from = run.air;
          drawn.push(...run.out);
        }
        next = withKept(next, graphic, keptOf(from, graphic));
        if (cue) out.push(...place(list.base.looks as typeof IDENTITY | undefined), ...drawn);
        else out.push({ graphic, msg: { t: 'stop' } }, ...place(from.looks?.[graphic]));
      }
      ended(press, () => 'nothing');
      return { clear, air: next, out, stood };
    },
  };
}
