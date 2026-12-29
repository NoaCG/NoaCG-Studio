// ---- The turnout ----
function electionBuild() {
  // Each figure belongs to its words.
  var heading = electionText('heading');
  var now = electionKeep('turnout', electionPercent(electionText('turnout')), heading);
  var last = electionKeep('last', electionPercent(electionText('last')), heading + '|' + electionText('lastWords'));
  var fill = electionPart('fill');
  var figure = electionPart('figure');
  electionPart('circle').style.display = now ? '' : 'none';
  var before = electionPart('before');
  before.style.display = last ? '' : 'none';
  if (now) electionMark('turnout', { n: now.tenths, full: now.exact }, function (at) { fill.style.strokeDashoffset = 100 - at.full; figure.textContent = electionPerCent(Math.round(at.n)); });
  // Where the ring ended last time.
  if (last) before.setAttribute('transform', 'rotate(' + last.exact * 3.6 + ' 150 150)');
  electionPart('row').style.display = last ? '' : 'none';
  electionPart('last').textContent = last ? electionPerCent(last.tenths) : '';
  var diff = electionPart('diff');
  diff.style.display = now && last ? '' : 'none';
  if (now && last) electionMark('diff', { n: now.tenths - last.tenths }, function (at) { diff.textContent = electionSigned(Math.round(at.n), electionTenths); });
}
