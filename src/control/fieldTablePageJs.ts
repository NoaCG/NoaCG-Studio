// THE TABLE OF BOXES on the two exported operator pages (controlPanelHtml.ts and
// productionControllerHtml.ts), which ship without React. The studio's cue editor draws the same
// table in components/fields/FieldTable.tsx. The rows and columns are read once, when the page is
// written (./fieldTable.ts); this only puts the boxes the page has already built into them.
//
// Written in the page's own language: no backticks and no template syntax inside.

export const FIELD_TABLE_CLEAR = 'Clear all';
export const FIELD_TABLE_CLEAR_HINT = 'Empties this table. Nothing changes on air until you press Update or Play';
export const FIELD_TABLE_UNDO = 'Undo clear';

export const FIELD_TABLE_PAGE_CSS = `
  /* A graphic with a name, a race and a score for each player: a table, not one long column. */
  .ftable { grid-column:1 / -1; padding:10px 0; overflow-x:auto; }
  .ftable-bar { display:flex; justify-content:flex-end; gap:8px; margin-bottom:4px; }
  .ftable-bar button { font:inherit; font-size:12px; color:var(--text); background:none; border:1px solid var(--line); border-radius:6px; padding:4px 10px; cursor:pointer; }
  .ftable table { width:100%; border-collapse:collapse; }
  .ftable th { text-align:left; font-size:12px; font-weight:400; color:var(--dim); padding:3px 8px 3px 0; }
  .ftable tbody th { color:var(--text); }
  .ftable th small { display:block; color:var(--dim); }
  .ftable .section th { padding-top:10px; font-weight:600; }
  .ftable td { padding:3px 6px 3px 0; }
  .ftable td:last-child { padding-right:0; }
  .ftable td .field { padding:0; border:0; }
  .ftable td .field > label { font-size:0; letter-spacing:0; margin:0; }
  .ftable td .field > label .airmark, .ftable td .stepsize { display:none; }
  .ftable td input, .ftable td select { padding:6px 8px; }
  .ftable td input[type="text"] { min-width:120px; }
  .ftable td input[type="number"] { flex:0 0 auto; width:56px; }
  .ftable td select { width:auto; min-width:100%; }
  .ftable td .step { width:30px; padding:6px 0; }
`;

export const FIELD_TABLE_PAGE_JS = `
// Moves the boxes of a table's cells out of host into rows and columns, where the first of them
// stood. boxOf(key) is the box the page built for a field; clear and undo are the two buttons'
// presses, and undo is null while there is nothing to bring back.
function tabulateFields(host, controls, table, boxOf, clear, undo) {
  if (!table) return;
  function make(tag, text, attrs) {
    var e = document.createElement(tag);
    if (text) e.textContent = text;
    for (var k in (attrs || {})) e.setAttribute(k, attrs[k]);
    return e;
  }
  var labels = {};
  controls.forEach(function (c) { labels[c.key] = c.label; });
  var wrap = make('div', '', { 'class': 'ftable', 'data-testid': 'field-table' });
  var bar = wrap.appendChild(make('div', '', { 'class': 'ftable-bar' }));
  if (undo) {
    var back = bar.appendChild(make('button', '${FIELD_TABLE_UNDO}', { type: 'button', 'data-testid': 'field-table-undo' }));
    back.onclick = undo;
  }
  var empty = bar.appendChild(make('button', '${FIELD_TABLE_CLEAR}', { type: 'button', title: '${FIELD_TABLE_CLEAR_HINT}', 'data-testid': 'field-table-clear' }));
  empty.onclick = clear;
  var grid = wrap.appendChild(make('table'));
  var head = grid.appendChild(make('thead')).appendChild(make('tr'));
  head.appendChild(make('td'));
  table.columns.forEach(function (c) { head.appendChild(make('th', c, { scope: 'col' })); });
  var body = grid.appendChild(make('tbody'));
  var section = null;
  var first = null;
  table.rows.forEach(function (row) {
    if (row.section && row.section !== section) {
      var band = body.appendChild(make('tr', '', { 'class': 'section' }));
      band.appendChild(make('th', row.section, { colspan: String(table.columns.length + 1), scope: 'colgroup' }));
    }
    section = row.section;
    var tr = body.appendChild(make('tr'));
    var name = tr.appendChild(make('th', row.title, { scope: 'row' }));
    if (row.note) name.appendChild(make('small', row.note));
    row.cells.forEach(function (key) {
      var td = tr.appendChild(make('td'));
      var box = key && boxOf(key);
      if (!box) return;
      if (!first) { first = box; host.insertBefore(wrap, box); }
      td.appendChild(box);
      // The label over the box is not shown here, so the box carries its whole name itself.
      var input = box.querySelector('input, select, .seg');
      if (input && !input.getAttribute('aria-label')) input.setAttribute('aria-label', labels[key]);
    });
  });
}
`;
