// A PUBLISHED PRODUCTION'S WIRE ON THE PAGE: resolve, seed, follow, stop (production-page refactor
// spec §2, §3; docs/CLOUD_PLAYOUT.md).
//
// One start per published mode: the page starts it when the production is published and the
// backend is there, and stops it when either goes or the session ends (it registers its stop with
// `session.onDispose`). Its lifetime, in order:
//
//   resolve   `controlShowBySlug`, asked again on the renderer's backoff until it ANSWERS; the
//             marker's moves and the commands applied are read at the start of the attempt that
//             answers (./airState.ts `airAtRequest`)
//   seed      the reports, then the rows after them (`bootMonitorReplay`, and `bootClockReplay` for
//             the clocks off air), then one
//             `seedFromResolve`, which the moves guard skips on a layer this page took meanwhile,
//             and whole after any other marker write
//   catch-up  from the answer until the follow has read the log after the resolve, a Take on a
//             shared layer reads those rows into the page first (`bootOnAir`, #3132)
//   follow    the timed cues' arm wire (numbered log only), the log's history into the `log`
//             part, then `followControlLog` on both roads: commands to the page's `hear`, rows to
//             the log, the arm wire, the machine states and the data tree
//   hand-over numbered log only: at the follow's first join, one ping through the command path,
//             so an output that missed a frame while this page loaded reads it now (#1797)
//   seen      every 30 s, the output's last heartbeat and the header clock
//   stop      unsubscribe (also when the follow answers after the stop), the 30 s timer, the arm
//             wire. Every answer that lands after the stop changes nothing: no write, no call into
//             the page. In-flight requests are not aborted (§4.1 R3).
//
// The browser-only calls come in through `io` (./hostedControl.ts cannot be loaded in Node) and the
// page's own facts and setters through `page()`, read at each call, so a Node test drives the whole
// lifetime with a scripted wire. Only `.ts` runtime imports.

import type { CueArmWire, CueArmWireOptions, createCueArmWire } from './cueArmWire';
import type { LaneArm } from './cueAuto';
import type { LogEntry } from './eventLog';
import type {
  ControlEventRow,
  ControlFollowStatus,
  ResolvedControlShow,
  bootClockReplay,
  bootMonitorReplay,
  controlOutputSeenAt,
  controlPingSeq,
  controlShowBySlug,
  followControlLog,
  untilAnswered,
} from './hostedControl';
import type { PlayoutSession } from './playoutSession';
import type { LiveCueMap } from './liveCue';
import { airAtRequest, forgetBootReplay, logged, offAirClockGraphics, seedFromResolve, seedOffAirClocks, withReports, type AirAtRequest, type AppendLog, type ClockSpecs } from './airState.ts';
import { writeArms } from './cueArmEngine.ts';
import { handoverPingId } from './prepareLive.ts';
import { holdFastRoad, oidOf, resolveOut } from './commandRoads.ts';
import { withLiveCue } from './liveCue.ts';
import { serverClock, sinceForgotten, sinceHeard, sinceRead, sinceUnknown } from './airSince.ts';
import { leavesCleared, rowSeen, seedSelfClear, selfClearEpochReset, selfClearStopped, type SelfClearSpecs } from './selfClear.ts';
import { CONTROL_TAIL_PAGE, MAX_TAIL_PAGES } from './logFollow.ts';
import { SEQ_TAIL_PAGE } from './seqFollow.ts';

/** How many of this production's newest rows the action log seeds its history with
 *  (hostedControl.ts `hostedControlHistory`, #1698). */
export const LOG_HISTORY_SPAN = 400;
/** A hand-over ping refused for a moment is sent again this much later (#1797)… */
export const HANDOVER_RETRY_MS = 1_000;
/** …and one whose row has not come back live in this long: a frame arrives in well under a second. */
export const HANDOVER_CONFIRM_MS = 3_000;
/** How many more hand-over pings a start may send, for either reason. */
export const HANDOVER_RETRIES = 2;
/** How often the output's last heartbeat is asked, and the header clock moved. */
export const SEEN_EVERY_MS = 30_000;

