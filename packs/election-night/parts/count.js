// ---- The mark in the corner ----
function electionBuild() {
  var counted = electionCounted();
  var fill = electionPart('fill');
  var figure = electionPart('figure');
  if (counted) electionMark('count', { n: counted.tenths, full: counted.exact }, function (now) { fill.style.strokeDashoffset = 100 - now.full; figure.textContent = electionCountText(Math.round(now.n)); });
  // The word belongs to the figure.
  electionPart('left').style.display = counted ? '' : 'none';
}
