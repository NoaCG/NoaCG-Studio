// The score bug. Unlike the rest of the set it is played with buttons: goals, the clock and up to two
// penalties for each team. Its clocks are NoaCG's own match clock and four penalty clocks beside it.
// Fields: f0 short 1, f1 score 1, f2 short 2, f3 score 2, f4 period, f5 clock, f6 f7 penalties 1,
// f8 f9 penalties 2, f10 f11 colours, f12 names of the periods, f13 power play, f14 goal word.

// ---- The penalty clocks: each is the seconds left and, while it runs, when that was true ----
var PENALTY = ['f6', 'f7', 'f8', 'f9'];
var pens = [];
for (var pi = 0; pi < 4; pi += 1) { pens.push({ left: 0, at: null, sent: null }); }
function penSeconds(text) {
  var parts = trim(text).split(':');
  var n = parts.length > 1 ? (parseInt(parts[0], 10) || 0) * 60 + (parseInt(parts[1], 10) || 0) : parseInt(parts[0], 10) || 0;
  return Math.max(0, n);
}
function penLeft(p, now) { return Math.max(0, p.at === null ? p.left : p.left - Math.max(0, now - p.at) / 1000); }
// A value from NoaCG: "1:32" as typed, "1:32@1766500000000/0:00/2:00" running since then, or
// "1:32@p700/..." held 700 ms into that second. The same plain time again is a resend, not a change.
function penRead(i, raw) {
  var p = pens[i];
  var at = String(raw).indexOf('@');
  if (at < 0) {
    if (trim(raw) === p.sent) { return; }
    p.sent = trim(raw);
    p.left = penSeconds(raw);
    p.at = matchClockAt !== null && p.left ? Date.now() : null;
    return;
  }
  var slot = String(raw).slice(at + 1).split('/');
  var part = /^p(\d{1,3})$/.exec(slot[0]);
  var since = /^\d+$/.test(slot[0]) ? parseInt(slot[0], 10) : 0;
  p.left = Math.max(0, penSeconds(String(raw).slice(0, at)) - (part ? parseInt(part[1], 10) / 1000 : 0));
  p.at = since > 0 && p.left ? since : null;
  p.sent = slot[2] === undefined ? p.sent : slot[2];
}
function penRun() {
  var now = Date.now();
  for (var i = 0; i < 4; i += 1) { if (pens[i].left && pens[i].at === null) { pens[i].at = now; } }
}
function penHold(now) {
  for (var i = 0; i < 4; i += 1) {
    if (pens[i].at !== null) { pens[i].left = penLeft(pens[i], typeof now === 'number' ? now : Date.now()); pens[i].at = null; }
  }
}
// A penalty button: the time it carries waits for Start clock, as the referee's does.
function penPress(i) {
  var p = pens[i];
  p.sent = trim(el(PENALTY[i]).textContent);
  p.left = penSeconds(p.sent);
  p.at = null;
  paintBug();
}
function pressPenalty1() { penPress(0); }
function pressPenalty2() { penPress(1); }
function pressPenalty3() { penPress(2); }
function pressPenalty4() { penPress(3); }

// ---- The match clock's presses ----
function bugStart() { startMatchClock(); penRun(); paintBug(); }
function bugStop() { stopMatchClock(); penHold(); paintBug(); }
function bugReset() { resetMatchClock(); penHold(); paintBug(); }

