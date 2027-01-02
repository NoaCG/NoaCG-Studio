// The plate never gets narrower while a count runs, so 10:00 to 9:59 moves nothing. Another place, box,
// size or typeface, and the words at zero, are a new start for it.
var basicsWidest = 0;
var basicsShape = '';
function clockPainted() {
  basicsEnd();
  var low = document.querySelector('.countdown-low');
  if (!low || !low.offsetWidth) return;
  var root = document.querySelector('.countdown');
  var seen = getComputedStyle(document.querySelector('.countdown-clock'));
  var shape = [root.getAttribute('data-place'), root.className, seen.fontSize, seen.fontFamily].join();
  if (shape !== basicsShape) { basicsShape = shape; basicsWidest = 0; low.style.minWidth = ''; }
  if (low.offsetWidth > basicsWidest) basicsWidest = low.offsetWidth;
  else if (clockTimer && low.offsetWidth < basicsWidest) low.style.minWidth = basicsWidest + 'px';
}
function basicsBefore(root) {
  root.classList.toggle('has-end', !!basicsText('f3'));
  if (!clockTimer) { basicsWidest = 0; document.querySelector('.countdown-low').style.minWidth = ''; }
}

// The words at zero stand where the clock was: past the height of three rows they get smaller.
function basicsEnd() {
  var end = document.getElementById('f3');
  if (!end || !end.offsetHeight) return;
  end.style.fontSize = '';
  var size = parseFloat(getComputedStyle(end).fontSize);
  var high = 3.1 * parseFloat(getComputedStyle(end).lineHeight);
  while (size > 24 && (end.offsetHeight > high || basicsSplit(end))) { size -= 2; end.style.fontSize = size + 'px'; }
}
function basicsAfter() { clockPainted(); }
