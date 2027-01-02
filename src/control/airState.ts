// WHAT THIS PAGE BELIEVES IS ON AIR, as pure folds over the session's `air` part (production-page
// refactor spec §2, §4.1; docs/CLOUD_PLAYOUT.md).
//
// The `air` part (./playoutSession.ts) holds the per-layer ON AIR marker (`liveCue`), how many
// times it was written here (`moves`), what each graphic was last sent (`aired`), the PROGRAM
// monitor's clock memory, and the boot facts the wire's resolve left. Every write to it is one of
// these folds, applied through `session.apply`, so the page keeps no copy of its own that could
// disagree. They are the rules that decide a wrong PROGRAM indicator, a missed Out, a double Take
// after a reconnect or a replayed command on reload, which is why they live here and run in Node:
//
// - `moveLiveCue`: the one marker write. Every call counts as a move, moved or not, because the
//   boot resolve's seed skips what was written while it was in flight.
// - `claimAndApply`: a command from any road (this page's own send, the broadcast, the durable
//   row) applies once, on the id its press minted (./commandRoads.ts `createAppliedOnce`).
// - `seedFromResolve`: the resolve's picture replaces the marker on every layer no Take since the
//   request touched, and not at all after any other marker write (THE MOVES GUARD); a graphic's
//   rows after its report replay only if no command on it was applied.
// - `programItems`: the match and speaking clocks' decisions around a command, against the
//   monitor's own receive instant (./matchClockWire.ts).
// - `restoreItems`: what rebuilds a fresh PROGRAM stage from the marker, the reports and the rows.
//
// The `log` part's two folds are here too: the action log is what the same commands left.
// No React and only `.ts` runtime imports, so a Node test drives it as it is.

import type { ClockReplay, ControlEventRow, ControlSendItem, LiveReportMap } from './hostedControl';
import type { AppliedOnce } from './commandRoads';
import type { CountState } from '../model/countRecovery.ts';
import type { LogEntry } from './eventLog';
import type { AirPart, LogPart } from './playoutSession';
import { withLiveCue, type LiveCueMap } from './liveCue.ts';
import {
  clockFieldsOf,
  clockHeldBeforeRow,
  clockRowEffect,
  clockSpecFromHtml,
  clockValueAfterRow,
  countdownField,
  declaredClocksEffect,
  declaredClocksFromHtml,
  plainClockValue,
  pressBeside,
  rowInstant,
  speakingClockAfterUpdate,
  speakingClockRowEffect,
  speakingClocksFromHtml,
  stoppedAtZero,
  zoneField,
  type ClockSpec,
  type SpeakingClockPair,
} from './matchClockWire.ts';
import { airedAfter, heldFirst, holdAfter, reportedSnap, reportedSteps, reportedTypedAir, rowsPastHold, stepsAfter, stepsBack, type AiredMap, type ReplayItem } from './outputRecovery.ts';
import { asReported, followCommand, machineToFollow, type FollowedMachine } from './machineFollow.ts';
import { appearanceEquals, lookAfter, reportedLook, type AppliedAppearance, type AppliedLooks } from './cueAdjust.ts';
import { oidOf } from './commandRoads.ts';
import { judgeSelfClear, markerKnown } from './selfClear.ts';
import { typedValuesOf, type TypedValues } from '../model/ografTyped.ts';

/** The clocks each graphic's published markup carries, by the name the wire uses. A graphic
 *  carries one kind or the other, never both. */
export interface ClockSpecs {
  clocks: ReadonlyMap<string, ClockSpec>;
  pairs: ReadonlyMap<string, SpeakingClockPair>;
  /** The clocks a graphic declares beside those (#769). The monitor holds them by field, in `speaking`. */
  declared?: ReadonlyMap<string, readonly ClockSpec[]>;
  /** The state machines of the graphics with a match clock or declared ones (./machineFollow.ts), so a
   *  press one refuses changes nothing. A graphic with none here takes every press. */
  machines?: ReadonlyMap<string, FollowedMachine>;
}

/** What one graphic's markup and code say about its clocks. Shared by every reader: never written to. */
export interface GraphicClocks {
  readonly clock: Readonly<ClockSpec> | null;
  readonly pair: Readonly<SpeakingClockPair> | null;
  readonly declared: readonly ClockSpec[];
  readonly machine: FollowedMachine | null;
}
const readClocks = new Map<string, (GraphicClocks & { js: string })[]>();
/** The clocks of a graphic, read once for as long as its markup and code stand: the page asks at every
 *  letter typed in a cue, and a reading parses the whole graphic. One markup keeps a few codes, since a
 *  graphic with sounds is asked for with their code and without. */
export function graphicClocks(html: string, js: string): GraphicClocks {
  const kept = readClocks.get(html) ?? [];
  const known = kept.find((k) => k.js === js);
  if (known) return known;
  const clock = clockSpecFromHtml(html, js);
  const declared = declaredClocksFromHtml(html);
  const read = { js, clock, pair: speakingClocksFromHtml(html), declared, machine: clock || declared.length > 0 ? machineToFollow(js) : null };
  if (readClocks.size >= 200) readClocks.clear();
  readClocks.set(html, [read, ...kept.slice(0, 3)]);
  return read;
}

/** The fields whose value sets a clock: every running clock's, a countdown's length and another city's
 *  UTC offset. Emptied they would set the clock on air, so a box of one takes its old value back,
 *  where any other stays empty. */
export function clockSettingFields(html: string, js: string): string[] {
  const { clock, pair, declared } = graphicClocks(html, js);
  return [...clockFieldsOf(clock, pair, declared), countdownField(js), zoneField(js)].filter((key): key is string => !!key);
}

/** Read the clocks off each graphic's markup, keyed by the name the wire uses. Both PROGRAM
 *  monitors build their specs here, so they read the same clocks off the same markup. */
export function clockSpecsFrom(graphics: Iterable<{ key: string; html: string; js: string }>): ClockSpecs {
  const clocks = new Map<string, ClockSpec>();
  const pairs = new Map<string, SpeakingClockPair>();
  const declared = new Map<string, readonly ClockSpec[]>();
  const machines = new Map<string, FollowedMachine>();
  for (const g of graphics) {
    const own = graphicClocks(g.html, g.js);
    if (own.clock) clocks.set(g.key, own.clock);
    if (own.pair) pairs.set(g.key, own.pair);
    if (own.declared.length > 0) declared.set(g.key, own.declared);
    if (own.machine) machines.set(g.key, own.machine);
  }
  return { clocks, pairs, declared, machines };
}

