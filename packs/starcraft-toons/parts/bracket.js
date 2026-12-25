  var show = null;
  var shown = '';
  var onAir = false;

  function read() {
    var rows = lines('f1');
    var by = {};
    for (var i = 0; i < rows.length; i += 1) {
      var r = rows[i];
      by[r[0]] = {
        id: r[0], tag: r[1] || '', now: !!r[9], won: r[8] === '1' ? 0 : r[8] === '2' ? 1 : -1,
        seats: [{ name: r[2] || '', key: raceKey(r[3]), pts: r[4] || '' }, { name: r[5] || '', key: raceKey(r[6]), pts: r[7] || '' }]
      };
    }
    return by;
  }
  function used(m) { return !!m && !!(m.seats[0].name || m.seats[1].name); }

  function layout(by) {
    var quarters = used(by.Q1) || used(by.Q2) || used(by.Q3) || used(by.Q4);
    var semis = quarters || used(by.S1) || used(by.S2);
    if (quarters) {
      return {
        Q1: { x: 70, y: 226, w: 440 }, Q2: { x: 70, y: 812, w: 440, up: true }, Q3: { x: 1410, y: 226, w: 440 }, Q4: { x: 1410, y: 812, w: 440, up: true },
        S1: { x: 160, y: 519, w: 440 }, S2: { x: 1320, y: 519, w: 440 }, F: { x: 690, y: 282, w: 540 }
      };
    }
    if (semis) { return { S1: { x: 70, y: 519, w: 500 }, S2: { x: 1350, y: 519, w: 500 }, F: { x: 680, y: 282, w: 560 } }; }
    return { F: { x: 560, y: 282, w: 800 } };
  }

  function wire(d, m) {
    var c = m && m.won >= 0 ? hue(m.seats[m.won].key).base : '#5547b5';
    return '<path stroke="' + LINE + '" stroke-width="34" d="' + d + '"/><path class="' + (m && m.won >= 0 ? 'lit' : 'dull') + '" stroke="' + c + '" stroke-width="16" d="' + d + '"/>';
  }

  function paint() {
    var by = read();
    var at = layout(by);
    if (!el('sky').firstChild) { el('sky').innerHTML = space(960, 560, 1010); }
    el('title').textContent = val('f0');
    fit(el('title'), 122, 60);
    var html = '';
    for (var id in at) {
      var m = by[id] || { tag: '', won: -1, seats: [{ name: '', key: 'none', pts: '' }, { name: '', key: 'none', pts: '' }] };
      var p = at[id];
      html += '<div class="node' + (id === 'F' ? ' final' : '') + (m.now ? ' now' : '') + (p.up ? ' up' : '') + '" data-id="' + id + '" style="left:' + p.x + 'px;top:' + p.y + 'px;width:' + p.w + 'px"><div class="tag line">' + esc(m.tag) + '</div><div class="plate">';
      for (var s = 0; s < 2; s += 1) {
        var seat = m.seats[s];
        var h = hue(seat.key);
        var won = m.won === s;
        html += '<div class="seat' + (won ? ' won' : m.won >= 0 ? ' lost' : '') + '"' + (won ? ' style="background:' + h.base + ';color:' + h.text + '"' : '') + '>' + token(seat.key, 2) +
          '<div class="name line">' + esc(seat.name) + '</div><div class="pts">' + esc(seat.pts) + '</div></div>';
      }
      html += '</div></div>';
    }
    el('nodes').innerHTML = html;
    var names = document.querySelectorAll('.seat .name');
    for (var i = 0; i < names.length; i += 1) { fit(names[i], names[i].parentNode.offsetHeight > 100 ? 78 : 50, 28); }

    var w = '';
    if (at.Q1) { w += wire('M380 400V530', by.Q1) + wire('M380 820V690', by.Q2) + wire('M1540 400V530', by.Q3) + wire('M1540 820V690', by.Q4); }
    if (at.S1) {
      var x1 = at.S1.x + at.S1.w;
      w += wire('M' + (x1 - 10) + ' 610H' + (x1 + 45) + 'V404H' + (at.F.x + 10), by.S1) + wire('M' + (at.S2.x + 10) + ' 610H' + (at.S2.x - 45) + 'V404H' + (at.F.x + at.F.w - 10), by.S2);
    }
    el('wires').innerHTML = w;
    // All three until there is a champion, then the champion's alone.
    var f = by.F;
    var hero = f && f.won >= 0 ? f.seats[f.won].key : 'all';
    if (el('crew').getAttribute('data-for') !== hero) {
      el('crew').setAttribute('data-for', hero);
      el('crew').innerHTML = hero === 'all' ? toon('protoss', 'three') + toon('terran', 'one') + toon('zerg', 'two') : toon(hero, 'hero');
      if (onAir) {
        alive();
        gsap.from('#crew .toon', { y: 600, duration: 0.6, ease: 'back.out(1.5)' });
      }
    }
  }

  window.update = function (data) {
    write(data);
    var text = val('f1');
    paint();
    if (onAir && shown && text !== shown) { gsap.from('#wires .lit', { autoAlpha: 0, duration: 0.6 }); }
    shown = text;
  };
  window.play = function () {
    if (show) { show.kill(); }
    gsap.killTweensOf('#root, .toon');
    paint();
    onAir = true;
    shown = val('f1');
    show = gsap.timeline();
    show.set('#root', { autoAlpha: 1 })
      .fromTo('#sky', { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.35 }, 0)
      .fromTo('.title', { y: -220 }, { y: 0, duration: 0.6, ease: 'power4.out' }, 0.1);
    // Round by round, from the outside in: each match opens, then its winner's road lights up.
    var order = [['Q1', 'Q2', 'Q3', 'Q4'], ['S1', 'S2'], ['F']];
    var t = 0.25;
    for (var i = 0; i < order.length; i += 1) {
      var some = false;
      for (var j = 0; j < order[i].length; j += 1) {
        var n = document.querySelector('.node[data-id="' + order[i][j] + '"]');
        if (!n) { continue; }
        some = true;
        var from = order[i][j] === 'F' ? { scale: 0.7, autoAlpha: 0 } : { x: order[i][j] === 'Q1' || order[i][j] === 'Q2' || order[i][j] === 'S1' ? -760 : 760, autoAlpha: 1 };
        show.fromTo(n, from, { x: 0, scale: 1, autoAlpha: 1, duration: 0.55, ease: 'back.out(1.2)' }, t + j * 0.05);
      }
      if (some) { t += 0.32; }
    }
    show.fromTo('#wires path', { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.4, stagger: 0.06 }, t);
    show.fromTo('#crew .toon', { y: 600 }, { y: 0, duration: 0.55, ease: 'back.out(1.5)', stagger: 0.1 }, 0.55);
    alive();
  };
  window.next = function () {};
  window.stop = function () {
    onAir = false;
    if (show) { show.progress(1); show.kill(); }
    show = gsap.timeline();
    show.to('#root', { autoAlpha: 0, duration: 0.4, ease: 'power2.in' });
  };
  whenPageReady(paint);
  whenFontsReady(function () { whenPageReady(paint); });
