// ── The moving line ── Works like a conveyor belt: a story that has left on the left is taken away, and the
// next one is put on at the right, out of sight. So new words never jump: they come in from the right.
var tickerX = 0;                   // how far the belt has moved past its first story
var tickerNext = 0;                // which story is put on next
var tickerWas = '';                // the words the belt was filled from
var tickerTween = null;

function tickerStories() {
  return document.getElementById('f1').textContent.split('\n').map(function (row) { return row.replace(/^\s+|\s+$/g, ''); }).filter(function (row) { return row; });
}
function tickerItem(text) {
  var item = document.createElement('span');
  item.className = 'ticker-item';
  // "Sport: the words". What stands before the first colon is set in bold.
  var parts = /^([^:]{1,28}):\s+(.+)$/.exec(text);
  if (parts) {
    var first = document.createElement('b');
    first.textContent = parts[1];
    item.appendChild(first);
  }
  var words = document.createElement('span');
  words.textContent = parts ? parts[2] : text;
  item.appendChild(words);
  return item;
}
function tickerFill() {
  var track = document.getElementById('ticker-track');
  var room = track.parentNode.clientWidth;
  var stories = tickerStories();
  if (!stories.length || !room) return;
  while (track.firstChild && tickerX >= track.firstChild.offsetWidth) {
    tickerX -= track.firstChild.offsetWidth;
    track.removeChild(track.firstChild);
  }
  for (var n = 0; n < 400 && track.offsetWidth - tickerX < room + 60; n++) {
    track.appendChild(tickerItem(stories[tickerNext % stories.length]));
    tickerNext = (tickerNext + 1) % stories.length;
  }
  track.style.transform = 'translate3d(' + -tickerX.toFixed(2) + 'px, 0, 0)';
}
function tickerRestart() {
  document.getElementById('ticker-track').textContent = '';
  tickerX = 0;
  tickerNext = 0;
  tickerFill();
}
// The words changed while the line runs: what is in sight stays, all behind it is new.
function tickerRenew() {
  var track = document.getElementById('ticker-track');
  var room = track.parentNode.clientWidth;
  while (track.lastChild && track.lastChild.offsetLeft - tickerX >= room) track.removeChild(track.lastChild);
  tickerNext = 0;
  tickerFill();
}
// 100 is the speed it was made at: 120 pixels a second. Blank or nonsense means 100.
function tickerSpeed() {
  var percent = parseFloat(basicsText('f2').replace(',', '.'));
  return 120 * (isFinite(percent) && percent > 0 ? Math.min(400, Math.max(10, percent)) : 100) / 100;
}
function basicsTickerStart() { tickerRestart(); }
// Called by the animation below, also when a graphic on air gets its state back: then the line goes on where it was. The line stands still while it comes in. Then one long move, and each frame takes the belt on by the time that has passed.
function basicsTicker() {
  var belt = { hours: 0 };
  var before = null;               // unknown until the first frame: the move can be taken up half way
  if (tickerTween) tickerTween.kill();
  tickerFill();
  tickerTween = gsap.to(belt, { hours: 24, duration: 86400, delay: 1.2, ease: 'none', repeat: -1, onUpdate: function () {
    var now = this.totalTime();
    var passed = before === null ? 0 : now - before;
    before = now;
    if (passed < 0) { tickerRestart(); passed = 0; }
    // After a long pause (a tab in the background) it goes on from where it was.
    tickerX += Math.min(passed, 5) * tickerSpeed();
    tickerFill();
  } });
  return tickerTween;
}


function basicsBefore() {
  document.getElementById('f0').style.whiteSpace = '';
  var words = tickerStories().join('\n');
  document.querySelector('.ticker-box').classList.toggle('is-empty', !words);
  if (words !== tickerWas) {
    var first = !tickerWas;
    tickerWas = words;
    if (first) tickerRestart(); else if (words) tickerRenew();
  }
}
// The word in front stands on one row while its letters keep most of their size, and then on two rows, as high
// as the line leaves room for. The operator is told only when the letters get hard to read.
function basicsAfter(root) {
  var word = document.getElementById('f0');
  var mask = root.querySelector('.ticker-mask');
  var most = 0.84 * root.querySelector('.ticker-box').clientHeight;
  var letters = word.style.fontSize;
  var wide = function () { return word.scrollWidth > mask.clientWidth + 1; };
  word.style.fontSize = mask.style.width = '';
  word.style.whiteSpace = 'nowrap';
  var full = parseFloat(getComputedStyle(word).fontSize);
  var size = full;
  while (wide() && size > 0.78 * full) word.style.fontSize = --size + 'px';
  if (wide()) {
    word.style.whiteSpace = '';
    word.style.fontSize = letters;
    size = parseFloat(getComputedStyle(word).fontSize);
    while (mask.offsetHeight > most && size > 0.37 * basicsPlain(full)) word.style.fontSize = --size + 'px';
    basicsClose(word);
  }
  if (size < Math.min(0.6 * basicsPlain(full), 23) && basicsOver.indexOf('f0') < 0) basicsOver.push('f0');
  tickerFill();
}
