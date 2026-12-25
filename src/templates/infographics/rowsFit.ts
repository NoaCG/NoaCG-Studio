// The fit of a list that outgrows the picture (#4313), for every design whose rows come from a typed
// list. `fitBoardRows` (competition/results/shared.ts) is the same answer for the results boards; an
// infographic's rows hold parts at any depth, so its type is read and written part by part.

/** Whether the design draws one row per typed line, and so can grow without a limit. */
export const growsByRows = (html: string): boolean => /id="infographic-(?:rows|bars)"/.test(html);

/** The runtime block. It wraps `fitStagedText`, which every update, take and reset already runs. */
export function rowsFitJs(): string {
  return `// fitInfographicRows(): keep a long list in the picture. The panel grows by a row per line, so once
// it would come closer to the picture's edge than ROWS_EDGE (or than the operator placed it) the
// ROWS shrink together: their type and the air around it, never the heading. A list that fits is
// not touched. Type stops at ROWS_TYPE_FLOOR and only the air goes on shrinking; a list too long
// even for that still outgrows the picture.
var ROWS_EDGE = 0.035;           // the room kept above and below, as a share of the picture
var ROWS_TYPE_FLOOR = 20 / 1080; // the smallest type a row may carry: 20 px on a 1080 picture
var ROWS_MIN_FIT = 0.25;         // how far the rows' air may close
var rowsFitted = [];             // the parts the last fit wrote on, with the styles they had
function rowsHost() {
  return document.getElementById('infographic-rows') || document.getElementById('infographic-bars');
}
function rowsAsDrawn() {
  var host = rowsHost();
  if (host) host.style.removeProperty('--scale');
  for (var i = 0; i < rowsFitted.length; i++) {
    for (var key in rowsFitted[i].was) rowsFitted[i].el.style[key] = rowsFitted[i].was[key];
  }
  rowsFitted = [];
}
function fitInfographicRows() {
  var host = rowsHost();
  var root = document.querySelector('.infographic');
  var panel = document.querySelector('.infographic-box');
  if (!host || !root || !panel || !host.children.length) return;
  var frame = (root.offsetParent || document.documentElement).clientHeight;
  // The layout box plus the zone's own centering, not a rect: a rect would read the entrance.
  function air() {
    var shift = /^matrix\\(.*,([^,]+)\\)$/.exec(window.getComputedStyle(root).transform);
    var top = root.offsetTop + (shift ? parseFloat(shift[1]) : 0);
    return { above: top, below: frame - top - root.offsetHeight };
  }
  var edge = frame * ROWS_EDGE;
  function clear() { var now = air(); return now.above >= edge && now.below >= edge; }
  if (!frame || clear()) return;
  var held = panel.style.minHeight;             // the stage's reserve, which would hold the panel tall
  panel.style.minHeight = '';
  if (clear()) return;
  var own = air();
  var scale = parseFloat(window.getComputedStyle(host).getPropertyValue('--scale')) || 1;
  var floor = frame * ROWS_TYPE_FLOOR;
  // Every part, as it was drawn. Only the height gives: sideways a row keeps its columns and its
  // air, so names wrap as they did and figures stay in their lane.
  var texts = [];
  var cells = [];
  function keep(el, pins) {
    var was = {};
    for (var key in pins) was[key] = el.style[key];
    rowsFitted.push({ el: el, was: was });
    for (key in pins) el.style[key] = pins[key];
  }
  var parts = Array.prototype.slice.call(host.querySelectorAll('*'));
  var drawn = parts.map(function (el) {
    var cs = window.getComputedStyle(el);
    var pins = { fontSize: cs.fontSize, height: el.style.height };
    if (el.parentNode === host) {
      pins.paddingLeft = cs.paddingLeft;
      pins.paddingRight = cs.paddingRight;
      pins.columnGap = cs.columnGap;
      if (cs.display === 'grid') pins.gridTemplateColumns = cs.gridTemplateColumns;
    } else if (el.parentNode.parentNode === host) {
      if (parseFloat(cs.flexGrow)) pins.marginRight = cs.marginRight;
      else if (/\\S/.test(el.textContent)) cells.push({ el: el, width: cs.width });
    }
    for (var n = el.firstChild; n; n = n.nextSibling) {
      if (n.nodeType === 3 && /\\S/.test(n.nodeValue)) return pins;
    }
    delete pins.fontSize;                       // no text of its own: its box follows the rows
    return pins;
  });
  for (var p = 0; p < parts.length; p++) {
    keep(parts[p], drawn[p]);
    if (drawn[p].fontSize) texts.push({ el: parts[p], size: parseFloat(drawn[p].fontSize) });
  }
  // A cell that narrows with the rows' air alone, its type held, was drawn at a width of its own.
  host.style.setProperty('--scale', String(scale * ROWS_MIN_FIT));
  cells.filter(function (cell) {
    return parseFloat(window.getComputedStyle(cell.el).width) < parseFloat(cell.width) * (ROWS_MIN_FIT + 0.1);
  }).forEach(function (cell) { keep(cell.el, { width: cell.width }); });
  function apply(fit) {
    host.style.setProperty('--scale', String(scale * fit));
    for (var t = 0; t < texts.length; t++) {
      texts[t].el.style.fontSize = Math.max(texts[t].size * fit, Math.min(texts[t].size, floor)) + 'px';
      texts[t].el.style.height = '';            // a height the stage pinned at the drawn size
    }
  }
  // A panel the operator placed closer to an edge than that never gets further from it, however
  // small its rows: there the room asked for is the room its place leaves.
  apply(ROWS_MIN_FIT);
  var most = air();
  function fits(now) {
    return now.above >= Math.min(edge, most.above) - 0.5 && now.below >= Math.min(edge, most.below) - 0.5;
  }
  if (fits(own)) {
    rowsAsDrawn();
    panel.style.minHeight = held;
    return;
  }
  var low = ROWS_MIN_FIT;
  var high = 1;
  for (var pass = 0; pass < 7; pass++) {        // halve towards the largest rows that fit
    var middle = (low + high) / 2;
    apply(middle);
    if (fits(air())) low = middle; else high = middle;
  }
  apply(low);
}
// The rows are fitted after the lines are held to their stage, from the drawn size every time.
var fitStagedLines = fitStagedText;
fitStagedText = function () { rowsAsDrawn(); fitStagedLines(); fitInfographicRows(); };
// A list that is there from the start is fitted once its fonts are in.
if (document.fonts && document.fonts.ready && document.fonts.ready.then) {
  document.fonts.ready.then(function () { fitStagedText(); });
}`;
}
