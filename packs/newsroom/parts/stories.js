
// Each line is a story. A "|" splits it: what stands before goes in a column of its own, for a time or a number.
function deskAfter() {
  var box = document.getElementById('stories-rows');
  var rows = document.getElementById('f1').textContent.split('\n').filter(function (row) { return row.replace(/[\s|]+/g, ''); }).slice(0, 8);
  deskHide('.stories .desk-sheet, .stories .desk-rule', !rows.length);
  deskHide('.stories .desk-bar', !rows.length && !deskText('f0'));
  document.querySelector('.stories .desk-bar').classList.toggle('is-bare', !deskText('f0'));
  box.textContent = '';
  for (var i = 0; i < rows.length; i++) {
    var cells = rows[i].split('|');
    var row = document.createElement('div');
    row.className = 'stories-row';
    if (cells.length > 1) {
      var first = document.createElement('span');
      first.className = 'stories-first';
      first.textContent = cells.shift().replace(/^\s+|\s+$/g, '');
      row.appendChild(first);
    }
    var text = document.createElement('span');
    text.textContent = cells.join('|').replace(/^\s+|\s+$/g, '');
    row.appendChild(text);
    box.appendChild(row);
  }
  // Too much for the column: smaller letters first, then the rows stand closer, and only then a wider
  // column, which can reach a headline on the left.
  var panel = document.querySelector('.stories');
  var whole = document.querySelector('.stories-box');
  var room = deskRoom();
  panel.classList.remove('is-wide', 'is-tight');
  var fit = function (least) {
    box.style.fontSize = '';
    var size = parseFloat(getComputedStyle(box).fontSize);
    while (size > least && whole.offsetHeight > room) { size -= 1; box.style.fontSize = size + 'px'; }
    return whole.offsetHeight <= room;
  };
  if (fit(24)) return;
  panel.classList.add('is-tight');
  if (fit(20)) return;
  panel.classList.add('is-wide');
  fit(20);
}