/** Whether a Take of this graphic names its cue: one of its clocks times one competitor after another (#4861). */
export const startsOver = (specs: ClockSpecs, graphic: string): boolean =>
  !!specs.clocks.get(graphic)?.newRun || !!specs.declared?.get(graphic)?.some((clock) => clock.newRun);

/** A graphic's values with each clock as the PROGRAM monitor holds it (the stamped match clock, or
 *  a debate's speaking pair, and any declared clocks) over the plain times `base` keeps. What a stage rebuilt after boot
 *  airs, so the next plain Update reads as the cue's resend and not a correction. */
export function heldClockData(
  base: Record<string, string> | undefined,
  graphic: string,
  air: Pick<AirPart, 'clocks' | 'speaking'>,
  specs: ClockSpecs,
): Record<string, string> | undefined {
  if (!base) return base;
  const byField = specs.pairs.has(graphic) || specs.declared?.has(graphic) ? air.speaking[graphic] : undefined;
  const clock = specs.clocks.get(graphic);
  const stamped = clock ? air.clocks[graphic] : undefined;
  if (byField === undefined && stamped === undefined) return base;
  return { ...base, ...(stamped !== undefined ? { [clock!.field]: stamped } : {}), ...byField };
}

/** Write the ON AIR marker: a new map, or a fold over the one standing. Counted even when nothing
 *  moved, as the page's own setter always counted it (`seedFromResolve` reads the count). A Take's
 *  write names the layers it only puts a cue on (`took`) and is counted against them alone; any
 *  other write may have taken a layer off, maybe one this page did not know was on, and counts
 *  against every layer. A write that comes after the graphic took itself off (a late answer) does
 *  not put it back on (./selfClear.ts). */
export function moveLiveCue(air: AirPart, next: LiveCueMap | ((map: LiveCueMap) => LiveCueMap), took?: readonly string[]): AirPart {
  const liveCue = typeof next === 'function' ? next(air.liveCue) : next;
  const moves = air.moves + 1;
  if (!took) return judgeSelfClear({ ...air, liveCue, moves, clearedAt: moves });
  return judgeSelfClear({ ...air, liveCue, moves, tookAt: { ...air.tookAt, ...Object.fromEntries(took.map((graphic) => [graphic, moves])) } });
}

/** A TAKE THAT CARRIED A PLACE HINT (live-publishing W1, ./cueAdjust.ts `PlaceHint`): the outputs
 *  first showed it at the preset as their own measurement resolved it, not at the place the Take
 *  sent. Once this page has measured the same values (`resolved`, by the same measurement and
 *  resolution the outputs run), what the graphic holds is that. Only while the look it holds is
 *  still the one the Take sent: a later send stands. */
export function placedLook(air: AirPart, graphic: string, sent: AppliedAppearance, resolved: AppliedAppearance): AirPart {
  const looks = air.looks ?? {};
  const held = looks[graphic];
  if (!appearanceEquals(held, sent) || appearanceEquals(sent, resolved)) return air;
  // The logo it holds may name the one that stands in for it (./cueAdjust.ts `standInLogo`).
  return { ...air, looks: { ...looks, [graphic]: held?.logo ? { ...resolved, logo: held.logo } : resolved } };
}

/** What these commands leave on air, MERGED into what was (`airedAfter`): an update may be partial
 *  (a ± bump carries one field on purpose), an accepted event's payload counts, a stop forgets the
 *  graphic. The same part when nothing changed. */
export function rememberAired(air: AirPart, items: readonly ControlSendItem[]): AirPart {
  const aired = items.reduce<AiredMap>((next, item) => airedAfter(next, item.graphic, item.msg), air.aired);
  // The place and size each graphic holds applied, by the same commands (./cueAdjust.ts rules 1, 3).
  const was = air.looks ?? {};
  const looks = items.reduce<AppliedLooks>((next, item) => lookAfter(next, item.graphic, item.msg, air.logos), was);
  const typedWas = air.typedAired ?? {};
  const stepsWas = air.typedSteps ?? {};
  const { typedAired, typedSteps } = items.reduce((next, item) => typedStepAfter(next, item.graphic, item.msg), { typedAired: typedWas, typedSteps: stepsWas });
  const countWas = air.steps ?? {};
  const count = items.reduce((next, item) => countStep(next, item.graphic, item.msg), countWas);
  const carriedWas = air.carried ?? {};
  const carried = items.reduce(carriedAfter, carriedWas);
  if (aired === air.aired && looks === was && typedAired === typedWas && typedSteps === stepsWas && count === countWas && carried === carriedWas) return air;
  return {
    ...air,
    aired,
    ...(carried === carriedWas ? {} : { carried }),
    ...(looks === was ? {} : { looks }),
    ...(typedAired === typedWas ? {} : { typedAired }),
    ...(typedSteps === stepsWas ? {} : { typedSteps }),
    ...(count === countWas ? {} : { steps: count }),
  };
}

/** One command's mark on the steps since each entrance (a graphic on its first has no entry); the
 *  same map when it moves none. */
function countStep(steps: Readonly<Record<string, number>>, graphic: string, msg: ControlSendItem['msg']): Readonly<Record<string, number>> {
  return withSteps(steps, graphic, stepsAfter(steps[graphic] ?? 0, msg) ?? 0);
}

function withSteps(steps: Readonly<Record<string, number>>, graphic: string, count: number): Readonly<Record<string, number>> {
  if (count === (steps[graphic] ?? 0)) return steps;
  return count === 0 ? without(steps, graphic) : { ...steps, [graphic]: count };
}

/** One command's count on the fields it carries (an update's data, an event's payload). */
function carriedAfter(carried: NonNullable<AirPart['carried']>, item: ControlSendItem): NonNullable<AirPart['carried']> {
  const msg = item.msg;
  const fields = msg.t === 'update' ? msg.data : msg.t === 'event' ? msg.payload : undefined;
  if (!fields || Object.keys(fields).length === 0) return carried;
  const counts = { ...(carried[item.graphic] ?? {}) };
  for (const key of Object.keys(fields)) counts[key] = (counts[key] ?? 0) + 1;
  return { ...carried, [item.graphic]: counts };
}

type TypedAir = { typedAired: Record<string, TypedValues>; typedSteps: Record<string, readonly ControlSendItem['msg'][]> };

/** One command's mark on a graphic's typed air: its envelope (`typedAfter`), and the commands it
 *  took since its entrance, which a play starts again and the envelope's end drops. An update,
 *  typed or a data road's, moves no step: Update changes the values, never the step. */