/**
 * WHAT A RELOADED PAGE KNOWS IS ON AIR WHILE IT BOOTS (#2223, #3132). A Take sends the Out of
 * whatever else is up on its layer (./graphicVerbs.ts `takeSent`), found from this page's ON AIR
 * marker. The marker is seeded only once the rows after the reports are read, and hears another
 * screen's Takes only once the follow has joined and read the log after the resolve, so until then
 * a Take would send no Out and leave two graphics on one layer.
 *
 * The resolve's own answer names what the server's marker held (`bootRead`, from the start to the
 * seed). From the answer until the follow has caught up, a Take on a shared layer reads `bootOnAir`
 * instead: it waits for the seed, then reads the rows after the resolve on the road the follow will
 * replay and hands them to the page's own door (`hear`), so the marker holds another screen's Take
 * before this one goes. The follow's later copy of each row is dropped at that door, as a broadcast's
 * echo is. A row with no command id would apply twice there, so it is not handed over: where the
 * rows leave the marker is told back instead.
 * The timed cues' arm wire starts after the seed, so their Takes (./cueArmEngine.ts) wait for none
 * of this.
 */
interface BootRead {
  /** What the resolve said is on air, once it answered; null once the boot ended without one. */
  heard: LiveCueMap | null | undefined;
  answered: Promise<LiveCueMap | null>;
  /** The seed is in, or the boot stopped. */
  seeded: boolean;
  seed: Promise<void>;
  /** Reads the rows after the resolve into the page, while the follow has not caught up. */
  catchUp: (() => Promise<LiveCueMap>) | null;
  /** The last Take's catch-up: each is released after the one pressed before it. */
  released: Promise<unknown>;
}
const bootReads = new WeakMap<PlayoutSession, BootRead>();

/** While this session's wire boots: what its resolve said is on air, or the wait for that answer
 *  (null when the boot ends without one). Null once seeded, or when no wire is booting. */
export function bootRead(session: PlayoutSession): LiveCueMap | Promise<LiveCueMap | null> | null {
  const read = bootReads.get(session);
  if (!read || read.seeded) return null;
  return read.heard === undefined ? read.answered : read.heard;
}

/** Whether `bootOnAir` has anything to say: from the wire's start until the seed is in and the follow has
 *  caught up, or the boot ended without either. It reads nothing, so any row heard may ask (#5181). */
export function bootCatchingUp(session: PlayoutSession): boolean {
  const read = bootReads.get(session);
  return !!read && read.heard !== null && (!read.seeded || !!read.catchUp);
}

/**
 * What a Take on a shared layer counts as on air besides the marker while this session's wire
 * boots: `bootRead`, and from the answer until the follow caught up, the wait for the seed and the
 * rows after the resolve (heard into the page by then; what it returns is the moves of the rows the
 * page could not take). Null when no wire is booting. Each call reads the log and is released after the
 * one before it: only a Take asks here, anything else asks `bootCatchingUp`.
 */
export function bootOnAir(session: PlayoutSession): LiveCueMap | Promise<LiveCueMap | null> | null {
  const read = bootReads.get(session);
  if (!read || !bootCatchingUp(session)) return null;
  const rows = (): LiveCueMap | Promise<LiveCueMap> => {
    if (!read.catchUp) return read.heard ?? {};
    // Each Take reads for itself (a row can land between two presses), and is released in press
    // order, so the later of two Takes on a layer takes the earlier off.
    const mine = read.seed.then(() => read.catchUp?.() ?? {});
    const released = read.released.then(() => mine);
    read.released = released;
    return released;
  };
  if (read.heard === undefined) return read.answered.then((live) => (live === null ? null : rows()));
  return read.catchUp ? rows() : read.heard;
}

/** A press the boot held off the fast road has landed (#3140): read the rows after the resolve into
 *  the page once the seed is in, its own among them. Outside the Takes' press order (`bootOnAir`):
 *  hearing needs no release, and a slow read here must not hold a Take back. */
function bootCatchUp(session: PlayoutSession): Promise<unknown> {
  const read = bootReads.get(session);
  if (!read) return Promise.resolve();
  return read.seed.then(() => read.catchUp?.());
}

