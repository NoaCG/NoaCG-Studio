// The RESULTS & STANDINGS category — the four boards that render a LIST the operator typed
// (docs/COMPETITION_PACK.md):
//
//   the ROSTER (type 'roster')          a team's line-up, one player per row, with a spotlight
//                                       the operator can move from player to player.
//   the STANDINGS BOARD (type 'standings') a table: one row per team, any set of columns, a
//                                       highlighted row, and a FINAL state for a result table.
//   the BRACKET (type 'bracket')        the knockout tree as columns of ties, with a cursor on
//                                       the round being played and a champion at the end.
//   the TIMING TOWER (type 'timing-tower') the narrow live order of a timed session: position,
//                                       competitor, time. It stays on air WHILE the session
//                                       runs, so its data changes under it constantly.
//
// All four are DATA BOARDS in the sense docs/DYNAMIC_MOTION_SCOPE.md means: how many rows
// there are is the operator's typing, so the rebuild is a runtime function and the entrance
// cascade is MEASURED (compMotion.ts compCascade) rather than written down as keyframes. What
// the machine adds is the part that is NOT data: which row is being talked about right now,
// and whether the table is provisional or final.
//
// The spotlight and the highlight are the pack's recurring shape: ONE state plus a field
// holding the row number. Ten teams do not need ten states, and adding an eleventh adds none.

import type { ResolvedOptions, TemplateVariant } from '../../../model/wizard';
import type { AnimData } from '../../../blocks/animData';
import { ONE_LINE_TRIM_CSS } from '../../shared/revealMask';
import { lateFaceRefitJs } from '../../shared/lateFace';
import type { TypeField } from '../../types/graphicType';
import {
  COMP_WIDTH,
  ESCAPE_HTML_JS,
  READY_GUARD_JS,
  defineCompetitionVariant,
  hiddenSource,
  type CompCategorySpec,
  type CompDesign,
  type CompMeta,
  type CompStep,
} from '../shared';

/** The category: a board that hugs its rows, parked wherever the show wants it. */
export const RESULTS_CATEGORY: CompCategorySpec = {
  type: 'results-board',
  prefix: 'results-board',
  rootComment: 'Results board root — a list the operator typed, and the row being talked about.',
  widthFraction: COMP_WIDTH.board,
};

export const P = RESULTS_CATEGORY.prefix;

/** The rows' fit, shared by every board that grows by a row per line: line-up, table, tower. */
const BOARD_ROWS_FIT_JS = `// fitBoardRows(): keep a long board in the picture. It grows by a row per line, which is right for
// an eleven and wrong for an eleven with its substitutes or a table of twenty, so once it would come
// closer to the picture's edge than ROWS_EDGE (or than the operator placed it) the ROWS shrink
// together: their type and the air above and below it, never the heading. A board that fits is not
// touched. Type stops at ROWS_TYPE_FLOOR and only the air goes on shrinking; a list too long even
// for that still outgrows the picture.
var ROWS_EDGE = 0.035;           // the room kept above and below, as a share of the picture
var ROWS_TYPE_FLOOR = 20 / 1080; // the smallest type a row may carry: 20 px on a 1080 picture
var ROWS_MIN_FIT = 0.25;         // how far the rows' air may close
function fitBoardRows() {
  var host = document.getElementById('${P}-rows');
  var root = document.querySelector('.${P}');
  if (!host || !root) return;
  var rows = host.querySelectorAll('.${P}-row');
  function asDrawn() {
    host.style.removeProperty('--scale');
    for (var i = 0; i < rows.length; i++) {
      rows[i].style.columnGap = rows[i].style.paddingLeft = rows[i].style.paddingRight = '';
      for (var c = 0; c < rows[i].children.length; c++) {
        rows[i].children[c].style.removeProperty('--scale');
        rows[i].children[c].style.removeProperty('--type-scale');
        rows[i].children[c].style.lineHeight = '';
        rows[i].children[c].style.marginLeft = rows[i].children[c].style.marginRight = '';
      }
    }
  }
  asDrawn();                                    // the drawn size before measuring
  if (!rows.length) return;
  var drawn = window.getComputedStyle(host);
  var scale = parseFloat(drawn.getPropertyValue('--scale')) || 1;
  var typeScale = parseFloat(drawn.getPropertyValue('--type-scale')) || 1;
  var frame = (root.offsetParent || document.documentElement).clientHeight;
  // The layout box plus the zone's own centering, not a rect: a rect would read the entrance.
  function air() {
    var shift = /^matrix\\(.*,([^,]+)\\)$/.exec(window.getComputedStyle(root).transform);
    var top = root.offsetTop + (shift ? parseFloat(shift[1]) : 0);
    return { above: top, below: frame - top - root.offsetHeight };
  }
  var edge = frame * ROWS_EDGE;
  var own = air();
  if (!frame || (own.above >= edge && own.below >= edge)) return;
  var floor = frame * ROWS_TYPE_FLOOR;
  // Only the height gives. Sideways every row keeps what it was drawn with, so the numbers, names
  // and notes stay in the same columns.
  var row = window.getComputedStyle(rows[0]);
  var across = { columnGap: row.columnGap, paddingLeft: row.paddingLeft, paddingRight: row.paddingRight };
  // A part's type is its own, or its figures' where it holds a row of them. A square part is a number
  // chip: its box gives too, and margins keep the width it stood in.
  var sizes = [];
  var chips = [];
  for (var s = 0; s < rows[0].children.length; s++) {
    var shown = rows[0].children[s];
    sizes.push(parseFloat(window.getComputedStyle(shown.firstElementChild || shown).fontSize) || floor);
    chips.push(shown.offsetHeight > sizes[s] * 1.5 && Math.abs(shown.offsetHeight - shown.offsetWidth) <= 1 ? shown.offsetHeight : 0);
  }
  for (var r = 0; r < rows.length; r++) {
    for (var side in across) rows[r].style[side] = across[side];
    for (var k = 0; k < rows[r].children.length; k++) {
      var part = rows[r].children[k];
      if (window.getComputedStyle(part).lineHeight === 'normal') part.style.lineHeight = '1.15';
    }
  }
  function apply(fit) {
    host.style.setProperty('--scale', String(scale * fit));
    for (var n = 0; n < rows.length; n++) {
      for (var t = 0; t < rows[n].children.length; t++) {
        var piece = rows[n].children[t];
        var type = Math.max(fit, Math.min(1, floor / sizes[t]));
        var box = chips[t] ? Math.max(fit, Math.min(1, sizes[t] * type * 1.4 / chips[t])) : 1;
        piece.style.setProperty('--scale', String(scale * box));
        piece.style.setProperty('--type-scale', String(typeScale * type / box));
        if (chips[t]) piece.style.marginLeft = piece.style.marginRight = chips[t] * (1 - box) / 2 + 'px';
      }
    }
  }
  // A board the operator placed closer to an edge than that never gets further from it, however
  // small its rows: there the room asked for is the room its place leaves.
  apply(ROWS_MIN_FIT);
  var most = air();
  function fits(now) {
    return now.above >= Math.min(edge, most.above) - 0.5 && now.below >= Math.min(edge, most.below) - 0.5;
  }
  if (fits(own)) return asDrawn();
  var low = ROWS_MIN_FIT;
  var high = 1;
  for (var pass = 0; pass < 7; pass++) {        // halve towards the largest rows that fit
    var middle = (low + high) / 2;
    apply(middle);
    if (fits(air())) low = middle; else high = middle;
  }
  apply(low);
}
// A list that arrived before the webfonts was measured in the fallback face: measure it again.
if (document.fonts && document.fonts.ready && document.fonts.ready.then) {
  document.fonts.ready.then(fitBoardRows);
}
// …and so was a name whose face landed later still.
${lateFaceRefitJs('fitBoardRows();')}
// A reset clears every inline style, the fitted rows among them, so they are fitted again.
if (typeof noacgResetGraphic === 'function') {
  (function (reset) {
    noacgResetGraphic = function () { reset.apply(this, arguments); fitBoardRows(); };
  })(noacgResetGraphic);
}`;

