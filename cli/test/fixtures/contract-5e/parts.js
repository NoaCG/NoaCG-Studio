// ---- The five behaviours of the contract's section 5e (outside the marked region) ----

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
