/* ── Basics: what every graphic of the set does ── */
// The letters on the accent color are whichever of the graphic's two inks reads best on it, so a
// new accent color never needs a second choice. An empty line takes its plate with it, and a long
// one grows sideways, then takes a second row, then gets smaller.
function basicsLight(css) {
  var parts = /rgba?\(([^)]+)\)/.exec(css);
  if (!parts) return null;
  var rgb = parts[1].split(/[ ,\/]+/);
  var sum = 0;
  for (var i = 0; i < 3; i++) {
    var c = Number(rgb[i]) / 255;
    sum += [0.2126, 0.7152, 0.0722][i] * (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  }
  return sum;
}
function basicsContrast(a, b) { return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); }

function basicsInk() {
  var root = document.querySelector(BASICS_ROOT);
  var plate = root.querySelector('.' + BASICS_ROOT.slice(1) + '-ink');
  if (!plate) return;
  var seen = getComputedStyle(plate);
  var accent = basicsLight(seen.backgroundColor);
  var dark = basicsLight(seen.outlineColor);
  var light = basicsLight(seen.borderTopColor);
  if (accent === null || dark === null || light === null) return;
  root.style.setProperty('--bare', light >= dark ? 'var(--panel-bg)' : 'var(--text-color)');
  root.style.setProperty('--on-accent', basicsContrast(accent, light) >= Math.min(3.4, basicsContrast(accent, dark)) ? 'var(--panel-bg)' : 'var(--text-color)');
}

// The fields whose words are too long for their place even at the smallest size: nothing is cut, and
// NoaCG's control page asks this to say so beside the field.
var basicsOver = [];
function noacgTextOverflow() { return basicsOver.slice(); }

// Whether a word of its own stands on two rows. A row may end at a space, a hyphen or a slash, and between
// any two letters of a script that sets no spaces, such as Chinese or Thai, and between emoji.
function basicsSplit(line) {
  var text = line.firstChild;
  if (!text || text.nodeType !== 3) return false;
  var words = /[^\s\-\u2010-\u2015\/\u00ad\u200b\u0e00-\u0eff\u1000-\u109f\u1780-\u17ff\u2600-\u27bf\u3000-\u9fff\uac00-\ud7af\ud800-\udfff\uf900-\ufaff\ufe0f\uff00-\uffef]{2,}/g;
  var range = document.createRange();
  var word;
  while ((word = words.exec(text.data))) {
    range.setStart(text, word.index);
    range.setEnd(text, word.index + word[0].length);
    var boxes = range.getClientRects();
    for (var i = 1; i < boxes.length; i++) if (Math.abs(boxes[i].top - boxes[0].top) > boxes[0].height / 2) return true;
  }
  return false;
}

// A larger text size in the style makes the words larger where there is room, never the smallest size they may
// get. So every smallest size is a share of this one.
function basicsPlain(size) {
  var style = getComputedStyle(document.documentElement);
  var larger = (parseFloat(style.getPropertyValue('--scale')) || 1) * (parseFloat(style.getPropertyValue('--type-scale')) || 1);
  return size / Math.max(1, larger);
}

// A line of text: data-rows is the most rows it may take, data-floor the smallest share of its size.
function basicsFit(line) {
  var mask = line.parentNode;
  var plate = mask.parentNode;
  var empty = !line.textContent.replace(/\s+/g, '');
  mask.classList.toggle('is-empty', empty);
  var masks = plate.querySelectorAll('[data-rows]');
  var left = 0;
  for (var i = 0; i < masks.length; i++) if (!masks[i].parentNode.classList.contains('is-empty')) left++;
  plate.classList.toggle('is-empty', !left);
  if (empty) return;
  line.style.fontSize = '';
  mask.style.width = '';
  var size = parseFloat(getComputedStyle(line).fontSize);
  var most = Number(line.getAttribute('data-rows'));
  var floor = basicsPlain(size) * Number(line.getAttribute('data-floor') || 0.6);
  var rows = function () { return Math.round(line.offsetHeight / parseFloat(getComputedStyle(line).lineHeight)); };
  while (size > floor && (rows() > most || line.scrollWidth > mask.clientWidth + 1 || basicsSplit(line))) {
    size = Math.max(floor, size - 2);
    line.style.fontSize = size + 'px';
  }
  // Past that it takes more rows, which the control page is told, and gets as small as it must to stay in the picture.
  var high = Number(line.getAttribute('data-high'));
  while (high && size > 24 && line.offsetHeight > high) { size = Math.max(24, size - 2); line.style.fontSize = size + 'px'; }
  if (line.id && (line.scrollWidth > mask.clientWidth + 1 || (high ? line.offsetHeight > high : rows() > most) || basicsSplit(line))) basicsOver.push(line.id);
  if (rows() < 2 || line.hasAttribute('data-wide')) return;
  basicsClose(line);
}

// Two rows leave the plate as wide as it may be. It closes round the longer one.
function basicsClose(line) {
  var range = document.createRange();
  range.selectNodeContents(line);
  var boxes = range.getClientRects();
  var from = Infinity;
  var to = -Infinity;
  for (var j = 0; j < boxes.length; j++) { from = Math.min(from, boxes[j].left); to = Math.max(to, boxes[j].right); }
  if (to > from) line.parentNode.style.width = Math.ceil(to - from + parseFloat(getComputedStyle(line).paddingRight) + 2) + 'px';
}

function basicsDress() {
  if (!document.querySelector(BASICS_ROOT)) return;
  basicsInk();
  basicsOver = [];
  if (typeof basicsRows === 'function') basicsRows();
  var lines = document.querySelectorAll('[data-rows]');
  for (var i = 0; i < lines.length; i++) basicsFit(lines[i]);
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', basicsDress); else basicsDress();
if (document.fonts && document.fonts.ready) {
  document.fonts.ready.then(basicsDress);
  // An accented letter can bring a file of its own, later.
  if (document.fonts.addEventListener) document.fonts.addEventListener('loadingdone', basicsDress);
}
// A color or a size that is tried in a preview is set on the page itself, without a new start.
if (window.MutationObserver) new MutationObserver(basicsDress).observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
// A reset clears every size that was set here.
if (typeof noacgResetGraphic === 'function') {
  (function (reset) { noacgResetGraphic = function () { reset.apply(this, arguments); basicsDress(); }; })(noacgResetGraphic);
}
