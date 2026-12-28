// ---- The party's ring ----
function electionBuild() {
  var ring = document.getElementById(FIELD.party);
  var paint = electionPaint(electionColour(electionText('colour')));
  ring.style.setProperty('--party', electionColour(electionText('colour')));
  ring.classList.toggle(ROOT.slice(1) + '-edge', !!paint.edge);
  ring.style.display = electionText('party') ? '' : 'none';
  ring.style.fontSize = '';
  electionShrink(ring, parseFloat(getComputedStyle(ring).fontSize), function () { return ring.scrollWidth <= ring.clientWidth + 1; });
}