// ---- What is shown ----
function digits(text) { return String(text).split('').map(function (d) { return '<i' + (/\d/.test(d) ? '' : ' class="dot"') + '>' + d + '</i>'; }).join(''); }
function mmss(s) { return Math.floor(s / 60) + ':' + (s % 60 < 10 ? '0' : '') + s % 60; }
function put(node, html) { if (node.__shown !== html) { node.__shown = html; node.innerHTML = html; } }
var zeroAt = null;
function clockText(now) {
  if (matchClockDown()) {
    // The last minute counts in tenths.
    var ms = matchClockBase * 1000 - (matchClockAt === null ? matchClockPart : now - matchClockAt);
    if (ms <= 0) { return '0:00'; }
    if (ms < 60000) { return Math.floor(ms / 1000) + '.' + Math.floor(ms % 1000 / 100); }
  }
  return mmss(matchClockValue(now));
}
function paintClocks() {
  var now = Date.now();
  // A penalty stops with the period, also when nobody pressed Stop.
  if (matchClockDown() && matchClockAt !== null) { zeroAt = matchClockAt + matchClockBase * 1000; }
  if (zeroAt !== null && matchClockAt === null) { penHold(Math.min(now, zeroAt)); zeroAt = null; }
  put(el('digits'), digits(clockText(now)));
  el('digits').parentNode.className = 'time' + (matchClockDown() && matchClockValue(now) === 0 ? ' end' : '');
  var times = [[], []];
  for (var i = 0; i < 4; i += 1) { var left = Math.ceil(penLeft(pens[i], now)); if (left > 0) { times[i < 2 ? 0 : 1].push(left); } }
  // How many play in overtime differs from league to league, so no numbers there.
  var overtime = parseInt(val('f4'), 10) > 3;
  for (var s = 0; s < 2; s += 1) {
    var mine = times[s].sort(function (a, b) { return a - b; });
    var more = times[1 - s].length - mine.length;
    var html = mine.map(function (t) { return '<span>' + digits(mmss(t)) + '</span>'; }).join('');
    var kind = mine.length ? 'box' : '';
    if (!mine.length && more > 0) {
      kind = 'play';
      html = '<span>' + esc(val('f13')) + '</span>' + (overtime ? '' : '<b>5\u2013' + (5 - times[1 - s].length) + '</b>');
    }
    hang(el('tab' + (s + 1)), kind, html);
  }
}
// A tab drops out from under its team, and goes back up when it is over.
function hang(tab, kind, html) {
  var was = tab.__kind || '';
  if (kind) { put(tab, html); tab.className = 'tab ' + kind; }
  if (kind === was) { return; }
  tab.__kind = kind;
  gsap.killTweensOf(tab);
  if (kind && !was) { gsap.fromTo(tab, { y: -56, autoAlpha: 1 }, { y: 0, duration: 0.35, ease: 'power3.out' }); }
  if (!kind) { gsap.to(tab, { y: -56, duration: 0.3, ease: 'power2.in', onComplete: function () { gsap.set(tab, { autoAlpha: 0 }); } }); }
}
function letters(node, text, size, floor, room) {
  if (node.__shown === text) { return false; }
  node.__shown = text;
  node.innerHTML = twill(text);
  fitTwill(node.firstChild, size, floor, room);
  return true;
}
function periodName() {
  var names = val('f12').split(',');
  var n = val('f4');
  return /^\d+$/.test(n) && names[parseInt(n, 10) - 1] !== undefined ? trim(names[parseInt(n, 10) - 1]) : n;
}
function paintBug() {
  var c = pair(val('f10'), val('f11'));
  for (var s = 0; s < 2; s += 1) {
    wear(el('side' + (s + 1)), c[s]);
    letters(el('much' + (s + 1)), val(s ? 'f3' : 'f1') || '0', 100, 50, 96);
    letters(el('short' + (s + 1)), val(s ? 'f2' : 'f0'), 80, 36, 140);
  }
  el('period').textContent = periodName();
  fit(el('period'), 42, 24);
  paintClocks();
}

// ---- A goal: the team's cloth is drawn over the bug with the word on it, and the new score lands ----
var shout = null;
function goal(side) {
  paintBug();
  if (shout) { shout.kill(); }
  gsap.killTweensOf('#shout, #word, .much');
  gsap.set('#shout', { clearProps: 'clipPath,visibility,opacity' });
  gsap.set('.much', { clearProps: 'transform' });
  shout = gsap.timeline();
  var c = pair(val('f10'), val('f11'))[side];
  wear(el('shout'), c);
  if (val('f14')) {
    letters(el('word'), val('f14'), 104, 50, 560);
    shout.fromTo('#shout', { autoAlpha: 1, clipPath: side ? 'inset(0% 0% 0% 100%)' : 'inset(0% 100% 0% 0%)' }, { clipPath: 'inset(0% 0% 0% 0%)', duration: 0.35, ease: 'power3.out' }, 0);
    for (var i = 0; i < 4; i += 1) { shout.fromTo('#word', { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.01 }, 0.3 + i * 0.4).to('#word', { autoAlpha: i < 3 ? 0 : 1, duration: 0.01 }, 0.58 + i * 0.4); }
    shout.to('#shout', { clipPath: side ? 'inset(0% 100% 0% 0%)' : 'inset(0% 0% 0% 100%)', duration: 0.35, ease: 'power3.in' }, 2.4).set('#shout', { autoAlpha: 0 }, 2.76);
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
    if (PENALTY.indexOf(key) >= 0) { penRead(PENALTY.indexOf(key), raw); }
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
whenFontsReady(function () { whenPageReady(function () { ['short1', 'short2', 'much1', 'much2', 'word'].forEach(function (id) { el(id).__shown = null; }); paintBug(); }); });
