function build() {
  ['f3', 'f4'].forEach(function (id, i) {
    var list = el('list' + (i + 1));
    list.textContent = '';
    rowsOf(id, 5).forEach(function (row) {
      // One cell is a name, two are a number and a name.
      if (row.length === 1) { row = ['', row[0]]; }
      var node = make('div', 'row');
      node.appendChild(line('number', row[0], 1, 118));
      var who = make('div', 'who');
      who.appendChild(line('player', row[1], 1, 84));
      who.appendChild(line('role', row.slice(2).join(' '), 1, 40));
      node.appendChild(who);
      list.appendChild(node);
    });
    // Without a coach the word goes too.
    all('word')[i].textContent = val(i ? 'f7' : 'f6') ? val('f5') : '';
  });
}
function settle() {
  all('side').forEach(function (side) {
    side.classList.remove('is-full');
    side.classList.toggle('is-full', side.scrollHeight > side.clientHeight + 1);
  });
}
