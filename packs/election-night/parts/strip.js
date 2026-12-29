// ---- The strip ----
function electionBuild() {
  var band = electionPart('band');
  var rows = electionOrder(electionParties(), function (p) { return p.size; });
  var counted = electionCounted();
  var figure = electionPart('counted');
  figure.style.display = counted ? '' : 'none';
  electionPart('lead').style.display = counted || electionText('heading') ? '' : 'none';
  // Written before anything is measured, and it keeps that width while it counts up.
  figure.style.width = '';
  figure.textContent = counted ? electionCountText(counted.tenths) : '';
  if (counted) figure.style.width = Math.ceil(figure.getBoundingClientRect().width) + 1 + 'px';
  if (counted) electionMark('count', { n: counted.tenths }, function (now) { figure.textContent = electionCountText(Math.round(now.n)); });
  band.innerHTML = rows.map(function (party) {
    var paint = electionPaint(party.colour);
    return '<div class="@-cell"><div class="@-short' + paint.edge + '" style="' + paint.style + '"><span>' + electionEsc(party.short) + '</span></div><div class="@-num @-share"></div></div>';
  }).join('');
  band.style.display = rows.length ? '' : 'none';
  electionStripRows = rows;
}
var electionStripRows = [];
// The heading is measured first: what it leaves is shared by the parties.
function electionAfter() {
  var band = electionPart('band');
  var cells = band.children;
  var rows = electionStripRows;
  var slot = band.clientWidth / Math.max(rows.length, 1);
  var high = band.clientHeight;
  var stacked = slot < 170;
  band.classList.toggle('is-stacked', stacked);
  var size = Math.max(20, Math.min(40, stacked ? slot * 0.32 : slot * 0.2) * electionType());
  rows.forEach(function (party, i) {
    var cell = cells[i];
    var name = cell.children[0];
    var share = cell.children[1];
    cell.style.width = slot + 'px';
    share.style.fontSize = size + 'px';
    electionShrink(name.firstChild, Math.max(20, Math.min(32, size * 0.85)), function (el) { return el.scrollWidth <= name.clientWidth - 8 && el.offsetHeight <= (stacked ? high * 0.46 : high - 8); });
    electionMark(party.key, { x: i * slot, n: party.tenths }, function (now) {
      cell.style.left = now.x + 'px';
      share.textContent = now.n === undefined ? '\u2013' : electionTenths(Math.round(now.n));
    }, { x: i * slot, n: 0 });
  });
}