// ── The roster / line-up ─────────────────────────────────────────────────────

export const ROSTER_FIELDS: TypeField[] = [
  { key: 'title', label: 'Title', kind: 'text', value: 'STARTING LINE-UP', role: 'line' },
  { key: 'team', label: 'Team', kind: 'text', value: 'TEAM LIQUID', role: 'line' },
  {
    key: 'players',
    label: 'Players (one per line: "Name | role")',
    kind: 'lines',
    value: 'NAF | RIFLER\nELIGE | ENTRY\nTWISTX | SUPPORT\nSKULLZ | AWP\nJKS | IGL',
    role: 'data',
  },
  // The player's name or place (`litRowJs`). 1, not 0: the Focus row press lights a row the first
  // time it is pressed (#2200).
  { key: 'spotlight', label: 'Spotlit player (name or number)', kind: 'text', value: '1', role: 'data' },
  { key: 'crest', label: 'Team logo', kind: 'image', value: '', role: 'data' },
];

/** The roster's markup — the rows are rebuilt from the source, so the body starts empty. */
export function rosterMarkup(o: ResolvedOptions, fields: TypeField[] = ROSTER_FIELDS): string {
  const value = (i: number, fallback: string) => o.lines[i]?.sample ?? fallback;
  return `    <div class="${P}-box">
      <!-- The head: the crest, the title, and the team it belongs to. -->
      <div class="${P}-head">
        <div class="${P}-logo"><img id="f4" alt="" style="display: none" /></div>
        <div class="${P}-heading">
          <div class="${P}-mask"><span id="f0" class="${P}-kicker">${value(0, 'STARTING LINE-UP')}</span></div>
          <div class="${P}-mask"><span id="f1" class="${P}-title">${value(1, 'TEAM LIQUID')}</span></div>
        </div>
      </div>
      <!-- The accent rule between the heading and the rows. -->
      <div class="${P}-accent"></div>
      <!-- The body: one row per player, rendered from the source field below. -->
      <div class="${P}-body" id="${P}-rows"></div>
    </div>
${hiddenSource('f2', fields[2].value, 'Ordered row source (f2) — one "Name | note" per line.')}
${hiddenSource('f3', fields[3].value, 'The focused row (f3) — DATA. One "spotlight" state carries any row.')}`;
}

/**
 * The roster runtime. compRebuild is DATA; applySpotlight / clearSpotlight are STATE EFFECTS
 * the machine names, so a spotlight is something the operator DID: a data write never starts
 * one. While a row is lit, the lit row follows the field.
 */
export const ROSTER_RUNTIME_JS = `${ESCAPE_HTML_JS}

// compRebuild(): parse the hidden #f2 source (one "Name | role" per line) and rebuild the
// line-up. The row count is the operator's data, which is why the cascade is measured.
function compRebuild() {
  var host = document.getElementById('${P}-rows');
  if (!host) return;
  var source = (document.getElementById('f2') || { textContent: '' }).textContent;
  var html = '';
  var n = 0;
  source.split('\\n').forEach(function (raw) {
    var line = raw.trim();
    if (line === '') return;                       // skip blank lines
    var split = line.indexOf('|');                 // first pipe only — names may contain one
    var name = (split === -1 ? line : line.slice(0, split)).trim();
    var role = (split === -1 ? '' : line.slice(split + 1)).trim();
    if (name === '') return;
    n++;
    html += '<div class="${P}-row" data-row="' + n + '">'
          +   '<span class="${P}-row-index">' + n + '</span>'
          +   '<span class="${P}-row-name">' + escapeHtml(name) + '</span>'
          +   '<span class="${P}-row-note">' + escapeHtml(role) + '</span>'
          + '</div>';
  });
  host.innerHTML = html;
  fitBoardRows();                  // a long line-up takes smaller rows, never the picture's edge
  // The rebuild replaced the lit row too: an update while a row is spotlit lights it again,
  // without moving it.
  var root = document.querySelector('.${P}');
  if (root && root.classList.contains('${P}-spotlit')) lightRow();
}

${BOARD_ROWS_FIT_JS}

${litRowJs('f3', 'spotlight')}

// clearSpotlight(): the whole line-up back at one level.
function clearSpotlight() {
  levelRows();
}

// applySpotlight(): lift the row the event's payload named. One state carries any row —
// re-entering it moves the spotlight, which is why a ten-player roster needs no ten states.
function applySpotlight() {
  var row = spotlightRow();
  if (!row) return;                // no such row: nothing to lift yet
  gsap.fromTo(row, { x: -12 }, { x: 0, duration: 0.38 / motionSpeed(), ease: 'back.out(1.7)' });
}

// compClearMarks(): play()'s visual reset — a level line-up on every replay.
function compClearMarks() {
  clearSpotlight();
}

${READY_GUARD_JS}`;

