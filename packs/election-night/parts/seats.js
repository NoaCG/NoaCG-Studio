// ---- The seats ----
// So many rows that the rings are as large as they can be, and in each row its share of the seats.
function electionHall(count, outer, inner) {
  var best = null;
  for (var rows = 1; rows <= 16; rows++) {
    var radii = [];
    var sum = 0;
    for (var i = 0; i < rows; i++) { radii.push(rows === 1 ? (outer + inner) / 2 : inner + (outer - inner) * i / (rows - 1)); sum += radii[i]; }
    var pitch = Math.min(rows === 1 ? outer - inner : (outer - inner) / (rows - 1), Math.PI * sum / Math.max(count, 1));
    if (!best || pitch > best.pitch) best = { pitch: pitch, radii: radii, sum: sum };
  }
  var left = count;
  var shares = best.radii.map(function (radius, i) { var share = count * radius / best.sum; var whole = Math.floor(share); left -= whole; return { i: i, n: whole, rest: share - whole }; });
  shares.slice().sort(function (a, b) { return (b.rest - a.rest) || (b.i - a.i); }).slice(0, left).forEach(function (row) { row.n++; });
  var seats = [];
  shares.forEach(function (row) {
    for (var k = 0; k < row.n; k++) {
      var turn = row.n === 1 ? 0.5 : k / (row.n - 1);
      seats.push({ turn: turn, x: -Math.cos(turn * Math.PI) * best.radii[row.i], y: -Math.sin(turn * Math.PI) * best.radii[row.i], radius: best.radii[row.i] });
    }
  });
  seats.sort(function (a, b) { return (a.turn - b.turn) || (b.radius - a.radius); });
  return { seats: seats, size: Math.min(best.pitch * 0.45, 36) };
}
function electionBuild() {
  electionCount();
  var chart = electionPart('chart');
  // In the hall the parties sit in the order of the table, from left to right.
  var rows = electionParties();
  var taken = rows.reduce(function (sum, party) { return sum + (party.seats || 0); }, 0);
  var given = electionHallSeats(rows);
  var all = Math.max(given || 0, taken);
  // A larger hall is drawn with 1000 rings, and each party has its share of them.
  var drawn = Math.min(1000, all);
  var hall = electionHall(drawn, 530, drawn > 24 ? 250 : 330);
  var owners = hall.seats.map(function (seat, i) {
    var number = Math.floor((i + 0.5) * all / drawn);
    for (var k = 0; k < rows.length; k++) { number -= rows[k].seats || 0; if (number < 0) return rows[k].colour; }
  });
  var rings = hall.seats.map(function (seat, i) {
    var at = ' cx="' + seat.x.toFixed(1) + '" cy="' + seat.y.toFixed(1) + '"';
    if (!owners[i]) return '<circle class="@-free"' + at + ' r="' + (hall.size * 0.9).toFixed(1) + '" stroke-width="' + (hall.size * 0.2).toFixed(1) + '"/>';
    return '<circle' + at + ' r="' + hall.size.toFixed(1) + '" fill="' + owners[i] + '"' + (electionPaint(owners[i]).edge ? ' stroke="currentColor" stroke-width="3"' : '') + '/>';
  }).join('');
  var slots = electionSlots(rows);
  var figure = Math.max(20, Math.min(64, slots.wide * 0.34)) * electionType();
  var small = Math.max(20, Math.min(30, slots.wide * 0.19) * electionType());
  chart.innerHTML = '<svg class="@-hall" width="1200" height="620" viewBox="-600 -580 1200 620" aria-hidden="true">' + rings + '</svg>' + rows.map(function (party) {
    return '<div class="@-slot"><div class="@-above" style="left:' + -slots.wide / 2 + 'px;width:' + slots.wide + 'px"><span class="@-pair"><span class="@-num" style="font-size:' + figure + 'px"></span><span class="@-num @-diff @-dim" style="font-size:' + small + 'px"></span></span></div>' + electionFoot(party, slots.wide - 8) + '</div>';
  }).join('');
  var over = electionFeet(chart, slots.wide - 8);
  var hallScale = 'scale(' + (1 - over / 620) + ')';
  chart.firstChild.style.transform = hallScale;
  electionPart('middle').style.transform = hallScale;
  electionPart('need').textContent = given ? Math.floor(all / 2) + 1 : '';
  // Long words under the number get some of its height.
  electionPart('need').style.fontSize = electionText('majority').length > 60 ? '80px' : '';
  // Without the seats of the hall nobody knows what a majority is.
  electionPart('middle').style.display = given ? '' : 'none';
  var changes = false;
  rows.forEach(function (party, i) {
    var slot = chart.children[i + 1];
    var pair = slot.children[0].firstChild;
    if (party.moved !== undefined) changes = true;
    electionMark(party.key, { x: slots.x(i), n: party.seats, moved: party.moved }, function (now) {
      slot.style.left = now.x + 'px';
      pair.children[0].textContent = now.n === undefined ? '\u2013' : Math.round(now.n);
      pair.children[1].textContent = now.moved === undefined ? '' : electionSigned(Math.round(now.moved), electionPlain);
    }, { x: slots.x(i), n: 0, moved: party.moved });
  });
  electionPart('since').parentNode.style.display = changes ? '' : 'none';
}
