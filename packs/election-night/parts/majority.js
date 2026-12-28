// ---- Parties together ----
// The parties that are named, by short name or whole name, once each. A name that no party has is null:
// a sum with one party missing would be wrong, so nothing changes until it is corrected.
function electionTogether(rows) {
  var out = [];
  var names = electionText('together').split(/[,+;\n]/).map(electionTrim).filter(Boolean);
  for (var i = 0; i < names.length; i++) {
    var want = names[i].toLowerCase();
    var party = rows.filter(function (row) { return row.short.toLowerCase() === want; })[0] || rows.filter(function (row) { return row.name.toLowerCase() === want; })[0];
    if (!party) return null;
    if (out.indexOf(party) < 0) out.push(party);
  }
  return out;
}
function electionBuild() {
  electionCount();
  var chart = electionPart('chart');
  var parties = electionParties();
  var picked = electionKeep('together', electionTogether(parties), electionText('heading')) || [];
  // The seats of now, also when the choice is the last good one.
  var rows = picked.map(function (one) { return parties.filter(function (party) { return party.key === one.key; })[0]; }).filter(Boolean);
  var everyone = parties.reduce(function (sum, party) { return sum + (party.seats || 0); }, 0);
  // Without the seats of the hall nobody knows what a majority is: the seats given so far are not it.
  var hall = electionHallSeats(parties);
  var all = Math.max(hall || 0, everyone);
  var need = Math.floor(all / 2) + 1;
  var sum = rows.reduce(function (n, party) { return n + (party.seats || 0); }, 0);
  var scale = 1200 / Math.max(all, 1);
  // The rest of the hall stands pale on the other side.
  var rest = parties.filter(function (party) { return rows.indexOf(party) < 0 && party.seats; });
  chart.style.display = all ? '' : 'none';
  var slots = electionSlots(rows, 64);
  var figure = Math.max(20, Math.min(64, slots.wide * 0.34)) * electionType();
  chart.innerHTML = '<div class="@-sum"><span class="@-num @-total"></span><span class="@-num @-all">' + (hall && rows.length ? '/ ' + all : '') + '</span></div><div class="@-bed"></div>' +
    '<div class="@-goal" style="left:' + (64 + need * scale - 4) + 'px;display:' + (hall ? 'block' : 'none') + '"></div>' +
    rows.map(function (party) {
      var paint = electionPaint(party.colour);
      return '<div class="@-bar' + paint.edge + '" style="' + paint.style + '"></div>';
    }).join('') +
    rows.map(function (party) { return '<div class="@-slot"><div class="@-above" style="left:' + -slots.wide / 2 + 'px;width:' + slots.wide + 'px"><span class="@-num" style="font-size:' + figure + 'px"></span></div>' + electionFoot(party, slots.wide - 8) + '</div>'; }).join('');
  rest.forEach(function (party) {
    var paint = electionPaint(party.colour);
    var other = document.createElement('div');
    other.className = '@-other';
    other.setAttribute('style', paint.style);
    other.innerHTML = '<i></i><span>' + electionEsc(party.short) + '</span>';
    chart.appendChild(other);
  });
  var over = electionFeet(chart, slots.wide - 8);
  chart.firstChild.style.transform = 'scale(' + (1 - over / 320) + ')';
  // The words of the line stand on the side with more room.
  var words = electionPart('goal-words');
  var at = hall ? 64 + need * scale : -9999;
  words.style.display = hall ? '' : 'none';
  words.style.left = '64px';
  words.style.width = '1200px';
  electionPart('goal-number').textContent = need;
  electionPart('goal-text').textContent = electionText('majorityWords');
  words.style.paddingLeft = '0';
  words.style.paddingRight = 1200 - need * scale + 24 + 'px';
  var fits = function () { return words.offsetHeight <= 60; };
  electionShrink(words, 34 * electionType(), fits);
  if (!fits()) { words.style.paddingRight = '0'; electionShrink(words, 34 * electionType(), fits); }
  electionMark('sum', { n: sum }, function (now) { electionPart('total').textContent = rows.length ? Math.round(now.n) : ''; }, { n: 0 });
  var from = 0;
  rows.forEach(function (party, i) {
    var bar = chart.children[i + 3];
    var slot = chart.children[i + 3 + rows.length];
    var wide = (party.seats || 0) * scale;
    electionMark(party.key, { from: 64 + from, wide: wide, x: slots.x(i), n: party.seats }, function (now) {
      bar.style.left = now.from + 'px';
      bar.style.width = now.wide + 'px';
      slot.style.left = now.x + 'px';
      slot.firstChild.firstChild.textContent = now.n === undefined ? '\u2013' : Math.round(now.n);
    }, { from: 64 + from, wide: 0, x: slots.x(i), n: 0 });
    from += wide;
  });
  var right = 1264;
  rest.forEach(function (party, i) {
    var other = chart.children[3 + 2 * rows.length + i];
    var word = other.children[1];
    var wide = party.seats * scale;
    right -= wide;
    // Where the line of the majority crosses it, the name stands on the larger side of the line.
    var before = Math.min(wide, Math.max(0, at - 8 - right));
    var after = Math.min(wide, Math.max(0, right + wide - at - 8));
    var crossed = before > 0 && after > 0;
    var room = (crossed ? Math.max(before, after) : wide) - 10;
    other.style.paddingLeft = crossed && after > before ? wide - after + 'px' : '0';
    other.style.paddingRight = crossed && after <= before ? wide - before + 'px' : '0';
    other.style.width = wide + 'px';
    word.style.display = '';
    electionShrink(word, 26 * electionType(), function () { return word.offsetWidth <= room; });
    // A name that its place is too narrow for is left out: the numbers do not need it.
    if (parseFloat(word.style.fontSize) < 24 || word.offsetWidth > room) word.style.display = 'none';
    electionMark('rest ' + party.key, { x: right, wide: wide }, function (now) { other.style.left = now.x + 'px'; other.style.width = now.wide + 'px'; });
  });
  var yes = sum >= need;
  var line = document.getElementById(FIELD.enough);
  var other = document.getElementById(FIELD.short);
  // Nothing is missing before a party is chosen, or while the seats of one are not given.
  var known = rows.length && rows.every(function (party) { return party.seats !== undefined; });
  line.parentNode.parentNode.style.display = hall && rows.length && yes ? '' : 'none';
  other.parentNode.parentNode.parentNode.style.display = hall && known && !yes ? '' : 'none';
  electionPart('missing').textContent = need - sum;
}
