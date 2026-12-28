function amount(text) {
  var found = /-?\d+(?:[.,]\d+)?/.exec(text || '');
  return found ? Math.max(0, parseFloat(found[0].replace(',', '.'))) : 0;
}
function build() {
  var list = one('list');
  var rows = rowsOf('f3', 7);
  var high = rows.length > 6 ? 74 : 86;
  list.textContent = '';
  list.classList.toggle('is-empty', !rows.length);
  list.style.setProperty('--row', high + 'px');
  one('teams').classList.toggle('is-alone', !rows.length);
  // A team without a name leaves the plate of the list in its place, or nothing at all.
  var gone = ['f1', 'f2'].map(function (id) { return !val(id); });
  one('left').classList.toggle('is-blank', gone[0]);
  one('right').classList.toggle('is-blank', gone[1]);
  one('teams').classList.toggle('is-empty', gone[0] && gone[1]);
  rows.forEach(function (row) {
    var node = make('div', 'row');
    var a = amount(row[1]);
    var b = amount(row[2]);
    var left = make('div', 'value');
    left.appendChild(line('value-one', row[1] || '', 1, high - 14));
    var what = make('div', 'what');
    what.appendChild(line('label', row[0], 1, high - 14));
    var right = make('div', 'value right-value');
    right.appendChild(line('value-two', row[2] || '', 1, high - 14));
    [left, what, right].forEach(function (part) { node.appendChild(part); });
    // Each bar runs from the middle; the two share one half of the row's width.
    if (a + b > 0) {
      [a, b].forEach(function (n, i) {
        var bar = make('i', 'share ' + (i ? 'two' : 'one'));
        bar.style.width = 'calc(' + (50 * n / (a + b)).toFixed(2) + '% - 4px)';
        node.appendChild(bar);
      });
    }
    list.appendChild(node);
  });
}
