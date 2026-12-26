  // Shared by every graphic in the set (parts/assemble.mjs copies it in). ES5 for CasparCG.
  // A team's jersey: b the cloth, s its stripes and name bar, t the letters, o the cloth under them, n the letters on a stripe.
  var JERSEY = {
    red: { b: '#c4202f', s: '#ffffff', t: '#ffffff', o: '#4c0a12', n: '#a3131f' },
    blue: { b: '#1c4ea8', s: '#ffffff', t: '#ffffff', o: '#0a2355', n: '#143c86' },
    green: { b: '#11714a', s: '#f6d55c', t: '#ffffff', o: '#06311f', n: '#06311f' },
    yellow: { b: '#f4b91f', s: '#1d2b38', t: '#1d2b38', o: '#fff6d8', n: '#ffd65a' },
    orange: { b: '#ea641a', s: '#1d2b38', t: '#ffffff', o: '#1d2b38', n: '#ffb27f' },
    violet: { b: '#5a359f', s: '#f2c14b', t: '#ffffff', o: '#25124c', n: '#3a1f70' },
    teal: { b: '#0b7f86', s: '#ffffff', t: '#ffffff', o: '#033a3e', n: '#07626a' },
    black: { b: '#252c33', s: '#d9e1e6', t: '#ffffff', o: '#05080a', n: '#252c33' }
  };
  function jerseyOf(name) {
    var word = trim(name).toLowerCase();
    return word.indexOf('away ') === 0 ? away(jerseyOf(word.slice(5))) : JERSEY[word] || JERSEY.black;
  }
  // Two teams of one colour: the second plays in its white jersey, as teams do.
  function away(c) { var dark = c === JERSEY.yellow ? '#1d2b38' : c.b; return { b: '#f4f7f9', s: c.b, t: dark, o: '#ffffff', n: c.t, white: true }; }
  function pair(a, b) {
    var x = jerseyOf(a);
    var y = jerseyOf(b);
    return [x, x === y ? away(y) : y];
  }
  function vars(c) { return '--b:' + c.b + ';--s:' + c.s + ';--t:' + c.t + ';--o:' + c.o + ';--n:' + c.n; }
  function wear(node, c) { for (var k in { b: 1, s: 1, t: 1, o: 1, n: 1 }) { node.style.setProperty('--' + k, c[k]); } }
  function twill(text, cls) { return '<span class="twill ' + (cls || '') + '" data-t="' + esc(text) + '">' + esc(text) + '</span>'; }
  function sew(node, text) { node.textContent = trim(text); node.setAttribute('data-t', trim(text)); }
  // Sewn letters shrunk to a room of `room` pixels.
  function fitTwill(node, size, floor, room) {
    node.style.fontSize = size + 'px';
    var w = node.offsetWidth;
    if (w > room) {
      node.style.fontSize = Math.max(floor, Math.floor(size * room / w)) + 'px';
      if (node.offsetWidth > room) { shorten(node, room); }
    }
  }
  // A name that is too long even at its smallest ends in three dots.
  function shorten(node, room) {
    var text = node.textContent;
    while (text.length > 1 && node.offsetWidth > room) { text = text.slice(0, -1); sew(node, trim(text) + '\u2026'); }
  }
  function fitAll(where, size, floor) {
    var all = document.querySelectorAll(where);
    for (var i = 0; i < all.length; i += 1) { fit(all[i], size, floor); }
  }

  function noise(a, b) { var n = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return n - Math.floor(n); }
  // The marks skates leave.
  function cuts(n, seed, w, h) {
    var s = '';
    for (var i = 0; i < n; i += 1) {
      var x = noise(seed, i) * w;
      var y = noise(i, seed + 3) * h;
      var a = noise(seed + 5, i) * 6.28;
      var l = 90 + noise(i, seed + 8) * 420;
      var bend = (noise(seed + 11, i) - 0.5) * l * 0.9;
      var dx = Math.cos(a) * l;
      var dy = Math.sin(a) * l;
      s += '<path d="M' + x.toFixed(0) + ' ' + y.toFixed(0) + 'q' + (dx / 2 - dy / l * bend).toFixed(0) + ' ' + (dy / 2 + dx / l * bend).toFixed(0) + ' ' + dx.toFixed(0) + ' ' + dy.toFixed(0) + '" stroke="' + (i % 3 ? '#ffffff' : '#a9c3d1') + '" stroke-width="' + (i % 4 ? 2 : 3.5) + '" opacity="' + (0.45 + noise(i, 2) * 0.5).toFixed(2) + '"/>';
    }
    return '<g fill="none" stroke-linecap="round">' + s + '</g>';
  }
  function ice(inner, n) { el('ice').innerHTML = '<svg viewBox="0 0 1920 1080" aria-hidden="true">' + (inner || '') + cuts(n || 60, 7, 1920, 1080) + '</svg>'; }
  // The centre of the rink, seen close: the red line, the blue lines and the circle.
  function centre(x, r) {
    return '<g fill="none"><path d="M' + x + ' 0V1080" stroke="#d64554" stroke-width="34" opacity=".55"/><circle cx="' + x + '" cy="540" r="' + r + '" stroke="#2a5fb8" stroke-width="16" opacity=".4"/><circle cx="' + x + '" cy="540" r="26" fill="#2a5fb8" opacity=".5"/></g>';
  }
  // A jersey from behind, 600 x 640: the number and the name are laid over it.
  var jerseys = 0;
  function jersey(c) {
    var id = 'j' + (jerseys += 1);
    var body = 'M222 24C250 52 350 52 378 24L452 48C478 58 498 78 508 108L590 372 500 404 462 262C458 330 462 480 468 606 380 626 220 626 132 606 138 480 142 330 138 262L100 404 10 372 92 108C102 78 122 58 148 48Z';
    var band = function (y, h) { return '<path d="M100 ' + y + 'Q300 ' + (y + 26) + ' 500 ' + y + 'V' + (y + h) + 'Q300 ' + (y + h + 26) + ' 100 ' + (y + h) + 'z" fill="' + c.s + '"/>'; };
    var cuff = function (at, h) { return '<g fill="' + c.s + '"><path transform="translate(55 388) rotate(18)" d="M-80 ' + (-at) + 'h136v' + (-h) + 'h-136z"/><path transform="translate(545 388) rotate(-18)" d="M-56 ' + (-at) + 'h136v' + (-h) + 'h-136z"/></g>'; };
    return '<svg class="jersey" viewBox="0 0 600 640" aria-hidden="true"><defs><clipPath id="' + id + '"><path d="' + body + '"/></clipPath>' +
      '<pattern id="' + id + 'k" width="10" height="9" patternUnits="userSpaceOnUse"><path d="M0 0 5 5.5 10 0" fill="none" stroke="#000" stroke-opacity=".17" stroke-width="1.8"/><path d="M0 3 5 8.5 10 3" fill="none" stroke="#fff" stroke-opacity=".1" stroke-width="1.6"/></pattern></defs>' +
      '<path d="M222 24Q300 -14 378 24 350 58 300 58T222 24z" fill="' + c.o + '"/>' +
      '<g clip-path="url(#' + id + ')"><path d="' + body + '" fill="' + c.b + '"/>' +
      band(500, 16) + band(526, 34) + band(570, 16) + cuff(30, 12) + cuff(52, 26) + cuff(88, 12) +
      '<path d="M0 0H600V640H0z" fill="url(#' + id + 'k)"/>' +
      '<path d="M138 262C150 220 146 170 134 130M462 262C450 220 454 170 466 130" fill="none" stroke="#000" stroke-opacity=".28" stroke-width="7"/>' +
      '<path d="M150 610C172 470 160 360 176 300M450 610C428 470 440 360 424 300" fill="none" stroke="#000" stroke-opacity=".1" stroke-width="22"/></g>' +
      '<path d="M222 24C250 52 350 52 378 24" fill="none" stroke="' + c.s + '" stroke-width="13"/>' +
      '<path d="' + body + '" fill="none" stroke="' + (c.white ? '#9fb2be' : c.o) + '" stroke-width="5"/></svg>';
  }
  // A jersey with its number and name; `w` is its width.
  function back(c, number, name, w, cls) {
    return '<div class="back ' + (cls || '') + '" style="width:' + w + 'px;height:' + Math.round(w * 640 / 600) + 'px;' + vars(c) + '">' + jersey(c) +
      (trim(name) ? '<div class="nameplate bar" style="top:' + Math.round(w * 0.135) + 'px;left:' + Math.round(w * 0.25) + 'px;right:' + Math.round(w * 0.25) + 'px;height:' + Math.round(w * 0.125) + 'px"><span class="line" data-size="' + Math.round(w * 0.118) + '">' + esc(lastName(name)) + '</span></div>' : '') +
      (trim(number) ? '<div class="number" style="top:' + Math.round(w * 0.27) + 'px;font-size:' + Math.round(w * 0.53) + 'px">' + twill(number) + '</div>' : '') + '</div>';
  }
  // The back of a jersey has room for the last name only.
  function lastName(name) {
    var parts = trim(name).split(/\s+/);
    return parts.length < 2 ? parts[0] : parts.slice(1).join(' ');
  }
  function fitBacks() {
    var all = document.querySelectorAll('.nameplate .line');
    for (var i = 0; i < all.length; i += 1) { var size = +all[i].getAttribute('data-size'); fit(all[i], size, Math.round(size * 0.42)); }
    all = document.querySelectorAll('.back .number .twill');
    for (i = 0; i < all.length; i += 1) {
      var box = all[i].parentNode;
      box.style.fontSize = box.style.fontSize;
      var room = box.parentNode.clientWidth * 0.5;
      if (all[i].offsetWidth > room) { box.style.paddingTop = Math.round((1 - room / all[i].offsetWidth) * parseFloat(box.style.fontSize) * 0.4) + 'px'; box.style.fontSize = Math.floor(parseFloat(box.style.fontSize) * room / all[i].offsetWidth) + 'px'; }
    }
  }

  // Taking a graphic in and out. `paint` draws the fields, `into` and `away` build the two moves; `at` rests what both moved.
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
  // A name in sewn letters on one to three lines, whichever lets it be largest in its box.
  function stack(node, text, size, floor, room, height) {
    var words = trim(text).split(/\s+/);
    var best = null;
    var most = Math.min(3, words.length);
    for (var n = 1; n <= most; n += 1) {
      var rows = split(words, n);
      node.innerHTML = rows.map(function (r) { return '<div>' + twill(r) + '</div>'; }).join('');
      var wide = 0;
      node.style.fontSize = '100px';
      var all = node.querySelectorAll('.twill');
      for (var i = 0; i < all.length; i += 1) { wide = Math.max(wide, all[i].offsetWidth); }
      var px = Math.min(size, wide ? 100 * room / wide : size, height / (n * 0.98));
      if (!best || px > best.px * 1.02) { best = { px: px, html: node.innerHTML }; }
    }
    node.innerHTML = best.html;
    node.style.fontSize = Math.max(floor, Math.floor(best.px)) + 'px';
    var spans = node.querySelectorAll('.twill');
    for (var k = 0; k < spans.length; k += 1) { if (spans[k].offsetWidth > room) { shorten(spans[k], room); } }
  }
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
