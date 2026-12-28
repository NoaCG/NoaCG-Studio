function build() {
  var into = one('rows');
  var rows = rowsOf('f1', 4);
  into.textContent = '';
  into.classList.toggle('is-empty', !rows.length);
  // A match of four innings has four rows, each a little lower.
  var high = rows.length > 2 ? 84 : 128;
  into.style.setProperty('--row', high + 'px');
  into.classList.toggle('is-many', rows.length > 2);
  rows.forEach(function (row) {
    var node = make('div', 'row ' + (row[3] === '2' ? 'two' : 'one'));
    node.appendChild(line('team', row[0], 1, high - 8));
    node.appendChild(line('overs', row[2] || '', 1, high - 8));
    var score = make('div', 'tiles score');
    score.setAttribute('data-tall', high - 16);
    hang(score, row[1] || '');
    node.appendChild(score);
    into.appendChild(node);
  });
}