// ── Whose row is lit (line-ups, standings and timing towers) ───────────────────────────

/**
 * The lit row of a list that changes its order on air: `source` is the field that names it, `event`
 * the press that lights it.
 *
 * The light belongs to a competitor, never to a place in the list (#4753). A NAME in the field is
 * read from the values alone, so every output shows the same. A NUMBER is a place at the moment it
 * is asked, and the runtime then keeps who stood there. The machine state says who (`lit`), so an
 * output loaded later is handed it with the pose and lights the same one (#4760).
 */
function litRowJs(source: string, event: string): string {
  return `// ---- Whose row is lit ----
// The field holds a NAME or a NUMBER. A name is lit wherever it stands, and nobody is when it is
// not in the list. A number lights the row at that place when it is asked: at the press, or when
// the field changes. From then on the light follows that competitor through the list.
var litPick = null;                // who a number found: { text, name, same, place, named }
var litNames = [];                 // the names as they stood before this change

// litRow(): the row to light now, or null.
function litRow() {
  var host = document.getElementById('${P}-rows');
  var rows = host ? Array.prototype.slice.call(host.querySelectorAll('.${P}-row')) : [];
  var names = rows.map(function (row) { return row.querySelector('.${P}-row-name').textContent.toLowerCase(); });
  var before = litNames;
  litNames = names;
  var text = (document.getElementById('${source}') || { textContent: '' }).textContent.trim().toLowerCase();
  if (rows.length === 0 || (litPick && litPick.text !== text)) litPick = null;
  if (rows.length === 0) return null;
  var number = text === '' || /^[+-]?\\d+([.,]\\d+)?$/.test(text);
  // Light rows[at], and with a number remember who that is. "44" may be a name too (named).
  var take = function (at, named) {
    if (number) {
      litPick = {
        text: text, name: names[at], place: rows[at].getAttribute('data-row'), named: named === true,
        same: names.slice(0, at).filter(function (name) { return name === names[at]; }).length
      };
    }
    return rows[at];
  };
  var placed = function (place) {
    return rows.map(function (row) { return row.getAttribute('data-row'); }).indexOf(String(place));
  };
  // A name comes first, but it takes no light from the competitor a number has found.
  if (!(litPick && !litPick.named) && names.indexOf(text) !== -1) return take(names.indexOf(text), true);
  // Of rows with one name, "GOBLIN (2)" is the second, or the last one there is. "GOBLIN (0)" is
  // one that left the list, and nobody is lit.
  var numbered = /^(.*\\S) \\((\\d+)\\)$/.exec(text);
  if (numbered) {
    var alike = rows.filter(function (row, i) { return names[i] === numbered[1]; });
    if (alike.length > 0) return alike[Math.min(Number(numbered[2]), alike.length) - 1] || null;
  }
  if (!number) return null;
  if (litPick) {
    var is = function (name) { return name === litPick.name; };
    var now = names.filter(is).length;
    // The name went in this change, and a name new to the list stands in its place: it was
    // corrected, or the whole list was replaced. The light stays at that place.
    var at = placed(litPick.place);
    if (!litPick.named && now < before.filter(is).length && at !== -1 && before.indexOf(names[at]) === -1) return take(at);
    if (now === 0) return null;    // it left: never light another one
    // Of two rows with one name, the same one as before.
    for (var i = 0, left = Math.min(litPick.same, now - 1); i < names.length; i++) if (is(names[i]) && left-- === 0) return take(i);
  }
  // Held to both ends of the list. A place without a name in it lights nobody, and a number past
  // an end is nobody's place, so it is asked again at every change.
  var asked = text === '' ? 1 : parseInt(text, 10);
  var last = Number(host.getAttribute('data-positions')) || rows.length;
  var found = placed(Math.min(Math.max(asked, 1), last));
  if (found === -1) return null;
  return asked >= 1 && asked <= last ? take(found) : rows[found];
}

// lightRow(): put the light on. The rows are dimmed only while one of them is lit.
function lightRow() {
  var root = document.querySelector('.${P}');
  var row = litRow();
  if (root) root.classList.toggle('${P}-lit', !!row);
  if (row) row.classList.add('${P}-row-on');
  return row;
}

// levelRows(): every row back at one level.
function levelRows() {
  var root = document.querySelector('.${P}');
  if (root) root.classList.remove('${P}-spotlit', '${P}-lit');
  var rows = document.querySelectorAll('.${P}-row-on');
  for (var i = 0; i < rows.length; i++) rows[i].classList.remove('${P}-row-on');
  litPick = null;
  litPressed = false;
}

// spotlightRow(): the state's call. The light goes to whom the press found, and stays there at a snap
// to the state the board is in (OGraf's skipAnimation settles that way). The board is in
// focus even with nobody to light yet, so the rows an update brings in next light the one the field
// names (#2271).
function spotlightRow() {
  var kept = litPressed ? null : litPick;
  levelRows();
  litPick = kept;
  var root = document.querySelector('.${P}');
  if (root) root.classList.add('${P}-spotlit');
  return lightRow();
}

// That call comes with the next frame, and an update or a snap may come before it. So who a press
// means is found at the press. True while that is still to be done.
var litPressed = false;
if (typeof noacgDispatch === 'function') {
  var litDispatch = noacgDispatch;
  noacgDispatch = function (event) {
    if (event !== '${event}') return litDispatch.apply(this, arguments);
    litPressed = true;
    var taken = litDispatch.apply(this, arguments);
    if (taken && litPressed) {
      litPick = null;
      litRow();
    }
    litPressed = false;
    return taken;
  };
}

// Who a number found is part of the board's state, so an output rebuilt from its report lights the
// same competitor (#4760): the machine-state answer carries it as \`lit\`, beside \`groups\` and never
// inside it. A snap handed it back (\`opts.lit\`) takes it before the state's own call lights the row.
// Without it, or with anything that is not one, the number is asked as always.
if (typeof noacgMachineState === 'function') {
  var litState = noacgMachineState;
  noacgMachineState = function () {
    var out = litState.apply(this, arguments);
    if (out && litPick) out.lit = litPick;
    return out;
  };
}
if (typeof noacgSnap === 'function') {
  var litSnap = noacgSnap;
  noacgSnap = function (assignments, opts) {
    var lit = opts && opts.lit;
    if (lit && typeof lit.text === 'string' && typeof lit.name === 'string' && typeof lit.place === 'string'
        && typeof lit.named === 'boolean' && typeof lit.same === 'number' && lit.same >= 0 && lit.same % 1 === 0) {
      litPick = { text: lit.text, name: lit.name, same: lit.same, place: lit.place, named: lit.named };
      litPressed = false;
    }
    return litSnap.apply(this, arguments);
  };
}`;
}