function typedStepAfter(prev: TypedAir, graphic: string, msg: ControlSendItem['msg']): TypedAir {
  const typedAired = typedAfter(prev.typedAired, graphic, msg);
  const steps = prev.typedSteps;
  if (!(graphic in typedAired)) {
    if (!(graphic in steps)) return typedAired === prev.typedAired ? prev : { typedAired, typedSteps: steps };
    const { [graphic]: _ended, ...rest } = steps;
    return { typedAired, typedSteps: rest };
  }
  if (msg.t === 'update') return graphic in steps ? (typedAired === prev.typedAired ? prev : { typedAired, typedSteps: steps }) : { typedAired, typedSteps: { ...steps, [graphic]: [] } };
  return { typedAired, typedSteps: { ...steps, [graphic]: msg.t === 'play' ? [msg] : [...(steps[graphic] ?? []), msg] } };
}

/** The resolved bound values the page's own dispatch sends (./productionDataSession.ts), without
 *  the graphics airing typed data (E1.2a): what they air was last applied to them, and their bound
 *  values go with ✎ Update in their envelope, never as this text. */
export function withoutTypedAir<T extends Record<string, unknown>>(resolved: T, typedAired: Readonly<Record<string, unknown>>): T {
  const typed = Object.keys(typedAired);
  return typed.length ? (Object.fromEntries(Object.entries(resolved).filter(([g]) => !typed.includes(g))) as T) : resolved;
}

/**
 * The typed envelope a graphic airs after one command (E1.2a), by the output's own rule
 * (model/ografTyped.ts `typedOutputGate`): a values update airs its envelope; a data road's native
 * update (`src`) leaves it; an operator's native update replaces it. An Out ends it here, where it
 * only rebuilds PROGRAM and holds back the page's dispatch, and nothing is on air to need either;
 * the output's gate keeps the mark through an Out until the next native operator update.
 */
export function typedAfter(prev: Record<string, TypedValues>, graphic: string, msg: ControlSendItem['msg']): Record<string, TypedValues> {
  if (msg.t === 'update') {
    const envelope = 'typed' in msg ? typedValuesOf(msg.typed) : null;
    if (envelope) return { ...prev, [graphic]: envelope };
    if ((msg as { src?: unknown }).src !== undefined || !(graphic in prev)) return prev;
  } else if (msg.t !== 'stop' || !(graphic in prev)) return prev;
  const next = { ...prev };
  delete next[graphic];
  return next;
}

/**
 * THE COMMANDS FOR THE PROGRAM MONITOR, with each clock's value written around its verb in the
 * order `clockRowEffect` fixes: the origin BEFORE a start, so the runtime adopts it instead of
 * minting one; the banked time AFTER a hold or a reset. The monitor tracks the clock field as the
 * renderer's merged data does, and a plain resend of the cue's own time never erases the origin.
 * `now` is the monitor's receive instant, standing in for a row's server time when it has none.
 *
 * A press the graphic refuses goes to the stage, which refuses it too, and changes nothing here
 * (#4546), as on the output. `counted` is the items as the record takes them (`rememberAired`): such a
 * press carries no payload in it.
 */
