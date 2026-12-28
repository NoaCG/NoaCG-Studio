function build() {
  wearSide('f5');
  var into = one('numbers');
  into.textContent = '';
  var rows = rowsOf('f4', 4);
  rows.forEach(function (row) {
    var item = make('div', 'item');
    item.style.maxWidth = Math.floor((1000 - (rows.length - 1) * 52) / rows.length) + 'px';
    item.appendChild(line('amount', row[1] || '', 1, 120));
    item.appendChild(line('what', row[0], 1, 90));
    into.appendChild(item);
  });
}
