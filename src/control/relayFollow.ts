// WHICH PRESSES A GRAPHIC ON THE LOCAL RELAY REFUSES (#4570), for the exported operator pages.
//
// The controller and the control panel write a button's figures and its clock's time themselves, and
// wrote those of a press the graphic had refused too: Second half pressed while the clock ran put
// 45:00 on air with the next Stop. The rule is the hosted one (./machineFollow.ts); here it follows
// the program rows of the relay's log, which is what drives every output of an exported package.
//
// Three things differ from the hosted side. An output that reloads replays its airing over its newest
// values, so after every row the states a reload would give then are possible too. The log holds what
// a page sent beside a row (a clock's own Stop) as a row of its own, which is folded with that row.
// And an output applies a whole poll in one task, so its frame is longer (`RELAY_FRAME_MS`).
//
// Both functions are carried by the pages as their source, so each IS ITS OWN WHOLE SCOPE, as
// `createLivePress` is (./livePress.ts): nothing read outside its body, no object spread or rest, no
// `?.`, no `??`.

import type { ControlEventRow } from './hostedControl';
import type { ClockSpec } from './matchClockWire';
import { MACHINE_FOLLOW_PAGE_JS, type createMachineFollow, type FollowedMachine, type HeldClock, type StandsIn } from './machineFollow.ts';

type Msg = ControlEventRow['msg'];

/** One row of the relay's log. `at` is the relay's time of it; `refused` on its message says the page
 *  that sent it knew the graphic would not take it. */
export interface RelayRow {
  id: number;
  at?: number;
  graphic: string;
  stream?: string;
  msg: (Msg & { refused?: boolean; cue?: string | null }) | { t: 'cue'; cue: string | null };
}

export interface RelayFollower {
  row: (msg: RelayRow['msg'], at: number | undefined) => void;
  /** Another log began: an open output still stands where the last one left it. */
  lose: () => void;
  /** Null for a press that counts. A refused one may still stop the clock (`Followed.press`). */
  refuses: (msg: Msg, now: number) => { press?: string } | null;
}

/** What one graphic's outputs could show, followed from the relay's log. `stepPress` is what a page
 *  sends beside a row that moves the clock (`clockRowStep`). */
