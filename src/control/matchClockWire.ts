// CLOCKS ON THE WIRE (docs/CLOUD_PLAYOUT.md §3, docs/SPORTS_PACK.md).
//
// Two halves, one doctrine. The first is the MATCH CLOCK — one clock, started and stopped by the
// operator. The second, at the bottom of this file, is the debate board's pair of SPEAKING
// CLOCKS, which alternate; it reuses every primitive here and adds no new idea, only a second
// shape. What follows is the match clock's story, and it is the story of both.
//
// A match clock is the one piece of a graphic whose truth is a moving number, and a moving
// number cannot be recovered from a snapshot of the commands that moved it. Until 2026-08-19 it
// was not recovered at all: every renderer kept its own counter and incremented it once a
// second, so a browser source RELOADED at 67 minutes came back at 0:00, two renderers started a
// second apart stayed a second apart for the whole match, and a renderer in a background tab
// (Chromium throttles those timers to roughly one a minute) simply fell behind.
//
// THE FIX IS A TIME ORIGIN, and this module is the wire half of it: the clock's value carries
// the instant it was true, appended as `"45:00@1755600000000"`. The template runtime
// (templates/shared/matchClock.ts) paints `value ± elapsed` from that, so
//
//   - two renderers reading the same string paint the same second, whenever they read it;
//   - a re-send is idempotent, which matters because every Take and ✎ Update re-sends the cue's
//     whole value set — a raw counter snapshot pulled the clock backwards on every score bump;
//   - a renderer that boots into the middle of a match derives the right time from the value
//     alone, with no history to replay and no second message to wait for.
//
// **The stamp is DERIVED, never invented.** It is the `clockStart` row's own server time, which
// every renderer sees identically and which a boot-time replay of the log reconstructs exactly —
// so there is no authority to elect and nothing to keep in sync. A locally-authored row (an
// offline production's own commands) has no server time and falls back to the local clock,
// which is correct there because that log has exactly one renderer.
//
// Everything here is pure string work over the PUBLISHED html, so no design has to declare
// anything: the clock element is the one the template contract already names
// (`.<prefix>-clock`), and its field id and count direction are read off it.

import { locateAnimData } from '../assets/animationLiteral.ts';
import type { ControlEventRow } from './hostedControl';

/** What a published graphic's clock IS, read from its own markup. */
export interface ClockSpec {
  /** The field id the clock element carries (`f5`), i.e. the key its value rides under. */
  field: string;
  /** `data-count="down"` — a design decision, never an operator one. */
  countsDown: boolean;
  /** `data-stop-at="20:00"`, in seconds: where a clock that counts UP stops by itself, as a countdown
   *  does at 0:00 (#4737). Absent: it runs on, as added time in soccer must. */
  stopsAt?: number;
  /** The clock's value before the wire has said anything: `data-start`, else the element's own
   *  initial text. Mirrors the runtime's `initMatchClock`. */
  seed: string;
  /** What `resetMatchClock` returns to — `data-start`, else ZERO, which is what the runtime
   *  actually does. It is deliberately not `seed`: at reset time the element's text is the
   *  RUNNING time, so falling back to it would reset a clock to wherever it had got to. The two
   *  differ only on a clock element with no `data-start`, which the scoreboard emitter never
   *  produces (it always writes the attribute and the text together). */
  resetTo: string;
  /** The three verbs, by the names this graphic's machine answers to. Absent on a native clock,
   *  whose spec is exactly what it always was: the native names (`NATIVE_CLOCK_EVENTS`). */
  events?: ClockEvents;
  /** A clock that starts on the Take rather than on an operator's Start: an imported clock
   *  counting down (templates/behaviours/clock.ts, "Duration starts on Take"). Absent: false. */
  startsOnTake?: boolean;
  /** A clock counting down to a FIXED INSTANT (an imported target time, control/clockTarget.ts):
   *  its `data-start` is already the stamped countdown to that instant, so nothing restarts,
   *  holds or replaces it. Absent: false. */
  fixedInstant?: boolean;
  /** The other events that stop this clock when it runs, read off the graphic's own code
   *  (`eventsBesideTheVerbs`): Interval and Full time on a scorebug. Absent: none. */
  holds?: string[];
  /** The other events that take it back to its start, read off the same code: a "Next period" that
   *  resets the clock (#4346). Absent: none. */
  resets?: string[];
  /** `data-new-run`: the clock times one competitor after another, a cue each, so a Take of another cue
   *  starts it over (`clockValueAfterUpdate`, #4861). Absent: a Take never moves it, as a match needs. */
  newRun?: true;
  /** A DECLARED clock's own events (`declaredClocksFromHtml`). Absent: the clock's verbs are its own. */
  on?: DeclaredEvents;
}

/** The events that move a declared clock, by what each does. One in both `start` and `reset` takes
 *  the clock back to its start and runs it from there: a new shot clock. */
export interface DeclaredEvents {
  start: string[];
  stop: string[];
  reset: string[];
}

/** What the match clock's three verbs are called on one graphic. */
interface ClockEvents {
  start: string;
  stop: string;
  reset: string;
}

/** A native scorebug's verbs: the scorebug type's own clock group (types/sportsBugs.ts). */
const NATIVE_CLOCK_EVENTS: ClockEvents = { start: 'clockStart', stop: 'clockStop', reset: 'clockReset' };

/**
 * AN IMPORTED CLOCK'S VERBS. The clock an author picks on their own artwork is an INSTANCED recipe
 * (templates/behaviours/clock.ts), so its group and events are namespaced by its instance, and a
 * graphic carries one clock under the one name "Clock": `clock_start`, `clock_pause`,
 * `clock_reset`. The wire cannot import the recipe (the layers keep control and templates apart),
 * so the names are written here and pinned equal to what the recipe compiles by
 * scripts/imported-clock-wire.test.mjs.
 */
const IMPORTED_CLOCK_EVENTS: ClockEvents = { start: 'clock_start', stop: 'clock_pause', reset: 'clock_reset' };

/** The readout class an imported design's clock carries (importedDesign/svgBind.ts). */
const IMPORTED_CLOCK_CLASS = 'imported-design-clock';

/**
 * Read the clock out of a published graphic's html, or null for a graphic with no clock (which
 * is most of them). Uses DOMParser rather than a regex: attribute order is not something a
 * generated template promises, and a clock silently missed here is a clock that quietly stops
 * recovering. `js`, the graphic's code, adds the events besides Stop that hold the clock.
 */
export function clockSpecFromHtml(html: string, js = ''): ClockSpec | null {
  if (!html || html.indexOf('-clock') === -1) return null;
  let doc: Document;
  try {
    doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  } catch {
    return null;
  }
  // One with no field id is not on the wire: a readout, or the box a clock sits in (#4115).
  const el = [...doc.body.querySelectorAll<HTMLElement>('[class][id]')].find((node) =>
    node.id !== '' && [...node.classList].some((c) => c.endsWith('-clock')) && !node.matches(DECLARED_CLOCK),
  );
  if (!el) return null;
  const dataStart = el.getAttribute('data-start');
  const countsDown = el.getAttribute('data-count') === 'down';
  const spec: ClockSpec = {
    field: el.id,
    countsDown,
    ...stopOf(el),
    seed: dataStart || (el.textContent ?? '').trim(),
    resetTo: dataStart || '0',
  };
  // An imported clock says so; a native one's spec stays exactly what every page already reads.
  if (!el.classList.contains(IMPORTED_CLOCK_CLASS)) return withHolds({ ...spec, ...newRunOf(el) }, js);
  // A target time ships its instant as a stamped start (phase-10 T6); a count-up or a duration
  // never does, so theirs is exactly the spec it was.
  if (clockOriginOf(dataStart) !== null) return { ...spec, events: IMPORTED_CLOCK_EVENTS, fixedInstant: true };
  return withHolds({ ...spec, events: IMPORTED_CLOCK_EVENTS, startsOnTake: countsDown }, js);
}

/** Where the element says its clock stops. Only on a clock that counts up, only a plain "20:00", and
 *  only one later than its start: anything else is no stop, since a clock on air must never stand
 *  because of a word nobody understood. The runtime's `matchClockStopAt` reads it the same way. */
function stopOf(el: Element): Pick<ClockSpec, 'stopsAt'> {
  const text = (el.getAttribute('data-stop-at') ?? '').trim();
  if (el.getAttribute('data-count') === 'down' || !/^\d+:[0-5]\d$/.test(text)) return {};
  const stopsAt = clockSeconds(text);
  return stopsAt > clockSeconds(el.getAttribute('data-start')) ? { stopsAt } : {};
}

const newRunOf = (el: Element): Pick<ClockSpec, 'newRun'> => (el.hasAttribute('data-new-run') ? { newRun: true } : {});

/** Which way a clock counts and where it ends by itself: what every reading of a value needs. */
type ClockEnd = Pick<ClockSpec, 'countsDown' | 'stopsAt'>;

/** Does the clock end by itself? */
const endsItself = (clock: ClockEnd): boolean => clock.countsDown || clock.stopsAt !== undefined;

