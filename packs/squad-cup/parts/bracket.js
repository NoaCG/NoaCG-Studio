  var show = null;
  // The matches whose line was lit before this change.
  var lit = {};
  var onAir = false;

  function read() {
    var rows = lines('f1');
    var by = {};
    for (var i = 0; i < rows.length; i += 1) {
      var r = rows[i];
      by[r[0]] = { id: r[0], tag: r[1] || '', now: !!r[9], won: r[8] === '1' ? 0 : r[8] === '2' ? 1 : -1, seats: [{ name: r[2] || '', c: smokeOf(r[3]), pts: r[4] || '' }, { name: r[5] || '', c: smokeOf(r[6]), pts: r[7] || '' }] };
    }
    return by;
  }
  function used(m) { return !!m && !!(m.seats[0].name || m.seats[1].name); }
  function layout(by) {
    var quarters = used(by.Q1) || used(by.Q2) || used(by.Q3) || used(by.Q4);
    if (quarters) {
      return { Q1: { x: 100, y: 290, w: 450 }, Q2: { x: 100, y: 800, w: 450 }, Q3: { x: 1370, y: 290, w: 450 }, Q4: { x: 1370, y: 800, w: 450 }, S1: { x: 210, y: 545, w: 450 }, S2: { x: 1260, y: 545, w: 450 }, F: { x: 720, y: 497, w: 480 } };
    }
    if (used(by.S1) || used(by.S2)) { return { S1: { x: 100, y: 545, w: 520 }, S2: { x: 1300, y: 545, w: 520 }, F: { x: 700, y: 497, w: 520 } }; }
    return { F: { x: 560, y: 497, w: 800 } };
  }
  function wire(d, m) { var won = m && m.won >= 0; if (won) { d += '" data-id="' + m.id; } return '<path class="' + (won ? 'lit' : 'dull') + '"' + (won ? ' style="stroke:' + m.seats[m.won].c.b + '"' : '') + ' d="' + d + '"/>'; }

  function paint() {
    if (!el('bank').firstChild) { el('bank').innerHTML = svg('<g class="back">' + floor(985, WHITE, 6) + '</g>'); }
    var by = read();
    var at = layout(by);
    el('title').textContent = val('f0');
    fit(el('title'), 170, 70);
    var none = { name: '', c: SMOKE.grey, pts: '' };
    var html = '';
    for (var id in at) {
      var m = by[id] || { tag: '', won: -1, seats: [none, none] };
      var p = at[id];
      html += '<div class="node' + (id === 'F' ? ' final' : p.x > 960 ? ' right' : '') + (m.now ? ' now' : '') + '" data-id="' + id + '" style="left:' + p.x + 'px;top:' + p.y + 'px;width:' + p.w + 'px"><div class="tag line">' + esc(m.tag) + '</div>';
      for (var s = 0; s < 2; s += 1) {
        var seat = m.seats[s];
        html += '<div class="seat' + (m.won === s ? ' won' : m.won >= 0 ? ' lost' : '') + (seat.name ? '' : ' empty') + '"' + (m.won === s ? ' style="background:' + seat.c.b + ';color:' + seat.c.t + '"' : '') + '><span class="chip" style="' + (seat.name ? 'background:' + seat.c.b : 'border-color:transparent') + '"></span><div class="name line">' + esc(seat.name) + '</div><div class="pts">' + esc(seat.pts) + '</div></div>';
      }
      html += '</div>';
    }
    el('nodes').innerHTML = html;
    var names = document.querySelectorAll('.seat .name');
    for (var i = 0; i < names.length; i += 1) { fit(names[i], names[i].parentNode.offsetHeight > 100 ? 94 : 60, 26); }
    var w = '';
    if (at.Q1) { w += wire('M480 460V545', by.Q1) + wire('M480 800V715', by.Q2) + wire('M1440 460V545', by.Q3) + wire('M1440 800V715', by.Q4); }
    if (at.S1) { w += wire('M' + (at.S1.x + at.S1.w) + ' 630H' + at.F.x, by.S1) + wire('M' + at.S2.x + ' 630H' + (at.F.x + at.F.w), by.S2); }
    el('wires').innerHTML = w;
    lit = {};
    for (id in by) { if (by[id].won >= 0) { lit[id] = true; } }
  }
  window.update = function (data) {
    write(data);
    var was = lit;
    paint();
    var wires = document.querySelectorAll('#wires .lit');
    for (var i = 0; i < wires.length && onAir; i += 1) {
      if (!was[wires[i].getAttribute('data-id')]) { gsap.from(wires[i], { autoAlpha: 0, duration: 0.6 }); }
    }
  };
  window.play = function () {
    if (show) { show.kill(); }
    gsap.killTweensOf('#root, .title');
    paint();
    onAir = true;
    show = gsap.timeline();
    show.set('#root', { autoAlpha: 1 }).fromTo('#sky', { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.3 }, 0);
    gather('.back', { y: 700 }, 0.05, show);
    show.fromTo('.title', { y: -260 }, { y: 0, duration: 0.6, ease: 'power4.out' }, 0.25);
    var order = [['Q1', 'Q2', 'Q3', 'Q4'], ['S1', 'S2'], ['F']];
    var t = 0.35;
    for (var i = 0; i < order.length; i += 1) {
      var some = false;
      for (var j = 0; j < order[i].length; j += 1) {
        var n = document.querySelector('.node[data-id="' + order[i][j] + '"]');
        if (!n) { continue; }
        some = true;
        show.fromTo(n, i === 2 ? { scale: 0.6, autoAlpha: 0 } : { x: order[i][j] === 'Q1' || order[i][j] === 'Q2' || order[i][j] === 'S1' ? -760 : 760, autoAlpha: 1 }, { x: 0, scale: 1, autoAlpha: 1, duration: 0.55, ease: i === 2 ? 'back.out(1.5)' : 'power4.out' }, t + j * 0.05);
      }
      if (some) { t += 0.32; }
    }
    if (document.querySelector('#wires path')) { show.fromTo('#wires path', { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.4, stagger: 0.06 }, t); }
    drift();
  };
  window.next = function () {};
  window.stop = function () {
    onAir = false;
    if (show) { show.progress(1); show.kill(); }
    show = gsap.timeline({ onComplete: still });
    show.to('.node, #wires path', { autoAlpha: 0, duration: 0.25 }, 0)
      .to('.title', { y: -260, duration: 0.35, ease: 'power3.in' }, 0)
      .to('.body', { y: 700, duration: 0.45, ease: 'power3.in' }, 0.05);
    clearOff('#bank', show, 0.1);
    show.to('#root', { autoAlpha: 0, duration: 0.25 }, 0.5);
  };
  whenPageReady(paint);
  whenFontsReady(function () { whenPageReady(paint); });
