// THE MATCH CLOCK'S TIME ORIGIN, as vanilla JS for the GENERATED operator pages.
//
// `matchClockWire.ts` is the same arithmetic as a TypeScript module, and it is what the app and
// the hosted `/output` renderer import. The two generated operator surfaces — the standalone
// `controlpanel.html` and the exported production `controller.html` — cannot import anything:
// they ship as one self-contained file inside a zip. So the arithmetic exists twice, on purpose,
// and this module is the single copy of the SECOND one, shared by both pages rather than
// hand-written into each.
//
// THE WIRE FORMAT IS THE CONTRACT between the two implementations: a clock value is either a
// held time ("45:00") or a running one carrying the instant it was true ("45:00@1755600000000").
// Change one side and change the other, or an exported package and a hosted renderer will
// disagree about what a clock reads — which is a thing that shows on air and nowhere else.
//
// Emitted into a page's <script> as-is, so: no backticks and no `${`, both of which would end
// the template literal that carries it.

/**
 * The pure clock functions every generated operator page needs: read a value's plain half, read
 * its origin stamp, parse, format, and derive what it reads at a given instant; then the wire's
 * decision itself, `clockAfterUpdate`, `clockRowStep` and `clockHeldBefore` (`clockValueAfterUpdate`,
 * `clockRowEffect` and `clockHeldBeforeRow`), pinned equal to the TS by scripts/clock-page-wire.test.mjs. Where a page keeps
 * the clock's held value, and when it sends, is each page's own.
 */
