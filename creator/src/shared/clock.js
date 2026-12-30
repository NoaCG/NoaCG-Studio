// ── Countdown clock ─────────────────────────────────────────────────────
// The duration lives in the hidden #f2 field (whole minutes; "0.5" = 30 s).
// startClock()/stopClock() are called by the animation preset below.
var clockTimer = null;        // the polling interval while the clock runs
var clockSecondsLeft = 0;     // what renderClock() paints
var clockDeadline = 0;        // ms timestamp the count is anchored to (see the header note)
var clockPaused = false;      // held by pauseClock(): a PAUSED clock is not a stopped one
var clockFinished = false;    // ran out, and holds 0:00 until it is taken out (stopClock)
var clockArmedFrom = null;    // the field text the count was last derived from (see below)
var clockAdded = 0;           // seconds +1 min / -1 min moved this count past its length by
var clockHeldOut = false;     // ran out while PAUSED, so +1 min puts it back held, not counting
var clockPressedAt = 0;       // when +1 min / -1 min was last pressed, and by how many seconds:
var clockPressedBy = 0;       // the lengths of quick presses may still be on their way

// The raw text of one of the clock's own fields. Reading the TEXT rather than the derived
// seconds is what lets clockDataUpdated() tell "the operator changed the length" from "a
// second went by": a start-time clock derives a different number on every call.
function clockFieldText(id) {
  var source = document.getElementById(id);
  return source ? String(source.textContent).trim() : '';
}

// Everything the clock's length is derived from, as one comparable string.
function clockFieldSignature() {
  return clockFieldText('f2');
}

// How many seconds the operator asked for.
function clockDurationSeconds() {
  return clockLengthSeconds(clockFieldText('f2'));
}
function clockLengthSeconds(text) {
  var minutes = parseFloat(text);
  if (!(minutes > 0)) minutes = 5;            // blank or nonsense — a sane five minutes
  return Math.max(1, Math.round(minutes * 60));
}

// How long to count, right now. (This design has no start-time field, so it is simply the
// duration — the function exists so every clock reads its length through one name.)
function clockSeconds() {
  return clockDurationSeconds();
}

// The length the operator typed, in seconds, read from a raw field text: what a change to the
// length MOVES a count by. Unlike clockDurationSeconds() a blank or zero field is 0 here, not the
// five-minute fallback, so stepping Minutes from 1 to 0 takes a minute off rather than adding four.
function clockTypedSeconds(text) {
  var minutes = parseFloat(text);
  return minutes > 0 ? Math.round(minutes * 60) : 0;
}

// Whether a count derived from these field texts counts the LENGTH (and not a start time or a
// deadline in the second field, which win when filled).
function clockCountsLength(signature) {
  return true;
}

// The whole of the current count, for a design that draws a share of it (a ring, a bar): the
// length plus whatever +1 min / -1 min added, and never less than what is left.
function clockTotalSeconds() {
  return Math.max(clockSecondsLeft, clockSeconds() + clockAdded);
}

// M:SS, or H:MM:SS once there is an hour or more to wait.
function formatClock(total) {
  var hours = Math.floor(total / 3600);
  var minutes = Math.floor((total % 3600) / 60);
  var seconds = total % 60;
  var pad = function (n) { return n < 10 ? '0' + n : String(n); };
  return hours > 0 ? hours + ':' + pad(minutes) + ':' + pad(seconds) : minutes + ':' + pad(seconds);
}

// Paint the remaining time into the clock element. A design without one (a holding screen
// that shows no numbers) simply has nothing to paint — never an error.
function renderClock() {
  var el = document.querySelector('.starting-soon-clock');
  if (el) el.textContent = formatClock(clockSecondsLeft);
  // A design that draws MORE than the digits — a minute ruler, a drain ring, a progress arc —
  // defines this and gets told on the same beat the number changes. It is the one paint point
  // in this runtime, so a hook here fires for the idle preview, every tick, a pause and a
  // resume alike; a design polling on its own would have to guess all four. Guarded, so a
  // countdown that only shows numbers emits nothing extra and behaves exactly as before.
  if (typeof clockPainted === 'function') clockPainted(clockSecondsLeft, clockTotalSeconds());
}

// One tick: recompute from the deadline (self-correcting — see the header), and at zero stop
// and let the design's CSS say "time's up".
function tickClock() {
  clockSecondsLeft = Math.max(0, Math.ceil((clockDeadline - Date.now()) / 1000));
  if (clockSecondsLeft <= 0) clockRunOut();
  renderClock();
}

// The count has run out: it stops, holds 0:00 until it is taken out, and wears the time-up class.
function clockRunOut() {
  var added = clockAdded;         // a length still on its way brings these minutes too
  stopClock();
  clockAdded = added;
  clockFinished = true;
  var root = document.querySelector('.starting-soon');
  if (root) root.classList.add('starting-soon-done');
}