export function createRelayFollower(
  rules: ReturnType<typeof createMachineFollow>,
  machine: FollowedMachine,
  spec: ClockSpec | null,
  time: { runs: (value: string) => boolean; atStart: (value: string, spec: ClockSpec) => boolean; stepPress: (spec: ClockSpec, msg: Msg, value: string, at: number) => string | undefined },
): RelayFollower {
  // Where it stands as lived through the log, with every state a reload since would have given.
  let stands: StandsIn | undefined = rules.atRest(machine);
  // The airing as a reload replays it, from each place a Take can put the clock: at its start,
  // running, stopped part-way. Null while the graphic is off air, which a reload leaves at its start.
  let airing: (StandsIn | undefined)[] | null = null;
  let value: string | undefined;
  let beside: { event: string; skipped: boolean } | null = null;

  const clock = (at?: string): HeldClock | null => (spec ? { spec, value: at === undefined ? value : at } : null);
  const reloaded = (): (StandsIn | undefined)[] => {
    if (!airing) return [rules.atRest(machine)];
    if (!spec) return airing;
    if (stands && stands.doubt) return airing;
    const held = value === undefined ? spec.seed : value;
    if (time.runs(held)) return spec.countsDown || spec.stopsAt !== undefined ? [airing[1], airing[2]] : [airing[1]];
    return [time.atStart(held, spec) ? airing[0] : airing[2]];
  };
  const absorb = () => {
    if (!stands) return;
    const more = reloaded();
    const now = stands;
    if (more.some((s) => !s)) { stands = undefined; return; }
    stands = {
      states: now.states.map((states, i) => Array.from(new Set(states.concat(...more.map((s) => s!.states[i]))))),
      doubt: now.doubt,
      movedAt: now.movedAt,
    };
  };
  const lose = () => {
    const anywhere = rules.asReported(machine);
    stands = { states: anywhere.states, doubt: true };
    airing = null;
    value = undefined;
    beside = null;
  };
  const row = (sent: RelayRow['msg'], at: number | undefined) => {
    if (!sent || sent.t === 'cue') return;
    const msg = sent as Msg;
    const skipped = !!(sent as { refused?: boolean }).refused;
    const last = beside;
    beside = null;
    if (at === undefined) {
      const held = value;
      lose();
      value = held;
      at = 0;
    }
    const when = at;
    const replay = (step: Msg, press: string | undefined) => {
      if (airing) airing = airing.map((s) => rules.followCommand(machine, s, step, clock(), when).after(press, value));
    };
    if (last && msg.t === 'event' && msg.event === last.event) {
      // Folded with the row before it, but a reload skips a row marked refused and still runs this.
      if (last.skipped) { replay(msg, undefined); absorb(); }
      return;
    }
    if (spec && msg.t === 'update' && msg.data && msg.data[spec.field] !== undefined) value = String(msg.data[spec.field]);
    const press = spec ? time.stepPress(spec, msg, value === undefined ? spec.seed : value, when) : undefined;
    const told = rules.followCommand(machine, stands, msg, clock(), when);
    const besides = told.press || (told.msg ? press : undefined);
    if (told.msg === msg && !skipped && spec && msg.t === 'event' && msg.payload && msg.payload[spec.field] !== undefined) value = String(msg.payload[spec.field]);
    stands = told.after(besides, value);
    if (msg.t === 'stop') airing = null;
    else if (msg.t === 'play') {
      const partWay = spec && time.atStart('9:59', spec) ? '9:58' : '9:59';
      const from = spec ? [spec.resetTo, `${partWay}@${when || 1}`, partWay] : [undefined];
      airing = from.map((at0) => rules.followCommand(machine, rules.atRest(machine), msg, clock(at0), when).after(undefined, at0));
    } else if (!skipped) replay(msg, besides);
    if (besides) beside = { event: besides, skipped };
    absorb();
  };
  const refuses = (msg: Msg, now: number) => {
    if (msg.t !== 'event') return null;
    const told = rules.followCommand(machine, stands, msg, clock(), now);
    if (told.msg === msg) return null;
    return told.press ? { press: told.press } : {};
  };
  return { row, lose, refuses };
}

export interface RelayLogReader {
  /** Reads the log to its head. True once every row up to it has been followed, false when that
   *  failed or took longer than `capMs`. */
  read: (capMs: number) => Promise<boolean>;
}

/** The page's own reader of the relay's log for its followers, apart from every other read of it: one
 *  cursor, one read at a time, going on where a failed one ended. */
export function createRelayLogReader(
  followers: Record<string, RelayFollower>,
  get: (after: number) => Promise<{ rows: RelayRow[]; head: number; log?: number } | null>,
): RelayLogReader {
  const has = (name: string) => Object.prototype.hasOwnProperty.call(followers, name);
  let cursor = 0;
  let log = 0;
  let walking: object | null = null;
  // Who waits for the read under way, and who came after it had begun and needs the next one.
  let waiting: ((ok: boolean) => void)[] = [];
  const walk = () => {
    const me = {};
    walking = me;
    const asked = waiting;
    waiting = [];
    let stuck: ReturnType<typeof setTimeout>;
    const end = (ok: boolean) => {
      if (walking !== me) return;
      clearTimeout(stuck);
      walking = null;
      asked.forEach((done) => done(ok));
      if (waiting.length > 0) walk();
    };
    const page = () => {
      clearTimeout(stuck);
      stuck = setTimeout(() => end(false), 5000);
      get(cursor).then((data) => {
        if (walking !== me) return;
        if (!data || !data.rows) { end(false); return; }
        const now = data.log || 0;
        if ((log && now !== log) || data.head < cursor) {
          Object.keys(followers).forEach((name) => followers[name].lose());
          log = now;
          cursor = 0;
          page();
          return;
        }
        log = now;
        data.rows.forEach((row) => {
          cursor = row.id;
          if ((row.stream || 'program') === 'program' && has(row.graphic)) followers[row.graphic].row(row.msg, row.at);
        });
        if (data.rows.length > 0 && data.head > cursor) page();
        else end(true);
      }).catch(() => end(false));
    };
    page();
  };
  return {
    read: (capMs) =>
      new Promise((resolve) => {
        const late = setTimeout(() => resolve(false), capMs);
        waiting.push((ok) => { clearTimeout(late); resolve(ok); });
        if (!walking) walk();
      }),
  };
}