export const MATCH_CLOCK_PAGE_JS = `// ---- Match clock: the time origin (control/matchClockPageJs.ts) ----
// A clock is the one value that keeps moving with nobody commanding it, so a log of what was
// SENT cannot rebuild it: a graphic reloaded 67 minutes into a match came back at whatever the
// last Take carried and re-ran from there — on air, at the moment something has already gone
// wrong. So a clock value carries the instant it was true ("45:00@1755600000000"), the runtime
// paints value +/- elapsed (templates/shared/matchClock.ts), and the operator page stamps it.
// A plain value with no "@" is a HELD time, which is what a typed correction sends.

// clockPlain(): the value a person reads, without the origin stamp.
function clockPlain(raw) {
  var t = String(raw == null ? '' : raw).trim();
  var at = t.indexOf('@');
  return at === -1 ? t : t.slice(0, at).trim();
}

// noClockValue(): what stands in a box that sets a clock is no time and no number (matchClockWire.ts).
function noClockValue(typed) { return !/\\d/.test(typed); }
// Whether the operator stands in a box they have emptied: nothing may be written into it then.
function emptiedByHand(input) { return document.activeElement === input && noClockValue(input.value); }

// Another window in front is not leaving a box, though a browser reports it as a change and a blur.
function onlyWindowLeft(input) { return document.activeElement === input && !document.hasFocus(); }

// clockOrigin(): the stamp in epoch ms, or null for a held value. A stamp that is not a number
// reads as absent — a broken stamp must degrade to a held clock showing the right time, never
// to a clock counting from 1970.
function clockOrigin(raw) {
  var t = String(raw == null ? '' : raw);
  var at = t.indexOf('@');
  if (at === -1) return null;
  var stamp = parseInt(t.slice(at + 1), 10);
  return isFinite(stamp) && stamp > 0 ? stamp : null;
}

// clockPartAt(): the ms already run of the second the clock shows at "at", from a running value's
// origin or what a held one keeps in its place ("1:05@p700/0:00/0:00"), so a stop
// loses no time (#4112). None once the clock has ended by itself.
function clockPartAt(raw, down, at, stopsAt) {
  var origin = clockOrigin(raw);
  if (origin === null) {
    var part = /@p(\\d{1,3})(\\/|$)/.exec(String(raw == null ? '' : raw));
    return part ? parseInt(part[1], 10) : 0;
  }
  var ran = Math.max(0, at - origin);
  return ran >= clockRunsFor(clockSeconds(raw), down, stopsAt) * 1000 ? 0 : ran % 1000;
}

// clockSeconds(): "45:00" -> 2700 - "90" -> 90. The runtime's own parser, kept identical.
function clockSeconds(raw) {
  var parts = clockPlain(raw).split(':');
  var mins = parseInt(parts[0], 10) || 0;
  if (parts.length < 2) return Math.max(0, mins);      // a bare number is seconds
  return Math.max(0, mins * 60 + (parseInt(parts[1], 10) || 0));
}

// clockFormat(): 2700 -> "45:00". Minutes are never zero-padded (broadcast reads "7:05");
// seconds always are.
function clockFormat(total) {
  if (total < 0) total = 0;
  var s = total % 60;
  return Math.floor(total / 60) + ':' + (s < 10 ? '0' + s : s);
}

// clockRunsFor(): how many seconds a clock standing at "seconds" runs before it ends by itself: a
// countdown at 0:00, one that counts up at its data-stop-at (#4737), any other never.
function clockRunsFor(seconds, down, stopsAt) {
  return down ? seconds : stopsAt === undefined ? Infinity : Math.max(0, stopsAt - seconds);
}
function clockEndsItself(clock) { return clock.countsDown || clock.stopsAt !== undefined; }
// clockStandsAtEnd(): does a clock given this time have nothing left to run (matchClockWire.ts standsAtEnd)?
function clockStandsAtEnd(time, clock) {
  return !(clock.events && clock.countsDown) && !noClockValue(time) && clockRunsFor(clockSeconds(time), clock.countsDown, clock.stopsAt) === 0;
}

// clockValueAt(): what a clock value reads at that instant — a held value as it stands, a
// stamped one plus (or minus) the seconds since its origin, no further than where it ends.
function clockValueAt(raw, down, now, stopsAt) {
  var origin = clockOrigin(raw);
  var base = clockSeconds(raw);
  if (origin === null) return clockFormat(base);
  var elapsed = Math.floor((now - origin) / 1000);
  if (elapsed < 0) elapsed = 0;                        // a clock stamped in the future holds
  var ran = Math.min(elapsed, clockRunsFor(base, down, stopsAt));
  return clockFormat(down ? base - ran : base + ran);
}

// ---- The wire's clock DECISION (control/matchClockWire.ts clockValueAfterUpdate, clockRowEffect) ----
// What an Update writes to the clock field, and what one row does to the clock and WHEN relative
// to the row: the same decision the hosted renderer makes, so an operator switching between the
// hosted dashboard and an exported page gets the same clock (#1887). An imported clock's value
// carries its length and what the cue last SENT after its origin ("0:18@/0:30/0:25": held at 0:18,
// length 0:30, last sent 0:25; the origin slot is a number when it runs, "out" when an Out held
// it, "0z..." for a time corrected while it runs until its row stamps it). Pinned equal to the TS by
// scripts/clock-page-wire.test.mjs. The stamp here is the press's own instant: this page is the
// only sender its graphics have.

// clockSlots(): an imported clock's value read apart, or null for a plain or native value.
function clockSlots(raw) {
  var t = String(raw == null ? '' : raw).trim();
  var at = t.indexOf('@');
  if (at === -1) return null;
  var parts = t.slice(at + 1).split('/');
  if (parts.length < 2 || parts.length > 3) return null;
  // A Take of a clock that starts over with another cue (newRun, #4861) leaves its cue beside what it
  // sent: run, which is no part of a time and which every later value carries on.
  var sent = (parts.length > 2 ? parts[2] : parts[1]).split('~');
  return { time: t.slice(0, at).trim(), slot: parts[0], length: parts[1], sent: sent[0], run: sent[1] };
}

function clockSlotValue(time, origin, length, sent, run) {
  return time + '@' + (origin == null ? '' : origin) + '/' + length + '/' + sent + (run ? '~' + run : '');
}

// clockAfterUpdate(): the clock field's value after an Update carrying "incoming". A resend never
// erases an origin; a correction while it runs is marked "0z<when it would have ended>" for its row.
function clockAfterUpdate(held, incoming, stopsAt) {
  if (clockOrigin(incoming) !== null) return incoming;
  if (clockSlots(incoming)) return incoming;
  var read = clockSlots(held);
  if (read) {
    var time = clockPlain(incoming);
    if (read.slot === 'out') return clockSlotValue(time, 'out', time, time);
    if (time === read.sent) return held;
    if (time === read.time && clockOrigin(held) === null) return clockSlotValue(read.time, read.slot, read.length, time, read.run);
    return clockSlotValue(time, clockOrigin(held) === null ? '' : '0z' + (clockOrigin(held) + clockRunsFor(clockSeconds(held), stopsAt === undefined, stopsAt) * 1000), read.length, time, read.run);
  }
  if (held == null || clockOrigin(held) === null) return incoming;
  return clockPlain(held) === clockPlain(incoming) ? held : incoming;
}

// clockRowStep(): what one row does to the clock, { value, when } or null, with { press } for a Stop or Start the graphic also gets. "held" is the clock
// field's value on the wire (the design's seed when nothing was sent), "at" the row's instant.
function clockRowStep(clock, msg, held, at) {
  var from = held == null ? clock.seed : held;
  if (!clock.on) return clockSlottedStep(clock, msg, from, at);
  // A declared clock (#769): the native decision, with its own events read as the native verbs. No
  // press: a verb here may be another clock's too.
  if (msg.t !== 'event') {
    var moved = clockSlottedStep(clock, msg, from, at);
    return moved && { value: moved.value, when: moved.when };
  }
  var verb = function (event, value) { return clockSlottedStep(clock, { t: 'event', event: event }, value, at); };
  var starts = clock.on.start.indexOf(msg.event) !== -1;
  if (clock.on.reset.indexOf(msg.event) !== -1) {
    var reset = verb(CLOCK_NATIVE_EVENTS.reset, from);
    return reset && starts ? verb(CLOCK_NATIVE_EVENTS.start, reset.value) : reset;
  }
  if (starts) return verb(CLOCK_NATIVE_EVENTS.start, from);
  return clock.on.stop.indexOf(msg.event) !== -1 ? verb(CLOCK_NATIVE_EVENTS.stop, from) : null;
}

// clockTyped(): the clock after a page sends the time in its box or cue. That is the clock's own time
// once a press has moved it, so the same time moves nothing, as the graphic reads it
// (matchClockUpdate), and any other is a correction, the time once last sent included (#4406).
function clockTyped(held, incoming, stopsAt) {
  var read = clockSlots(held);
  if (!read || clockSlots(incoming)) return clockAfterUpdate(held, incoming, stopsAt);
  if (clockPlain(incoming) === read.time) return held;
  return clockAfterUpdate(clockSlotValue(read.time, read.slot, read.length, '', read.run), incoming, stopsAt);
}

// clockTakenBy(): the clock after a Take of the cue "run", for one that starts over with another cue
// (newRun, matchClockWire.ts clockValueAfterRow). folded is what the time alone makes of it (clockTyped).
// Another cue than the one the clock belongs to has its own time: held at once when the clock stands, and
// marked as a time typed after the end when it ended by itself, which no row says (#5123). One that runs
// runs on, and is that cue's from now on. A value that names no cue, from an older log, moves as it did.
function clockTakenBy(clock, held, incoming, folded, run, at) {
  if (clockSlots(incoming) || clockOrigin(incoming) !== null) return folded;
  var read = clockSlots(held), time = clockPlain(incoming) || clock.resetTo;
  if (read && read.run && read.run !== run) {
    var end = clockEndOf(clock, held);
    if (clockOrigin(held) === null) return clockSlotValue(time, '', read.length, time, run);
    if (end !== null && at >= end) return clockSlotValue(time, '0z' + end, read.length, time, run);
  }
  var to = clockSlots(folded);
  if (to) return clockSlotValue(to.time, to.slot, to.length, to.sent, run);
  return clockOrigin(folded) === null ? clockSlotValue(time, '', time, time, run) : folded;
}
// When a running clock ends by itself, one started with nothing left at its start; null for one that is held or never does.
function clockEndOf(clock, held) {
  var origin = clockOrigin(held), left = clockRunsFor(clockSeconds(held), clock.countsDown, clock.stopsAt);
  return origin === null || left === Infinity ? null : origin + left * 1000;
}
// A cue id that can stand in a clock's value (matchClockWire.ts runOf), else none.
function clockRun(id) { return /^[\\w-]{1,64}$/.test(id) ? id : undefined; }
// clockOwnTime(): for a clock that starts over with another cue: the time of the cue "run", held, once the
// clock stands and belongs to another cue; else null. PREVIEW and a press off air work from it. A plain
// time would read as a resend there.
function clockOwnTime(clock, clocks, wireOf, time, run, at) {
  var held = wireOf(clock.field), read = clock.newRun && run ? clockSlots(held) : null;
  if (!read || !read.run || read.run === run) return null;
  var end = clockEndOf(clock, held);
  var match = clocks.filter(function (c) { return !c.on && clockEndsItself(c); })[0];
  var stands = clockOrigin(held) === null || (end !== null && at >= end) ||
    clocksAtZero(match, [clock], { t: 'event' }, wireOf, at)[clock.field] !== undefined;
  return stands ? clockSlotValue(time || clock.resetTo, '', clock.resetTo, time || clock.resetTo, run) : null;
}

// clocksInFields(): a graphic's clocks whose wire value a page keeps in the field itself: a native
// clock and every declared one. An imported clock is not one (clockFollower).
function clocksInFields(g) {
  return (g && g.clock && !g.clock.events ? [g.clock] : []).concat((g && g.moreClocks) || []);
}

// clocksAtZero(): the declared clocks that stopped because the match clock ran out by itself (#4535,
// matchClockWire.ts stoppedAtZero): each held where it stood at the zero, or {}. This page's own
// press is the instant every output gets, so it needs no margin around the zero. wireOf(field) is the
// value last sent. One the event itself carries is a new time, and stands.
function clocksAtZero(match, clocks, msg, wireOf, at) {
  var stopped = {};
  var zero = match ? clockZero(match, wireOf(match.field)) : null;
  if (zero === null || at < zero || (msg.t !== 'update' && msg.t !== 'event')) return stopped;
  clocks.forEach(function (clock) {
    var held = wireOf(clock.field);
    if (msg.t === 'event' && msg.payload && msg.payload[clock.field] !== undefined) return;
    if (!clockStopsWith(match, clock) || clockOrigin(held) === null || clockOrigin(held) >= zero) return;
    stopped[clock.field] = clockSlottedStep(clock, { t: 'event', event: CLOCK_NATIVE_EVENTS.stop }, held, zero).value;
  });
  return stopped;
}
function clockStopsWith(match, clock) { return !!(match && clock.on && clock.on.stop.indexOf(CLOCK_NATIVE_EVENTS.stop) !== -1); }
// clockFollows(): a clock only the match clock's Start starts and that stops with it, a hockey penalty
// (matchClockWire.ts followsMatch). match is any native match clock, one that never ends by itself too.
function clockFollows(match, clock) {
  return !!(match && !match.events && !clock.newRun && clock.on && clock.on.start.length > 0) &&
    clock.on.start.every(function (e) { return e === CLOCK_NATIVE_EVENTS.start; }) && clock.on.stop.indexOf(CLOCK_NATIVE_EVENTS.stop) !== -1;
}
// clockGiven(): a time just given to one: running from now while the match clock runs, else held (#5375,
// matchClockWire.ts givenValue). matchValue is the match clock's once the row has done its work.
function clockGiven(clock, value, match, matchValue, at) {
  var read = clockSlots(value), time = read ? read.time : clockPlain(value);
  if (clockOrigin(value) !== null || noClockValue(time)) return null;
  var origin = clockOrigin(matchValue);
  var runs = origin !== null && at < origin + clockRunsFor(clockSeconds(matchValue), match.countsDown, match.stopsAt) * 1000;
  return clockSlotValue(time, runs && clockRunsFor(clockSeconds(time), clock.countsDown, clock.stopsAt) > 0 ? at : '', clock.resetTo, time);
}
// When a running clock ends by itself, or null for one that is held or stands there already.
function clockZero(match, held) {
  var origin = clockOrigin(held), left = clockRunsFor(clockSeconds(held), match.countsDown, match.stopsAt);
  return origin === null || left === 0 || left === Infinity ? null : origin + left * 1000;
}

// clockRanOut(): when this clock ended by itself, or null while it runs, is held or never ends. Not a
// clock the match clock's own end held before it got there (clocksAtZero): that one stands where it was.
function clockRanOut(clock, clocks, wireOf, at) {
  var end = clockEndsItself(clock) ? clockZero(clock, wireOf(clock.field)) : null;
  if (end === null || at < end) return null;
  var match = clocks.filter(function (c) { return !c.on && clockEndsItself(c); })[0];
  var zero = match && clockStopsWith(match, clock) ? clockZero(match, wireOf(match.field)) : null;
  return zero !== null && zero < end && clockOrigin(wireOf(clock.field)) < zero ? null : end;
}

// clocksTypedAfterEnd(): an Update, with each time typed for a clock that has ended by itself marked as
// a correction. Without it the time last sent, typed again, reads as a resend and never goes on air
// (#4952). typed(field) says whether the operator wrote that clock's time after its end; only the page knows.
function clocksTypedAfterEnd(clocks, msg, wireOf, at, typed) {
  if (msg.t !== 'update' || !msg.data) return msg;
  var data = null;
  clocks.forEach(function (clock) {
    var value = msg.data[clock.field], held = wireOf(clock.field);
    if (value === undefined || value === held || !typed(clock.field)) return;
    var end = clockRanOut(clock, clocks, wireOf, at);
    if (end === null) return;
    var read = clockSlots(held), time = clockPlain(value);
    data = data || Object.assign({}, msg.data);
    data[clock.field] = clockSlotValue(time, '0z' + end, read ? read.length : clock.resetTo, time);
  });
  return data ? Object.assign({}, msg, { data: data }) : msg;
}

// clockVerbRows(): one row with what it does to those clocks: rows, the messages to send in order,
// row, the one of them that is msg, values, the clock fields it moved, and stopped, those the match
// clock's own end held first. valueOf(field) is where
// that clock stands: for a press, the time in the page's box or cue, sent or not. wireOf(field) is the
// value last sent, when that can differ. An Update's time is folded into it (clockTyped), so a correction runs on
// from this press and a resend moves nothing (#4406). A Stop or Start the native clock has sent with
// an event reaches the declared clocks too; one sent with a typed time is left out if it would
// (matchClockWire.ts pressBeside). run: the cue an Update is a Take of (clockTakenBy), else none.
function clockVerbRows(clocks, msg, valueOf, at, wireOf, run) {
  wireOf = wireOf || valueOf;
  var values = {}, before = {}, after = {}, press = null;
  var match = clocks.filter(function (c) { return !c.on && clockEndsItself(c); })[0];
  var matchHeld = match && valueOf(match.field);
  if (match && msg.payload && msg.payload[match.field] !== undefined) matchHeld = msg.payload[match.field];
  if (match && matchHeld == null) matchHeld = match.seed;
  var zero = match ? clockZero(match, wireOf(match.field)) : null;
  var stopped = clocksAtZero(match, clocks, msg, wireOf, at);
  // Where a verb finds each clock: a time typed and not sent yet, as always, else the time at the zero.
  var stands = {}, typed = {};
  for (var still in stopped) {
    values[still] = before[still] = stopped[still];
    if (valueOf(still) === wireOf(still)) stands[still] = stopped[still];
  }
  if (msg.t === 'update') {
    var data = Object.assign({}, msg.data);
    clocks.forEach(function (clock) {
      if (data[clock.field] === undefined) return;
      // A resend is one of the time the clock had before the zero held it.
      var folded = clockTyped(valueOf(clock.field), data[clock.field], clock.stopsAt);
      var atZero = stopped[clock.field];
      if (atZero !== undefined) folded = folded === valueOf(clock.field) ? atZero : clockTyped(atZero, data[clock.field], clock.stopsAt);
      if (run && clock.newRun) folded = clockTakenBy(clock, atZero !== undefined ? atZero : valueOf(clock.field), data[clock.field], folded, run, at);
      stands[clock.field] = folded;
      var prior = atZero !== undefined ? atZero : valueOf(clock.field);
      typed[clock.field] = folded !== (prior == null ? clock.seed : prior);
      if (folded !== data[clock.field]) data[clock.field] = values[clock.field] = folded;
    });
    for (var moved in values) { msg = Object.assign({}, msg, { data: data }); break; }
  }
  var heard = function (event) {
    return clocks.some(function (c) { return c.on && c.on.start.concat(c.on.stop, c.on.reset).indexOf(event) !== -1; });
  };
  var step = function (clock, row) {
    var held = stands[clock.field] !== undefined ? stands[clock.field] : valueOf(clock.field);
    var linked = clockStopsWith(match, clock);
    var effect = clockRowStep(clock, row, held, at);
    // The match clock's Start at 0:00 or at its stop starts nothing, so no clock that stops with it
    // (matchClockWire.ts declaredClocksEffect).
    if (linked && row.t === 'event' && row.event === CLOCK_NATIVE_EVENTS.start && clock.on.start.indexOf(row.event) !== -1 && clockRunsFor(clockSeconds(clockValueAt(matchHeld, match.countsDown, at, match.stopsAt)), match.countsDown, match.stopsAt) === 0) {
      if (held != null && clockOrigin(held) !== null) return false;
      effect = { value: clockSlottedStep(clock, { t: 'event', event: CLOCK_NATIVE_EVENTS.stop }, held == null ? clock.seed : held, at).value, when: 'after' };
    }
    if (!effect) return false;
    // Started after the zero: never stamped before it, or it would read as one that stopped there.
    var read = clockSlots(effect.value);
    if (linked && zero !== null && at >= zero && clockOrigin(effect.value) !== null && clockOrigin(effect.value) < zero) {
      effect = { value: clockSlotValue(read.time, zero, read.length, read.sent, read.run), when: effect.when };
    }
    values[clock.field] = stands[clock.field] = effect.value;
    (effect.when === 'before' ? before : after)[clock.field] = effect.value;
    if (effect.press && (effect.ends || !(msg.t === 'update' && heard(effect.press)))) press = effect.press;
    return true;
  };
  var native = clocks.filter(function (c) { return !c.on; })[0];
  var settle = false;
  clocks.forEach(function (clock) {
    var moved = step(clock, msg);
    if (press && clock.on) step(clock, { t: 'event', event: press });
    if (press || !clockFollows(native, clock)) return;
    var nativeValue = values[native.field] !== undefined ? values[native.field]
      : msg.payload && msg.payload[native.field] !== undefined ? msg.payload[native.field] : wireOf(native.field);
    var given = msg.t === 'event' ? (moved || !msg.payload ? undefined : msg.payload[clock.field])
      : msg.t === 'update' && clockOrigin(nativeValue) !== null && typed[clock.field] ? stands[clock.field] : undefined;
    var value = given === undefined ? null : clockGiven(clock, String(given), native, nativeValue, at);
    if (value === null) return;
    values[clock.field] = stands[clock.field] = after[clock.field] = value;
    settle = true;
  });
  var rows = [];
  for (var b in before) { rows.push({ t: 'update', data: before }); break; }
  rows.push(msg);
  if (press) rows.push({ t: 'event', event: press });
  for (var a in after) { rows.push(settle ? { t: 'update', data: after, settle: true } : { t: 'update', data: after }); break; }
  return { rows: rows, row: msg, values: values, stopped: stopped };
}

// Every match clock: its verbs, a duration's Take and Out, and a running correction. A native clock
// (no "events") answers to clockStart, clockStop and clockReset, and its length is its reset time.
var CLOCK_NATIVE_EVENTS = { start: 'clockStart', stop: 'clockStop', reset: 'clockReset' };
function clockSlottedStep(clock, msg, from, at) {
  if (msg.t !== 'update' && msg.t !== 'play' && msg.t !== 'stop' && msg.t !== 'event') return null;
  if (clock.fixedInstant) return (msg.t === 'update' || msg.t === 'play') && from !== clock.seed ? { value: clock.seed, when: 'after' } : null;
  var events = clock.events || CLOCK_NATIVE_EVENTS;
  var read = clockSlots(from);
  var time = (read ? read.time : clockPlain(from)) || clock.resetTo;
  var length = !clock.events ? clock.resetTo : read ? read.length : (clock.startsOnTake ? time : clock.resetTo);
  var sent = read ? read.sent : time;
  var run = read ? read.run : undefined;
  var offAir = !!read && read.slot === 'out';
  if (msg.t === 'play') {
    if (!clock.startsOnTake) return null;
    // Off air the next Take counts the field, even when it resends an on-air correction (#1884).
    var taken = offAir ? sent : read ? length : time;
    return { value: clockSlotValue(taken, at, taken, sent), when: 'before' };
  }
  if (msg.t === 'stop') {
    if (!clock.startsOnTake || offAir) return null;
    return { value: clockSlotValue(clockValueAt(from, true, at), 'out', length, sent, run), when: 'after' };
  }
  if (msg.t === 'update') {
    var mark = read ? /^0(?:z(\\d+))?$/.exec(read.slot) : null;
    if (!mark) return null;
    // A clock that had ended has stopped: the time typed waits for Start (#4175). One typed at or past
    // a clock's stop (#4737), or 0:00 in a countdown (#4743), ends it there and then, and the clocks
    // that stop with it.
    var over = clockEndsItself(clock) && !!mark[1] && at >= Number(mark[1]);
    var ends = !over && clockStandsAtEnd(time, clock);
    if (over || ends) {
      var held = { value: clockSlotValue(time, '', length, sent, run), when: 'after', press: events.stop };
      if (ends) held.ends = true;
      return held;
    }
    var corrected = { value: clockSlotValue(time, at, length, sent, run), when: 'after' };
    // This output may have seen it run out before the row came, and would refuse the next Stop.
    if (clockEndsItself(clock)) corrected.press = events.start;
    return corrected;
  }
  // The second it stands in is kept through the stop and runs on at the start (#4112).
  var part = clockPartAt(from, clock.countsDown, at, clock.stopsAt);
  if (msg.event === events.start) return { value: clockSlotValue(clockValueAt(from, clock.countsDown, at, clock.stopsAt), at - part, length, sent, run), when: 'before' };
  // Interval or Full time holds a running clock exactly as Stop does, and moves no other (#4114).
  var holds = !!clock.holds && clock.holds.indexOf(msg.event) !== -1 && clockOrigin(from) !== null;
  if (msg.event === events.stop || holds) {
    var stopped = { value: clockSlotValue(clockValueAt(from, clock.countsDown, at, clock.stopsAt), offAir ? 'out' : part ? 'p' + part : '', length, sent, run), when: 'after' };
    // The graphic's own Stop, sent between the row and the value: it may have dropped the press.
    if (holds) stopped.press = events.stop;
    return stopped;
  }
  // "Next period" may reset it too (#4346).
  var resets = !!clock.resets && clock.resets.indexOf(msg.event) !== -1;
  if (msg.event === events.reset || resets) return { value: clockSlotValue(length, offAir ? 'out' : '', length, sent, run), when: 'after' };
  return null;
}

// clockHeldBefore(): an imported duration this page holds nothing for, and which is not on air, has
// never been taken (#2117, matchClockWire.ts clockHeldBeforeRow): it holds the design's start time
// off air, so a time typed before the first Take is the length that Take counts, through a Reset or
// Pause pressed before it. Anything else is "held" as it was. Called before each fold, with the
// page's own record of whether the graphic is on air.
function clockHeldBefore(clock, held, onAir) {
  if (held !== undefined || onAir || !clock.startsOnTake) return held;
  var time = clockPlain(clock.seed) || clock.resetTo;
  return clockSlotValue(time, 'out', time, time);
}

// relayLogWalk(): read a local relay's log from "after" to its head, in the relay's pages of up to
// 500 rows, handing each row to onRow, then done(the last id read). A page walks it from 0 when it
// boots, so it knows where each imported clock stands however far back its last clock row is. A page
// of rows with no answer after 5 s is given up like one that failed, and a later answer is not used.
function relayLogWalk(after, onRow, done) {
  var over = false;
  var end = function () {
    if (over) return;
    over = true;
    done(after);
  };
  var silent = setTimeout(end, 5000);
  fetch('/relay/log?after=' + after)
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (data) {
      if (over) return;
      clearTimeout(silent);
      var rows = data && data.rows ? data.rows : [];
      for (var i = 0; i < rows.length; i++) { after = rows[i].id; onRow(rows[i]); }
      if (data && data.head < after) after = 0;   // another log began (a new show): from its first row
      if (rows.length > 0 && data.head > after) relayLogWalk(after, onRow, done);
      else end();
    })
    .catch(function () { clearTimeout(silent); end(); });
}

// clockFollower(): where one imported clock stands for a page that shares a local relay with other
// pages (the production controller, other panels), starting from "held". The relay's log is the
// record every relay-driven output follows, so:
//  - f.held is the clock this page computes its next press from;
//  - f.confirmed is the last clock the log showed (this page's own row coming back, or another's);
//  - f.sent(value) notes a clock value this page put on the relay, and answers what to call if the
//    relay refuses it;
//  - f.row(value) takes a clock row of the log, in log order: a row before this page's own pending
//    send is older than that press and is kept aside (skipped); the page's own row coming back
//    confirms it, and is the clock when nothing newer of its own is still out;
//  - f.settle() drops sends refused or not back within 7 s; once none is out, the clock is the
//    newest row another page sent meanwhile, else the last confirmed clock, which is what the
//    relay's outputs still hold.
function clockFollower(held) {
  var f = { held: held, confirmed: held, own: [], skipped: null };
  f.settle = function (drop) {
    var now = Date.now();
    var was = f.own.length;
    f.own = f.own.filter(function (o) { return o !== drop && now - o.at < 7000; });
    if (f.own.length > 0 || f.own.length === was) return;
    if (f.skipped !== null) { f.confirmed = f.skipped; f.skipped = null; }
    f.held = f.confirmed;
  };
  f.sent = function (value) {
    var own = { value: value, at: Date.now() };
    f.settle(null);
    f.own.push(own);
    return function () { f.settle(own); };
  };
  f.row = function (value) {
    f.settle(null);
    for (var i = 0; i < f.own.length; i++) {
      if (f.own[i].value === value) {
        f.own = f.own.slice(i + 1);
        f.skipped = null;
        f.confirmed = value;
        // Nothing of this page's still out (a newer send was refused meanwhile): this is the clock.
        if (f.own.length === 0) f.held = value;
        return;
      }
    }
    if (f.own.length === 0) { f.held = value; f.confirmed = value; }
    else f.skipped = value;
  };
  return f;
}`;
