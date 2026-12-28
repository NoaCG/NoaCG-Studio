// A row that says 1 or 2 under "playing now" takes the colour of that team.
function build() {
  var list = one('list');
  var heads = val('f1').split(',').map(trim);
  var rows = rowsOf('f2', 12);
  list.textContent = '';
  if (!rows.length) { return; }
  var high = 0;
  [null].concat(rows).forEach(function (row, at) {
    if (!row && !heads.join('')) { high = Math.min(66, Math.floor(632 / rows.length) - 4); list.style.setProperty('--row', high + 'px'); return; }
    var node = make('div', (row ? '' : 'heads ') + 'row ' + (row && row[6] === '1' ? 'one' : row && row[6] === '2' ? 'two' : 'plate'));
    var place = make('div', 'place');
    if (row) { place.appendChild(make('span', 'tile', String(at))); }
    node.appendChild(place);
    var club = make('div', 'club');
    if (row) { club.appendChild(line('club-name', row[0], 1, high - 2)); }
    node.appendChild(club);
    for (var c = 0; c < 5; c += 1) {
      var cell = make('div', 'cell');
      cell.appendChild(line(row ? 'figure' : 'short', row ? row[c + 1] || '' : heads[c] || '', 1, row ? high - 2 : 40));
      node.appendChild(cell);
    }
    list.appendChild(node);
    // The rows share what the headings leave.
    if (!row) {
      fitAll(node);
      if (node.offsetHeight > 130) { node.classList.add('is-long'); fitAll(node); }
      high = Math.max(28, Math.min(66, Math.floor((632 - node.offsetHeight) / rows.length) - 4));
      list.style.setProperty('--row', high + 'px');
    }
  });
}