export function programItems(
  air: AirPart,
  items: readonly ReplayItem[],
  specs: ClockSpecs,
  now: number,
): { air: AirPart; out: ControlSendItem[]; counted: ControlSendItem[] } {
  const out: ControlSendItem[] = [];
  const counted: ControlSendItem[] = [];
  let stands = air.stands;
  let clocks = air.clocks;
  let speaking = air.speaking;
  /** The item with its clock write before or after it, as the effect says. */
  const around = (item: ControlSendItem, clockItem: ControlSendItem, when: 'before' | 'after') => {
    if (when === 'before') out.push(clockItem);
    out.push(item);
    if (when === 'after') out.push(clockItem);
  };
  /** One command and the match clock or debate pair it moves: the press that clock had sent, if any.
   *  `counts` is what the command does to the record, null for a press the graphic refuses. */
  const one = (item: ReplayItem, counts: ControlEventRow['msg'] | null, beside: string | undefined): string | undefined => {
    const msg = item.msg;
    // An update writes the fields, and an accepted event's payload rides the same field paths.
    const carried = msg.t === 'update' ? msg.data : counts?.t === 'event' ? counts.payload : undefined;
    const pair = specs.pairs.get(item.graphic);
    if (pair) {
      // A debate board's two clocks: one clock verb settles one field, a `switch` settles both.
      const held = { ...(speaking[item.graphic] ?? {}) };
      let moved = false;
      for (const field of [pair.fieldA, pair.fieldB]) {
        const value = carried?.[field];
        if (value !== undefined) {
          // An event's time is taken as it came, as the output takes it (#4546): only an Update can be
          // a resend of what is held.
          held[field] = msg.t === 'update' ? speakingClockAfterUpdate(held[field], value) : value;
          moved = true;
        }
      }
      // The allowance and the penalty size ride the wire plain and are read back as themselves.
      for (const field of [pair.allowanceField, pair.penaltyField]) {
        const value = field ? carried?.[field] : undefined;
        if (field && value !== undefined) {
          held[field] = value;
          moved = true;
        }
      }
      // The monitor is sent what is held, not what the row carried (src/output/main.ts's rule).
      let staged: ControlSendItem = item;
      if (msg.t === 'update' && msg.data) {
        const forwarded = { ...msg.data };
        for (const field of [pair.fieldA, pair.fieldB]) {
          if (forwarded[field] !== undefined) forwarded[field] = held[field];
        }
        staged = { graphic: item.graphic, msg: { ...msg, data: forwarded } };
      }
      // An event carries the instant its stamp below is written at, as on /output: the engine reads
      // it to tell a penalty the wire has already docked from one it must dock itself (#2914).
      if (msg.t === 'event') staged = { graphic: item.graphic, msg: { ...msg, at: rowInstant(item.created_at, now) } };
      const effect = speakingClockRowEffect({ msg, created_at: item.created_at }, pair, held, now);
      if (effect || moved) speaking = { ...speaking, [item.graphic]: effect ? { ...held, ...effect.values } : held };
      if (effect) around(staged, { graphic: item.graphic, msg: { t: 'update', data: effect.values } }, effect.when);
      else out.push(staged);
      return undefined;
    }
    const clock = specs.clocks.get(item.graphic);
    if (!clock) {
      out.push(item);
      return undefined;
    }
    // A duration nothing here holds and the ON AIR marker does not show has never been taken (#1903).
    const first = clockHeldBeforeRow(clock, clocks[item.graphic], !!air.liveCue[item.graphic]);
    if (first !== undefined && first !== clocks[item.graphic]) clocks = { ...clocks, [item.graphic]: first };
    const value = carried?.[clock.field];
    if (value !== undefined) clocks = { ...clocks, [item.graphic]: msg.t === 'update' ? clockValueAfterRow(clock, clocks[item.graphic], value, item, now) : value };
    // Every match clock keeps its value through an Out, as the renderer does (#1889): an imported
    // one's says it is off air and what its next Take counts, and a native one's what its cue last
    // sent, so the next Take's resend moves nothing (control/matchClockWire.ts).
    // The monitor is sent what it holds, not what the row carried, as the renderer does
    // (src/output/main.ts): the runtime guards a resend only against the last value it was sent,
    // and a Pause has banked another since.
    const staged: ControlSendItem = msg.t === 'update' && value !== undefined
      ? { ...item, msg: { ...msg, data: { ...msg.data, [clock.field]: clocks[item.graphic] } } }
      : item;
    const effect = counts && clockRowEffect({ msg: counts, created_at: item.created_at }, clock, clocks[item.graphic], now);
    if (!effect) {
      out.push(staged);
      return undefined;
    }
    clocks = { ...clocks, [item.graphic]: effect.value };
    const clockItem: ControlSendItem = { graphic: item.graphic, msg: { t: 'update', data: { [clock.field]: effect.value } } };
    const press = beside ?? pressBeside(msg, effect, specs.declared?.get(item.graphic));
    if (press) out.push(staged, { graphic: item.graphic, msg: { t: 'event', event: press } }, clockItem);
    else around(staged, clockItem, effect.when);
    return press;
  };
  /** What the graphic takes of the command, asked before it moves anything, and where it then stands. */
  const follow = (item: ReplayItem): { counts: ControlEventRow['msg'] | null; beside?: string; stood: (press: string | undefined) => void } => {
    const { graphic, msg } = item;
    const machine = specs.machines?.get(graphic);
    const clock = specs.clocks.get(graphic);
    const told = followCommand(machine, stands?.[graphic], msg, clock ? { spec: clock, value: clocks[graphic] } : null, now);
    counted.push(told.msg === msg || msg.t !== 'event' ? item : { ...item, msg: { t: 'event', event: msg.event } });
    const stood = (press: string | undefined) => {
      if (!machine) return;
      const next = told.after(press, clocks[graphic]);
      stands = next ? { ...stands, [graphic]: next } : without(stands ?? {}, graphic);
    };
    return { counts: told.msg, ...(told.press ? { beside: told.press } : {}), stood };
  };
  for (const item of items) {
    const declared = specs.declared?.get(item.graphic);
    const { counts, beside, stood } = follow(item);
    if (!declared) {
      stood(one(item, counts, beside));
      continue;
    }
    // Each declared clock as the renderer moves it (src/output/main.ts): held through a resend, and its
    // value written around the row, whatever the graphic's other clock wrote.
    const msg = item.msg;
    const match = specs.clocks.get(item.graphic);
    const held = () => ({ ...speaking[item.graphic], ...(match && clocks[item.graphic] !== undefined ? { [match.field]: clocks[item.graphic] } : {}) });
    const stopped = stoppedAtZero({ msg, created_at: item.created_at }, match, declared, held(), now);
    if (stopped) {
      speaking = { ...speaking, [item.graphic]: { ...speaking[item.graphic], ...stopped } };
      out.push({ graphic: item.graphic, msg: { t: 'update', data: stopped } });
    }
    const carried = msg.t === 'update' ? msg.data : counts?.t === 'event' ? counts.payload : undefined;
    // The match clock before the row's own effect, with a time the event carries, as the output has it.
    const matchHeld = match && msg.t === 'event' ? carried?.[match.field] : undefined;
    const before = { ...held(), ...(matchHeld !== undefined ? { [match!.field]: matchHeld } : {}) };
    const prior = speaking[item.graphic];
    const folded: Record<string, string> = {};
    for (const own of declared) {
      const { field } = own;
      if (carried?.[field] !== undefined) folded[field] = msg.t === 'update' ? clockValueAfterRow(own, speaking[item.graphic]?.[field], carried[field], item, now) : carried[field];
    }
    if (Object.keys(folded).length > 0) speaking = { ...speaking, [item.graphic]: { ...speaking[item.graphic], ...folded } };
    const first = out.length;
    const staged = msg.t === 'update' && Object.keys(folded).length > 0 ? { ...item, msg: { ...msg, data: { ...msg.data, ...folded } } } : item;
    const press = one(staged, counts && staged.msg.t === 'update' ? staged.msg : counts, beside);
    stood(press);
    const effect = counts && declaredClocksEffect({ msg: counts, created_at: item.created_at }, declared, { ...before, ...speaking[item.graphic] }, now, press, match, { prior, match: clocks[item.graphic] });
    if (!effect) continue;
    speaking = { ...speaking, [item.graphic]: { ...speaking[item.graphic], ...effect.before, ...effect.after } };
    if (Object.keys(effect.before).length > 0) out.splice(first, 0, { graphic: item.graphic, msg: { t: 'update', data: effect.before } });
    if (Object.keys(effect.after).length > 0) out.push({ graphic: item.graphic, msg: { t: 'update', data: effect.after, ...(effect.settle ? { settle: true } : {}) } });
  }
  const same = clocks === air.clocks && speaking === air.speaking && stands === air.stands;
  return { air: same ? air : { ...air, clocks, speaking, ...(stands ? { stands } : {}) }, out, counted };
}

/** A graphic as its report left it, then the rows after it folded as every other command is. */
function afterReport(air: AirPart, graphic: string, report: LiveReportMap[string] | undefined, rows: readonly ReplayItem[], specs: ClockSpecs, now: number): ReturnType<typeof programItems> {
  const data = report?.data ?? {};
  const clock = specs.clocks.get(graphic);
  const declared = (specs.declared?.get(graphic) ?? []).filter((c) => data[c.field] !== undefined);
  const machine = specs.machines?.get(graphic);
  const from: AirPart = {
    ...air,
    clocks: clock && data[clock.field] !== undefined ? { [graphic]: data[clock.field] } : {},
    speaking: { [graphic]: Object.fromEntries(declared.map((c) => [c.field, data[c.field]])) },
    // Where the report says it stood, never where this page had it.
    stands: machine ? { [graphic]: asReported(machine) } : {},
  };
  const pose = reportedSnap(report);
  return programItems(from, [...(pose ? [{ graphic, msg: pose }] : []), ...rows.filter((item) => item.graphic === graphic)], specs, now);
}

