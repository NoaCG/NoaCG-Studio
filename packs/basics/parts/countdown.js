// The plate never gets narrower while a count runs, so 10:00 to 9:59 moves nothing.
var basicsWidest = 0;
function clockPainted() {
  basicsEnd();
  var low = document.querySelector('.countdown-low');
  if (!low || !low.offsetWidth) return;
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
  while (size > 24 && end.offsetHeight > high) { size -= 2; end.style.fontSize = size + 'px'; }
}
function basicsAfter() { basicsEnd(); }
