var basicsOver = [];               // the field with more in it than there is room for
function noacgTextOverflow() { return basicsOver.slice(); }

// Each line is a row. A "|" splits it: what stands before goes in a column of its own.
function basicsRows() {
  var box = document.getElementById('list-rows');
  var rows = document.getElementById('f1').textContent.split('\n').filter(function (row) { return row.replace(/[\s|]+/g, ''); });
  var typed = rows.length;
  rows = rows.slice(0, 100);         // never that many fit
  box.parentNode.classList.toggle('is-empty', !rows.length);
  box.textContent = '';
  for (var i = 0; i < rows.length; i++) {
    var cells = rows[i].split('|');
    var row = document.createElement('div');
    row.className = 'list-row';
    if (cells.length > 1) {
      var time = document.createElement('span');
      time.className = 'list-time';
      time.textContent = cells.shift().trim();
      row.appendChild(time);
    }
    var text = document.createElement('span');
    text.textContent = cells.join('|').trim();
    row.appendChild(text);
    box.appendChild(row);
  }
  // Too much for the panel: a little smaller, then a wider panel, then smaller again. A word that is broken
  // in the middle counts as too much, but one word never makes all the rows tiny.
  var panel = box.closest('.list');
  panel.classList.remove('is-wide', 'is-tight');
  box.style.fontSize = '';
  var full = parseFloat(getComputedStyle(box).fontSize);
  var size = full;
  function broken() {
    var cells = box.querySelectorAll('span');
    for (var i = 0; i < cells.length; i++) if (basicsSplit(cells[i])) return true;
    return false;
  }
  function crowded() { return box.offsetHeight > 690 || broken(); }
  function smaller(share, still) { while (size > share * full && still()) { size -= 1; box.style.fontSize = size + 'px'; } }
  function high() { return box.offsetHeight > 690; }
  smaller(0.79, crowded);
  if (crowded()) {
    var split = broken();
    box.style.fontSize = '';
    var narrow = box.offsetHeight;
    panel.classList.add('is-wide');
    // Short lines gain nothing from a wider panel.
    if (split || box.offsetHeight < narrow) size = full; else panel.classList.remove('is-wide');
    box.style.fontSize = size + 'px';
    smaller(0.69 * basicsPlain(1), crowded);
    if (high()) { panel.classList.add('is-tight'); smaller(0.37 * basicsPlain(1), high); }
  }
  // Nothing leaves without a word: NoaCG's control page is told of letters that got too small, of a word that is
  // broken still, and of lines without room.
  while (high()) box.removeChild(box.lastChild);
  basicsOver = size < 0.52 * basicsPlain(full) || box.childNodes.length < typed || broken() ? ['f1'] : [];
}
