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
      if (step) { drift(); }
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
      fit(el('name' + id), 300, 70);
      fit(el('small' + id), 150, 34);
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
      .fromTo('.round', { xPercent: -50, x: 0, yPercent: -110 }, { yPercent: 0, duration: 0.5, ease: 'power3.out' }, 0.7)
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
      .set('.intro', { autoAlpha: 0 }, 0.5)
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
