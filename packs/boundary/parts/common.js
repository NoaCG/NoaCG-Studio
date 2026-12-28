function el(id) { return document.getElementById(id); }
function one(name) { return document.querySelector(ROOT + '-' + name); }
function all(name) { return Array.prototype.slice.call(document.querySelectorAll(ROOT + '-' + name)); }
function trim(s) { return String(s === undefined || s === null ? '' : s).replace(/^\s+|\s+$/g, ''); }
function val(id) { return el(id) ? trim(el(id).textContent) : ''; }
// A list field: a row for each line, its cells between the bars.
function rowsOf(id, most) {
  return (el(id) ? el(id).textContent : '').split('\n').map(function (row) { return row.split('|').map(trim); })
    .filter(function (row) { return row.join(''); }).slice(0, most);
}
function make(tag, name, text) {
  var node = document.createElement(tag);
  node.className = name.split(' ').map(function (one) { return ROOT.slice(1) + '-' + one; }).join(' ');
  if (text !== undefined) { node.textContent = text; }
  return node;
}
// A line of text in its mask, as the fields have it. `rows` and `high` are what fit() may use.
function line(name, text, rows, high) {
  var mask = make('div', 'mask ' + name);
  var span = make('span', name + '-text', text);
  span.setAttribute('data-rows', rows);
  if (high) { span.setAttribute('data-high', high); }
  mask.appendChild(span);
  return mask;
}
function motionSpeed() { return typeof NOACG_ANIM !== 'undefined' && NOACG_ANIM.speed ? NOACG_ANIM.speed : 1; }

// The only addresses a picture field may set: a path in the package, http(s), a picture's own data,
// a blob or a local file.
function pictureAddress(value) {
  var url = value == null ? '' : String(value).replace(/^[\u0000-\u0020]+|[\u0000-\u0020]+$/g, '');
  if (url === 'none') { return ''; }   // what SPX sends when no picture is chosen
  var scheme = /^([a-z][a-z0-9+.-]*):/i.exec(url.replace(/[\t\n\r]/g, ''));
  if (!scheme) { return url; }
  var name = scheme[1].toLowerCase();
  if (name === 'http' || name === 'https' || name === 'blob' || name === 'file') { return url; }
  return name === 'data' && /^data:image\//i.test(url) ? url : '';
}
var given = {};   // what the fields were last sent
function setFieldValue(node, value) {
  given[node.id] = trim(value);
  if (node.tagName === 'IMG') {
    var src = pictureAddress(value);
    if (src) { node.src = src; node.style.display = ''; } else { node.removeAttribute('src'); node.style.display = 'none'; }
    node.parentNode.classList.toggle('has-image', !!src);
  } else { node.textContent = value === null || value === undefined ? '' : String(value); }
}

// ---- Letters on a team's colour: whichever of the two inks of the plates reads best on it ----
function lightOf(css) {
  var parts = /rgba?\(([^)]+)\)/.exec(css);
  if (!parts) { return null; }
  var rgb = parts[1].split(/[ ,\/]+/);
  var sum = 0;
  for (var i = 0; i < 3; i += 1) {
    var c = Number(rgb[i]) / 255;
    sum += [0.2126, 0.7152, 0.0722][i] * (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  }
  return sum;
}
function contrast(a, b) { return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); }
function chooseInk() {
  ['accent', 'second'].forEach(function (name, i) {
    var seen = getComputedStyle(one('ink' + (i + 1)));
    var ground = lightOf(seen.backgroundColor);
    var plate = lightOf(seen.borderTopColor);
    var text = lightOf(seen.outlineColor);
    if (ground === null || plate === null || text === null) { return; }
    document.querySelector(ROOT).style.setProperty('--on-' + name, contrast(ground, plate) >= contrast(ground, text) ? 'var(--panel-bg)' : 'var(--text-color)');
  });
}
// The plates of a graphic about one team take that team's colour. `id` holds 1 or 2.
function wearSide(id) {
  var two = val(id) === '2';
  all('side').forEach(function (node) {
    node.classList.toggle(ROOT.slice(1) + '-one', !two);
    node.classList.toggle(ROOT.slice(1) + '-two', two);
  });
  return two ? 2 : 1;
}

