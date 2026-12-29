// The score, played with buttons. Its clock is NoaCG's own match clock, which counts down and stops at 0:00.
// Fields: f0 f2 names, f1 f3 scores, f4 quarter, f5 clock, f6 f7 fouls, f8 f9 timeouts left, f10 break
// (HT, FT or any word), f11 names of the quarters and of overtime, and last the words for HT and FT, f12
// fouls word, f13 fouls that fill the limit, f14 f15 logos.
function digits(text) { return text.split('').map(function (d) { return '<i class="' + (/\d/.test(d) ? 'bug-digit' : 'bug-dot') + '">' + d + '</i>'; }).join(''); }
function clockText(now) {
  // The last minute counts in tenths.
  var ms = matchClockBase * 1000 - (matchClockAt === null ? matchClockPart : now - matchClockAt);
  if (ms <= 0) { return '0:00'; }
  if (ms < 60000) { return Math.floor(ms / 1000) + '.' + Math.floor(ms % 1000 / 100); }
  var s = matchClockValue(now);
  return Math.floor(s / 60) + ':' + (s % 60 < 10 ? '0' : '') + s % 60;
}
var clockShown = null;
function paintClock() {
  if (!el('time')) { return; }
  var text = given.f5 === '' ? '' : clockText(Date.now());   // an emptied clock is not shown
  if (text !== clockShown) { clockShown = text; el('time').innerHTML = digits(text); }
  one('centre').classList.toggle('is-over', text === '0:00');
}
function breakWord() {
  var words = val('f11').split(',').map(trim).slice(-2);
  var now = val('f10');
  return now === 'HT' ? words[0] || now : now === 'FT' ? words[1] || now : now;
}
// The name of a quarter from the list; after the last one, "OT 2", "OT 3" and so on.
function quarterName() {
  var names = val('f11').split(',').map(trim).slice(0, -2).filter(Boolean);
  var n = parseInt(val('f4'), 10);
  if (!(n > 0) || !names.length) { return val('f4'); }
  return names[n - 1] || names[names.length - 1] + ' ' + (n - names.length + 1);
}
function shrink(node, size, least, fits) {
  node.style.fontSize = size + 'px';
  while (size > least && !fits()) { size -= 1; node.style.fontSize = size + 'px'; }
}
function build() {
  for (var s = 1; s < 3; s += 1) {
    var typed = val(s === 1 ? 'f6' : 'f7');
    var fouls = parseInt(typed, 10) || 0;
    var limit = parseInt(val('f13'), 10) || 0;
    var word = typed && val('f12');   // an emptied number takes its word along
    var node = el('fouls' + s);
    node.textContent = word ? word + ' ' + fouls : '';
    node.parentNode.classList.toggle('is-full', !!word && limit > 0 && fouls >= limit);
    var left = Math.max(0, Math.min(7, parseInt(val(s === 1 ? 'f8' : 'f9'), 10) || 0));
    var bars = el('times' + s);
    bars.textContent = '';
    for (var i = 0; i < left; i += 1) { bars.appendChild(make('i', 'bar')); }
  }
  el('quarter').textContent = quarterName();
  el('pause').textContent = breakWord();
  one('centre').classList.toggle('is-paused', !!breakWord());
  sizeCentre();
  // Both plates are as wide as the longer name asks, up to a limit; then the name takes a second row.
  var root = document.querySelector(ROOT);
  var scale = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--scale')) || 1;
  var most = Math.min(790, (1728 - one('centre').offsetWidth) / 2 / scale + 60);
  var wide = 500;
  root.style.setProperty('--team-width', wide * scale + 'px');
  all('name').forEach(function (name) {
    name.style.fontSize = '';
    name.parentNode.style.width = '';
    name.style.whiteSpace = 'nowrap';
    wide = Math.max(wide, Math.min(most, 500 + Math.ceil((name.scrollWidth - name.parentNode.clientWidth) / scale)));
    name.style.whiteSpace = '';
  });
  all('state').forEach(function (state, i) {
    var node = el('fouls' + (i + 1));
    node.style.fontSize = '';
    node.parentNode.style.width = '';
    node.style.whiteSpace = 'nowrap';
    var asks = 500 + Math.ceil((node.scrollWidth + 30 * scale + el('times' + (i + 1)).offsetWidth - state.clientWidth) / scale);
    state.classList.toggle('is-long', asks > most);
    wide = Math.max(wide, Math.min(most, asks));
    node.style.whiteSpace = '';
  });
  root.style.setProperty('--team-width', wide * scale + 'px');
  paintClock();
  one('centre').classList.toggle('is-bare', !trim(one('centre').textContent));
}
function sizeCentre() {
  ['quarter', 'pause'].forEach(function (id) {
    var node = el(id);
    node.style.fontSize = '';
    var size = parseFloat(getComputedStyle(node).fontSize);
    var scale = size / (id === 'quarter' ? 34 : 46);
    shrink(node, size, 20, function () { return id === 'quarter' ? node.offsetWidth <= 380 * scale : node.offsetHeight <= 112 * scale; });
  });
}
function settle() {
  ['f1', 'f3'].forEach(function (id) {
    var node = el(id);
    node.style.fontSize = '';
    var size = parseFloat(getComputedStyle(node).fontSize);
    shrink(node, size, 30, function () { return node.offsetWidth <= size * 1.7; });
    // A new score lands with a small jump.
    if (scores[id] !== undefined && scores[id] !== node.textContent && airs()) { gsap.fromTo(node, { scale: 1.45 }, { scale: 1, duration: 0.45 / motionSpeed(), ease: 'back.out(1.8)', clearProps: 'transform' }); }
    scores[id] = node.textContent;
  });
}
var scores = {};
function airs() { return typeof noacgMachineState === 'function' && (noacgMachineState().groups || {}).main === 'onair'; }

// ---- What the buttons call ----
function pressed() { dress(); }
// The next quarter: the clock takes the time that the button carries, and waits for Start clock.
// That time can be the same as the last one sent, which the clock would take for a repeat.
function setClock() { matchClockSent = null; matchClockUpdate('f5', given.f5 || el('f5').textContent); dress(); }
if (document.readyState === 'loading') { document.addEventListener('DOMContentLoaded', function () { gsap.ticker.add(paintClock); }); } else { gsap.ticker.add(paintClock); }
