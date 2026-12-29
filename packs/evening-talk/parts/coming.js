// Each line is a row. A "|" splits it: what stands before goes in a column of its own.
function drawRows(root) {
  var box = root.querySelector('.coming-rows');
  var rows = document.getElementById('f1').textContent.split('\n').filter(function (row) { return row.replace(/[\s|]+/g, ''); }).slice(0, 6);
  box.textContent = '';
  box.classList.toggle('has-rows', rows.length > 0);
  for (var i = 0; i < rows.length; i++) {
    var cells = rows[i].split('|');
    var row = document.createElement('div');
    row.className = 'coming-row';
    if (cells.length > 1) {
      var first = document.createElement('b');
      first.textContent = cells.shift().trim();
      row.appendChild(first);
    }
    var text = document.createElement('span');
    text.textContent = cells.join('|').trim();
    row.appendChild(text);
    box.appendChild(row);
  }
}
// Too much for the card: smaller letters first, then a wider card.
function fitCard(root) {
  var card = root.querySelector('.coming-box');
  var box = root.querySelector('.coming-rows');
  var shrink = function (to) {
    box.style.fontSize = '';
    var size = parseFloat(getComputedStyle(box).fontSize);
    while (size > to && card.offsetHeight > 660) { size -= 1; box.style.fontSize = size + 'px'; }
  };
  root.classList.remove('is-wide');
  shrink(28);
  if (card.offsetHeight <= 660) return;
  root.classList.add('is-wide');
  shrink(20);
}
