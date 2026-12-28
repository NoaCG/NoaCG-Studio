// ---- One district ----
function electionBuild() {
  var counted = electionCounted();
  var figure = electionPart('counted');
  // The word belongs to the figure.
  figure.parentNode.style.display = counted ? '' : 'none';
  electionPart('head').style.display = counted || electionText('place') ? '' : 'none';
  if (counted) electionMark('count', { n: counted.tenths }, function (now) { figure.textContent = electionCountText(Math.round(now.n)); });
  var raw = electionRows('candidates');
  var shares = electionShares(raw, 3, electionWhole(electionText('all')));
  var rows = electionKeep('candidates', shares && raw.map(function (row, i) {
    return { key: row.key, at: row.at, name: row[0], short: row[1] || '', colour: electionColour(row[2]), votes: shares[i].votes, tenths: shares[i].tenths, exact: shares[i].exact, size: shares[i].size, elected: !!row[4] && !/^(no|0|false|-)$/i.test(row[4]) };
  })) || [];
  rows = electionOrder(rows, function (one) { return one.size; });
  var list = electionPart('list');
  list.parentNode.style.display = rows.length ? '' : 'none';
  list.innerHTML = rows.map(function (one) {
    var paint = electionPaint(one.colour);
    return '<div class="@-row" style="' + paint.style + '">' + (one.short ? electionRing(one) : '<div class="@-ring' + paint.edge + '" style="' + paint.style + '"></div>') +
      '<div class="@-who"><div class="@-name"><span>' + electionEsc(one.name) + (one.elected ? '\u00a0' + ELECTION_CROSS : '') + '</span></div><div class="@-bar' + paint.edge + '"></div></div>' +
      '<div class="@-numbers"><div class="@-num @-share"></div><div class="@-num @-votes @-dim"></div></div></div>';
  }).join('');
  electionDistrictRows = rows;
}
var electionDistrictRows = [];
function electionAfter() {
  var root = document.querySelector(ROOT);
  var list = electionPart('list');
  var rows = electionDistrictRows;
  root.classList.remove('is-wide');
  var high = 1080 - 160 - 186 - electionPart('head').offsetHeight - 28;
  var most = rows.reduce(function (top, one) { return Math.max(top, one.exact || 0); }, 0);
  // The widest figures are in place while the rest is measured.
  rows.forEach(function (one, i) { var figures = list.children[i].children[2].children; figures[0].textContent = one.tenths === undefined ? '\u2013' : electionPerCent(one.tenths); figures[1].textContent = one.votes === undefined ? '' : electionGrouped(one.votes); });
  var fits = function () { return list.offsetHeight <= high; };
  var size = 34 * electionType();
  electionShrink(list, size, fits);
  if (!fits()) { root.classList.add('is-wide'); electionShrink(list, size, fits); }
  rows.forEach(function (one, i) {
    var row = list.children[i];
    var bar = row.querySelector(ROOT + '-bar');
    var share = row.children[2].children[0];
    var votes = row.children[2].children[1];
    electionMark(one.key, { x: row.offsetLeft, y: row.offsetTop, wide: most ? one.exact / most * 100 : 0, n: one.tenths, votes: one.votes }, function (now, end) {
      row.style.transform = end ? '' : 'translate(' + (now.x - row.offsetLeft) + 'px,' + (now.y - row.offsetTop) + 'px)';
      bar.style.width = now.wide + '%';
      share.textContent = now.n === undefined ? '\u2013' : electionPerCent(Math.round(now.n));
      votes.textContent = now.votes === undefined ? '' : electionGrouped(Math.round(now.votes));
    }, { x: row.offsetLeft, y: row.offsetTop, wide: 0, n: 0, votes: 0 });
  });
}
