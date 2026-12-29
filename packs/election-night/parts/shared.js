/* ── Election Night: what every graphic of the set does ── */
// ES5, for older playout programs. The graphic works its percentages out from the votes, so a figure,
// its bar and the order of the parties always come from the same count.

function electionTrim(value) { return String(value === undefined || value === null ? '' : value).replace(/^\s+|\s+$/g, ''); }
function electionEsc(value) { return electionTrim(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
function electionText(key) { var el = document.getElementById(FIELD[key]); return el ? electionTrim(el.textContent) : ''; }
function electionPart(name) { return document.querySelector(ROOT + '-' + name); }

// ---- Reading numbers ----
// Nothing typed is undefined. Something that is not such a number is null: it never airs, and the
// graphic keeps the last good value (electionKeep).
// A whole number: 12345, 12 345, 12,345, 12.345 or 12345.0.
function electionWhole(text) {
  text = electionTrim(text);
  if (!text) return undefined;
  if (/^\d+$/.test(text)) return Number(text);
  if (/^[1-9]\d{0,2}([ ,.'\u2019\u00a0\u202f])\d{3}(\1\d{3})*$/.test(text)) return Number(text.replace(/\D/g, ''));
  if (/^\d+[.,]0+$/.test(text)) return Number(text.replace(/[.,]0+$/, ''));
  return null;
}
// A percentage in tenths, 23.45 is 235, and as it is for the length of a bar.
function electionPercent(text) {
  text = electionTrim(text).replace(/[\s\u00a0\u202f]*%$/, '');
  if (!text) return undefined;
  if (!/^\d{1,3}([.,]\d+)?$/.test(text)) return null;
  var parts = text.split(/[.,]/);
  var rest = parts[1] || '';
  var tenths = Number(parts[0]) * 10 + Number(rest.charAt(0) || 0) + (Number(rest.charAt(1) || 0) >= 5 ? 1 : 0);
  var exact = Number(parts[0] + '.' + (rest || '0'));
  return exact <= 100 ? { tenths: tenths, exact: exact } : null;
}
// A count that is nearly there never says 100% before it is.
function electionCounted() {
  var counted = electionKeep('counted', electionPercent(electionText('counted')));
  return counted && { tenths: counted.exact < 100 ? Math.min(999, counted.tenths) : 1000, exact: counted.exact };
}
// Whose numbers these are. What one election, district or candidate had is never kept for the next.
function electionOf() { return ['election', 'place', 'name', 'about'].map(electionText).join('|'); }
var electionKept = {};
// `key` is the field that it comes from, and `of` what else it belongs to. The example's own numbers are
// drawn but never kept: they must not come back when the first real table has a wrong cell.
function electionKeep(key, value, of) {
  var name = [electionOf(), key, of || ''].join('|');
  if (value === null) return electionKept.hasOwnProperty(name) ? electionKept[name] : undefined;
  if (electionBare(electionText(key)) === electionBare(SAMPLE[key])) delete electionKept[name];
  else electionKept[name] = value;
  return value;
}
// A table without the spaces and empty ends that a program may add to it.
function electionBare(text) { return electionTrim(text).replace(/[^\S\n]*\|[^\S\n]*/g, '|').replace(/\|*\s*(\n|$)/g, '$1'); }

// ---- Writing numbers ----
// The decimal mark decides the whole style: 1,234 and 23.4%, or 1 234 and 23,4 %.
function electionComma() { return electionText('mark') === ','; }
function electionTenths(n) { return Math.floor(n / 10) + (electionComma() ? ',' : '.') + n % 10; }
function electionPerCent(n) { return electionTenths(n) + (electionComma() ? '\u00a0%' : '%'); }
// How much is counted: everything is 100% and nothing is 0%, without a decimal.
function electionCountText(n) { return n === 0 || n === 1000 ? n / 10 + (electionComma() ? '\u00a0%' : '%') : electionPerCent(n); }
function electionSigned(n, write) { return (n > 0 ? '+' : n < 0 ? '\u2212' : '') + write(Math.abs(n)); }
function electionGrouped(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, electionComma() ? '\u00a0' : ','); }
function electionPlain(n) { return String(n); }

// ---- The parties ----
// A party's colour is a name from this list or a code such as #2460b8.
var ELECTION_COLOURS = {
  red: '#d3382f', orange: '#ee7d1d', yellow: '#f3c21b', lime: '#8fbf3a', green: '#1f8a4c', teal: '#17908d',
  sky: '#4fb0e0', blue: '#2460b8', violet: '#7547a8', pink: '#df5f95', brown: '#8a5a3a', grey: '#8a9099', gray: '#8a9099', black: '#2b2b30', white: '#ffffff'
};
function electionColour(name) {
  var key = electionTrim(name).toLowerCase();
  if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/.test(key)) return key.length === 4 ? key.replace(/[0-9a-f]/g, '$&$&') : key;
  return ELECTION_COLOURS.hasOwnProperty(key) ? ELECTION_COLOURS[key] : ELECTION_COLOURS.grey;
}
function electionRows(key) {
  var el = document.getElementById(FIELD[key]);
  var out = [];
  var seen = {};
  (el ? el.textContent : '').split('\n').forEach(function (line) {
    var cells = line.split('|').map(electionTrim);
    if (!cells.join('')) return;
    // The same name twice is two rows, told apart by their order.
    var name = '~' + (cells[0] || cells[1]);
    seen[name] = (seen[name] || 0) + 1;
    cells.key = name + '|' + seen[name];
    cells.at = out.length;
    out.push(cells);
  });
  return out;
}
// The share of each row, from votes or from a percentage that is typed as one (23.4%). Null when a cell
// is neither: one wrong cell would make every percentage wrong, so then none of them changes.
// `all` is the number of votes when not everyone is in the rows.
function electionShares(rows, column, all) {
  var typed = rows.some(function (row) { return /%$/.test(row[column] || ''); });
  var total = 0;
  var out = [];
  for (var i = 0; i < rows.length; i++) {
    var text = rows[i][column];
    var value = typed && !/%$/.test(text || '') ? (electionTrim(text) ? null : undefined) : typed ? electionPercent(text) : electionWhole(text);
    if (value === null) return null;
    if (value !== undefined && !typed) total += value;
    out.push(value);
  }
  if (all !== undefined && !typed) {
    if (all === null || all < total) return null;
    total = all;
  }
  return out.map(function (value) {
    if (value === undefined) return { votes: undefined, tenths: undefined, exact: 0, size: -1 };
    if (typed) return { votes: undefined, tenths: value.tenths, exact: value.exact, size: value.exact };
    // Whole numbers all the way, so that a half is always rounded up and never lost.
    return { votes: value, tenths: total ? Math.floor((value * 2000 + total) / (2 * total)) : undefined, exact: total ? value / total * 100 : 0, size: value };
  });
}
// Parties in the order of the table, each with its share, seats and changes; undefined before the first good table.
function electionParties() {
  var rows = electionRows('parties');
  var shares = electionShares(rows, 3);
  var bad = !shares;
  var out = rows.map(function (row, i) {
    var seats = electionWhole(row[4]);
    // A wrong figure from last time holds back only its own change, never the count of tonight.
    var last = electionKeep('parties', electionPercent(row[5]), 'last ' + row.key);
    var before = electionWhole(row[6]);
    if (seats === null || before === null) bad = true;
    var share = shares ? shares[i] : {};
    var party = { key: row.key, at: row.at, name: row[0], short: row[1] || row[0], colour: electionColour(row[2]), votes: share.votes, tenths: share.tenths, exact: share.exact, size: share.size, seats: seats };
    // What a viewer can check on the screen: the figure shown less the figure shown last time.
    if (last && share.tenths !== undefined) party.gain = share.tenths - last.tenths;
    if (before !== undefined && before !== null && seats !== undefined && seats !== null) party.moved = seats - before;
    return party;
  });
  return electionKeep('parties', bad ? null : out) || [];
}
// The seats in the hall. Fewer than are given to the parties is a wrong number, and then nobody knows.
function electionHallSeats(parties) {
  var given = parties.reduce(function (sum, party) { return sum + (party.seats || 0); }, 0);
  var typed = electionWhole(electionText('seats'));
  var hall = electionKeep('seats', typed < given ? null : typed);
  return hall >= given ? hall : undefined;
}
// Most first. Two with the same number of votes stay in the order of the table.
function electionOrder(rows, by) {
  return rows.slice().sort(function (a, b) { return (by(b) - by(a)) || (a.at - b.at); });
}

// ---- Colours that read ----
function electionLight(css) {
  var rgb;
  var hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(css);
  if (hex) rgb = [parseInt(hex[1], 16), parseInt(hex[2], 16), parseInt(hex[3], 16)];
  else {
    var parts = /rgba?\(([^)]+)\)/.exec(css);
    if (!parts) return null;
    rgb = parts[1].split(/[ ,\/]+/).map(Number);
  }
  var sum = 0;
  for (var i = 0; i < 3; i++) {
    var c = rgb[i] / 255;
    sum += [0.2126, 0.7152, 0.0722][i] * (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  }
  return sum;
}
function electionContrast(a, b) { return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); }
// The letters on the accent colour are the plate's or the text's colour, whichever reads.
function electionInk() {
  var plate = electionPart('ink');
  if (!plate) return;
  var seen = getComputedStyle(plate);
  var accent = electionLight(seen.backgroundColor);
  var dark = electionLight(seen.outlineColor);
  var light = electionLight(seen.borderTopColor);
  if (accent === null || dark === null || light === null) return;
  electionPlate = light;
  electionLetters = dark;
  document.querySelector(ROOT).style.setProperty('--on-accent', electionContrast(accent, light) >= Math.min(3.4, electionContrast(accent, dark)) ? 'var(--panel-bg)' : 'var(--text-color)');
}
var electionPlate = 1;
var electionLetters = 0;
// The classes and colours of something drawn in a party's colour.
function electionPaint(colour) {
  var c = electionLight(colour);
  var ink = electionContrast(c, electionPlate) >= electionContrast(c, electionLetters) ? 'var(--panel-bg)' : 'var(--text-color)';
  return { edge: electionContrast(c, electionPlate) < 1.35 ? ' @-edge' : '', style: '--party:' + colour + ';--ink:' + ink + ';' };
}
function electionRing(party, style) {
  var paint = electionPaint(party.colour);
  return '<div class="@-ring' + paint.edge + '" style="' + paint.style + (style || '') + '">' + electionEsc(party.short) + '</div>';
}
var ELECTION_CROSS = '<svg class="@-cross" viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="43"/><path d="M33 33L67 67M67 33L33 67"/></svg>';

// ---- Fitting words ----
// A line of text: data-rows is the most rows it may take, data-floor the smallest share of its size.
function electionFit(line) {
  var mask = line.parentNode;
  var plate = mask.parentNode;
  var empty = !electionTrim(line.textContent);
  mask.classList.toggle('is-empty', empty);
  if (plate.classList.contains(ROOT.slice(1) + '-plate')) {
    var masks = plate.querySelectorAll('[data-rows]');
    var left = 0;
    for (var i = 0; i < masks.length; i++) if (!masks[i].parentNode.classList.contains('is-empty')) left++;
    plate.classList.toggle('is-empty', !left);
  }
  if (empty) return;
  line.style.fontSize = '';
  mask.style.width = '';
  var size = parseFloat(getComputedStyle(line).fontSize);
  var most = Number(line.getAttribute('data-rows'));
  var floor = Math.max(20, size * Number(line.getAttribute('data-floor') || 0.6));
  var pad = parseFloat(getComputedStyle(line).paddingTop) + parseFloat(getComputedStyle(line).paddingBottom);
  var rows = function () { return Math.round((line.offsetHeight - pad) / parseFloat(getComputedStyle(line).lineHeight)); };
  // A single word that is broken over two rows is worse than a smaller one.
  var broken = function () { return !electionWholeWords(line, mask); };
  while (size > floor && (rows() > most || broken())) { size = Math.max(floor, size - 2); line.style.fontSize = size + 'px'; }
  // Past that it takes more rows, and gets as small as it must to stay in its room.
  var high = Number(line.getAttribute('data-high'));
  while (high && size > 20 && line.offsetHeight > high) { size = Math.max(20, size - 1); line.style.fontSize = size + 'px'; }
  if (rows() < 2 || line.hasAttribute('data-wide')) return;
  // Two rows leave the plate as wide as it may be. It closes round the longer one.
  var range = document.createRange();
  range.selectNodeContents(line);
  var boxes = range.getClientRects();
  var from = Infinity;
  var to = -Infinity;
  for (var j = 0; j < boxes.length; j++) { from = Math.min(from, boxes[j].left); to = Math.max(to, boxes[j].right); }
  var seen = getComputedStyle(line);
  if (to > from) mask.style.width = Math.ceil(to - from + parseFloat(seen.paddingLeft) + parseFloat(seen.paddingRight) + 2) + 'px';
}
// Whether every word stands whole on its row: breaking words then changes nothing.
function electionWholeWords(el, box) {
  var high = el.offsetHeight;
  el.style.overflowWrap = 'normal';
  var whole = el.scrollWidth <= box.clientWidth + 1 && el.offsetHeight === high;
  el.style.overflowWrap = '';
  return whole;
}
// Letters made smaller until `fits` says yes, never under 20 px.
function electionShrink(el, size, fits) {
  el.style.fontSize = size + 'px';
  while (size > 20 && !fits(el)) { size = Math.max(20, size - 1); el.style.fontSize = size + 'px'; }
  return size;
}
function electionType() { return Number(getComputedStyle(document.querySelector(ROOT)).getPropertyValue('--type-scale')) || 1; }

// ---- Pictures ----
// One that cannot be loaded is no picture: what stands in its place is shown instead.
function electionPictures() {
  var pictures = document.querySelectorAll(ROOT + ' img');
  for (var i = 0; i < pictures.length; i++) electionPicture(pictures[i]);
}
function electionPicture(picture) {
  if (!picture.electionWatched) {
    picture.electionWatched = true;
    picture.addEventListener('error', function () {
      if (!picture.getAttribute('src') || picture.electionLost === picture.src) return;
      picture.electionLost = picture.src;
      electionDress(true);
    });
    picture.addEventListener('load', function () {
      if (picture.electionLost !== picture.src) return;
      picture.electionLost = '';
      picture.style.display = '';
      picture.parentNode.classList.add('has-image');
      electionDress(true);
    });
    // It may have failed before anybody listened.
    if (picture.complete && picture.getAttribute('src')) picture.src = picture.src;
  }
  if (picture.getAttribute('src') && picture.electionLost === picture.src) {
    picture.style.display = 'none';
    picture.parentNode.classList.remove('has-image');
  }
}

// ---- An update on air moves to the new values ----
// electionDress() writes the new values first and then draws the way there. A mark is one thing that
// moves: `to` holds its numbers, `draw` puts them on the screen, `born` is where a new one comes from.
var glideSeconds = 0.8;            // how long the change takes at speed 1
var electionMarks = [];
var electionDrawn = {};            // the numbers on the screen now
var electionGlide = null;
var electionWho = '';              // whose numbers they are
function electionMark(key, to, draw, born) { electionMarks.push({ key: key, to: to, draw: draw, born: born || to }); }
function electionPut(key, now) { electionDrawn[key] = now; }
function electionDraw(from, at) {
  electionMarks.forEach(function (mark) {
    var was = from && from[mark.key] || mark.born;
    var now = {};
    for (var name in mark.to) {
      var a = was[name];
      var b = mark.to[name];
      now[name] = at >= 1 || typeof a !== 'number' || typeof b !== 'number' ? b : a + (b - a) * at;
    }
    electionPut(mark.key, now);
    mark.draw(now, at >= 1);
  });
}
function electionShown() {
  var root = document.querySelector(ROOT);
  if (!root || !(parseFloat(getComputedStyle(root).opacity) > 0)) return false;
  if (typeof noacgOutActive === 'function' && noacgOutActive()) return false;
  return !document.hidden || !!window.__noacgRender;
}
function electionDrop() { var glide = electionGlide; electionGlide = null; if (glide && glide.tween) glide.tween.kill(); }
function electionLand() { if (electionGlide) { electionDrop(); electionDraw(null, 1); } }

function electionDress(live) {
  if (!document.querySelector(ROOT)) return;
  electionInk();
  electionPictures();
  electionMarks = [];
  if (typeof electionBuild === 'function') electionBuild();
  var lines = document.querySelectorAll('[data-rows]');
  for (var i = 0; i < lines.length; i++) electionFit(lines[i]);
  if (typeof electionAfter === 'function') electionAfter();
  // Numbers roll from old to new only while they are the same one's.
  var who = electionOf();
  if (who !== electionWho) electionDrawn = {};
  electionWho = who;
  var goal = who + JSON.stringify(electionMarks.map(function (mark) { return [mark.key, mark.to]; }));
  var from = electionDrawn;
  electionDrawn = {};
  if (electionGlide && electionGlide.goal === goal && electionShown()) { electionDraw(electionGlide.from, electionGlide.at); return; }  // the same values again
  electionDrop();
  if (!live || !electionShown() || typeof gsap === 'undefined') { electionDraw(null, 1); return; }
  var glide = { goal: goal, from: from, at: 0, tween: null };
  electionGlide = glide;
  electionDraw(from, 0);
  glide.tween = gsap.to(glide, {
    at: 1,
    duration: Math.min(1.1, glideSeconds / (NOACG_ANIM.speed || 1)),
    ease: 'power3.out',            // never past either figure
    onUpdate: function () { if (electionGlide === glide) electionDraw(glide.from, glide.at); },
    onComplete: function () { if (electionGlide === glide) electionLand(); },
    onInterrupt: function () { if (electionGlide === glide) electionLand(); }
  });
}
function electionRest() { electionDress(false); }
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', electionRest); else electionRest();
if (document.fonts && document.fonts.ready) {
  // The accented letters are in a file of their own, so both are fetched before anything is measured.
  if (document.fonts.forEach) document.fonts.forEach(function (face) { face.load().then(null, function () {}); });
  document.fonts.ready.then(electionRest);
  if (document.fonts.addEventListener) document.fonts.addEventListener('loadingdone', electionRest);
}
// A reset clears every size that was set here.
if (typeof noacgResetGraphic === 'function') {
  (function (reset) { noacgResetGraphic = function () { electionLand(); reset.apply(this, arguments); electionRest(); }; })(noacgResetGraphic);
}
