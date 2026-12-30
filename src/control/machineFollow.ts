// WHICH PRESSES A GRAPHIC TAKES (#4546).
//
// A graphic refuses a press by itself: an event does something only where its state machine has an
// arrow for it from the state it stands in (templates/shared/animRuntime.ts), and a refused one
// applies no payload. The output (output/main.ts) and the PROGRAM monitor (./airState.ts) each keep
// their own record of a graphic's values, and wrote a refused press into it all the same. A soccer
// set's Second half pressed while the clock ran left the picture right and the record at 45:00, and
// the next Stop or reload put that on air.
//
// So both follow the machine from the same commands, as the SET of states each group could stand in.
// Whatever is not certain adds states: a timer, a countdown that ran out. A press is refused only
// where no state in the set takes it; in doubt it counts, as it always did.

import { locateAnimData } from '../assets/animationLiteral.ts';
import type { ControlEventRow } from './hostedControl';
import { clockOriginOf, clockRowEffect, clockPartOf, clockSeconds, clockValueAt, type ClockSpec } from './matchClockWire.ts';

interface Arrow {
  from: string;
  to: string;
  trigger: string;
  event?: string;
}
interface Group {
  id: string;
  initial: string;
  defaultPath?: string[];
  states: { id: string; timeline?: { calls?: { call: string }[] } | null }[];
  transitions: Arrow[];
}

/** A graphic's state machine as this module follows it: read once, never written to. */
export interface FollowedMachine {
  /** The main group first, as the runtime keeps them. */
  readonly groups: readonly Group[];
  /** The main group's ordered walk; its last state is the Out. */
  readonly path: readonly string[];
  /** Whether a Take puts the clock's group where the clock stands (#4164): code from before that
   *  leaves it at its start, unless the runtime upgrades it. */
  readonly afterTake: 'no' | 'maybe' | 'yes';
}

/** Per group, the states it could stand in. */
type States = readonly (readonly string[])[];

/** Where a graphic could stand, and whether the record of its match clock is in doubt: a press that
 *  moves the clock counted though the graphic may have refused it, or another press for the clock came in
 *  the same frame after one, which the graphic's clock can take in the other order. The record can then hold a time that stands while
 *  the graphic's runs, so nothing is concluded from it until a Reset it surely took. */
export interface StandsIn {
  readonly states: States;
  readonly doubt: boolean;
  /** When the last press that moves the clock counted. */
  readonly movedAt?: number;
}

/** The match clock beside the machine: what decides where a Take and a countdown's zero leave it. */
export interface HeldClock {
  spec: ClockSpec;
  value: string | undefined;
}

// ── Reading it ──────────────────────────────────────────────────────────────────────────────

/** The match clock's own functions (templates/shared/matchClock.ts) that read or move the machine. */
const CLOCK_FUNCTIONS = ['matchClockAfterTake', 'matchClockShowState', 'matchClockSettlePress'];
/** What a design may name and still never move its machine: reading the state, wrapping the reset, the
 *  marks the text fitting leaves on an element. */
const HARMLESS = /^noacg(?:MachineState|ResetGraphic|Stage(?:Late|Rows)|KeptSize)$/;

/** The `{ … }` that opens at or after `from`, as its end index, or -1. Quoted braces do not count. */
function blockEnd(js: string, from: number): number {
  let depth = 0;
  let quote = '';
  for (let i = js.indexOf('{', from); i >= 0 && i < js.length; i += 1) {
    const c = js[i];
    if (quote) {
      if (c === '\\') i += 1;
      else if (c === quote) quote = '';
    } else if (c === "'" || c === '"') quote = c;
    else if (c === '{') depth += 1;
    else if (c === '}' && --depth === 0) return i + 1;
  }
  return -1;
}

/**
 * Does code outside the animation block move the machine by itself? Every word of the runtime's
 * (`noacg…`) and every call of the graphic's own play, stop or next must be one this module knows:
 * the match clock's, or a harmless one. A design that dispatches an event, takes itself off or
 * reaches into the pointers stands where no command says.
 */
