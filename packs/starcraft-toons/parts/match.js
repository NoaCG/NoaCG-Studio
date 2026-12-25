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
    b.alt = a.key === b.key;
    a.hue = hue(a.key, false);
    b.hue = hue(b.key, b.alt);
    return { a: a, b: b, maps: maps, wins: wins };
  }

  // Two skies that meet in a bolt, and the moon both stand on.
  function arena(a, b) {
    var bolt = '1010 -40 900 330 1000 360 880 740 990 700 890 1120';
    var rings = function (x, c) {
      var s = '';
      for (var i = 0; i < 4; i += 1) { s += '<circle cx="' + x + '" cy="520" r="' + (640 - i * 140) + '" fill="' + c + '" opacity=".26"/>'; }
      for (i = 0; i < 16; i += 1) { s += star(x - 460 + Math.round(noise(i + x) * 920), Math.round(noise(i + x + 40) * 760), 6 + Math.round(noise(i + 9) * 14), '#ffffff'); }
      return s;
    };
    return '<svg class="space" viewBox="0 0 1920 1080" aria-hidden="true"><defs><clipPath id="cutA"><path d="M-10-40 ' + bolt + 'V1120H-10z"/></clipPath></defs>' +
      '<rect width="1920" height="1080" fill="' + b.deep + '"/>' + rings(1560, b.base) +
      '<g clip-path="url(#cutA)"><rect width="1200" height="1080" fill="' + a.deep + '"/>' + rings(360, a.base) + '</g>' +
      '<polyline points="' + bolt + '" fill="none" stroke="' + LINE + '" stroke-width="44" stroke-linejoin="miter"/><polyline points="' + bolt + '" fill="none" stroke="#ffe25a" stroke-width="22" stroke-linejoin="miter"/>' +
      '<g stroke="' + LINE + '" stroke-width="12"><ellipse cx="960" cy="1400" rx="1500" ry="570" fill="#8677dc"/></g><g fill="#6556bd"><ellipse cx="820" cy="900" rx="90" ry="16"/><ellipse cx="1130" cy="1000" rx="70" ry="13"/></g></svg>';
  }

  function paint() {
    var m = read();
    var key = m.a.key + m.b.key;
    if (el('arena').getAttribute('data-for') !== key) {
      el('arena').setAttribute('data-for', key);
      el('arena').innerHTML = arena(m.a.hue, m.b.hue);
      el('fighterA').innerHTML = m.a.key === 'none' ? '' : toon(m.a.key, '', false);
      el('fighterB').innerHTML = m.b.key === 'none' ? '' : toon(m.b.key, '', m.b.alt);
      if (step) { alive(); }
    }
    el('event').textContent = val('f0');
    el('stage').textContent = val('f1');
    fit(el('stage'), 68, 38);
    el('score').textContent = m.wins[0] + m.wins[1] ? m.wins[0] + '\u2013' + m.wins[1] : 'VS';
    var both2 = [['plateA', m.a], ['plateB', m.b]];
    for (var i = 0; i < 2; i += 1) {
      var p = both2[i][1];
      var sub = [p.hue.name, p.team].join(p.hue.name && p.team ? ' \u00b7 ' : '');
      el(both2[i][0]).style.background = p.hue.base;
      el(both2[i][0]).style.color = p.hue.text;
      el(both2[i][0]).innerHTML = '<div class="name line">' + esc(p.name) + '</div><div class="sub line">' + esc(sub) + '</div>';
      fit(el(both2[i][0]).firstChild, 112, 50);
    }
    var n = m.maps.length;
    var tight = n > 6;
    var h = Math.min(92, Math.floor(484 / Math.max(n, 1)) - (tight ? 9 : 14));
    var html = '';
    for (i = 0; i < n; i += 1) {
      var g = m.maps[i];
      var won = g.side ? (g.side === 1 ? m.a : m.b) : null;
      html += '<div class="map plate ' + (won ? (g.side === 1 ? 'a' : 'b') : 'open' + (g.next ? ' next' : '')) + '" style="height:' + h + 'px' + (tight ? ';margin-bottom:9px;border-width:5px' : '') + (won ? ';background:' + won.hue.base + ';color:' + won.hue.text : '') + '">' +
        (won ? token(won.key, 9, won.alt) : '') + '<div class="label line">' + esc(g.name) + '</div></div>';
    }
    el('maps').innerHTML = html;
    var labels = document.querySelectorAll('.map .label');
    for (i = 0; i < labels.length; i += 1) { fit(labels[i], Math.min(52, h - (tight ? 16 : 26)), 20); }
    var tokens = document.querySelectorAll('.map .token');
    var t = Math.min(92, h + 18);
    for (i = 0; i < tokens.length; i += 1) { tokens[i].style.width = tokens[i].style.height = t + 'px'; tokens[i].style.marginTop = -t / 2 + 'px'; }
    return m;
  }

  window.update = function (data) {
    write(data);
    var m = paint();
    var now = '';
    for (var i = 0; i < m.maps.length; i += 1) { now += m.maps[i].side; }
    // A game that ends on air: its row pops in and the winner jumps for joy.
    if (step && before && now !== before) {
      var rows = document.querySelectorAll('.map');
      for (i = 0; i < rows.length; i += 1) {
        if (m.maps[i].side && now.charAt(i) !== before.charAt(i)) {
          gsap.fromTo(rows[i], { scale: 0.4 }, { scale: 1, duration: 0.5, ease: 'back.out(2.4)' });
          hop(el(m.maps[i].side === 1 ? 'fighterA' : 'fighterB'));
        }
      }
      gsap.fromTo('#score', { rotation: -9 }, { rotation: 0, duration: 0.6, ease: 'elastic.out(1.2,0.4)' });
    }
    before = now;
  };
  window.play = function () {
    if (show) { show.kill(); }
    gsap.killTweensOf('#root, .fighter, .score, .round, .who, .map');
    paint();
    step = 1;
    gsap.set('#maps', { autoAlpha: 0 });
    gsap.set('.score', { y: 0, scale: 1 });
    show = gsap.timeline();
    show.set('#root', { autoAlpha: 1 })
      .fromTo('#arena', { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.3 }, 0)
      .fromTo('#fighterA', { x: -900, y: 0, rotation: -10 }, { x: 0, rotation: 0, duration: 0.6, ease: 'back.out(1.3)' }, 0.2)
      .fromTo('#fighterB', { x: 900, y: 0, rotation: 10 }, { x: 0, rotation: 0, duration: 0.6, ease: 'back.out(1.3)' }, 0.2)
      .fromTo('.who.a', { x: -900 }, { x: 0, duration: 0.5, ease: 'back.out(1.2)' }, 0.5)
      .fromTo('.who.b', { x: 900 }, { x: 0, duration: 0.5, ease: 'back.out(1.2)' }, 0.5)
      .fromTo('.round', { y: -300, xPercent: -50, x: 0 }, { y: 0, duration: 0.5, ease: 'back.out(1.4)' }, 0.65)
      .fromTo('.score', { scale: 3, autoAlpha: 0 }, { scale: 1, autoAlpha: 1, duration: 0.4, ease: 'power3.in' }, 0.75);
    alive();
  };
  window.next = function () {
    if (step !== 1 || !lines('f8').length) { return; }
    step = 2;
    if (show) { show.progress(1); }
    show = gsap.timeline();
    show.to('.score', { y: -302, scale: 0.46, duration: 0.45, ease: 'back.inOut(1.2)' }, 0)
      .to('#fighterA', { x: -90, duration: 0.45, ease: 'power3.inOut' }, 0)
      .to('#fighterB', { x: 90, duration: 0.45, ease: 'power3.inOut' }, 0)
      .set('#maps', { autoAlpha: 1 }, 0.3)
      .fromTo('.map', { scale: 0, autoAlpha: 0 }, { scale: 1, autoAlpha: 1, duration: 0.42, ease: 'back.out(1.7)', stagger: 0.08 }, 0.35);
  };
  window.stop = function () {
    if (show) { show.progress(1); show.kill(); }
    step = 0;
    show = gsap.timeline();
    show.to('#fighterA, .who.a', { x: -1000, duration: 0.45, ease: 'back.in(1.2)' }, 0)
      .to('#fighterB, .who.b', { x: 1000, duration: 0.45, ease: 'back.in(1.2)' }, 0)
      .to('.round', { y: -300, duration: 0.3, ease: 'power2.in' }, 0)
      .to('.score, #maps', { autoAlpha: 0, duration: 0.2 }, 0)
      .to('#root', { autoAlpha: 0, duration: 0.25 }, 0.4);
  };
  whenPageReady(paint);
  whenFontsReady(function () { whenPageReady(paint); });
