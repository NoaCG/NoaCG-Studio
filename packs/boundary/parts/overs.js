function build() {
  wearSide('f3');
  var all = rowsOf('f2', 500);
  var rows = all.slice(-50);   // the chart has room for the last fifty; the total counts every one
  var chart = one('chart');
  var sum = 0;
  var top = 6;
  all.forEach(function (row) {
    row.runs = parseInt(row[1], 10) || 0;
    row.lost = Math.min(6, parseInt(row[2], 10) || 0);
    sum += row.runs;
  });
  rows.forEach(function (row) { top = Math.max(top, row.runs); });
  hang(el('total'), rows.length ? String(sum) : '');
  chart.textContent = '';
  chart.classList.toggle('is-empty', !rows.length);
  // Every over has its number while there is room for it, then every fifth.
  var many = rows.length > 25;
  rows.forEach(function (row, i) {
    var node = make('div', 'over');
    for (var n = 0; n < row.lost; n += 1) { node.appendChild(make('i', 'ball')); }
    if (!many) { node.appendChild(make('b', 'runs', row[1] || '')); }
    var bar = make('i', 'bar');
    bar.style.height = Math.round(330 * row.runs / top) + 'px';
    node.appendChild(bar);
    var named = make('span', 'at', many && (all.length - rows.length + i + 1) % 5 ? '' : row[0]);
    named.setAttribute('data-word', '');
    node.appendChild(named);
    chart.appendChild(node);
  });
}