function movesItself(js: string): boolean {
  const open = js.indexOf('/* == ANIMATION');
  const close = js.indexOf('/* == END ANIMATION');
  if (open < 0 || close < open) return true;
  let own = (js.slice(0, open) + js.slice(close)).replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|\s)\/\/[^\n]*/g, '$1');
  const cut = (at: number) => {
    const end = at < 0 ? -1 : blockEnd(own, at);
    if (end > 0) own = own.slice(0, at) + own.slice(end);
  };
  for (const name of CLOCK_FUNCTIONS) cut(own.indexOf(`function ${name}(`));
  // …and where it wraps the runtime's play and stop.
  const wrap = /if \(typeof noacgMachinePlay === 'function'\) \{\s*var matchClockMachine/.exec(own);
  if (wrap) cut(wrap.index);
  // …and where a countdown's minute presses run at once (templates/shared/clock.ts).
  cut(own.search(/if \(typeof noacgDispatch === 'function'\) \{\s*var clockDispatch\b/));
  if ((own.match(/(?<![\w$])noacg\w+/g) ?? []).some((word) => !HARMLESS.test(word))) return true;
  // The graphic's own verbs, called, handed on as a value or named on the window. A local variable
  // of the same name (the text fitting has a `next`) is not one.
  const verbs = ['play', 'stop', 'next'];
  for (const name of verbs) for (const its of [`function ${name}(`, `window.${name} = function (`]) cut(own.indexOf(its));
  const words = own.replace(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"/g, "''");
  return /(?<![\w$])(?:buildInTimeline|buildOutTimeline|revealNextStep)(?![\w$])/.test(own)
    || /(?<![\w$])(?:window|globalThis|self|this)\s*(?:\.\s*(?:play|stop|next)(?![\w$])|\[)/.test(own)
    || verbs.some((name) => {
      const word = new RegExp(`(?<![\\w$.-])${name}(?![\\w$-]|\\s*:)`, 'g');
      const left = withoutOwnWord(words, new RegExp(`\\bvar ${name}\\b`), word);
      return left !== null && left.search(word) >= 0;
    });
}

/** The code with `word` gone from each function that declares a variable of that name, or null where one
 *  outside every function does: there the word says nothing. Inner functions first, so that a clock's
 *  own `stop` hides no use of the graphic's beside it. */
function withoutOwnWord(js: string, declares: RegExp, word: RegExp): string | null {
  let code = js;
  const starts: number[] = [];
  js.replace(/\bfunction\b/g, (its, at: number) => (starts.unshift(at), its));
  for (const at of starts) {
    const end = blockEnd(code, at);
    const body = end < 0 ? '' : code.slice(at, end);
    if (declares.test(body)) code = code.slice(0, at) + body.replace(word, (its) => ' '.repeat(its.length)) + code.slice(end);
  }
  return declares.test(code) ? null : code;
}

const isGroup = (g: Partial<Group> | null | undefined): g is Group =>
  !!g && typeof g.id === 'string' && typeof g.initial === 'string' &&
  Array.isArray(g.states) && g.states.every((s) => typeof s?.id === 'string') && g.states.some((s) => s.id === g.initial) &&
  Array.isArray(g.transitions) && g.transitions.every((t) => typeof t?.from === 'string' && typeof t.to === 'string');

/** The machine to follow, or null for a graphic whose presses all count: one with no machine, one
 *  that cannot be read, and one whose own code moves it. */
export function machineToFollow(js: string): FollowedMachine | null {
  try {
    const at = locateAnimData(js);
    if (!at) return null;
    const { machine, steps } = JSON.parse(js.slice(at.start, at.end)) as { machine?: { groups?: Group[] }; steps?: Group['states'][number]['timeline'][] };
    const groups = machine?.groups;
    if (!Array.isArray(groups) || groups.length === 0 || !groups.every(isGroup) || movesItself(js)) return null;
    const path = groups[0].defaultPath ?? [];
    if (path.length === 0) return null;
    // A clock the entrance itself starts is left to the entrance (`matchClockAfterTake`).
    const entrance = (steps?.[0]?.calls ?? []).some((c) => c.call === 'startMatchClock' || c.call === 'resetMatchClock');
    const afterTake = entrance ? 'no' : js.includes('function matchClockAfterTake(') ? 'yes' : 'maybe';
    return { groups, path, afterTake };
  } catch {
    // Code edited by hand that this cannot read: every press counts.
    return null;
  }
}

// ── Following it ────────────────────────────────────────────────────────────────────────────

/** The clock's arithmetic, given to the rule: the app's (./matchClockWire.ts) or an exported page's
 *  own copy of it (./matchClockPageJs.ts). */
export interface ClockReading {
  originOf: (value: string | undefined) => number | null;
  partOf: (value: string | undefined) => number;
  seconds: (value: string | undefined) => number;
  valueAt: (value: string | undefined, countsDown: boolean, now: number, stopsAt?: number) => string;
  /** Whether this command moves the clock by itself. */
  moves: (msg: ControlEventRow['msg'], spec: ClockSpec, value: string, now: number) => boolean;
}

/**
 * What one command counts as in the record of a graphic's values, and where the graphic then stands.
 *
 * `msg` is null for a press the graphic refuses: no payload, no clock effect. One refused press still
 * stops the clock (#4114): a scorebug saved before #3196 drops an Interval pressed again without a
 * Resume, and its clock has no arrow for it from any state, so the clock would run through the break.
 * It counts as the clock's own Stop, which the caller also sends (`press`), and as nothing else.
 */
export interface Followed {
  msg: ControlEventRow['msg'] | null;
  press?: string;
  /** Where it stands after the command, given what was sent beside it (`./matchClockWire.ts`
   *  `pressBeside`) and the clock's value once the command has run. */
  after: (press: string | undefined, value: string | undefined) => StandsIn | undefined;
}

/**
 * THE RULE. `frameMs`: two presses closer than this may reach the graphic inside one frame.
 *
 * The exported operator pages carry it as its source (`MACHINE_FOLLOW_PAGE_JS`, #4570), so it IS ITS
 * OWN WHOLE SCOPE, as `createLivePress` is (./livePress.ts): it reads nothing outside its body, and
 * uses no syntax the build lowers into a shared helper (no object spread or rest, no `?.`, no `??`).
 */
export function createMachineFollow(time: ClockReading, frameMs: number) {
  const only = (...states: string[]): string[] => [...new Set(states)];

  const starts = (machine: FollowedMachine): States => machine.groups.map((g) => [g.initial]);
  const anywhere = (machine: FollowedMachine): States => machine.groups.map((g) => g.states.map((s) => s.id));

  /** A graphic that has just loaded: every group at its start. */
  const atRest = (machine: FollowedMachine): StandsIn => ({ states: starts(machine), doubt: false });
  /** A graphic known by its report alone: its values are the report's, its states any until a pose. */
  const asReported = (machine: FollowedMachine): StandsIn => ({ states: anywhere(machine), doubt: false });

  /** What a page followed, unless the graphic was edited since: other groups or states say nothing. A
   *  page that holds no time for the clock has nothing in doubt: what it sends first is the time. */
  const stillOf = (machine: FollowedMachine, stands: StandsIn | undefined, clock: HeldClock | null): StandsIn =>
    stands && stands.states.length === machine.groups.length && stands.states.every((states, i) => states.every((id) => machine.groups[i].states.some((s) => s.id === id)))
      ? stands
      : { states: anywhere(machine), doubt: !!clock && clock.value !== undefined };

  /** The first arrow for this event from this state, as `noacgOperatorEdge` finds it. */
  const arrowFor = (group: Group, from: string, event: string): Arrow | undefined =>
    group.transitions.find((t) => t.from === from && t.trigger === 'operator' && t.event === event);

  /** Where that arrow leads. */
  const arrowTo = (group: Group, from: string, event: string): string | undefined => {
    const arrow = arrowFor(group, from, event);
    return arrow && arrow.to;
  };

  /** The clock's value, the design's own when nothing was sent. */
  const heldValue = (clock: HeldClock): string => (clock.value === undefined ? clock.spec.seed : clock.value);

  const isOut = (machine: FollowedMachine, group: Group, state: string): boolean =>
    group === machine.groups[0] && machine.path.length > 1 && state === machine.path[machine.path.length - 1];

  /** The groups after the main one, with the state each has that calls `call` (`matchClockShowState`). */
  const callers = (machine: FollowedMachine, call: string): (string | undefined)[] =>
    machine.groups.map((g, i) => {
      const found = i === 0 ? undefined : g.states.find((s) => !!s.timeline && !!s.timeline.calls && s.timeline.calls.some((c) => c.call === call));
      return found && found.id;
    });

  const endsItself = (spec: ClockSpec): boolean => spec.countsDown || spec.stopsAt !== undefined;
  /** How long before and after a clock's own end (0:00, or its stop) its own Stop may land. */
  const NEAR_ZERO_MS = 2_000;
  const mayHaveRunOut = ({ spec, value }: HeldClock, now: number): boolean => {
    if (!endsItself(spec) || time.originOf(value) === null) return false;
    const reads = time.seconds(time.valueAt(value, spec.countsDown, now + NEAR_ZERO_MS, spec.stopsAt));
    return spec.countsDown ? reads === 0 : reads >= spec.stopsAt!;
  };

  /** The set with what may have happened with no command: timers, and a countdown that ran out. */
  function meanwhile(machine: FollowedMachine, { states: stands, doubt }: StandsIn, clock: HeldClock | null, now: number): States {
    const zero = clock && (doubt ? endsItself(clock.spec) : mayHaveRunOut(clock, now)) ? callers(machine, 'stopMatchClock') : [];
    const next = stands.map((states, i) => only(...states, ...(zero[i] !== undefined ? [zero[i]!] : [])));
    let out = false;
    machine.groups.forEach((group, i) => {
      // `next[i]` grows as it is walked, so a timer after a timer is followed too.
      for (const state of next[i]) {
        const timer = group.transitions.find((t) => t.from === state && t.trigger === 'timer');
        if (!timer) continue;
        const to = timer.to;
        if (isOut(machine, group, to)) out = true;
        else if (!next[i].includes(to)) next[i].push(to);
      }
    });
    return out ? next.map((states, i) => only(...states, machine.groups[i].initial)) : next;
  }

  /** Every group once the arrows `take` finds have fired, a group with none staying where it is. */
  function fired(machine: FollowedMachine, stands: States, take: (group: Group, state: string) => string | undefined): States {
    const main = machine.groups[0];
    const leaving = stands[0].filter((state) => isOut(machine, main, take(main, state) || ''));
    const surely = leaving.length === stands[0].length;
    return stands.map((states, i) => {
      const group = machine.groups[i];
      const moved = states.flatMap((state) => {
        const to = take(group, state);
        if (to === undefined) return surely ? [] : [state];
        return isOut(machine, group, to) ? [] : [to];
      });
      // The Out rests every group, and one that fired with it may still move after that.
      return leaving.length > 0 ? only(...moved, group.initial) : only(...moved);
    });
  }

  /** Next on the main group: along its walk, or an authored `next` off it (`noacgProcessNext`). */
  function nextState(machine: FollowedMachine, group: Group, state: string): string | undefined {
    if (group !== machine.groups[0]) return undefined;
    const at = machine.path.indexOf(state);
    if (at < 0) return state === group.initial ? undefined : arrowTo(group, state, 'next');
    const to = machine.path[at + 1];
    const authored = group.transitions.some((t) => t.from === state && t.to === to && t.trigger === 'operator');
    return to === undefined || (at + 1 === machine.path.length - 1 && !authored) ? undefined : to;
  }

  /** A Take: every group at its start, the main one entered, the clock's where the clock stands. */
  function taken(machine: FollowedMachine, clock: HeldClock | null, doubt: boolean, now: number): States {
    const rest = machine.groups.map((g, i) => [i === 0 ? machine.path[0] : g.initial]);
    if (!clock || machine.afterTake === 'no' || rest[0][0] === machine.groups[0].initial) return rest;
    const value = heldValue(clock);
    const runs = time.originOf(value) !== null;
    const atStart = !runs && time.partOf(value) === 0 && time.seconds(value) === time.seconds(clock.spec.resetTo);
    const unsure = doubt || mayHaveRunOut({ spec: clock.spec, value }, now);
    const running = runs || doubt ? callers(machine, 'startMatchClock') : [];
    const stopped = unsure || (!runs && !atStart) ? callers(machine, 'stopMatchClock') : [];
    const certain = machine.afterTake === 'yes' && !unsure;
    return rest.map((states, i) => {
      const shown = [running[i], stopped[i]].filter((s): s is string => s !== undefined);
      return shown.length === 0 ? states : certain ? shown : only(...states, ...shown);
    });
  }

  /** Whether a snap can put the group in this state: along the walk or an arrow (`noacgCanonicalPath`). */
  function reachable(machine: FollowedMachine, group: Group, state: string): boolean {
    const main = group === machine.groups[0];
    const seen = only(group.initial, ...(main ? machine.path : []));
    for (const at of seen) {
      for (const t of group.transitions) if (t.from === at && t.trigger !== 'data-condition' && !seen.includes(t.to)) seen.push(t.to);
    }
    return seen.includes(state);
  }

  function snapped(machine: FollowedMachine, stands: States, snap: Record<string, string> | null): States {
    if (!snap) return starts(machine);
    return machine.groups.map((group, i) => {
      const want = snap[group.id];
      if (want === undefined) return stands[i];
      return [group.states.some((s) => s.id === want) && reachable(machine, group, want) ? want : group.initial];
    });
  }

  function followCommand(
    machine: FollowedMachine | null | undefined,
    stands: StandsIn | undefined,
    msg: ControlEventRow['msg'],
    clock: HeldClock | null,
    now: number,
  ): Followed {
    if (!machine) return { msg, after: () => undefined };
    const held = clock && { spec: clock.spec, value: heldValue(clock) };
    const known = stillOf(machine, stands, clock);
    const from = meanwhile(machine, known, held, now);
    const then = (states: States, doubt = known.doubt, movedAt = known.movedAt): StandsIn => ({ states, doubt, movedAt });
    const press = (states: States, event: string | undefined): States =>
      event === undefined ? states : fired(machine, states, (group, state) => arrowTo(group, state, event));
    const inFrame = known.movedAt !== undefined && now - known.movedAt < frameMs;
    const has = (event: string, groups: readonly Group[], states: States): boolean =>
      groups.some((group) => states[machine.groups.indexOf(group)].some((state) => arrowFor(group, state, event)));
    switch (msg.t) {
      case 'event': {
        const surely = machine.groups.some((group, i) => from[i].every((state) => arrowFor(group, state, msg.event)));
        const moves = !!clock && ((!!msg.payload && msg.payload[clock.spec.field] !== undefined) || time.moves(msg, clock.spec, heldValue(clock), now));
        const verbs = clock ? clock.spec.events : undefined;
        const stop = verbs ? verbs.stop : 'clockStop';
        const clocks = machine.groups.filter((group) => group.transitions.some((t) => t.trigger === 'operator' && t.event === stop));
        const together = inFrame && (moves || has(msg.event, clocks, anywhere(machine)));
        const reset = surely && msg.event === (verbs ? verbs.reset : 'clockReset');
        const doubt = together || (known.doubt && !reset) || (moves && !surely);
        const after = (beside: string | undefined) => then(press(press(from, msg.event), beside), doubt, moves ? now : known.movedAt);
        if (has(msg.event, machine.groups, from)) return { msg, after };
        const stops = !!clock && !!clock.spec.holds && clock.spec.holds.includes(msg.event) && time.originOf(heldValue(clock)) !== null && !has(msg.event, clocks, anywhere(machine));
        if (!stops) return { msg: null, after: (beside) => then(press(from, beside)) };
        return { msg: { t: 'event', event: stop }, press: stop, after: (beside) => then(press(from, beside), known.doubt || inFrame, now) };
      }
      case 'play':
        return { msg, after: (_press, value) => then(taken(machine, clock && { spec: clock.spec, value }, known.doubt || inFrame, now), known.doubt || inFrame) };
      // An Out of a graphic already out does nothing (`buildOutTimeline`), so what was pressed since stays.
      case 'stop': {
        const mayBeOut = from[0].some((state) => state === machine.groups[0].initial || isOut(machine, machine.groups[0], state));
        return { msg, after: () => then(starts(machine).map((rest, i) => (mayBeOut ? only(...rest, ...from[i]) : rest))) };
      }
      case 'next':
        return { msg, after: () => then(fired(machine, from, (group, state) => nextState(machine, group, state))) };
      case 'snap':
        return { msg, after: () => then(snapped(machine, from, msg.snap)) };
      // A step names its target only to an imported OGraf package, which has no machine here.
      case 'step':
        return { msg, after: () => undefined };
      default:
        return { msg, after: (beside) => then(press(from, beside)) };
    }
  }

  return { atRest, asReported, followCommand };
}

/** The rule as the hosted output and the PROGRAM monitor follow it. */
export const { atRest, asReported, followCommand } = createMachineFollow(
  {
    originOf: clockOriginOf,
    partOf: clockPartOf,
    seconds: clockSeconds,
    valueAt: clockValueAt,
    moves: (msg, spec, value, now) => clockRowEffect({ msg, created_at: undefined }, spec, value, now) !== null,
  },
  100,
);

/** The rule as an exported page's script declares it. */
export const MACHINE_FOLLOW_PAGE_JS = `var createMachineFollow = (${String(createMachineFollow)});`;