/** How many seconds a clock standing at `seconds` runs before it ends by itself. */
const runsFor = (seconds: number, { countsDown, stopsAt }: ClockEnd): number =>
  countsDown ? seconds : stopsAt === undefined ? Infinity : Math.max(0, stopsAt - seconds);

const DECLARED_CLOCK = '[data-start-on], [data-stop-on], [data-reset-on]';

/**
 * EVERY OTHER CLOCK OF A GRAPHIC (#769). The clock above is found by its class and answers to fixed
 * names, so there is one. A graphic with several, a match clock beside a shot clock or two penalties,
 * DECLARES the rest on their elements, as a debate board declares its pair: the events that start,
 * stop and reset each (`data-start-on="shotStart clockStart"`), beside the field id, `data-count` and
 * `data-start` every clock has. Each is then a native clock that listens to other names. An element
 * that declares nothing is what it always was.
 */
export function declaredClocksFromHtml(html: string): ClockSpec[] {
  if (!html || !/data-(start|stop|reset)-on/.test(html)) return [];
  let doc: Document;
  try {
    doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  } catch {
    return [];
  }
  return [...doc.body.querySelectorAll<HTMLElement>(DECLARED_CLOCK)].filter((el) => el.id !== '').map((el) => {
    const names = (verb: string) => (el.getAttribute(`data-${verb}-on`) ?? '').split(/\s+/).filter(Boolean);
    const dataStart = el.getAttribute('data-start');
    return {
      field: el.id,
      countsDown: el.getAttribute('data-count') === 'down',
      ...stopOf(el),
      ...newRunOf(el),
      seed: dataStart || (el.textContent ?? '').trim(),
      resetTo: dataStart || '0',
      on: { start: names('start'), stop: names('stop'), reset: names('reset') },
    };
  });
}

function withHolds(spec: ClockSpec, js: string): ClockSpec {
  const { holds, resets } = eventsBesideTheVerbs(js, spec.events ?? NATIVE_CLOCK_EVENTS);
  return { ...spec, ...(holds.length > 0 ? { holds } : {}), ...(resets.length > 0 ? { resets } : {}) };
}

/**
 * THE EVENTS THAT STOP THE CLOCK WITHOUT BEING ITS STOP (#4114). A scorebug's Interval and Full time
 * stop its clock too. A wire that read only `clockStop` kept the origin through them, and the next
 * Update, Start or reload put the whole pause on air. The names are read off the graphic, because
 * another graphic's `interval` may leave its clock running. An event holds when it has an arrow into
 * a state that calls `stopMatchClock`, or a function which begins with it: `markBreak` and `markFinal`
 * (shared/matchClock.ts), all that a scorebug saved before #3196 has.
 *
 * Left out: one that can also start or reset the clock, since which it does depends on a state the
 * wire cannot see, and one whose state Stop leads out of, since the Stop sent with it
 * (`ClockEffect.stop`) would undo the press.
 *
 * AND THE EVENTS THAT RESET IT WITHOUT BEING ITS RESET (#4346). A wire that did not know a scoreboard's
 * "Next period" resets the clock kept the old period's time, and the next Update put it back on air.
 * An event resets when every arrow it has in the clock's group leads where Reset does, or into a state
 * that calls `resetMatchClock`, and every other state of that group has such an arrow: one that resets
 * from some states only depends on a state the wire cannot see.
 */
function eventsBesideTheVerbs(js: string, events: ClockEvents): { holds: string[]; resets: string[] } {
  try {
    const at = locateAnimData(js);
    if (!at) return { holds: [], resets: [] };
    const { machine } = JSON.parse(js.slice(at.start, at.end)) as { machine?: { groups?: HoldGroup[] } };
    const holds = new Set<string>();
    const others = new Set<string>(Object.values(events));
    for (const group of machine?.groups ?? []) {
      const arrows = (group.transitions ?? []).filter((t) => t.trigger === 'operator' && t.event);
      const into = (event: string) => arrows.filter((t) => t.event === event).map((t) => t.to);
      const calls = (test: (name: string) => boolean) =>
        (group.states ?? []).filter((s) => (s.timeline?.calls ?? []).some((c) => test(c.call))).map((s) => s.id);
      const moves = new Set([...into(events.start), ...into(events.reset), ...calls((name) => MOVES_CLOCK.test(name))]);
      const stops = new Set(calls((name) => stopsMatchClock(js, name)));
      const undone = new Set(arrows.filter((t) => t.event === events.stop).map((t) => t.from));
      for (const t of arrows) {
        if (moves.has(t.to) || undone.has(t.to)) others.add(t.event!);
        else if (stops.has(t.to)) holds.add(t.event!);
      }
    }
    return { holds: [...holds].filter((event) => !others.has(event)).sort(), resets: resetEvents(machine?.groups ?? [], events) };
  } catch {
    // Hand-edited code this cannot read keeps the three verbs, never a page that will not open.
    return { holds: [], resets: [] };
  }
}

/** The other events that take the clock back to its start from wherever it stands. */
function resetEvents(groups: HoldGroup[], events: ClockEvents): string[] {
  const calling = (group: HoldGroup, call: RegExp) => (group.states ?? []).filter((s) => (s.timeline?.calls ?? []).some((c) => call.test(c.call))).map((s) => s.id);
  // The clock's group is the one whose states move it. An author who wrote the clock under other
  // names has none; theirs is the one Reset leads through.
  const moving = groups.filter((group) => calling(group, MOVES_CLOCK).length > 0);
  const clocks = moving.length > 0 ? moving : groups.filter((group) => (group.transitions ?? []).some((t) => t.event === events.reset));
  const found = clocks.map((group) => {
    const arrows = (group.transitions ?? []).filter((t) => t.trigger === 'operator' && t.event);
    const into = (event: string) => arrows.filter((t) => t.event === event).map((t) => t.to);
    const starts = new Set([...into(events.start), ...calling(group, /^startMatchClock$/)]);
    const zero = new Set([...into(events.reset), ...calling(group, /^resetMatchClock$/)].filter((id) => !starts.has(id)));
    return [...new Set(arrows.map((t) => t.event!))].filter((event) =>
      into(event).every((to) => zero.has(to)) &&
      (group.states ?? []).every((s) => zero.has(s.id) || arrows.some((t) => t.event === event && t.from === s.id)));
  });
  const verbs = Object.values(events);
  return (found[0] ?? []).filter((event) => !verbs.includes(event) && found.every((list) => list.includes(event))).sort();
}

/** What `eventsBesideTheVerbs` reads of a state group (blocks/animData.ts has the whole shape). */
interface HoldGroup {
  states?: { id: string; timeline?: { calls?: { call: string }[] } | null }[];
  transitions?: { from: string; to: string; trigger: string; event?: string }[];
}

/** The runtime's calls that leave the clock anywhere but held where it stood. */
const MOVES_CLOCK = /^(start|reset)MatchClock$/;

/** Is `name` the clock's own stop, or a function of this graphic that begins with it? */
const stopsMatchClock = (js: string, name: string): boolean =>
  name === 'stopMatchClock' || (/^\w+$/.test(name) && new RegExp(`function ${name}\\(\\)\\s*\\{\\s*stopMatchClock\\(\\)`).test(js));

/** The value without its origin stamp — what a person reads, and what a held clock sends. */
export function plainClockValue(raw: string | undefined | null): string {
  const text = String(raw ?? '').trim();
  const at = text.indexOf('@');
  return at === -1 ? text : text.slice(0, at).trim();
}

/** The origin stamp in epoch ms, or null for a held value. A stamp that is not a number reads
 *  as absent: a broken stamp must degrade to a held clock showing the right time. */
export function clockOriginOf(raw: string | undefined | null): number | null {
  const text = String(raw ?? '');
  const at = text.indexOf('@');
  if (at === -1) return null;
  const stamp = Number.parseInt(text.slice(at + 1), 10);
  return Number.isFinite(stamp) && stamp > 0 ? stamp : null;
}

/**
 * The ms a HELD value had already run of the second it shows (#4112): `p` and a number in the origin
 * slot, `"1:05@p700/0:00/0:00"`, or 0. A word there, as `out` is, reads as no origin to every reader
 * from before it, a graphic's own code included (`parseInt(slot) || null`), so to them it is 1:05, held.
 */
export function clockPartOf(raw: string | undefined | null): number {
  const part = /@p(\d{1,3})(\/|$)/.exec(String(raw ?? ''));
  return part ? Number.parseInt(part[1], 10) : 0;
}

/** "45:00" -> 2700 · "90" -> 90. The template's own parser, kept identical on purpose. */
export function clockSeconds(raw: string | undefined | null): number {
  const parts = plainClockValue(raw).split(':');
  const mins = Number.parseInt(parts[0], 10) || 0;
  if (parts.length < 2) return Math.max(0, mins);
  return Math.max(0, mins * 60 + (Number.parseInt(parts[1], 10) || 0));
}

