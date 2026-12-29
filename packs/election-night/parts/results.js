// ---- The columns ----
function electionBuild() {
  electionCount();
  var chart = electionPart('chart');
  var rows = electionOrder(electionParties(), function (p) { return p.size; });
  var slots = electionSlots(rows);
  var bar = Math.min(150, slots.wide * 0.7);
  var figure = Math.max(20, Math.min(66, slots.wide * 0.39)) * electionType();
  var small = Math.max(20, Math.min(30, slots.wide * 0.2) * electionType());
  chart.innerHTML = '<div class="@-line" ></div>' + rows.map(function (party) {
    var paint = electionPaint(party.colour);
    return '<div class="@-slot"><div class="@-bar' + paint.edge + '" style="' + paint.style + 'left:' + -bar / 2 + 'px;width:' + bar + 'px"></div><div class="@-above" style="left:' + -slots.wide / 2 + 'px;width:' + slots.wide + 'px"><span class="@-num" style="font-size:' + figure + 'px"></span><span class="@-num @-diff @-dim" style="font-size:' + small + 'px"></span></div>' + electionFoot(party, slots.wide - 8) + '</div>';
  }).join('');
  var base = 770 - electionFeet(chart, slots.wide - 8);
  chart.firstChild.style.top = base + 'px';
  // The top of the scale is the next full five, so a small change does not redraw every column.
  var most = rows.reduce(function (top, party) { return Math.max(top, party.exact || 0); }, 0);
  var scale = (base - 210) / Math.max(5, Math.ceil(most / 5) * 5);
  var changes = false;
  rows.forEach(function (party, i) {
    var slot = chart.children[i + 1];
    var column = slot.children[0];
    var above = slot.children[1];
    if (party.gain !== undefined) changes = true;
    electionMark(party.key, { x: slots.x(i), high: (party.exact || 0) * scale, n: party.tenths, gain: party.gain }, function (now) {
      slot.style.left = now.x + 'px';
      column.style.top = base - now.high + 'px';
      column.style.height = now.high + 'px';
      above.style.bottom = 1080 - base + now.high + 14 + 'px';
      above.children[0].textContent = now.n === undefined ? '\u2013' : electionTenths(Math.round(now.n));
      above.children[1].textContent = now.gain === undefined ? '' : electionSigned(Math.round(now.gain), electionTenths);
    }, { x: slots.x(i), high: 0, n: 0, gain: party.gain });
  });
  electionPart('since').parentNode.style.display = changes ? '' : 'none';
}
