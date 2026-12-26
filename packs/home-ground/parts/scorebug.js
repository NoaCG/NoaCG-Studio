// The score bug. Unlike the rest of the set it is played with buttons: goals, the clock, added time and
// red cards. Its clock is NoaCG's own match clock. It counts on through added time; at the end of a half
// the bug holds the half's last minute and shows the added time under it.
// Fields: f0 short 1, f1 score 1, f2 short 2, f3 score 2, f4 half (1 to 4, HT, FT or any word), f5 clock,
// f6 f7 red cards, f8 added minutes, f9 f10 colour and kit 1, f11 f12 colour and kit 2, f13 words for the
// breaks, f14 goal word, f15 minutes in a half.
function digits(text) { return String(text).split('').map(function (d) { return '<i' + (/\d/.test(d) ? '' : ' class="dot"') + '>' + d + '</i>'; }).join(''); }
function mmss(s) { return Math.floor(s / 60) + ':' + (s % 60 < 10 ? '0' : '') + s % 60; }
function put(node, html) { if (node.__shown !== html) { node.__shown = html; node.innerHTML = html; } }
// The second at which this half's added time begins.
function halfEnds() {
  var long = parseInt(val('f15'), 10) || 45;
  var half = parseInt(val('f4'), 10);
  return (half === 1 ? long : half === 2 ? long * 2 : half === 3 ? long * 2 + 15 : half === 4 ? long * 2 + 30 : 9999) * 60;
}
function breakWord() {
  var half = val('f4');
  var words = val('f13').split(',');
  if (half === 'HT') { return trim(words[0]) || half; }
  if (half === 'FT') { return trim(words[1]) || half; }
  return /^\d*$/.test(half) ? '' : half;
}
function paintClocks() {
  var word = breakWord();
  var now = matchClockValue(Date.now());
  var end = halfEnds();
  el('digits').style.display = word ? 'none' : '';
  el('break').style.display = word ? 'block' : 'none';
  if (el('break').__shown !== word) { el('break').__shown = word; el('break').textContent = word; fit(el('break'), 56, 26); }
  put(el('digits'), digits(mmss(Math.min(now, end))));
  var more = parseInt(val('f8'), 10) || 0;
  var over = !word && now >= end;
  hang(el('extra'), over || (more > 0 && !word), (over ? '<b>' + mmss(now - end) + '</b>' : '<b></b>') + (more > 0 ? '<b>+' + more + '</b>' : ''));
  for (var s = 0; s < 2; s += 1) {
    var reds = Math.min(4, parseInt(val('f' + (6 + s)), 10) || 0);
    hang(el('reds' + (s + 1)), reds > 0, new Array(reds + 1).join('<span class="red"></span>'));
  }
}
// A tab drops out from under the bug, and goes back up when it is over.
function hang(tab, on, html) {
  if (on) { put(tab, html); }
  if (!!tab.__on === !!on) { return; }
  tab.__on = on;
  gsap.killTweensOf(tab);
  if (on) { gsap.fromTo(tab, { y: -62, autoAlpha: 1 }, { y: 0, duration: 0.35, ease: 'power3.out' }); }
  else { gsap.to(tab, { y: -62, duration: 0.3, ease: 'power2.in', onComplete: function () { gsap.set(tab, { autoAlpha: 0 }); } }); }
}
function letters(node, text, size, floor, room) {
  if (node.__shown === text) { return; }
  node.__shown = text;
  node.innerHTML = press(text);
  fitPress(node.firstChild, size, floor, room);
}
function teams() { return pair(val('f9'), val('f10'), val('f11'), val('f12')); }
function paintBug() {
  var c = teams();
  for (var s = 0; s < 2; s += 1) {
    dress(el('side' + (s + 1)), c[s]);
    el('edge' + (s + 1)).style.background = weave(c[s], 13);
    letters(el('much' + (s + 1)), val(s ? 'f3' : 'f1') || '0', 60, 34, 84);
    var short = el('short' + (s + 1));
    short.textContent = val(s ? 'f2' : 'f0');
    fit(short, 64, 32);
  }
  paintClocks();
}

// The next half: the clock takes the time that the button carries, and waits for Start clock.
function bugHalf() { matchClockSent = null; matchClockUpdate('f5', el('f5').textContent); paintBug(); }

// ---- A goal: the team's colour rolls over the bug with the word on it, and the new score lands ----
var shout = null;
function goal(side) {
  paintBug();
  if (shout) { shout.kill(); }
  gsap.killTweensOf('#shout, #word, .much');
  gsap.set('#shout', { clearProps: 'clipPath,visibility,opacity' });
  gsap.set('.much', { clearProps: 'transform' });
  shout = gsap.timeline();
  var c = teams()[side];
  dress(el('shout'), c);
  el('shout').style.background = weave(c, 53);
  if (val('f14')) {
    letters(el('word'), val('f14'), 62, 30, 560);
    shout.fromTo('#shout', { autoAlpha: 1, clipPath: side ? 'inset(0% 0% 0% 100%)' : 'inset(0% 100% 0% 0%)' }, { clipPath: 'inset(0% 0% 0% 0%)', duration: 0.35, ease: 'power3.out' }, 0)
      .fromTo('#word .press', { y: 90 }, { y: 0, duration: 0.35, ease: 'back.out(1.8)' }, 0.25)
      .fromTo('#word', { y: 0 }, { y: -12, duration: 0.14, yoyo: true, repeat: 5, ease: 'power2.out' }, 0.8)
      .to('#shout', { clipPath: side ? 'inset(0% 100% 0% 0%)' : 'inset(0% 0% 0% 100%)', duration: 0.35, ease: 'power3.in' }, 2.4).set('#shout', { autoAlpha: 0 }, 2.76);
  }
  shout.fromTo('#much' + (side + 1), { scale: 1.8, transformOrigin: '50% 50%' }, { scale: 1, duration: 0.45, ease: 'back.out(1.6)' }, val('f14') ? 2.7 : 0);
}
function goalOne() { goal(0); }
function goalTwo() { goal(1); }
function goalOff() {
  if (shout) { shout.progress(1).kill(); shout = null; }
  gsap.set('#shout', { autoAlpha: 0 });
}

// ---- What SPX and NoaCG call ----
function update(data) {
  var fields = typeof data === 'string' ? JSON.parse(data) : data;
  for (var key in fields) {
    if (!/^f\d+$/.test(key) || !el(key)) { continue; }
    var raw = fields[key] === null ? '' : String(fields[key]);
    el(key).textContent = raw;
    matchClockUpdate(key, raw);
  }
  paintBug();
}
function play() { goalOff(); paintBug(); return buildInTimeline(); }
function stop() { goalOff(); return buildOutTimeline(); }
function next() { return typeof revealNextStep === 'function' ? revealNextStep() : null; }
whenPageReady(function () {
  paintBug();
  gsap.ticker.add(paintClocks);
});
whenFontsReady(function () { whenPageReady(function () { ['much1', 'much2', 'word', 'break'].forEach(function (id) { el(id).__shown = null; }); paintBug(); }); });