/** 2700 -> "45:00". Minutes are never zero-padded (broadcast reads "7:05"); seconds always are. */
export function formatClock(total: number): string {
  const safe = total < 0 ? 0 : total;
  const s = safe % 60;
  return `${Math.floor(safe / 60)}:${s < 10 ? `0${s}` : s}`;
}

// ── AN IMPORTED CLOCK ON THE WIRE (docs/work-specs/jev-svg-import/evidence/phase-09.md, W4-W5) ──
//
// The wire holds one value per field, and every Update resends the cue's WHOLE value set: after a
// Pause, or after a correction, the cue no longer holds the clock's time, so comparing what arrives
// with the clock's own state misreads a resend as a change. An imported clock's value therefore
// carries three more facts after its origin, where every reader already looks past it: its LENGTH
// (what Reset returns to, and an on-air re-Take counts), the time the cue last SENT (a resend is
// that time, anything else is the operator's), and in the origin slot whether it is held on air
// or off air. `"0:18@/0:30/0:25"` is held on air at 0:18, length 0:30, last sent 0:25;
// `"0:30@1800000000000/0:30/0:30"` runs. `plainClockValue` reads the time, `clockOriginOf` the origin
// (a number stops at the slash, a word is none), and the template's own parsers read them the same
// way. A clock stopped part-way into a second says how far (`clockPartOf`): `"0:18@p700/0:30/0:25"`. A native clock carries the same shape once a clock row has moved it (#1889), with the design's
// reset time as its length: its cue keeps sending the time it was typed with, so after a Pause, a
// Reset or a correction only `sent` tells a resend from an edit. A native value written before that
// (plain, or `time@origin`) still reads, and the next clock row rewrites it in this shape.

/** The origin slot of a time corrected while it runs, until the update row's effect stamps it: 0,
 *  which every parser reads as no origin, so for that moment it reads as the corrected time, held. */
const CORRECTED_ORIGIN = '0';

/** That mark carries the instant the clock would have ended by itself (`"5:00@0z1755600006000/…"`):
 *  the row's effect, which knows the direction and the row's time, starts no clock that had run out
 *  (#4175). Every parser still reads the 0. */
const correctedSlot = (held: string, stopsAt: number | undefined): string =>
  `${CORRECTED_ORIGIN}z${clockOriginOf(held)! + runsFor(clockSeconds(held), { countsDown: stopsAt === undefined, stopsAt }) * 1000}`;
const isCorrected = (slot: string | undefined): boolean => !!slot && /^0(z\d+)?$/.test(slot);
const ranOutAt = (slot: string): number => (slot.length > 2 ? Number(slot.slice(2)) : Infinity);
const NEAR_ZERO_MS = 10_000;

/** The origin slot of a duration held because it was taken OFF AIR: the wire cannot see air, so the
 *  Out says it, and a time typed from here on is the new length, as the graphic takes it (row 8). */
const OFF_AIR = 'out';

/**
 * AN IMPORTED DURATION THE WIRE HAS NEVER SEEN, OFF AIR, HAS NOT BEEN TAKEN (#1903). Only the reader
 * knows both halves, so it asks here before it folds a row: its held value is ABSENT (nothing sent,
 * nothing reported; a bare time can be a host's painted report of a clock on air, hostedReceiver.ts
 * `harvest`, phase-11 H1b), and the graphic is not on air THERE (the renderer's own record, the
 * monitor's ON AIR marker). Then the clock holds the design's start time in the off-air slot, so a
 * time typed before the first Take is the length that Take counts, through any Reset or Pause
 * pressed before it. Anything else is the held value as it was.
 */
export function clockHeldBeforeRow(clock: ClockSpec, held: string | undefined, onAir: boolean): string | undefined {
  if (held !== undefined || onAir || !clock.startsOnTake) return held;
  const time = plainClockValue(clock.seed) || clock.resetTo;
  return durationValue(time, OFF_AIR, time, time);
}

/** An imported clock's value, read: its time, its origin slot, its length and what the cue last sent. */
interface Duration {
  time: string;
  slot: string;
  length: string;
  /** The slot as it stands, which every row carries on: a time, and on a `newRun` clock `~` and the cue. */
  sent: string;
}
/** What the cue last sent, without the cue it was sent for. */
const sentTime = (read: Duration): string => read.sent.split('~', 1)[0];

/** The cue a Take's update names, for a clock that starts over with another one; anything else is none.
 *  An id is judged, since the log may hold what this build did not write and a slash would end the slot. */
export function runOf(clock: ClockSpec, msg: ControlEventRow['msg']): string | undefined {
  const run = clock.newRun && msg.t === 'update' ? msg.run : undefined;
  return typeof run === 'string' && /^[\w-]{1,64}$/.test(run) ? run : undefined;
}

/** An imported clock's value read apart, or null for one that is not (a bare time, a native one). */
function durationOf(raw: string | undefined | null): Duration | null {
  const text = String(raw ?? '').trim();
  const at = text.indexOf('@');
  if (at === -1) return null;
  const [slot, length, sent, ...rest] = text.slice(at + 1).split('/');
  if (length === undefined || rest.length > 0) return null;
  return { time: text.slice(0, at).trim(), slot, length, sent: sent ?? length };
}

/** An imported clock's value from its parts. */
function durationValue(time: string, origin: number | string | null, length: string, sent: string): string {
  return `${time}@${origin ?? ''}/${length}/${sent}`;
}

/**
 * What the clock field's held value becomes when an `update` row writes it.
 *
 * THE ORIGIN MUST SURVIVE A RESEND. Every Take and ✎ Update sends the cue's WHOLE value set, and
 * a cue stores a PLAIN time — so five minutes into a match, a score bump re-sends `"10:00"` over
 * a held `"10:00@1755600000000"`. Merging that blindly threw the origin away: the next clockStop
 * banked the seed instead of the running time, and a renderer booting from the report came back
 * at the seed too — both of them the very things the origin was added to prevent.
 *
 * The rule is the one the runtime already states: what distinguishes a CORRECTION from a resend
 * is that the value the wire carries CHANGED. It is compared against the held value's plain half
 * precisely because the origin write is ours, not the operator's — the operator's `"10:00"` has
 * not changed just because we stamped it.
 *
 * The honest limit, unchanged from the runtime's, for a clock no row has moved yet (a plain or an
 * old `time@origin` value): an operator cannot re-apply the time the clock already started from (a
 * clock whose value says what the cue last sent can while it runs, #1890). No control surface can express that anyway (the field holds
 * that text, so there is no edit to send), and returning to a known value is `clockReset`'s job.
 *
 * `stopsAt` is the clock's own (`ClockSpec.stopsAt`): a correction is marked with when it ended.
 *
 * ANOTHER COMPETITOR (#4861). `run` is the cue a Take names on a clock that starts over with each
 * (`runOf`), kept beside what it sent: `"0:11@/0:00/0:00~<cue>"`. For another cue than the one there, a
 * HELD clock takes the time as typed, though it is the one last sent; or the next competitor would air
 * with the last one's time. One that runs does as it always did, and is that cue's from then on, so
 * taking it again after its Stop is a resend. One that ended by itself still reads as running here:
 * `clockValueAfterRow` knows the instant.
 */
export function clockValueAfterUpdate(held: string | undefined, incoming: string, stopsAt?: number, run?: string): string {
  if (clockOriginOf(incoming) !== null) return incoming;         // a stamped value always wins
  if (durationOf(incoming)) return incoming;                     // …and so does any wire value
  const read = durationOf(held);
  if (clockOriginOf(held) === null && anotherRun(held, run)) {
    const time = plainClockValue(incoming);
    return durationValue(time, '', read?.length ?? time, `${time}~${run}`);
  }
  if (read) {
    // A clock row has moved it (an imported clock, or a native one since #1889): a resend is the
    // time the cue last sent. A cue edit that happens to equal the time shown changes nothing on air but is what the cue sends from now on. Anything else is
    // the operator's: off air, the field is the new length even on a resend (#1884); on air,
    // a correction leaves the length alone,
    // held where it is held, and where it RUNS running on from the update row's own instant, which
    // this function does not know: it is marked (`CORRECTED_ORIGIN`) and the row's clock effect
    // stamps it with the row's server time.
    const time = plainClockValue(incoming);
    if (read.slot === OFF_AIR) return durationValue(time, OFF_AIR, time, time);
    const sentFor = run ?? read.sent.split('~')[1];
    const sent = sentFor === undefined ? time : `${time}~${sentFor}`;
    if (time === sentTime(read)) return sent === read.sent ? held! : durationValue(read.time, read.slot, read.length, sent);
    // Held only: a running value's time is the time it STARTED from, not the one on screen, so
    // typing it while it runs sets the clock back to it (#1890).
    if (time === read.time && clockOriginOf(held) === null) return durationValue(read.time, read.slot, read.length, sent);
    return durationValue(time, clockOriginOf(held) === null ? '' : correctedSlot(held!, stopsAt), read.length, sent);
  }
  if (held === undefined || clockOriginOf(held) === null) return incoming;
  return plainClockValue(held) === plainClockValue(incoming) ? held : incoming;
}

