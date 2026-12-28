// ---- Up and down from last time ----
function electionBuild() {
  electionCount();
  var chart = electionPart('chart');
  var rows = electionOrder(electionParties().filter(function (party) { return party.gain !== undefined; }), function (p) { return p.gain; });
  var slots = electionSlots(rows);
  var bar = Math.min(150, slots.wide * 0.7);
  var figure = Math.max(20, Math.min(60, slots.wide * 0.32)) * electionType();
  var up = Math.max.apply(null, rows.map(function (p) { return p.gain; }).concat(0));
  var down = Math.max.apply(null, rows.map(function (p) { return -p.gain; }).concat(0));
  chart.innerHTML = '<div class="@-line"></div>' + rows.map(function (party) {
    var paint = electionPaint(party.colour);
    return '<div class="@-slot"><div class="@-bar' + paint.edge + '" style="' + paint.style + 'left:' + -bar / 2 + 'px;width:' + bar + 'px"></div><div class="@-above" style="left:' + -slots.wide / 2 + 'px;width:' + slots.wide + 'px"><span class="@-num" style="font-size:' + figure + 'px"></span></div>' + electionFoot(party, slots.wide - 8) + '</div>';
  }).join('');
  var over = electionFeet(chart, slots.wide - 8);
  // The figures stand past the ends of the columns, so both ends keep room for one.
  var scale = (510 - over) / Math.max(20, up + down);
  var zero = up + down ? 176 + Math.max(up, 0) * scale : 400 - over / 2;
  electionMark('zero', { y: zero }, function (now) { chart.firstChild.style.top = now.y - 2 + 'px'; });
  rows.forEach(function (party, i) {
    var slot = chart.children[i + 1];
    var column = slot.children[0];
    var above = slot.children[1];
    electionMark(party.key, { x: slots.x(i), y: zero, high: party.gain * scale, n: party.gain }, function (now) {
      slot.style.left = now.x + 'px';
      column.style.top = now.y - Math.max(now.high, 0) + 'px';
      column.style.height = Math.abs(now.high) + 'px';
      above.style.top = (now.high < 0 ? now.y - now.high + 16 : now.y - now.high - 16 - figure) + 'px';
      above.children[0].textContent = electionSigned(Math.round(now.n), electionTenths);
    }, { x: slots.x(i), y: zero, high: 0, n: 0 });
  });
}
