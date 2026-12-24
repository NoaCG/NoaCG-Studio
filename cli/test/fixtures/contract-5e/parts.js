// ---- The six behaviours of the contract's section 5e (outside the marked region) ----

function collapseEmptyLines() {          // called at the end of update()
  var place = document.getElementById('f1');
  if (place && place.parentNode) place.parentNode.classList.toggle('graphic-empty', !/\S/.test(place.textContent || ''));
}

function paintResultWord() {             // both result states' call, and update(); blank in "live"
  var state = (typeof noacgMachineState === 'function') ? noacgMachineState().groups.result : null;
  var word = document.getElementById('f4');
  var shown = document.querySelector('.graphic-status');
  if (shown) shown.textContent = (state === 'final' && word) ? word.textContent : '';
}

// The timer: its length is the hidden holder f3, read once at the start. A recovery snap into
// "running" runs startTimer again, which restarts the count from the full length.
var timerLeft = 0;
var timerInterval = null;
function paintTimer() {
  var left = document.querySelector('.graphic-timer-left');
  if (left) left.textContent = String(Math.max(0, timerLeft));
}
function startTimer() {
  stopTimer();                           // safe to run twice: a snap fires the state's call again
  var length = document.getElementById('f3');
  timerLeft = parseInt(length ? length.textContent : '', 10) || 0;
  paintTimer();
  if (timerLeft > 0) timerInterval = setInterval(tickTimer, 1000);   // no length: nothing to count
}
function tickTimer() {
  timerLeft -= 1;
  paintTimer();
  if (timerLeft <= 0) {
    stopTimer();                                            // clears the interval: sent once
    if (typeof noacgDispatch === 'function') noacgDispatch('timerEnd');
  }
}
function stopTimer() {
  if (timerInterval !== null) { clearInterval(timerInterval); timerInterval = null; }
}

// The first waypoint's call: Take puts every group back to its initial without playing it, so
// this clears what the other groups' timelines left behind.
function resetOnTake() {
  stopTimer();
  var timer = document.querySelector('.graphic-timer');
  if (timer) timer.style.opacity = '';   // back to the stylesheet's resting look
  paintResultWord();
  collapseEmptyLines();
}

// The clock that counts up: it runs on after Out, and after a reload it counts from the start time
// NoaCG's output sends with the field.
var clockBase = 0;                       // seconds counted up to clockSince, never rounded
var clockSince = null;                   // when it was started (epoch ms), null while held
var clockSent = '0:00';                  // the time the operator's page last sent
function clockNow() {
  return clockBase + (clockSince === null ? 0 : Math.max(0, (Date.now() - clockSince) / 1000));
}
function paintClock() {
  var clock = document.querySelector('.graphic-clock');
  var s = Math.floor(clockNow());        // rounded only here, so a stop loses nothing
  if (clock) clock.textContent = Math.floor(s / 60) + ':' + (s % 60 < 10 ? '0' : '') + (s % 60);
}
function startClock() { if (clockSince === null) clockSince = Date.now(); paintClock(); }
function holdClock() { clockBase = clockNow(); clockSince = null; paintClock(); }
function clearClock() { clockBase = 0; clockSince = null; paintClock(); }
function readClock(value) {              // update(): if (fields.f5 !== undefined) readClock(fields.f5);
  var parts = String(value).split('@');  // "1:05" as typed, or the stamped form below
  var stamp = (parts[1] || '').split('/');
  var time = parts[0].split(':');
  if (parts.length > 1 || parts[0] !== clockSent) {        // the same plain time again is a resend
    clockBase = (parseInt(time[time.length - 2], 10) || 0) * 60 + (parseInt(time[time.length - 1], 10) || 0);
    if (parts.length > 1) clockSince = parseInt(stamp[0], 10) || null;   // no start time: held
    else if (clockSince !== null) clockSince = Date.now(); // corrected while it runs: runs on
  }
  clockSent = stamp[2] || parts[0];      // what the operator's page last sent
  paintClock();                          // update() wrote the raw value into the element
}
setInterval(function () { if (clockSince !== null) paintClock(); }, 250);
