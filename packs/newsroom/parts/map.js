
// ── The map ── Drawn here from the world in MAP, round the place in the field for latitude and longitude.
var MAP_LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_!*,:;[]{}|~^@%$+';
var MAP_WIDE = { near: 700, country: 1200, continent: 4200, world: 16000 };  // how many kilometres the card is wide
var mapRead = null;
var mapDrawn = '';
var mapMoved = 0;                  // how far the pin stands from the middle

// Each line in a layer: how many points, where the first one is, then the steps from point to point.
function mapLines(text) {
  var at = 0;
  var value = {};
  for (var i = 0; i < MAP_LETTERS.length; i++) value[MAP_LETTERS.charAt(i)] = i;
  var one = function () { return value[text.charAt(at++)]; };
  var whole = function () { return (one() * 80 + one()) * 80 + one(); };
  var step = function () { var n = one(); if (n >= 64) n = 64 + (n - 64) * 80 + one(); return n % 2 ? -(n + 1) / 2 : n / 2; };
  var lines = [];
  while (at < text.length) {
    var count = whole();
    var x = whole();
    var y = whole();
    var line = [x, y];
    var box = [x, y, x, y];
    for (var k = 1; k < count; k++) {
      x += step();
      y += step();
      line.push(x, y);
      box = [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)];
    }
    lines.push({ at: line, box: box });
  }
  return lines;
}

// What of a closed shape lies inside the window: cut along one side after the other.
function mapCut(shape, window) {
  for (var side = 0; side < 4 && shape.length; side++) {
    var axis = side % 2;
    var edge = window[side];
    var into = side < 2 ? 1 : -1;
    var out = [];
    for (var i = 0; i < shape.length; i++) {
      var a = shape[(i + shape.length - 1) % shape.length];
      var b = shape[i];
      var ina = (a[axis] - edge) * into >= 0;
      var inb = (b[axis] - edge) * into >= 0;
      if (ina !== inb) {
        var t = (edge - a[axis]) / (b[axis] - a[axis]);
        out.push(axis ? [a[0] + (b[0] - a[0]) * t, edge] : [edge, a[1] + (b[1] - a[1]) * t]);
      }
      if (inb) out.push(b);
    }
    shape = out;
  }
  return shape;
}

function mapHeight(lat) { return Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360)) * 180 / Math.PI; }

// "60.17, 24.94", with a point or a comma in the numbers, and N, S, E or W after them.
function mapPoint(text) {
  var parts = /^([+\-\u2212]?\d{1,2}(?:[.,]\d+)?)\s*\u00b0?\s*([NS])?(?:\s*[,;]\s*|\s+)([+\-\u2212]?\d{1,3}(?:[.,]\d+)?)\s*\u00b0?\s*([EW])?$/i.exec(text);
  if (!parts) return null;
  // With a letter, the letter alone says which side: "-33.87 S" is south.
  var number = function (one, turn, back) {
    var n = Number(one.replace(',', '.').replace('\u2212', '-'));
    return turn ? Math.abs(n) * (turn.toUpperCase() === back ? -1 : 1) : n;
  };
  var lat = number(parts[1], parts[2], 'S');
  var lon = number(parts[3], parts[4], 'W');
  return Math.abs(lat) <= 85 && Math.abs(lon) <= 180 ? { lat: lat, lon: lon } : null;
}

function mapDraw(point, wide, borders) {
  if (!mapRead) mapRead = { land: mapLines(MAP.land), lakes: mapLines(MAP.lakes), borders: mapLines(MAP.borders), open: mapLines(MAP.open) };
  // Mercator, with the place in the middle: 720 wide, 640 high.
  var degrees = Math.min(330, wide / (111.32 * Math.cos(point.lat * Math.PI / 180)));
  var scale = 720 / degrees;
  var middle = mapHeight(point.lat);
  // Zoomed far out near a pole there is no more world above: the picture moves, and the pin with it.
  var shift = 0;
  var top = mapHeight(84);
  var half = 230 / scale;             // about what is in sight above the pin
  if (half < top) shift = Math.max(-top + half, Math.min(top - half, middle)) - middle;
  var project = function (x, y) { return [360 + (x / 100 - 180 - point.lon) * scale, 320 - (mapHeight(Math.max(-85, Math.min(85, y / 100 - 90))) - middle - shift) * scale]; };
  var window = [-20, -20, 740, 660];
  var draw = function (lines, closed) {
    var d = '';
    for (var turn = -1; turn <= 1; turn++) {
      for (var i = 0; i < lines.length; i++) {
        var a = project(lines[i].box[0] + turn * 36000, lines[i].box[3]);
        var b = project(lines[i].box[2] + turn * 36000, lines[i].box[1]);
        if (a[0] > 740 || b[0] < -20 || a[1] > 660 || b[1] < -20) continue;
        // Islands smaller than a dot are left out.
        if (closed && b[0] - a[0] < 1.5 && b[1] - a[1] < 1.5) continue;
        var shape = [];
        for (var k = 0; k < lines[i].at.length; k += 2) shape.push(project(lines[i].at[k] + turn * 36000, lines[i].at[k + 1]));
        if (closed) shape = mapCut(shape, window);
        var last = null;
        for (var p = 0; p < shape.length; p++) {
          if (last && p < shape.length - 1 && Math.abs(shape[p][0] - last[0]) + Math.abs(shape[p][1] - last[1]) < 0.8) continue;
          last = shape[p];
          d += (p ? 'L' : 'M') + last[0].toFixed(1) + ' ' + last[1].toFixed(1);
        }
        if (closed && shape.length) d += 'Z';
      }
    }
    return d;
  };
  document.getElementById('map-world').innerHTML =
    '<path class="map-land" fill-rule="evenodd" d="' + draw(mapRead.land, true) + '"/>' +
    (borders ? '<path class="map-border" d="' + draw(mapRead.borders, false) + '"/><path class="map-border map-open" d="' + draw(mapRead.open, false) + '"/>' : '') +
    '<path class="map-water" fill-rule="evenodd" d="' + draw(mapRead.lakes, true) + '"/>';
  mapMoved = shift * scale;
}

function deskBefore() {
  var own = !!document.querySelector('.map .desk-logo.has-image');
  var point = own ? null : mapPoint(deskText('f3'));
  var borders = deskText('f5') !== 'no';
  var wide = MAP_WIDE[deskText('f4')] || MAP_WIDE.country;
  var key = point ? [point.lat, point.lon, wide, borders].join() : '';
  if (point && key !== mapDrawn) { mapDraw(point, wide, borders); mapDrawn = key; }
  // A reset takes this away, so it is set each time.
  document.querySelector('.map-pin').style.marginTop = point && mapMoved ? 'calc(' + mapMoved.toFixed(1) + 'px - 22px * var(--scale))' : '';
  var words = deskText('f1') || deskText('f2');
  deskHide('.map-pin', !point);
  deskHide('.map-field', !own && !point);
  deskHide('.map .desk-sheet', !words);
  var none = !own && !point && !words;
  deskHide('.map .desk-rule', none);
  deskHide('.map .desk-bar', none && !deskText('f0'));
  document.querySelector('.map .desk-bar').classList.toggle('is-bare', !deskText('f0'));
  document.querySelector('.map').style.height = own || point ? '' : 'auto';
}