/** A wire's boot, from its start: `answer` when the resolve answered (with the read of the rows
 *  after it, on a wire), `end` once the seed is in (or the boot stopped), `caughtUp` once the
 *  follow has read the log after the resolve (or will not). A later start's boot replaces an
 *  earlier one's. */
export function beginBootRead(session: PlayoutSession): {
  answer: (live: LiveCueMap, catchUp?: () => Promise<LiveCueMap>) => void;
  end: () => void;
  caughtUp: () => void;
} {
  let settle!: (live: LiveCueMap | null) => void;
  let seeded!: () => void;
  const read: BootRead = {
    heard: undefined,
    answered: new Promise((resolve) => (settle = resolve)),
    seeded: false,
    seed: new Promise((resolve) => (seeded = resolve)),
    catchUp: null,
    released: Promise.resolve(),
  };
  bootReads.set(session, read);
  const over = () => {
    if (read.seeded && !read.catchUp && bootReads.get(session) === read) bootReads.delete(session);
  };
  return {
    answer: (live, catchUp) => {
      if (read.heard !== undefined) return;
      read.heard = live;
      read.catchUp = catchUp ?? null;
      settle(live);
    },
    end: () => {
      if (read.heard === undefined) {
        read.heard = null;
        settle(null);
      }
      read.seeded = true;
      seeded();
      over();
    },
    caughtUp: () => {
      read.catchUp = null;
      over();
    },
  };
}

/** Where these rows leave the ON AIR marker of the graphics they move, in order (./airState.ts
 *  `claimAndApply`). */
function markerMoves(rows: readonly ControlEventRow[]): LiveCueMap {
  return rows.reduce<LiveCueMap>((live, row) => (row.msg.t === 'cue' ? withLiveCue(live, row.graphic, row.msg.cue) : live), {});
}


/** The browser-only calls (./hostedControl.ts, ./cueArmRpc.ts) and the timer. */
export interface SessionWireIo {
  controlShowBySlug: typeof controlShowBySlug;
  untilAnswered: typeof untilAnswered;
  bootMonitorReplay: typeof bootMonitorReplay;
  bootClockReplay: typeof bootClockReplay;
  /** Null when the read failed: not known, never "no rows" (#1698). */
  hostedControlTail: (slug: string, after: number) => Promise<ControlEventRow[] | null>;
  hostedControlHistory: (slug: string, lastEventId: number, rows: number) => Promise<ControlEventRow[]>;
  /** One graphic's newest Take or Out still on the numbered log, null when none can be read (./airSince.ts). */
  newestMarkerRow?: (showId: string, graphic: string) => Promise<ControlEventRow | null>;
  /** The server's clock (./airSince.ts `serverClock` unless a test brings its own). */
  serverClock?: { heard: (at: number) => void };
  followControlLog: typeof followControlLog;
  controlOutputSeenAt: typeof controlOutputSeenAt;
  controlPingSeq: typeof controlPingSeq;
  createCueArmWire: typeof createCueArmWire;
  /** How the action log takes new lines (./eventLog.ts `appendLogEntries`). */
  appendLog: AppendLog;
  armRpc: CueArmWireOptions['rpc'];
  setInterval: (run: () => void, ms: number) => unknown;
  clearInterval: (timer: unknown) => void;
  setTimeout: (run: () => void, ms: number) => unknown;
}