/**
 * What an `update` row writes to a clock's field (`clockValueAfterUpdate`), judged at the row's instant.
 *
 * A CLOCK THAT ENDED BY ITSELF HAS STOPPED (#4872): 0:00, or its `data-stop-at`, is no row in the log, so
 * its value still says it runs, and the next competitor's equal time read as a resend. A Take of another
 * cue from then on is marked as a time typed after the end is (`correctedSlot`), so the row's effect holds
 * it at the cue's time and sends the graphic its Stop.
 */
export function clockValueAfterRow(
  clock: ClockSpec,
  held: string | undefined,
  incoming: string,
  row: Pick<ControlEventRow, 'msg' | 'created_at'>,
  now: number,
): string {
  const run = runOf(clock, row.msg);
  const end = anotherRun(held, run) ? endOf(clock, held) : null;
  if (end === null || rowInstant(row.created_at, now) < end || durationOf(incoming) || clockOriginOf(incoming) !== null) {
    return clockValueAfterUpdate(held, incoming, clock.stopsAt, run);
  }
  const time = plainClockValue(incoming);
  return durationValue(time, `${CORRECTED_ORIGIN}z${end}`, durationOf(held)?.length ?? clock.resetTo, `${time}~${run}`);
}

/** Does this Take name another cue than the one the clock belongs to? */
const anotherRun = (held: string | undefined, run: string | undefined): boolean =>
  run !== undefined && durationOf(held)?.sent.split('~')[1] !== run;

/** The instant a running clock ends by itself, or null for one that is held or never does. One started
 *  with nothing left ended at its start. */
function endOf(clock: ClockEnd, held: string | undefined): number | null {
  const origin = clockOriginOf(held);
  const left = runsFor(clockSeconds(held), clock);
  return origin === null || left === Infinity ? null : origin + left * 1000;
}

/** What a clock reads at `now`: the held value, or the origin value plus the seconds since, no further
 *  than `stopsAt`. A time typed past the stop stands as typed. */
export function clockValueAt(raw: string | undefined | null, countsDown: boolean, now: number, stopsAt?: number): string {
  const origin = clockOriginOf(raw);
  const base = clockSeconds(raw);
  if (origin === null) return formatClock(base);
  const elapsed = Math.max(0, Math.floor((now - origin) / 1000));
  const ran = Math.min(elapsed, runsFor(base, { countsDown, stopsAt }));
  return formatClock(countsDown ? base - ran : base + ran);
}

/** The ms already run of the second the clock shows at `now`: a stop keeps it, and the next start runs
 *  on from it, so stoppages cost no time. None once the clock has ended by itself. */
function clockPartAt(raw: string, clock: ClockEnd, now: number): number {
  const origin = clockOriginOf(raw);
  if (origin === null) return clockPartOf(raw);
  const ran = Math.max(0, now - origin);
  return ran >= runsFor(clockSeconds(raw), clock) * 1000 ? 0 : ran % 1000;
}

/** Start the clock from where it stands: the value it reads at `at`, stamped with `at`. */
export function startedClockValue(raw: string | undefined | null, countsDown: boolean, at: number): string {
  return `${clockValueAt(raw, countsDown, at)}@${at}`;
}

/** Hold the clock where it stands at `at` — the derived time, banked as a plain value. */
export function heldClockValue(raw: string | undefined | null, countsDown: boolean, at: number): string {
  return clockValueAt(raw, countsDown, at);
}

/** When a row was written, for stamping. Server rows carry `created_at` and every renderer reads
 *  the same one; a locally-authored row has none and there is only one renderer to agree with. */
export function rowInstant(createdAt: string | undefined, fallback: number): number {
  if (!createdAt) return fallback;
  const at = Date.parse(createdAt);
  return Number.isFinite(at) ? at : fallback;
}

/** What one log row does to the clock. */
export interface ClockEffect {
  /** The clock field's value after this row. */
  value: string;
  /**
   * WHEN the renderer must write it, relative to forwarding the row itself.
   *
   * `before` for a START: the shared origin has to be in the document by the time
   * `startMatchClock` runs, or the runtime mints a LOCAL one and this renderer's clock ends up
   * anchored a network hop away from every other renderer's — which is the drift the origin
   * exists to remove.
   *
   * `after` for a hold or a reset: the value being banked is what the graphic has just settled
   * on, so it follows the event that settled it.
   */
  when: 'before' | 'after';
  /**
   * The graphic's own Stop or Start, sent right after the row and before `value`, so its clock group
   * says what the wire does; a graphic already there drops it. Stop: for Interval and Full time
   * (#4114), which a scorebug saved before #3196 can drop, and for a time typed after a countdown ran
   * out. Start: for a countdown corrected before it ran out, which this output may have seen run out
   * before the row arrived (#4175); left stopped, it would refuse the next Stop.
   */
  press?: string;
  /** This row itself ended the clock: a time typed at or past its stop while it ran (#4737). The Stop
   *  sent with it is then a real one, for the clocks that stop with it too (`pressBeside`). */
  ends?: boolean;
}

/**
 * THE ONE PLACE A LOG ROW IS READ AS A CLOCK MOVE. Pure on purpose: the renderer that uses it
 * (`output/main.ts`) only runs against a live backend, so a decision left inside its boot
 * closure could not be driven by any offline spec — and this is the live-broadcast half of the
 * fix, where "which event stamps what, and in which order" is exactly where a bug would hide.
 *
 * `held` is the clock field's CURRENT value on the wire — normally whatever the last Take or ✎
 * Update carried, which is why a start resumes from where the clock stands rather than from the
 * design's seed. Absent (nothing has been sent for this graphic yet), the design's own seed
 * stands in. `now` is only the fallback instant for a locally-authored row; a server row's own
 * `created_at` always wins, because that is the value every renderer agrees on.
 *
 * Returns null for every row that does not move the clock — which is nearly all of them.
 */
export function clockRowEffect(
  row: Pick<ControlEventRow, 'msg' | 'created_at'>,
  clock: ClockSpec,
  held: string | undefined,
  now: number,
): ClockEffect | null {
  const from = held ?? clock.seed;
  const at = rowInstant(row.created_at, now);
  return clock.on ? declaredRowEffect(row, clock, clock.on, from, at) : slottedRowEffect(row, clock, from, at);
}

/** A declared clock: the native clock's decision, with its own events read as the native verbs. It
 *  sends no press, since a verb here may be another clock's too: its value alone says what it does. */
function declaredRowEffect(
  row: Pick<ControlEventRow, 'msg' | 'created_at'>,
  clock: ClockSpec,
  on: DeclaredEvents,
  from: string,
  at: number,
): ClockEffect | null {
  const verb = (event: string, value: string) => slottedRowEffect({ msg: { t: 'event', event } }, clock, value, at);
  const { msg } = row;
  if (msg.t !== 'event') {
    const effect = slottedRowEffect(row, clock, from, at);
    return effect && { value: effect.value, when: effect.when };
  }
  const starts = on.start.includes(msg.event);
  if (on.reset.includes(msg.event)) {
    const reset = verb(NATIVE_CLOCK_EVENTS.reset, from);
    return reset && starts ? verb(NATIVE_CLOCK_EVENTS.start, reset.value) : reset;
  }
  if (starts) return verb(NATIVE_CLOCK_EVENTS.start, from);
  return on.stop.includes(msg.event) ? verb(NATIVE_CLOCK_EVENTS.stop, from) : null;
}

/**
 * The press a match clock's effect has sent with the row, on a graphic with declared clocks. A typed
 * time's own Start or Stop (#4175) only settles that clock's buttons, so one that would also move a
 * declared clock, a shot clock held on its own say, is not sent: the value alone sets the time.
 */
export function pressBeside(msg: ControlEventRow['msg'], effect: ClockEffect | null, declared: readonly ClockSpec[] | undefined): string | undefined {
  const press = effect?.press;
  if (press === undefined || msg.t !== 'update' || effect?.ends) return press;
  const moves = declared?.some(({ on }) => on && [...on.start, ...on.stop, ...on.reset].includes(press));
  return moves ? undefined : press;
}

/**
 * THE MATCH CLOCK ENDS BY ITSELF (#4535). A countdown that reaches 0:00, or a clock counting up that
 * reaches its `data-stop-at` (#4737; "zero" below is either), stops with no row in the log,
 * and a declared clock that stops with it (a penalty, naming `clockStop`) stopped then too. The wire
 * counted such a clock through the break, and the next press put that time on air. So the instant of
 * the zero is read off the match clock's own value, the same on every output, and the first event or
 * Update from then on holds each such clock where it stood at the zero, before it does anything else.
 * An imported clock's zero moves no other clock, and a match clock started at 0:00 has none.
 */
const stopsWith = (match: ClockSpec | null | undefined, clock: ClockSpec): match is ClockSpec =>
  !!match && !match.events && endsItself(match) && !!clock.on?.stop.includes(NATIVE_CLOCK_EVENTS.stop);

