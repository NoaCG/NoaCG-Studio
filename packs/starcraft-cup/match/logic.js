(function () {
  // Reading the fields, shared by both StarCraft II sets. ES5 for CasparCG.
  function trim(s) { return String(s === undefined || s === null ? '' : s).replace(/^\s+|\s+$/g, ''); }
  function esc(s) { return trim(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function el(id) { return document.getElementById(id); }
  function val(id) { var e = el(id); return e ? trim(e.textContent) : ''; }
  function raceKey(s) {
    var c = trim(s).toLowerCase().charAt(0);
    return c === 't' ? 'terran' : c === 'z' ? 'zerg' : c === 'p' ? 'protoss' : c === 'r' ? 'random' : 'none';
  }
  function lines(id) {
    var out = [];
    var raw = (el(id) ? el(id).textContent : '').split('\n');
    for (var i = 0; i < raw.length; i += 1) {
      if (!trim(raw[i])) { continue; }
      var cells = raw[i].split('|');
      for (var c = 0; c < cells.length; c += 1) { cells[c] = trim(cells[c]); }
      out.push(cells);
    }
    return out;
  }
  function write(data) {
    var parsed = typeof data === 'string' ? JSON.parse(data) : data;
    if (!parsed) { return; }
    for (var key in parsed) {
      if (/^f\d+$/.test(key) && el(key)) { el(key).textContent = parsed[key] === null ? '' : String(parsed[key]); }
    }
  }

  // Shrinks a line to its room; past the floor it ends in an ellipsis.
  function fit(node, size, floor) {
    if (!node) { return; }
    node.style.fontSize = size + 'px';
    var room = node.clientWidth;
    var need = node.scrollWidth;
    if (room > 0 && need > room) { node.style.fontSize = Math.max(floor, Math.floor(size * room / need * 0.985)) + 'px'; }
  }
  function whenFontsReady(run) { if (document.fonts && document.fonts.ready) { document.fonts.ready.then(run); } }
  function whenPageReady(run) {
    if (document.readyState === 'loading') { document.addEventListener('DOMContentLoaded', run); } else { run(); }
  }

  // Shared by every graphic in the set (parts/assemble.mjs copies it in). ES5 for CasparCG.
  var INK = '#0b0c22';
  var RACES = {
    terran: { name: 'Terran', base: '#1c4be8', tints: ['#1c4be8', '#1740c9', '#2a5cf7', '#1236ad'], text: '#ffffff', lit: '#5d8bff' },
    zerg: { name: 'Zerg', base: '#b01a63', tints: ['#b01a63', '#931152', '#c92a75', '#7d0c45'], text: '#ffffff', lit: '#ff5fa6' },
    protoss: { name: 'Protoss', base: '#f5b81c', tints: ['#f5b81c', '#e5a307', '#ffca42', '#d99600'], text: '#1b1203', lit: '#ffc93a' },
    random: { name: 'Random', base: '#26786f', tints: ['#26786f', '#1e665e', '#2f8a80', '#18564f'], text: '#ffffff', lit: '#4fd0c0' },
    none: { name: '', base: '#3b3f73', tints: ['#3b3f73', '#333764', '#454a84', '#2c2f57'], text: '#ffffff', lit: '#8b90d6' }
  };
  // The second player's colour when both play the same race.
  var SECOND = {
    terran: { base: '#0c1f66', tints: ['#0c1f66', '#0a1a55', '#102777', '#081446'], text: '#ffffff' },
    zerg: { base: '#4a0a35', tints: ['#4a0a35', '#3d072b', '#590f41', '#300521'], text: '#ffffff' },
    protoss: { base: '#6b4300', tints: ['#6b4300', '#5b3800', '#7c4f02', '#4b2e00'], text: '#ffffff' },
    random: { base: '#0f3f3a', tints: ['#0f3f3a', '#0c3530', '#134b45', '#092a26'], text: '#ffffff' },
    none: { base: '#23264a', tints: ['#23264a', '#1e2040', '#2a2d57', '#191b36'], text: '#ffffff' }
  };
  var DARK = ['#2a2274', '#241d66', '#322987', '#1e1857'];

  function look(key, second) {
    var r = RACES[key];
    if (!second) { return r; }
    return { name: r.name, base: SECOND[key].base, tints: SECOND[key].tints, text: SECOND[key].text, lit: r.lit };
  }
  // The marks: a stack of armour plates, a ring of claws, a split crystal, three loose pieces.
  function markPaths(key) {
    var i;
    var s = '';
    if (key === 'terran') {
      return '<path d="M50 3 94 29v25L50 28 6 54V29z"/><path d="M50 39 94 65v23L50 62 6 88V65z"/><path d="M50 74 72 87 50 100 28 87z"/>';
    }
    if (key === 'zerg') {
      for (i = 0; i < 6; i += 1) { s += '<path transform="rotate(' + (i * 60) + ' 50 50)" d="M33 3C57 0 72 15 63 39 58 29 49 20 33 3z"/>'; }
      return s + '<circle cx="50" cy="50" r="9"/>';
    }
    if (key === 'protoss') {
      return '<path d="M47 0v44L6 39z"/><path d="M53 0 94 39 53 44z"/><path d="M5 46l42 5v49z"/><path d="M95 46 53 100V51z"/>';
    }
    if (key === 'random') {
      return '<path d="M50 4 72 26 50 48 28 26z"/><path d="M24 52 46 74 24 96 2 74z"/><path d="M76 52 98 74 76 96 54 74z"/>';
    }
    return '';
  }
  function mark(key, cls) { return '<svg class="' + (cls || 'mark') + '" viewBox="0 0 100 100" fill="currentColor" aria-hidden="true">' + markPaths(key) + '</svg>'; }

  function noise(a, b) { var n = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return n - Math.floor(n); }

  // One race's surface, 1500 x 1080, drawn from its own shapes.
  function surface(key, tints) {
    var s = '<rect x="-500" y="-60" width="2900" height="1200" fill="' + tints[0] + '"/>';
    var i, j, r, a, x, y, d;
    if (key === 'terran') {
      for (i = -4; i < 12; i += 1) {
        x = i * 190;
        s += '<path fill="' + tints[(i + 8) % 2 ? 1 : 2] + '" d="M' + x + ' -60h96l260 600-260 600h-96l260-600z"/>';
        s += '<path fill="' + tints[3] + '" d="M' + (x + 150) + ' 262h52l26 60h-52zM' + (x + 176) + ' 758h52l-26 60h-52z"/>';
      }
      return s;
    }
    if (key === 'zerg') {
      for (r = 1744, j = 0; r > 60; r -= 84, j += 1) {
        d = '';
        for (i = 0; i <= 72; i += 1) {
          a = i / 72 * Math.PI * 2;
          x = 470 + Math.cos(a) * r * (1 + 0.085 * Math.sin(5 * a + r / 130) + 0.04 * Math.sin(9 * a - r / 90));
          y = 470 + Math.sin(a) * r * (1 + 0.085 * Math.sin(5 * a + r / 130) + 0.04 * Math.sin(9 * a - r / 90));
          d += (i ? 'L' : 'M') + x.toFixed(0) + ' ' + y.toFixed(0);
        }
        s += '<path fill="' + tints[[1, 0, 2, 0, 3, 0][j % 6]] + '" d="' + d + 'z"/>';
      }
      return s;
    }
    if (key === 'protoss') {
      var at = function (c, q) { return [c * 235 + (q % 2 ? 118 : 0) + (noise(c, q) - 0.5) * 120 - 300, q * 235 - 100 + (noise(q, c + 9) - 0.5) * 110]; };
      var tri = function (p, q, t, n) { return '<path stroke="' + tints[n] + '" fill="' + tints[n] + '" d="M' + p[0].toFixed(0) + ' ' + p[1].toFixed(0) + 'L' + q[0].toFixed(0) + ' ' + q[1].toFixed(0) + 'L' + t[0].toFixed(0) + ' ' + t[1].toFixed(0) + 'z"/>'; };
      for (j = 0; j < 6; j += 1) {
        for (i = 0; i < 11; i += 1) {
          var o = j % 2;
          s += tri(at(i, j), at(i + 1, j), at(i + o, j + 1), Math.floor(noise(i + 3, j) * 4));
          s += tri(at(i + 1, j), at(i + 1 + o, j + 1), at(i + o, j + 1), Math.floor(noise(i, j + 5) * 4));
        }
      }
      return s;
    }
    for (i = 0; i < 11; i += 1) {
      for (j = 0; j < 6; j += 1) { s += '<path fill="' + tints[(i * 2 + j) % 4] + '" d="M' + (i * 230 - 200) + ' ' + (j * 230 - 130) + 'l115 115-115 115-115-115z"/>'; }
    }
    return s;
  }

  // The edge each race cuts, from top to bottom round x.
  function edge(key, x) {
    var y;
    var s = '';
    if (key === 'terran') {
      for (y = -60; y < 1140; y += 200) { s += 'L' + (x + 38) + ' ' + y + 'V' + (y + 108) + 'L' + (x - 34) + ' ' + (y + 146) + 'V' + (y + 162) + 'L' + (x + 38) + ' ' + (y + 200); }
      return s;
    }
    if (key === 'zerg') {
      s = 'L' + (x - 40) + ' -60';
      for (y = -60; y < 1140; y += 150) { s += 'Q' + (x + 34) + ' ' + (y + 14) + ' ' + (x + 58) + ' ' + (y + 128) + 'Q' + (x + 14) + ' ' + (y + 96) + ' ' + (x - 40) + ' ' + (y + 150); }
      return s;
    }
    if (key === 'protoss') {
      var ys = [-60, 70, 190, 380, 470, 640, 760, 930, 1010, 1140];
      for (y = 0; y < ys.length; y += 1) { s += 'L' + (x + (y % 2 ? 56 : -44)) + ' ' + ys[y]; }
      return s;
    }
    for (y = -60; y < 1140; y += 120) { s += 'L' + (x - 30) + ' ' + y + 'L' + (x + 30) + ' ' + (y + 60); }
    return s + 'L' + (x - 30) + ' 1140';
  }
  // A surface that ends in the race's own edge at x, with the dark line round it.
  function half(id, key, tints, x) {
    var d = 'M-500 -60' + edge(key, x) + 'L-500 1140z';
    return '<svg class="surface" viewBox="0 0 1920 1080" aria-hidden="true"><defs><clipPath id="' + id + '"><path d="' + d + '"/></clipPath></defs>' +
      '<path d="' + d + '" fill="' + INK + '" stroke="' + INK + '" stroke-width="30" stroke-linejoin="miter"/>' +
      '<g clip-path="url(#' + id + ')"><g class="drift">' + surface(key, tints) + '</g></g></svg>';
  }
  function darkGround() {
    return '<svg class="surface" viewBox="0 0 1920 1080" aria-hidden="true"><g class="drift">' + surface('protoss', DARK) + '</g></svg>';
  }

  function drift() { gsap.fromTo('.drift', { x: -16 }, { x: 16, duration: 14, ease: 'sine.inOut', yoyo: true, repeat: -1 }); }

  var step = 0;
  var show = null;
  var before = '';

  function read() {
    var a = { name: val('f2'), key: raceKey(val('f3')), team: val('f4') };
    var b = { name: val('f5'), key: raceKey(val('f6')), team: val('f7') };
    var rows = lines('f8');
    var maps = [];
    var wins = [0, 0];
    var next = false;
    for (var i = 0; i < rows.length && maps.length < 9; i += 1) {
      var w = rows[i][1] || '';
      var side = w === '1' || (w && w === a.name) ? 1 : w === '2' || (w && w === b.name) ? 2 : 0;
      if (side) { wins[side - 1] += 1; }
      maps.push({ name: rows[i][0] || 'Game ' + (i + 1), side: side, next: !side && !next });
      if (!side) { next = true; }
    }
    a.look = look(a.key, false);
    b.look = look(b.key, a.key === b.key);
    return { a: a, b: b, maps: maps, wins: wins, played: wins[0] + wins[1] > 0 };
  }
  function who(p) { return [p.look.name, p.team].join(p.look.name && p.team ? ' \u00b7 ' : ''); }

  function paint() {
    var m = read();
    var sides = [['A', m.a, m.wins[0]], ['B', m.b, m.wins[1]]];
    var grounds = [m.a.key, m.b.key].join();
    if (el('ground').getAttribute('data-for') !== grounds) {
      el('ground').setAttribute('data-for', grounds);
      el('ground').innerHTML = darkGround();
      el('left').innerHTML = half('cutA', m.a.key, m.a.look.tints, 960);
      el('right').innerHTML = '<div class="flip">' + half('cutB', m.b.key, m.b.look.tints, 1040) + '</div>';
      gsap.set('.flip', { scaleX: -1, transformOrigin: '960px 540px' });
    }
    el('event').textContent = val('f0');
    el('stage').textContent = val('f1');
    fit(el('stage'), 84, 44);
    for (var i = 0; i < 2; i += 1) {
      var id = sides[i][0];
      var p = sides[i][1];
      el('top' + id).innerHTML = m.played ? '<b>' + sides[i][2] + '</b>' : mark(p.key);
      el('name' + id).textContent = p.name;
      el('who' + id).textContent = who(p);
      el('small' + id).textContent = p.name;
      el('smallWho' + id).textContent = who(p);
      el('score' + id).textContent = String(sides[i][2]);
      el('top' + id).parentNode.style.color = p.look.text;
      el('small' + id).parentNode.style.color = p.look.text;
      fit(el('name' + id), 300, 110);
      fit(el('small' + id), 150, 46);
    }
    var html = '';
    var size = Math.min(64, 520 / Math.max(m.maps.length, 1));
    for (i = 0; i < m.maps.length; i += 1) {
      var g = m.maps[i];
      var won = g.side ? (g.side === 1 ? m.a : m.b) : null;
      html += '<div class="map ' + (won ? (g.side === 1 ? 'a' : 'b') : 'open' + (g.next ? ' next' : '')) + '">' +
        '<div class="bar ' + (won ? won.key + '" style="background:' + won.look.base : '') + '"></div>' +
        '<div class="label" style="font-size:' + size.toFixed(0) + 'px' + (won ? ';color:' + won.look.text : '') + '"><span class="line">' + esc(g.name) + '</span></div></div>';
    }
    el('maps').innerHTML = html;
    var labels = document.querySelectorAll('.map .label span');
    for (i = 0; i < labels.length; i += 1) {
      var room = labels[i].parentNode.clientWidth;
      if (labels[i].scrollWidth > room) { labels[i].style.fontSize = Math.max(30, Math.floor(size * room / labels[i].scrollWidth)) + 'px'; }
    }
    return m;
  }

  window.update = function (data) {
    write(data);
    var m = paint();
    var now = '';
    for (var i = 0; i < m.maps.length; i += 1) { now += m.maps[i].side; }
    // A result that lands while the maps are up is drawn in from its winner's side.
    if (step === 2 && before && now !== before) {
      var rows = document.querySelectorAll('.map');
      for (i = 0; i < rows.length; i += 1) {
        if (m.maps[i].side && now.charAt(i) !== before.charAt(i)) {
          gsap.from(rows[i], { x: m.maps[i].side === 1 ? -720 : 720, duration: 0.7, ease: 'power4.out' });
          gsap.from(m.maps[i].side === 1 ? '#scoreA' : '#scoreB', { y: 120, autoAlpha: 0, duration: 0.5, ease: 'power3.out' });
        }
      }
    }
    before = now;
  };

  window.play = function () {
    if (show) { show.kill(); }
    gsap.killTweensOf('#root, #left, #right, .side, .round, .edgeside, .map, .score, .drift');
    paint();
    step = 1;
    gsap.set('.series', { autoAlpha: 0 });
    gsap.set('.edgeside, .map, .score', { clearProps: 'transform,opacity,visibility' });
    show = gsap.timeline();
    show.set('#root', { autoAlpha: 1 })
      .set('.intro', { autoAlpha: 1 }, 0)
      .fromTo('#ground', { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.3 }, 0)
      .fromTo('#left', { x: -1080 }, { x: 0, duration: 0.75, ease: 'expo.inOut' }, 0)
      .fromTo('#right', { x: 1080 }, { x: 0, duration: 0.75, ease: 'expo.inOut' }, 0)
      .fromTo('.round', { yPercent: -110 }, { yPercent: 0, duration: 0.5, ease: 'power3.out' }, 0.7)
      .fromTo('.side.a', { x: -900 }, { x: 0, duration: 0.8, ease: 'power4.out' }, 0.45)
      .fromTo('.side.b', { x: 900 }, { x: 0, duration: 0.8, ease: 'power4.out' }, 0.45);
    drift();
  };

  window.next = function () {
    if (step !== 1 || !lines('f8').length) { return; }
    step = 2;
    if (show) { show.progress(1); }
    show = gsap.timeline();
    show.to('.side.a', { x: -950, duration: 0.45, ease: 'power3.in' }, 0)
      .to('.side.b', { x: 950, duration: 0.45, ease: 'power3.in' }, 0)
      .to('#left', { x: -390, duration: 0.8, ease: 'expo.inOut' }, 0.15)
      .to('#right', { x: 440, duration: 0.8, ease: 'expo.inOut' }, 0.15)
      .set('.series', { autoAlpha: 1 }, 0.5)
      .fromTo('.edgeside.a', { x: -560 }, { x: 0, duration: 0.6, ease: 'power4.out' }, 0.55)
      .fromTo('.edgeside.b', { x: 560 }, { x: 0, duration: 0.6, ease: 'power4.out' }, 0.55);
    var rows = document.querySelectorAll('.map');
    for (var i = 0; i < rows.length; i += 1) {
      var a = / a/.test(rows[i].className);
      var b = / b/.test(rows[i].className);
      show.fromTo(rows[i], { x: a ? -760 : b ? 760 : 0, autoAlpha: a || b ? 1 : 0 }, { x: 0, autoAlpha: 1, duration: 0.6, ease: 'power4.out' }, 0.75 + i * 0.09);
    }
  };

  window.stop = function () {
    if (show) { show.progress(1); show.kill(); }
    step = 0;
    show = gsap.timeline();
    show.to('.side.a, .edgeside.a, #left', { x: '-=1500', duration: 0.6, ease: 'power3.in' }, 0)
      .to('.side.b, .edgeside.b, #right', { x: '+=1500', duration: 0.6, ease: 'power3.in' }, 0)
      .to('.map', { autoAlpha: 0, duration: 0.25 }, 0)
      .to('.round', { yPercent: -110, duration: 0.35, ease: 'power2.in' }, 0)
      .to('#root', { autoAlpha: 0, duration: 0.25 }, 0.45);
  };

  whenPageReady(paint);
  whenFontsReady(function () { whenPageReady(paint); });
})();
