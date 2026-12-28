
function deskBefore() {
  var none = !deskText('f1') && !deskText('f2') && !deskText('f3');
  deskHide('.quote .desk-sheet, .quote .desk-rule', none);
  deskHide('.quote .desk-bar', none && !deskText('f0'));
  document.querySelector('.quote .desk-bar').classList.toggle('is-bare', !deskText('f0'));
}
// All four lines are long: the quote gets smaller still, then its mark goes.
function deskAfter() {
  var box = document.querySelector('.quote-box');
  var words = document.getElementById('f1');
  var room = deskRoom();
  var mark = document.querySelector('.quote-mark');
  mark.classList.toggle('is-empty', !deskText('f1'));
  if (!words.offsetHeight) return;
  var size = parseFloat(getComputedStyle(words).fontSize);
  if (box.offsetHeight > room) words.style.width = '';
  while (size > 22 && box.offsetHeight > room) { size -= 1; words.style.fontSize = size + 'px'; }
  if (box.offsetHeight > room) mark.classList.add('is-empty');
}