// ── The standings / result table ─────────────────────────────────────────────

export const STANDINGS_FIELDS: TypeField[] = [
  { key: 'title', label: 'Title', kind: 'text', value: 'GROUP A · STANDINGS', role: 'line' },
  { key: 'subtitle', label: 'Subtitle', kind: 'text', value: 'AFTER MATCHDAY 4', role: 'line' },
  {
    key: 'rows',
    label: 'Rows (one per line: "Team | value | value | …")',
    kind: 'lines',
    value: 'TEAM LIQUID | 4 | 1 | +14 | 12\nNAVI | 3 | 2 | +6 | 9\nFAZE | 3 | 2 | +2 | 9\nVITALITY | 2 | 3 | -5 | 6\nG2 | 1 | 4 | -17 | 3',
    role: 'data',
  },
  { key: 'columns', label: 'Column headers ("W | L | +/- | PTS")', kind: 'text', value: 'W | L | +/- | PTS', role: 'data' },
  // A team's name or its place in the table (`litRowJs`). 1, not 0: the Highlight row press
  // lights a row the first time it is pressed (#2181).
  { key: 'highlight', label: 'Highlighted row (name or number)', kind: 'text', value: '1', role: 'data' },
];

/** The table's one middle step: Next walks the whole table to the FINAL table, Back walks it
 *  back, and Continue alone runs the board end to end (the quiz precedent, CompStep). */
export const STANDINGS_STEPS: CompStep[] = [{ name: 'Final', call: 'markFinal', duration: 0.4 }];

/** The standings board's markup — the header cells and rows are both rebuilt. */
export function standingsMarkup(o: ResolvedOptions): string {
  const value = (i: number, fallback: string) => o.lines[i]?.sample ?? fallback;
  return `    <div class="${P}-box">
      <!-- The head: the title, its subtitle, and the column headers. -->
      <div class="${P}-head">
        <div class="${P}-heading">
          <div class="${P}-mask"><span id="f0" class="${P}-title">${value(0, 'GROUP A · STANDINGS')}</span></div>
          <div class="${P}-mask"><span id="f1" class="${P}-kicker">${value(1, 'AFTER MATCHDAY 4')}</span></div>
        </div>
        <!-- The column headers, rendered from the source so the table is any shape. -->
        <div class="${P}-columns" id="${P}-columns"></div>
      </div>
      <!-- The accent rule between the heading and the table. -->
      <div class="${P}-accent"></div>
      <!-- The body: one row per team. -->
      <div class="${P}-body" id="${P}-rows"></div>
    </div>
${hiddenSource('f2', STANDINGS_FIELDS[2].value, 'Row source (f2) — one "Team | value | value | …" per line.')}
${hiddenSource('f3', STANDINGS_FIELDS[3].value, 'Column headers (f3) — the labels above the value columns.')}
${hiddenSource('f4', STANDINGS_FIELDS[4].value, 'The highlighted row (f4) — DATA. One "highlighted" state carries any row.')}`;
}

/**
 * The standings runtime. The table takes ANY number of columns, because the operator's header
 * line decides them: a league table, a prize-money list and a race result are the same board.
 */
