// One list of the card: its headings, then a row for each player. `more` is a row under the rest.
function card(into, rows, heads, cells, most, more) {
  into.textContent = '';
  into.classList.toggle('is-empty', !rows.length && !more);
  if (!rows.length && !more) { return; }
  var titled = heads.join('');
  var high = Math.min(50, Math.floor((titled ? 612 : 650) / (Math.max(rows.length, 1) + (more ? 1 : 0))));
  into.style.setProperty('--row', high + 'px');
  (titled ? [null] : []).concat(rows, more ? [more] : []).forEach(function (row) {
    var node = make('div', row ? 'row' : 'row heads');
    if (row && row.idle) { node.className += ' is-idle'; }
    if (row && row === more) { node.className += ' ' + ROOT.slice(1) + '-extras'; }
    var who = make('div', 'who');
    if (row) { who.appendChild(line('name', row[0], 1, high)); }
    if (row && most > cells + 1) { who.appendChild(line('how', row[1] || '', 1, high)); }
    node.appendChild(who);
    for (var c = 0; c < cells; c += 1) {
      var cell = make('div', 'cell');
      cell.appendChild(line(row ? 'figure' : 'short', row ? row[most - cells + c] || '' : heads[c] || '', 1, row ? high : 34));
      node.appendChild(cell);
    }
    into.appendChild(node);
    if (!row) { fitAll(node); if (node.offsetHeight > 90) { node.classList.add('is-long'); } }
  });
}
function build() {
  wearSide('f9');
  hang(el('score'), val('f1'));
  var extras = val('f6') ? [val('f5'), '', val('f6'), ''] : null;
  var bats = rowsOf('f3', 11);
  // Who has not batted yet has a name and nothing else.
  bats.forEach(function (row) { row.idle = !row.slice(1).join(''); });
  card(el('bats'), bats, val('f4').split(',').map(trim), 2, 4, extras);
  card(el('bowls'), rowsOf('f7', 8), val('f8').split(',').map(trim), 3, 4, null);
}
// Names of many rows: the other rows give room, so that the card stays on the screen.
function settle() {
  var box = one('box');
  box.classList.remove('is-full');
  if (box.offsetHeight > 764) { box.classList.add('is-full'); fitAll(box); }
}