/** Commands on their way to the monitor (`programItems`), remembered as what is on air too. */
export function programAndRemember(air: AirPart, items: readonly ReplayItem[], specs: ClockSpecs, now: number): { air: AirPart; out: ControlSendItem[] } {
  const run = programItems(air, items, specs, now);
  return { air: rememberAired(run.air, run.counted), out: run.out };
}

/**
 * A COMMAND FROM ANY ROAD, applied once: this page's own send (`applyHere`), the database's
 * broadcast and the durable row all arrive here, and `applied` keeps the first and drops the echo
 * (a second `play` re-runs an entrance). A cue marker moves the ON AIR marker on the same road as
 * the picture; typing, a renderer's report and a ping are not commands for the stage; everything
 * else is remembered as aired and goes to PROGRAM, and the monitor has then moved past the boot
 * replay. `out` is what the stage is handed.
 */
export function claimAndApply(
  air: AirPart,
  items: readonly { graphic: string; msg: ControlEventRow['msg'] }[],
  applied: AppliedOnce,
  specs: ClockSpecs,
  now: number,
): { air: AirPart; out: ControlSendItem[] } {
  let next = air;
  const program: ReplayItem[] = [];
  for (const item of items) {
    if (!applied.claim(item.msg)) continue;
    const msg = item.msg;
    if (msg.t === 'cue') next = moveLiveCue(markerKnown(next, item.graphic, oidOf(msg)), (m) => withLiveCue(m, item.graphic, msg.cue), msg.cue ? [item.graphic] : undefined);
    else if (msg.t !== 'staged' && msg.t !== 'live' && msg.t !== 'ping') program.push({ graphic: item.graphic, msg });
  }
  // A marker never touches what was aired, so the commands are remembered together, in order.
  if (program.length > 0) {
    const commandsBy = { ...next.commandsBy };
    let holdBy = next.holdBy;
    for (const { graphic, msg } of program) {
      commandsBy[graphic] = (commandsBy[graphic] ?? 0) + 1;
      const held = holdAfter(msg);
      if (held !== undefined) holdBy = { ...holdBy, [graphic]: { at: commandsBy[graphic], held } };
    }
    next = { ...next, bootReplay: null, commands: next.commands + program.length, commandsBy, ...(holdBy ? { holdBy } : {}) };
  }
  return programAndRemember(next, program, specs, now);
}

/** What the resolve's round trip read when it was asked: the marker's moves, the commands applied
 *  per graphic and the fields they had carried, so its answer can tell it is older than the screen. */
export interface AirAtRequest {
  moves: number;
  commandsBy?: AirPart['commandsBy'];
  carried?: AirPart['carried'];
}

export function airAtRequest(air: AirPart): AirAtRequest {
  return { moves: air.moves, commandsBy: air.commandsBy, carried: air.carried };
}

/** Whether a command on this graphic was applied here since the request: its rows and report are
 *  older than the screen. */
function commandedSince(air: AirPart, at: AirAtRequest, graphic: string): boolean {
  return (air.commandsBy?.[graphic] ?? 0) !== (at.commandsBy?.[graphic] ?? 0);
}

/** Whether the output no longer holds a graphic its report left held: the last command here since
 *  the request that decides it, else the rows after the report, through the output's gate. */
function releasedSince(air: AirPart, at: AirAtRequest, graphic: string, rows: readonly ReplayItem[]): boolean {
  const decided = air.holdBy?.[graphic];
  if (decided && decided.at > (at.commandsBy?.[graphic] ?? 0)) return !decided.held;
  const verdicts = rows.filter((item) => item.graphic === graphic).map((item) => holdAfter(item.msg)).filter((held) => held !== undefined);
  return verdicts[verdicts.length - 1] === false;
}

/** The renderers' last reports from the resolve, which a fresh stage is rebuilt from. */
export function withReports(air: AirPart, live: LiveReportMap): AirPart {
  return { ...air, reports: live };
}

/** The boot's replay is no longer what air holds: a newer report arrived, or the wire restarted. */
export function forgetBootReplay(air: AirPart): AirPart {
  return air.bootReplay === null ? air : { ...air, bootReplay: null };
}

/**
 * A clock's monitor memory from what a live graphic reported. A host that reports the layer's
 * painted text (control/hostedReceiver.ts `harvest`) says what was shown, never when (row 11, H1).
 * A target's stamped start is its whole truth whatever was painted ("3:39:30" is hours, which the
 * wire does not read). Every other clock is the reported value as it always was.
 */
function clockSeedFromReport(clock: ClockSpec, reported: string): string {
  return clock.fixedInstant ? clock.seed : reported;
}

/** A graphic's fields a command carried since the request, with what air's record holds for them. */
function movedSince(air: AirPart, at: AirAtRequest, graphic: string): Record<string, string> {
  const now = air.carried?.[graphic] ?? {};
  const then = at.carried?.[graphic] ?? {};
  const record = air.aired[graphic] ?? {};
  return Object.fromEntries(Object.keys(now).filter((key) => now[key] !== then[key] && key in record).map((key) => [key, record[key]]));
}

/**
 * THE RESOLVE'S SEED, guarded (§4.1 R3). The wire's map is a snapshot older than every marker
 * write since the request (THE MOVES GUARD). Any write but a Take's skips the seed outright: a
 * layer this operator took off meanwhile, maybe one this page did not know was on, would come back
 * on air. A layer a Take wrote meanwhile keeps this page's cue and record, or it would read as
 * nothing on air with Out greyed, and every other layer still seeds (#2162: a Take of one graphic
 * during the read kept the one already on air off this page's PROGRAM monitor). A graphic's rows
 * after its report, and its report's place, size and typed data, count only if no command on it
 * was applied since the request; a newer command is newer than they are, so a field one moved
 * meanwhile also keeps its figure over the report's. A command on another graphic (the Take
 * itself) leaves them standing.
 *
 * Seeded, `aired` takes what air shows for each live layer: the renderer's report, else the live
 * cue's values in the rundown, then the rows after the report. A clock's reported value carries its
 * origin stamp, which goes to the monitor's clock memory while the baseline keeps the plain time.
 * `bootLive` is the wire's own answer for the layers it seeded, the one thing the boot recovery is
 * keyed on: a layer taken here meanwhile is already on the monitor.
 */
