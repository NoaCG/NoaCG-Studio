// Each line is a row. A "|" splits it: what stands before goes in a column of its own.
function basicsRows() {
  var box = document.getElementById('list-rows');
  var rows = document.getElementById('f1').textContent.split('\n').filter(function (row) { return row.replace(/[\s|]+/g, ''); });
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
  // Too much for the panel: a little smaller, then a wider panel, then smaller again.
  var panel = box.closest('.list');
  panel.classList.remove('is-wide', 'is-tight');
  box.style.fontSize = '';
  var most = parseFloat(getComputedStyle(box).fontSize);
  var size = most;
  function high(least) {
    while (size > least && box.offsetHeight > 690) { size -= 1; box.style.fontSize = size + 'px'; }
    return box.offsetHeight > 690;
  }
  if (high(30)) {
    box.style.fontSize = '';
    var narrow = box.offsetHeight;
    panel.classList.add('is-wide');
    // Short lines gain nothing from a wider panel.
    if (box.offsetHeight < narrow) size = most; else panel.classList.remove('is-wide');
    box.style.fontSize = size + 'px';
    if (high(26)) { panel.classList.add('is-tight'); high(14); }
  }
  // Nothing leaves without a word: the control page is told of letters that got too small, and of lines without room.
  while (box.offsetHeight > 690) box.removeChild(box.lastChild);
  if (size < 20 || box.childNodes.length < rows.length) basicsOver.push('f1');
}
// The rows have 690 and the heading what is left above them.
function basicsAfter(root) { basicsStay(root.querySelector('.list-top'), 180); }