export const STANDINGS_RUNTIME_JS = `${ESCAPE_HTML_JS}

// compRebuild(): rebuild the header cells and the rows from the two source fields. The column
// COUNT comes from the header line, so one board serves a league table, a medal table and a
// race result without a second design.
function compRebuild() {
  var host = document.getElementById('${P}-rows');
  var head = document.getElementById('${P}-columns');
  if (!host) return;
  var headers = (document.getElementById('f3') || { textContent: '' }).textContent
    .split('|').map(function (h) { return h.trim(); }).filter(function (h) { return h !== ''; });
  if (head) {
    head.innerHTML = headers.map(function (h) {
      return '<span class="${P}-col">' + escapeHtml(h) + '</span>';
    }).join('');
  }
  var source = (document.getElementById('f2') || { textContent: '' }).textContent;
  var html = '';
  var lines = source.trimEnd().split('\\n');
  var lengths = headers.map(function (label) { return label.length; });
  host.setAttribute('data-positions', String(lines.length));
  lines.forEach(function (raw, index) {
    var line = raw.trim();
    if (line === '') return;
    var parts = line.split('|').map(function (p) { return p.trim(); });
    var name = parts.shift();
    if (!name) return;
    // Missing names leave a gap in the positions, even though no row is drawn.
    var n = index + 1;
    var cells = '';
    for (var i = 0; i < headers.length; i++) {
      if (parts[i]) lengths[i] = Math.max(lengths[i], parts[i].length);
      // A row shorter than the header line renders an em dash rather than an empty gap:
      // a table with a hole in it reads as a bug, and this reads as "no value".
      cells += '<span class="${P}-cell">' + escapeHtml(parts[i] === undefined ? '—' : parts[i]) + '</span>';
    }
    html += '<div class="${P}-row" data-row="' + n + '">'
          +   '<span class="${P}-row-index">' + n + '</span>'
          +   '<span class="${P}-row-name">' + escapeHtml(name) + '</span>'
          +   '<span class="${P}-row-cells">' + cells + '</span>'
          + '</div>';
  });
  host.innerHTML = html;
  // Keep the compact columns for ordinary figures. Longer values share the spare room
  // in the statistics block, with the same width in the heading and every row.
  var count = lengths.filter(function (n) { return n > 4; }).length;
  if (count && head) {
    // The grid starts at 64px per column plus a 10px gap. Leave room for the name and rank.
    var extra = Math.max(0, 560 - 74 * headers.length) / count;
    var sizeColumn = function (el, index) {
      var length = lengths[index % headers.length];
      if (length > 4) el.style.width = 'calc(' + Math.min(length * 18, 64 + extra) + 'px * var(--scale))';
    };
    head.querySelectorAll('.${P}-col').forEach(sizeColumn);
    host.querySelectorAll('.${P}-cell').forEach(sizeColumn);
  }
  fitBoardRows();                  // a long table takes smaller rows, its columns where they were
  // The rebuild replaced the lit row too: an update while a row is highlighted lights it again.
  var root = document.querySelector('.${P}');
  if (root) root.classList.toggle('${P}-without-teams', !html);
  if (root && root.classList.contains('${P}-spotlit')) lightRow();
}

${BOARD_ROWS_FIT_JS}

${litRowJs('f4', 'highlight')}

// clearHighlight(): every row back at one level.
function clearHighlight() {
  levelRows();
}

// applyHighlight(): lift the row the payload named — the one the caster is talking about.
function applyHighlight() {
  var row = spotlightRow();
  if (!row) return;                // no such row: nothing to lift yet
  gsap.fromTo(row, { x: -10 }, { x: 0, duration: 0.36 / motionSpeed(), ease: 'back.out(1.6)' });
}

// markFinal(): the table is no longer provisional. This is what turns a standings board into
// a RESULT table — same rows, same columns, a different claim about them. The leader's row is the
// one lit, so a highlight the table had goes.
function markFinal() {
  var root = document.querySelector('.${P}');
  if (!root) return;
  clearHighlight();
  root.classList.add('${P}-final');
  gsap.fromTo('.${P}-box', { scale: 1.015 }, { scale: 1, duration: 0.4 / motionSpeed(), ease: 'back.out(1.5)' });
}

// clearFinal(): back to provisional (a correction mid-show is a real thing).
function clearFinal() {
  var root = document.querySelector('.${P}');
  if (root) root.classList.remove('${P}-final');
}

// compClearMarks(): play()'s visual reset — provisional, level, ready to replay.
function compClearMarks() {
  clearHighlight();
  clearFinal();
}

${READY_GUARD_JS}`;

// ── The bracket ──────────────────────────────────────────────────────────────

export const BRACKET_FIELDS: TypeField[] = [
  { key: 'title', label: 'Title', kind: 'text', value: 'PLAYOFF BRACKET', role: 'line' },
  {
    key: 'ties',
    label: 'Ties (one per line: "Round | Side A score | Side B score")',
    kind: 'lines',
    value:
      'QUARTER-FINALS | TEAM LIQUID 2 | MOUZ 1\n' +
      'QUARTER-FINALS | NAVI 2 | G2 0\n' +
      'SEMI-FINALS | TEAM LIQUID 2 | VITALITY 1\n' +
      'SEMI-FINALS | NAVI 2 | FAZE 1\n' +
      'FINAL | TEAM LIQUID — | NAVI —',
    role: 'data',
  },
  { key: 'round', label: 'Round being played', kind: 'text', value: 'FINAL', role: 'data' },
  { key: 'champion', label: 'Champion', kind: 'text', value: 'TEAM LIQUID', role: 'data' },
];

/** The bracket's markup — the round columns are rebuilt from the source. */
export function bracketMarkup(o: ResolvedOptions): string {
  const value = (i: number, fallback: string) => o.lines[i]?.sample ?? fallback;
  return `    <div class="${P}-box">
      <!-- The head: the bracket's title, and the champion banner once there is one. -->
      <div class="${P}-head">
        <div class="${P}-heading">
          <div class="${P}-mask"><span id="f0" class="${P}-title">${value(0, 'PLAYOFF BRACKET')}</span></div>
        </div>
        <span class="${P}-champion"></span>
      </div>
      <!-- The accent rule between the heading and the rounds. -->
      <div class="${P}-accent"></div>
      <!-- The body: one column per round, each holding that round's ties. -->
      <div class="${P}-body" id="${P}-rounds"></div>
    </div>
${hiddenSource('f1', BRACKET_FIELDS[1].value, 'Tie source (f1) — one "Round | Side A score | Side B score" per line.')}
${hiddenSource('f2', BRACKET_FIELDS[2].value, 'The round being played (f2) — the cursor the advance event moves.')}
${hiddenSource('f3', BRACKET_FIELDS[3].value, 'The champion (f3) — named by the crown event, never by a data write.')}`;
}

/**
 * The bracket runtime. Rounds are GROUPED from the tie lines, in the order they first appear,
 * so the operator never types a structure — they type the ties and the board finds the rounds.
 */