/**
 * A FOLLOWING CLOCK (#5375): one that only the match clock's Start starts and that stops with it, a hockey
 * penalty. It has no start of its own, so a time given to it while the match clock runs can only mean
 * "from now": held until the next Start, it stood still on air and came back in full at the Stop. A shot
 * clock has its own start and waits for it.
 */
const followsMatch = (match: ClockSpec | null | undefined, clock: ClockSpec): match is ClockSpec =>
  !!match && !match.events && !clock.newRun && !!clock.on && clock.on.start.length > 0 &&
  clock.on.start.every((event) => event === NATIVE_CLOCK_EVENTS.start) && clock.on.stop.includes(NATIVE_CLOCK_EVENTS.stop);

/** A time just given to a following clock: running from `at` while the match clock runs, held otherwise.
 *  `match` is the match clock's value once the row has done its work. Null for no time, or one that is
 *  already the wire's own. */
function givenValue(clock: ClockSpec, value: string, match: ClockSpec, matchValue: string | undefined, at: number): string | null {
  const read = durationOf(value);
  const time = read ? read.time : plainClockValue(value);
  if (clockOriginOf(value) !== null || noClockValue(time)) return null;
  const origin = clockOriginOf(matchValue);
  const runs = origin !== null && at < origin + runsFor(clockSeconds(matchValue), match) * 1000;
  return durationValue(time, runs && runsFor(clockSeconds(time), clock) > 0 ? at : '', clock.resetTo, time);
}

/** When a running clock ends by itself, or null for one that is held or stands there already. */
function zeroOf(match: ClockEnd, held: string | undefined): number | null {
  const origin = clockOriginOf(held);
  const left = runsFor(clockSeconds(held), match);
  return origin === null || left === 0 || left === Infinity ? null : origin + left * 1000;
}

/** Does this message type a new time for the clock, rather than resend what it was last sent? A Take of
 *  another cue does on a clock that starts over with each (#4872). */
const typesTime = (msg: ControlEventRow['msg'], clock: ClockSpec, held: string | undefined): boolean => {
  const incoming = msg.t === 'update' ? msg.data?.[clock.field] : undefined;
  return incoming !== undefined && clockValueAfterUpdate(held, incoming, clock.stopsAt, runOf(clock, msg)) !== held;
};

/**
 * The declared clocks the match clock's zero stopped, as the values to write BEFORE a row is merged or
 * applied, or null. `held` is every clock's value before the row.
 *
 * An Update on the fast road has no server time, so near the zero two outputs could judge it apart. It
 * then waits until it is clearly past, and an event (always stamped by its row on an output) settles it
 * sooner. A typed time cannot wait: a new match time takes the zero away, and a declared clock's own
 * would run on through the break (its sender takes the slow road there, `needsServerInstantAtZero`).
 */
export function stoppedAtZero(
  row: Pick<ControlEventRow, 'msg' | 'created_at'>,
  match: ClockSpec | null | undefined,
  declared: readonly ClockSpec[],
  held: Record<string, string | undefined> | undefined,
  now: number,
): Record<string, string> | null {
  const { msg } = row;
  if (!match || (msg.t !== 'event' && msg.t !== 'update')) return null;
  const linked = declared.filter((clock) => stopsWith(match, clock));
  const zero = linked.length > 0 ? zeroOf(match, held?.[match.field]) : null;
  const at = rowInstant(row.created_at, now);
  if (zero === null || at < zero) return null;
  if (msg.t === 'update' && !row.created_at && at - zero < NEAR_ZERO_MS &&
    ![match, ...linked].some((clock) => typesTime(msg, clock, held?.[clock.field]))) return null;
  const stopped: Record<string, string> = {};
  for (const clock of linked) {
    const value = held?.[clock.field];
    const origin = clockOriginOf(value);
    if (origin !== null && origin < zero) stopped[clock.field] = heldNow(clock, value!, zero);
  }
  return Object.keys(stopped).length > 0 ? stopped : null;
}

/** Does a clock that is given this time stand at its end, with nothing left to run: a countdown at 0:00,
 *  or one that counts up at or past its stop? An imported countdown keeps its own reading of 0:00, as
 *  no other clock stops with it. */
const standsAtEnd = (time: string, clock: ClockSpec): boolean =>
  !(clock.events && clock.countsDown) && !noClockValue(time) && runsFor(clockSeconds(time), clock) === 0;

/** A native or declared clock's value as a Stop at `at` leaves it. */
const heldNow = (clock: ClockSpec, value: string, at: number): string =>
  slottedRowEffect({ msg: { t: 'event', event: NATIVE_CLOCK_EVENTS.stop } }, clock, value, at)!.value;

/** A time typed for a clock that stops with the match clock, near its zero: whether it runs or waits
 *  depends on the row's instant, so it takes the slow road as the match clock's own does (#4175). One
 *  typed for a following clock always does: it can start there, whatever this sender knows of a Start
 *  somebody else has just pressed, and every output must count from one instant (#5375). */
export function needsServerInstantAtZero(
  match: ClockSpec | undefined,
  clock: ClockSpec,
  msg: ControlEventRow['msg'],
  matchHeld: string | undefined,
  held: string | undefined,
  now = Date.now(),
): boolean {
  if (followsMatch(match, clock)) return typesTime(msg, clock, held ?? clock.seed);
  if (!stopsWith(match, clock) || !typesTime(msg, clock, held)) return false;
  const zero = zeroOf(match, matchHeld);
  return zero !== null && Math.abs(now - zero) <= NEAR_ZERO_MS;
}

/**
 * What one row does to a graphic's declared clocks, or null: the values to write before the row and
 * after it. `press` is what the graphic's other clock had sent with the row (`pressBeside`), an
 * event the graphic hears like any other, so a declared clock that listens to it moves too.
 *
 * `match` is the graphic's match clock, its value in `held` as it stood before the row. While it reads
 * 0:00, or its stop, its Start starts nothing, so it starts no clock that stops with it: that clock's value goes
 * after the press, for a graphic that started it all the same. And a start after the zero is stamped
 * no earlier than the zero, or the part of a second it was held in would read as one from before it.
 *
 * `around` lets a time given to a following clock start it (`followsMatch`): every clock's value before
 * the row was merged, which tells a new time from a resend, and the match clock's once the row has done
 * its work. `settle` then says that the values after the row are to be handed over once the graphic has
 * run what the press started (assets/settlePress.ts), or its own code would have the last word.
 */
export function declaredClocksEffect(
  row: Pick<ControlEventRow, 'msg' | 'created_at'>,
  clocks: readonly ClockSpec[],
  held: Record<string, string> | undefined,
  now: number,
  press?: string,
  match?: ClockSpec | null,
  around?: { prior: Record<string, string | undefined> | undefined; match: string | undefined },
): { before: Record<string, string>; after: Record<string, string>; settle?: true } | null {
  const before: Record<string, string> = {};
  const after: Record<string, string> = {};
  const at = rowInstant(row.created_at, now);
  const matchHeld = match ? held?.[match.field] ?? match.seed : undefined;
  const zero = match ? zeroOf(match, matchHeld) : null;
  let settle = false;
  for (const clock of clocks) {
    const linked = stopsWith(match, clock);
    if (linked && startsWith(row.msg, clock) && runsFor(clockSeconds(clockValueAt(matchHeld, match.countsDown, at, match.stopsAt)), match) === 0) {
      const value = held?.[clock.field] ?? clock.seed;
      if (clockOriginOf(value) === null) after[clock.field] = heldNow(clock, value, at);
      continue;
    }
    const own = clockRowEffect(row, clock, held?.[clock.field], now);
    if (linked && own && zero !== null && at >= zero) own.value = notBefore(own.value, zero);
    const pressed = press === undefined ? null : clockRowEffect({ msg: { t: 'event', event: press }, created_at: row.created_at }, clock, own?.value ?? held?.[clock.field], now);
    if (own) (own.when === 'before' ? before : after)[clock.field] = own.value;
    if (pressed) after[clock.field] = pressed.value;
    if (!around || pressed || !followsMatch(match, clock)) continue;
    const { msg } = row;
    const isGiven = msg.t === 'event'
      ? !own && msg.payload?.[clock.field] !== undefined
      : msg.t === 'update' && clockOriginOf(around.match) !== null && typesTime(msg, clock, around.prior?.[clock.field] ?? clock.seed);
    const value = isGiven ? givenValue(clock, own?.value ?? held?.[clock.field] ?? clock.seed, match, around.match, at) : null;
    if (value === null) continue;
    after[clock.field] = value;
    settle = true;
  }
  return Object.keys(before).length + Object.keys(after).length > 0 ? { before, after, ...(settle ? { settle } : {}) } : null;
}

/** Is this the match clock's Start, which the declared clock starts with? */
const startsWith = (msg: ControlEventRow['msg'], clock: ClockSpec): boolean =>
  msg.t === 'event' && msg.event === NATIVE_CLOCK_EVENTS.start && !!clock.on?.start.includes(msg.event);