/** Two presses closer than this may reach an exported graphic inside one task: a poll of the relay
 *  (localReceiver.ts) and its answer. */
const RELAY_FRAME_MS = 500;
/** How long a press waits for the log before it goes as if nothing were known. */
const RELAY_READ_CAP_MS = 1000;

/**
 * The rule as an exported page's script declares it, over the clock block it already carries
 * (`MATCH_CLOCK_PAGE_JS`). `relayFollowers(graphics)` starts reading and answers
 * `refusal(name, msg, at)`, null for a press that counts, and `look(name)`, the read before it.
 */
export const RELAY_FOLLOW_PAGE_JS = `// ---- Which presses a graphic refuses (control/relayFollow.ts, control/machineFollow.ts) ----
${MACHINE_FOLLOW_PAGE_JS}
var createRelayFollower = (${String(createRelayFollower)});
var createRelayLogReader = (${String(createRelayLogReader)});
var RELAY_READ_CAP_MS = ${RELAY_READ_CAP_MS};
function relayFollowers(graphics) {
  var rules = createMachineFollow({
    originOf: clockOrigin,
    partOf: function (value) { return clockPartAt(value, false, 0); },
    seconds: clockSeconds,
    valueAt: clockValueAt,
    moves: function (msg, spec, value, now) { return clockRowStep(spec, msg, value, now) !== null; }
  }, ${RELAY_FRAME_MS});
  var followers = {};
  graphics.forEach(function (g) {
    if (!g.machine) return;
    followers[g.name] = createRelayFollower(rules, g.machine, g.clock || null, {
      runs: function (value) { return clockOrigin(value) !== null; },
      atStart: function (value, spec) { return clockPartAt(value, false, 0) === 0 && clockSeconds(value) === clockSeconds(spec.resetTo); },
      stepPress: function (spec, msg, value, at) { var step = clockRowStep(spec, msg, value, at); return step && step.press || undefined; }
    });
  });
  var reader = createRelayLogReader(followers, function (after) {
    return fetch('/relay/log?after=' + after).then(function (r) { return r.ok ? r.json() : null; });
  });
  var follows = function (name) { return Object.prototype.hasOwnProperty.call(followers, name); };
  return {
    follows: follows,
    start: function () { for (var any in followers) { reader.read(RELAY_READ_CAP_MS); return; } },
    look: function () { return reader.read(RELAY_READ_CAP_MS); },
    refusal: function (name, msg, at) { return follows(name) ? followers[name].refuses(msg, at) : null; }
  };
}`;

/** What a page needs of a graphic's machine: no timelines, only the calls that move its clock. */
export function machineForPage(machine: FollowedMachine | null): FollowedMachine | null {
  if (!machine) return null;
  return {
    path: machine.path,
    afterTake: machine.afterTake,
    groups: machine.groups.map((g) => ({
      id: g.id,
      initial: g.initial,
      states: g.states.map((s) => {
        const calls = (s.timeline?.calls ?? []).map(({ call }) => ({ call }));
        return calls.length > 0 ? { id: s.id, timeline: { calls } } : { id: s.id };
      }),
      transitions: g.transitions.map(({ from, to, trigger, event }) => ({ from, to, trigger, ...(event !== undefined ? { event } : {}) })),
    })),
  };
}