export const BRACKET_RUNTIME_JS = `${ESCAPE_HTML_JS}

// keepScore(): a side as safe HTML, its score held to the last word of the name. When a long name
// wraps, the score goes to the second row with it instead of standing there alone.
function keepScore(side) {
  return escapeHtml(side).replace(/ +(?=(?:\\d+|[\\u2013\\u2014-])$)/, '\\u00a0');
}

// compRebuild(): parse the hidden #f1 source and rebuild the round columns. Ties are grouped
// by their round name IN THE ORDER THE ROUNDS FIRST APPEAR — so quarter-finals stay left of
// semi-finals without the operator declaring a structure anywhere.
function compRebuild() {
  var host = document.getElementById('${P}-rounds');
  if (!host) return;
  var source = (document.getElementById('f1') || { textContent: '' }).textContent;
  var order = [];
  var byRound = {};
  source.split('\\n').forEach(function (raw) {
    var line = raw.trim();
    if (line === '') return;
    var parts = line.split('|').map(function (p) { return p.trim(); });
    var round = parts[0];
    var a = parts[1] || '';
    var b = parts[2] || '';
    if (!round || (a === '' && b === '')) return;  // a line with no tie in it is skipped
    if (!byRound[round]) { byRound[round] = []; order.push(round); }
    byRound[round].push({ a: a, b: b });
  });
  var html = '';
  order.forEach(function (round) {
    var ties = byRound[round].map(function (tie) {
      return '<div class="${P}-tie">'
           +   '<span class="${P}-tie-side">' + keepScore(tie.a) + '</span>'
           +   '<span class="${P}-tie-side">' + keepScore(tie.b) + '</span>'
           + '</div>';
    }).join('');
    html += '<div class="${P}-round" data-round="' + escapeHtml(round).toUpperCase() + '">'
          +   '<span class="${P}-round-name">' + escapeHtml(round) + '</span>'
          +   '<div class="${P}-ties">' + ties + '</div>'
          + '</div>';
  });
  host.innerHTML = html;
}

// currentRound(): the column the cursor field names, or null.
function currentRound() {
  var host = document.getElementById('${P}-rounds');
  var wanted = String((document.getElementById('f2') || { textContent: '' }).textContent).trim().toUpperCase();
  if (!host || wanted === '') return null;
  return host.querySelector('[data-round="' + wanted.replace(/"/g, '') + '"]');
}

// clearRound(): no column is the live one.
function clearRound() {
  var rounds = document.querySelectorAll('.${P}-round');
  for (var i = 0; i < rounds.length; i++) rounds[i].classList.remove('${P}-round-on');
}

// applyRound(): put the cursor on the round the payload named, and say so with a small move.
function applyRound() {
  clearRound();
  var round = currentRound();
  if (!round) return;              // an unknown round name leaves the board unmarked
  var root = document.querySelector('.${P}');
  // The root remembers that a cursor is live, so a rebuild (new ties typed mid-show) can put
  // the mark back without the machine having to re-fire the event.
  if (root) root.classList.add('${P}-round-live');
  round.classList.add('${P}-round-on');
  gsap.fromTo(round, { y: -10 }, { y: 0, duration: 0.36 / motionSpeed(), ease: 'back.out(1.6)' });
}

// crownChampion(): the bracket is won. The banner takes the name from the champion field —
// which is DATA, applied here because the operator's event said the moment had come.
function crownChampion() {
  var root = document.querySelector('.${P}');
  var banner = document.querySelector('.${P}-champion');
  if (!root || !banner) return;
  var name = String((document.getElementById('f3') || { textContent: '' }).textContent).trim();
  if (name === '') return;         // nothing typed yet — nothing to crown
  banner.textContent = name + ' — CHAMPIONS';
  root.classList.add('${P}-crowned');
  gsap.fromTo(banner, { scale: 0.9, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.5 / motionSpeed(), ease: 'back.out(1.8)' });
}

// compRepaint(): the cursor is machine-owned, but a rebuilt board must not FORGET where it
// was — repainting keeps the mark the machine put there, without animating it again.
function compRepaint() {
  var root = document.querySelector('.${P}');
  if (!root || !root.classList.contains('${P}-round-live')) return;
  var round = currentRound();
  if (round) round.classList.add('${P}-round-on');
}

// compClearMarks(): play()'s visual reset — no cursor, no champion.
function compClearMarks() {
  var root = document.querySelector('.${P}');
  var banner = document.querySelector('.${P}-champion');
  clearRound();
  if (root) root.classList.remove('${P}-crowned', '${P}-round-live');
  if (banner) banner.textContent = '';
}

${READY_GUARD_JS}`;

// ── The timing tower ─────────────────────────────────────────────────────────

export const TIMING_FIELDS: TypeField[] = [
  { key: 'title', label: 'Session', kind: 'text', value: 'RACE · LAP 24 / 58', role: 'line' },
  { key: 'subtitle', label: 'What the times mean', kind: 'text', value: 'GAP TO LEADER', role: 'line' },
  {
    key: 'order',
    label: 'Running order (one per line: "VER +0.000", or "VER | +0.000 | PIT")',
    kind: 'lines',
    value: 'VER | +0.000\nNOR | +1.284\nLEC | +3.902\nHAM | +5.117\nRUS | +8.640 | PIT',
    role: 'data',
  },
  // The competitor's name or place (`litRowJs`). 1, not 0: the Focus competitor press lights a row
  // the first time it is pressed (#2268).
  { key: 'focus', label: 'Competitor in focus (name or number)', kind: 'text', value: '1', role: 'data' },
];

/**
 * The type's field list carrying ONE design's own running order.
 *
 * `TypeDesign.samples` lets a design keep the LINES it was written around; a tower's rows are
 * the same kind of thing and cannot go through that map, because only line fields ride the
 * wizard's Fields step. So a design passes its own order here instead — which is what makes
 * "one type, many sports" a real claim rather than a caption: a swimming split board, a
 * qualifying sheet and a cycling gap board are the same graphic showing different content, and
 * they browse as three recognisable designs instead of three motorsport towers.
 */
export function timingFields(order: string): TypeField[] {
  return TIMING_FIELDS.map((field) => (field.key === 'order' ? { ...field, value: order } : field));
}

/** The tower's markup — the rows are rebuilt from the source, so the body starts empty. */
export function timingMarkup(o: ResolvedOptions, order: string): string {
  const value = (i: number, fallback: string) => o.lines[i]?.sample ?? fallback;
  return `    <div class="${P}-box">
      <!-- The head: which session this is, and what the time column is measuring. -->
      <div class="${P}-head">
        <div class="${P}-heading">
          <div class="${P}-mask"><span id="f0" class="${P}-title">${value(0, 'RACE · LAP 24 / 58')}</span></div>
          <div class="${P}-mask"><span id="f1" class="${P}-kicker">${value(1, 'GAP TO LEADER')}</span></div>
        </div>
      </div>
      <!-- The accent rule between the heading and the order. -->
      <div class="${P}-accent"></div>
      <!-- The body: one row per competitor, rendered from the source field below. -->
      <div class="${P}-body" id="${P}-rows"></div>
    </div>
${hiddenSource('f2', order, 'Running order (f2) — one competitor per line, in position order.')}
${hiddenSource('f3', TIMING_FIELDS.find((field) => field.key === 'focus')!.value, 'The competitor in focus (f3) — DATA. One "focused" state carries any row.')}`;
}