/** A running value whose origin is no earlier than `zero`. */
function notBefore(value: string, zero: number): string {
  const read = durationOf(value);
  const origin = clockOriginOf(value);
  return read && origin !== null && origin < zero ? durationValue(read.time, zero, read.length, read.sent) : value;
}

/**
 * A MATCH CLOCK, row by row: the three verbs, what else holds it, and a running correction, every
 * value carrying its length and what the cue last sent; and for an imported clock that starts on the Take, the Take
 * and the Out. A native clock (#1889) takes the same road with its own verb names: no Take or Out
 * moves it, and its length is always the design's reset time, which is what the RUNTIME returns to
 * (`resetMatchClock`), so a reboot after a Reset recovers the number on air.
 *
 * THE OFF-AIR TAKE counts the field (#1884), which becomes the new Reset length. A re-Take on air
 * counts the current take's length. BEFORE the play, as a start is: the graphic keeps that origin for its
 * entrance (importedDesign/svg.ts, its start), so the count is the server's from its first frame.
 *
 * THE OUT holds it, marked off air, running or not, as the old countdown's exit stopped it: the wire
 * cannot see on air from off air. An off-air field resend is a length too, even when that same
 * value was a correction on air; no input gesture or protocol flag is needed.
 */
function slottedRowEffect(
  row: Pick<ControlEventRow, 'msg' | 'created_at'>,
  clock: ClockSpec,
  from: string,
  at: number,
): ClockEffect | null {
  const msg = row.msg;
  if (msg.t !== 'update' && msg.t !== 'play' && msg.t !== 'stop' && msg.t !== 'event') return null;
  // A FIXED INSTANT (phase-10 T7): the graphic's own stamped start is the clock on every Take and
  // Update, so a cue holding an older or a plain value never moves it; Out and the verbs leave it.
  if (clock.fixedInstant) return (msg.t === 'update' || msg.t === 'play') && from !== clock.seed ? { value: clock.seed, when: 'after' } : null;
  const read = durationOf(from);
  const time = (read ? read.time : plainClockValue(from)) || clock.resetTo;
  const length = !clock.events ? clock.resetTo : read?.length ?? (clock.startsOnTake ? time : clock.resetTo);
  const sent = read?.sent ?? time;
  const offAir = read?.slot === OFF_AIR;
  if (msg.t === 'play') {
    if (!clock.startsOnTake) return null;
    // An off-air Take counts the operator's field (#1884), including a resend of a correction
    // made on air. The wire cannot distinguish retyping the same value from resending it, and
    // need not: both mean the next Take starts from the value the operator sees. Reset and a
    // re-Take while on air still use this take's length.
    const taken = offAir ? sent : read ? length : time;
    return { value: durationValue(taken, at, taken, sent), when: 'before' };
  }
  if (msg.t === 'stop') {
    if (!clock.startsOnTake || offAir) return null;
    return { value: durationValue(clockValueAt(from, true, at), OFF_AIR, length, sent), when: 'after' };
  }
  // A time typed while it runs counts from the update row's server time, on every output and in
  // every replay. AFTER the row, which has already handed the graphic the time to count from.
  // A clock that had already ended by itself has stopped: the time is the next period's, and it waits
  // for Start (#4175). A time typed at or past a clock's stop, or 0:00 in a countdown (#4743), ends it there and
  // then. The graphic gets its Stop too, as it may not have painted its zero yet.
  const events = clock.events ?? NATIVE_CLOCK_EVENTS;
  if (msg.t === 'update') {
    if (!read || !isCorrected(read.slot)) return null;
    const over = endsItself(clock) && at >= ranOutAt(read.slot);
    const ends = !over && standsAtEnd(time, clock);
    if (over || ends) return { value: durationValue(time, null, length, sent), when: 'after', press: events.stop, ...(ends ? { ends } : {}) };
    return { value: durationValue(time, at, length, sent), when: 'after', ...(endsItself(clock) ? { press: events.start } : {}) };
  }
  // Interval or Full time holds a running clock exactly as Stop does, and moves no other (#4114).
  const holds = clock.holds?.includes(msg.event) && clockOriginOf(from) !== null;
  // The second it stands in is kept through the stop and runs on at the start (#4112).
  const part = clockPartAt(from, clock, at);
  // A time the event itself carries changes nothing: the graphic takes it, then resets over it.
  const resets = clock.resets?.includes(msg.event);
  switch (holds ? events.stop : resets ? events.reset : msg.event) {
    case events.start:
      return { value: durationValue(clockValueAt(from, clock.countsDown, at, clock.stopsAt), at - part, length, sent), when: 'before' };
    case events.stop:
      return {
        value: durationValue(clockValueAt(from, clock.countsDown, at, clock.stopsAt), offAir ? OFF_AIR : part ? `p${part}` : '', length, sent),
        when: 'after',
        ...(holds ? { press: events.stop } : {}),
      };
    case events.reset:
      return { value: durationValue(length, offAir ? OFF_AIR : '', length, sent), when: 'after' };
    default:
      return null;
  }
}

// ═══ THE SPEAKING CLOCKS ON THE WIRE (docs/CLOUD_PLAYOUT.md §3, types/speakingTimer.ts) ═══
//
// A debate board runs TWO clocks and exactly one of them at a time, so everything above applies
// twice — and the hard part is not the arithmetic, it is "which one is running". That is the
// floor group's pointer, which is MACHINE state, and the wire must not learn to read machine
// graphs to find it.
//
// IT DOES NOT HAVE TO. **The stamp IS the pointer.** The invariant this half keeps is a property
// of the wire's own values, not of any state graph:
//
//     at most one of the two clock fields carries an origin stamp, and that one is running.
//
// From there every verb is arithmetic over a PAIR: `switch` banks the stamped clock as a held
// time and stamps the other one; with neither stamped it stamps the first, because somebody has
// to open. `penalty` docks whichever clock is stamped. `reset` returns both to the allowance,
// held. Going off air banks the stamped one. No edge is read, and no state id is named but where a
// snap names one: the alternation lives in the two values themselves.
//
// It agrees with the machine because both describe the same two-sided board — the floor group's
// `armed | speakerA | speakerB` under `switch` is the same three-way alternation as
// `neither | a | b` under a moving stamp — and because the DESIGN'S OWN ENGINE
// (`scoreboards/debateFloor.ts`) already decides it that way: `debateStart(side)` holds whoever
// was running and picks the other up from its own number. If that engine ever stops alternating,
// this stops being right, which is why the two are pinned by one spec rather than by a comment.
//
// THE STAMP DOES NOT COME OFF AT ZERO. A speaker who runs out keeps the floor — the engine keeps
// `debateActive` set with the timer stopped — so dropping the stamp there would hand the next
// `switch` to the wrong side. `speakingSecondsAt` floors at zero instead, and a stamped "00:00"
// reads 00:00 however long it is left there.
//
// A RESEND IS WHAT THE CUE LAST SENT, as on a match clock (#1889, #2161). A cue keeps its plain
// allowance for both clocks, so once a clock's time has moved on, its time cannot tell a resend from
// a retype. From the first update a speaking clock's value carries what the cue sent, in the slots
// the match clock's does (`speakingClockAfterUpdate`), and every verb below keeps them. Its length
// slot is unread: Reset returns to the allowance field. A value written without them (a report from
// before this, or a clock no update has reached) still reads, and its first resend can still move it.
//
// AN OUT ENDS THE DEBATE, unlike a match clock's: the board comes back up on what the cue sends, as it
// always has, because both clocks are marked off air as an imported duration's is and the Take's
// resend is then a new time. A Take ON air is only a resend: neither clock moves, and the board keeps
// the floor with whoever the stamp names through its entrance (scoreboards/debateFloor.ts).

/**
 * A published debate board's two clocks, read off its own markup.
 *
 * Unlike the match clock there is no pre-existing class contract to read (`.<prefix>-clock` is
 * the SINGLE clock's name, and a board answering to it would be mistaken for one), so the design
 * DECLARES its clocks with one attribute vocabulary: `data-speaking="a" | "b" | "allowance" |
 * "penalty"`. One word to grep for, one reader, and nothing about the type registry or the
 * machine reaches in here.
 */
export interface SpeakingClockPair {
  /** The field ids the two clocks ride under. `a` is whoever opens when nobody has the floor. */
  fieldA: string;
  fieldB: string;
  /** Each clock's value before the wire has said anything — the element's own initial text. */
  seedA: string;
  seedB: string;
  /** The field holding the per-speaker allowance both clocks reset TO, and its initial text.
   *  The field wins wherever the wire carries one: the chair can retype the allowance. */
  allowanceField: string | null;
  allowanceSeed: string;
  /** The field holding one penalty's size in whole seconds, and its initial text. */
  penaltyField: string | null;
  penaltySeed: string;
}

/** What a board with no readable allowance falls back to — the engine's own default. */
const SPEAKING_ALLOWANCE_FALLBACK = 300;
/** …and its default penalty, for the same reason. */
const SPEAKING_PENALTY_FALLBACK = 10;

