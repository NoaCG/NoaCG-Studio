// Each line of the facts is a row, five at most.
function drawRows(root) {
  root.classList.remove('is-wide');
  root.classList.remove('is-bare');
  root.classList.toggle('has-photo', !!root.querySelector('.guest-photo.has-image'));
  var box = root.querySelector('.guest-facts');
  var facts = document.getElementById('f4').textContent.split('\n').filter(function (row) { return row.trim(); }).slice(0, 5);
  box.textContent = '';
  box.classList.toggle('has-rows', facts.length > 0);
  for (var i = 0; i < facts.length; i++) {
    var row = document.createElement('div');
    row.className = 'guest-fact';
    row.textContent = facts[i].trim();
    box.appendChild(row);
  }
}
// The card ends above a name strap: the facts get smaller first, then the card gets wider.
function fitCard(root) {
  var card = root.querySelector('.guest-box');
  var facts = root.querySelector('.guest-facts');
  var lines = root.querySelectorAll('[data-rows]');
  var shrink = function (to) {
    facts.style.fontSize = '';
    var size = parseFloat(getComputedStyle(facts).fontSize);
    while (size > to && card.offsetHeight > 660) { size -= 1; facts.style.fontSize = size + 'px'; }
  };
  root.classList.toggle('is-bare', root.querySelector('.guest-words').classList.contains('is-gone'));
  shrink(25);
  if (card.offsetHeight <= 660) return;
  root.classList.add('is-wide');
  for (var i = 0; i < lines.length; i++) fitLine(lines[i]);
  shrink(20);
}
