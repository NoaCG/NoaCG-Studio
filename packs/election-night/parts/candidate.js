// ---- One candidate ----
function electionBuild() {
  var root = document.querySelector(ROOT);
  root.setAttribute('style', (root.getAttribute('style') || '').replace(/--party:[^;]*;?\s*/, ''));
  root.style.setProperty('--party', electionColour(electionText('colour')));
  var votes = electionKeep('votes', electionWhole(electionText('votes')));
  var figure = electionPart('votes');
  figure.parentNode.style.display = votes === undefined ? 'none' : '';
  if (votes !== undefined) electionMark('votes', { n: votes }, function (now) { figure.textContent = electionGrouped(Math.round(now.n)); });
  electionPart('low').style.display = electionText('about') || votes !== undefined ? '' : 'none';
  electionPart('elected').style.display = electionText('elected') ? '' : 'none';
  var number = document.getElementById(FIELD.number);
  var picture = electionPart('photo').classList.contains('has-image');
  electionPart('circle').style.display = picture || electionText('number') ? '' : 'none';
  number.style.display = picture ? 'none' : '';
  electionShrink(number, 78 * electionType() * electionScale(), function () { number.style.overflowWrap = 'normal'; var whole = number.scrollWidth <= number.clientWidth; number.style.overflowWrap = ''; return whole && number.offsetHeight <= 116 * electionScale(); });
}
function electionScale() { return Number(getComputedStyle(document.querySelector(ROOT)).getPropertyValue('--scale')) || 1; }
