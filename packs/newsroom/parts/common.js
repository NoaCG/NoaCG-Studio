// The News Desk set. SPX calls update(), play(), stop(), next().

// The only addresses a picture field may set: a path in the package, http(s), a data:image payload,
// a blob or a local file.
function pictureAddress(value) {
  var url = value == null ? '' : String(value).replace(/^[\u0000-\u0020]+|[\u0000-\u0020]+$/g, '');
  if (url === 'none') return '';   // what SPX sends when no picture is chosen
  var scheme = /^([a-z][a-z0-9+.-]*):/i.exec(url.replace(/[\t\n\r]/g, ''));
  if (!scheme) return url;
  var name = scheme[1].toLowerCase();
  if (name === 'http' || name === 'https' || name === 'blob' || name === 'file') return url;
  if (name === 'data' && /^data:image\//i.test(url)) return url;
  return '';
}

// Words are written as plain text. A picture field gets its address, and is hidden without one.
function setFieldValue(el, value) {
  if (el.tagName === 'IMG') {
    var src = pictureAddress(value);
    if (src) { el.src = src; el.style.display = ''; }
    else { el.removeAttribute('src'); el.style.display = 'none'; }
    if (el.parentNode && el.parentNode.classList) el.parentNode.classList.toggle('has-image', !!src);
  } else {
    el.textContent = value == null ? '' : value;
  }
}

function update(data) {
  var fields = (typeof data === 'string') ? JSON.parse(data) : data;
  for (var key in fields) {
    var el = document.getElementById(key);
    if (el) setFieldValue(el, fields[key]);
  }
  deskDress();
}

function play() {
  gsap.killTweensOf('*');
  if (typeof deskStart === 'function') deskStart();
  deskDress();
  buildInTimeline();
}

function stop() {
  gsap.killTweensOf('*');
  buildOutTimeline();
}

function next() {
  return (typeof revealNextStep === 'function') ? revealNextStep() : null;
}

function deskText(id) {
  var el = document.getElementById(id);
  return el ? el.textContent.replace(/^\s+|\s+$/g, '') : '';
}
// How high a panel on the right may be: between the channel at the top and breaking news below, which
// both grow with the size of the graphic. 664 pixels at size 1.
function deskRoom() {
  var scale = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--scale'));
  return 972 - 308 * (scale > 0 ? scale : 1);
}
function deskHide(where, hide) {
  var all = document.querySelectorAll(where);
  for (var i = 0; i < all.length; i++) all[i].classList.toggle('is-empty', !!hide);
}

// The letters on the two colours are whichever of the graphic's own two inks reads best there, so a
// new colour never needs a second choice.
function deskLight(css) {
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
function deskContrast(a, b) { return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); }
function deskInk() {
  var plates = document.querySelectorAll('.desk-ink');
  for (var i = 0; i < plates.length; i++) {
    var seen = getComputedStyle(plates[i]);
    var plate = deskLight(seen.backgroundColor);
    var words = deskLight(seen.outlineColor);
    var sheet = deskLight(seen.borderTopColor);
    if (plate === null || words === null || sheet === null) continue;
    var name = plates[i].classList.contains('desk-ink-alert') ? '--on-alert' : '--on-accent';
    var pick = deskContrast(plate, sheet) >= Math.min(3.4, deskContrast(plate, words)) ? 'var(--panel-bg)' : 'var(--text-color)';
    document.querySelector(DESK_ROOT).style.setProperty(name, pick);
  }
}

// A line of words grows sideways to its max-width, then takes another row (data-rows), then gets
// smaller. data-high is the most height it may take, whatever is typed. data-least is its smallest size.
function deskFit(line) {
  var empty = !line.textContent.replace(/\s+/g, '');
  line.classList.toggle('is-empty', empty);
  line.style.fontSize = '';
  line.style.width = '';
  line.style.maxWidth = '';
  if (empty || !line.offsetHeight) return;
  var size = parseFloat(getComputedStyle(line).fontSize);
  var soft = size * 0.72;
  var least = Math.min(size, Number(line.getAttribute('data-least') || 20));
  var most = Number(line.getAttribute('data-rows') || 1);
  var high = Number(line.getAttribute('data-high') || 0);
  var rows = function () { return Math.round(line.offsetHeight / parseFloat(getComputedStyle(line).lineHeight)); };
  while (size > least && ((size > soft && rows() > most) || (high && line.offsetHeight > high))) {
    size = Math.max(least, size - 1);
    line.style.fontSize = size + 'px';
  }
  // Even at its smallest it is too high for its strip: the line may be wider, up to data-grow.
  var grow = Number(line.getAttribute('data-grow') || 0);
  for (var wide = parseFloat(getComputedStyle(line).maxWidth); grow && wide < grow && line.offsetHeight > high; wide += 20) line.style.maxWidth = wide + 20 + 'px';
  if (rows() < 2 || line.hasAttribute('data-wide')) return;
  // Two rows leave the line as wide as it may be. It closes round the longer one.
  var range = document.createRange();
  range.selectNodeContents(line);
  var boxes = range.getClientRects();
  var from = Infinity;
  var to = -Infinity;
  for (var i = 0; i < boxes.length; i++) { from = Math.min(from, boxes[i].left); to = Math.max(to, boxes[i].right); }
  if (to > from) line.style.width = Math.ceil(to - from + 2) + 'px';
}

function deskDress() {
  if (!document.querySelector(DESK_ROOT)) return;
  deskInk();
  if (typeof deskBefore === 'function') deskBefore();
  var lines = document.querySelectorAll('.desk-line');
  for (var i = 0; i < lines.length; i++) deskFit(lines[i]);
  if (typeof deskAfter === 'function') deskAfter();
}
