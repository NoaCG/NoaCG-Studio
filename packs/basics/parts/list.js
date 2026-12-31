// Each line is a row. A "|" splits it: what stands before goes in a column of its own.
function basicsRows() {
  var box = document.getElementById('list-rows');
  var rows = document.getElementById('f1').textContent.split('\n').filter(function (row) { return row.replace(/[\s|]+/g, ''); }).slice(0, 8);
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
  // Too much for the panel: smaller letters first, then a wider panel.
  var panel = box.closest('.list');
  panel.classList.remove('is-wide');
  box.style.fontSize = '';
  var size = parseFloat(getComputedStyle(box).fontSize);
  var least = 20;
  while (size > least && box.offsetHeight > 690) { size -= 1; box.style.fontSize = size + 'px'; }
  if (box.offsetHeight > 690) panel.classList.add('is-wide');
}
// The rows have 690 and the heading what is left above them.
function basicsAfter(root) { basicsStay(root.querySelector('.list-top'), 180); }
