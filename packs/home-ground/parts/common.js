  // Shared by every graphic in the set (parts/assemble.mjs copies it in). ES5 for CasparCG.
  var INK = '#1d1a16';
  var PAPER = '#f5ebd7';
  // A team's inks: b the shirt, s its second colour, t the letters on the shirt.
  var INKS = {
    red: { b: '#d63427', s: '#fff8ea', t: '#fff8ea' },
    claret: { b: '#7c1d3f', s: '#8cc7e6', t: '#fff8ea' },
    orange: { b: '#ee6f1f', s: '#1d1a16', t: '#1d1a16' },
    yellow: { b: '#f5bd1f', s: '#1f4a9c', t: '#1d1a16' },
    green: { b: '#13774b', s: '#fff8ea', t: '#fff8ea' },
    sky: { b: '#74bfe3', s: '#17335f', t: '#17335f' },
    blue: { b: '#1f4a9c', s: '#fff8ea', t: '#fff8ea' },
    violet: { b: '#5e3b92', s: '#f5bd1f', t: '#fff8ea' },
    black: { b: '#2a2622', s: '#fff8ea', t: '#fff8ea' },
    white: { b: '#fff8ea', s: '#1d1a16', t: '#1d1a16' }
  };
  function inksOf(name) { return INKS[trim(name).toLowerCase()] || INKS.black; }
  function kit(c, pattern) { return { b: c.b, s: c.s, t: c.t, p: trim(pattern).toLowerCase() }; }
  // Two teams in one colour: the second plays in its away shirt, the same inks the other way round.
  function away(c) { return c.b === INKS.white.b ? INKS.black : { b: '#fff8ea', s: c.b, t: c.b === INKS.yellow.b || c.b === INKS.sky.b ? INK : c.b }; }
  function pair(a, ka, b, kb) {
    var x = inksOf(a);
    var y = inksOf(b);
    return [kit(x, ka), kit(x === y ? away(y) : y, kb)];
  }
  // The kit as a background; `u` is the width of one stripe.
  function weave(c, u) {
    var b = c.b;
    var s = c.s;
    if (c.p === 'stripes') { return 'linear-gradient(90deg,' + s + ' 50%,' + b + ' 50%) ' + (u / 2) + 'px 0/' + (u * 2) + 'px 100%'; }
    if (c.p === 'hoops') { return 'linear-gradient(180deg,' + b + ' 50%,' + s + ' 50%) 0 0/100% ' + (u * 2) + 'px'; }
    if (c.p === 'halves') { return 'linear-gradient(90deg,' + b + ' 50%,' + s + ' 50%)'; }
    if (c.p === 'sash') { return 'linear-gradient(135deg,' + b + ' 36%,' + s + ' 36%,' + s + ' 64%,' + b + ' 64%)'; }
    if (c.p === 'checks') { return 'conic-gradient(' + s + ' 25%,' + b + ' 0 50%,' + s + ' 0 75%,' + b + ' 0) 0 0/' + (u * 2) + 'px ' + (u * 2) + 'px'; }
    return b;
  }
  // The same in a drawing, over a box of w by h.
  function woven(c, w, h, u) {
    var s = '<path d="M0 0H' + w + 'V' + h + 'H0z" fill="' + c.b + '"/>';
    var d = '';
    var i;
    if (c.p === 'stripes') { for (i = w / 2 - u / 2; i > -u; i -= 2 * u) { d += 'M' + i + ' 0h' + u + 'v' + h + 'h-' + u + 'z'; } for (i = w / 2 + u * 1.5; i < w; i += 2 * u) { d += 'M' + i + ' 0h' + u + 'v' + h + 'h-' + u + 'z'; } }
    if (c.p === 'hoops') { for (i = u; i < h; i += 2 * u) { d += 'M0 ' + i + 'h' + w + 'v' + u + 'H0z'; } }
    if (c.p === 'halves') { d = 'M' + w / 2 + ' 0H' + w + 'V' + h + 'H' + w / 2 + 'z'; }
    if (c.p === 'sash') { d = 'M' + (w * 0.02) + ' 0H' + (w * 0.34) + 'L' + w * 0.98 + ' ' + h + 'H' + w * 0.66 + 'z'; }
    if (c.p === 'checks') { for (i = 0; i * u < h; i += 1) { for (var k = i % 2; k * u < w; k += 2) { d += 'M' + k * u + ' ' + i * u + 'h' + u + 'v' + u + 'h-' + u + 'z'; } } }
    return s + (d ? '<path d="' + d + '" fill="' + c.s + '"/>' : '');
  }
  // The colour plate behind printed letters; black and white would not show on paper.
  function ghost(c) { return c.b === INKS.black.b || c.b === INKS.white.b ? '#cbb68d' : c.b; }
  function vars(c) { return '--b:' + c.b + ';--s:' + c.s + ';--t:' + c.t + ';--g:' + ghost(c); }
  function dress(node, c) { node.style.setProperty('--b', c.b); node.style.setProperty('--s', c.s); node.style.setProperty('--t', c.t); node.style.setProperty('--g', ghost(c)); }
  function press(text, cls) { return '<span class="press ' + (cls || '') + '">' + esc(text) + '</span>'; }
  // A disc `d` wide with a short text in its middle.
  function disc(c, text, d, cls) {
    var ring = Math.max(3, Math.round(d * 0.035));
    var gap = Math.round(d * 0.19);
    var long = trim(text).length;
    return '<div class="disc ' + (cls || '') + '" style="width:' + d + 'px;height:' + d + 'px;border-width:' + ring + 'px;background:' + weave(c, Math.round(d / 7)) + ';' + vars(c) + '"><span class="in" style="left:' + gap + 'px;top:' + gap + 'px;right:' + gap + 'px;bottom:' + gap + 'px;font-size:' + Math.round(d * (long > 2 ? Math.min(0.2, 0.62 / long) : long > 1 ? 0.31 : 0.38)) + 'px">' + esc(text) + '</span></div>';
  }
  // A ticket: round bites out of its corners, and a row of holes at each x in `at`.
  function ticket(node, fill, r, at) {
    var w = node.offsetWidth;
    var h = node.offsetHeight;
    var key = [w, h, fill, r, at].join();
    var old = node.querySelector('svg.stub');
    if (old && old.__key === key) { return; }
    if (old) { node.removeChild(old); }
    var holes = '';
    for (var i = 0; at && i < at.length; i += 1) { for (var y = r + 4; y < h - 6; y += 15) { holes += '<circle cx="' + at[i] + '" cy="' + y + '" r="2.8"/>'; } }
    node.insertAdjacentHTML('afterbegin', '<svg class="stub" width="' + w + '" height="' + h + '"><path d="M' + r + ' 2.5H' + (w - r) + 'A' + r + ' ' + r + ' 0 0 0 ' + (w - 2.5) + ' ' + r + 'V' + (h - r) + 'A' + r + ' ' + r + ' 0 0 0 ' + (w - r) + ' ' + (h - 2.5) + 'H' + r + 'A' + r + ' ' + r + ' 0 0 0 2.5 ' + (h - r) + 'V' + r + 'A' + r + ' ' + r + ' 0 0 0 ' + r + ' 2.5z" fill="' + fill + '" stroke="' + INK + '" stroke-width="5"/><g fill="' + INK + '">' + holes + '</g></svg>');
    node.firstChild.__key = key;
  }
  // Dots that shrink across a box, as a printed tint does.
  function tint(x, y, w, h, colour, turn) {
    var s = '';
    var step = 26;
    for (var r = 0; r * step < h; r += 1) {
      for (var c = 0; c * step < w; c += 1) {
        var t = turn === 'up' ? 1 - r * step / h : turn === 'down' ? r * step / h : turn === 'left' ? 1 - c * step / w : c * step / w;
        var size = t * 13;
        if (size > 1) { s += '<circle cx="' + (x + c * step + (r % 2 ? step / 2 : 0)).toFixed(0) + '" cy="' + (y + r * step) + '" r="' + size.toFixed(1) + '"/>'; }
      }
    }
    return '<g fill="' + colour + '">' + s + '</g>';
  }
  // The old ball, 200 across round its own middle.
  var balls = 0;
  function ball() {
    var id = 'round' + (balls += 1);
    var five = function (r, turn, cx, cy) { var d = ''; for (var i = 0; i < 5; i += 1) { var a = (turn + i * 72) * Math.PI / 180; d += (i ? 'L' : 'M') + (cx + Math.sin(a) * r).toFixed(1) + ' ' + (cy - Math.cos(a) * r).toFixed(1); } return d + 'z'; };
    var s = '';
    var seams = '';
    for (var i = 0; i < 5; i += 1) {
      var a = i * 72 * Math.PI / 180;
      s += '<path d="' + five(34, 180 + i * 72, Math.sin(a) * 92, -Math.cos(a) * 92) + '"/>';
      var at = function (r, off) { var q = a + off * Math.PI / 180; return (Math.sin(q) * r).toFixed(1) + ' ' + (-Math.cos(q) * r).toFixed(1); };
      seams += 'M' + at(33, 0) + 'L' + at(60, 0) + 'M' + at(76, 22) + 'L' + at(66, 36) + 'L' + at(76, 50) + 'M' + at(66, 36) + 'L' + at(66, 36);
    }
    return '<clipPath id="' + id + '"><circle r="96"/></clipPath><circle r="96" fill="#fff8ea"/><g clip-path="url(#' + id + ')"><g fill="' + INK + '">' + s + '<path d="' + five(34, 0, 0, 0) + '"/></g><path d="' + seams + '" fill="none" stroke="' + INK + '" stroke-width="6"/></g><circle r="96" fill="none" stroke="' + INK + '" stroke-width="9"/>';
  }
  // A shirt, 600 x 560.
  function shirt(c) {
    var body = 'M210 22Q300 74 390 22L470 50Q500 62 518 92L592 226 484 292 452 232V540H148V232L116 292 8 226 82 92Q100 62 130 50z';
    return '<svg class="shirt" viewBox="0 0 600 560" aria-hidden="true"><clipPath id="cut"><path d="' + body + '"/></clipPath><path d="M206 24Q300 -8 394 24L360 60H240z" fill="' + INK + '"/><g clip-path="url(#cut)">' + woven(c, 600, 560, 62) +
      '<path d="M8 226l108 66-14 24L-20 246zM592 226l-108 66 14 24 122-70z" fill="' + c.s + '"/><path d="M452 232L436 120M148 232l16-112" fill="none" stroke="' + INK + '" stroke-width="6"/></g><path d="M210 22Q300 74 390 22L372 14Q300 52 228 14z" fill="' + c.s + '" stroke="' + INK + '" stroke-width="6" stroke-linejoin="round"/><path d="' + body + '" fill="none" stroke="' + INK + '" stroke-width="8" stroke-linejoin="round"/></svg>';
  }
  function lastName(name) {
    var parts = trim(name).split(/\s+/);
    return parts.length < 2 ? parts[0] : parts.slice(1).join(' ');
  }
  function fitAll(where, size, floor) {
    var all = document.querySelectorAll(where);
    for (var i = 0; i < all.length; i += 1) { fit(all[i], size, floor); }
  }
  // Printed letters shrunk to a room of `room` pixels; past the floor they end in three dots.
  function fitPress(node, size, floor, room) {
    node.style.fontSize = size + 'px';
    var w = node.offsetWidth;
    if (w > room) {
      node.style.fontSize = Math.max(floor, Math.floor(size * room / w)) + 'px';
      shorten(node, room);
    }
  }
  function shorten(node, room) {
    var text = node.textContent;
    while (text.length > 1 && node.offsetWidth > room) { text = text.slice(0, -1); node.textContent = trim(text) + '\u2026'; }
  }
  // A name on one to three lines, whichever lets it be largest in its box.
  function stack(node, text, size, floor, room, height) {
    var words = trim(text).split(/\s+/);
    var best = null;
    var most = Math.min(3, words.length);
    node.style.fontSize = '100px';
    for (var n = 1; n <= most; n += 1) {
      node.innerHTML = split(words, n).map(function (r) { return '<div>' + press(r) + '</div>'; }).join('');
      var wide = 0;
      var all = node.querySelectorAll('.press');
      for (var i = 0; i < all.length; i += 1) { wide = Math.max(wide, all[i].offsetWidth); }
      var px = Math.min(size, wide ? 100 * room / wide : size, height / (n * 1.04));
      if (!best || px > best.px * 1.02) { best = { px: px, html: node.innerHTML }; }
    }
    node.innerHTML = best.html;
    node.style.fontSize = Math.max(floor, Math.floor(best.px)) + 'px';
    var spans = node.querySelectorAll('.press');
    for (var k = 0; k < spans.length; k += 1) { shorten(spans[k], room); }
  }
  // Two names side by side in one size.
  function level(a, b) { var px = Math.min(parseFloat(a.style.fontSize), parseFloat(b.style.fontSize)); a.style.fontSize = px + 'px'; b.style.fontSize = px + 'px'; }
  // Words over `n` lines, as even as they go.
  function split(words, n) {
    if (n === 1) { return [words.join(' ')]; }
    var best = null;
    for (var i = 1; i <= words.length - n + 1; i += 1) {
      var rows = [words.slice(0, i).join(' ')].concat(split(words.slice(i), n - 1));
      var long = Math.max.apply(null, rows.map(function (r) { return r.length; }));
      if (!best || long < best.long) { best = { long: long, rows: rows }; }
    }
    return best.rows;
  }
  // The fourth official's board: digits made of lamps.
  var DOTS = {
    0: [14, 17, 17, 17, 17, 17, 14], 1: [4, 12, 4, 4, 4, 4, 14], 2: [14, 17, 1, 6, 8, 16, 31], 3: [14, 17, 1, 6, 1, 17, 14], 4: [2, 6, 10, 18, 31, 2, 2],
    5: [31, 16, 30, 1, 1, 17, 14], 6: [14, 16, 16, 30, 17, 17, 14], 7: [31, 1, 2, 4, 4, 4, 4], 8: [14, 17, 17, 14, 17, 17, 14], 9: [14, 17, 17, 15, 1, 1, 14], '+': [0, 4, 4, 31, 4, 4, 0]
  };
  function lamps(text, colour, high) {
    var chars = trim(text).split('').filter(function (ch) { return DOTS[ch]; }).slice(0, 3);
    var n = Math.max(2, chars.length);
    var off = '';
    var on = '';
    var from = (n - chars.length) * 3;
    for (var y = 0; y < 7; y += 1) {
      for (var x = 0; x < n * 6 - 1; x += 1) {
        var ch = chars[Math.floor((x - from) / 6)];
        var col = (x - from) % 6;
        var lit = x >= from && ch !== undefined && col < 5 && (DOTS[ch][y] >> (4 - col)) & 1;
        var dot = '<circle cx="' + (x * 10 + 5) + '" cy="' + (y * 10 + 5) + '" r="4.1"/>';
        if (lit) { on += dot; } else { off += dot; }
      }
    }
    return '<svg class="lamps" height="' + high + '" viewBox="0 0 ' + (n * 60 - 10) + ' 70" aria-hidden="true"><g fill="#38332c">' + off + '</g><g fill="' + colour + '">' + on + '</g></svg>';
  }

  // Taking a graphic in and out. `paint` draws the fields, `enter` and `leave` build the two moves; `moved` rests what both moved.
  function stage(paint, enter, leave, moved) {
    var show = null;
    window.update = function (data) { write(data); paint(true); };
    window.play = function () {
      if (show) { show.kill(); }
      gsap.killTweensOf('#root *, #root');
      if (moved) { gsap.set(moved, { clearProps: 'transform,opacity,visibility,clipPath' }); }
      paint(false);
      show = gsap.timeline();
      show.set('#root', { autoAlpha: 1 }, 0);
      enter(show);
    };
    window.stop = function () {
      if (show) { show.progress(1); show.kill(); }
      show = gsap.timeline();
      leave(show);
      show.to('#root', { autoAlpha: 0, duration: 0.25 });
    };
    window.next = function () {};
    whenPageReady(function () { paint(false); });
    whenFontsReady(function () { whenPageReady(function () { paint(false); }); });
  }