// ---- A line of text finds its room ----
// It grows sideways as far as its mask may, then takes up to data-rows rows, then gets smaller. Past 60 %
// of its size it takes more rows, and gets as small as data-high asks. Never under 20 px and never cut: what
// is still too much makes its plate taller.
function fit(span) {
  var mask = span.parentNode;
  var empty = !trim(span.textContent);
  mask.classList.toggle('is-empty', empty);
  span.style.fontSize = '';
  mask.style.width = '';
  if (empty) { return; }
  var scale = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--scale')) || 1;
  var size = parseFloat(getComputedStyle(span).fontSize);
  var lines = Number(span.getAttribute('data-rows')) || 1;
  var high = (Number(span.getAttribute('data-high')) || 0) * scale;
  var floor = Math.max(20, size * (Number(span.getAttribute('data-least')) || 0.6));
  var rows = function () { return Math.round(span.offsetHeight / parseFloat(getComputedStyle(span).lineHeight)); };
  // A word is broken only when it is wider than the room at 20 px too.
  span.style.overflowWrap = 'normal';
  span.style.wordBreak = 'normal';
  var wide = function () { return span.scrollWidth > mask.clientWidth + 1; };
  var tall = function () { return high && span.offsetHeight > high; };
  while (size > floor && (rows() > lines || wide() || tall())) { size = Math.max(floor, size - 1); span.style.fontSize = size + 'px'; }
  while (size > 20 && (wide() || tall())) { size = Math.max(20, size - 1); span.style.fontSize = size + 'px'; }
  if (wide()) { span.style.overflowWrap = ''; span.style.wordBreak = ''; }
  if (rows() < 2 || span.hasAttribute('data-wide') || (rows() > 4 && span.hasAttribute('data-round'))) { return; }
  // Several rows leave the mask as wide as it may be. It closes round them as far as the rows stay as they
  // are. Layout sizes, not drawn ones: the plate may be scaled just then.
  var tallest = span.offsetHeight;
  var least = 1;
  var most = mask.clientWidth;
  while (most - least > 2) {
    var half = Math.round((least + most) / 2);
    mask.style.width = half + 'px';
    if (span.offsetHeight <= tallest && !(span.scrollWidth > mask.clientWidth)) { most = half; } else { least = half; }
  }
  mask.style.width = most + 1 + 'px';
}
function fitAll(part) {
  var spans = part.querySelectorAll('[data-rows]');
  for (var i = 0; i < spans.length; i += 1) { fit(spans[i]); }
}
// A plate goes when none of its lines has a word. `data-plate` marks one.
function dress() {
  if (!document.querySelector(ROOT)) { return; }
  chooseInk();
  if (typeof build === 'function') { build(); }
  one('box').classList.toggle('is-empty', !one('box').querySelector('.has-image') && !Array.prototype.some.call(one('box').querySelectorAll('[data-rows], [data-word]'), function (node) { return trim(node.textContent); }));
  var i;
  var plates = document.querySelectorAll('[data-plate]');
  for (i = 0; i < plates.length; i += 1) {
    var words = Array.prototype.some.call(plates[i].querySelectorAll('[data-rows], [data-word]'), function (span) { return trim(span.textContent); });
    plates[i].classList.toggle('is-empty', !words && !plates[i].querySelector('.has-image:not(.is-away)'));
  }
  fitAll(document);
  if (typeof settle === 'function') { settle(); }
}

// ---- Number plates, as they hang on the board of a cricket ground ----
// A plate for each figure; the rest stands between them. Words get one plate of their own.
function hang(node, text) {
  text = trim(text);
  if (node.getAttribute('data-shown') === text) { return; }
  var before = node.getAttribute('data-shown');
  node.setAttribute('data-shown', text);
  node.classList.toggle('is-empty', !text);
  var old = Array.prototype.slice.call(node.children).map(function (tile) { return tile.textContent; });
  node.textContent = '';
  if (!text) { return; }
  if (!/^[\d .,:*%+\/()\u2013\u2212-]{1,9}$/.test(text)) {
    var plate = make('div', 'tile wide');
    plate.appendChild(line('plate-words', text, 2, Number(node.getAttribute('data-tall')) || 0));
    node.appendChild(plate);
    return; }
  text.split('').forEach(function (sign, i) {
    var tile = make('i', /\d/.test(sign) ? 'tile' : 'sign');
    tile.appendChild(make('b', 'figure', sign === '-' ? '\u2013' : sign));
    node.appendChild(tile);
    // Counted from the right: 99 to 100 hangs a new plate in front.
    var was = old[old.length - (text.length - i)];
    if (before !== null && airs() && was !== tile.textContent) {
      gsap.fromTo(tile.firstChild, { yPercent: -110 }, { yPercent: 0, duration: 0.4 / motionSpeed(), ease: 'power3.out', clearProps: 'transform' });
    }
  });
}
function airs() { return typeof noacgMachineState === 'function' && (noacgMachineState().groups || {}).main === 'onair'; }