/**
 * The timing-tower runtime.
 *
 * The tower is the one board in this category that stays on air WHILE its data moves: an
 * operator retypes the order every few seconds during a session. Two consequences are written
 * into the code below and are not decoration:
 *
 *  - the rebuild throws the rows away and makes them again, so `compRepaint` puts the machine's
 *    focus mark BACK afterwards (the bracket's cursor precedent) — otherwise the caster's
 *    highlight would vanish on the next timing update, which no operator would ever trust;
 *  - nothing here reorders anything. The order on screen is the order in the field, in the
 *    operator's typing order, because the timing feed is the authority on who is where and a
 *    graphic that sorted would disagree with it the moment a lap time was mis-keyed.
 */
export const TIMING_RUNTIME_JS = `${ESCAPE_HTML_JS}

// The tags that mean a competitor is no longer running. A tower dims those rows rather than
// dropping them: "who retired" is information, and a row that silently disappears reads as a
// bug to the person watching the order.
var TIMING_GONE = ' OUT DNF DNS DSQ RET RETIRED ';

// timingParts(line): one competitor row, split the two ways an operator actually types one.
//
//   "VER | +0.000 | PIT"  the canonical pipe form — competitor, time, and an optional tag
//   "VER +0.000"          the shorthand, because a tower gets typed at speed mid-session: the
//                         LAST run of whitespace splits it, and a time never contains a space
//
// A line with neither a pipe nor a space is all competitor — someone with no time yet.
function timingParts(line) {
  var pipe = line.indexOf('|');
  if (pipe !== -1) {
    var rest = line.slice(pipe + 1);
    var second = rest.indexOf('|');
    return {
      name: line.slice(0, pipe).trim(),
      time: (second === -1 ? rest : rest.slice(0, second)).trim(),
      tag: second === -1 ? '' : rest.slice(second + 1).trim()
    };
  }
  var split = /^(.*\\S)\\s+(\\S+)$/.exec(line);
  if (!split) return { name: line, time: '', tag: '' };
  return { name: split[1].trim(), time: split[2].trim(), tag: '' };
}

// compRebuild(): rebuild the running order from the hidden #f2 source. The POSITION is the
// line's place in the field — an operator types the order, never the numbers, so the tower and
// the timing feed cannot disagree about who is third.
function compRebuild() {
  var host = document.getElementById('${P}-rows');
  if (!host) return;
  var source = (document.getElementById('f2') || { textContent: '' }).textContent;
  var html = '';
  var n = 0;
  var anyTag = false;
  source.split('\\n').forEach(function (raw) {
    var line = raw.trim();
    if (line === '') return;                       // skip blank lines
    var parts = timingParts(line);
    if (parts.name === '') return;
    if (parts.tag !== '') anyTag = true;
    n++;
    var gone = parts.tag !== '' && TIMING_GONE.indexOf(' ' + parts.tag.toUpperCase() + ' ') !== -1;
    var cls = '${P}-row'
      + (n === 1 ? ' ${P}-row-lead' : '')          // the leader is a look, not a state
      + (gone ? ' ${P}-row-gone' : '');
    html += '<div class="' + cls + '" data-row="' + n + '">'
          +   '<span class="${P}-row-index">' + n + '</span>'
          +   '<span class="${P}-row-name">' + escapeHtml(parts.name) + '</span>'
          +   '<span class="${P}-row-time">' + escapeHtml(parts.time) + '</span>'
          +   '<span class="${P}-row-tag">' + escapeHtml(parts.tag) + '</span>'
          + '</div>';
  });
  host.innerHTML = html;
  // The status column is reserved only while somebody is using it — see the CSS note on
  // .${P}-has-tags. This is DATA, so the rebuild owns it in both directions.
  var root = document.querySelector('.${P}');
  if (!root) return;
  if (anyTag) root.classList.add('${P}-has-tags');
  else root.classList.remove('${P}-has-tags');
  fitBoardRows();                  // a full field takes smaller rows, never the picture's edge
}

${BOARD_ROWS_FIT_JS}

${litRowJs('f3', 'focus')}

// clearFocus(): the whole field back at one level.
function clearFocus() {
  levelRows();
}

// applyFocus(): lift the row the event's payload named — the competitor being talked about.
// One state carries any row, so a twenty-car field needs no twenty states.
function applyFocus() {
  var row = spotlightRow();
  if (!row) return;                // no such row: nothing to lift yet
  gsap.fromTo(row, { x: -10 }, { x: 0, duration: 0.34 / motionSpeed(), ease: 'back.out(1.6)' });
}

// markFinal(): the session is over and the order stops being live — the same claim the
// standings board's FINAL makes, at the moment a chequered flag makes it.
function markFinal() {
  var root = document.querySelector('.${P}');
  if (!root) return;
  root.classList.add('${P}-final');
  gsap.fromTo('.${P}-box', { scale: 1.015 }, { scale: 1, duration: 0.4 / motionSpeed(), ease: 'back.out(1.5)' });
}

// clearFinal(): back to a running session (a red flag, or a result declared too early).
function clearFinal() {
  var root = document.querySelector('.${P}');
  if (root) root.classList.remove('${P}-final');
}

// compRepaint(): a rebuild destroyed the rows the machine had marked, so put the mark back —
// without animating it again. This is what lets the timing data keep moving underneath a
// focus the caster set two laps ago.
function compRepaint() {
  var root = document.querySelector('.${P}');
  if (root && root.classList.contains('${P}-spotlit')) lightRow();
}

// compClearMarks(): play()'s visual reset — a level, running session on every replay.
function compClearMarks() {
  clearFocus();
  clearFinal();
}

${READY_GUARD_JS}`;

// ── Shared layout ────────────────────────────────────────────────────────────

