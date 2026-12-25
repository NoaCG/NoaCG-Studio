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
        Q1: { x: 80, y: 238, w: 440 }, Q2: { x: 80, y: 806, w: 440, up: true }, Q3: { x: 1400, y: 238, w: 440 }, Q4: { x: 1400, y: 806, w: 440, up: true },
        S1: { x: 190, y: 523, w: 440 }, S2: { x: 1290, y: 523, w: 440 }, F: { x: 700, y: 454, w: 520 }
      };
    }
    if (semis) { return { S1: { x: 80, y: 523, w: 520 }, S2: { x: 1320, y: 523, w: 520 }, F: { x: 680, y: 454, w: 560 } }; }
    return { F: { x: 560, y: 454, w: 800 } };
  }

  function wire(d, m) {
    var c = m && m.won >= 0 ? RACES[m.seats[m.won].key].lit : '#4a42a8';
    return '<path class="' + (m && m.won >= 0 ? 'lit' : 'dull') + '" stroke="' + c + '" d="' + d + '"/>';
  }

  function paint() {
    var by = read();
    var at = layout(by);
    if (!el('ground').firstChild) { el('ground').innerHTML = darkGround(); }
    el('title').textContent = val('f0');
    fit(el('title'), 132, 60);
    var html = '';
    for (var id in at) {
      var m = by[id] || { tag: '', won: -1, seats: [{ name: '', key: 'none', pts: '' }, { name: '', key: 'none', pts: '' }] };
      var p = at[id];
      html += '<div class="node' + (id === 'F' ? ' final' : '') + (m.now ? ' now' : '') + (p.up ? ' up' : '') + '" data-id="' + id + '" style="left:' + p.x + 'px;top:' + p.y + 'px;width:' + p.w + 'px"><div class="tag line">' + esc(m.tag) + '</div>';
      for (var s = 0; s < 2; s += 1) {
        var seat = m.seats[s];
        var r = RACES[seat.key];
        var won = m.won === s;
        html += '<div class="seat' + (won ? ' won' : m.won >= 0 ? ' lost' : '') + (seat.name ? '' : ' empty') + '"' + (won ? ' style="background:' + r.base + ';color:' + r.text + '"' : '') + '>' +
          '<span style="color:' + (won ? r.text : m.now ? r.base : r.lit) + '">' + mark(seat.key) + '</span><div class="name line">' + esc(seat.name) + '</div><div class="pts">' + esc(seat.pts) + '</div></div>';
      }
      html += '</div>';
    }
    el('nodes').innerHTML = html;
    var names = document.querySelectorAll('.seat .name');
    for (var i = 0; i < names.length; i += 1) { fit(names[i], names[i].parentNode.offsetHeight > 100 ? 116 : 62, 34); }

    var w = '';
    if (at.Q1) {
      w += wire('M430 412V523', by.Q1) + wire('M430 806V697', by.Q2) + wire('M1490 412V523', by.Q3) + wire('M1490 806V697', by.Q4);
    }
    if (at.S1) {
      w += wire('M' + (at.S1.x + at.S1.w) + ' 610H' + at.F.x, by.S1) + wire('M' + at.S2.x + ' 610H' + (at.F.x + at.F.w), by.S2);
    }
    el('wires').innerHTML = w;
    var f = by.F;
    el('champ').innerHTML = f && f.won >= 0 ? '<span style="color:' + RACES[f.seats[f.won].key].lit + '">' + mark(f.seats[f.won].key) + '</span>' : '';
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
    gsap.killTweensOf('#root, .drift');
    paint();
    onAir = true;
    shown = val('f1');
    show = gsap.timeline();
    show.set('#root', { autoAlpha: 1 })
      .fromTo('#ground', { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.35 }, 0)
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
        show.fromTo(n, from, { x: 0, scale: 1, autoAlpha: 1, duration: 0.6, ease: 'power4.out' }, t + j * 0.05);
      }
      if (some) { t += 0.32; }
    }
    show.fromTo('#wires path', { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.4, stagger: 0.06 }, t);
    if (el('champ').firstChild) { show.fromTo('#champ .mark', { scale: 0, rotation: -90 }, { scale: 1, rotation: 0, duration: 0.7, ease: 'back.out(1.5)' }, t + 0.3); }
    drift();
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