export function seedFromResolve(
  air: AirPart,
  resolved: { liveCue: LiveCueMap; live: LiveReportMap },
  sinceReports: readonly ReplayItem[],
  at: AirAtRequest,
  cues: readonly { id: string; values: Record<string, string> }[],
  specs: ClockSpecs,
  now = Date.now(),
): AirPart {
  if ((air.clearedAt ?? 0) > at.moves) return air;
  const taken = new Set(Object.keys(air.tookAt ?? {}).filter((graphic) => air.tookAt![graphic] > at.moves));
  const answered: LiveCueMap = Object.fromEntries(Object.entries(resolved.liveCue).filter(([graphic]) => !taken.has(graphic)));
  const liveCue: LiveCueMap = { ...answered, ...Object.fromEntries([...taken].map((graphic) => [graphic, air.liveCue[graphic]])) };
  // The reports and rows this page holds nothing newer than.
  const current = (graphic: string) => !taken.has(graphic) && !commandedSince(air, at, graphic);
  // A graphic replayed from its report replays its hold too (`restoreItems`); one moved meanwhile is
  // rebuilt from what it aired once its hold, if any, is over.
  const released = (graphic: string) => taken.has(graphic) || (!current(graphic) && releasedSince(air, at, graphic, sinceReports));
  const reports = Object.entries(resolved.live).filter(([graphic]) => current(graphic));
  const replay = sinceReports.filter((item) => current(item.graphic));
  const seed: AiredMap = {};
  let clocks = air.clocks;
  let speaking = air.speaking;
  let stands = air.stands;
  for (const [graphic, cueId] of Object.entries(answered)) {
    if (!cueId) continue;
    // A press the graphic refused after its report is not on air (#4546).
    let rows: readonly ReplayItem[] = replay;
    if (specs.machines?.has(graphic) && current(graphic)) {
      const since = afterReport(air, graphic, resolved.live[graphic], replay, specs, now);
      rows = since.counted;
      stands = since.air.stands?.[graphic] ? { ...stands, [graphic]: since.air.stands[graphic] } : without(stands ?? {}, graphic);
    }
    const reported = resolved.live[graphic]?.data;
    const base = reported && Object.keys(reported).length > 0 ? reported : cues.find((c) => c.id === cueId)?.values;
    const values = {
      ...rows.reduce<AiredMap>((aired, item) => (item.graphic === graphic ? airedAfter(aired, graphic, item.msg) : aired), base ? { [graphic]: base } : {})[graphic],
    };
    const clock = specs.clocks.get(graphic);
    const pair = specs.pairs.get(graphic);
    // A field a command moved while the read was out holds that command's figure, and its clock
    // memory stays this page's: the report is older (issue #2088: a +1 heard meanwhile was put
    // back, and the next +1 counted from it).
    const moved = commandedSince(air, at, graphic) ? movedSince(air, at, graphic) : {};
    // The wire values come from the report (stamped), not from a replayed plain resend.
    const wire = (field: string) => base?.[field] ?? values[field];
    if (clock && values[clock.field] !== undefined && !(clock.field in moved)) {
      clocks = { ...clocks, [graphic]: clockSeedFromReport(clock, wire(clock.field)) };
      values[clock.field] = plainClockValue(values[clock.field]);
    }
    const byField = [
      ...(pair && values[pair.fieldA] !== undefined && values[pair.fieldB] !== undefined ? [pair.fieldA, pair.fieldB] : []),
      ...(specs.declared?.get(graphic) ?? []).map((c) => c.field).filter((field) => values[field] !== undefined),
    ];
    if (byField.length > 0) {
      // Field by field: one a command moved keeps this page's memory, the other takes the report's.
      const memory: Record<string, string> = {};
      for (const field of byField) {
        const held = speaking[graphic]?.[field];
        if (field in moved) {
          if (held !== undefined) memory[field] = held;
          continue;
        }
        memory[field] = wire(field);
        values[field] = plainClockValue(values[field]);
      }
      speaking = { ...speaking, [graphic]: memory };
    }
    // Nothing to seed from (no report, no cue values): the record stays whole, moved fields and all.
    if (Object.keys(values).length > 0) seed[graphic] = { ...values, ...moved };
  }
  // What each renderer reports it holds applied of place and size, then the rows after the reports.
  // A command applied here while the read was out is newer than its graphic's report: its look stays.
  let looks: AppliedLooks = { ...(air.looks ?? {}) };
  // A report is the renderer's word for its graphic: no appearance in it clears an older entry.
  for (const [graphic, report] of reports) {
    const look = reportedLook(report);
    if (look) looks = { ...looks, [graphic]: look };
    else if (graphic in looks) {
      const { [graphic]: _cleared, ...rest } = looks;
      looks = rest;
    }
  }
  looks = replay.reduce<AppliedLooks>((next, item) => lookAfter(next, item.graphic, item.msg, air.logos), looks);
  // The envelopes the reports bank (E1.2b, ./outputRecovery.ts `reportedTyped`), with the steps since
  // each entrance, then what the rows after them leave on air. A graphic no report banks has its
  // rows as its only word. Only a live layer keeps one.
  const fromReports: TypedAir = { typedAired: { ...(air.typedAired ?? {}) }, typedSteps: { ...(air.typedSteps ?? {}) } };
  // A report is the renderer's word for its graphic: one without typed data ends an older entry.
  for (const [graphic, report] of reports) {
    const base = reportedTypedAir(report);
    if (!base?.envelope) {
      delete fromReports.typedAired[graphic];
      delete fromReports.typedSteps[graphic];
      continue;
    }
    fromReports.typedAired[graphic] = base.envelope;
    fromReports.typedSteps[graphic] = base.steps;
  }
  const folded = replay.reduce((next, item) => typedStepAfter(next, item.graphic, item.msg), fromReports);
  const typedAired = Object.fromEntries(Object.entries(folded.typedAired).filter(([graphic]) => liveCue[graphic]));
  const typedSteps = Object.fromEntries(Object.entries(folded.typedSteps).filter(([graphic]) => graphic in typedAired));
  // The steps since each entrance: a report with no pose counts them, one with a pose holds its step.
  let steps = air.steps ?? {};
  for (const [graphic, report] of reports) steps = withSteps(steps, graphic, reportedSteps(report) ?? 0);
  // A graphic its output holds took no step pressed here meanwhile; the entrance that ends its hold starts at 0.
  for (const [graphic, report] of Object.entries(resolved.live)) {
    if (!taken.has(graphic) && reportedTypedAir(report)?.envelope === null) steps = withSteps(steps, graphic, 0);
  }
  steps = replay.reduce((next, item) => countStep(next, item.graphic, item.msg), steps);
  // The seed is a wholesale write: a late answer of an older read never lands over it.
  const moves = air.moves + 1;
  return {
    ...air,
    liveCue,
    moves,
    clearedAt: moves,
    aired: { ...air.aired, ...seed },
    looks,
    clocks,
    speaking,
    ...(stands ? { stands } : {}),
    typedAired,
    typedSteps,
    steps,
    // A graphic this page took meanwhile, or whose hold ended, is rebuilt from what it aired, never
    // from its older report (an unreadable envelope's would hold it off PROGRAM after the command that
    // released it). A step, an event or a play leaves a held graphic held, so its report stays.
    reports: air.reports && Object.keys(air.reports).some(released) ? Object.fromEntries(Object.entries(air.reports).filter(([graphic]) => !released(graphic))) : air.reports,
    bootReplay: replay,
    bootLive: answered,
  };
}