// Reset to the full length and start counting.
function startClock() {
  stopClock();
  var root = document.querySelector('.starting-soon');
  if (root) root.classList.remove('starting-soon-done');
  clockSecondsLeft = clockSeconds();
  clockArmedFrom = clockFieldSignature();
  clockDeadline = Date.now() + clockSecondsLeft * 1000;
  renderClock();
  // Polled four times a second so the painted second flips within a quarter second of the
  // real one; the value itself comes from the deadline, so the poll rate is only smoothness.
  clockTimer = setInterval(tickClock, 250);
}

function stopClock() {
  if (clockTimer) { clearInterval(clockTimer); clockTimer = null; }
  clockPaused = false;
  clockFinished = false;
  clockHeldOut = false;
  clockAdded = 0;
}

// update() calls this after writing the fields (the design's own update() hook). THE LENGTH IS
// DATA: a new value takes effect at once, whether the clock is running, paused, or still idle.
// See the header note for why that is a data change and not a state change.
//
// It re-arms ONLY when the clock's own fields actually changed, which is what makes it safe to
// do on air: an Update that carries a new headline and the same duration must leave the count
// exactly where it is. Anything else would make every text correction restart the clock.
//
// A NEW LENGTH ON A COUNT UNDER WAY MOVES THE TIME LEFT BY THE DIFFERENCE (#3427). Time left is
// the length minus the time already counted, so 4:00 running at 2:10 shows 3:10 when the length
// becomes 5 - never 5:00 again. Before, it re-anchored to the whole new length, and an operator
// adding a minute with the Minutes stepper threw the count away on air. A start time or deadline
// is a different thing: it is an instant on the wall, so a new one counts to it from now.
// Minutes that +1 / -1 added with no new length beside them are part of what that length says, so
// they come off the difference: the count is then the length in the box, less the time counted.
// Just after quick presses their lengths arrive one by one, and each takes off its own part.
function clockDataUpdated() {
  var signature = clockFieldSignature();
  var previous = clockArmedFrom;
  var changed = signature !== previous;
  clockArmedFrom = signature;
  // The seconds the length moved by, when the count measured the length before and after;
  // null when a start time or deadline came, went or changed.
  var moved = null;
  // A blank or nonsense length was counted as the five-minute fallback, which the typed text does
  // not measure, so a length typed into it starts the count afresh as it always did.
  var was = previous === null ? 0 : clockTypedSeconds(String(previous).split('|')[0]);
  if (changed && was > 0 && clockCountsLength(previous) && clockCountsLength(signature)) {
    moved = clockTypedSeconds(signature.split('|')[0]) - was;
    var late = clockJustPressed();
    var taken = late && moved * clockAdded > 0 && Math.abs(moved) < Math.abs(clockAdded) ? moved : clockAdded;
    moved -= taken;
    clockAdded -= taken;
    // Nothing to move: the count has it already, or the presses ran it out and it stays at 0:00.
    if (moved === 0 || (late && clockFinished && moved < 0)) changed = false;
  }

  if (!clockTimer) {
    // Not counting. A PAUSED clock is holding a remaining time the operator chose to freeze (a
    // new length moves it by the difference), and a FINISHED one holds 0:00 until it is taken
    // out, so it re-derives only when the operator changes the length; an idle one previews it
    // either way. (A finished clock is neither counting nor paused, so without its own flag a
    // caption fix put the full count back.)
    if (clockPaused && moved !== null) {
      // Held: the held time moves by the difference, and stays held.
      clockAddToHeld(moved);
      return;
    }
    if (!(clockPaused || clockFinished) || changed) {
      clockAdded = 0;
      clockFinished = false;
      clockSecondsLeft = clockSeconds();
      renderClock();
      // A count put back to a length is not finished: drop the time-up styling rather than
      // painting a fresh number under it. It still waits for the next startClock().
      var idleRoot = document.querySelector('.starting-soon');
      if (idleRoot) idleRoot.classList.remove('starting-soon-done');
    }
    return;
  }

  if (!changed) return;
  if (moved !== null) {
    // Running: the deadline moves by the difference (see above), never before now.
    clockDeadline = Math.max(Date.now(), clockDeadline + moved * 1000);
    tickClock();
    return;
  }
  // Running, and the start time or deadline changed: count to the new one. The graphic does not
  // move, only the number it is counting down.
  clockAdded = 0;
  var root = document.querySelector('.starting-soon');
  if (root) root.classList.remove('starting-soon-done');
  clockSecondsLeft = clockSeconds();
  clockDeadline = Date.now() + clockSecondsLeft * 1000;
  renderClock();
}

// Move a PAUSED count by some seconds, never below zero. A held count moved to zero has run out:
// it finishes rather than holding a 0:00 that Resume cannot start, and remembers it was held.
function clockAddToHeld(seconds) {
  clockSecondsLeft = Math.max(0, clockSecondsLeft + seconds);
  if (clockSecondsLeft <= 0) {
    clockRunOut();
    clockHeldOut = true;
  }
  renderClock();
}

