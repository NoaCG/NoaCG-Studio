  // Shared by every graphic in the set (parts/assemble.mjs copies it in). ES5 for CasparCG.
  // A team's colour is its smoke: b the body, d the folds, l the lit edge, t the letters on it.
  var SMOKE = {
    orange: { b: '#ff7a1a', d: '#e85c00', l: '#ffa04d', t: '#17231f', k: '#d95300' },
    blue: { b: '#2467e6', d: '#1650c4', l: '#4f8bff', t: '#ffffff', k: '#1c57cc' },
    yellow: { b: '#ffc928', d: '#eda800', l: '#ffdd70', t: '#17231f', k: '#9a6b00' },
    green: { b: '#1f9d55', d: '#137a3f', l: '#43c27a', t: '#ffffff', k: '#137a3f' },
    red: { b: '#dc2f3c', d: '#b41a2a', l: '#f55f66', t: '#ffffff', k: '#c4202e' },
    violet: { b: '#7a43d6', d: '#5f2bb8', l: '#9c6cf0', t: '#ffffff', k: '#6a34c6' },
    teal: { b: '#12a5a5', d: '#088585', l: '#48cbc9', t: '#17231f', k: '#077a7a' },
    pink: { b: '#ff6fa3', d: '#ea4a85', l: '#ff9dc1', t: '#17231f', k: '#cf2f6c' },
    grey: { b: '#8d9f96', d: '#75897f', l: '#a9b9b1', t: '#17231f', k: '#5d7067' }
  };
  var WHITE = { b: '#ffffff', d: '#dde8e1', l: '#ffffff', t: '#17231f', k: '#17231f' };
  function smokeOf(name) { return SMOKE[trim(name).toLowerCase()] || SMOKE.grey; }
  // Two teams of one colour could not be told apart: the second takes white smoke's grey.
  function pair(a, b) {
    var x = smokeOf(a);
    var y = smokeOf(b);
    return [x, x === y ? (x === SMOKE.grey ? SMOKE.teal : SMOKE.grey) : y];
  }

  function noise(a, b) { var n = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return n - Math.floor(n); }
  // One puff: a dark fold under it, its body, and a thin lit edge up to the left.
  function puff(x, y, r, c) {
    return '<g transform="translate(' + x.toFixed(0) + ' ' + y.toFixed(0) + ')"><g class="puff">' +
      '<circle r="' + r.toFixed(0) + '" fill="' + c.d + '"/>' +
      '<circle cx="' + (-r * 0.05).toFixed(0) + '" cy="' + (-r * 0.07).toFixed(0) + '" r="' + (r * 0.92).toFixed(0) + '" fill="' + c.l + '"/>' +
      '<circle cx="' + (r * 0.01).toFixed(0) + '" cy="' + (-r * 0.005).toFixed(0) + '" r="' + (r * 0.87).toFixed(0) + '" fill="' + c.b + '"/></g></g>';
  }
  // The front of a bank: plain puffs, so the folds behind them end in soft edges and letters get calm ground.
  function calm(x, y, r, c) { return '<g transform="translate(' + x.toFixed(0) + ' ' + y.toFixed(0) + ')"><circle class="puff" r="' + r.toFixed(0) + '" fill="' + c.b + '"/></g>'; }
  // Puffs along a path of [x, y, r]; `each` between two points, spread by `wild`; big and small mixed.
  function trail(points, each, wild, c, seed, plain) {
    var s = '';
    for (var i = 0; i < points.length; i += 1) {
      var p = points[i];
      var q = points[Math.min(i + 1, points.length - 1)];
      for (var k = 0; k < (i < points.length - 1 ? each : 1); k += 1) {
        var t = k / each;
        var a = noise(seed + i, k + 1) - 0.5;
        var b = noise(seed + k, i + 7) - 0.5;
        s += (plain ? calm : puff)(p[0] + (q[0] - p[0]) * t + a * wild, p[1] + (q[1] - p[1]) * t + b * wild, (p[2] + (q[2] - p[2]) * t) * (1 + b * (plain ? 0.2 : 0.7)), c);
      }
    }
    return s;
  }
  function svg(inner) { return '<svg class="smoke" viewBox="0 0 1920 1080" aria-hidden="true">' + inner + '</svg>'; }
  function block(x, y, w, h, c) { return '<g class="body"><rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" fill="' + c.b + '"/></g>'; }
  // A bank of smoke from the left edge, its outermost puffs at about `x`, over the whole height.
  function wall(x, c, seed) {
    return '<g class="drift">' + trail([[x - 90, -40, 110], [x - 150, 240, 160], [x - 80, 500, 90], [x - 160, 760, 170], [x - 90, 1120, 110]], 3, 60, c, seed) + '</g>' +
      '<g class="drift">' + trail([[x - 250, -20, 150], [x - 230, 330, 140], [x - 290, 640, 180], [x - 230, 900, 130], [x - 270, 1130, 160]], 2, 60, c, seed + 9) + '</g>' +
      '<g class="drift">' + trail([[x - 380, 40, 150], [x - 350, 420, 160], [x - 400, 700, 130], [x - 370, 1090, 160]], 2, 60, c, seed + 21) + '</g>' +
      '<g>' + trail([[x - 480, -40, 170], [x - 450, 330, 150], [x - 480, 640, 160], [x - 440, 860, 130], [x - 360, 960, 130], [x - 360, 1120, 150]], 2, 30, c, seed + 4, true) + '</g>' + block(-1400, -80, 1400 + x - 480, 1240, c);
  }
  // A bank along the bottom, its tops at about `y`.
  function floor(y, c, seed) {
    return '<g class="drift">' + trail([[-60, y + 90, 110], [330, y + 130, 150], [760, y + 80, 100], [1160, y + 130, 160], [1560, y + 90, 110], [1980, y + 120, 140]], 3, 50, c, seed) + '</g>' +
      '<g class="drift">' + trail([[0, y + 230, 150], [640, y + 220, 130], [1280, y + 240, 160], [1920, y + 220, 140]], 3, 50, c, seed + 9) + '</g>' +
      '<g>' + trail([[-40, y + 330, 150], [960, y + 320, 150], [1960, y + 330, 150]], 6, 30, c, seed + 4, true) + '</g>' + block(-100, y + 330, 2120, 1100, c);
  }
  // A heap in the bottom corner, `w` wide and `h` high; drawn on the left, mirrored for the right.
  function heap(w, h, c, seed) {
    var top = 1080 - h;
    return '<g class="drift">' + trail([[-60, top + 90, 130], [w * 0.45, top + 80, 110], [w * 0.8, top + h * 0.35, 120], [w - 70, top + h * 0.7, 80], [w - 60, 1100, 90]], 3, 40, c, seed) + '</g>' +
      '<g class="drift">' + trail([[0, top + 200, 130], [w * 0.5, top + 190, 120], [w * 0.75, top + h * 0.6, 110], [w * 0.82, 1100, 100]], 2, 30, c, seed + 9) + '</g>' +
      '<g>' + trail([[-40, top + 290, 140], [w * 0.52, top + 290, 140], [w * 0.74, 1090, 120]], 3, 20, c, seed + 4, true) + '</g>' + block(-900, top + 290, 900 + w * 0.68, 800, c);
  }
  function mirror(inner) { return '<g transform="translate(1920 0) scale(-1 1)">' + inner + '</g>'; }
  function gather(where, from, at, tl) {
    var all = document.querySelectorAll(where + ' .puff');
    var bodies = document.querySelectorAll(where + ' .body');
    if (all.length) { tl.fromTo(all, { scale: 0, transformOrigin: '50% 50%' }, { scale: 1, duration: 0.7, ease: 'back.out(1.3)', stagger: { amount: 0.4, from: 'random' } }, at); }
    if (bodies.length) { tl.fromTo(bodies, from, { x: 0, y: 0, duration: 0.65, ease: 'power3.out' }, at); }
  }
  function clearOff(where, tl, at) {
    var all = document.querySelectorAll(where + ' .puff');
    if (all.length) { tl.to(all, { scale: 0, duration: 0.45, ease: 'power2.in', stagger: { amount: 0.18, from: 'random' } }, at); }
  }
  // A name on several lines, as large as its box lets it be.
  function fitBox(node, size, floor) {
    // Break inside a word only when even the smallest size needs it.
    node.style.overflowWrap = 'normal';
    for (var n = size; n > floor; n -= 4) {
      node.style.fontSize = n + 'px';
      if (node.scrollWidth <= node.clientWidth && node.scrollHeight <= node.clientHeight) { return; }
    }
    node.style.fontSize = floor + 'px';
    node.style.overflowWrap = 'anywhere';
  }
  // The same for a name set in the middle of its box.
  function names(id, text, size, floor) {
    el(id).innerHTML = '<span>' + esc(text) + '</span>';
    fitBox(el(id), size, floor);
  }
  var living = [];
  function drift() {
    while (living.length) { living.pop().kill(); }
    var all = document.querySelectorAll('.drift');
    for (var i = 0; i < all.length; i += 1) {
      living.push(gsap.fromTo(all[i], { x: i % 2 ? 14 : -14, y: 6 }, { x: i % 2 ? -14 : 14, y: -6, duration: 7 + i * 1.3, ease: 'sine.inOut', yoyo: true, repeat: -1 }));
    }
  }
  function still() { while (living.length) { living.pop().kill(); } }

  // Our own mark for each map, 100 x 100, one colour (`c`) on `g`.
  var MAPS = {
    mirage: function (c, g) { return '<circle cx="50" cy="34" r="20" fill="' + c + '"/><path fill="' + c + '" d="M2 76Q26 48 50 64T98 54V70Q74 66 50 80T2 92z"/><path fill="' + c + '" d="M40 96Q64 78 98 80V96z"/>'; },
    inferno: function (c, g) { return '<path fill="' + c + '" d="M54 2C60 24 84 34 84 64A34 34 0 0 1 16 64C16 46 28 40 30 24 40 30 42 38 42 44 52 34 56 20 54 2z"/><path fill="' + g + '" d="M52 52C54 62 66 66 66 78A16 16 0 0 1 34 78C34 68 44 66 52 52z"/>'; },
    nuke: function (c, g) { return '<path fill="' + c + '" d="M10 96Q26 62 18 34H50Q42 62 58 96zM62 96Q58 78 55 70 60 58 57 48H86Q80 70 94 96z"/><path fill="' + c + '" d="M20 26a10 10 0 0 1 8-16 12 12 0 0 1 22 4 8 8 0 0 1 0 12zM60 40a7 7 0 0 1 6-11 9 9 0 0 1 16 3 6 6 0 0 1 0 8z"/>'; },
    ancient: function (c, g) { return '<path fill="' + c + '" d="M4 96V78H18V60H32V42H42V24H58V42H68V60H82V78H96V96H60V70H40V96z"/>'; },
    anubis: function (c, g) { return '<path fill="' + c + '" d="M46 10 4 86H46zM54 10 96 86H70L54 58z"/><path fill="' + c + '" d="M4 90H96V98H4z"/>'; },
    dust: function (c, g) { return '<path fill="' + c + '" d="M6 6H94V94H6z"/><path fill="' + g + '" d="M18 26 42 50 18 74zM26 18H74L50 42zM82 26V74L58 50zM26 82H74L50 58z"/>'; },
    cache: function (c, g) { return '<path fill="' + c + '" d="M2 52H98V92H2zM22 10H78V46H22z"/><path fill="' + g + '" d="M12 60H18V84H12zM26 60H32V84H26zM40 60H46V84H40zM54 60H60V84H54zM68 60H74V84H68zM82 60H88V84H82zM32 18H38V38H32zM47 18H53V38H47zM62 18H68V38H62z"/>'; },
    train: function (c, g) { return '<path fill="' + c + '" d="M20 6H80V74H20zM26 80H38L26 98H12zM62 80H74L88 98H74z"/><path fill="' + g + '" d="M30 18H70V42H30zM30 54H42V64H30zM58 54H70V64H58z"/>'; },
    overpass: function (c, g) { return '<path fill="' + c + '" d="M0 22H100V40H92V94H76V62A26 26 0 0 0 24 62V94H8V40H0z"/>'; },
    vertigo: function (c, g) { return '<path fill="' + c + '" d="M34 98V8H46V20H98V32H74V44H66V32H46V98zM2 20H28V40H2z"/>'; },
    other: function (c, g) { return '<path fill="' + c + '" d="M50 2A34 34 0 0 1 84 36C84 60 50 98 50 98S16 60 16 36A34 34 0 0 1 50 2z"/><circle cx="50" cy="36" r="14" fill="' + g + '"/>'; }
  };
  function mapMark(name, c, g) {
    var n = trim(name).toLowerCase().replace(/^de_/, '');
    for (var k in MAPS) { if (n.indexOf(k) === 0) { return '<svg class="mark" viewBox="0 0 100 100" aria-hidden="true">' + MAPS[k](c, g) + '</svg>'; } }
    return '<svg class="mark" viewBox="0 0 100 100" aria-hidden="true">' + MAPS.other(c, g) + '</svg>';
  }