/** The graphics whose clock the monitor rebuilds off air at boot (#1906): a match clock that is
 *  not a target time, off air, with a renderer report that carries its value. The one place this
 *  is decided; `seedOffAirClocks` rebuilds exactly the ones the read answered for. */
export function offAirClockGraphics(resolved: { liveCue: LiveCueMap; live: LiveReportMap }, specs: ClockSpecs): string[] {
  const reported = (graphic: string, clock: ClockSpec) => !clock.fixedInstant && resolved.live[graphic]?.data?.[clock.field] !== undefined;
  return Object.keys(resolved.live).filter((graphic) => {
    const clock = specs.clocks.get(graphic);
    return !resolved.liveCue[graphic] && ((clock && reported(graphic, clock)) || specs.declared?.get(graphic)?.some((c) => reported(graphic, c)));
  });
}

/**
 * THE CLOCKS OFF AIR, after the boot seed (#1906, phase-11 M1-M3). The monitor keeps a clock
 * through an Out, as every output does, so its next Take counts what air counts. Each is its
 * renderer's report folded through the rows after it, as the renderer folds them (`afterReport`).
 * Applied apart from `seedFromResolve`, once its own read is back, so the on-air seed never waits
 * for it. Not a clock a command was applied to since the request (newer than its rows); a command
 * on another graphic leaves the rest rebuilt (#2148). A graphic the read did not answer for (no
 * baseline, not read to the head) stays as it is. `now` stands in for a row's server time when it
 * has none.
 */
export function seedOffAirClocks(
  air: AirPart,
  resolved: { live: LiveReportMap },
  replay: ClockReplay,
  at: AirAtRequest,
  specs: ClockSpecs,
  now: number,
): AirPart {
  let clocks = air.clocks;
  let speaking = air.speaking;
  let stands = air.stands;
  for (const graphic of replay.graphics) {
    if (commandedSince(air, at, graphic)) continue;
    // The same fold as every other command's, over the report's own values.
    const { air: folded } = afterReport(air, graphic, resolved.live[graphic], replay.rows, specs, now);
    if (specs.declared?.has(graphic)) speaking = { ...speaking, [graphic]: folded.speaking[graphic] };
    const value = folded.clocks[graphic];
    if (value !== undefined && value !== clocks[graphic]) clocks = { ...clocks, [graphic]: value };
    if (folded.stands?.[graphic]) stands = { ...stands, [graphic]: folded.stands[graphic] };
  }
  return clocks === air.clocks && speaking === air.speaking && stands === air.stands ? air : { ...air, clocks, speaking, ...(stands ? { stands } : {}) };
}

/**
 * THE POSES THE BOOT'S REBUILD MAY SNAP TO (#4124): what renderers reported, as the resolve read it.
 * Never this page's own monitor, idle since before the Take: snapping to its "off" left PROGRAM
 * black while the graphic was on air. A graphic with no reported pose plays in.
 */
export function reportedPoses(live: LiveReportMap): Record<string, NonNullable<NonNullable<LiveReportMap[string]>['state']>> {
  const poses: ReturnType<typeof reportedPoses> = {};
  for (const [graphic, report] of Object.entries(live)) if (report?.state?.groups) poses[graphic] = report.state;
  return poses;
}

/** A REBUILD IS NO PRESS, so what it plays in is drawn settled (#5019): the entrance of a graphic with no
 *  pose, and the steps it took since. Played in sight, "GOAL!" read as a new goal. Of the rows after a
 *  report only a Take is: settling an event or a step sets the graphic to its state again, and a
 *  countdown would start from its full length. */
const atRest = <M extends ControlSendItem['msg']>(msg: M): M =>
  msg.t === 'play' || msg.t === 'next' ? { ...msg, settled: true }
    : msg.t === 'step' ? { ...msg, step: { ...msg.step, skipAnimation: true } }
      : msg;
const takenAtRest = (item: ReplayItem): ReplayItem => (item.msg.t === 'play' ? { ...item, msg: atRest(item.msg) } : item);

/**
 * WHAT REBUILDS A FRESH PROGRAM STAGE: each live layer replayed with the full recipe - data, snap
 * to the state, data again - never a bare play(), which left the monitor at the entrance while air
 * sat mid-sequence. At boot, air is the report plus the rows after it, rebuilt as the renderer
 * rebuilds itself (the clocks move on from the reported values, so their memory is dropped first);
 * a layer nothing reported, or a stage after this page applied a command, is rebuilt from what was
 * aired, with the clocks' wire values over the plain ones. The items go through `programItems`.
 * `only`, when given, names the layers to rebuild: the boot recovery passes the ones it seeded,
 * since a layer this page took during the read is already on the stage (`seedFromResolve`). `steps`
 * are the `next`s no stage took since that state (./multiview.ts `poseClock`), played after it.
 */
