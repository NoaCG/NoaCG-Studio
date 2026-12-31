// THE TABLE OF BOXES on the two exported operator pages (controlPanelHtml.ts and
// productionControllerHtml.ts), which ship without React. The studio's cue editor draws the same
// table in components/fields/FieldTable.tsx. The rows and columns are read once, when the page is
// written (./fieldTable.ts); this only puts the boxes the page has already built into them.
//
// Written in the page's own language: no backticks and no template syntax inside.

import { LIST_LINES_PAGE_JS } from './listShapes';
import { LIST_EDITS_PAGE_JS } from './listTable';
import { LIST_ORDER_PAGE_JS } from './listOrder';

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
  .flist { padding:0; }
  .field:has(> .flist) { grid-column:1 / -1; }
  .flist td:last-child { width:26px; white-space:nowrap; }
  .flist td input[type="text"] { min-width:0; }
  .flist td button, .flist th button { font:inherit; color:var(--dim); background:none; border:0; padding:4px 6px; cursor:pointer; }
  .flist th button { padding:0; }
  .flist td button:disabled { opacity:.35; cursor:default; }
  .flist th button:hover, .flist td button:hover:not(:disabled) { color:var(--text); }
  .flist th[aria-sort] button { color:var(--text); }
  .flist-order { display:flex; align-items:center; gap:14px; margin-top:6px; font-size:12px; color:var(--dim); }
  .flist-order label { display:inline-flex; align-items:center; gap:6px; margin:0; cursor:pointer; text-transform:none; letter-spacing:0; }
  .flist-order input { width:auto; flex:0 0 auto; margin:0; }