/** What the wire asks of the page and tells it, read at each call. */
export interface SessionWirePage {
  /** The resolve failed and is being asked again (true), or that is over (false). */
  resolveWaiting: (waiting: boolean) => void;
  /** Before the first request: the previous answer's facts must not decide this one's road. */
  starting: () => void;
  /** The resolve answered: its heartbeat, published version, fast events and readers. */
  resolved: (resolved: ResolvedControlShow) => void;
  /** The resolve answered that no published production has this slug for this account. */
  unresolved?: () => void;
  /** The seed is done: what air holds is known here, and each graphic's reported machine state. */
  recovered: (resolved: ResolvedControlShow) => void;
  /** The live channel joined at this turn, and no read asked since has reached the end of the log: what it
   *  missed is not known. `level` ends it. `again`: not the page's first join, so that read waits for the
   *  rejoins' spread (./logFollow.ts `REJOIN_REFILL_SPREAD_MS`) unless the page asks for one itself. */
  behind?: (joinedAt: number, again: boolean) => void;
  /** A read of the log reached its end, and it was asked after the page last woke up (`wokeAt`). */
  level?: () => void;
  /** The turn (./logFollow.ts `askTurn`) at which the page last woke up: a read asked before it says
   *  what was on air before the sleep. */
  wokeAt?: () => number;
  /** The rundown's cues, for a live layer no renderer has reported. */
  cues: () => readonly { id: string; values: Record<string, string> }[];
  /** The clocks the production's graphics carry. */
  clocks: () => ClockSpecs;
  /** The graphics that can take themselves off (./controlModel.ts `selfClearing`). */
  selfClearing: () => SelfClearSpecs;
  /** The timed cues' arm wire, while there is one. */
  armWire: (wire: CueArmWire | null) => void;
  /** Whether the server keeps this production's arms ('pending' again at the stop). */
  armsServer: (state: 'pending' | 'on' | 'missing') => void;
  /** The server said `ok` to this page's fire. */
  fire: (graphic: string, arm: LaneArm) => void | Promise<void>;
  /** This page cannot judge that arm's next cue yet (./cueArmEngine.ts `unready`). */
  fireUnready?: (arm: LaneArm) => boolean;
  note: (text: string) => void;
  follow: (status: ControlFollowStatus) => void;
  commandStatus: (status: string) => void;
  /** Commands from either road (the page claims them once, ./airState.ts `claimAndApply`); a
   *  durable row carries its log id (the typed follow keeps it, ./typedFollow.ts). */
  hear: (items: { graphic: string; msg: ControlEventRow['msg']; id?: number }[]) => void;
  /** A renderer reported a graphic's machine state. */
  machineState: (graphic: string, state: { groups?: Record<string, string> } | null) => void;
  /** A command row at this position: every expected output owes it (live-publishing G2 section 6). */
  owe?: (at: number, graphic: string) => void;
  /** The production was published again: positions start over in a new log. */
  epochReset?: () => void;
  /** The tree moved server-side: read it again. */
  refreshData: () => void;
  /** A row as the action log names it, or null for a row it does not show. */
  describe: (row: ControlEventRow) => LogEntry | null;
  /** The output's last heartbeat. */
  seenAt: (at: string) => void;
  /** The 30 s tick, for the header clock. */
  tick: () => void;
}

export interface SessionWireAdapters {
  slug: string;
  showId: string;
  page: () => SessionWirePage;
  /**
   * A VIEW-ONLY reader (the multiview tab, obs-scene-operations AC-6): it follows air and writes
   * nothing, so it sends no hand-over ping and arms no timed cue. Both are a playout page's duties;
   * a watcher doing them would put rows on the log, or fire a timed cue a second time.
   */
  watchOnly?: boolean;
  /** Follow the timed cues and end none (control/cueArmWire.ts `followOnly`). */
  followArms?: boolean;
}

