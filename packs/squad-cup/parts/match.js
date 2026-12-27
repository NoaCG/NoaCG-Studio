  var step = 0;
  var show = null;
  var before = '';
  var playing = '';

  function read() {
    var rows = lines('f6');
    var maps = [];
    var wins = [0, 0];
    var next = false;
    for (var i = 0; i < rows.length && maps.length < 9; i += 1) {
      var r = rows[i];
      var how = (r[1] || 'pick').toLowerCase();
      var won = r[5] === '1' ? 1 : r[5] === '2' ? 2 : 0;
      var ban = how.charAt(0) === 'b';
      if (won) { wins[won - 1] += 1; }
      maps.push({ name: r[0] || 'Map ' + (i + 1), ban: ban, left: how.charAt(0) === 'd', by: r[2] === '1' ? 1 : r[2] === '2' ? 2 : 0, pts: [r[3] || '', r[4] || ''], won: won, next: !ban && !won && !next });
      if (!ban && !won) { next = true; }
    }
    // Once a side has more than half of the maps, the ones left are not played.
    var played = 0;
    for (i = 0; i < maps.length; i += 1) { played += maps[i].ban ? 0 : 1; }
    if (Math.max(wins[0], wins[1]) * 2 > played) { for (i = 0; i < maps.length; i += 1) { maps[i].spare = !maps[i].ban && !maps[i].won; maps[i].next = false; } }
    return { maps: maps, wins: wins, c: pair(val('f3'), val('f5')) };
  }

  function card(m, c) {
    var by = m.by ? c[m.by - 1] : SMOKE.grey;
    if (m.ban) {
      return '<div class="card ban"><div class="who" style="background:' + by.b + ';color:' + by.t + '"><svg viewBox="0 0 60 60"><path d="M18 18 42 42M42 18 18 42" stroke="currentColor" stroke-width="8"/></svg></div><div class="turn"><b class="line">' + esc(m.name) + '</b></div></div>';
    }
    var top = m.left ? WHITE : by;
    var pts = m.won || (m.pts[0] && m.pts[1]) ? '<i' + (m.won === 1 ? ' style="background:' + c[0].b + ';color:' + c[0].t + '"' : '') + '>' + esc(m.pts[0]) + '</i><i' + (m.won === 2 ? ' style="background:' + c[1].b + ';color:' + c[1].t + '"' : '') + '>' + esc(m.pts[1]) + '</i>' : m.next ? 'Next' : m.spare ? 'Not played' : '';
    return '<div class="card play' + (m.spare ? ' spare' : '') + (m.next && !(m.pts[0] && m.pts[1]) ? ' next' : '') + '"><div class="top" style="background:' + top.b + '">' + mapMark(m.name, top.t, top.b) + '</div>' +
      '<div class="how line">' + (m.left ? 'Decider' : m.by ? esc(val(m.by === 1 ? 'f2' : 'f4')) : '') + '</div><div class="name big line">' + esc(m.name) + '</div><div class="pts">' + pts + '</div></div>';
  }

  function paint() {
    var m = read();
    var key = m.c[0].b + m.c[1].b;
    if (el('bankA').getAttribute('data-for') !== key) {
      el('bankA').setAttribute('data-for', key);
      el('bankA').innerHTML = svg(wall(985, m.c[0], 3));
      el('bankB').innerHTML = svg(mirror(wall(985, m.c[1], 14)));
      if (step) { drift(); }
    }
    el('event').textContent = val('f0');
    el('stage').textContent = val('f1');
    fit(el('stage'), 88, 44);
    var ids = ['A', 'B'];
    for (var i = 0; i < 2; i += 1) {
      var name = val(i ? 'f4' : 'f2');
      el('num' + ids[i]).textContent = String(m.wins[i]);
      el('score' + ids[i]).textContent = String(m.wins[i]);
      el('team' + ids[i]).parentNode.style.color = m.c[i].t;
      el('small' + ids[i]).parentNode.style.color = m.c[i].t;
      names('team' + ids[i], name, 170, 56);
      names('small' + ids[i], name, 84, 34);
    }
    var html = '';
    for (i = 0; i < m.maps.length; i += 1) { html += card(m.maps[i], m.c); }
    el('maps').innerHTML = html;
    var cards = document.querySelectorAll('.card.play');
    for (i = 0; i < cards.length; i += 1) {
      fit(cards[i].querySelector('.name'), 62, 26);
      if (cards[i].querySelector('i')) { cards[i].querySelector('.pts').style.fontSize = Math.min(122, cards[i].offsetWidth * 0.48) + 'px'; }
    }
    return m;
  }
  function state(m) { var s = ''; for (var i = 0; i < m.maps.length; i += 1) { s += m.maps[i].won + ','; } return s; }

  window.update = function (data) {
    write(data);
    var m = paint();
    var now = state(m);
    // A map won while the maps are up is drawn in; another match is only shown.
    var teams = val('f2') + '|' + val('f4');
    if (step === 2 && now !== before && teams === playing) {
      var was = before.split(',');
      var cards = document.querySelectorAll('.card');
      var scored = {};
      for (var i = 0; i < cards.length; i += 1) {
        if (m.maps[i].won && String(m.maps[i].won) !== was[i]) {
          gsap.from(cards[i].querySelectorAll('.pts i'), { yPercent: 110, duration: 0.6, ease: 'power4.out', stagger: 0.08 });
          scored[m.maps[i].won === 1 ? '#scoreA' : '#scoreB'] = true;
        }
      }
      for (var id in scored) {
        gsap.killTweensOf(id);
        gsap.fromTo(id, { scale: 0.4, autoAlpha: 0 }, { scale: 1, autoAlpha: 1, duration: 0.5, ease: 'back.out(1.6)' });
      }
    }
    playing = teams;
    before = now;
  };
  window.play = function () {
    if (show) { show.kill(); }
    gsap.killTweensOf('#root, #bankA, #bankB, .side, .edge, .card, .round');
    before = state(paint());
    playing = val('f2') + '|' + val('f4');
    gsap.killTweensOf('#scoreA, #scoreB');
    gsap.set('#scoreA, #scoreB', { clearProps: 'all' });
    step = 1;
    show = gsap.timeline();
    show.set('#root', { autoAlpha: 1 })
      .set('.series', { autoAlpha: 0 }, 0)
      .set('.intro', { autoAlpha: 1 }, 0)
      .set('#bankA, #bankB, .edge, .card', { x: 0, y: 0 }, 0)
      .fromTo('#sky', { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.3 }, 0);
    gather('#bankA', { x: -1000 }, 0.05, show);
    gather('#bankB', { x: -1000 }, 0.05, show);
    show.fromTo('.side.a', { x: -950 }, { x: 0, duration: 0.7, ease: 'power4.out' }, 0.45)
      .fromTo('.side.b', { x: 950 }, { x: 0, duration: 0.7, ease: 'power4.out' }, 0.45)
      .fromTo('.round', { y: -300, xPercent: -50, x: 0 }, { y: 0, duration: 0.55, ease: 'power4.out' }, 0.8);
    drift();
  };
  window.next = function () {
    if (step !== 1 || !lines('f6').length) { return; }
    step = 2;
    if (show) { show.progress(1); }
    show = gsap.timeline();
    show.to('.side.a', { x: -950, duration: 0.4, ease: 'power3.in' }, 0)
      .to('.side.b', { x: 950, duration: 0.4, ease: 'power3.in' }, 0)
      .to('#bankA', { x: -685, duration: 0.8, ease: 'expo.inOut' }, 0.1)
      .to('#bankB', { x: 610, duration: 0.8, ease: 'expo.inOut' }, 0.1)
      .set('.series', { autoAlpha: 1 }, 0.45)
      .set('.intro', { autoAlpha: 0 }, 0.45)
      .fromTo('.edge.a', { x: -420 }, { x: 0, duration: 0.6, ease: 'power4.out' }, 0.55)
      .fromTo('.edge.b', { x: 420 }, { x: 0, duration: 0.6, ease: 'power4.out' }, 0.55)
      .fromTo('.card', { y: 860 }, { y: 0, duration: 0.6, ease: 'power4.out', stagger: 0.07 }, 0.55);
  };
  window.stop = function () {
    if (show) { show.progress(1); show.kill(); }
    step = 0;
    show = gsap.timeline({ onComplete: still });
    show.to('.side.a, .edge.a', { x: -950, duration: 0.4, ease: 'power3.in' }, 0)
      .to('.side.b, .edge.b', { x: 950, duration: 0.4, ease: 'power3.in' }, 0)
      .to('.card', { y: 860, duration: 0.4, ease: 'power3.in', stagger: 0.03 }, 0)
      .to('.round', { y: -300, duration: 0.35, ease: 'power2.in' }, 0)
      .to('.body', { x: -1000, duration: 0.45, ease: 'power3.in' }, 0.1);
    clearOff('#root', show, 0.1);
    show.to('#root', { autoAlpha: 0, duration: 0.25 }, 0.55);
  };
  whenPageReady(paint);
  whenFontsReady(function () { whenPageReady(paint); });