// addClockTime(seconds): +1 min / -1 min (#786). It changes the time left of the count under way
// and never restarts it. The length is the panel's to move: it sends the new one with the press
// (clockTakeLength), and a press without one moves the count alone. clockAdded keeps what the
// count then has past its length, in seconds that really moved.
// Running, the deadline moves (never before now, so -1 min at 0:40 runs out);
// held, the held time moves; a count that ran out and holds 0:00 counts again from what is added,
// through resumeClock() so whatever wraps the clock (sound) hears it start - unless it ran out
// while paused, when it comes back paused, as the pause group still says. On a start-time count
// the end moves by the same minute, until the start time is edited or the clock is taken again.
// Before the count has started (or after Out) there is no count to move: the clock shows the
// length, a new one that came with the press included, and the Take counts it.
function addClockTime(seconds) {
  if (!clockTimer && !clockPaused && !clockFinished) {
    if (clockArmedFrom !== null && clockFieldSignature() !== clockArmedFrom) clockDataUpdated();
    return;
  }
  if (clockTimer) clockSecondsLeft = Math.max(0, Math.ceil((clockDeadline - Date.now()) / 1000));
  var typed = clockTypedSeconds(String(clockArmedFrom).split('|')[0]) > 0;   // else the five-minute fallback
  var carried = clockTakeLength(seconds);
  // A length typed and not sent yet comes with the press: a bigger change the same way is whole.
  if (typed && carried * seconds > 0 && Math.abs(carried) > Math.abs(seconds)) seconds = carried;
  seconds = Math.max(seconds, clockFinished ? 0 : -clockSecondsLeft);   // what is left to take off
  clockAdded += seconds - carried;
  if (clockFinished) {
    if (!seconds) return;
    var held = clockHeldOut;
    clockFinished = false;
    clockHeldOut = false;
    var root = document.querySelector('.starting-soon');
    if (root) root.classList.remove('starting-soon-done');
    clockSecondsLeft = seconds;
    renderClock();
    if (held) clockPaused = true;
    else resumeClock();
    return;
  }
  if (!clockTimer) { clockAddToHeld(seconds); return; }
  clockDeadline = Math.max(Date.now(), clockDeadline + seconds * 1000);
  tickClock();
}

// Whether +1 min / -1 min was pressed a moment ago. Quick presses are made from the same length
// when that length is a shared value, and their new lengths follow the presses.
function clockJustPressed() {
  return Date.now() - clockPressedAt < 5000;
}

// The new length a press brought in its own payload, taken in so the next Update does not count
// it again; returns the seconds the length changed by. Two lengths are not taken in, and the
// field gets back the one the count has: one that would move the count AGAINST the button (a page
// that is behind), and one made from the length before the previous press (quick +1 then -1). The
// press is then a minute alone, and the next Update brings that page's length.
function clockTakeLength(seconds) {
  var before = String(clockArmedFrom);
  var now = clockFieldSignature();
  var recent = clockJustPressed() ? clockPressedBy : 0;
  clockPressedAt = Date.now();
  clockPressedBy = seconds;
  if (now === before || !clockCountsLength(before) || !clockCountsLength(now)) return 0;
  var carried = clockLengthSeconds(now.split('|')[0]) - clockLengthSeconds(before.split('|')[0]);
  if (clockTypedSeconds(before.split('|')[0]) > 0 && (carried * seconds < 0 || (recent * seconds < 0 && carried - seconds === -recent))) {
    document.getElementById('f2').textContent = before.split('|')[0];
    return 0;
  }
  clockArmedFrom = now;
  return carried;
}
function addClockMinute() { addClockTime(60); }
function removeClockMinute() { addClockTime(-60); }

// pauseClock()/resumeClock(): hold the count where it is and pick it up again. Unlike
// stopClock()/startClock() these keep the remaining time, which is what an operator means by
// pausing a game clock. The countdown type's machine drives them from a parallel state group.
function pauseClock() {
  // A count that has run out has nothing to hold, but +1 min must bring it back held.
  if (!clockTimer) { if (clockFinished) clockHeldOut = true; return; }
  clearInterval(clockTimer);
  clockTimer = null;
  clockPaused = true;             // held, not stopped: clockDataUpdated() reads the difference
  clockSecondsLeft = Math.max(0, Math.ceil((clockDeadline - Date.now()) / 1000));
  renderClock();
}

function resumeClock() {
  clockHeldOut = false;           // the operator said go: +1 min on a run-out count counts
  if (clockTimer || clockSecondsLeft <= 0) return;
  clockPaused = false;
  clockDeadline = Date.now() + clockSecondsLeft * 1000;   // re-anchor from where it was paused
  clockTimer = setInterval(tickClock, 250);
}

// Show the full length on load (before the first play()), so previews look right.
// This file loads in <head>, before the clock elements exist — wait for the DOM.
function paintIdleClock() {
  clockAdded = 0;
  clockSecondsLeft = clockSeconds();
  clockArmedFrom = clockFieldSignature();
  renderClock();
}
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', paintIdleClock);
} else {
  paintIdleClock();               // DOM already parsed (e.g. an inline preview build)
}