export function startSessionWire(session: PlayoutSession, io: SessionWireIo, adapters: SessionWireAdapters): () => void {
  const { slug, showId, page, watchOnly = false, followArms = false } = adapters;
  let stopped = false;
  let unsubscribe: (() => void) | null = null;
  let arm: CueArmWire | null = null;
  const live = () => !stopped && session.alive();
  const tail = (after: number) => io.hostedControlTail(slug, after);
  // The boot a Take on a shared layer reads (`bootOnAir`): from here until the follow caught up.
  const boot = beginBootRead(session);
  /** The follow was asked for: from then on, its catch-up ends the boot's rows read. */
  let following = false;
  // THIS PAGE'S OWN PRESSES take the durable road from the answer until the follow caught up (#3140,
  // ./commandRoads.ts `holdFastRoad`): each, once landed, reads the rows after the resolve into the
  // page, so the older rows the follow will replay are on this monitor before it, never after. A
  // press made before the answer waits for it (`resolveOut`, #3181), even where the road is known.
  let releaseFastRoad = () => {};
  let answered = () => {};
  const caughtUp = () => {
    answered();
    boot.caughtUp();
    releaseFastRoad();
  };

  const run = async () => {
    // Before the await: the previous answer must not decide this one's road while it is in flight.
    page().starting();
    session.apply((parts) => ({ ...parts, air: forgetBootReplay(parts.air) }));
    let at!: AirAtRequest;
    const answer = await io.untilAnswered(
      () => {
        // At the start of the round trip that ANSWERS: an answer older than the screen must not
        // overwrite it.
        at = airAtRequest(session.air.get());
        return io.controlShowBySlug(slug);
      },
      { stop: () => !live(), onRetry: () => page().resolveWaiting(true) },
    );
    if (!live()) return;
    page().resolveWaiting(false);
    const resolved = answer.ok ? answer.value : null;
    if (!resolved) {
      page().unresolved?.();
      return;
    }
    // Before any await from the answer: a press that waited for it resumes on a timer task
    // (./hostedControl.ts `roadDecided`), after this, and is held.
    // A press it held that went unanswered asks whether its row is after the resolve (#3182): one
    // read that hands nothing to the page and waits for no seed (./commandRoads.ts `heldRowsHave`).
    releaseFastRoad = holdFastRoad(
      showId,
      () => void bootCatchUp(session).catch(() => {}),
      async () => (live() ? (await after()).map((row) => row.msg) : []),
    );
    answered();
    // The rows the follow will replay, read for a Take on a shared layer until it has (#3132).
    // Only what the read needs: the closure lives on the boot's record until the follow caught up.
    const { seq: seqPlan, lastEventId } = resolved;
    /** The rows the catch-up handed to the page, until the follow passes them. */
    const handed = new Set<number>();
    const pageSize = seqPlan ? SEQ_TAIL_PAGE : CONTROL_TAIL_PAGE;
    const after = async (): Promise<ControlEventRow[]> => {
      const rows: ControlEventRow[] = [];
      let from = seqPlan ? seqPlan.from : lastEventId;
      for (let pages = 0; pages < MAX_TAIL_PAGES; pages += 1) {
        let got: ControlEventRow[];
        if (seqPlan) {
          const answer = await seqPlan.tail(from, seqPlan.epoch);
          // Republished meanwhile: these rows are another log's, and the follow starts over.
          if (!answer || answer.reset || answer.epoch !== seqPlan.epoch) return rows;
          got = answer.rows;
          if (answer.rows.length > 0) from = answer.rows[answer.rows.length - 1].seq;
        } else {
          // A failed page ends the read with the rows before it: a prefix in id order, so every
          // move it carries is real. The follow has not caught up then, so the next Take reads again.
          const page = await tail(from);
          if (!page) return rows;
          got = page;
          if (got.length > 0) from = got[got.length - 1].id;
        }
        rows.push(...got);
        if (got.length < pageSize) break;
      }
      return rows;
    };
    boot.answer(resolved.liveCue, async () => {
      const rows = await after().catch(() => []);
      if (!live()) return {};
      // Each row once, by its log id: the door's own memory of command ids is bounded, and a long
      // catch-up read again by the next Take, or replayed by the follow, would outrun it.
      // A row with no command id is not handed (the follow replays it, and the door could not
      // drop that copy), and nothing after it is: a later row heard now would land under it (#3140).
      // Where all the rows leave the marker is told back all the same.
      const firstBare = rows.findIndex((row) => oidOf(row.msg) === null);
      const once = (firstBare < 0 ? rows : rows.slice(0, firstBare)).filter((row) => !handed.has(row.id));
      for (const row of once) handed.add(row.id);
      // One at a time, as the follow hands them: the last cue row heard is what the marker names (#4565).
      for (const row of once) page().hear([{ graphic: row.graphic, msg: row.msg, id: row.id }]);
      return markerMoves(rows);
    });
    page().resolved(resolved);
    // The reports must be in hand before the seed commits and the boot recovery fires.
    session.apply((parts) => ({ ...parts, air: withReports(parts.air, resolved.live) }));
    // …and the rows after each report (a report trails its graphic's last change by 800 ms).
    const sinceReports = await io.bootMonitorReplay(slug, resolved);
    if (!live()) return;
    const p = page();
    session.apply((parts) => ({ ...parts, air: seedSelfClear(seedFromResolve(parts.air, resolved, sinceReports, at, p.cues(), p.clocks()), resolved, sinceReports, p.selfClearing()) }));
    boot.end();
    // …then, read apart so the seed above never waits for it, each off-air clock's report and the
    // rows after it: the monitor keeps a clock through an Out, as every output does (#1906).
    const offAir = offAirClockGraphics(resolved, p.clocks());
    if (offAir.length > 0) {
      void io.bootClockReplay(slug, resolved, offAir).then(
        (replay) => {
          if (live()) session.apply((parts) => ({ ...parts, air: seedOffAirClocks(parts.air, resolved, replay, at, page().clocks(), Date.now()) }));
        },
        () => {},
      );
    }
    p.recovered(resolved);
    // TIMED CUES, published: only on the numbered log, whose seq orders the arm rows.
    if (resolved.seq && !watchOnly) {
      const wire = io.createCueArmWire({
        slug,
        get: session.arms.get,
        set: (arms) => writeArms(session, arms),
        fire: (graphic, a) => page().fire(graphic, a),
        unready: (a) => page().fireUnready?.(a) ?? false,
        note: (text) => page().note(text),
        ...(followArms ? { followOnly: true } : {}),
        rpc: io.armRpc,
      });
      arm = wire;
      page().armWire(wire);
      wire.start((state) => {
        if (!live()) return;
        if (state === 'missing') {
          wire.stop();
          arm = null;
          page().armWire(null);
        }
        page().armsServer(state);
      });
    } else {
      page().armsServer('missing');
    }
    const history = await io.hostedControlHistory(slug, resolved.lastEventId, LOG_HISTORY_SPAN);
    if (!live()) return;
    // THE HAND-OVER (#1797). A frame on `seq-<show>` can be lost, and an output finds out only when
    // the next frame arrives with a gap in front of it, or at the 30 s poll. The endurance run lost
    // one while this page reloaded: a value applied mid-reload stayed off air until the next one.
    // So once this page's road to the log is up, it sends a ping through the numbered path
    // (migration 0072): it airs nothing and moves only the head's seq, so an output with a gap in
    // front of it reads the tail and applies what it missed, once and in seq order. Nothing is
    // resent and no older value can air. Outputs do not answer it, so it cannot take the place of a
    // Prepare for Live press's answer.
    //
    // The ping's frame takes the road that lost the first one, so it is CONFIRMED: this page follows
    // the same topic, and a frame the database could not send reaches nobody. A ping whose row has
    // not come back live within HANDOVER_CONFIRM_MS of its send (absent, only through a tail read, or
    // its call never answered) is sent again, and so is one refused for a moment (the head lock, the
    // burst cap, a call that threw): HANDOVER_RETRIES more at most. A lasting refusal ends it. Once
    // per start, never on a timer, as 0072 asks.
    let handedOver = false;
    /** The ping waiting to come back live, and whether this follow is replaying a tail read. */
    let awaiting: string | null = null;
    let replaying = false;
    const ping = (retries: number) => {
      const id = handoverPingId();
      awaiting = id;
      const again = (ms: number) => {
        if (retries === 0) return;
        io.setTimeout(() => {
          if (live() && awaiting === id) ping(retries - 1);
        }, ms);
      };
      // The wait runs from the send: a call that never answers must not hold the hand-over.
      again(HANDOVER_CONFIRM_MS);
      void io.controlPingSeq(slug, id).then(
        (answer) => {
          if (!live() || answer.ok) return;
          if (answer.passing) again(HANDOVER_RETRY_MS);
          else if (awaiting === id) awaiting = null;
        },
        // A call that threw (the client's chunk failed to load) is a moment's refusal too.
        () => {
          if (live()) again(HANDOVER_RETRY_MS);
        },
      );
    };
    // Sent once the join's own tail read is done: a ping that read brought back would be taken
    // for lost, and its live frame, behind the cursor by then, never seen.
    let joined = false;
    let busy = false;
    const handOver = () => {
      // `walked`: the join's read reached the end of the log, not merely ended (#1698).
      if (watchOnly || handedOver || !resolved.seq || !joined || !walked || busy || !live()) return;
      handedOver = true;
      ping(HANDOVER_RETRIES);
    };
    // Caught up once a read of the follow's (the join's, or a poll's where the socket never joins)
    // has brought the log after the resolve in (#3132): a read that REACHED the end (`onLevel`). A
    // read that failed ends a walk too, and then nothing was read (#1698).
    let walked = false;
    const level = () => {
      if (walked && !busy) caughtUp();
    };
    // ANOTHER SCREEN'S BROADCAST is applied only once a read of the follow's has reached the end
    // since the channel last joined (#3181): heard before the join's walk, the walk's replay of an
    // older row on its graphic would land over it, and its own row would be dropped as its echo.
    // Not applied, it is not claimed, so its row brings it in log order. While a walk is in flight
    // the follow stands the fast road down itself (./hostedControl.ts `followControlLog`).
    let levelSinceJoin = false;
    /** The turn of the latest read that reached the end. */
    let levelledAt = 0;
    let subscribed = false;
    // A REJOIN ON THE ID ROAD (#3292): its walk starts after a spread of up to 5 s
    // (./logFollow.ts `REJOIN_REFILL_SPREAD_MS`), and the follow stands the fast road down only
    // once it starts. From the edge until that walk has levelled, this page's own presses take the
    // durable road, as a boot's do (`holdFastRoad`): applied here at once, the walk's replay of an
    // older missed row would land over them. Their rows come back after the missed ones, in id
    // order. Only that walk's level reopens the gate above: one that started before the edge may
    // have read the log before the missed rows were there.
    let rejoining = false;
    let releaseRejoin = () => {};
    const described = history.map((row) => page().describe(row)).filter((e): e is LogEntry => !!e);
    session.apply((parts) => ({ ...parts, log: logged(parts.log, described, io.appendLog) }));
    // SINCE WHEN EACH GRAPHIC IS ON AIR (./airSince.ts): from the rows just read, and one read more for a
    // graphic that has been up longer than they reach. Only the numbered log's stamps are in its order.
    let epochs = 0;
    if (resolved.seq) {
      const specs = page().selfClearing();
      const read = (rows: ControlEventRow[]) => session.apply((parts) => ({ ...parts, air: sinceRead(parts.air, rows, specs) }));
      read([...history].sort((a, b) => a.id - b.id));
      // One after the other, and never for a graphic that takes itself off: its reports are not read.
      void (async () => {
        for (const graphic of watchOnly ? [] : sinceUnknown(session.air.get()).filter((g) => !specs.has(g))) {
          const row = await io.newestMarkerRow?.(showId, graphic).catch(() => null);
          if (!live() || epochs > 0) return;
          if (row) read([row]);
        }
      })();
    }
    const off = await io.followControlLog({
      showId,
      from: resolved.lastEventId,
      tail,
      seq: resolved.seq,
      onEpochReset: () => {
        handed.clear();
        arm?.reset();
        if (!live()) return;
        session.apply((parts) => ({ ...parts, air: sinceForgotten(selfClearEpochReset(parts.air)) }));
        epochs += 1;
        page().epochReset?.();
      },
      onReplay: (now) => (replaying = now),
      onStatus: (s) => {
        if (!live()) return;
        page().follow(s);
        if (s.status === 'SUBSCRIBED' && s.joinedAt > levelledAt) page().behind?.(s.joinedAt, levelledAt > 0);
        if (s.status === 'SUBSCRIBED') {
          // A (re)join reads what the channel missed: until that read is in, no broadcast.
          if (!subscribed) levelSinceJoin = false;
          joined = true;
        }
        subscribed = s.status === 'SUBSCRIBED';
        handOver();
      },
      onBusy: (now) => {
        busy = now;
        if (live()) level();
        handOver();
      },
      onRejoin: (now) => {
        // A hold taken after the stop would never be released.
        if (now && !live()) return;
        if (now) {
          levelSinceJoin = false;
          if (!rejoining) releaseRejoin = holdFastRoad(showId, () => {});
        } else {
          levelSinceJoin = true;
          releaseRejoin();
        }
        rejoining = now;
      },
      onLevel: (asked) => {
        walked = true;
        levelledAt = Math.max(levelledAt, asked);
        if (!rejoining) levelSinceJoin = true;
        // While a rejoin's own walk is due (the id road), a walk for a gap does not read a row that committed
        // late below the cursor: only that walk's level says that nothing was missed.
        if (live() && !rejoining && asked > (page().wokeAt?.() ?? 0)) page().level?.();
        if (live()) level();
        handOver();
      },
      onCommandStatus: (s) => {
        if (live()) page().commandStatus(s);
      },
      // THE FAST ROAD: the same verbs, broadcast before their rows.
      onCommand: (items) => {
        if (live() && levelSinceJoin) page().hear(items);
      },
      onRow: (row) => {
        if (!live()) return;
        const msg = row.msg;
        if (typeof row.seq === 'number' && row.created_at && !replaying) (io.serverClock ?? serverClock).heard(Date.parse(row.created_at));
        if (msg.t === 'ping' && msg.id === awaiting && !replaying) awaiting = null;
        // What says a graphic took itself off (./selfClear.ts): on both sides of the door, which may
        // move the marker by this very row.
        const seen = () => session.apply((parts) => ({ ...parts, air: rowSeen(parts.air, row, page().selfClearing()) }));
        seen();
        // The same door the broadcast comes through; the second copy is dropped there. A row the
        // boot's catch-up already handed over is not handed again.
        if (!handed.delete(row.id) && !leavesCleared(session.air.get(), row)) {
          page().hear([{ graphic: row.graphic, msg, id: row.id }]);
          if (msg.t === 'cue') seen();
        }
        if (typeof row.seq === 'number') session.apply((parts) => ({ ...parts, air: sinceHeard(parts.air, row) }));
        arm?.row(row);
        const t = msg.t;
        // A command PRESSED is owed (E1): a data road's row (`src`, a feed or the data API) is not a
        // press, and a feed writing every 200 ms would otherwise keep the light grey for good.
        const pressed = (msg as { src?: unknown }).src === undefined;
        if (pressed && typeof row.seq === 'number' && row.graphic && (t === 'update' || t === 'play' || t === 'stop' || t === 'next' || t === 'step' || t === 'event' || t === 'snap')) {
          page().owe?.(row.seq, row.graphic);
        }
        if (msg.t === 'live') {
          page().machineState(row.graphic, msg.state ?? null);
          // A newer report than the boot's: a rebuild reads what this page has seen since.
          session.apply((parts) => ({ ...parts, air: forgetBootReplay(parts.air) }));
        }
        // THE TREE MOVED SERVER-SIDE: any `src` row but typing and a marker (a feed, or a press on
        // another dashboard), durable only.
        else if (msg.t !== 'staged' && msg.t !== 'cue' && typeof (msg as { src?: string }).src === 'string') {
          page().refreshData();
        }
        const entry = page().describe(row);
        if (entry) session.apply((parts) => ({ ...parts, log: logged(parts.log, [entry], io.appendLog) }));
      },
    });
    following = true;
    // A follow that answers after the stop is ended at once, never left running.
    if (stopped) {
      off();
      releaseRejoin();
    } else
      unsubscribe = () => {
        off();
        releaseRejoin();
      };
  };

  const seen = io.setInterval(() => {
    page().tick();
    void io.controlOutputSeenAt(showId).then((at) => {
      if (live() && at !== null) page().seenAt(at);
    });
  }, SEEN_EVERY_MS);

  let unregister = () => {};
  const stop = () => {
    if (stopped) return;
    stopped = true;
    boot.end();
    caughtUp();
    unregister();
    page().resolveWaiting(false);
    session.apply((parts) => ({ ...parts, air: sinceForgotten(selfClearStopped(parts.air)) }));
    unsubscribe?.();
    unsubscribe = null;
    io.clearInterval(seen);
    arm?.stop();
    arm = null;
    page().armWire(null);
    page().armsServer('pending');
  };
  unregister = session.onDispose(stop);
  // A session that had already ended stopped it just now: nothing is asked.
  // The boot ends with the run at the latest: a resolve that never answered, a read that threw.
  if (!stopped) {
    answered = resolveOut(slug);
    void run().finally(() => {
      answered();
      boot.end();
      if (!following) caughtUp();
    });
  } else {
    boot.end();
    caughtUp();
  }
  return stop;
}