export function restoreItems(
  air: AirPart,
  machineStates: Readonly<Record<string, { groups?: Record<string, string>; awards?: Record<string, string>; lit?: Record<string, unknown>; held?: Record<string, string>; count?: CountState } | null | undefined>>,
  specs: ClockSpecs,
  only?: LiveCueMap,
  steps?: ReadonlyMap<string, readonly ReplayItem[]>,
): { air: AirPart; items: ReplayItem[] } {
  let clocks = air.clocks;
  let speaking = air.speaking;
  const all: ReplayItem[] = [];
  for (const [graphic, cueId] of Object.entries(air.liveCue)) {
    if (!cueId || (only && !only[graphic])) continue;
    const report = air.reports?.[graphic] ?? null;
    const rows = report ? (air.bootReplay ?? []).filter((item) => item.graphic === graphic) : [];
    const replaying = rows.length > 0;
    if (replaying) {
      if (graphic in clocks) clocks = without(clocks, graphic);
      if (graphic in speaking) speaking = without(speaking, graphic);
    }
    const data = heldClockData(replaying ? report?.data : (air.aired[graphic] ?? report?.data), graphic, { clocks, speaking }, specs);
    const poseOf = replaying ? report?.state : machineStates[graphic];
    // As the output's own rebuild: a countdown goes on from its count (#4174), a lit row stays with
    // its competitor (#4760).
    const pose = reportedSnap({ state: poseOf });
    // Its place and size go with the first data write (rule 4: what was applied, never what is
    // prepared): the report's while its rows replay, else what this page aired.
    // (`looks` was seeded from the reports, so an entry cleared since is cleared, not the report's.)
    const look = replaying ? reportedLook(report) : air.looks?.[graphic];
    const items: ReplayItem[] = [];
    // The rows after a report carry their own steps.
    const missed = replaying ? [] : (steps?.get(graphic) ?? []);
    // A graphic this page aired typed data on is rebuilt with that envelope, never its empty native
    // data (E1.2a). While its rows replay, its report's envelope and steps are the base (E1.2b):
    // the rows after the report carry the rest.
    // At boot, a report whose envelope this build cannot read is a graphic the output holds: PROGRAM
    // rebuilds nothing from it, never its empty native data, and replays the rows after it as the
    // output does (`rowsPastHold`): held until an update it can air, so a native Take airs it again.
    // Its place and size still go back first, as the output puts them back on the graphic it holds.
    if (air.bootReplay !== null && reportedTypedAir(report)?.envelope === null) {
      const held = reportedLook(report);
      if (held) all.push({ graphic, msg: { t: 'update', data: {}, appearance: held } });
      all.push(...rowsPastHold(rows).map(takenAtRest));
      continue;
    }
    const reported = replaying ? reportedTypedAir(report) : null;
    const typed = replaying ? reported?.envelope : air.typedAired?.[graphic];
    if (typed) {
      items.push({ graphic, msg: { t: 'update', data: {}, typed, ...(look ? { appearance: look } : {}) } });
      // The data again after the pose, as the native rebuild restates it (a snap clears inline styles).
      if (pose) items.push({ graphic, msg: pose }, { graphic, msg: { t: 'update', data: {}, typed } }, ...missed);
      else {
        // No pose to snap to: the commands it took since its entrance (the report's steps, or what
        // this page aired since its envelope) carry its entrance and every step, so PROGRAM stands
        // where air does.
        // A replayed entrance starts it again, so nothing before it is needed.
        const taken: readonly ControlSendItem['msg'][] = reported ? reported.steps : (air.typedSteps?.[graphic] ?? []);
        if (!rows.some((item) => item.msg.t === 'play')) {
          if (!taken.some((msg) => msg.t === 'play')) items.push({ graphic, msg: atRest({ t: 'play' }) });
          items.push(...taken.map((msg) => ({ graphic, msg: atRest(msg) })));
        }
      }
      all.push(...items, ...(replaying ? rows.map(takenAtRest) : []));
      continue;
    }
    // A credits list held on air goes in first, so the take replayed below takes it and the newest
    // waits for the next Take, as on air (#2075): the report's word while its rows replay, else the
    // monitor's last answer, else at boot the report's.
    const heldState = replaying || (!(graphic in machineStates) && air.bootReplay !== null) ? report?.state : machineStates[graphic];
    const first = data ? heldFirst(data, heldState) : data;
    if (data || look) items.push({ graphic, msg: { t: 'update', data: first ?? {}, ...(look ? { appearance: look } : {}) } });
    if (pose) items.push({ graphic, msg: pose });
    // Without a state the graphic plays in, unless the replayed rows carry its entrance.
    else if (!rows.some((item) => item.msg.t === 'play')) items.push({ graphic, msg: atRest({ t: 'play' }) });
    if (data) items.push({ graphic, msg: { t: 'update', data } });
    // Played in, it steps to where air stands: a graphic with no state machine reports its steps and
    // no pose. The rows after a report carry their own; otherwise this page counted every step,
    // those no stage took among them.
    const taken = rows.some((item) => item.msg.t === 'play') ? 0 : ((replaying ? reportedSteps(report) : Math.max(air.steps?.[graphic] ?? 0, missed.length)) ?? 0);
    all.push(...items, ...(pose ? missed : stepsBack(taken).map((msg): ReplayItem => ({ graphic, msg: atRest(msg) }))), ...rows.map(takenAtRest));
  }
  return { air: clocks === air.clocks && speaking === air.speaking ? air : { ...air, clocks, speaking }, items: all };
}

/** The rebuild as the stage is handed it: `restoreItems` through `programItems`. Where a graphic stands
 *  is what this page followed from the log, where it knows: the pose of a rebuild can be older. */
export function restoreProgram(
  air: AirPart,
  machineStates: Parameters<typeof restoreItems>[1],
  specs: ClockSpecs,
  now: number,
  only?: LiveCueMap,
  steps?: ReadonlyMap<string, readonly ReplayItem[]>,
): { air: AirPart; out: ControlSendItem[] } {
  const restore = restoreItems(air, machineStates, specs, only, steps);
  const run = programItems({ ...restore.air, stands: {} }, restore.items, specs, now);
  return { air: air.stands ? { ...run.air, stands: { ...run.air.stands, ...air.stands } } : run.air, out: run.out };
}

// ── The `log` part: the action log's lines, from the wire and from this page alone. `append` is
// ./eventLog.ts `appendLogEntries` (its order and its limit), passed in because that module cannot
// be loaded in Node. ──

/** How the action log takes new lines. */
export type AppendLog = (current: LogEntry[], incoming: LogEntry[]) => LogEntry[];

/** Lines the wire wrote (the history at the resolve, then each row). */
export function logged(log: LogPart, entries: readonly LogEntry[], append: AppendLog): LogPart {
  return { ...log, entries: append(log.entries, [...entries]) };
}

/** Lines only this page wrote (an unpublished send, a timed cue, a note): each takes the next
 *  local id, counting down from -1 so it can never meet a row's. */
export function loggedHere(log: LogPart, lines: readonly ((id: number) => LogEntry | null)[], append: AppendLog): LogPart {
  let localId = log.localId;
  const entries: LogEntry[] = [];
  for (const line of lines) {
    localId -= 1;
    const entry = line(localId);
    if (entry) entries.push(entry);
  }
  return { localId, entries: append(log.entries, entries) };
}

function without<T>(map: Readonly<Record<string, T>>, key: string): Record<string, T> {
  const next = { ...map };
  delete next[key];
  return next;
}
