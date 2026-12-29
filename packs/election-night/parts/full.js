
// ---- A full screen ----
// How much is counted: the ring beside the numbers.
function electionCount() {
  var counted = electionCounted();
  electionPart('count').classList.toggle('is-empty', !counted);
  if (!counted) return;
  var fill = electionPart('fill');
  var figure = electionPart('count-figure');
  electionMark('count', { n: counted.tenths, full: counted.exact }, function (now) {
    fill.style.strokeDashoffset = 100 - now.full;
    figure.textContent = electionCountText(Math.round(now.n));
  });
}
// Long words on the left leave less room for the ring under them.
function electionAfter() {
  var ring = electionPart('count-ring');
  ring.style.width = '';
  ring.style.height = '';
  if (electionPart('count').classList.contains('is-empty')) return;
  var words = electionPart('words');
  var size = Math.max(110, Math.min(300, 300 - (words.offsetTop + words.offsetHeight + 36 - electionPart('count').offsetTop)));
  ring.style.width = size + 'px';
  ring.style.height = size + 'px';
  electionPart('count-figure').style.fontSize = size < 300 ? Math.max(24, 0.22 * size) + 'px' : '';
}
// The foot of a column: the party's ring and its whole name.
function electionFoot(party, wide) {
  var ring = Math.min(30, Math.max(20, wide * 0.17)) * electionType();
  return '<div class="@-foot" style="left:' + -wide / 2 + 'px;width:' + wide + 'px"><div class="@-badge" style="font-size:' + ring + 'px;max-width:' + wide + 'px">' + electionRing(party) + '</div><div class="@-name">' + electionEsc(party.name) + '</div></div>';
}
// Fits the feet, and says by how much the rest has to move up so that the longest name stays in the
// picture. More than eight parties with a word too long for their columns keep only their rings.
function electionFeet(chart, wide) {
  var feet = chart.querySelectorAll(ROOT + '-foot');
  var least = 60;
  var broken = false;
  var i;
  chart.classList.remove('is-short');
  for (i = 0; i < feet.length; i++) {
    var badge = feet[i].children[0];
    var name = feet[i].children[1];
    var whole = function () {
      return electionWholeWords(name, name);
    };
    electionShrink(badge, parseFloat(badge.style.fontSize), function () { var ring = badge.firstChild; return ring.offsetHeight <= 104 && ring.scrollWidth <= ring.clientWidth + 1; });
    // Every name of the chart in one size: the size that the longest needs.
    least = Math.min(least, electionShrink(name, Math.max(20, Math.min(30, Math.round(wide * 0.18)) * electionType()), function () { return whole() && name.offsetTop + name.offsetHeight <= ELECTION_FOOT; }));
    if (!whole()) broken = true;
  }
  if (broken && feet.length > 8) chart.classList.add('is-short');
  var high = 0;
  for (i = 0; i < feet.length; i++) { feet[i].children[1].style.fontSize = least + 'px'; high = Math.max(high, feet[i].offsetHeight); }
  var over = Math.min(260, Math.max(0, high - ELECTION_FOOT));
  electionPart('main').style.setProperty('--over', over + 'px');
  return over;
}
var ELECTION_FOOT = 230;
// Where each party stands: in the middle, or from `left` on.
function electionSlots(rows, left) {
  var room = 1200;
  // One long name gets all the room there is.
  var long = rows.some(function (party) { return party.name.length > 60; });
  var wide = Math.min(long ? 400 : 230, room / Math.max(rows.length, 1));
  return { wide: wide, x: function (i) { return left !== undefined && wide * rows.length < room - 40 ? left + (i + 0.5) * wide : 64 + room / 2 + (i - (rows.length - 1) / 2) * wide; } };
}