/** The board layout every results design has in common (rows, heading, columns). */
export function boardStructureCss(): string {
  return `/* ── The board's layout (shared by every results design). ── */

/* A board reads left-to-right whatever corner it is parked in — the root's zone alignment is
   for straps, and would otherwise right-align every name in a right-hand zone. */
.${P}-head,
.${P}-body {
  text-align: left;
}

/* The accent is a RULE, sitting in the flow between the heading and the rows: no design has
   to guess an offset that a two-line heading would then break. */
.${P}-accent {
  width: 100%;
  flex-shrink: 0;
}

.${P}-head {
  display: flex;                   /* the heading block, and whatever sits beside it */
  align-items: flex-end;           /* headings and column labels share a baseline */
  justify-content: space-between;
  gap: calc(24px * var(--scale));
}

.${P}-heading {
  display: flex;                   /* title over its kicker */
  flex-direction: column;
  min-width: 0;
}

.${P}-logo {
  display: flex;
  align-items: center;
  justify-content: center;
  width: calc(64px * var(--scale));
  height: calc(64px * var(--scale));
  flex-shrink: 0;
}
.${P}-logo img {
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
}

.${P}-body {
  display: flex;                   /* one row per line the operator typed… */
  flex-direction: column;          /* …stacked */
  gap: calc(6px * var(--scale));
}

/* One row: its number, the name, and whatever trails it (a role, a set of cells). */
.${P}-row {
  display: flex;
  align-items: center;
  gap: calc(16px * var(--scale));
  will-change: transform, opacity; /* the measured cascade moves each row */
}

.${P}-row-name {
  flex: 1;                         /* the name takes the slack… */
  min-width: 0;                    /* …and wraps rather than overflowing */
}

.${P}-row-index {
  flex-shrink: 0;
  font-variant-numeric: tabular-nums;  /* the numbers line up down the board */
  font-family: var(--font-numeric);  /* a face whose digits are all one width */
}

/* The value cells of a standings row, and the header labels above them: one grid, so the
   columns line up however many the operator declared. */
.${P}-row-cells,
.${P}-columns {
  display: flex;
  align-items: center;
  gap: calc(10px * var(--scale));
  flex-shrink: 0;
}

.${P}-cell,
.${P}-col {
  width: calc(64px * var(--scale));
  text-align: right;
  font-variant-numeric: tabular-nums;
  font-family: var(--font-numeric);  /* a face whose digits are all one width */
}

/* A bracket column and its ties. */
.${P}-round {
  display: flex;
  flex-direction: column;
  gap: calc(10px * var(--scale));
  min-width: calc(230px * var(--scale));
  will-change: transform, opacity;
}

.${P}-ties {
  display: flex;
  flex-direction: column;
  gap: calc(10px * var(--scale));
  justify-content: space-around;   /* ties spread down their column, bracket-style */
  height: 100%;
}

.${P}-tie {
  display: flex;
  flex-direction: column;
}

/* The champion banner is empty until the bracket is won, so it takes no room before that. */
.${P}-champion:empty {
  display: none;
}`;
}

export function standingsStructureCss(): string {
  return `${boardStructureCss()}

/* Keep the board measurable during a Take and a later update with the first named team.
   The empty state must win over the animation's inline opacity. */
.${P}-without-teams .${P}-box {
  opacity: 0 !important;
}

.${P}-col,
.${P}-cell {
  overflow-wrap: anywhere;
}`;
}

/**
 * The timing tower's shape, on top of the board layout — the four timing designs share it.
 *
 * The board designs give themselves a 1000px footprint floor so a table reads as data at a
 * glance. A tower makes the OPPOSITE decision for the opposite graphic: it is a narrow column
 * parked against one edge for a whole session, so the picture behind it stays the shot. Width,
 * not min-width, is the point.
 */
export function towerStructureCss(): string {
  return `/* ── The tower's shape (shared by every timing design). ── */

.${P}-box {
  width: calc(520px * var(--scale));
}

/* One timing row: position · competitor · time · an optional tag. */
.${P}-row {
  gap: calc(14px * var(--scale));
}

/* The position sits in its own fixed cell, so the competitors below it line up whether the
   field runs to five or to twenty. */
.${P}-row-index {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

/* The competitor — a three-letter code, a surname, a lane. ALWAYS one line, and the bound is
   on the span: overflow on the ROW would clip the paint and leave the layout box wide enough
   to shove the time out of the tower (src/templates/AGENTS.md, the clip rule). It leaves
   the ring of Å and the tail of g their room: 'overflow-x: hidden' does not, because a browser
   then cuts the other axis at the line box too. */
.${P}-row-name {
  white-space: nowrap;
${ONE_LINE_TRIM_CSS}
  text-overflow: ellipsis;
}

/* The time column — tabular, so the decimal points stack straight down the tower. */
.${P}-row-time {
  flex-shrink: 0;
  font-variant-numeric: tabular-nums;
  font-family: var(--font-numeric);  /* a face whose digits are all one width */
  white-space: nowrap;
}

/* The status tag (PIT · OUT · DNF · a team name). Most rows carry none most of the time. */
.${P}-row-tag {
  flex-shrink: 0;
}

.${P}-row-time:empty,
.${P}-row-tag:empty {
  display: none;
}

/* THE RESERVED STATUS COLUMN. The moment ANY competitor carries a status, the tag becomes a
   real column on every row — including the rows that have none, which draw nothing in it.
   Without that, one car pitting steps the whole time column sideways, and a graphic whose
   entire job is a column of times must never move its own numbers. The runtime only sets
   this class when there IS a status, so a clean order still spends no width on it. */
.${P}-has-tags .${P}-row-tag {
  width: calc(58px * var(--scale));
  text-align: center;
}

.${P}-has-tags .${P}-row-tag:empty {
  display: inline-block;           /* keep the column… */
  background: none;                /* …and draw nothing in it */
  box-shadow: none;
}`;
}

/** The bracket's body runs in COLUMNS rather than rows — the one shape change it needs. */
export function bracketBodyCss(): string {
  return `/* The bracket's body is a row of round columns, not a stack of rows. */
.${P}-body {
  flex-direction: row;
  align-items: stretch;
  gap: calc(22px * var(--scale));
}`;
}

// ── The authoring API ────────────────────────────────────────────────────────

/** Define one results-category variant (any of its three types). */
export function defineResultsVariant(
  spec: Omit<TemplateVariant, 'create'>,
  meta: CompMeta,
  buildDesign: (o: ResolvedOptions) => CompDesign,
  refine?: (o: ResolvedOptions) => ((data: AnimData) => AnimData) | undefined,
): TemplateVariant {
  return defineCompetitionVariant(RESULTS_CATEGORY, spec, meta, buildDesign, refine);
}
