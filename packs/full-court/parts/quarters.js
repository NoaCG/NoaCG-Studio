function build() {
  var rows = rowsOf('f3', 10);
  var sums = [0, 0];
  [0, 1, 2].forEach(function (c) {
    var into = el('cells' + c);
    into.textContent = '';
    rows.forEach(function (row) {
      var cell = make('div', 'cell');
      cell.appendChild(line(c ? 'points' : 'part', row[c] || '', 1, c ? 116 : 56));
      into.appendChild(cell);
      if (c) { sums[c - 1] += parseInt(row[c], 10) || 0; }
    });
  });
  // Without quarters only the teams stand, and a team without a name or a logo leaves no colour behind.
  var gone = [1, 2].map(function (n) { return !val('f' + n) && !el('f' + (n + 4)).parentNode.classList.contains('has-image'); });
  one('body').classList.toggle('is-alone', !rows.length);
  one('body').classList.toggle('is-nameless', gone[0] && gone[1]);
  [1, 2].forEach(function (n) { one('row' + n).classList.toggle('is-blank', gone[n - 1]); });
  // No total before there is a point to add up.
  var played = rows.some(function (row) { return row[1] || row[2]; });
  [1, 2].forEach(function (n) { el('total' + n).textContent = played ? sums[n - 1] : ''; });
}