/**
 * Read the two speaking clocks out of a published graphic's html, or null for the graphics that
 * have none — which is nearly all of them. DOMParser rather than a regex, for the reason the
 * match clock's reader gives: attribute order is not something a generated template promises,
 * and a clock silently missed here is a clock that quietly stops recovering.
 *
 * A board declaring only one side is refused whole: half a pair cannot alternate, and guessing
 * the other half would put a wrong number on air rather than none.
 */
export function speakingClocksFromHtml(html: string): SpeakingClockPair | null {
  if (!html || html.indexOf('data-speaking') === -1) return null;
  let doc: Document;
  try {
    doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  } catch {
    return null;
  }
  const byRole = new Map<string, HTMLElement>();
  for (const node of doc.body.querySelectorAll<HTMLElement>('[data-speaking]')) {
    const role = node.getAttribute('data-speaking') ?? '';
    if (role && !byRole.has(role)) byRole.set(role, node);
  }
  const a = byRole.get('a');
  const b = byRole.get('b');
  if (!a?.id || !b?.id) return null;             // a readout with no field id is not on the wire
  const text = (el: HTMLElement | undefined): string => (el?.textContent ?? '').trim();
  const allowance = byRole.get('allowance');
  const penalty = byRole.get('penalty');
  return {
    fieldA: a.id,
    fieldB: b.id,
    seedA: text(a),
    seedB: text(b),
    allowanceField: allowance?.id || null,
    allowanceSeed: text(allowance),
    penaltyField: penalty?.id || null,
    penaltySeed: text(penalty),
  };
}

/** "05:00" — both halves padded, which is what a debate board paints and what the engine's own
 *  `debateFormat` writes. (The match clock's `formatClock` leaves the minutes unpadded, because
 *  broadcast reads a match time as "7:05"; a speaking clock reads "07:05".) */
export function formatSpeakingClock(total: number): string {
  const safe = total < 0 ? 0 : total;
  const pad = (n: number): string => (n < 10 ? `0${n}` : String(n));
  return `${pad(Math.floor(safe / 60))}:${pad(safe % 60)}`;
}

/** How many seconds a speaking clock has left at `now`: its plain value, less the time since its
 *  origin. A speaking clock only ever counts DOWN, and never past zero. */
export function speakingSecondsAt(raw: string | undefined | null, now: number): number {
  const base = clockSeconds(raw);
  const origin = clockOriginOf(raw);
  if (origin === null) return base;
  return Math.max(0, base - Math.max(0, Math.floor((now - origin) / 1000)));
}

/** What a speaking clock READS at `now` — a plain time, whether or not it was stamped. */
export function speakingClockAt(raw: string | undefined | null, now: number): string {
  return formatSpeakingClock(speakingSecondsAt(raw, now));
}

/** What the debate engine reads as a time (`debateIsTime`, whitespace ignored). Anything else is a
 *  half-finished edit, which the board leaves on screen as it came, so it carries nothing the board
 *  would show. */
const isSpeakingTime = (raw: string): boolean => /^\d+(:\d+)?$/.test(plainClockValue(raw).replace(/\s+/g, ''));

/**
 * What a speaking clock's held value becomes when an `update` row writes it: `clockValueAfterUpdate`,
 * and a plain time starts carrying what the cue sent. A running time the cue corrects comes back marked
 * for the row's own instant (`speakingClockRowEffect`), as a match clock's does.
 */
export function speakingClockAfterUpdate(held: string | undefined, incoming: string): string {
  if (!isSpeakingTime(incoming)) return incoming;
  const value = clockValueAfterUpdate(held, incoming);
  if (durationOf(value) || clockOriginOf(value) !== null) return value;
  const time = plainClockValue(value);
  return durationValue(time, null, time, time);
}

/** One speaking clock's next value, keeping what the value it moves from says the cue last sent. */
function speakingValue(from: string, time: string, origin: number | null): string {
  const read = durationOf(from);
  if (read) return durationValue(time, origin ?? (read.slot === OFF_AIR ? OFF_AIR : null), read.length, read.sent);
  return origin === null ? time : `${time}@${origin}`;
}

/** A graphic's fields that hold a running clock: its match clock, both speaking clocks and every
 *  declared one. */
export function clockFieldsOf(clock: ClockSpec | null | undefined, pair: SpeakingClockPair | null | undefined, declared: readonly ClockSpec[] = []): string[] {
  return [clock?.field, pair?.fieldA, pair?.fieldB, ...declared.map((c) => c.field)].filter((field): field is string => !!field);
}

export { countdownField } from './countdownField.ts';