`;

export const FIELD_TABLE_PAGE_JS = `
${LIST_EDITS_PAGE_JS}
${LIST_LINES_PAGE_JS}
${LIST_ORDER_PAGE_JS}
var ordering = listOrdering(), plainOrdering = listOrdering(true);
function tableElement(tag, text, attrs) {
  var e = document.createElement(tag);
  if (text) e.textContent = text;
  for (var k in (attrs || {})) e.setAttribute(k, attrs[k]);
  return e;
}
function clearBar(clear, undo) {
  var bar = tableElement('div', '', { 'class': 'ftable-bar' });
  if (undo) bar.appendChild(tableElement('button', '${FIELD_TABLE_UNDO}', { type: 'button', 'data-testid': 'field-table-undo' })).onclick = undo;
  bar.appendChild(tableElement('button', '${FIELD_TABLE_CLEAR}', { type: 'button', title: '${FIELD_TABLE_CLEAR_HINT}', 'data-testid': 'field-table-clear' })).onclick = clear;
  return bar;
}
// A list whose columns another field names (listShapes.ts linkedFields): draw() makes its box, for the
// columns in c.list.columns or, with none, as text. follow() makes it again once headings() names others.
function headedBox(c, headings, draw) {
  // The next cue's box shares c, so the export's own rule is kept beside the one these columns allow.
  if (!c.list.ruled) c.list.ruled = { by: c.list.order };
  var host = tableElement('div'), order = c.list.ruled.by;
  function make() {
    c.list.columns = headedColumns(String(headings() == null ? '' : headings()));
    var here = c.list.columns.map(function (name) { return name.toLowerCase(); }), named = [];
    if (order) {
      order.by.forEach(function (key) { named = named.concat(key.column === undefined ? Object.keys(key.sum) : key.column); });
      for (var name in order.count || {}) named = named.concat(name, Object.keys(order.count[name]));
      if (order.place !== undefined) named.push(order.place);
    }
    c.list.order = named.every(function (name) { return here.indexOf(name.trim().toLowerCase()) >= 0; }) ? order : undefined;
    host.textContent = '';
    host.appendChild(draw());
  }
  // The box is told while the focus is on its way, often into this very table, and the table is made again
  // once it is there and no button is pressed nor row filled in. The focus stays in its cell, for without
  // one letters are verbs. Where that cell is gone, or holds something else now, the box takes none.
  function follow() {
    setTimeout(function () {
      if (!host.isConnected || headedColumns(String(headings() == null ? '' : headings())).join('|') === c.list.columns.join('|')) return;
      var list = host.querySelector('.flist');
      if (pointerDown || (list && list.filling())) { setTimeout(follow, 50); return; }
      var was = host.contains(document.activeElement) ? document.activeElement : null;
      var cell = was && was.getAttribute('data-cell'), from = was && was.selectionStart, to = was && was.selectionEnd;
      make();
      if (!was) return;
      var now = cell && host.querySelector('[data-cell="' + cell + '"]');
      var box = now || host.querySelector('tbody input, textarea');
      box.focus();
      if (!now || was.readOnly || box.value !== was.value) hushBox(box);
      else if (box.tagName === 'INPUT') box.setSelectionRange(from, to);
    }, 0);
  }
  make();
  return { element: host, follow: follow };
}
// The box of a field that may name such columns: the table follows once it is left, or painted by the page.
function tellFollower(box, key, repaint, followers) {
  var tell = function () { if (followers[key]) followers[key](); }, own = repaint[key];
  box.addEventListener('change', tell);
  if (own) repaint[key] = function (value) { own(value); tell(); };
}
// What Clear all makes of a list box, and what Undo makes of it (listShapes.ts listClearing).
function clearedText(c, text) {
  var edits = listEdits(c.list.columns.length, !!c.list.reading);
  if (!c.list.reading) return edits.emptied(text);
  var lines = listLines(c.list.columns.length, c.list.reading);
  return lines.out(edits.emptied(lines.into(text)), text);
}
function emptiedList(c, text) {
  var empty = {};
  empty[c.key] = clearedText(c, String(text == null ? '' : text));
  return empty;
}
function takenList(c, was, now) {
  var stands = String(now == null ? '' : now);
  return stands === clearedText(c, was) ? was : stands;
}
function restoredList(c, was, now) {
  var edits = listEdits(c.list.columns.length, !!c.list.reading), stands = String(now == null ? '' : now);
  if (!c.list.reading) return edits.restored(was, stands);
  if (stands === clearedText(c, was)) return was;
  var lines = listLines(c.list.columns.length, c.list.reading);
  return lines.out(edits.restored(lines.into(was), lines.into(stands)), was + '\\n' + stands);
}
// The lists whose order someone fixed by hand, kept in this browser and followed by its other tabs. Where
// the browser stores nothing, for as long as this page. start: what the export said, until someone here
// chose. A tick is kept too, as '0', so that a newer export does not overrule it.
var FIXED_ORDER = 'noacg-fixed-order:';
var unstoredOrder = {};
function keptOrder(key) {
  if (unstoredOrder[key]) return unstoredOrder[key];
  try { return localStorage.getItem(FIXED_ORDER + key); } catch (e) { return null; }
}
function isFixedOrder(key, start) {
  var kept = keptOrder(key);
  return kept === null ? !!start : kept !== '0';
}
function redrawLists() {
  var all = document.querySelectorAll('.flist');
  for (var i = 0; i < all.length; i++) if (all[i].redraw) all[i].redraw();
}
// kept: '1', '0', or null for no choice made here.
function keepOrder(key, kept) {
  delete unstoredOrder[key];
  try {
    if (kept === null) localStorage.removeItem(FIXED_ORDER + key);
    else localStorage.setItem(FIXED_ORDER + key, kept);
  } catch (e) { if (kept !== null) unstoredOrder[key] = kept; }
  redrawLists();
}
window.addEventListener('storage', redrawLists);
// Another window or tab in front: a row being filled in goes out, also where its box is told nothing.
window.addEventListener('blur', function () {
  var all = document.querySelectorAll('.flist');
  for (var i = 0; i < all.length; i++) if (all[i].sendRow) all[i].sendRow();
});
// A press on a touch screen tells its mouse events and its click after the pointer is up.
var pointerDown = false, pointerGone = null;
window.addEventListener('pointerdown', function () { clearTimeout(pointerGone); pointerDown = true; }, true);
['pointerup', 'pointercancel'].forEach(function (name) {
  window.addEventListener(name, function () {
    clearTimeout(pointerGone);
    pointerGone = setTimeout(function () { pointerDown = false; redrawLists(); }, 400);
  }, true);
});
// The text of a list edited while it stood in another order: it does not begin to order itself when a value
// happens to bring it in line. Another text than this came from elsewhere.
var outOfOrder = {};
// The box takes no more letters until it is entered again, and keeps the focus: without one, letters are verbs.
function hushBox(box) {
  if (box.tagName === 'BUTTON') { box.blur(); return; }
  function free(e) {
    if (e.type === 'blur' && !document.hasFocus()) return;
    box.readOnly = false;
    box.removeEventListener('blur', free);
    box.removeEventListener('pointerdown', free);
  }
  box.readOnly = true;
  box.addEventListener('blur', free);
  box.addEventListener('pointerdown', free);
}
// A list box as rows and columns (listTable.ts), ordered by the rule its graphic declares (listOrder.ts), as
// the studio draws it (components/fields/useListRows.ts and ListTable.tsx). of holds:
//   columns, text; reading: how a list of our own designs parts its lines (listShapes.ts);
//   order and orderKey: the rule, and the name the choice to order by hand is kept under;
//   byHand: what that choice is until somebody makes it here;
//   changed(text, waits): takes each edit. waits says a row of a ranking is still being filled in;
//   left(): such a row was left, or another window came in front;
//   clear, undo: the two buttons' presses. clear is null where a button sends the list as it stands.
// The answer is its element and paint(text), which shows a text the page moved itself. The rows hold still
// while one is filled in, and a box being typed in is never replaced, so it keeps its focus.
function listTable(of) {
  var columns = of.columns, order = of.order || null, key = of.orderKey, start = !!of.byHand;
  // A list of our own designs is here the plain lines of its table, and stored is the graphic's text of it.
  var lines = of.reading ? listLines(columns.length, of.reading) : null;
  var stored = of.text, text = lines ? lines.into(stored) : stored;
  var rank = lines ? plainOrdering : ordering;
  var edits = listEdits(columns.length, !!lines);
  // While a row is filled in: the list as typed, what it held before, the cells typed in, and whether what was
  // handed on for it is in the rule's order: then the rows go there, whatever another tab chose since.
  var held = null;
  var sorted = null;
  var keyed = false;
  var wrap = tableElement('div', '', { 'class': 'ftable flist' });
  if (of.clear) wrap.appendChild(clearBar(of.clear, of.undo));
  var grid = wrap.appendChild(tableElement('table'));
  var head = grid.appendChild(tableElement('thead')).appendChild(tableElement('tr'));
  columns.forEach(function (c, col) {
    var th = head.appendChild(tableElement('th', '', { scope: 'col' }));
    th.appendChild(tableElement('button', c, { type: 'button', title: 'Sort by this column' })).onclick = function () { sort(col); };
  });
  head.appendChild(tableElement('td'));
  var body = grid.appendChild(tableElement('tbody'));
  var tick = null, going = null;
  if (order) {
    var foot = wrap.appendChild(tableElement('div', '', { 'class': 'flist-order' }));
    var label = foot.appendChild(tableElement('label'));
    tick = label.appendChild(tableElement('input', '', { type: 'checkbox', 'data-testid': 'list-order' }));
    label.appendChild(document.createTextNode('Order by itself'));
    going = foot.appendChild(tableElement('span', '', { role: 'status' }));
    tick.onclick = function () { orderItself(tick.checked); };
  }

  function auto() { return !!order && !isFixedOrder(key, start) && outOfOrder[key] !== text && rank.ordered(text, columns, order) === text; }
  function shown(now) { return rank.countedRows(now.was, now.typed, columns, order, function (row, col) { return now.cells[row + '-' + col] === true; }); }
  function drawnText() { return held ? shown(held) : text; }
  function trimmed(value) { return value.replace(/\\n[|\\s]*$/, ''); }
  function hand(next, waits) { text = next; stored = lines ? lines.out(next, stored) : next; of.changed(stored, waits); }
  // edit gives the new text of the list as typed so far, into the cells it writes.
  function type(row, into, edit) {
    if (!order) { hand(edit(text), false); draw(); return; }
    var orders = auto();
    var now = held && held.row === row ? held : { was: drawnText(), typed: drawnText(), cells: {} };
    var cells = Object.assign({}, now.cells);
    into.forEach(function (cell) { cells[cell] = true; });
    held = { row: row, was: now.was, typed: edit(now.typed), cells: cells, orders: orders };
    var next = shown(held);
    if (orders) {
      next = trimmed(rank.ordered(next, columns, order));
      delete outOfOrder[key];
    } else outOfOrder[key] = next;
    hand(next, orders);
    draw();
  }
  // An edit of the whole list; one that sets an order by hand fixes it.
  function change(next, byHand) {
    var orders = !byHand && auto();
    held = null;
    next = trimmed(orders ? rank.ordered(next, columns, order) : next);
    if (order && byHand) keepOrder(key, '1');
    else if (order && !orders) outOfOrder[key] = next;
    hand(next, false);
    draw();
  }
  function orderItself(on) {
    var next = drawnText();
    held = null;
    delete outOfOrder[key];
    if (on) hand(trimmed(rank.ordered(next, columns, order)), false);
    keepOrder(key, on ? '0' : '1');
    draw();
    drop();
  }
  // What a press on a button does with the focus: a mouse leaves it nowhere, so that no letter lands on the
  // row that took this one's place, and a key goes with the row.
  function active() { return wrap.contains(document.activeElement) ? document.activeElement.closest('[data-cell]') : null; }
  function drop() { if (active()) active().blur(); }
  function goTo(row, cell) {
    var to = wrap.querySelector('[data-cell="' + row + '-' + cell + '"]');
    if (to) to.focus();
  }
  function move(row, step, byKey) {
    var last = edits.rows(drawnText()).length - 1, to = row + step;
    change(rank.movedRow(drawnText(), row, step, columns, order), true);
    if (byKey) goTo(to, to === 0 ? 'down' : to === last ? 'up' : step < 0 ? 'up' : 'down');
    else drop();
  }
  function remove(row, byKey) {
    var last = edits.rows(drawnText()).length - 1;
    change(edits.remove(drawnText(), row), false);
    if (byKey) goTo(Math.max(0, Math.min(row, last - 1)), 'remove');
    else drop();
  }
  function sort(col) {
    var now = drawnText();
    var again = sorted && sorted.column === col && sorted.after === now ? sorted : null;
    if (again && again.top === 'low') {
      // As it was: an order that was not fixed before the first press is not fixed by the last.
      sorted = null;
      change(again.before, true);
      if (order) keepOrder(key, again.kept);
    } else {
      var before = again ? again.before : now, top = again ? 'low' : 'high';
      var after = rank.sortedBy(before, columns, col, top, order);
      sorted = { column: col, top: top, before: before, after: after, kept: again ? again.kept : keptOrder(key) };
      change(after, true);
    }
    drop();
  }
  function addRow(row) {
    var tr = body.appendChild(tableElement('tr'));
    columns.forEach(function (name, col) {
      var box = tr.appendChild(tableElement('td')).appendChild(tableElement('input', '', { type: 'text', 'aria-label': name + ', row ' + (row + 1), 'data-cell': row + '-' + col }));
      box.oninput = function () { type(row, [row + '-' + col], function (typed) { return edits.set(typed, row, col, box.value); }); };
      box.onpaste = function (e) {
        var pasted = e.clipboardData.getData('text');
        if (lines) pasted = lines.pasted(pasted, col);
        if (box.readOnly || edits.paste(drawnText(), row, col, pasted) === null) return;
        e.preventDefault();
        var into = [];
        pasted.trimEnd().split(/\\r\\n?|\\n/).forEach(function (line, i) { line.split(/[\\t|]/).forEach(function (_, j) { into.push((row + i) + '-' + (col + j)); }); });
        type(row, into, function (typed) { return edits.paste(typed, row, col, pasted); });
      };
    });
    var end = tr.appendChild(tableElement('td', '', { 'class': 'flist-end' }));
    function button(sign, title, name, cell, press) {
      var b = end.appendChild(tableElement('button', sign, { type: 'button', title: title, 'aria-label': name, 'data-cell': row + '-' + cell }));
      if (cell !== 'remove') b.setAttribute('data-held-runs', '');
      b.onclick = function (e) { press(e.detail === 0); };
    }
    button('\u2191', 'Move up', 'Move row ' + (row + 1) + ' up', 'up', function (byKey) { move(row, -1, byKey); });
    button('\u2193', 'Move down', 'Move row ' + (row + 1) + ' down', 'down', function (byKey) { move(row, 1, byKey); });
    button('\u2715', 'Remove this row', 'Remove row ' + (row + 1), 'remove', function (byKey) { remove(row, byKey); });
  }
  function draw() {
    var now = drawnText();
    // The last row is empty: typing in it adds one.
    var rows = edits.rows(now), filled = rows.length;
    rows.push(columns.map(function () { return ''; }));
    // Nor is the row being typed in taken away, when it and those above it are empty for a moment.
    var typedIn = 0;
    for (var at = 0; at < body.children.length; at++) if (body.children[at].contains(document.activeElement)) typedIn = at + 1;
    // And none goes while the pointer is down: the button under it would move away before its click. Such a
    // row only keeps its room (below): a letter in it would leave an empty line above.
    while (!pointerDown && body.children.length > Math.max(rows.length, typedIn)) body.removeChild(body.lastChild);
    while (rows.length < body.children.length) rows.push(rows[filled]);
    while (body.children.length < rows.length) addRow(body.children.length);
    // A box is as wide as its column's longest value, so a league table of ten columns can be seen.
    var wide = columns.map(function (_, col) {
      return rows.reduce(function (most, cells) { return Math.min(28, Math.max(most, cells[col].length)); }, 3);
    });
    rows.forEach(function (cells, row) {
      var boxes = body.children[row].querySelectorAll('input');
      cells.forEach(function (cell, col) {
        if (boxes[col].value !== cell) boxes[col].value = cell;
        boxes[col].style.width = 'calc(' + wide[col] + 'ch + 22px)';
      });
      body.children[row].style.visibility = row > filled && row >= typedIn ? 'hidden' : '';
      var end = body.children[row].lastChild;
      end.style.visibility = row < filled ? '' : 'hidden';
      end.children[0].disabled = row === 0;
      end.children[1].disabled = row >= filled - 1;
    });
    columns.forEach(function (_, col) {
      var th = head.children[col];
      if (sorted && sorted.column === col && sorted.after === now) th.setAttribute('aria-sort', sorted.top === 'high' ? 'descending' : 'ascending');
      else th.removeAttribute('aria-sort');
    });
    if (!order) return;
    var orders = auto();
    tick.checked = orders;
    // Where the row being filled in will go, when that is elsewhere.
    var to = held && held.orders ? rank.orderOf(now, columns, order).indexOf(held.row) : -1;
    going.textContent = to >= 0 && to !== held.row ? (rows[held.row][0] || 'This row') + ' goes to row ' + (to + 1) : '';
  }
  function left() { if (of.left) of.left(); }
  wrap.redraw = draw;
  wrap.sendRow = left;
  wrap.filling = function () { return !!held; };
  wrap.addEventListener('keydown', function () { keyed = true; }, true);
  wrap.addEventListener('mousedown', function (e) {
    keyed = false;
    // A press on these takes no focus from the box being typed in, so the rows stand still under it.
    if (e.target.closest('.flist th, .flist-end, .flist-order')) e.preventDefault();
  }, true);
  // Leaving the row that was filled in: the rows take their order, and the box just entered goes with its own
  // row, so no letter lands on another team.
  wrap.addEventListener('focusin', function (e) {
    if (!held) return;
    var cell = e.target.closest('[data-cell]');
    var into = cell ? cell.getAttribute('data-cell').split('-') : null;
    if (into && Number(into[0]) === held.row) return;
    var to = into && held.orders ? rank.orderOf(drawnText(), columns, order).indexOf(Number(into[0])) : -1;
    held = null;
    draw();
    if (to >= 0 && to !== Number(into[0])) {
      goTo(to, into[1]);
      if (keyed && document.activeElement.tagName === 'INPUT') document.activeElement.select();
    }
    left();
  });
  wrap.addEventListener('focusout', function (e) {
    if (wrap.contains(e.relatedTarget)) return;
    // Another window in front: the same box has the focus again on the way back, so its row stands still.
    if (document.hasFocus()) { held = null; draw(); }
    left();
  });
  // A list that changed from outside: the box being typed in goes with its row, or takes no more letters, so
  // none lands on the row that took its place.
  function paint(next) {
    if (next === stored) return;
    stored = next;
    if (lines) next = lines.into(next);
    if (next === text) return;
    var before = drawnText();
    var typing = active();
    var stopped = !!typing && typing.readOnly === true;
    text = next;
    held = null;
    delete outOfOrder[key];
    draw();
    if (!typing || stopped) return;
    var from = typing.getAttribute('data-cell').split('-');
    var to = rank.rowIn(before, next, Number(from[0]), columns, order);
    if (to < 0) hushBox(typing);
    else if (to !== Number(from[0])) { goTo(to, from[1]); draw(); }
  }
  draw();
  return { element: wrap, paint: paint };
}
// Moves the boxes of a table's cells out of host into rows and columns, where the first of them
// stood. boxOf(key) is the box the page built for a field; clear and undo are the two buttons'
// presses, and undo is null while there is nothing to bring back.
function tabulateFields(host, controls, table, boxOf, clear, undo) {
  if (!table) return;
  var make = tableElement;
  var labels = {};
  controls.forEach(function (c) { labels[c.key] = c.label; });
  var wrap = make('div', '', { 'class': 'ftable', 'data-testid': 'field-table' });
  wrap.appendChild(clearBar(clear, undo));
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
