function build() {
  ['f2', 'f3'].forEach(function (id, i) {
    var list = el('list' + (i + 1));
    var rows = rowsOf(id, 12);
    // Eleven names fill the board; a twelfth makes the rows a little lower.
    var high = Math.min(70, Math.floor(800 / Math.max(1, rows.length)) - 2);
    list.textContent = '';
    list.style.setProperty('--row', high + 'px');
    rows.forEach(function (row) {
      // One cell is a name, two are a number and a name.
      if (row.length === 1) { row = ['', row[0]]; }
      var node = make('div', 'row');
      var number = make('div', 'tiles number');
      hang(number, row[0]);
      node.appendChild(number);
      node.appendChild(line('player', row[1], 1, high));
      node.appendChild(line('role', row.slice(2).join(' '), 1, high));
      list.appendChild(node);
    });
  });
}
