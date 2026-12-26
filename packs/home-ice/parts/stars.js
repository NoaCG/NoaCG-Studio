  var PLACES = [[960, 520], [390, 440], [1530, 440]];
  function paint() {
    if (!el('ice').firstChild) { ice(centre(960, 330)); }
    jerseys = 0;
    el('title').textContent = val('f0');
    el('title').parentNode.style.display = val('f0') ? '' : 'none';
    fit(el('title'), 92, 48);
    var rows = lines('f1');
    var html = '';
    for (var i = 0; i < rows.length && i < 3; i += 1) {
      var r = rows[i];
      if (!r[1]) { continue; }
      var w = PLACES[i][1];
      html += '<div class="peg" style="left:' + PLACES[i][0] + 'px"><div class="hook"></div>' + back(jerseyOf(r[2]), r[0], r[1], w) +
        '<div class="star" style="top:' + Math.round(w * 0.78) + 'px"><svg viewBox="0 0 100 100" aria-hidden="true"><path d="M50 3 64 35 98 38 72 61 80 95 50 77 20 95 28 61 2 38 36 35z" fill="#f4b91f" stroke="#16222d" stroke-width="5" stroke-linejoin="round"/></svg><b>' + (i + 1) + '</b></div>' +
        '<div class="text"><div class="full line">' + esc(r[1]) + '</div><div class="why line">' + esc(r[3] || '') + '</div></div></div>';
    }
    el('pegs').innerHTML = html;
    fitBacks();
    fitAll('.peg .full', 60, 34);
    fitAll('.peg .why', 42, 28);
  }
  stage(paint, function (t) {
    t.fromTo('#ice', { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.35 }, 0)
      .fromTo('#rail', { scaleX: 0 }, { scaleX: 1, duration: 0.5, ease: 'power3.out' }, 0.15)
      .fromTo('.title', { y: -240, xPercent: -50, x: 0 }, { y: 0, duration: 0.5, ease: 'back.out(1.2)' }, 0.35);
    var pegs = document.querySelectorAll('.peg');
    // The third star first, the first star last.
    for (var i = pegs.length - 1, k = 0; i >= 0; i -= 1, k += 1) {
      var at = 0.6 + k * 0.7;
      var cloth = pegs[i].querySelector('.back');
      t.fromTo(pegs[i], { y: -1000 }, { y: 0, duration: 0.55, ease: 'power3.out' }, at)
        .fromTo(cloth, { rotation: 6, transformOrigin: '50% 0%' }, { rotation: -3, duration: 0.4, ease: 'sine.inOut' }, at + 0.25)
        .to(cloth, { rotation: 1.2, duration: 0.4, ease: 'sine.inOut' }, at + 0.65).to(cloth, { rotation: 0, duration: 0.35, ease: 'sine.inOut' }, at + 1.05)
        .fromTo(pegs[i].querySelector('.star'), { scale: 0, rotation: -120 }, { scale: 1, rotation: 0, duration: 0.5, ease: 'back.out(1.8)' }, at + 0.5)
        .fromTo(pegs[i].querySelector('.text'), { autoAlpha: 0, y: 24 }, { autoAlpha: 1, y: 0, duration: 0.3 }, at + 0.55);
    }
  }, function (t) {
    if (document.querySelector('.peg')) { t.to('.peg', { y: -1000, duration: 0.4, ease: 'power3.in', stagger: 0.05 }, 0); }
    t.to('.title', { y: -240, duration: 0.3, ease: 'power3.in' }, 0.1).to('#ice, #rail', { autoAlpha: 0, duration: 0.3 }, 0.35);
  }, '#ice, #rail');
