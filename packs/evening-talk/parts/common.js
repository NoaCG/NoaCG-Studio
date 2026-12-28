/* ── Evening Talk: what every graphic of the set does ── */
// The letters on the curtain are whichever of the two inks reads best on it, so a new curtain
// colour never needs a second choice. An empty line takes its place with it, and a long one grows
// sideways, then takes a second row, then gets smaller.
function lightOf(css) {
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
function contrastOf(a, b) { return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); }

function chooseInk(root) {
  var seen = getComputedStyle(root.querySelector('.' + SET_ROOT + '-ink'));
  var accent = lightOf(seen.backgroundColor);
  var dark = lightOf(seen.outlineColor);
  var light = lightOf(seen.borderTopColor);
  if (accent === null || dark === null || light === null) return;
  root.style.setProperty('--on-accent', contrastOf(accent, light) >= Math.min(3.4, contrastOf(accent, dark)) ? 'var(--panel-bg)' : 'var(--text-color)');
}

// data-rows: how many rows a line may take before it gets smaller. data-high: the most height, in px.
function fitLine(line) {
  var empty = !line.textContent.replace(/\s+/g, '');
  line.classList.toggle('is-empty', empty);
  line.style.fontSize = '';
  line.style.width = '';
  if (empty) return;
  var style = getComputedStyle(line);
  var size = parseFloat(style.fontSize);
  var least = Math.min(size, 20);
  var floor = Math.max(least, size * Number(line.getAttribute('data-floor') || 0.62));
  var most = Number(line.getAttribute('data-rows'));
  var high = Number(line.getAttribute('data-high'));
  var rows = function () { return Math.round(line.offsetHeight / parseFloat(getComputedStyle(line).lineHeight)); };
  while (size > floor && rows() > most) { size = Math.max(floor, size - 2); line.style.fontSize = size + 'px'; }
  // Past that it takes more rows, and gets as small as it must to stay in the picture.
  while (high && size > least && line.offsetHeight > high) { size = Math.max(least, size - 2); line.style.fontSize = size + 'px'; }
  if (rows() < 2 || line.hasAttribute('data-wide')) return;
  // Two rows leave the card as wide as it may be. It closes round the longer one.
  var range = document.createRange();
  range.selectNodeContents(line);
  var boxes = range.getClientRects();
  var from = Infinity;
  var to = -Infinity;
  for (var j = 0; j < boxes.length; j++) { from = Math.min(from, boxes[j].left); to = Math.max(to, boxes[j].right); }
  if (to > from) line.style.width = Math.ceil(to - from + 3) + 'px';
}

// data-fold: about how wide one fold is, in px. A longer name gets more folds, not wider ones.
function hangFolds(folds) {
  var count = Number(folds.getAttribute('data-folds')) || Math.max(3, Math.round(folds.offsetWidth / Number(folds.getAttribute('data-fold'))));
  while (folds.children.length > count) folds.removeChild(folds.lastChild);
  while (folds.children.length < count) folds.appendChild(document.createElement('i'));
}

// A picture that cannot be loaded gives its place back, until it loads or another one is chosen.
function pictureCame(event) {
  var picture = event.target;
  if (!picture || picture.tagName !== 'IMG') return;
  picture.failed = event.type === 'error' ? picture.getAttribute('src') : null;
  if (event.type === 'load') picture.parentNode.classList.add('has-image');
  dressSet();
}
document.addEventListener('error', pictureCame, true);
document.addEventListener('load', pictureCame, true);

function dressSet() {
  var root = document.querySelector('.' + SET_ROOT);
  if (!root) return;
  chooseInk(root);
  var i;
  var pictures = root.querySelectorAll('img');
  for (i = 0; i < pictures.length; i++) {
    if (pictures[i].failed && pictures[i].failed === pictures[i].getAttribute('src')) pictures[i].parentNode.classList.remove('has-image');
  }
  if (typeof drawRows === 'function') drawRows(root);
  var parts = root.querySelectorAll('[data-part]');
  for (i = 0; i < parts.length; i++) parts[i].classList.remove('is-gone');
  var lines = root.querySelectorAll('[data-rows]');
  for (i = 0; i < lines.length; i++) fitLine(lines[i]);
  // A part goes when nothing is left in it. The inner ones stand later in the page and are asked first.
  for (i = parts.length - 1; i >= 0; i--) {
    parts[i].classList.toggle('is-gone', !parts[i].querySelector('[data-rows]:not(.is-empty), .has-image, .has-rows'));
  }
  if (typeof fitCard === 'function') fitCard(root);
  var folds = root.querySelectorAll('.' + SET_ROOT + '-folds');
  for (i = 0; i < folds.length; i++) hangFolds(folds[i]);
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', dressSet); else dressSet();
if (document.fonts && document.fonts.ready) {
  document.fonts.ready.then(dressSet);
  // An accented letter can bring a file of its own, later.
  if (document.fonts.addEventListener) document.fonts.addEventListener('loadingdone', dressSet);
}
// A reset clears every size that was set here.
if (typeof noacgResetGraphic === 'function') {
  (function (reset) { noacgResetGraphic = function () { reset.apply(this, arguments); dressSet(); }; })(noacgResetGraphic);
}
