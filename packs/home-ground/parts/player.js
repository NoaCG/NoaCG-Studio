  function paint() {
    // The sheet writes "Away Blue" for the second of two blue teams.
    var name = val('f3').replace(/^away /i, '');
    var c = kit(name === val('f3') ? inksOf(name) : away(inksOf(name)), val('f4'));
    dress(el('root'), c);
    el('shirt').innerHTML = shirt(c) + (val('f1') ? '<div class="plate">' + press(val('f1')) + '</div>' : '');
    if (val('f1')) { var n = document.querySelector('.plate .press'); n.style.textShadow = 'none'; fitPress(n, 118, 40, 180); }
    el('head').textContent = val('f0');
    fit(el('head'), 46, 28);
    el('head').style.display = val('f0') ? '' : 'none';
    stack(el('who'), val('f2'), 92, 40, 610, 200);
    el('rows').innerHTML = lines('f5').slice(0, 5).map(function (r) { return '<div class="stat"><span class="line">' + esc(r[0]) + '</span><b>' + esc(r[1] || '') + '</b></div>'; }).join('');
    fitAll('.stat .line', 48, 28);
    var h = el('slip').offsetHeight;
    el('slip').style.top = Math.round(610 - h / 2) + 'px';
    ticket(el('slip'), PAPER, 26);
  }
  stage(paint, function (t) {
    t.fromTo('#shirt', { y: 800, rotation: -14 }, { y: 0, rotation: 0, duration: 0.65, ease: 'back.out(1.2)' }, 0)
      .fromTo('#slip', { clipPath: 'inset(0% 100% 0% 0%)' }, { clipPath: 'inset(0% 0% 0% 0%)', duration: 0.5, ease: 'power3.out' }, 0.4);
    if (document.querySelector('.stat')) { t.fromTo('.stat', { autoAlpha: 0, x: -40 }, { autoAlpha: 1, x: 0, duration: 0.3, stagger: 0.08 }, 0.7); }
  }, function (t) {
    t.to('#slip', { clipPath: 'inset(0% 100% 0% 0%)', duration: 0.35, ease: 'power2.in' }, 0).to('#shirt', { y: 800, rotation: 10, duration: 0.45, ease: 'power3.in' }, 0.2);
  }, '#shirt, #slip');