/** The field of a countdown's start time or deadline, or null. Empty is a value there: the length counts. */
export const countdownTargetField = (js: string): string | null => /function clockFieldSignature\(\) \{\s*return clockFieldText\('\w+'\) \+ '\|' \+ clockFieldText\('(\w+)'\)/.exec(js)?.[1] ?? null;

/** Whether what stands in a box that sets a clock is no time and no number at all: empty, or a lone
 *  "-" or ":" on the way to one. Every control page keeps the old value under such a box. */
export const noClockValue = (typed: string): boolean => !/\d/.test(typed);

/** The field a clock of another city takes its UTC offset from, or null. Emptied, the clock would show
 *  UTC under that city's name. */
export const zoneField = (js: string): string | null => (js.includes('function paintZoneClock()') ? (/var src = document\.getElementById\('(\w+)'\)/.exec(js.slice(js.indexOf('function paintZoneClock()')))?.[1] ?? null) : null);

/** A renderer's report as the cue holds it: a clock's report is its wire value (its origin, length
 *  and what the cue last sent), the cue the plain time it was typed with. What a page opened on air
 *  judges its unsent changes against. */
export function reportAsCueHolds(html: string, data: Record<string, string>): Record<string, string> {
  const plain = { ...data };
  for (const field of clockFieldsOf(clockSpecFromHtml(html), speakingClocksFromHtml(html), declaredClocksFromHtml(html))) {
    if (data[field] !== undefined) plain[field] = plainClockValue(data[field]);
  }
  return plain;
}

/** Which side holds the floor, according to the wire alone: the stamped one. `a` settles a tie
 *  the invariant forbids, so the answer never depends on which field was read first. */
export function runningSpeakingSide(
  clocks: SpeakingClockPair,
  held: Record<string, string> | undefined,
): 'a' | 'b' | null {
  if (clockOriginOf(held?.[clocks.fieldA]) !== null) return 'a';
  if (clockOriginOf(held?.[clocks.fieldB]) !== null) return 'b';
  return null;
}

/** What one log row does to the two clocks: the field values it settles, and whether they must be
 *  written before or after the row itself. The two `when`s mean what the match clock's mean. */
export interface SpeakingClockEffect {
  values: Record<string, string>;
  when: 'before' | 'after';
}

/**
 * THE ONE PLACE A LOG ROW IS READ AS A MOVE OF A DEBATE'S TWO CLOCKS. Pure for the reason the
 * match clock's is: the renderer that uses it only runs against a live backend, so a decision
 * left inside its boot closure could be driven by no offline spec at all.
 *
 * `held` is the graphic's whole merged value set, because three of its fields matter here — the
 * two clocks, the allowance and the penalty size — and every one of them can be retyped
 * mid-debate. Each falls back to the design's own seed only until the wire has said something.
 *
 * Returns null for every row that does not move a clock, which is nearly all of them.
 */
export function speakingClockRowEffect(
  row: Pick<ControlEventRow, 'msg' | 'created_at'>,
  clocks: SpeakingClockPair,
  held: Record<string, string> | undefined,
  now: number,
): SpeakingClockEffect | null {
  const at = rowInstant(row.created_at, now);
  const fieldOf = (side: 'a' | 'b'): string => (side === 'a' ? clocks.fieldA : clocks.fieldB);
  const valueOf = (side: 'a' | 'b'): string =>
    held?.[fieldOf(side)] ?? (side === 'a' ? clocks.seedA : clocks.seedB);
  const running = runningSpeakingSide(clocks, held);

  const carrying = (next: (read: Duration, raw: string) => string | null, when: 'before' | 'after'): SpeakingClockEffect | null => {
    const values: Record<string, string> = {};
    for (const field of [clocks.fieldA, clocks.fieldB]) {
      const raw = held?.[field];
      const read = durationOf(raw);
      const value = read && next(read, raw!);
      if (value) values[field] = value;
    }
    return Object.keys(values).length > 0 ? { values, when } : null;
  };
  // Off air nobody holds the floor: the engine's `holdClocks` freezes the running clock where it
  // stands, so the wire banks the same number. Without this a board taken down mid-speech keeps
  // its stamp, and a renderer booting an hour later paints a clock that "ran" while off air.
  if (row.msg.t === 'stop') {
    // Both are marked off air, so the next Take's resend is the time they come up on.
    const marked = carrying((r, raw) => (r.slot === OFF_AIR ? null : durationValue(speakingClockAt(raw, at), OFF_AIR, r.length, r.sent)), 'after');
    if (!running || durationOf(valueOf(running))) return marked;
    return { values: { ...marked?.values, [fieldOf(running)]: speakingClockAt(valueOf(running), at) }, when: 'after' };
  }
  // A time typed while it runs counts from the update row's own instant, which on the fast road is this
  // renderer's arrival, as a native match clock's correction is. AFTER the row, which has already
  // handed the board the time to count from.
  if (row.msg.t === 'update') return carrying((r) => (isCorrected(r.slot) ? durationValue(r.time, at, r.length, r.sent) : null), 'after');
  // The entrance ends the off-air mark. BEFORE it, so the board comes up on the value it keeps.
  if (row.msg.t === 'play') return carrying((r) => (r.slot === OFF_AIR ? durationValue(r.time, null, r.length, r.sent) : null), 'before');
  if (row.msg.t === 'snap') {
    // THE ONE ROW THAT NAMES THE FLOOR: a snap is told where to go rather than what happened, so the
    // stamp follows it, or the next Switch would start a different speaker on air than on the wire.
    // Null is every group at its initial state. A snap not naming the floor leaves it where it is.
    // Any snap brings a board that was down back up, as it does in the engine, so its marks end here.
    const values = carrying((r) => (r.slot === OFF_AIR ? durationValue(r.time, null, r.length, r.sent) : null), 'after')?.values ?? {};
    const floor = row.msg.snap === null ? 'armed' : row.msg.snap?.floor;
    if (floor === 'armed' || floor === 'speakerA' || floor === 'speakerB') {
      const side = floor === 'armed' ? null : floor === 'speakerA' ? 'a' : 'b';
      if (running && running !== side) values[fieldOf(running)] = speakingValue(valueOf(running), speakingClockAt(valueOf(running), at), null);
      if (side && running !== side) values[fieldOf(side)] = speakingValue(valueOf(side), speakingClockAt(valueOf(side), at), at);
    }
    return Object.keys(values).length > 0 ? { values, when: 'after' } : null;
  }
  if (row.msg.t !== 'event') return null;

  switch (row.msg.event) {
    case 'switch': {
      // The outgoing clock stops exactly where it was; the incoming one picks up from its OWN
      // number — the whole point of two clocks is that an interrupted speaker keeps the time.
      // BEFORE the event, so the stamp is in the document by the time the machine's
      // `runSpeakerA`/`runSpeakerB` reads the element, exactly as a match clock's start is.
      // Off air it starts nothing, as the engine starts nothing: a Switch that was still on its way
      // when the Out went by must not leave a clock running into the next Take.
      if (durationOf(valueOf('a'))?.slot === OFF_AIR || durationOf(valueOf('b'))?.slot === OFF_AIR) return null;
      const next: 'a' | 'b' = running === 'a' ? 'b' : 'a';
      const values: Record<string, string> = {};
      if (running) values[fieldOf(running)] = speakingValue(valueOf(running), speakingClockAt(valueOf(running), at), null);
      values[fieldOf(next)] = speakingValue(valueOf(next), speakingClockAt(valueOf(next), at), at);
      return { values, when: 'before' };
    }
    case 'penalty': {
      // A penalty is a deduction, not a stoppage: the docked clock keeps running, just shorter,
      // so it is re-stamped at the same instant. With nobody speaking there is nothing to dock,
      // which is what the engine's `applyPenalty` also does. AFTER the event, but the machine's
      // call runs a frame later still, so this stamp usually lands first: the engine sees the
      // running side already stamped at the event's instant and does not dock it again (#2914).
      if (!running) return null;
      const cost = Number.parseInt(held?.[clocks.penaltyField ?? ''] ?? clocks.penaltySeed, 10)
        || SPEAKING_PENALTY_FALLBACK;
      const left = Math.max(0, speakingSecondsAt(valueOf(running), at) - cost);
      return { values: { [fieldOf(running)]: speakingValue(valueOf(running), formatSpeakingClock(left), at) }, when: 'after' };
    }
    case 'reset': {
      // Both back to the allowance, neither running — and the allowance is the one the chair has
      // on screen, not the design's seed, because the figure the audience reads is the figure
      // Reset promised them.
      const full = clockSeconds(held?.[clocks.allowanceField ?? ''] ?? clocks.allowanceSeed)
        || SPEAKING_ALLOWANCE_FALLBACK;
      const value = formatSpeakingClock(full);
      return { values: { [clocks.fieldA]: speakingValue(valueOf('a'), value, null), [clocks.fieldB]: speakingValue(valueOf('b'), value, null) }, when: 'after' };
    }
    default:
      return null;
  }
}

/**
 * Does a graphic's machine EVENT need the database's own instant to be right on air?
 *
 * Only a graphic that runs a clock does. The renderer anchors a match clock's origin and a
 * debate board's speaking clocks to the event row's `created_at`, which is the one instant every
 * renderer of a production shares, and the fast road (control/commandRoads.ts) carries no server
 * time. Every other graphic ignores the instant, so its events can ride the fast road like a Take
 * does - which is what makes a quiz's Select, Lock and Reveal paint as quickly as an Update.
 *
 * DELIBERATELY A LOOSE TEST. It is a substring search rather than the two parsers above, so that
 * anything that merely LOOKS like a clock (a `-clock` class, a `data-speaking` attribute, a script
 * reading `noacgEventAt`) stays on the slow road. Missing a clock here would put a laptop's clock
 * skew on air; flagging a graphic that has none costs it only the old half-second.
 */
export function eventsNeedServerTime(template: { html: string; js: string }): boolean {
  return /-clock|data-speaking|data-(start|stop|reset)-on/.test(template.html) || /noacgEventAt/.test(template.js);
}

/** The graphics of a PUBLISHED payload whose events may ride the fast road, by wire name - the
 *  one derivation both sending surfaces use, so the dashboard and the hosted page can never
 *  disagree about which graphic needs the server's instant. */
export function fastEventGraphics(graphics: { key: string; html: string; js: string }[]): Set<string> {
  return new Set(graphics.filter((g) => !eventsNeedServerTime(g)).map((g) => g.key));
}

/**
 * WHICH TAKES AND UPDATES NEED THE ROW'S SERVER TIME (#1886).
 *
 * An event of a graphic with a clock already rides the slow road (`eventsNeedServerTime`). Two
 * more rows are stamped by their own instant, on an imported clock only (`importedRowEffect`):
 * a DURATION'S TAKE, which starts the count, and an UPDATE THAT CORRECTS A RUNNING CLOCK, which
 * restarts it from the time typed. On the fast road neither carries `created_at`, so each output
 * would stamp it with its own arrival and the outputs would count apart. These two take the slow
 * road; every other Take and Update stays fast (owner, 2026-11: about +0.5 s on these presses only).
 *
 * `held` is the clock field's value as the SENDER last knew it on the wire. Read apart (an imported
 * clock's value with its slots), the rule is exact: the correction `clockValueAfterUpdate` marks.
 * A sender that knows only a plain time (the hosted page's record of what it sent, or the design's
 * own starting time when it has seen nothing yet) cannot tell running from held, so a time that
 * differs from it counts as a correction: a held clock's edit then waits the half second too, and a
 * resend of the same time never does.
 *
 * A NATIVE CLOCK'S CORRECTION STAYS FAST, but for one within ten seconds of where the clock ends by
 * itself: there the instant decides whether the time typed runs on or waits for Start (#4175), and two
 * outputs must not decide it apart. So does a time typed at or past a clock's stop, or 0:00 in a countdown, whose instant is
 * the one the clocks beside it stop at (#4737), and a Take of another cue near the end of a clock that starts
 * over with each (#4872). Ten seconds covers the sender's own clock being a little off.
 *
 * AN OUT STAYS FAST, a known and safe limit: it banks a running duration off air at each output's
 * arrival, so two outputs can bank it up to a second apart, but nothing shows that time on air (the
 * next Take counts the length again). The slow road applies on protocol 2 productions too, whose
 * outputs never use the fast road: the sender cannot tell, so it takes the safe road there as well.
 */
export function needsServerInstant(clock: ClockSpec | undefined, msg: ControlEventRow['msg'], held: string | undefined, now = Date.now()): boolean {
  if (!clock || clock.fixedInstant) return false;
  if (!clock.events) {
    if (msg.t !== 'update' || !endsItself(clock) || msg.data?.[clock.field] === undefined) return false;
    const end = anotherRun(held, runOf(clock, msg)) ? endOf(clock, held) : null;
    if (end !== null && Math.abs(now - end) <= NEAR_ZERO_MS) return true;
    const slot = durationOf(clockValueAfterUpdate(held, msg.data[clock.field], clock.stopsAt))?.slot;
    return isCorrected(slot) && (standsAtEnd(msg.data[clock.field], clock) || Math.abs(now - ranOutAt(slot!)) <= NEAR_ZERO_MS);
  }
  if (msg.t === 'play') return !!clock.startsOnTake;
  if (msg.t !== 'update') return false;
  const incoming = msg.data?.[clock.field];
  if (incoming === undefined) return false;
  if (durationOf(held)) return isCorrected(durationOf(clockValueAfterUpdate(held, incoming))?.slot);
  return plainClockValue(incoming) !== plainClockValue(held ?? clock.seed);
}
